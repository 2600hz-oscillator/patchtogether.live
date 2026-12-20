// CYMBAL — the REAL processor class, driven block by block the way the audio
// thread drives it.
//
// The pure control laws are pinned in ./lib/cymbal-dsp.test.ts. This file is
// the proof that the voice does what the faceplate says:
//
//   * the three articulations, and which input plays which;
//   * the two chokes (closed takes over open; choke_in damps everything);
//   * trigger / gate semantics (one strike per rising edge, choke is a level);
//   * EVERY control rendered at the ends of its range with an objective
//     difference in the sound it is named for;
//   * hygiene: silence before and after, bounded output, determinism, the
//     same voice at 44.1 / 48 / 96 kHz, and no allocation on the audio path.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

const SR = 48000;
const BLOCK = 128;

interface Descriptor {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  automationRate: string;
}
interface Proc {
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean;
}
type ProcCtor = (new () => Proc) & { parameterDescriptors: Descriptor[] };

let Ctor: ProcCtor;

beforeAll(async () => {
  vi.stubGlobal('sampleRate', SR);
  vi.stubGlobal('AudioWorkletProcessor', class {});
  vi.stubGlobal('registerProcessor', (_name: string, ctor: ProcCtor) => {
    Ctor = ctor;
  });
  await import('./cymbal');
});
afterAll(() => vi.unstubAllGlobals());

// ── Driving the processor ───────────────────────────────────────────────────

type Sig = (n: number) => number;
interface Drive {
  seconds: number;
  params?: Record<string, number>;
  trig?: Sig;
  closed?: Sig;
  open?: Sig;
  crash?: Sig;
  accent?: Sig;
  choke?: Sig;
  pitch?: Sig;
  sr?: number;
}

function run(d: Drive): { l: Float32Array; r: Float32Array } {
  const sr = d.sr ?? SR;
  vi.stubGlobal('sampleRate', sr);
  const proc = new Ctor();
  vi.stubGlobal('sampleRate', SR);
  const params: Record<string, Float32Array> = {};
  for (const desc of Ctor.parameterDescriptors) {
    params[desc.name] = new Float32Array([d.params?.[desc.name] ?? desc.defaultValue]);
  }
  const total = Math.round(sr * d.seconds);
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  const sigs = [d.trig, d.closed, d.open, d.crash, d.accent, d.choke, d.pitch];
  for (let g = 0; g < total; g += BLOCK) {
    const len = Math.min(BLOCK, total - g);
    const inputs = sigs.map((f) => {
      const a = new Float32Array(len);
      if (f) for (let i = 0; i < len; i++) a[i] = f(g + i);
      return [a];
    });
    const oL = new Float32Array(len);
    const oR = new Float32Array(len);
    proc.process(inputs, [[oL, oR]], params);
    l.set(oL, g);
    r.set(oR, g);
  }
  return { l, r };
}

/** Strike time used by most renders: 50 ms in, so the param smoother has
 *  nothing left to do when the hit lands. */
const T0 = Math.round(0.05 * SR);
const PULSE = Math.round(0.005 * SR);
const pulseAt =
  (start: number, len = PULSE): Sig =>
  (n) =>
    n >= start && n < start + len ? 1 : 0;
const at = pulseAt(T0);
const ms = (t: number, sr = SR): number => Math.round((t / 1000) * sr);

type HitInput = 'trig' | 'closed' | 'open' | 'crash';
const HIT_INPUTS: readonly HitInput[] = ['closed', 'open', 'crash'];
/** One hit at T0 on the named trigger input. */
function hit(input: HitInput, seconds: number, params: Record<string, number> = {}): Drive {
  const d: Drive = { seconds, params };
  d[input] = at;
  return d;
}

// ── Measuring ───────────────────────────────────────────────────────────────

const peakOf = (b: Float32Array, s = 0, e = b.length): number => {
  let p = 0;
  for (let i = s; i < e; i++) p = Math.max(p, Math.abs(b[i] as number));
  return p;
};
const rmsOf = (b: Float32Array, s = 0, e = b.length): number => {
  let x = 0;
  for (let i = s; i < e; i++) x += (b[i] as number) * (b[i] as number);
  return Math.sqrt(x / Math.max(1, e - s));
};
const db = (ratio: number): number => 20 * Math.log10(ratio);
const same = (a: Float32Array, b: Float32Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

/** 2 ms RMS frames starting at `from`. */
function envelope(b: Float32Array, from: number, sr = SR): number[] {
  const w = ms(2, sr);
  const env: number[] = [];
  for (let i = from; i + w <= b.length; i += w) env.push(rmsOf(b, i, i + w));
  return env;
}
/** Ring time, ms: from the strike to the last 2 ms frame within `floorDb` of
 *  the loudest frame. */
function ringMs(b: Float32Array, from = T0, floorDb = -60, sr = SR): number {
  const env = envelope(b, from, sr);
  const max = Math.max(...env);
  const thr = max * Math.pow(10, floorDb / 20);
  let last = 0;
  for (let i = 0; i < env.length; i++) if ((env[i] as number) >= thr) last = i;
  return (last + 1) * 2;
}
/** Time from the strike to the loudest 2 ms frame, ms. */
function timeToPeakMs(b: Float32Array, from = T0): number {
  const env = envelope(b, from);
  return env.indexOf(Math.max(...env)) * 2;
}

/** Power spectrum of `n` Hann-windowed samples from `start`. */
function spectrum(b: Float32Array, start: number, n: number): Float64Array {
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    re[i] = (b[start + i] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  }
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const t = re[i] as number;
      re[i] = re[j] as number;
      re[j] = t;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const c = a + len / 2;
        const xr = (re[c] as number) * cr - (im[c] as number) * ci;
        const xi = (re[c] as number) * ci + (im[c] as number) * cr;
        re[c] = (re[a] as number) - xr;
        im[c] = (im[a] as number) - xi;
        re[a] = (re[a] as number) + xr;
        im[a] = (im[a] as number) + xi;
        const t = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = t;
      }
    }
  }
  const mag = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) mag[i] = (re[i] as number) ** 2 + (im[i] as number) ** 2;
  return mag;
}

interface Spec {
  centroid: number;
  /** Energy between two frequencies. */
  band(lo: number, hi: number): number;
  /** Spectral flatness 2–16 kHz: near 0 = a few sharp partials, ~0.5 = noise. */
  flatness: number;
  mag: Float64Array;
}
function analyse(b: Float32Array, start = T0, n = 8192, sr = SR): Spec {
  const mag = spectrum(b, start, n);
  const hz = (i: number): number => (i * sr) / n;
  let num = 0;
  let den = 0;
  let logSum = 0;
  let sum = 0;
  let count = 0;
  for (let i = 1; i < mag.length; i++) {
    const m = mag[i] as number;
    num += hz(i) * m;
    den += m;
    if (hz(i) >= 2000 && hz(i) <= 16000) {
      logSum += Math.log(m + 1e-30);
      sum += m;
      count++;
    }
  }
  return {
    centroid: num / den,
    band(lo, hi) {
      let e = 0;
      for (let i = 1; i < mag.length; i++) if (hz(i) >= lo && hz(i) < hi) e += mag[i] as number;
      return e;
    },
    flatness: Math.exp(logSum / count) / (sum / count),
    mag,
  };
}
/** How alike two spectra are, 1.5–16 kHz: 1 = the same partials, near 0 =
 *  the partials have moved somewhere else. */
function spectralMatch(a: Spec, b: Spec, n = 8192): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 1; i < a.mag.length; i++) {
    const f = (i * SR) / n;
    if (f < 1500 || f > 16000) continue;
    const x = Math.sqrt(a.mag[i] as number);
    const y = Math.sqrt(b.mag[i] as number);
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return ab / Math.sqrt(aa * bb);
}
function correlation(a: Float32Array, b: Float32Array): number {
  let ab = 0;
  let aa = 0;
  let bb = 0;
  for (let i = 0; i < a.length; i++) {
    ab += (a[i] as number) * (b[i] as number);
    aa += (a[i] as number) ** 2;
    bb += (b[i] as number) ** 2;
  }
  return ab / Math.sqrt(aa * bb);
}

const open = (params: Record<string, number> = {}, extra: Partial<Drive> = {}): Float32Array =>
  run({ seconds: 1.5, open: at, params, ...extra }).l;

// ── The contract ────────────────────────────────────────────────────────────

describe('cymbal processor — contract', () => {
  it('registers, and declares 21 audio-rate params', () => {
    expect(Ctor).toBeTruthy();
    const d = Ctor.parameterDescriptors;
    expect(d.map((x) => x.name)).toEqual([
      'voice', 'tune', 'spread', 'ring', 'noise',
      'color', 'reso', 'body', 'air', 'damp',
      'closed_decay', 'open_decay', 'snap',
      'crash_decay', 'crash_tune', 'bloom', 'wash',
      'hpf', 'drive', 'width', 'level',
    ]);
    expect(d.every((x) => x.automationRate === 'a-rate')).toBe(true);
    for (const x of d) {
      expect(x.minValue).toBeLessThan(x.maxValue);
      expect(x.defaultValue).toBeGreaterThanOrEqual(x.minValue);
      expect(x.defaultValue).toBeLessThanOrEqual(x.maxValue);
    }
  });

  it('is exactly silent until something strikes it', () => {
    const { l, r } = run({ seconds: 0.5 });
    expect(peakOf(l)).toBe(0);
    expect(peakOf(r)).toBe(0);
  });

  it('returns to exact silence after a hit has rung out', () => {
    const { l, r } = run({ seconds: 1, closed: at });
    expect(peakOf(l, T0, T0 + ms(40))).toBeGreaterThan(0.2);
    expect(peakOf(l, ms(900), ms(1000))).toBe(0);
    expect(peakOf(r, ms(900), ms(1000))).toBe(0);
  });

  it('is deterministic: two fresh processors render the same samples', () => {
    const a = run({ seconds: 0.6, open: at, crash: pulseAt(T0 + ms(100)) });
    const b = run({ seconds: 0.6, open: at, crash: pulseAt(T0 + ms(100)) });
    expect(same(a.l, b.l)).toBe(true);
    expect(same(a.r, b.r)).toBe(true);
  });

  it('never goes above full scale, even with everything turned up', () => {
    const hot = { level: 12, drive: 1, reso: 1, noise: 1, snap: 1, body: 1, air: 1, wash: 1 };
    for (const drive of [0, 1]) {
      const { l, r } = run({
        seconds: 2,
        open: at,
        crash: at,
        accent: () => 1,
        params: { ...hot, drive },
      });
      expect(l.every(Number.isFinite)).toBe(true);
      expect(r.every(Number.isFinite)).toBe(true);
      expect(peakOf(l)).toBeLessThanOrEqual(1);
      expect(peakOf(r)).toBeLessThanOrEqual(1);
      expect(peakOf(l)).toBeGreaterThan(0.9);
    }
  });

  it('the default hits sit at a usable level with headroom left', () => {
    for (const input of HIT_INPUTS) {
      const { l } = run(hit(input, 1));
      expect(peakOf(l), input).toBeGreaterThan(0.35);
      expect(peakOf(l), input).toBeLessThan(0.85);
    }
  });

  it('carries no DC', () => {
    const { l } = run({ seconds: 2, open: at });
    let sum = 0;
    for (const v of l) sum += v;
    expect(Math.abs(sum / l.length)).toBeLessThan(1e-4);
  });

  it('stays stable and equally loud over a long run of hits', () => {
    const period = ms(250);
    const { l } = run({
      seconds: 60,
      closed: (n) => (n % period < PULSE ? 1 : 0),
      crash: (n) => (n % (period * 16) < PULSE ? 1 : 0),
    });
    expect(l.every(Number.isFinite)).toBe(true);
    expect(peakOf(l)).toBeLessThanOrEqual(1);
    // Two whole crash periods, each starting on a crash strike.
    const first = rmsOf(l, ms(4000), ms(8000));
    const last = rmsOf(l, ms(52000), ms(56000));
    expect(Math.abs(db(last / first))).toBeLessThan(1.5);
  });
});

// ── Articulations and inputs ────────────────────────────────────────────────

describe('cymbal processor — closed, open and crash', () => {
  it('the three dedicated inputs play three ring lengths of the same voice', () => {
    const closed = run({ seconds: 4, closed: at }).l;
    const opened = run({ seconds: 4, open: at }).l;
    const crash = run({ seconds: 4, crash: at }).l;
    const tClosed = ringMs(closed);
    const tOpen = ringMs(opened);
    const tCrash = ringMs(crash);
    expect(tClosed).toBeGreaterThan(30);
    expect(tClosed).toBeLessThan(70);
    expect(tOpen).toBeGreaterThan(tClosed * 4);
    expect(tOpen).toBeLessThan(550);
    expect(tCrash).toBeGreaterThan(tOpen * 2.5);
    expect(tCrash).toBeLessThan(1900);
    // Closed and open are the same body with the same settings: the first few
    // milliseconds are the same sound.
    expect(correlation(closed.subarray(T0, T0 + ms(3)), opened.subarray(T0, T0 + ms(3)))).toBeGreaterThan(0.98);
  });

  it('trigger_in plays whatever VOICE selects, sample for sample', () => {
    for (let voice = 0; voice < 3; voice++) {
      const viaSelector = run({ seconds: 0.6, trig: at, params: { voice } });
      const viaInput = run(hit(HIT_INPUTS[voice] as HitInput, 0.6));
      expect(same(viaSelector.l, viaInput.l)).toBe(true);
      expect(same(viaSelector.r, viaInput.r)).toBe(true);
    }
  });

  it('VOICE is read at the trigger edge, so a voice CV that steps with the trigger is honoured', () => {
    // An audio-rate voice value that jumps from CLOSED to CRASH on the very
    // sample the trigger rises: the hit must be the crash.
    vi.stubGlobal('sampleRate', SR);
    const proc = new Ctor();
    const total = ms(700);
    const out = new Float32Array(total);
    const params: Record<string, Float32Array> = {};
    for (const desc of Ctor.parameterDescriptors) params[desc.name] = new Float32Array([desc.defaultValue]);
    for (let g = 0; g < total; g += BLOCK) {
      const voice = new Float32Array(BLOCK);
      const trig = new Float32Array(BLOCK);
      for (let i = 0; i < BLOCK; i++) {
        voice[i] = g + i >= T0 + 40 ? 2 : 0;
        trig[i] = g + i >= T0 + 40 && g + i < T0 + 40 + PULSE ? 1 : 0;
      }
      const silent = (): Float32Array[] => [new Float32Array(BLOCK)];
      const oL = new Float32Array(BLOCK);
      proc.process([[trig], silent(), silent(), silent(), silent(), silent(), silent()], [[oL, new Float32Array(BLOCK)]], { ...params, voice });
      out.set(oL.subarray(0, Math.min(BLOCK, total - g)), g);
    }
    // T0 + 40 is mid-block (not a multiple of 128), so a per-block read of
    // the voice would have played the closed hat.
    expect((T0 + 40) % BLOCK).not.toBe(0);
    expect(ringMs(out, T0 + 40)).toBeGreaterThan(400);
  });

  it('a trigger is an edge: a long gate plays one hit, the same as a short pulse', () => {
    const short = run({ seconds: 1, open: pulseAt(T0, 1) }).l;
    const held = run({ seconds: 1, open: (n) => (n >= T0 ? 1 : 0) }).l;
    expect(same(short, held)).toBe(true);
    // And a level just under the threshold plays nothing.
    expect(peakOf(run({ seconds: 0.3, open: (n) => (n >= T0 ? 0.49 : 0) }).l)).toBe(0);
  });

  it('a closed hit chokes a ringing open hat', () => {
    const tClosed = T0 + ms(150);
    const alone = run({ seconds: 1, open: at }).l;
    const choked = run({ seconds: 1, open: at, closed: pulseAt(tClosed) }).l;
    // Identical until the closed hit lands.
    expect(same(alone.subarray(0, tClosed), choked.subarray(0, tClosed))).toBe(true);
    // 60 ms later the open hat alone is still ringing; the choked one is gone.
    const w0 = tClosed + ms(60);
    const w1 = tClosed + ms(80);
    expect(rmsOf(alone, w0, w1)).toBeGreaterThan(1e-3);
    expect(db(rmsOf(choked, w0, w1) / rmsOf(alone, w0, w1))).toBeLessThan(-20);
  });

  it('an open hit after a closed one opens the hat again', () => {
    const closedThenOpen = run({ seconds: 1, closed: at, open: pulseAt(T0 + ms(20)) }).l;
    expect(ringMs(closedThenOpen)).toBeGreaterThan(300);
  });

  it('the crash has its own body: hats played over it do not cut it off', () => {
    const crashAlone = run({ seconds: 1.2, crash: at }).l;
    const withHats = run({
      seconds: 1.2,
      crash: at,
      closed: (n) => (n > T0 && (n - T0) % ms(125) < PULSE && n < T0 + ms(600) ? 1 : 0),
    }).l;
    // Well after the last closed hit has died, the crash is where it would be alone.
    const w0 = T0 + ms(800);
    const w1 = T0 + ms(1000);
    expect(rmsOf(crashAlone, w0, w1)).toBeGreaterThan(1e-3);
    expect(Math.abs(db(rmsOf(withHats, w0, w1) / rmsOf(crashAlone, w0, w1)))).toBeLessThan(0.5);
  });

  it('when hits land on the same sample, a dedicated input beats the selector and open beats closed', () => {
    const openAlone = run({ seconds: 0.6, open: at }).l;
    expect(same(run({ seconds: 0.6, open: at, closed: at }).l, openAlone)).toBe(true);
    expect(same(run({ seconds: 0.6, open: at, trig: at, params: { voice: 0 } }).l, openAlone)).toBe(true);
    // The selector on CRASH plus a hat input plays both bodies.
    const both = run({ seconds: 0.6, crash: at, closed: at }).l;
    expect(same(run({ seconds: 0.6, trig: at, closed: at, params: { voice: 2 } }).l, both)).toBe(true);
  });

  it('crash-only controls leave the hats alone, and hat decays leave the crash alone', () => {
    const hat = run({ seconds: 0.8, open: at }).l;
    const crashOnly: Record<string, number>[] = [{ crash_decay: 8000 }, { crash_tune: 12 }, { bloom: 150 }, { wash: 1 }];
    for (const over of crashOnly) {
      expect(same(run({ seconds: 0.8, open: at, params: over }).l, hat)).toBe(true);
    }
    const crash = run({ seconds: 0.8, crash: at }).l;
    const hatOnly: Record<string, number>[] = [{ closed_decay: 400 }, { open_decay: 4000 }];
    for (const over of hatOnly) {
      expect(same(run({ seconds: 0.8, crash: at, params: over }).l, crash)).toBe(true);
    }
  });
});

// ── choke_in, accent_in, pitch_cv ───────────────────────────────────────────

describe('cymbal processor — choke, accent and pitch inputs', () => {
  it('choke_in is a level: it damps while high, on both bodies', () => {
    const c0 = T0 + ms(100);
    const c1 = T0 + ms(250);
    const free = run({ seconds: 0.5, crash: at, open: at }).l;
    const choked = run({
      seconds: 0.5,
      crash: at,
      open: at,
      choke: (n) => (n >= c0 && n < c1 ? 1 : 0),
    }).l;
    expect(same(free.subarray(0, c0), choked.subarray(0, c0))).toBe(true);
    // 15 ms into the hold it is already 20 dB down; by 70 ms it is silent.
    expect(db(rmsOf(choked, c0 + ms(15), c0 + ms(20)) / rmsOf(free, c0 + ms(15), c0 + ms(20)))).toBeLessThan(-20);
    expect(rmsOf(free, c0 + ms(70), c1)).toBeGreaterThan(1e-3);
    expect(peakOf(choked, c0 + ms(70), c1)).toBe(0);
    // The energy is gone, not masked: releasing the choke brings nothing back.
    expect(peakOf(choked, c1, choked.length)).toBe(0);
  });

  it('a hit under a held choke is a short muted tick; a hit after release rings in full', () => {
    const held = run({ seconds: 1, crash: at, choke: () => 1 }).l;
    expect(peakOf(held)).toBeGreaterThan(0.05);
    expect(ringMs(held)).toBeLessThan(45);
    const released = T0 + ms(100);
    const after = run({
      seconds: 3,
      crash: pulseAt(released + ms(10)),
      choke: (n) => (n < released ? 1 : 0),
    }).l;
    expect(ringMs(after, released + ms(10))).toBeGreaterThan(1000);
  });

  it('accent is read at the strike: louder, longer and brighter', () => {
    const soft = open();
    const hard = open({}, { accent: () => 1 });
    expect(rmsOf(hard, T0, T0 + ms(300)) / rmsOf(soft, T0, T0 + ms(300))).toBeGreaterThan(1.4);
    expect(ringMs(hard) / ringMs(soft)).toBeGreaterThan(1.15);
    expect(analyse(hard).centroid).toBeGreaterThan(analyse(soft).centroid * 1.02);
    // Latched: an accent that arrives after the strike changes nothing.
    const late = open({}, { accent: (n) => (n > T0 + ms(1) ? 1 : 0) });
    expect(same(late, soft)).toBe(true);
  });

  it('pitch_cv moves the whole voice up and down', () => {
    const lo = analyse(open({ color: 3500 }, { pitch: () => -1 })).centroid;
    const mid = analyse(open({ color: 3500 })).centroid;
    const hi = analyse(open({ color: 3500 }, { pitch: () => 1 })).centroid;
    expect(mid / lo).toBeGreaterThan(1.25);
    expect(hi / mid).toBeGreaterThan(1.25);
  });
});

// ── Every control, at the ends of its range ─────────────────────────────────

describe('cymbal processor — what each control does to the sound', () => {
  it('TUNE and SPREAD move the partials somewhere else', () => {
    const pure = { noise: 0, ring: 0, reso: 0.6 };
    const ref = analyse(open(pure));
    expect(spectralMatch(ref, analyse(open(pure)))).toBeCloseTo(1, 9);
    expect(spectralMatch(ref, analyse(open({ ...pure, tune: 150 })))).toBeLessThan(0.6);
    expect(spectralMatch(ref, analyse(open({ ...pure, tune: 420 })))).toBeLessThan(0.6);
    expect(spectralMatch(ref, analyse(open({ ...pure, spread: 0 })))).toBeLessThan(0.6);
    expect(spectralMatch(ref, analyse(open({ ...pure, spread: 1 })))).toBeLessThan(0.6);
    // …without changing how loud the voice is.
    const level = (p: Record<string, number>): number => rmsOf(open({ ...pure, ...p }), T0, T0 + ms(200));
    expect(Math.abs(db(level({ tune: 100 }) / level({})))).toBeLessThan(3);
    expect(Math.abs(db(level({ tune: 1000 }) / level({})))).toBeLessThan(3);
  });

  it('RING and NOISE fill the gaps between the partials', () => {
    const bare = analyse(open({ noise: 0, ring: 0 })).flatness;
    const ringed = analyse(open({ noise: 0, ring: 1 })).flatness;
    const half = analyse(open({ noise: 0.5 })).flatness;
    const noisy = analyse(open({ noise: 1 })).flatness;
    expect(ringed).toBeGreaterThan(bare * 10);
    expect(half).toBeGreaterThan(ringed);
    expect(noisy).toBeGreaterThan(half);
    expect(noisy).toBeGreaterThan(0.35);
    // NOISE is a crossfade, not a volume: both ends are about as loud.
    const metal = rmsOf(open({ noise: 0 }), T0, T0 + ms(200));
    const noise = rmsOf(open({ noise: 1 }), T0, T0 + ms(200));
    expect(Math.abs(db(noise / metal))).toBeLessThan(3);
  });

  it('COLOR moves the whole tone from dark to bright', () => {
    const lo = analyse(open({ color: 2000 })).centroid;
    const mid = analyse(open({ color: 4900 })).centroid;
    const hi = analyse(open({ color: 12000 })).centroid;
    expect(mid).toBeGreaterThan(lo * 1.3);
    expect(hi).toBeGreaterThan(mid * 1.3);
    expect(hi / lo).toBeGreaterThan(2.2);
  });

  it('RESO narrows the bands from a wash to a ring, at about the same loudness', () => {
    const iso = { noise: 1, color: 5000, body: 0, air: 0, damp: 0 };
    const contrast = (reso: number): number => {
      const s = analyse(open({ ...iso, reso }));
      return 10 * Math.log10(s.band(4500, 5500) / s.band(9000, 11000));
    };
    expect(contrast(0)).toBeLessThan(3);
    expect(contrast(0.5)).toBeGreaterThan(contrast(0) + 6);
    expect(contrast(1)).toBeGreaterThan(contrast(0.5) + 6);
    const loud = (reso: number): number => rmsOf(open({ reso }), T0, T0 + ms(200));
    expect(Math.abs(db(loud(0) / loud(0.3)))).toBeLessThan(3);
    expect(Math.abs(db(loud(1) / loud(0.3)))).toBeLessThan(3);
  });

  it('BODY brings up the low band and AIR the high band', () => {
    const lowVsMid = (body: number): number => {
      const s = analyse(open({ body }));
      return 10 * Math.log10(s.band(2600, 4100) / s.band(5800, 8200));
    };
    const highVsMid = (air: number): number => {
      const s = analyse(open({ air }));
      return 10 * Math.log10(s.band(10500, 15000) / s.band(5800, 8200));
    };
    expect(lowVsMid(0.5)).toBeGreaterThan(lowVsMid(0) + 4);
    expect(lowVsMid(1)).toBeGreaterThan(lowVsMid(0.5) + 2);
    expect(highVsMid(0.5)).toBeGreaterThan(highVsMid(0) + 1.5);
    expect(highVsMid(1)).toBeGreaterThan(highVsMid(0.5) + 1.5);
  });

  it('DAMP makes the tail darker than the strike', () => {
    const late = (damp: number): { early: number; late: number } => {
      const b = open({ damp, open_decay: 1000 });
      return {
        early: analyse(b, T0, 4096).centroid,
        late: analyse(b, T0 + ms(250), 4096).centroid,
      };
    };
    const none = late(0);
    const full = late(1);
    // With no damping the tail has the same tone as the strike.
    expect(Math.abs(none.late / none.early - 1)).toBeLessThan(0.1);
    expect(late(0.5).late).toBeLessThan(none.late * 0.9);
    expect(full.late).toBeLessThan(none.late * 0.65);
    expect(full.late).toBeLessThan(full.early * 0.8);
  });

  it('each decay knob sets how long its own articulation rings, across its whole range', () => {
    const cases = [
      { input: 'closed', id: 'closed_decay', min: 10, def: 60, max: 400 },
      { input: 'open', id: 'open_decay', min: 100, def: 500, max: 4000 },
      { input: 'crash', id: 'crash_decay', min: 300, def: 1800, max: 8000 },
    ] as const;
    for (const c of cases) {
      const ring = (value: number): number =>
        ringMs(run(hit(c.input, (value / 1000) * 1.3 + 0.3, { [c.id]: value, damp: 0, snap: 0, bloom: 0 })).l);
      // With no damping the knob reads true: within 15 % of the ring time
      // (± two of the 2 ms frames the ring is measured in).
      for (const value of [c.min, c.def, c.max]) {
        const measured = ring(value);
        expect(measured, `${c.id} ${value}`).toBeGreaterThan(value * 0.85 - 4);
        expect(measured, `${c.id} ${value}`).toBeLessThan(value * 1.15 + 4);
      }
    }
  });

  it('the decay knobs read the same at 44.1, 48 and 96 kHz', () => {
    for (const sr of [44100, 48000, 96000]) {
      const t0 = Math.round(0.05 * sr);
      const { l } = run({
        seconds: 1,
        sr,
        open: (n) => (n >= t0 && n < t0 + 200 ? 1 : 0),
        params: { damp: 0, snap: 0 },
      });
      const measured = ringMs(l, t0, -60, sr);
      expect(measured, `${sr} Hz`).toBeGreaterThan(500 * 0.85);
      expect(measured, `${sr} Hz`).toBeLessThan(500 * 1.15);
      // And the tone lands in the same place.
      const c = analyse(l, t0, sr > 50000 ? 16384 : 8192, sr);
      const inBand = c.band(2000, 16000) / c.band(20, sr / 2);
      expect(inBand, `${sr} Hz`).toBeGreaterThan(0.7);
    }
  });

  it('SNAP adds a tick at the strike and nothing after it', () => {
    const closed = (snap: number): Float32Array => run({ seconds: 0.4, closed: at, params: { snap } }).l;
    const none = closed(0);
    const full = closed(1);
    expect(rmsOf(full, T0, T0 + ms(2)) / rmsOf(none, T0, T0 + ms(2))).toBeGreaterThan(1.35);
    expect(rmsOf(closed(0.5), T0, T0 + ms(2))).toBeGreaterThan(rmsOf(none, T0, T0 + ms(2)) * 1.1);
    const late0 = rmsOf(none, T0 + ms(12), T0 + ms(25));
    const late1 = rmsOf(full, T0 + ms(12), T0 + ms(25));
    expect(Math.abs(db(late1 / late0))).toBeLessThan(0.5);
  });

  it('CRASH TUNE moves the crash from a low gong to a small splash', () => {
    const cent = (crash_tune: number): number =>
      analyse(run({ seconds: 1.5, crash: at, params: { crash_tune, color: 4000 } }).l, T0 + ms(50)).centroid;
    expect(cent(-7)).toBeGreaterThan(cent(-24) * 1.2);
    expect(cent(12)).toBeGreaterThan(cent(-7) * 1.3);
    expect(cent(12) / cent(-24)).toBeGreaterThan(1.9);
  });

  it('BLOOM turns the crash from a hit into a swell', () => {
    const crash = (bloom: number): Float32Array => run({ seconds: 1, crash: at, params: { bloom, snap: 0 } }).l;
    const hit = crash(0);
    const swell = crash(150);
    expect(timeToPeakMs(hit)).toBeLessThan(12);
    expect(timeToPeakMs(swell)).toBeGreaterThan(60);
    expect(rmsOf(hit, T0, T0 + ms(4)) / rmsOf(swell, T0, T0 + ms(4))).toBeGreaterThan(4);
    // The swell still arrives at about the same level.
    expect(Math.abs(db(peakOf(swell) / peakOf(hit)))).toBeLessThan(3);
  });

  it('WASH makes the crash noisier and fuller', () => {
    const crash = (wash: number): Spec => analyse(run({ seconds: 1.5, crash: at, params: { wash } }).l, T0 + ms(50));
    const dry = crash(0);
    const wet = crash(1);
    expect(crash(0.5).flatness).toBeGreaterThan(dry.flatness * 1.3);
    expect(wet.flatness).toBeGreaterThan(dry.flatness * 1.6);
  });

  it('HPF takes the low end off', () => {
    const tilt = (hpf: number): number => {
      const s = analyse(open({ hpf, color: 2500, body: 1 }));
      return 10 * Math.log10(s.band(200, 2000) / s.band(8000, 16000));
    };
    expect(tilt(1400)).toBeLessThan(tilt(100) - 2);
    expect(tilt(8000)).toBeLessThan(tilt(1400) - 15);
  });

  it('DRIVE thickens the tail without moving the peak much', () => {
    const measure = (drive: number): { peak: number; rms: number } => {
      const b = open({ drive });
      return { peak: peakOf(b), rms: rmsOf(b, T0, T0 + ms(300)) };
    };
    const clean = measure(0);
    const half = measure(0.5);
    const full = measure(1);
    expect(half.rms).toBeGreaterThan(clean.rms * 1.4);
    expect(full.rms).toBeGreaterThan(half.rms * 1.2);
    expect(full.peak / full.rms).toBeLessThan((clean.peak / clean.rms) * 0.6);
    expect(Math.abs(db(full.peak / clean.peak))).toBeLessThan(3);
  });

  it('WIDTH goes from exact mono to two unrelated channels, at the same level per channel', () => {
    const mono = run({ seconds: 1, open: at, params: { width: 0 } });
    expect(same(mono.l, mono.r)).toBe(true);
    const half = run({ seconds: 1, open: at, params: { width: 0.5 } });
    const wide = run({ seconds: 1, open: at, params: { width: 1 } });
    const cHalf = correlation(half.l, half.r);
    expect(cHalf).toBeGreaterThan(0.3);
    expect(cHalf).toBeLessThan(0.9);
    expect(Math.abs(correlation(wide.l, wide.r))).toBeLessThan(0.15);
    for (const x of [half, wide]) {
      expect(Math.abs(db(rmsOf(x.l) / rmsOf(mono.l)))).toBeLessThan(1);
      expect(Math.abs(db(rmsOf(x.r) / rmsOf(mono.l)))).toBeLessThan(1);
    }
  });

  it('LEVEL is in dB and runs into the final soft bound', () => {
    const loud = (level: number): number => rmsOf(open({ level }), T0, T0 + ms(300));
    const unity = loud(0);
    // −24 dB is in the straight part of the curve: very nearly 1/16.
    expect(db(loud(-24) / unity)).toBeGreaterThan(-25);
    expect(db(loud(-24) / unity)).toBeLessThan(-22.5);
    // +12 dB is louder, but less than 12 dB louder: it leans into the bound.
    expect(db(loud(12) / unity)).toBeGreaterThan(7);
    expect(db(loud(12) / unity)).toBeLessThan(12);
  });
});

// ── The audio path allocates nothing ────────────────────────────────────────

describe('cymbal processor — no allocation on the audio path', () => {
  /** Strip comments, then report anything that creates an object per call. */
  function allocations(source: string): string[] {
    const code = source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    const rules: [string, RegExp][] = [
      ['new', /\bnew\s+[A-Za-z_]/],
      ['arrow function', /=>/],
      ['function expression', /(?:=|\(|,|:|\breturn)\s*function\b/],
      ['array literal', /(?:=|\(|,|\breturn)\s*\[/],
      ['object literal', /(?:=|\(|,|\breturn)\s*\{/],
      ['template string', /`/],
      ['array method', /\.(?:map|filter|slice|concat|forEach|reduce|from|of)\(/],
    ];
    return rules.filter(([, re]) => re.test(code)).map(([name]) => name);
  }
  const read = (rel: string): string => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf8');

  it('the scanner flags each kind of allocation it claims to (negative control)', () => {
    expect(allocations('const a = new Float32Array(2);')).toEqual(['new']);
    expect(allocations('const f = (x) => x;')).toContain('arrow function');
    expect(allocations('const f = function () {};')).toEqual(['function expression']);
    expect(allocations('export function step(a: number): void {}')).toEqual([]);
    expect(allocations('const a = [1, 2];')).toEqual(['array literal']);
    expect(allocations('return { l, r };')).toEqual(['object literal']);
    expect(allocations('const s = `${a}`;')).toEqual(['template string']);
    expect(allocations('xs.map(f);')).toEqual(['array method']);
    // Indexing, blocks and comments are not allocations.
    expect(allocations('if (a) { b[0] = c[1]; } // new Thing() => []')).toEqual([]);
  });

  it('process() creates nothing per block', () => {
    const src = read('./cymbal.ts');
    const start = src.indexOf('  private readParams(');
    const end = src.indexOf("registerProcessor('cymbal'");
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const body = src.slice(start, end);
    expect(body).toContain('process(');
    expect(allocations(body)).toEqual([]);
  });

  it('the core creates nothing after makeCymbalState()', () => {
    const src = read('./lib/cymbal-dsp.ts');
    const start = src.indexOf('// ── Control-rate updates');
    expect(start).toBeGreaterThan(0);
    const body = src.slice(start);
    for (const fn of ['cymbalBodyControl', 'cymbalOutputControl', 'cymbalStrike', 'cymbalBodyStep', 'cymbalStep']) {
      expect(body).toContain(`function ${fn}(`);
    }
    expect(allocations(body)).toEqual([]);
  });
});
