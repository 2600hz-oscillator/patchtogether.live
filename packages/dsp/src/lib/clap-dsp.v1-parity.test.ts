// CLAP — does a rack saved with the FIRST clap still sound the same?
//
// The first clap had ten params and one mono output. A saved rack stores only
// what the user touched, by param id, and there is no migration step. The
// rework added sixteen params and a stereo pair, and its promise is that the
// mono output (`audio_out`) is unchanged for every setting an old rack could
// hold, because every new param defaults to a value that skips its stage.
//
// This file checks that promise the only way that covers the whole old param
// space: it runs the old code (kept verbatim in clap-v1-oracle.fixture.ts and
// clap-v1-oracle-worklet.fixture.ts) beside the new code and compares every
// sample. The bar is a maximum difference of EXACTLY ZERO, not a tolerance.
//
// WHAT THIS CANNOT SEE. It compares the DSP and the worklet wrapper. It does
// not load a rack file and it does not run the module factory: a factory that
// wired `audio_out` to the wrong worklet output would pass here. Those are
// covered web-side by clap-saved-rack.test.ts (the envelope loads with its
// cables) and clap-factory-strike.test.ts (which output each jack is wired to).
//
// NEGATIVE CONTROLS at the bottom prove the comparison can fail: one moves a
// new param off its default, one moves a legacy param on one side only.

import { describe, it, expect, beforeAll } from 'vitest';
import {
  CLAP_DEFAULTS,
  clapStep,
  clapStepStereo,
  makeClapState,
  xorshift32,
  type ClapParams,
} from './clap-dsp';
import {
  CLAP_DEFAULTS as V1_DEFAULTS,
  clapStep as v1Step,
  makeClapState as v1MakeState,
  type ClapParams as V1Params,
} from './clap-v1-oracle.fixture';

// A tiny seeded generator for the sweep (so a failure reproduces).
function makeRand(seed: number): () => number {
  let x = seed >>> 0 || 1;
  return () => {
    x = xorshift32(x);
    return x / 0xffffffff;
  };
}

/** The ten legacy params + three CV values, as an old rack could hold them. */
interface LegacySetting {
  pulses: number;
  spread: number;
  tone: number;
  width: number;
  tail: number;
  color: number;
  snap: number;
  drive: number;
  level: number;
  toneCv: number;
  tailCv: number;
  spreadCv: number;
}

const LEGACY_KEYS: ReadonlyArray<keyof LegacySetting> = [
  'pulses', 'spread', 'tone', 'width', 'tail', 'color', 'snap', 'drive', 'level',
  'toneCv', 'tailCv', 'spreadCv',
];

function randomSetting(r: () => number): LegacySetting {
  const lerp = (lo: number, hi: number) => lo + (hi - lo) * r();
  // One draw in five lands a param exactly on a rail: the rails are where a
  // clamp or an "off" gate is most likely to differ between two codes.
  const rail = (lo: number, hi: number) => {
    const u = r();
    return u < 0.1 ? lo : u < 0.2 ? hi : lerp(lo, hi);
  };
  return {
    pulses: 2 + Math.floor(r() * 4),
    spread: rail(4, 25),
    tone: rail(400, 3000),
    width: rail(0, 1),
    tail: rail(30, 800),
    color: rail(0, 1),
    snap: rail(0, 1),
    drive: rail(0, 1),
    level: rail(-24, 12),
    toneCv: r() < 0.5 ? 0 : lerp(-1.5, 1.5),
    tailCv: r() < 0.5 ? 0 : lerp(-1.5, 1.5),
    spreadCv: r() < 0.5 ? 0 : lerp(-1.5, 1.5),
  };
}

function toV1(s: LegacySetting): V1Params {
  return { ...V1_DEFAULTS, ...s };
}
function toNew(s: LegacySetting): ClapParams {
  // Every param the rework added stays at its default: that is what a rack
  // saved before the rework gets, because it has no value stored for them.
  return { ...CLAP_DEFAULTS, ...s };
}

interface Diff {
  max: number;
  at: number;
  peak: number;
}

/**
 * Render both cores over the same trigger / accent / param script and return
 * the largest per-sample difference. `mutate` runs once per sample on BOTH
 * param objects, so params can move while the voice rings.
 */
function compareCores(
  sr: number,
  total: number,
  setting: LegacySetting,
  trigAt: (n: number) => number,
  accentAt: (n: number) => number,
  mutate?: (n: number, a: V1Params, b: ClapParams) => void,
  viaStereo = false,
): Diff {
  const pa = toV1(setting);
  const pb = toNew(setting);
  const sa = v1MakeState();
  const sb = makeClapState();
  const frame = new Float64Array(3);
  let max = 0;
  let at = -1;
  let peak = 0;
  for (let n = 0; n < total; n++) {
    if (mutate) mutate(n, pa, pb);
    const t = trigAt(n);
    const acc = accentAt(n);
    const a = v1Step(t, acc, pa, sr, sa);
    let b: number;
    if (viaStereo) {
      clapStepStereo(t, acc, pb, sr, sb, frame);
      b = frame[0] as number;
    } else {
      b = clapStep(t, acc, pb, sr, sb);
    }
    const d = Math.abs(a - b);
    // NaN must fail loudly, not compare as "no difference".
    if (!(d <= max)) {
      max = d;
      at = n;
    }
    if (Math.abs(a) > peak) peak = Math.abs(a);
  }
  return { max, at, peak };
}

/** A 2 ms trigger pulse starting at each listed sample. */
function pulsesAt(starts: readonly number[], sr: number): (n: number) => number {
  const len = Math.round(0.002 * sr);
  return (n) => {
    for (const s of starts) if (n >= s && n < s + len) return 1;
    return 0;
  };
}

describe('clap v1 parity — the pure core', () => {
  it('the legacy defaults are unchanged', () => {
    for (const k of LEGACY_KEYS) expect(CLAP_DEFAULTS[k], k).toBe(V1_DEFAULTS[k]);
  });

  it('default hit: identical sample for sample, and it is a real hit', () => {
    const sr = 48000;
    const d = compareCores(sr, sr, { ...V1_DEFAULTS }, pulsesAt([480], sr), () => 0);
    expect(d.peak).toBeGreaterThan(0.2);
    expect(d.max).toBe(0);
  });

  it('120 random legacy settings over 3 sample rates: max difference is exactly 0', () => {
    const r = makeRand(0x51ab1e);
    let worst = 0;
    let worstCase = '';
    let quietest = Infinity;
    for (const sr of [44100, 48000, 96000]) {
      for (let i = 0; i < 40; i++) {
        const setting = randomSetting(r);
        const accent = r() < 0.5 ? 0 : r();
        // Three strikes: one from rest, one that lands while the room is
        // still ringing, one after a gap. Re-striking mid-ring is the case
        // where stale state from one hit could leak into the next.
        const t0 = Math.round(0.01 * sr);
        const t1 = t0 + Math.round((0.03 + 0.2 * r()) * sr);
        const t2 = t1 + Math.round((0.25 + 0.3 * r()) * sr);
        const total = t2 + Math.round(0.35 * sr);
        const d = compareCores(sr, total, setting, pulsesAt([t0, t1, t2], sr), () => accent);
        if (d.peak < quietest) quietest = d.peak;
        if (d.max > worst) {
          worst = d.max;
          worstCase = `sr=${sr} #${i} at sample ${d.at}: ${JSON.stringify(setting)}`;
        }
      }
    }
    // Every case made sound: a sweep of silent renders would pass vacuously.
    expect(quietest).toBeGreaterThan(0.005);
    expect(worst, worstCase).toBe(0);
  }, 30_000);

  it('params moving while the voice rings: still exactly 0', () => {
    const sr = 48000;
    const r = makeRand(0xc1a9);
    let worst = 0;
    for (let i = 0; i < 40; i++) {
      const from = randomSetting(r);
      const to = randomSetting(r);
      const total = Math.round(0.9 * sr);
      // Glide every continuous legacy param from one setting to the other
      // across the render, and wobble the three CVs at audio-ish rates.
      const mutate = (n: number, a: V1Params, b: ClapParams): void => {
        const x = n / total;
        for (const k of LEGACY_KEYS) {
          if (k === 'pulses') continue;
          const v = from[k] + (to[k] - from[k]) * x;
          a[k] = v;
          b[k] = v;
        }
        const w = Math.sin((2 * Math.PI * 7 * n) / sr);
        a.toneCv = b.toneCv = 0.8 * w;
        a.tailCv = b.tailCv = -0.6 * w;
        a.spreadCv = b.spreadCv = 0.5 * w;
      };
      const starts = [480, 480 + Math.round(0.2 * sr), 480 + Math.round(0.55 * sr)];
      const d = compareCores(sr, total, from, pulsesAt(starts, sr), () => 0.5, mutate);
      if (d.max > worst) worst = d.max;
      expect(d.peak).toBeGreaterThan(0.005);
    }
    expect(worst).toBe(0);
  });

  it('long silence after a hit, then another hit: still exactly 0', () => {
    // The new core stops running its noise generator once the voice has
    // decayed to nothing, and stops running the drive's oversampler once that
    // has drained. Both are only right if a later strike starts from exactly
    // the state the old code would have had. 12 s is past the point where the
    // room envelope flushes to zero (about 6.7 × the 800 ms tail).
    const sr = 48000;
    const setting: LegacySetting = { ...V1_DEFAULTS, tail: 800, drive: 0.7 };
    const second = Math.round(12 * sr);
    const total = second + Math.round(0.5 * sr);
    const d = compareCores(sr, total, setting, pulsesAt([480, second], sr), () => 0);
    expect(d.peak).toBeGreaterThan(0.2);
    expect(d.max).toBe(0);
  });

  it('drive switched off and on while silent and while ringing: still exactly 0', () => {
    const sr = 48000;
    const total = Math.round(2.4 * sr);
    const mutate = (n: number, a: V1Params, b: ClapParams): void => {
      // Off for 0.3–0.5 s (mid-ring), on again, off across the silence
      // 1.0–1.6 s, on again before the last hit.
      const t = n / sr;
      const v = (t > 0.3 && t < 0.5) || (t > 1.0 && t < 1.6) ? 0 : 0.6;
      a.drive = v;
      b.drive = v;
    };
    const starts = [480, Math.round(0.28 * sr), Math.round(0.9 * sr), Math.round(1.9 * sr)];
    const d = compareCores(
      sr, total, { ...V1_DEFAULTS, tail: 400 }, pulsesAt(starts, sr), () => 0, mutate,
    );
    expect(d.peak).toBeGreaterThan(0.2);
    expect(d.max).toBe(0);
  });

  it('the stereo entry point writes the same mono sample as the mono one', () => {
    const sr = 48000;
    const r = makeRand(0x5e7e0);
    for (let i = 0; i < 20; i++) {
      const d = compareCores(
        sr, Math.round(0.6 * sr), randomSetting(r), pulsesAt([480, 9000], sr), () => 0.3,
        undefined, true,
      );
      expect(d.max).toBe(0);
    }
  });

  it('STEREO never reaches the mono output, at any width', () => {
    // `stereo` is the one new param whose default (0.5) is not "off": the
    // side it controls exists only on the left/right pair.
    const sr = 48000;
    for (const stereo of [0, 0.25, 0.5, 1]) {
      const d = compareCores(
        sr, Math.round(0.6 * sr), { ...V1_DEFAULTS, drive: 0.6 }, pulsesAt([480], sr), () => 0,
        (_n, _a, b) => { b.stereo = stereo; },
      );
      expect(d.max, `stereo=${stereo}`).toBe(0);
    }
  });
});

describe('clap v1 parity — negative controls (the comparison can fail)', () => {
  const sr = 48000;
  const total = Math.round(0.6 * sr);
  const trig = pulsesAt([480], sr);

  // Each new param, moved off its default, must change the mono output.
  // (`stereo` is absent on purpose: see the test above.)
  const moved: ReadonlyArray<readonly [keyof ClapParams, number]> = [
    ['loose', 0.6],
    ['burstDecay', 2.5],
    ['build', 0.7],
    ['body', 0.6],
    ['air', 0.6],
    ['roomTone', 0.6],
    ['gate', 0.7],
    ['roomEarly', 1],
    ['crush', 0.5],
    ['lowCut', 400],
    ['tilt', 0.6],
    ['attack', 0.7],
    ['sustain', 0.7],
    ['glue', 0.6],
    ['ceiling', 0.6],
  ];
  for (const [key, value] of moved) {
    it(`moving ${key} off its default is seen`, () => {
      const d = compareCores(sr, total, { ...V1_DEFAULTS }, trig, () => 0, (_n, _a, b) => {
        b[key] = value;
      });
      expect(d.max).toBeGreaterThan(1e-4);
    });
  }

  it('a legacy param that differs between the two sides is seen', () => {
    const d = compareCores(sr, total, { ...V1_DEFAULTS }, trig, () => 0, (_n, _a, b) => {
      b.tone = 1001;
    });
    expect(d.max).toBeGreaterThan(1e-4);
  });
});

// ── The worklet wrappers, old beside new ────────────────────────────────────

type Proc = {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};
type ProcCtor = new () => Proc;

const WSR = 48000;
let OldProc: ProcCtor;
let NewProc: ProcCtor;

async function capture(load: () => Promise<unknown>): Promise<ProcCtor> {
  const g = globalThis as unknown as { registerProcessor?: (n: string, c: ProcCtor) => void };
  const prev = g.registerProcessor;
  let got: ProcCtor | null = null;
  g.registerProcessor = (_n, ctor) => {
    got = ctor;
  };
  await load();
  g.registerProcessor = prev;
  if (!got) throw new Error('processor did not register');
  return got;
}

beforeAll(async () => {
  (globalThis as unknown as { sampleRate: number }).sampleRate = WSR;
  OldProc = await capture(() => import('./clap-v1-oracle-worklet.fixture'));
  NewProc = await capture(() => import('../clap'));
});

const LEGACY_WORKLET_PARAMS: Readonly<Record<string, number>> = {
  pulses: 3, spread: 10, tone: 1000, width: 0.5, tail: 150,
  color: 0.15, snap: 0.5, drive: 0.2, level: 0, strike: 0,
};

/**
 * Drive both processors with the same blocks. The OLD one is given exactly
 * what the old factory gave it: five inputs, one output, ten params. The NEW
 * one is given what the new factory gives it: six inputs (choke unpatched =
 * silent), three outputs, and no values at all for the sixteen new params, so
 * they sit at their descriptor defaults the way they do for an old rack.
 */
function compareWorklets(
  seconds: number,
  paramsAt: (block: number) => Record<string, number>,
  inAt: (input: number, n: number) => number,
): Diff {
  const BLOCK = 128;
  const total = Math.round(seconds * WSR);
  const oldP = new OldProc();
  const newP = new NewProc();
  let max = 0;
  let at = -1;
  let peak = 0;
  for (let start = 0, b = 0; start < total; start += BLOCK, b++) {
    const vals = paramsAt(b);
    const mk = (): Record<string, Float32Array> => {
      const o: Record<string, Float32Array> = {};
      for (const [k, v] of Object.entries(vals)) o[k] = new Float32Array([v]);
      return o;
    };
    const ins = (count: number): Float32Array[][] => {
      const arr: Float32Array[][] = [];
      for (let i = 0; i < count; i++) {
        const buf = new Float32Array(BLOCK);
        for (let s = 0; s < BLOCK; s++) buf[s] = i < 5 ? inAt(i, start + s) : 0;
        arr.push([buf]);
      }
      return arr;
    };
    const oldOut = [[new Float32Array(BLOCK)]];
    const newOut = [[new Float32Array(BLOCK)], [new Float32Array(BLOCK)], [new Float32Array(BLOCK)]];
    oldP.process(ins(5), oldOut, mk());
    newP.process(ins(6), newOut, mk());
    const a = oldOut[0]![0]!;
    const c = newOut[0]![0]!;
    for (let s = 0; s < BLOCK; s++) {
      const d = Math.abs((a[s] as number) - (c[s] as number));
      if (!(d <= max)) {
        max = d;
        at = start + s;
      }
      if (Math.abs(a[s] as number) > peak) peak = Math.abs(a[s] as number);
    }
  }
  return { max, at, peak };
}

describe('clap v1 parity — the worklet wrapper (audio_out is output 0)', () => {
  it('trigger cable, defaults: identical', () => {
    const d = compareWorklets(0.8, () => LEGACY_WORKLET_PARAMS, (i, n) =>
      i === 0 && n >= 480 && n < 580 ? 1 : 0,
    );
    expect(d.peak).toBeGreaterThan(0.2);
    expect(d.max).toBe(0);
  });

  it('the strike pad, accent and all three CV cables: identical', () => {
    const d = compareWorklets(
      1.2,
      // Pad pressed for blocks 150..160, released after.
      (b) => ({ ...LEGACY_WORKLET_PARAMS, strike: b >= 150 && b < 160 ? 1 : 0 }),
      (i, n) => {
        if (i === 0) return n >= 480 && n < 580 ? 1 : 0;
        if (i === 1) return 0.7;
        const w = Math.sin((2 * Math.PI * 5 * n) / WSR);
        return i === 2 ? 0.6 * w : i === 3 ? -0.4 * w : 0.5 * w;
      },
    );
    expect(d.peak).toBeGreaterThan(0.2);
    expect(d.max).toBe(0);
  });

  it('knobs turned while it plays (the smoothers match): identical', () => {
    const r = makeRand(0xfade);
    let worst = 0;
    for (let i = 0; i < 12; i++) {
      const a = randomSetting(r);
      const b = randomSetting(r);
      const d = compareWorklets(
        0.9,
        // Jump from one setting to another a third of the way in: the
        // smoothers then glide, which is where two wrappers could disagree.
        (blk) => {
          const s = blk < 110 ? a : b;
          return {
            pulses: s.pulses, spread: s.spread, tone: s.tone, width: s.width, tail: s.tail,
            color: s.color, snap: s.snap, drive: s.drive, level: s.level, strike: 0,
          };
        },
        (inp, n) => (inp === 0 && ((n >= 480 && n < 580) || (n >= 15000 && n < 15100)) ? 1 : 0),
      );
      if (d.max > worst) worst = d.max;
      expect(d.peak).toBeGreaterThan(0.005);
    }
    expect(worst).toBe(0);
  });
});
