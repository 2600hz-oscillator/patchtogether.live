// CLAP module-def shape + worklet-wrapper behavior. The per-sample DSP math
// is pinned in packages/dsp/src/lib/clap-dsp.test.ts (the first clap's
// controls), clap-dsp.rework.test.ts (the controls the rework added) and
// clap-dsp.v1-parity.test.ts (the old mono output is unchanged), and the raw
// audio profile in art/scenarios/clap/.
//
// This file enforces:
//   * the FROZEN part of the module-def contract: the first clap's ten params
//     and six ports, which a saved rack depends on, spelled out as literals;
//   * the rest of the contract: the new params, the CV jacks, the stereo pair;
//   * that the worklet's parameter table and the def agree, row for row. The
//     factory sets AudioParams by DEF id through `params.get(id)?.…`, so a
//     name that differs between the two is dropped without an error;
//   * the wrapper behaviors: silence without a strike, the CLAP pad, accent,
//     level, the CV inputs, the three outputs, the choke, and that every new
//     param id actually reaches the DSP.
//
// WHAT THIS CANNOT SEE. It runs the processor class directly, so it does not
// run the module factory (clap-factory-strike.test.ts does, on a mock
// context) and it does not run a real AudioContext (the e2e spec does).

import { describe, it, expect, beforeAll } from 'vitest';
import { clapDef } from './clap';

const SR = 48000;
beforeAll(() => {
  (globalThis as unknown as { sampleRate: number }).sampleRate = SR;
});

// Capture the Processor class via the registerProcessor shim (the
// kickdrum/tomtom loader pattern).
type ProcCtor = new () => {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};
let capturedProc: ProcCtor | null = null;
async function loadProcessor(): Promise<ProcCtor> {
  if (capturedProc) return capturedProc;
  const g = globalThis as unknown as { registerProcessor?: (n: string, c: ProcCtor) => void };
  const prev = g.registerProcessor;
  let registered: ProcCtor | null = null;
  g.registerProcessor = (_n, ctor) => { registered = ctor; };
  await import('../../../../../dsp/src/clap');
  g.registerProcessor = prev;
  if (!registered) throw new Error('clap processor did not register');
  capturedProc = registered;
  return capturedProc;
}

// Module-def shape (the frozen contract)

describe('CLAP def — frozen contract', () => {
  it('identity: type/label/category/domain (label lowercase per the guard)', () => {
    expect(clapDef.type).toBe('clap');
    expect(clapDef.label).toBe('clap');
    expect(clapDef.label).toBe(clapDef.label.toLowerCase());
    expect(clapDef.domain).toBe('audio');
    expect(clapDef.category).toBe('sources');
  });

  // ── THE FROZEN PART. A rack saved with the first clap stores these ids. ──

  it('the first clap\'s ten params are unchanged: id, default, min, max, curve', () => {
    // Spelled out as literals ON PURPOSE. Do not "fix" this table to match a
    // changed def: a saved rack has no migration step, and clip automation is
    // stored normalised against min/max, so even a WIDER range moves old
    // racks. Changing any row is an owner decision.
    const FROZEN: ReadonlyArray<readonly [string, number, number, number, string]> = [
      ['pulses', 3, 2, 5, 'discrete'],
      ['spread', 10, 4, 25, 'log'],
      ['tone', 1000, 400, 3000, 'log'],
      ['width', 0.5, 0, 1, 'linear'],
      ['tail', 150, 30, 800, 'log'],
      ['color', 0.15, 0, 1, 'linear'],
      ['snap', 0.5, 0, 1, 'linear'],
      ['drive', 0.2, 0, 1, 'linear'],
      ['level', 0, -24, 12, 'linear'],
      ['strike', 0, 0, 1, 'discrete'],
    ];
    // They are still the FIRST ten, in the same order.
    expect(clapDef.params.slice(0, 10).map((p) => p.id)).toEqual(FROZEN.map((r) => r[0]));
    for (const [id, def, min, max, curve] of FROZEN) {
      const p = clapDef.params.find((q) => q.id === id)!;
      expect([p.id, p.defaultValue, p.min, p.max, p.curve], id).toEqual([id, def, min, max, curve]);
    }
    expect(clapDef.params.find((p) => p.id === 'spread')!.units).toBe('ms');
    expect(clapDef.params.find((p) => p.id === 'tone')!.units).toBe('Hz');
    expect(clapDef.params.find((p) => p.id === 'tail')!.units).toBe('ms');
    expect(clapDef.params.find((p) => p.id === 'level')!.units).toBe('dB');
  });

  it('the first clap\'s ports are still there with the same type and edge', () => {
    const inById = Object.fromEntries(clapDef.inputs.map((p) => [p.id, p]));
    expect(inById.trigger_in).toMatchObject({ type: 'gate', edge: 'trigger' });
    for (const id of ['accent_in', 'tone_cv', 'tail_cv', 'spread_cv']) {
      expect(inById[id], id).toMatchObject({ type: 'cv' });
      // These three CVs are worklet node inputs with their own octave laws.
      // Re-routing one onto an AudioParam would change what a saved cable does.
      expect(inById[id]!.paramTarget, id).toBeUndefined();
    }
    // The first five inputs are the first clap's, in its order: they are the
    // worklet's input indices 0..4.
    expect(clapDef.inputs.slice(0, 5).map((p) => p.id)).toEqual([
      'trigger_in', 'accent_in', 'tone_cv', 'tail_cv', 'spread_cv',
    ]);
    // `audio_out` is still the FIRST output, and still a single audio jack.
    expect(clapDef.outputs[0]).toEqual({ id: 'audio_out', type: 'audio' });
  });

  // ── WHAT THE REWORK ADDED. ──

  it('outputs: mono first, then a declared left/right pair', () => {
    expect(clapDef.outputs).toEqual([
      { id: 'audio_out', type: 'audio' },
      { id: 'stereo_l', type: 'audio' },
      { id: 'stereo_r', type: 'audio' },
    ]);
    expect(clapDef.stereoPairs).toEqual([['stereo_l', 'stereo_r']]);
  });

  it('params: sixteen added after the first ten, each with a readout', () => {
    expect(clapDef.params.slice(10).map((p) => p.id)).toEqual([
      'loose', 'burst_decay', 'build',
      'body', 'air',
      'room_tone', 'room_gate', 'room_early',
      'crush', 'low_cut', 'tilt', 'attack', 'sustain', 'glue', 'ceiling', 'stereo',
    ]);
    // Every continuous control says what its position means.
    for (const p of clapDef.params) {
      if (p.curve === 'discrete') continue;
      expect(typeof p.format, `${p.id} has a format`).toBe('function');
      for (const v of [p.min, p.defaultValue, p.max]) {
        const text = p.format!(v);
        expect(typeof text, `${p.id} @ ${v}`).toBe('string');
        expect(text.length, `${p.id} @ ${v}`).toBeGreaterThan(0);
      }
    }
  });

  it('readouts say what the position means, through the DSP laws', () => {
    const fmt = (id: string, v: number): string => clapDef.params.find((p) => p.id === id)!.format!(v);
    expect(fmt('low_cut', 20)).toBe('off');
    expect(fmt('low_cut', 250)).toBe('250 Hz');
    expect(fmt('crush', 0)).toBe('off');
    expect(fmt('crush', 1)).toBe('2.5 kHz');
    expect(fmt('burst_decay', 1)).toBe('×1.00');
    expect(fmt('stereo', 0)).toBe('mono');
    expect(fmt('snap', 1)).toBe('hands only');
    expect(fmt('snap', 0)).toBe('room only');
    expect(fmt('snap', 0.5)).toBe('50% hands');
    expect(fmt('room_tone', 0)).toBe('0.0 oct');
    expect(fmt('room_tone', 1)).toBe('+2.5 oct');
    expect(fmt('room_tone', -1)).toBe('−2.5 oct');
    expect(fmt('width', 0)).toBe('Q 5.6');
    expect(fmt('color', 0)).toBe('9.0 kHz');
    expect(fmt('spread', 4.5)).toBe('4.5 ms');
    expect(fmt('spread', 10)).toBe('10 ms');
  });

  it('every default the rework added is the value that leaves the old sound alone', () => {
    // The DSP skips a stage at exactly these values (clap-dsp.v1-parity.test).
    // If a default here drifts from them, every OLD rack changes sound, because
    // an old rack has no stored value and takes the default.
    const NEUTRAL: Readonly<Record<string, number>> = {
      loose: 0, burst_decay: 1, build: 0, body: 0, air: 0, room_tone: 0, room_gate: 0,
      room_early: 0, crush: 0, low_cut: 20, tilt: 0, attack: 0, sustain: 0, glue: 0, ceiling: 0,
    };
    for (const [id, v] of Object.entries(NEUTRAL)) {
      expect(clapDef.params.find((p) => p.id === id)!.defaultValue, id).toBe(v);
    }
    // STEREO is the one new default that is not "off". It only ever reaches
    // the left/right pair, which did not exist before.
    expect(clapDef.params.find((p) => p.id === 'stereo')!.defaultValue).toBe(0.5);
  });

  it('inputs: choke is a level gate; every other new jack is a CV onto one param', () => {
    const choke = clapDef.inputs.find((p) => p.id === 'choke_in')!;
    expect(choke).toMatchObject({ type: 'gate', edge: 'gate' });
    const paramById = Object.fromEntries(clapDef.params.map((p) => [p.id, p]));
    const cvPorts = clapDef.inputs.filter((p) => p.paramTarget);
    expect(cvPorts.map((p) => p.id)).toEqual(cvPorts.map((p) => `${p.paramTarget}_cv`));
    const targets = new Set<string>();
    for (const port of cvPorts) {
      const target = paramById[port.paramTarget!];
      expect(target, `${port.id} targets a real param`).toBeTruthy();
      expect(port.type).toBe('cv');
      // The CV curve follows the knob's: a log knob swept linearly would
      // spend most of a ±1 swing at the top of its range.
      const want = target!.curve === 'log' ? 'log' : target!.curve === 'discrete' ? 'discrete' : 'linear';
      expect(port.cvScale?.mode, port.id).toBe(want);
      expect(targets.has(port.paramTarget!), `${port.paramTarget} has one CV`).toBe(false);
      targets.add(port.paramTarget!);
    }
    // Every knob has a CV way in: either a new per-param jack or one of the
    // first clap's three. The pad is the only exception.
    const legacyCv = new Set(['tone', 'tail', 'spread']);
    for (const p of clapDef.params) {
      if (p.id === 'strike') continue;
      expect(targets.has(p.id) || legacyCv.has(p.id), `${p.id} has a CV input`).toBe(true);
    }
    // …and none of the three is doubled up with a second, differently-scaled jack.
    for (const id of legacyCv) expect(targets.has(id), `${id} has exactly one CV`).toBe(false);
  });

  it('ships co-located docs for every port + param (the STRICT_DOCS bar)', () => {
    const docs = clapDef.docs!;
    expect(docs.explanation!.length).toBeGreaterThan(200);
    for (const p of clapDef.inputs) expect(docs.inputs![p.id], p.id).toBeTruthy();
    for (const p of clapDef.outputs) expect(docs.outputs![p.id], p.id).toBeTruthy();
    for (const p of clapDef.params) expect(docs.controls![p.id], p.id).toBeTruthy();
  });
});

// Worklet processor — load + wrapper behavior

const BLOCK = 128;

function makeParams(over: Record<string, number> = {}): Record<string, Float32Array> {
  const base: Record<string, number> = {};
  for (const p of clapDef.params) base[p.id] = p.defaultValue;
  Object.assign(base, over);
  const out: Record<string, Float32Array> = {};
  for (const [k, v] of Object.entries(base)) out[k] = new Float32Array([v]);
  return out;
}

interface RunOpts {
  seconds: number;
  trigFn?: (n: number) => number;
  accentFn?: (n: number) => number;
  toneFn?: (n: number) => number;
  tailFn?: (n: number) => number;
  spreadFn?: (n: number) => number;
  /** Per-block strike-param value (the pad is k-rate). */
  strikeFn?: (n: number) => number;
}

/**
 * Run the processor and capture the mono output.
 *
 * ⚠ This drives it the way the FIRST clap's factory did: five inputs and one
 * output. It is kept that way on purpose. Every test below that uses it is
 * also a check that the reworked processor still accepts the old shape and
 * puts the mono voice on output 0.
 */
function runProc(
  proc: { process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean },
  params: Record<string, Float32Array>,
  opts: RunOpts,
): Float32Array {
  const total = Math.round(SR * opts.seconds);
  const out = new Float32Array(total);
  let g = 0;
  while (g < total) {
    const len = Math.min(BLOCK, total - g);
    const mk = (fn?: (n: number) => number) => {
      const b = new Float32Array(len);
      if (fn) for (let i = 0; i < len; i++) b[i] = fn(g + i);
      return b;
    };
    const ins = [
      mk(opts.trigFn), mk(opts.accentFn), mk(opts.toneFn), mk(opts.tailFn), mk(opts.spreadFn),
    ].map((b) => [b]);
    if (opts.strikeFn) params.strike = new Float32Array([opts.strikeFn(g)]);
    const o = new Float32Array(len);
    proc.process(ins, [[o]], params);
    for (let i = 0; i < len; i++) out[g + i] = o[i] as number;
    g += len;
  }
  return out;
}

/** Run the processor the way the NEW factory does: six inputs (the sixth is
 *  the choke) and three mono outputs. */
function runProc3(
  proc: { process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean },
  params: Record<string, Float32Array>,
  opts: RunOpts & { chokeFn?: (n: number) => number },
): { M: Float32Array; L: Float32Array; R: Float32Array } {
  const total = Math.round(SR * opts.seconds);
  const M = new Float32Array(total);
  const L = new Float32Array(total);
  const R = new Float32Array(total);
  let g = 0;
  while (g < total) {
    const len = Math.min(BLOCK, total - g);
    const mk = (fn?: (n: number) => number) => {
      const b = new Float32Array(len);
      if (fn) for (let i = 0; i < len; i++) b[i] = fn(g + i);
      return b;
    };
    const ins = [
      mk(opts.trigFn), mk(opts.accentFn), mk(opts.toneFn), mk(opts.tailFn), mk(opts.spreadFn),
      mk(opts.chokeFn),
    ].map((b) => [b]);
    if (opts.strikeFn) params.strike = new Float32Array([opts.strikeFn(g)]);
    const o = [new Float32Array(len), new Float32Array(len), new Float32Array(len)];
    proc.process(ins, o.map((b) => [b]), params);
    M.set(o[0]!, g);
    L.set(o[1]!, g);
    R.set(o[2]!, g);
    g += len;
  }
  return { M, L, R };
}

const peakOf = (b: Float32Array, s = 0, e = b.length): number => {
  let p = 0;
  for (let i = s; i < e; i++) p = Math.max(p, Math.abs(b[i] ?? 0));
  return p;
};
const rmsOf = (b: Float32Array, s = 0, e = b.length): number => {
  let x = 0;
  for (let i = s; i < e; i++) x += (b[i] ?? 0) * (b[i] ?? 0);
  return Math.sqrt(x / Math.max(1, e - s));
};

/** Spectral centroid (Hz) as the RMS frequency (the clap-dsp.test helper). */
function centroidHz(buf: Float32Array, s: number, e: number): number {
  let dd = 0;
  let xx = 0;
  for (let i = s + 1; i < e; i++) {
    const d = (buf[i] ?? 0) - (buf[i - 1] ?? 0);
    dd += d * d;
    xx += (buf[i] ?? 0) * (buf[i] ?? 0);
  }
  if (xx <= 0) return 0;
  return (SR / (2 * Math.PI)) * 2 * Math.asin(Math.min(1, 0.5 * Math.sqrt(dd / xx)));
}

// A 5 ms trigger pulse at sample 0 (one clean rising edge).
const PULSE_N = Math.round(0.005 * SR);
const oneStrike = (n: number) => (n < PULSE_N ? 1 : 0);

describe('CLAP worklet — load + wrapper behavior', () => {
  it('Processor class registers without throwing', async () => {
    const Proc = await loadProcessor();
    expect(Proc).toBeTruthy();
    expect(() => new Proc()).not.toThrow();
  });

  it('no trigger → silent output (no spontaneous noise)', async () => {
    const Proc = await loadProcessor();
    const out = runProc(new Proc(), makeParams(), { seconds: 0.1 });
    expect(peakOf(out)).toBeLessThan(1e-6);
  });

  it('one strike → finite, audible, true-peak-bounded mono clap', async () => {
    const Proc = await loadProcessor();
    const out = runProc(new Proc(), makeParams(), { seconds: 0.5, trigFn: oneStrike });
    expect(out.every(Number.isFinite)).toBe(true);
    expect(peakOf(out)).toBeGreaterThan(0.15);
    expect(peakOf(out)).toBeLessThan(1); // the chain ends in tanh
  });

  it('CLAP pad param fires once per press edge; holding does not retrigger', async () => {
    const Proc = await loadProcessor();
    // Pad pressed at 0 and HELD 400 ms with a short 60 ms tail: a level
    // (not edge) consumer would show late attack energy.
    const short = makeParams({ tail: 60, snap: 0.5 });
    const held = runProc(new Proc(), short, {
      seconds: 0.4,
      strikeFn: (n) => (n < Math.round(0.4 * SR) ? 1 : 0),
    });
    const early = peakOf(held, 0, Math.round(0.08 * SR));
    const late = peakOf(held, Math.round(0.3 * SR), held.length);
    expect(early).toBeGreaterThan(0.1);
    expect(late).toBeLessThan(early / 50); // no re-strike while held
    // Release + second press fires a SECOND clap.
    const rePress = runProc(new Proc(), makeParams({ tail: 60 }), {
      seconds: 0.6,
      strikeFn: (n) => {
        const t = n / SR;
        return (t < 0.05) || (t >= 0.35 && t < 0.4) ? 1 : 0;
      },
    });
    expect(peakOf(rePress, Math.round(0.35 * SR), Math.round(0.42 * SR))).toBeGreaterThan(0.1);
  });

  it('ACCENT latched at the strike lands a hotter hit', async () => {
    const Proc = await loadProcessor();
    const quiet = rmsOf(runProc(new Proc(), makeParams(), { seconds: 0.4, trigFn: oneStrike }));
    const hot = rmsOf(runProc(new Proc(), makeParams(), {
      seconds: 0.4,
      trigFn: oneStrike,
      accentFn: () => 1,
    }));
    expect(hot).toBeGreaterThan(quiet * 1.15);
  });

  it('LEVEL (dB stage) scales the output monotonically', async () => {
    const Proc = await loadProcessor();
    // Strike 50 ms in so the 80 Hz knob smoother settles on the non-default
    // level before the attack.
    const d = Math.round(0.05 * SR);
    const lateStrike = (n: number) => (n >= d && n < d + PULSE_N ? 1 : 0);
    const lo = rmsOf(runProc(new Proc(), makeParams({ level: -12 }), { seconds: 0.4, trigFn: lateStrike }));
    const unity = rmsOf(runProc(new Proc(), makeParams({ level: 0 }), { seconds: 0.4, trigFn: lateStrike }));
    const hi = rmsOf(runProc(new Proc(), makeParams({ level: 6 }), { seconds: 0.4, trigFn: lateStrike }));
    expect(lo).toBeLessThan(unity * 0.5);
    expect(hi).toBeGreaterThan(unity * 1.2);
  });

  it('tone_cv input shifts the rendered spectrum (±1.5 oct/V)', async () => {
    const Proc = await loadProcessor();
    // Room-only render (snap 0, long tail) = a sustained band to measure.
    const base = { snap: 0, tail: 400, color: 0, width: 0.3 };
    const w = Math.round(0.25 * SR);
    const down = runProc(new Proc(), makeParams(base), {
      seconds: 0.25, trigFn: oneStrike, toneFn: () => -1,
    });
    const up = runProc(new Proc(), makeParams(base), {
      seconds: 0.25, trigFn: oneStrike, toneFn: () => 1,
    });
    expect(centroidHz(up, 0, w)).toBeGreaterThan(2 * centroidHz(down, 0, w));
  });

  it('tail_cv input stretches the room ring (+1 V ≈ ×4 time)', async () => {
    const Proc = await loadProcessor();
    const base = { snap: 0, tail: 150 };
    const lateWin = (b: Float32Array) => rmsOf(b, Math.round(0.4 * SR), Math.round(0.6 * SR));
    const flat = runProc(new Proc(), makeParams(base), { seconds: 0.6, trigFn: oneStrike });
    const long = runProc(new Proc(), makeParams(base), {
      seconds: 0.6, trigFn: oneStrike, tailFn: () => 1,
    });
    // At 150 ms the 400-600 ms window is −60 dB-dead; at ×4 (600 ms) it rings.
    expect(lateWin(long)).toBeGreaterThan(10 * Math.max(lateWin(flat), 1e-9));
  });

  it('spread_cv input stretches the burst grid (latched at the strike)', async () => {
    const Proc = await loadProcessor();
    const base = { snap: 1, pulses: 3, spread: 10, drive: 0 };
    const flat = runProc(new Proc(), makeParams(base), { seconds: 0.2, trigFn: oneStrike });
    const wide = runProc(new Proc(), makeParams(base), {
      seconds: 0.2, trigFn: oneStrike, spreadFn: () => 1,
    });
    // Flat: last onset at 20 ms, burst dead well before 40 ms.
    // +1 V: spacing 24.6 ms → the LAST pulse fires at ~49 ms and rings past it.
    const lateBurst = (b: Float32Array) => rmsOf(b, Math.round(0.048 * SR), Math.round(0.08 * SR));
    expect(lateBurst(wide)).toBeGreaterThan(5 * Math.max(lateBurst(flat), 1e-9));
  });
});

// ── The worklet's parameter table against the def ───────────────────────────

describe('CLAP worklet — its parameter table is the def\'s', () => {
  it('every def param is a worklet AudioParam with the same default and range', async () => {
    const Proc = (await loadProcessor()) as unknown as {
      parameterDescriptors: Array<{
        name: string; defaultValue: number; minValue: number; maxValue: number; automationRate: string;
      }>;
    };
    const rows = Proc.parameterDescriptors;
    // Same names, same order, nothing extra on either side. The factory sets
    // each AudioParam by def id with an optional chain, so a missing or
    // misspelled row would be skipped in silence and the knob would be dead.
    expect(rows.map((r) => r.name)).toEqual(clapDef.params.map((p) => p.id));
    for (const p of clapDef.params) {
      const r = rows.find((x) => x.name === p.id)!;
      expect([r.defaultValue, r.minValue, r.maxValue], p.id).toEqual([p.defaultValue, p.min, p.max]);
      // Discrete params are read once per block; everything else per sample.
      expect(r.automationRate, p.id).toBe(p.curve === 'discrete' ? 'k-rate' : 'a-rate');
    }
  });

  it('every param the rework added reaches the sound through the wrapper', async () => {
    const Proc = await loadProcessor();
    const base = { tail: 300 };
    const d = Math.round(0.05 * SR);
    const lateStrike = (n: number) => (n >= d && n < d + PULSE_N ? 1 : 0);
    const ref = runProc3(new Proc(), makeParams(base), { seconds: 0.5, trigFn: lateStrike });
    const moved: Readonly<Record<string, number>> = {
      loose: 0.7, burst_decay: 3, build: 0.8, body: 0.7, air: 0.7, room_tone: 0.7,
      room_gate: 0.8, room_early: 1, crush: 0.6, low_cut: 500, tilt: 0.7, attack: 0.8,
      sustain: 0.8, glue: 0.7, ceiling: 0.7, stereo: 1,
    };
    // Every added param is in the table above — none skipped by this test.
    expect(Object.keys(moved).sort()).toEqual(clapDef.params.slice(10).map((p) => p.id).sort());
    for (const [id, v] of Object.entries(moved)) {
      const got = runProc3(new Proc(), makeParams({ ...base, [id]: v }), {
        seconds: 0.5, trigFn: lateStrike,
      });
      // STEREO is heard on the pair only; everything else on the mono output.
      const a = id === 'stereo' ? got.L : got.M;
      const b = id === 'stereo' ? ref.L : ref.M;
      let diff = 0;
      for (let i = 0; i < a.length; i++) diff = Math.max(diff, Math.abs((a[i] ?? 0) - (b[i] ?? 0)));
      expect(diff, `${id} changes the sound`).toBeGreaterThan(0.01);
    }
  });

  it('a rack with NO stored value for the new params sounds like one with their defaults', async () => {
    // What an old rack looks like to the worklet: only the first ten params
    // arrive. The descriptors' defaults must fill in the rest.
    const Proc = await loadProcessor();
    const legacyOnly: Record<string, Float32Array> = {};
    for (const p of clapDef.params.slice(0, 10)) legacyOnly[p.id] = new Float32Array([p.defaultValue]);
    const a = runProc3(new Proc(), legacyOnly, { seconds: 0.4, trigFn: oneStrike });
    const b = runProc3(new Proc(), makeParams(), { seconds: 0.4, trigFn: oneStrike });
    expect(peakOf(a.M)).toBeGreaterThan(0.15);
    expect(a.M).toEqual(b.M);
    expect(a.L).toEqual(b.L);
    expect(a.R).toEqual(b.R);
  });
});

// ── Three outputs, and the choke ────────────────────────────────────────────

describe('CLAP worklet — mono output, stereo pair, choke', () => {
  it('output 0 is the mono voice whether or not the pair is connected', async () => {
    const Proc = await loadProcessor();
    const one = runProc(new Proc(), makeParams(), { seconds: 0.3, trigFn: oneStrike });
    const three = runProc3(new Proc(), makeParams(), { seconds: 0.3, trigFn: oneStrike });
    expect(three.M).toEqual(one);
  });

  it('the pair is wide by default, and collapses to the mono voice at STEREO 0', async () => {
    const Proc = await loadProcessor();
    // Strike 50 ms in: the worklet's knob smoothers start at the DEFAULT and
    // take ~15 ms to reach a stored value, and "exactly mono" is only true
    // once STEREO has arrived at 0.
    const d = Math.round(0.05 * SR);
    const lateStrike = (n: number) => (n >= d && n < d + PULSE_N ? 1 : 0);
    const wide = runProc3(new Proc(), makeParams(), { seconds: 0.35, trigFn: lateStrike });
    let lr = 0;
    for (let i = 0; i < wide.L.length; i++) lr = Math.max(lr, Math.abs((wide.L[i] ?? 0) - (wide.R[i] ?? 0)));
    expect(lr).toBeGreaterThan(0.05);
    expect(peakOf(wide.L)).toBeGreaterThan(0.15);
    expect(peakOf(wide.R)).toBeGreaterThan(0.15);

    const mono = runProc3(new Proc(), makeParams({ stereo: 0 }), { seconds: 0.35, trigFn: lateStrike });
    expect(mono.L).toEqual(mono.M);
    expect(mono.R).toEqual(mono.M);
    // STEREO does not touch output 0.
    expect(mono.M).toEqual(wide.M);
  });

  it('all three outputs stay at or under full scale with everything turned up', async () => {
    const Proc = await loadProcessor();
    const hot = runProc3(
      new Proc(),
      makeParams({
        level: 12, drive: 1, ceiling: 1, glue: 1, attack: 1, sustain: 1, body: 1, air: 1,
        stereo: 1, tail: 800, room_gate: 1, tilt: 1,
      }),
      { seconds: 0.6, trigFn: oneStrike },
    );
    for (const ch of [hot.M, hot.L, hot.R]) {
      expect(ch.every(Number.isFinite)).toBe(true);
      expect(peakOf(ch)).toBeLessThanOrEqual(1);
      expect(peakOf(ch)).toBeGreaterThan(0.5);
    }
  });

  it('CHOKE held high cuts the tail short on all three outputs, and does not play a clap', async () => {
    const Proc = await loadProcessor();
    const long = makeParams({ tail: 800, snap: 0.2 });
    const at = Math.round(0.1 * SR);
    const win = (b: Float32Array) => rmsOf(b, Math.round(0.2 * SR), Math.round(0.35 * SR));
    const open = runProc3(new Proc(), long, { seconds: 0.4, trigFn: oneStrike });
    const choked = runProc3(new Proc(), makeParams({ tail: 800, snap: 0.2 }), {
      seconds: 0.4, trigFn: oneStrike, chokeFn: (n) => (n >= at ? 1 : 0),
    });
    // Before the choke the two are the same clap.
    expect(choked.M.subarray(0, at)).toEqual(open.M.subarray(0, at));
    // 100 ms after it, the choked tail is at least 60 dB down on the open one.
    for (const k of ['M', 'L', 'R'] as const) {
      expect(win(open[k]), `${k} rings when not choked`).toBeGreaterThan(0.01);
      expect(win(choked[k]), `${k} is cut`).toBeLessThan(win(open[k]) * 1e-3);
    }
    // A choke edge on its own makes no sound.
    const chokeOnly = runProc3(new Proc(), makeParams(), {
      seconds: 0.3, chokeFn: (n) => (n >= at && n < at + PULSE_N ? 1 : 0),
    });
    expect(peakOf(chokeOnly.M)).toBe(0);
  });

  it('CHOKE released: the next clap plays at full level again', async () => {
    const Proc = await loadProcessor();
    const second = Math.round(0.5 * SR);
    const trig = (n: number) => (n < PULSE_N || (n >= second && n < second + PULSE_N) ? 1 : 0);
    const got = runProc3(new Proc(), makeParams(), {
      seconds: 0.8, trigFn: trig,
      // Held from 50 ms to 150 ms, then let go well before the second clap.
      chokeFn: (n) => (n >= Math.round(0.05 * SR) && n < Math.round(0.15 * SR) ? 1 : 0),
    });
    const ref = runProc3(new Proc(), makeParams(), { seconds: 0.8, trigFn: trig });
    const hit = (b: Float32Array) => peakOf(b, second, second + Math.round(0.06 * SR));
    expect(hit(ref.M)).toBeGreaterThan(0.15);
    // Recovered to within 0.1 % of the unchoked level.
    expect(hit(got.M) / hit(ref.M)).toBeCloseTo(1, 3);
  });
});
