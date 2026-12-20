// AUDIO PROFILES for the CLAP's RANGE — the five corners the rework was built
// to reach, each rendered through the SHIPPING worklet processor.
//
// `profile.test.ts` beside this file pins the first clap's sound (the pure
// core, first-clap params only). It is deliberately left alone: its .f32 not
// moving is the ART half of "an old rack sounds the same". THIS file pins what
// the rework added, and it goes through the real `process()` — the parameter
// table, the per-sample smoothers, the three outputs and the choke — because
// that wrapper is the part a pure-core render cannot see.
//
//   tight  — a tight electronic clap: four fast hands, short ring, small room.
//   loose  — a loose group clap: five hands, LOOSE up, the stereo pair wide.
//            BOTH sides are pinned: the hands sit in different places and the
//            room is different in each speaker, so left is not right.
//   gated  — a long gated-reverb tail: the room holds, then cuts.
//   snap   — a finger snap: two hands 4 ms apart, hands only, narrow and high.
//   bus    — the processing bus working hard: drive, crush, tilt, glue, ceiling.
//
// Each render is a short train of strikes with a different ACCENT on each, so
// the pinned buffer covers accent and (for `loose`) the hit-to-hit variation.
// Every strike lands at least 100 ms in: the worklet's knob smoothers start at
// the default and take ~15 ms to arrive, so an earlier strike would pin the
// glide rather than the setting.
//
// Deterministic by construction. LOOSE draws from a generator seeded when the
// voice is created, so a fresh processor always plays the same sequence of
// "random" claps; the test below renders twice and requires identical bytes.
//
// The .sha pin covers the worklet entry and every lib the per-sample math
// flows through. Re-pin with `task art:update`.

import { describe, expect, it } from 'vitest';
import { dspSourceSha, pinAll, SAMPLE_RATE } from '../../setup/capture';
import { TRIGGER_PULSE_S } from '../../setup/drivers';
import {
  captureWorkletProcessor,
  renderWorklet,
  type WorkletProcessorCtor,
} from '../../setup/worklet';

const SR = SAMPLE_RATE;
const PULSE_N = Math.round(TRIGGER_PULSE_S * SR);

/** Worklet input and output order (packages/dsp/src/clap.ts). */
const IN = { trigger: 0, accent: 1, tone: 2, tail: 3, spread: 4, choke: 5 } as const;
const OUTS = ['audio_out', 'stereo_l', 'stereo_r'] as const;

interface Scene {
  /** Length of the render in seconds. */
  durationS: number;
  /** Strike times in seconds, each with the accent held for that hit. */
  strikes: ReadonlyArray<{ atS: number; accent: number }>;
  /** Param values that differ from the def's defaults. */
  params: Readonly<Record<string, number>>;
}

const SCENES = {
  tight: {
    durationS: 1.5,
    strikes: [{ atS: 0.1, accent: 0.5 }, { atS: 0.6, accent: 0 }, { atS: 1.1, accent: 1 }],
    params: {
      pulses: 4, spread: 6, tone: 1800, width: 0.35, tail: 70, color: 0, snap: 0.75,
      drive: 0.35, burst_decay: 0.7, attack: 0.5, low_cut: 250, level: -3, stereo: 0.3,
    },
  },
  loose: {
    durationS: 2.0,
    strikes: [{ atS: 0.1, accent: 0.5 }, { atS: 0.75, accent: 0 }, { atS: 1.4, accent: 1 }],
    params: {
      pulses: 5, spread: 18, loose: 0.8, build: 0.4, tone: 1100, width: 0.6, tail: 220,
      snap: 0.5, body: 0.4, air: 0.3, room_early: 0.4, drive: 0.15, stereo: 1,
    },
  },
  gated: {
    durationS: 2.0,
    strikes: [{ atS: 0.1, accent: 0.5 }, { atS: 1.1, accent: 1 }],
    params: {
      pulses: 3, spread: 10, tail: 600, snap: 0.3, room_gate: 1, room_tone: 0.4,
      room_early: 0.5, sustain: 0.5, glue: 0.5, stereo: 0.7,
    },
  },
  snap: {
    durationS: 1.0,
    strikes: [{ atS: 0.1, accent: 0.5 }, { atS: 0.4, accent: 0 }, { atS: 0.7, accent: 1 }],
    params: {
      pulses: 2, spread: 4, tone: 2600, width: 0.15, tail: 40, color: 0, snap: 0.85,
      air: 0.3, low_cut: 500, attack: 0.4, level: -3, stereo: 0,
    },
  },
  bus: {
    durationS: 1.5,
    strikes: [{ atS: 0.1, accent: 0.5 }, { atS: 0.6, accent: 0 }, { atS: 1.1, accent: 1 }],
    params: {
      pulses: 4, spread: 9, tail: 180, snap: 0.5, body: 0.5, drive: 0.8, crush: 0.5,
      tilt: -0.4, glue: 0.5, ceiling: 0.35,
    },
  },
} as const satisfies Record<string, Scene>;

type SceneName = keyof typeof SCENES;

let ProcCtor: WorkletProcessorCtor | null = null;
async function clapProcessor(): Promise<WorkletProcessorCtor> {
  ProcCtor ??= await captureWorkletProcessor(
    'clap',
    () => import('../../../packages/dsp/src/clap'),
    SR,
  );
  return ProcCtor;
}

/** Render one scene on a FRESH processor; returns the three outputs. */
async function renderScene(name: SceneName): Promise<Record<(typeof OUTS)[number], Float32Array>> {
  const Proc = await clapProcessor();
  const scene: Scene = SCENES[name];
  const n = Math.round(scene.durationS * SR);

  const trigger = new Float32Array(n);
  const accent = new Float32Array(n);
  scene.strikes.forEach((s, k) => {
    const at = Math.round(s.atS * SR);
    for (let i = at; i < at + PULSE_N && i < n; i++) trigger[i] = 1;
    // The accent is read once, at the strike. Hold it from a little before
    // this strike until the next one, so the edge always reads a settled value.
    const from = Math.max(0, at - PULSE_N);
    const next = scene.strikes[k + 1];
    const to = next ? Math.round(next.atS * SR) - PULSE_N : n;
    for (let i = from; i < to; i++) accent[i] = s.accent;
  });

  // Every param at the def's default, then the scene's own values on top.
  const params: Record<string, number> = {};
  for (const d of Proc.parameterDescriptors ?? []) params[d.name] = d.defaultValue;
  for (const [id, v] of Object.entries(scene.params)) {
    if (!(id in params)) throw new Error(`${name}: '${id}' is not a clap param`);
    params[id] = v;
  }

  const inputs: Array<Float32Array | null> = [null, null, null, null, null, null];
  inputs[IN.trigger] = trigger;
  inputs[IN.accent] = accent;

  return renderWorklet(new Proc(), { totalSamples: n, inputs, params, outputs: OUTS }) as Record<
    (typeof OUTS)[number],
    Float32Array
  >;
}

const at = (s: number): number => Math.round(s * SR);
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
  for (let i = 0; i < a.length; i++) {
    const x = Math.abs(a[i]! - b[i]!);
    if (!(x <= d)) d = x; // NaN must fail, not compare as equal
  }
  return d;
}
const dB = (ratio: number): number => 20 * Math.log10(Math.max(ratio, 1e-12));

/** Which outputs of each scene are pinned, and the baseline name of each. A
 *  scene is pinned on the jack that shows what it is for. */
const PINS: Readonly<Record<SceneName, ReadonlyArray<readonly [(typeof OUTS)[number], string]>>> = {
  tight: [['stereo_l', 'tight_l']],
  loose: [['stereo_l', 'loose_l'], ['stereo_r', 'loose_r']],
  gated: [['stereo_l', 'gated_l']],
  // STEREO is 0 here, so the pair is the mono jack; pin the mono jack.
  snap: [['audio_out', 'snap_out']],
  bus: [['audio_out', 'bus_out']],
};

/** RMS of `b` over a window given in seconds AFTER strike `k` of the scene. */
function after(name: SceneName, b: Float32Array, k: number, fromS: number, toS: number): number {
  const a = at(SCENES[name].strikes[k]!.atS);
  return rms(b, a + at(fromS), Math.min(b.length, a + at(toS)));
}

describe('ART clap / the range the rework added (real worklet)', () => {
  it('every scene: silent until struck, every strike sounds, nothing leaves above full scale', async () => {
    for (const name of Object.keys(SCENES) as SceneName[]) {
      const o = await renderScene(name);
      const first = at(SCENES[name].strikes[0]!.atS);
      for (const k of OUTS) {
        const buf = o[k];
        expect(buf.length, `${name}.${k}`).toBe(Math.round(SCENES[name].durationS * SR));
        expect(buf.every(Number.isFinite), `${name}.${k} is finite`).toBe(true);
        // Exactly zero, not merely quiet: an un-struck clap makes no sound.
        expect(peak(buf, 0, first), `${name}.${k} before the first strike`).toBe(0);
        expect(peak(buf), `${name}.${k} peak`).toBeGreaterThan(0.3);
        expect(peak(buf), `${name}.${k} peak`).toBeLessThanOrEqual(1);
        SCENES[name].strikes.forEach((_, i) => {
          expect(after(name, buf, i, 0, 0.06), `${name}.${k} strike ${i}`).toBeGreaterThan(0.02);
        });
      }
    }
  });

  it('every scene is deterministic: a fresh voice renders the same bytes', async () => {
    for (const name of Object.keys(SCENES) as SceneName[]) {
      const a = await renderScene(name);
      const b = await renderScene(name);
      for (const k of OUTS) expect(maxDiff(a[k], b[k]), `${name}.${k}`).toBe(0);
    }
  });

  it('ACCENT: the hit with accent 1 is louder than the hit with accent 0', async () => {
    const m = (await renderScene('tight')).audio_out;
    // Strike 1 has accent 0, strike 2 has accent 1.
    expect(after('tight', m, 2, 0, 0.06)).toBeGreaterThan(1.2 * after('tight', m, 1, 0, 0.06));
  });

  it('tight: it is over fast — 40 dB down within 100 ms', async () => {
    const m = (await renderScene('tight')).audio_out;
    expect(dB(after('tight', m, 0, 0.1, 0.2) / after('tight', m, 0, 0, 0.03))).toBeLessThan(-40);
  });

  it('loose: the stereo pair is wide, and neither side is the mono jack', async () => {
    const o = await renderScene('loose');
    let ll = 0, rr = 0, lr = 0;
    for (let i = 0; i < o.stereo_l.length; i++) {
      ll += o.stereo_l[i]! ** 2;
      rr += o.stereo_r[i]! ** 2;
      lr += o.stereo_l[i]! * o.stereo_r[i]!;
    }
    const corr = lr / Math.sqrt(ll * rr);
    // Still one clap (related), far from two copies (not ~1).
    expect(corr).toBeGreaterThan(0.1);
    expect(corr).toBeLessThan(0.7);
    expect(maxDiff(o.stereo_l, o.audio_out)).toBeGreaterThan(0.05);
    expect(maxDiff(o.stereo_r, o.audio_out)).toBeGreaterThan(0.05);
    // Both sides carry about the same level: the image is wide, not lopsided.
    expect(Math.abs(dB(Math.sqrt(ll / rr)))).toBeLessThan(1.5);
  });

  it('gated: the room HOLDS, then CUTS', async () => {
    const m = (await renderScene('gated')).audio_out;
    const early = after('gated', m, 0, 0.03, 0.06);
    // Still within 3 dB of where it started, 200–300 ms in. A natural fade of
    // this length would be 20 dB down by then.
    expect(dB(after('gated', m, 0, 0.2, 0.3) / early)).toBeGreaterThan(-3);
    // …and gone, 60 dB down, shortly after the cut.
    expect(dB(after('gated', m, 0, 0.52, 0.6) / early)).toBeLessThan(-60);
  });

  it('snap: far shorter than the tight clap, and mono on all three jacks', async () => {
    const o = await renderScene('snap');
    const tight = (await renderScene('tight')).audio_out;
    const snapShape = after('snap', o.audio_out, 0, 0.03, 0.06) / after('snap', o.audio_out, 0, 0, 0.01);
    const tightShape = after('tight', tight, 0, 0.03, 0.06) / after('tight', tight, 0, 0, 0.01);
    expect(snapShape).toBeLessThan(0.05);
    expect(tightShape).toBeGreaterThan(10 * snapShape);
    // STEREO 0: the pair is the mono voice, sample for sample.
    expect(maxDiff(o.stereo_l, o.audio_out)).toBe(0);
    expect(maxDiff(o.stereo_r, o.audio_out)).toBe(0);
  });

  it('bus: pushed hard, it is denser than the tight clap and still bounded', async () => {
    const bus = (await renderScene('bus')).audio_out;
    const tight = (await renderScene('tight')).audio_out;
    // Crest factor (peak over RMS) across the first 100 ms of the first hit:
    // drive, glue and the ceiling squeeze the peaks toward the body.
    const crest = (name: SceneName, b: Float32Array) => peak(b) / after(name, b, 0, 0, 0.1);
    expect(crest('bus', bus)).toBeLessThan(0.8 * crest('tight', tight));
    expect(peak(bus)).toBeLessThanOrEqual(1);
  });

  it('pins the range baselines (SHA-gated, RMS tier B)', async () => {
    const srcSha = await dspSourceSha(
      'clap.ts',
      'lib/clap-dsp.ts',
      'lib/dsp-utils.ts',
      'lib/oversample.ts',
      'lib/rbj-biquad.ts',
      'lib/wavetable-osc.ts',
    );
    const buffers: Record<string, Float32Array> = {};
    for (const name of Object.keys(SCENES) as SceneName[]) {
      const o = await renderScene(name);
      for (const [out, pinName] of PINS[name]) buffers[pinName] = o[out];
    }
    await pinAll('clap', srcSha, buffers);
  });
});
