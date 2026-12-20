// CLAP rework — what each NEW control does to the sound, measured.
//
// The first clap's controls are proved in clap-dsp.test.ts (unchanged by the
// rework, and still passing against the new core). That the old mono output
// is untouched is proved in clap-dsp.v1-parity.test.ts. This file covers what
// the rework added:
//
//   BURST  LOOSE (hits differ, first hand never late, hands stay in order),
//          BURST DECAY (how far the level falls between hands), BUILD (levels
//          from first hand to last).
//   NOISE  BODY (energy under the band), AIR (energy above it, even when
//          COLOR is dark).
//   ROOM   ROOM TONE (colour without a level change), GATE (holds, then
//          shuts), EARLY (where the room starts).
//   BUS    CRUSH (new samples per second), LOW CUT, TILT, ATTACK, SUSTAIN,
//          GLUE, CEILING.
//   STEREO width, where the hands sit, a room that differs left to right,
//          and the fold-to-mono identity.
//
// WHAT THIS CANNOT SEE. Everything here is a number, and nobody has listened
// to it: these tests show each control moves the property it is named for, in
// the right direction, by a margin. They do not show the result is musical.
// They also drive the pure core, so they cannot see the worklet wrapper or the
// module factory (see clap.test.ts and clap-factory-strike.test.ts web-side).

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  CLAP_DEFAULTS,
  CLAP_LOOSE_TIME,
  CLAP_MAX_PULSES,
  CLAP_OS2_LATENCY,
  clapBurstDecayRatio,
  clapCeilingGain,
  clapCrushRateHz,
  clapLowCutHz,
  clapLowCutOn,
  clapOnsetLevel,
  clapOnsetPan,
  clapPulseMs,
  clapRoomShape,
  clapRoomStartMs,
  clapRoomToneMul,
  clapRoomToneTrim,
  clapStepStereo,
  makeClapState,
  strikeClap,
  type ClapParams,
} from './clap-dsp';
import { createOversampler } from './oversample';

const SR = 48000;
const ms = (x: number): number => Math.round((x * SR) / 1000);

const P = (over: Partial<ClapParams> = {}): ClapParams => ({ ...CLAP_DEFAULTS, ...over });

interface Stereo {
  M: Float64Array;
  L: Float64Array;
  R: Float64Array;
}

/** Render `secs` of all three outputs; the trigger is high for the first 10
 *  samples of each strike time in `strikes` (seconds). */
function render(
  over: Partial<ClapParams>,
  secs = 0.8,
  strikes: readonly number[] = [0],
  state = makeClapState(),
): Stereo {
  const p = P(over);
  const n = Math.round(secs * SR);
  const M = new Float64Array(n);
  const L = new Float64Array(n);
  const R = new Float64Array(n);
  const f = new Float64Array(3);
  const starts = strikes.map((t) => Math.round(t * SR));
  for (let i = 0; i < n; i++) {
    let trig = 0;
    for (const s of starts) if (i >= s && i < s + 10) trig = 1;
    clapStepStereo(trig, 0, p, SR, state, f);
    M[i] = f[0] as number;
    L[i] = f[1] as number;
    R[i] = f[2] as number;
  }
  return { M, L, R };
}

function rms(b: Float64Array, s = 0, e = b.length): number {
  let x = 0;
  for (let i = s; i < e; i++) x += (b[i] as number) * (b[i] as number);
  return Math.sqrt(x / Math.max(1, e - s));
}

function peak(b: Float64Array, s = 0, e = b.length): number {
  let p = 0;
  for (let i = s; i < e; i++) p = Math.max(p, Math.abs(b[i] as number));
  return p;
}

function corr(a: Float64Array, b: Float64Array, s = 0, e = a.length): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = s; i < e; i++) {
    ab += (a[i] as number) * (b[i] as number);
    aa += (a[i] as number) * (a[i] as number);
    bb += (b[i] as number) * (b[i] as number);
  }
  return ab / Math.sqrt(aa * bb + 1e-300);
}

/** Spectral centroid as the RMS frequency (the estimator clap-dsp.test uses). */
function centroidHz(buf: Float64Array, s: number, e: number): number {
  let dd = 0;
  let xx = 0;
  for (let i = s + 1; i < e; i++) {
    const d = (buf[i] as number) - (buf[i - 1] as number);
    dd += d * d;
    xx += (buf[i] as number) * (buf[i] as number);
  }
  if (xx <= 0) return 0;
  return (SR / (2 * Math.PI)) * 2 * Math.asin(Math.min(1, 0.5 * Math.sqrt(dd / xx)));
}

/** Energy in [lo, hi] Hz: Hann-windowed DFT power summed at 24 points. A
 *  noise voice needs the sum; one bin of noise is a coin toss. */
function band(buf: Float64Array, s: number, e: number, lo: number, hi: number): number {
  const n = e - s;
  let tot = 0;
  for (let k = 0; k < 24; k++) {
    const hz = lo + ((hi - lo) * (k + 0.5)) / 24;
    const w = (2 * Math.PI * hz) / SR;
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i++) {
      const win = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (n - 1)));
      const v = (buf[s + i] as number) * win;
      re += v * Math.cos(w * i);
      im += v * Math.sin(w * i);
    }
    tot += re * re + im * im;
  }
  return tot;
}

// ── Control laws ────────────────────────────────────────────────────────────

describe('clap rework: control laws', () => {
  it('BUILD: 0 is flat; +1 swells into the last hand; −1 falls away from the first', () => {
    for (let n = 2; n <= CLAP_MAX_PULSES; n++) {
      for (let k = 0; k < n; k++) expect(clapOnsetLevel(k, n, 0)).toBe(1);
      expect(clapOnsetLevel(0, n, 1)).toBeCloseTo(0.15, 10);
      expect(clapOnsetLevel(n - 1, n, 1)).toBe(1);
      expect(clapOnsetLevel(0, n, -1)).toBe(1);
      expect(clapOnsetLevel(n - 1, n, -1)).toBeCloseTo(0.15, 10);
      for (let k = 1; k < n; k++) {
        expect(clapOnsetLevel(k, n, 0.7)).toBeGreaterThan(clapOnsetLevel(k - 1, n, 0.7));
        expect(clapOnsetLevel(k, n, -0.7)).toBeLessThan(clapOnsetLevel(k - 1, n, -0.7));
      }
    }
  });

  it('pan: the last hand is centred and the ones before it alternate sides', () => {
    for (let n = 2; n <= CLAP_MAX_PULSES; n++) {
      expect(clapOnsetPan(n - 1, n)).toBe(0);
      for (let k = 0; k < n - 2; k++) {
        // Neighbouring earlier hands are on opposite sides.
        expect(Math.sign(clapOnsetPan(k, n))).toBe(-Math.sign(clapOnsetPan(k + 1, n)));
      }
      for (let k = 0; k < n; k++) expect(Math.abs(clapOnsetPan(k, n))).toBeLessThanOrEqual(1);
    }
    expect([0, 1, 2].map((k) => clapOnsetPan(k, 3))).toEqual([-0.8, 0.8, 0]);
  });

  it('BURST DECAY: a hand rings spacing × ratio, the last hand twice that', () => {
    expect(clapBurstDecayRatio(0.1)).toBe(0.25);
    expect(clapBurstDecayRatio(9)).toBe(4);
    expect(clapPulseMs(10, 1, false)).toBe(10);
    expect(clapPulseMs(10, 1, true)).toBe(20);
    expect(clapPulseMs(10, 2.5, false)).toBe(25);
    expect(clapPulseMs(10, 2.5, true)).toBe(50);
  });

  it('EARLY: the room starts with the last hand at 0 and with the first at 1', () => {
    expect(clapRoomStartMs(40, 0)).toBe(40);
    expect(clapRoomStartMs(40, 0.5)).toBe(20);
    expect(clapRoomStartMs(40, 1)).toBe(0);
  });

  it('ROOM TONE: ±2.5 octaves on the pole, and a trim that is exactly 1 at rest', () => {
    expect(clapRoomToneMul(0)).toBe(1);
    expect(clapRoomToneMul(1)).toBeCloseTo(Math.pow(2, 2.5), 10);
    expect(clapRoomToneMul(-1)).toBeCloseTo(Math.pow(2, -2.5), 10);
    expect(clapRoomToneTrim(0)).toBe(1);
    // Darker passes less of the band, so the trim turns it up; brighter down.
    expect(clapRoomToneTrim(-1)).toBeGreaterThan(1);
    expect(clapRoomToneTrim(1)).toBeLessThan(1);
  });

  it('GATE: 0 is the natural fade; 1 holds to −40 dB of natural decay, then shuts', () => {
    for (const en of [1, 0.5, 0.1, 0.01, 0.001]) expect(clapRoomShape(en, 0)).toBe(en);
    expect(clapRoomShape(1, 1)).toBe(1);
    // At the knee (natural −40 dB) the held room has only sagged 10 dB.
    expect(20 * Math.log10(clapRoomShape(0.01, 1))).toBeCloseTo(-10, 6);
    // By the natural −60 dB point (TAIL) it is far below the natural level.
    expect(clapRoomShape(0.001, 1)).toBeLessThan(0.001 * 1e-4);
    // It never rises as the natural envelope falls, and has no jump at the knee.
    let prev = Infinity;
    for (let db = 0; db >= -70; db -= 0.25) {
      const v = clapRoomShape(Math.pow(10, db / 20), 1);
      expect(v).toBeLessThanOrEqual(prev);
      prev = v;
    }
    // (The slope past the knee is steep, so "no jump" is a 0.1 % tolerance
    // across a 0.002 % step in the envelope, not equality.)
    expect(clapRoomShape(0.0100001, 1) / clapRoomShape(0.0099999, 1)).toBeCloseTo(1, 3);
    // In between it is a straight blend.
    expect(clapRoomShape(0.1, 0.5)).toBeCloseTo(
      0.5 * (clapRoomShape(0.1, 0) + clapRoomShape(0.1, 1)), 12,
    );
    expect(clapRoomShape(0, 1)).toBe(0);
  });

  it('CRUSH: 48 kHz at 0 down to 2.5 kHz at 1, always falling', () => {
    expect(clapCrushRateHz(0)).toBe(48000);
    expect(clapCrushRateHz(1)).toBeCloseTo(2500, 6);
    for (let c = 0.05; c <= 1; c += 0.05) {
      expect(clapCrushRateHz(c)).toBeLessThan(clapCrushRateHz(c - 0.05));
    }
  });

  it('LOW CUT is off at its 20 Hz rest position; CEILING gain runs 1..3', () => {
    expect(clapLowCutHz(5)).toBe(20);
    expect(clapLowCutHz(5000)).toBe(1000);
    expect(clapLowCutOn(20)).toBe(false);
    expect(clapLowCutOn(21)).toBe(true);
    expect(clapCeilingGain(0)).toBe(1);
    expect(clapCeilingGain(1)).toBe(3);
  });

  it('the side delay equals the 2× oversampler latency it lines up with', () => {
    expect(CLAP_OS2_LATENCY).toBe((createOversampler(2).taps - 1) / 2);
  });
});

// ── BURST ───────────────────────────────────────────────────────────────────

describe('clap rework: the burst layer', () => {
  it('LOOSE 0: every hit is the same hit; LOOSE up: no two hits are the same', () => {
    // Strikes 1 s apart, long enough that nothing carries over but the
    // humanise generator.
    const hits = (loose: number): Float64Array[] => {
      const r = render({ loose, tail: 60 }, 3, [0, 1, 2]);
      return [0, 1, 2].map((k) => r.M.slice(k * SR, k * SR + ms(120)));
    };
    const tight = hits(0);
    const loose = hits(0.7);
    const maxDiff = (a: Float64Array, b: Float64Array): number => {
      let d = 0;
      for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs((a[i] as number) - (b[i] as number)));
      return d;
    };
    // Tight: only the DC block's leftover differs between hits.
    expect(maxDiff(tight[0]!, tight[1]!)).toBeLessThan(1e-4);
    expect(maxDiff(tight[1]!, tight[2]!)).toBeLessThan(1e-4);
    expect(maxDiff(loose[0]!, loose[1]!)).toBeGreaterThan(0.1);
    expect(maxDiff(loose[1]!, loose[2]!)).toBeGreaterThan(0.1);
    expect(maxDiff(loose[0]!, loose[2]!)).toBeGreaterThan(0.1);
  });

  it('LOOSE is repeatable: two fresh voices render the same loose take', () => {
    const a = render({ loose: 1 }, 1.5, [0, 0.5, 1]);
    const b = render({ loose: 1 }, 1.5, [0, 0.5, 1]);
    expect(a.M).toEqual(b.M);
    expect(a.L).toEqual(b.L);
    expect(a.R).toEqual(b.R);
  });

  it('LOOSE: the first hand is on the strike, hands stay in order and near the grid', () => {
    const p = P({ loose: 1, pulses: 5, spread: 20 });
    const s = makeClapState();
    const grid = Math.round(0.02 * SR);
    let moved = 0;
    let levelsVaried = 0;
    let tonesVaried = 0;
    for (let hit = 0; hit < 200; hit++) {
      strikeClap(s, 0, p, SR);
      expect(s.onsetAt[0]).toBe(0);
      for (let k = 1; k < 5; k++) {
        const at = s.onsetAt[k] as number;
        expect(at).toBeGreaterThan(s.onsetAt[k - 1] as number);
        expect(Math.abs(at - k * grid)).toBeLessThanOrEqual(CLAP_LOOSE_TIME * grid + 1);
        if (at !== k * grid) moved++;
      }
      for (let k = 0; k < 5; k++) {
        const lvl = s.onsetLvl[k] as number;
        expect(lvl).toBeGreaterThanOrEqual(0.5 - 1e-12);
        expect(lvl).toBeLessThanOrEqual(1);
        if (lvl < 0.99) levelsVaried++;
        const tone = s.onsetTone[k] as number;
        expect(Math.abs(Math.log2(tone))).toBeLessThanOrEqual(0.25 + 1e-9);
        if (Math.abs(tone - 1) > 1e-3) tonesVaried++;
        expect(Math.abs(s.onsetPan[k] as number)).toBeLessThanOrEqual(1);
      }
    }
    // It really is moving things, not passing by leaving them alone.
    expect(moved).toBeGreaterThan(700);
    expect(levelsVaried).toBeGreaterThan(900);
    expect(tonesVaried).toBeGreaterThan(900);
  });

  it('LOOSE 0 latches the exact grid, full levels and one tone', () => {
    const s = makeClapState();
    strikeClap(s, 0, P({ pulses: 4, spread: 12 }), SR);
    const grid = Math.round(0.012 * SR);
    expect(Array.from(s.onsetAt.subarray(0, 4))).toEqual([0, grid, 2 * grid, 3 * grid]);
    expect(Array.from(s.onsetLvl.subarray(0, 4))).toEqual([1, 1, 1, 1]);
    expect(Array.from(s.onsetTone.subarray(0, 4))).toEqual([1, 1, 1, 1]);
    expect(s.roomAt).toBe(3 * grid);
  });

  it('BURST DECAY: short leaves a gap between hands, long runs them together', () => {
    // Burst only (SNAP 1), hands 20 ms apart. Level just before the second
    // hand lands, against the level just after the first.
    const trough = (bd: number): number => {
      const { M } = render({ snap: 1, spread: 20, pulses: 3, burstDecay: bd, drive: 0 }, 0.2);
      return rms(M, ms(15), ms(19.5)) / rms(M, ms(0.5), ms(4));
    };
    const [a, b, c, d] = [trough(0.25), trough(1), trough(2), trough(4)];
    expect(a).toBeLessThan(b);
    expect(b).toBeLessThan(c);
    expect(c).toBeLessThan(d);
    expect(a).toBeLessThan(0.003); // measured 0.0014
    expect(d).toBeGreaterThan(0.15); // measured 0.25
  });

  it('BUILD: + makes the first hand the quietest, − makes it the loudest', () => {
    const firstOverLast = (build: number): number => {
      const { M } = render({ snap: 1, spread: 20, pulses: 3, build, drive: 0 }, 0.2);
      return rms(M, ms(0.5), ms(4)) / rms(M, ms(40.5), ms(44));
    };
    const flat = firstOverLast(0);
    expect(flat).toBeGreaterThan(0.6);
    expect(flat).toBeLessThan(1.6); // measured 1.01
    expect(firstOverLast(1)).toBeLessThan(0.35); // measured 0.19
    expect(firstOverLast(-1)).toBeGreaterThan(3); // measured 5.2
    expect(firstOverLast(0.5)).toBeLessThan(flat);
    expect(firstOverLast(-0.5)).toBeGreaterThan(flat);
  });
});

// ── NOISE ───────────────────────────────────────────────────────────────────

describe('clap rework: the noise layer', () => {
  it('BODY adds energy under the band (around 0.42 × TONE)', () => {
    const lowOverMain = (body: number): number => {
      const { M } = render({ body, drive: 0 }, 0.2);
      return band(M, 0, ms(120), 330, 520) / band(M, 0, ms(120), 850, 1200);
    };
    const [a, b, c] = [lowOverMain(0), lowOverMain(0.5), lowOverMain(1)];
    expect(b).toBeGreaterThan(a * 2); // measured 0.51 → 1.72
    expect(c).toBeGreaterThan(b * 1.5); // measured 3.6
  });

  it('AIR adds top end, and still does when COLOR is fully dark', () => {
    const cent = (air: number, color: number): number =>
      centroidHz(render({ air, color, snap: 1 }, 0.1).M, 0, ms(30));
    expect(cent(0.5, 0.15)).toBeGreaterThan(cent(0, 0.15) * 1.5); // 2770 → 5960
    expect(cent(1, 0.15)).toBeGreaterThan(cent(0.5, 0.15) * 1.2); // → 9000
    // COLOR 1 darkens the band; AIR is taken before that pole.
    expect(cent(1, 1)).toBeGreaterThan(cent(0, 1) * 3); // 1480 → 7450
  });

  it('BODY and AIR are skipped at 0: nothing leaks from their filters', () => {
    // Same hit with the layers at 0 and at a value under the off threshold.
    const a = render({ body: 0, air: 0 }, 0.3).M;
    const b = render({ body: 0.0005, air: 0.0005 }, 0.3).M;
    expect(a).toEqual(b);
  });
});

// ── ROOM ────────────────────────────────────────────────────────────────────

describe('clap rework: the room layer', () => {
  it('ROOM TONE changes the colour of the room and leaves its level about the same', () => {
    // Room only (SNAP 0), long tail, measured after the burst.
    const at = (roomTone: number) => {
      const { M } = render({ roomTone, snap: 0, tail: 400 }, 0.5);
      return { cent: centroidHz(M, ms(30), ms(300)), rms: rms(M, ms(30), ms(300)) };
    };
    const dark = at(-1);
    const rest = at(0);
    const bright = at(1);
    expect(dark.cent).toBeLessThan(rest.cent * 0.9); // 1070 vs 1330
    expect(bright.cent).toBeGreaterThan(rest.cent * 1.3); // 2030
    // Within 2 dB of the rest level at both ends (measured: +0.6 dB each).
    for (const v of [dark, bright]) {
      expect(Math.abs(20 * Math.log10(v.rms / rest.rms))).toBeLessThan(2);
    }
  });

  it('GATE holds the room up through the middle of TAIL and shuts it before the end', () => {
    const at = (gate: number) => {
      const { M } = render({ gate, snap: 0, tail: 400, drive: 0 }, 0.6);
      // The room starts with the last hand, 20 ms in at the defaults.
      return {
        middle: rms(M, ms(220), ms(260)), // 0.50–0.60 of TAIL
        end: rms(M, ms(360), ms(400)), // 0.85–0.95 of TAIL
      };
    };
    const natural = at(0);
    const half = at(0.5);
    const gated = at(1);
    expect(gated.middle).toBeGreaterThan(natural.middle * 8); // measured 16×
    expect(half.middle).toBeGreaterThan(natural.middle * 4);
    expect(half.middle).toBeLessThan(gated.middle);
    expect(gated.end).toBeLessThan(natural.end * 0.01); // measured 0.0014×
  });

  it('EARLY moves the start of the room from the last hand back to the first', () => {
    // Room only, five hands 25 ms apart: the last hand lands at 100 ms.
    const at = (roomEarly: number): Float64Array =>
      render({ roomEarly, snap: 0, spread: 25, pulses: 5, drive: 0 }, 0.3).M;
    const late = at(0);
    const mid = at(0.5);
    const early = at(1);
    expect(peak(late, 0, ms(99))).toBe(0);
    expect(peak(late, ms(100), ms(140))).toBeGreaterThan(0.1);
    expect(peak(mid, 0, ms(49))).toBe(0);
    expect(peak(mid, ms(50), ms(90))).toBeGreaterThan(0.1);
    expect(peak(early, 0, ms(40))).toBeGreaterThan(0.1);
  });
});

// ── BUS ─────────────────────────────────────────────────────────────────────

describe('clap rework: the bus', () => {
  it('CRUSH takes a new sample exactly as often as its stated rate', () => {
    // After the hold comes the 20 Hz DC block, so inside a hold each sample
    // is the last one × the block's pole. Count the samples that are NOT.
    // atanh undoes the output tanh so the relation is exact.
    const pole = Math.exp((-2 * Math.PI * 20) / SR);
    const fresh = (crush: number): number => {
      const { M } = render({ crush, drive: 0, level: -24, tail: 400 }, 0.2);
      let n = 0;
      for (let i = ms(30); i < ms(130); i++) {
        const now = Math.atanh(M[i] as number);
        const was = Math.atanh(M[i - 1] as number);
        if (Math.abs(now - pole * was) > 1e-9 * Math.abs(was) + 1e-15) n++;
      }
      return n;
    };
    expect(fresh(0)).toBe(4800); // every sample is new: no hold
    for (const c of [0.25, 0.5, 0.75, 1]) {
      const expected = clapCrushRateHz(c) * 0.1;
      expect(Math.abs(fresh(c) - expected), `crush ${c}`).toBeLessThanOrEqual(2);
    }
  });

  it('LOW CUT removes the low end and leaves the band above it', () => {
    // BODY up and TONE down put real energy under 260 Hz to cut.
    const at = (lowCut: number) => {
      const { M } = render({ lowCut, body: 1, tone: 400, drive: 0 }, 0.3);
      return { low: band(M, 0, ms(150), 80, 260), high: band(M, 0, ms(150), 1500, 2500) };
    };
    const off = at(20);
    const some = at(200);
    const most = at(1000);
    expect(some.low).toBeLessThan(off.low * 0.7); // measured 0.43×
    expect(most.low).toBeLessThan(off.low * 0.01); // measured 0.0016×
    expect(most.high).toBeGreaterThan(off.high * 0.7); // measured 0.97×
  });

  it('TILT + is brighter and − is darker, about the same amount each way', () => {
    const cent = (tilt: number): number => centroidHz(render({ tilt }, 0.3).M, 0, ms(150));
    const [down, flat, up] = [cent(-1), cent(0), cent(1)];
    expect(up).toBeGreaterThan(flat * 1.25); // 1760 → 2580
    expect(down).toBeLessThan(flat * 0.85); // → 1280
  });

  it('ATTACK moves the level of the hit and leaves the tail alone', () => {
    const at = (attack: number) => {
      const { M } = render({ attack }, 0.5);
      return { hit: rms(M, 0, ms(40)), tail: rms(M, ms(80), ms(300)) };
    };
    const [soft, rest, hard] = [at(-1), at(0), at(1)];
    expect(hard.hit).toBeGreaterThan(rest.hit * 1.3); // 0.30 → 0.48
    expect(soft.hit).toBeLessThan(rest.hit * 0.65); // → 0.135
    for (const v of [soft, hard]) expect(v.tail / rest.tail).toBeCloseTo(1, 1);
  });

  it('SUSTAIN moves the level of the tail and leaves the hit alone', () => {
    const at = (sustain: number) => {
      const { M } = render({ sustain }, 0.5);
      return { hit: rms(M, 0, ms(40)), tail: rms(M, ms(80), ms(300)) };
    };
    const [short, rest, long] = [at(-1), at(0), at(1)];
    expect(long.tail).toBeGreaterThan(rest.tail * 2); // 0.0097 → 0.027
    expect(short.tail).toBeLessThan(rest.tail * 0.5); // → 0.0034
    for (const v of [short, long]) expect(v.hit / rest.hit).toBeCloseTo(1, 1);
  });

  it('GLUE brings the tail up against the hit, and the output stays bounded', () => {
    const at = (glue: number) => {
      const { M } = render({ glue }, 0.5);
      return { hit: rms(M, 0, ms(40)), tail: rms(M, ms(80), ms(300)), peak: peak(M) };
    };
    const [off, half, full] = [at(0), at(0.5), at(1)];
    const ratio = (v: { hit: number; tail: number }): number => v.tail / v.hit;
    expect(ratio(half)).toBeGreaterThan(ratio(off) * 1.5); // measured 1.9×
    expect(ratio(full)).toBeGreaterThan(ratio(half) * 1.2); // measured 2.6× off
    // The hit itself stays within 2 dB of where it was.
    expect(Math.abs(20 * Math.log10(full.hit / off.hit))).toBeLessThan(2);
    expect(full.peak).toBeLessThan(1);
  });

  it('CEILING gets louder and denser without passing full scale', () => {
    const at = (ceiling: number) => {
      const { M } = render({ ceiling }, 0.3);
      const r = rms(M, 0, ms(150));
      return { rms: r, crest: peak(M) / r, peak: peak(M) };
    };
    const [a, b, c] = [at(0), at(0.5), at(1)];
    expect(b.rms).toBeGreaterThan(a.rms * 1.3);
    expect(c.rms).toBeGreaterThan(b.rms * 1.1);
    expect(b.crest).toBeLessThan(a.crest);
    expect(c.crest).toBeLessThan(b.crest);
    expect(c.peak).toBeLessThan(1);
  });
});

// ── STEREO ──────────────────────────────────────────────────────────────────

describe('clap rework: the stereo pair', () => {
  it('STEREO 0: left and right are the mono output, exactly', () => {
    const r = render({ stereo: 0, drive: 0.6, glue: 0.4, tilt: 0.3 }, 0.4);
    expect(r.L).toEqual(r.M);
    expect(r.R).toEqual(r.M);
  });

  it('wider STEREO means less alike left and right, steadily', () => {
    const c = (stereo: number): number => {
      const r = render({ stereo }, 0.4);
      return corr(r.L, r.R);
    };
    const v = [0, 0.25, 0.5, 0.75, 1].map(c);
    expect(v[0]).toBeCloseTo(1, 12);
    for (let i = 1; i < v.length; i++) expect(v[i]).toBeLessThan(v[i - 1]!);
    expect(v[2]).toBeGreaterThan(0.5); // the default: measured 0.73
    expect(v[4]).toBeLessThan(0.45); // measured 0.26
  });

  it('before the output clip, left + right is exactly twice the mono output', () => {
    // Each channel is tanh(gain × (mid ± side)), so atanh undoes it.
    const cases: Array<Partial<ClapParams>> = [
      {},
      { stereo: 1, drive: 0.8, crush: 0.4, lowCut: 200, tilt: -0.5 },
      { stereo: 1, attack: 0.6, sustain: 0.6, glue: 0.8, ceiling: 0.7, loose: 0.8 },
      { stereo: 0.7, body: 1, air: 1, gate: 1, tail: 500, roomTone: 0.5, roomEarly: 1 },
    ];
    for (const over of cases) {
      const r = render(over, 0.5);
      let worst = 0;
      let checked = 0;
      for (let i = 0; i < r.M.length; i++) {
        const m = r.M[i] as number;
        const l = r.L[i] as number;
        const rr = r.R[i] as number;
        // atanh loses its footing right at the rails; skip those few samples.
        if (Math.abs(m) > 0.999 || Math.abs(l) > 0.999 || Math.abs(rr) > 0.999) continue;
        checked++;
        worst = Math.max(worst, Math.abs((Math.atanh(l) + Math.atanh(rr)) / 2 - Math.atanh(m)));
      }
      expect(checked).toBeGreaterThan(r.M.length * 0.9);
      expect(worst).toBeLessThan(1e-9);
      // The pair is not just a copy of the mono output while this holds.
      expect(corr(r.L, r.R)).toBeLessThan(0.95);
    }
  });

  it('the hands sit left, right, then centre (three hands, STEREO 1)', () => {
    // Burst only, so the room does not blur the picture. With the drive on,
    // everything arrives 31 samples later.
    for (const drive of [0, 0.5]) {
      const d = drive > 0 ? CLAP_OS2_LATENCY : 0;
      const r = render({ stereo: 1, snap: 1, pulses: 3, spread: 20, drive }, 0.2);
      const lr = (from: number, to: number): number =>
        rms(r.L, ms(from) + d, ms(to) + d) / rms(r.R, ms(from) + d, ms(to) + d);
      expect(lr(0.5, 8), `drive ${drive}: hand 1 left`).toBeGreaterThan(1.5);
      expect(lr(20.5, 28), `drive ${drive}: hand 2 right`).toBeLessThan(0.67);
      // Centre to within 1 %: what is left is the side's DC block still
      // settling from the two hands before it.
      expect(lr(40.5, 55), `drive ${drive}: hand 3 centre`).toBeCloseTo(1, 2);
    }
  });

  it('the room is different in each speaker, and the same room at STEREO 0', () => {
    const roomCorr = (stereo: number): number => {
      const r = render({ stereo, snap: 0, tail: 400 }, 0.5);
      return corr(r.L, r.R, ms(30), ms(300));
    };
    expect(Math.abs(roomCorr(1))).toBeLessThan(0.25); // measured −0.02
    const half = roomCorr(0.5);
    expect(half).toBeGreaterThan(0.35); // measured 0.56
    expect(half).toBeLessThan(0.8);
    expect(roomCorr(0)).toBeCloseTo(1, 12);
  });
});

// ── Hygiene ─────────────────────────────────────────────────────────────────

describe('clap rework: hygiene', () => {
  it('every new control at each end: all three outputs finite and never over full scale', () => {
    const lo: Partial<ClapParams> = {
      loose: 0, burstDecay: 0.25, build: -1, body: 0, air: 0, roomTone: -1, gate: 0,
      roomEarly: 0, crush: 0, lowCut: 20, tilt: -1, attack: -1, sustain: -1, glue: 0,
      ceiling: 0, stereo: 0,
    };
    const hi: Partial<ClapParams> = {
      loose: 1, burstDecay: 4, build: 1, body: 1, air: 1, roomTone: 1, gate: 1,
      roomEarly: 1, crush: 1, lowCut: 1000, tilt: 1, attack: 1, sustain: 1, glue: 1,
      ceiling: 1, stereo: 1,
    };
    const hot: Partial<ClapParams> = { ...hi, lowCut: 20, crush: 0, level: 12, drive: 1, tail: 800 };
    const outOfRange: Partial<ClapParams> = {
      loose: 9, burstDecay: 99, build: -9, body: 9, air: 9, roomTone: 9, gate: 9,
      roomEarly: 9, crush: 9, lowCut: 99999, tilt: 9, attack: 9, sustain: -9, glue: 9,
      ceiling: 9, stereo: 9,
    };
    for (const over of [lo, hi, hot, outOfRange]) {
      const r = render(over, 0.6, [0, 0.2]);
      for (const ch of [r.M, r.L, r.R]) {
        expect(ch.every(Number.isFinite)).toBe(true);
        // ≤, not <: each channel ends in tanh, and with every gain stage at
        // its top the argument is large enough that tanh returns exactly 1
        // in floating point. It cannot return more.
        expect(peak(ch)).toBeLessThanOrEqual(1);
      }
      expect(peak(r.M)).toBeGreaterThan(0.01);
    }
  });

  it('silent before the first strike, on all three outputs', () => {
    const p = P({ stereo: 1, glue: 1, attack: 1 });
    const s = makeClapState();
    const f = new Float64Array(3);
    for (let i = 0; i < ms(100); i++) {
      clapStepStereo(0, 0, p, SR, s, f);
      expect(f[0]).toBe(0);
      expect(f[1]).toBe(0);
      expect(f[2]).toBe(0);
    }
  });

  it('the schedule counter does not run on after a hit', () => {
    // It is cleared once the last hand and the room have fired, so no counter
    // grows with the time since the last strike.
    const p = P({ pulses: 5, spread: 25 });
    const s = makeClapState();
    const f = new Float64Array(3);
    for (let i = 0; i < SR; i++) clapStepStereo(i < 10 ? 1 : 0, 0, p, SR, s, f);
    expect(s.sinceStrike).toBe(-1);
    expect(s.sideDelayPos).toBeLessThan(64);
    expect(s.osZeroRun).toBeLessThanOrEqual(72);
  });
});

// ── The audio path allocates nothing ────────────────────────────────────────

describe('clap rework: nothing is allocated on the audio path', () => {
  // A structural check: it reads the source of the functions that run per
  // sample or per block and refuses the constructs that allocate. It cannot
  // see an allocation hidden inside a function those call, so the callees
  // that are ours (the step, the strike) are scanned too. The shared helpers
  // (oversampler, biquads) are owned and tested elsewhere.
  const here = fileURLToPath(new URL('.', import.meta.url));
  const core = readFileSync(`${here}clap-dsp.ts`, 'utf8');
  const worklet = readFileSync(`${here}../clap.ts`, 'utf8');

  /** The body of the function whose header starts at `header`, by brace
   *  matching from the first `{` after the parameter list's `): … {`. */
  function bodyOf(src: string, header: string): string {
    const start = src.indexOf(header);
    if (start < 0) throw new Error(`no '${header}' in source`);
    // Skip the parameter list: find the `{` that follows the closing `)`.
    let depth = 0;
    let i = start;
    for (; i < src.length; i++) {
      const c = src[i];
      if (c === '(') depth++;
      else if (c === ')') {
        depth--;
        if (depth === 0) break;
      }
    }
    const open = src.indexOf('{', i);
    let d = 0;
    for (let j = open; j < src.length; j++) {
      if (src[j] === '{') d++;
      else if (src[j] === '}') {
        d--;
        if (d === 0) return src.slice(open, j + 1);
      }
    }
    throw new Error(`unbalanced braces after '${header}'`);
  }

  /** Strip comments so prose about closures does not trip the scan. */
  const code = (s: string): string =>
    s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

  const FORBIDDEN: ReadonlyArray<readonly [string, RegExp]> = [
    ['new', /\bnew\s/],
    ['arrow function', /=>/],
    ['function expression', /\bfunction\b/],
    ['template string', /`/],
    ['array literal', /(?:=|\(|,|return)\s*\[/],
    ['object literal', /(?:=|\(|,|return)\s*\{/],
    ['spread', /\.\.\./],
    ['array method that allocates', /\.(?:map|filter|slice|concat|split|join|flat|entries|keys|values)\(/],
    ['Object/Array helper', /\b(?:Object|Array|JSON|String)\./],
  ];

  const targets: ReadonlyArray<readonly [string, string, string]> = [
    ['clapStepStereo', core, 'export function clapStepStereo('],
    ['clapStep', core, 'export function clapStep('],
    ['strikeClap', core, 'export function strikeClap('],
    ['worklet process()', worklet, '  process('],
    ['worklet rd()', worklet, '  private rd('],
    ['worklet raw()', worklet, '  private raw('],
  ];

  for (const [name, src, header] of targets) {
    it(`${name} uses nothing that allocates`, () => {
      const body = code(bodyOf(src, header));
      expect(body.length).toBeGreaterThan(40);
      for (const [what, re] of FORBIDDEN) {
        expect(re.test(body), `${name} contains a ${what}`).toBe(false);
      }
    });
  }

  it('the scan can fail: it catches the closure the old wrapper made per sample', () => {
    // The first clap's wrapper built `const rd = (name, fb) => …` inside its
    // sample loop. Same scan, pointed at that source.
    const old = readFileSync(`${here}clap-v1-oracle-worklet.fixture.ts`, 'utf8');
    const body = code(bodyOf(old, '  process('));
    expect(/=>/.test(body)).toBe(true);
  });
});
