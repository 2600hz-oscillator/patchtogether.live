// CYMBAL module def: the contract, and the def held against the REAL worklet.
//
// The per-sample maths is pinned in packages/dsp/src/lib/cymbal-dsp.test.ts
// (the pure core) and packages/dsp/src/cymbal.test.ts (the processor, every
// control). This file is about the layer those two cannot see: the DEF. A def
// is a hand-typed copy of the worklet's parameter table and input order, so
// every claim below is checked against the processor class itself, never
// against a second copy of the numbers.

import { describe, it, expect, beforeAll } from 'vitest';
import { cymbalDef } from './cymbal';

const SR = 48000;
const BLOCK = 128;
beforeAll(() => {
  (globalThis as unknown as { sampleRate: number }).sampleRate = SR;
});

interface Descriptor {
  name: string;
  defaultValue: number;
  minValue: number;
  maxValue: number;
  automationRate: string;
}
type Proc = {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};
type ProcCtor = (new () => Proc) & { parameterDescriptors: Descriptor[] };

let capturedProc: ProcCtor | null = null;
async function loadProcessor(): Promise<ProcCtor> {
  if (capturedProc) return capturedProc;
  const g = globalThis as unknown as { registerProcessor?: (n: string, c: ProcCtor) => void };
  const prev = g.registerProcessor;
  let registered: ProcCtor | null = null;
  let registeredAs = '';
  g.registerProcessor = (n, ctor) => {
    registeredAs = n;
    registered = ctor;
  };
  await import('../../../../../dsp/src/cymbal');
  g.registerProcessor = prev;
  if (!registered) throw new Error('cymbal processor did not register');
  expect(registeredAs, 'the factory constructs the node by this name').toBe('cymbal');
  capturedProc = registered;
  return capturedProc;
}

/** The def's port order for the seven node inputs, as the factory wires them. */
const NODE_INPUT_PORTS = [
  'trigger_in',
  'closed_in',
  'open_in',
  'crash_in',
  'accent_in',
  'choke_in',
  'pitch_cv',
] as const;
type NodeInputPort = (typeof NODE_INPUT_PORTS)[number];

function defParams(over: Record<string, number> = {}): Record<string, Float32Array> {
  const out: Record<string, Float32Array> = {};
  for (const p of cymbalDef.params) out[p.id] = new Float32Array([over[p.id] ?? p.defaultValue]);
  return out;
}

/** Render the real processor at the DEF's defaults, with per-port drivers. */
function render(
  proc: Proc,
  seconds: number,
  drive: Partial<Record<NodeInputPort, (n: number) => number>> = {},
  over: Record<string, number> = {},
): { l: Float32Array; r: Float32Array } {
  const total = Math.round(SR * seconds);
  const l = new Float32Array(total);
  const r = new Float32Array(total);
  const params = defParams(over);
  for (let g = 0; g < total; g += BLOCK) {
    const len = Math.min(BLOCK, total - g);
    const inputs = NODE_INPUT_PORTS.map((port) => {
      const buf = new Float32Array(len);
      const fn = drive[port];
      if (fn) for (let i = 0; i < len; i++) buf[i] = fn(g + i);
      return [buf];
    });
    const outL = new Float32Array(len);
    const outR = new Float32Array(len);
    proc.process(inputs, [[outL, outR]], params);
    l.set(outL, g);
    r.set(outR, g);
  }
  return { l, r };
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
/** The last sample at which the signal is still above `floor`, in ms. */
const lastAboveMs = (b: Float32Array, floor: number): number => {
  for (let i = b.length - 1; i >= 0; i--) if (Math.abs(b[i] ?? 0) > floor) return (i / SR) * 1000;
  return 0;
};

/** A 5 ms pulse starting 50 ms in, after the param smoothers have settled. */
const AT = Math.round(0.05 * SR);
const PULSE_N = Math.round(0.005 * SR);
const pulse = (n: number): number => (n >= AT && n < AT + PULSE_N ? 1 : 0);

describe('cymbal def — the I/O contract', () => {
  it('is a stereo audio source in the drum-voice palette slot', () => {
    expect(cymbalDef.type).toBe('cymbal');
    expect(cymbalDef.domain).toBe('audio');
    expect(cymbalDef.category).toBe('sources');
    expect(cymbalDef.palette).toEqual({ top: 'Audio modules', sub: 'Full voices' });
    expect(cymbalDef.outputs.map((o) => `${o.id}:${o.type}`)).toEqual(['audio_l:audio', 'audio_r:audio']);
    expect(cymbalDef.stereoPairs).toEqual([['audio_l', 'audio_r']]);
  });

  it('trigger_in is the FIRST input, so a clip or a one-lane sequencer lands on it', () => {
    // Clip auto-wiring patches the first gate-typed input. If a dedicated
    // input came first, an auto-wired clip could only ever play one sound.
    expect(cymbalDef.inputs[0]).toMatchObject({ id: 'trigger_in', type: 'gate', edge: 'trigger' });
    expect(cymbalDef.inputs.find((p) => p.type === 'gate')!.id).toBe('trigger_in');
  });

  it('the four strikes are triggers and the choke is a level-sensitive gate', () => {
    const edge = Object.fromEntries(
      cymbalDef.inputs.filter((p) => p.type === 'gate').map((p) => [p.id, p.edge]),
    );
    expect(edge).toEqual({
      trigger_in: 'trigger',
      closed_in: 'trigger',
      open_in: 'trigger',
      crash_in: 'trigger',
      choke_in: 'gate',
    });
  });

  it('accent and pitch go straight to the worklet: no paramTarget, no cvScale', () => {
    for (const id of ['accent_in', 'pitch_cv']) {
      const port = cymbalDef.inputs.find((p) => p.id === id)!;
      expect(port.type).toBe('cv');
      expect(port.paramTarget, `${id} is read by the worklet, not summed onto a knob`).toBeUndefined();
      expect(port.cvScale).toBeUndefined();
    }
  });

  it('EVERY param has its own CV input, scaled the way the knob is curved', () => {
    for (const p of cymbalDef.params) {
      const port = cymbalDef.inputs.find((i) => i.paramTarget === p.id);
      expect(port, `no CV input for '${p.id}'`).toBeDefined();
      expect(port!.id).toBe(`${p.id}_cv`);
      expect(port!.type).toBe('cv');
      expect(port!.cvScale?.mode, `${p.id}_cv scale vs the '${p.curve}' knob`).toBe(p.curve);
    }
    // …and nothing else claims a param: 7 worklet inputs + one CV per param.
    expect(cymbalDef.inputs).toHaveLength(NODE_INPUT_PORTS.length + cymbalDef.params.length);
  });

  it('every continuous control prints its value; VOICE names its three positions', () => {
    for (const p of cymbalDef.params) {
      if (p.id === 'voice') continue;
      expect(typeof p.format, `${p.id} has no readout`).toBe('function');
      const shown = p.format!(p.defaultValue);
      expect(shown.length, `${p.id} prints an empty readout`).toBeGreaterThan(0);
      expect(shown, `${p.id} prints a raw float`).not.toMatch(/\d\.\d{4,}/);
    }
    const voice = cymbalDef.params.find((p) => p.id === 'voice')!;
    expect(voice.curve).toBe('discrete');
    expect(voice.options!.map((o) => [o.value, o.label])).toEqual([
      [0, 'CLOSED'],
      [1, 'OPEN'],
      [2, 'CRASH'],
    ]);
    expect(voice.defaultValue, 'a fresh cymbal plays a closed hat').toBe(0);
  });

  it('the readouts use each control’s own unit', () => {
    const shown = (id: string, v: number): string => cymbalDef.params.find((p) => p.id === id)!.format!(v);
    expect(shown('tune', 205)).toMatch(/205.*Hz/);
    expect(shown('color', 7000)).toMatch(/7.*kHz|7000.*Hz/);
    expect(shown('closed_decay', 60)).toMatch(/60.*ms/);
    expect(shown('crash_decay', 1800)).toMatch(/1\.8.*s|1800.*ms/);
    expect(shown('crash_tune', -7)).toMatch(/7/);
    expect(shown('level', 0)).toMatch(/dB/);
  });
});

describe('cymbal def ↔ worklet — the two parameter tables agree', () => {
  it('same names, defaults and ranges as the processor’s parameterDescriptors', async () => {
    const Proc = await loadProcessor();
    const dsp = new Map(Proc.parameterDescriptors.map((d) => [d.name, d]));
    expect([...dsp.keys()].sort()).toEqual(cymbalDef.params.map((p) => p.id).sort());
    for (const p of cymbalDef.params) {
      const d = dsp.get(p.id)!;
      expect(d.defaultValue, `${p.id} default`).toBe(p.defaultValue);
      expect(d.minValue, `${p.id} min`).toBe(p.min);
      expect(d.maxValue, `${p.id} max`).toBe(p.max);
    }
  });

  it('every descriptor is a-rate, so a CV summed onto a knob is not quantised to blocks', async () => {
    const Proc = await loadProcessor();
    for (const d of Proc.parameterDescriptors) expect(d.automationRate, d.name).toBe('a-rate');
  });
});

describe('cymbal def ↔ worklet — each port does what its docs say', () => {
  it('is exactly silent until something strikes it', async () => {
    const Proc = await loadProcessor();
    const { l, r } = render(new Proc(), 0.3);
    expect(peakOf(l)).toBe(0);
    expect(peakOf(r)).toBe(0);
  });

  it('a default cymbal struck at trigger_in is an audible, bounded, stereo closed hat', async () => {
    const Proc = await loadProcessor();
    const { l, r } = render(new Proc(), 0.5, { trigger_in: pulse });
    expect(l.every(Number.isFinite) && r.every(Number.isFinite)).toBe(true);
    expect(peakOf(l)).toBeGreaterThan(0.25);
    expect(peakOf(l), 'headroom: a default hit stays well under full scale').toBeLessThan(0.9);
    expect(peakOf(r)).toBeGreaterThan(0.25);
    let diff = 0;
    for (let i = 0; i < l.length; i++) diff = Math.max(diff, Math.abs(l[i]! - r[i]!));
    expect(diff, 'WIDTH 0.6 at the defaults: the two sides differ').toBeGreaterThan(0.01);
    expect(peakOf(l, 0, AT), 'nothing before the trigger').toBe(0);
  });

  it('the three dedicated inputs ring for three different lengths, in order', async () => {
    const Proc = await loadProcessor();
    const ring = (port: NodeInputPort): number =>
      lastAboveMs(render(new Proc(), 4, { [port]: pulse }).l, 1e-3) - 50;
    const closed = ring('closed_in');
    const open = ring('open_in');
    const crash = ring('crash_in');
    expect(closed).toBeGreaterThan(10);
    expect(closed).toBeLessThan(120);
    expect(open).toBeGreaterThan(closed * 3);
    expect(open).toBeLessThan(900);
    expect(crash).toBeGreaterThan(open * 2);
  });

  it('VOICE decides what trigger_in plays, and matches the dedicated input exactly', async () => {
    const Proc = await loadProcessor();
    const dedicated: NodeInputPort[] = ['closed_in', 'open_in', 'crash_in'];
    for (const voice of [0, 1, 2]) {
      const viaSwitch = render(new Proc(), 1, { trigger_in: pulse }, { voice }).l;
      const viaInput = render(new Proc(), 1, { [dedicated[voice]!]: pulse }).l;
      expect(peakOf(viaSwitch)).toBeGreaterThan(0.1);
      let diff = 0;
      for (let i = 0; i < viaSwitch.length; i++) diff = Math.max(diff, Math.abs(viaSwitch[i]! - viaInput[i]!));
      expect(diff, `voice ${voice} through trigger_in`).toBe(0);
    }
  });

  it('voice_cv picks the sound at the documented thresholds (the discrete cvScale law)', async () => {
    // The engine maps a discrete CV as round(min + (cv+1)/2·span), ignoring the
    // knob. The docs promise: below −0.5 closed, −0.5 up to 0.5 open, 0.5 and
    // above crash. This pins the two together through the worklet's own read.
    const { scaleCv } = await import('$lib/audio/cv-scale');
    const Proc = await loadProcessor();
    const voice = cymbalDef.params.find((p) => p.id === 'voice')!;
    const port = cymbalDef.inputs.find((p) => p.id === 'voice_cv')!;
    const ringFor = (cv: number): number => {
      const v = scaleCv(cv, voice.defaultValue, voice.min, voice.max, port.cvScale!);
      return lastAboveMs(render(new Proc(), 4, { trigger_in: pulse }, { voice: v }).l, 1e-3) - 50;
    };
    const closed = ringFor(-1);
    const open = ringFor(0);
    const crash = ringFor(1);
    expect(open).toBeGreaterThan(closed * 3);
    expect(crash).toBeGreaterThan(open * 2);
    expect(ringFor(-0.51)).toBe(closed);
    expect(ringFor(-0.5)).toBe(open);
    expect(ringFor(0.49)).toBe(open);
    expect(ringFor(0.5)).toBe(crash);
  });

  it('closed_in cuts off a ringing open hat; crash_in rings on over the hats', async () => {
    const Proc = await loadProcessor();
    const later = Math.round(0.15 * SR);
    const second = (n: number): number => (n >= later && n < later + PULSE_N ? 1 : 0);
    const w0 = Math.round(0.3 * SR);
    const w1 = Math.round(0.4 * SR);

    const openAlone = rmsOf(render(new Proc(), 0.5, { open_in: pulse }).l, w0, w1);
    const openThenClosed = rmsOf(render(new Proc(), 0.5, { open_in: pulse, closed_in: second }).l, w0, w1);
    expect(openAlone, 'the open hat is still ringing 250 ms in').toBeGreaterThan(1e-3);
    expect(openThenClosed, 'the closed hit took the body over').toBeLessThan(openAlone * 0.05);

    const crashAlone = rmsOf(render(new Proc(), 0.5, { crash_in: pulse }).l, w0, w1);
    const crashThenClosed = rmsOf(render(new Proc(), 0.5, { crash_in: pulse, closed_in: second }).l, w0, w1);
    expect(crashThenClosed, 'the crash has its own body').toBeGreaterThan(crashAlone * 0.9);
  });

  it('choke_in mutes WHILE high and a release does not bring the sound back', async () => {
    const Proc = await loadProcessor();
    const c0 = Math.round(0.2 * SR);
    const c1 = Math.round(0.35 * SR);
    const hold = (n: number): number => (n >= c0 && n < c1 ? 1 : 0);
    const free = render(new Proc(), 0.6, { crash_in: pulse }).l;
    const choked = render(new Proc(), 0.6, { crash_in: pulse, choke_in: hold }).l;
    const during0 = Math.round(0.28 * SR);
    expect(rmsOf(free, during0, c1), 'the free crash is alive in this window').toBeGreaterThan(1e-3);
    expect(rmsOf(choked, during0, c1)).toBeLessThan(rmsOf(free, during0, c1) * 0.01);
    const after0 = Math.round(0.4 * SR);
    expect(peakOf(choked, after0), 'letting go does not un-mute it').toBeLessThan(1e-4);
    expect(peakOf(free, after0)).toBeGreaterThan(1e-3);
  });

  it('accent_in is read at the strike: a louder hit, and a change afterwards does nothing', async () => {
    const Proc = await loadProcessor();
    const plain = render(new Proc(), 0.4, { trigger_in: pulse }).l;
    const hot = render(new Proc(), 0.4, { trigger_in: pulse, accent_in: () => 1 }).l;
    expect(rmsOf(hot)).toBeGreaterThan(rmsOf(plain) * 1.3);
    // Accent raised only AFTER the hit: identical to no accent at all.
    const afterOnly = render(new Proc(), 0.4, {
      trigger_in: pulse,
      accent_in: (n) => (n > AT + PULSE_N ? 1 : 0),
    }).l;
    let diff = 0;
    for (let i = 0; i < plain.length; i++) diff = Math.max(diff, Math.abs(plain[i]! - afterOnly[i]!));
    expect(diff).toBe(0);
  });

  it('pitch_cv moves the whole voice: +1 V raises the spectral centre by about an octave', async () => {
    const Proc = await loadProcessor();
    // Zero-crossing rate tracks the spectral centre of a band-limited signal.
    // HPF low and COLOR low so neither the filter ceiling nor Nyquist clips
    // the upward move.
    const over = { color: 3000, hpf: 100, noise: 0, snap: 0, drive: 0, damp: 0 };
    const zc = (b: Float32Array): number => {
      let c = 0;
      for (let i = AT + 1; i < b.length; i++) if ((b[i - 1]! >= 0) !== (b[i]! >= 0)) c++;
      return c;
    };
    const base = zc(render(new Proc(), 0.5, { open_in: pulse }, over).l);
    const up = zc(render(new Proc(), 0.5, { open_in: pulse, pitch_cv: () => 1 }, over).l);
    const ratio = up / base;
    expect(ratio).toBeGreaterThan(1.6);
    expect(ratio).toBeLessThan(2.4);
  });
});
