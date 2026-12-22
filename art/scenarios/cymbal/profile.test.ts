// AUDIO PROFILE for CYMBAL (id `cymbal`: closed hat, open hat and crash from
// one resonant metal model). Ships with the module per the audio-profile gate:
// every new audio def lands with at least one committed baseline.
//
// Category: trigger-fired SOURCE. Rendered through the REAL processor class
// (packages/dsp/src/cymbal.ts), not the pure core, so the pins also cover what
// only the wrapper owns: the per-sample edge detection on four trigger inputs,
// the VOICE read at the edge, the closed-over-open hand-off, the choke gate
// and the control-rate parameter smoothing. All seven node inputs are driven
// (zeros where unused), which is what the factory's keep-alive presents.
//
// SIX baselines, one per thing a regression could break on its own:
//
//   closed_l / closed_r  two closed hats through closed_in, the second one
//                        ACCENTED. Both channels: with WIDTH at its default
//                        the two sides carry different halves of the
//                        oscillator cluster, so R is not a mirror of L.
//   open_l               one open hat, struck through trigger_in with VOICE
//                        on OPEN (the selector path).
//   crash_l              one crash, struck through trigger_in with VOICE on
//                        CRASH: the second body, the swell and the wash.
//   hat_choke_l          open, then a closed hit that cuts it off, then an
//                        open hat left to ring: the hi-hat choke.
//   choke_gate_l         a crash and an open hat ringing, choke_in held high
//                        over them, then a closed hit after the release.
//
// DETERMINISTIC by construction: every render starts from a fresh processor,
// whose oscillators start at phase 0 and whose noise starts from fixed seeds.
// (Inside ONE render the oscillators free-run and are never reset, so two
// hits in the same render differ. That is the model, and it is why each
// baseline is its own render.)
//
// The .sha pin covers the worklet entry and every lib the per-sample maths
// flows through. Re-pin with `task art:update`.

import { describe, expect, it } from 'vitest';
import { dspSourceSha, pinAll, SAMPLE_RATE } from '../../setup/capture';
import { TRIGGER_PULSE_S } from '../../setup/drivers';
import { captureWorkletProcessor, type WorkletProcessorCtor } from '../../setup/worklet';

const SR = SAMPLE_RATE;
const BLOCK = 128;
const PULSE_N = Math.round(TRIGGER_PULSE_S * SR);

/** Worklet input indices (packages/dsp/src/cymbal.ts header). */
const IN = { trigger: 0, closed: 1, open: 2, crash: 3, accent: 4, choke: 5, pitch: 6 } as const;
type InputName = keyof typeof IN;
const N_INPUTS = 7;

const at = (seconds: number): number => Math.round(seconds * SR);

interface Scene {
  seconds: number;
  /** Trigger pulses: which input, and when (seconds). */
  hits: ReadonlyArray<{ input: InputName; t: number }>;
  /** Level-held inputs: which input, from when to when, at what level. */
  holds?: ReadonlyArray<{ input: InputName; from: number; to: number; level: number }>;
  /** Constant param overrides (everything else is the worklet's default). */
  params?: Record<string, number>;
}

async function loadProcessor(): Promise<WorkletProcessorCtor> {
  return captureWorkletProcessor('cymbal', () => import('../../../packages/dsp/src/cymbal'), SR);
}

/** Pump one scene through a FRESH processor in 128-sample blocks. */
function renderScene(Proc: WorkletProcessorCtor, scene: Scene): { l: Float32Array; r: Float32Array } {
  const n = at(scene.seconds);
  const drivers: Float32Array[] = [];
  for (let k = 0; k < N_INPUTS; k++) drivers.push(new Float32Array(n));
  for (const h of scene.hits) {
    const s = at(h.t);
    drivers[IN[h.input]]!.fill(1, s, Math.min(n, s + PULSE_N));
  }
  for (const h of scene.holds ?? []) {
    drivers[IN[h.input]]!.fill(h.level, at(h.from), Math.min(n, at(h.to)));
  }

  const params: Record<string, Float32Array> = {};
  for (const d of Proc.parameterDescriptors ?? []) {
    params[d.name] = new Float32Array([scene.params?.[d.name] ?? d.defaultValue]);
  }

  const proc = new Proc();
  const l = new Float32Array(n);
  const r = new Float32Array(n);
  for (let start = 0; start < n; start += BLOCK) {
    const len = Math.min(BLOCK, n - start);
    const inputs = drivers.map((buf) => [buf.subarray(start, start + len)]);
    const outL = new Float32Array(len);
    const outR = new Float32Array(len);
    proc.process(inputs, [[outL, outR]], params);
    l.set(outL, start);
    r.set(outR, start);
  }
  return { l, r };
}

const SCENES = {
  closed: {
    seconds: 0.5,
    hits: [
      { input: 'closed', t: 0 },
      { input: 'closed', t: 0.25 },
    ],
    // Accent is read at the strike: high over the second hit only.
    holds: [{ input: 'accent', from: 0.24, to: 0.3, level: 1 }],
  },
  open: {
    seconds: 1.0,
    hits: [{ input: 'trigger', t: 0 }],
    params: { voice: 1 },
  },
  crash: {
    seconds: 2.0,
    hits: [{ input: 'trigger', t: 0 }],
    params: { voice: 2 },
  },
  hatChoke: {
    seconds: 1.0,
    hits: [
      { input: 'open', t: 0 },
      { input: 'closed', t: 0.125 },
      { input: 'open', t: 0.5 },
    ],
  },
  chokeGate: {
    seconds: 1.0,
    hits: [
      { input: 'crash', t: 0 },
      { input: 'open', t: 0.05 },
      { input: 'closed', t: 0.75 },
    ],
    holds: [{ input: 'choke', from: 0.3, to: 0.6, level: 1 }],
  },
} satisfies Record<string, Scene>;

function rms(b: Float32Array, s = 0, e = b.length): number {
  let x = 0;
  for (let i = s; i < e; i++) x += b[i]! * b[i]!;
  return Math.sqrt(x / Math.max(1, e - s));
}
function peak(b: Float32Array, s = 0, e = b.length): number {
  let p = 0;
  for (let i = s; i < e; i++) p = Math.max(p, Math.abs(b[i]!));
  return p;
}
function maxDiff(a: Float32Array, b: Float32Array): number {
  let d = 0;
  for (let i = 0; i < a.length; i++) d = Math.max(d, Math.abs(a[i]! - b[i]!));
  return d;
}
/** Mean position of the energy in a window, as a zero-crossing rate in Hz. */
function zcrHz(b: Float32Array, s: number, e: number): number {
  let c = 0;
  for (let i = s + 1; i < e; i++) if (b[i - 1]! >= 0 !== b[i]! >= 0) c++;
  return (c / 2 / (e - s)) * SR;
}

describe('ART cymbal / audio profile (closed, open, crash and the two chokes)', () => {
  it('every scene is finite, bounded, free of DC and bit-identical on a second render', async () => {
    const Proc = await loadProcessor();
    for (const [name, scene] of Object.entries(SCENES) as [string, Scene][]) {
      const a = renderScene(Proc, scene);
      const b = renderScene(Proc, scene);
      for (const buf of [a.l, a.r]) {
        expect(buf.length, name).toBe(at(scene.seconds));
        expect(buf.every(Number.isFinite), `${name}: non-finite sample`).toBe(true);
        expect(peak(buf), `${name}: audible`).toBeGreaterThan(0.2);
        expect(peak(buf), `${name}: under full scale`).toBeLessThan(1);
        let sum = 0;
        for (const v of buf) sum += v;
        expect(Math.abs(sum / buf.length), `${name}: DC`).toBeLessThan(0.005);
      }
      expect(maxDiff(a.l, b.l), `${name}: L not deterministic`).toBe(0);
      expect(maxDiff(a.r, b.r), `${name}: R not deterministic`).toBe(0);
    }
  });

  it('closed: two short hits, the accented one louder, and the two channels differ', async () => {
    const Proc = await loadProcessor();
    const { l, r } = renderScene(Proc, SCENES.closed);
    const first = rms(l, 0, at(0.1));
    const second = rms(l, at(0.25), at(0.35));
    expect(first).toBeGreaterThan(0.02);
    expect(second, 'accent raises the level').toBeGreaterThan(first * 1.3);
    // Closed means SHORT: 150 ms after the first hit there is nothing left.
    expect(peak(l, at(0.15), at(0.24))).toBeLessThan(peak(l, 0, at(0.05)) * 0.01);
    expect(maxDiff(l, r), 'stereo: R is its own signal').toBeGreaterThan(0.01);
    expect(rms(r, 0, at(0.1)) / first, 'and at about the same level').toBeGreaterThan(0.7);
  });

  it('open rings several times longer than closed; crash rings longer again and swells in', async () => {
    const Proc = await loadProcessor();
    const closed = renderScene(Proc, SCENES.closed).l;
    const open = renderScene(Proc, SCENES.open).l;
    const crash = renderScene(Proc, SCENES.crash).l;
    // 150–240 ms after the strike: closed is gone, open is ringing.
    expect(rms(open, at(0.15), at(0.24))).toBeGreaterThan(rms(closed, at(0.15), at(0.24)) * 50);
    // 600–900 ms: open has all but gone, the crash is still there.
    expect(rms(crash, at(0.6), at(0.9))).toBeGreaterThan(rms(open, at(0.6), at(0.9)) * 20);
    // …and the crash is over inside its window.
    expect(peak(crash, at(1.9), at(2.0))).toBeLessThan(peak(crash) * 0.01);
    // BLOOM: the crash's loudest 10 ms is not its first 10 ms.
    expect(rms(crash, at(0.02), at(0.03))).toBeGreaterThan(rms(crash, 0, at(0.01)));
    // The crash is tuned lower and darkens as it fades.
    expect(zcrHz(crash, at(0.8), at(1.2))).toBeLessThan(zcrHz(crash, at(0.03), at(0.13)));
  });

  it('hat choke: the closed hit cuts the open hat off, and the next open hat rings again', async () => {
    const Proc = await loadProcessor();
    const choked = renderScene(Proc, SCENES.hatChoke).l;
    const free = renderScene(Proc, SCENES.open).l;
    // The closed hit lands at 125 ms and is itself over by 200 ms. From there
    // to 280 ms a free open hat is still clearly ringing; the choked one is not.
    const window: [number, number] = [at(0.2), at(0.28)];
    expect(rms(free, ...window), 'the control: an open hat left alone still rings here').toBeGreaterThan(1e-3);
    expect(rms(choked, ...window)).toBeLessThan(rms(free, ...window) * 0.05);
    // The third hit re-opens the hat.
    expect(rms(choked, at(0.65), at(0.75))).toBeGreaterThan(rms(free, at(0.15), at(0.25)) * 0.5);
  });

  it('choke gate: silence while it is held, no return on release, and a later hit still plays', async () => {
    const Proc = await loadProcessor();
    const choked = renderScene(Proc, SCENES.chokeGate).l;
    const free = renderScene(Proc, { ...SCENES.chokeGate, holds: [] }).l;
    expect(rms(free, at(0.4), at(0.6)), 'the control: unchoked, the crash rings through').toBeGreaterThan(1e-2);
    expect(peak(choked, at(0.4), at(0.6)), 'held: digital silence').toBe(0);
    expect(peak(choked, at(0.6), at(0.74)), 'released: the old sound does not come back').toBe(0);
    expect(peak(choked, at(0.75), at(0.8)), 'a hit after the release plays').toBeGreaterThan(0.2);
  });

  it('pins the six baselines (SHA-gated, RMS tier B)', async () => {
    const Proc = await loadProcessor();
    const srcSha = await dspSourceSha('cymbal.ts', 'lib/cymbal-dsp.ts', 'lib/dsp-utils.ts');
    const closed = renderScene(Proc, SCENES.closed);
    await pinAll('cymbal', srcSha, {
      closed_l: closed.l,
      closed_r: closed.r,
      open_l: renderScene(Proc, SCENES.open).l,
      crash_l: renderScene(Proc, SCENES.crash).l,
      hat_choke_l: renderScene(Proc, SCENES.hatChoke).l,
      choke_gate_l: renderScene(Proc, SCENES.chokeGate).l,
    });
  });
});
