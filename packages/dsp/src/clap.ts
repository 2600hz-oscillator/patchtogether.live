// CLAP — hand-clap voice AudioWorkletProcessor.
//
// The per-sample DSP lives in ./lib/clap-dsp.ts: three layers (the BURST of
// hands, the NOISE material, the ROOM tail) into one bus (drive, crush, low
// cut, tilt, transient shaper, glue, level, ceiling), with a mid/side stereo
// pair on top of the mono voice. This file is the worklet wrapper that owns
// the I/O surface: 26 params, 6 audio-rate inputs and 3 mono outputs.
//
// IMPORTANT: this file does NOT `export` anything at the top level —
// top-level exports leak into the bundled dist/<name>.js + break the ART
// classic-script eval. The Processor class is registered via the
// `registerProcessor` side-effect. Tests capture the class through a
// registerProcessor shim before importing this module. (memory:
// dsp-worklet-no-top-level-export)
//
// Inputs (audio-rate node connections):
//   inputs[0] = trigger_in (edge:'trigger' — the STRIKE; per-sample rising
//               edge prev<0.5 && cur>=0.5 detected inside the core step)
//   inputs[1] = accent_in  (cv 0..1, LATCHED at the strike edge by the core)
//   inputs[2] = tone_cv    (±1.5 oct/V on the band centre)
//   inputs[3] = tail_cv    (2 oct of room TIME per volt — +1 V = ×4)
//   inputs[4] = spread_cv  (±1.3 oct/V on the burst spacing, latched per hit)
//   inputs[5] = choke_in   (edge:'gate' — damps the output WHILE high)
//
// Outputs (one mono channel each):
//   outputs[0] = audio_out (the mono voice — the jack the first clap had, and
//                at the new params' defaults the same signal sample for sample)
//   outputs[1] = stereo_l
//   outputs[2] = stereo_r
//
// The `strike` param is the card's manual CLAP pad (the press-param
// pattern): it is OR-ed with trigger_in before the core's edge detector, so a
// pad press fires exactly one clap and an external trigger cable keeps working
// while the pad is held.
//
// Every time constant derives from the LIVE sampleRate (no 48 000 literals).
//
// NOTHING IS ALLOCATED IN process(): the param-array table, the smoothers, the
// core's param object and the output frame are all fields, and the per-sample
// param read is a method, not a closure made inside the loop.

import {
  CLAP_DEFAULTS,
  clapStepStereo,
  decayCoeff,
  makeClapState,
  type ClapParams,
  type ClapState,
} from './lib/clap-dsp';
import { WtParamSmoother } from './lib/wavetable-osc';

// Shim worklet globals when running outside AudioWorkletGlobalScope (vitest
// captures the class via this shim — the registerProcessor-shim loader pattern).
const G = globalThis as unknown as {
  AudioWorkletProcessor?: unknown;
  registerProcessor?: unknown;
};
if (typeof G.AudioWorkletProcessor === 'undefined') {
  G.AudioWorkletProcessor = class {};
}
if (typeof G.registerProcessor === 'undefined') {
  G.registerProcessor = () => {};
}

// The param contract: [name, default, min, max]. Single source for
// parameterDescriptors and the smoother priming below. The first ten rows are
// the first clap's params and MUST NOT change (a saved rack stores them by
// name with no migration step); the rest were added by the rework, and each
// default leaves the mono path untouched.
//
// `strike` is the card's manual pad (0/1, never smoothed — its EDGE is the
// event); `pulses` is a discrete count (latched at the strike edge — smoothing
// an integer would glide it through non-values).
const PARAM_TABLE: ReadonlyArray<readonly [string, number, number, number]> = [
  ['pulses', 3,    2,   5],
  ['spread', 10,   4,   25],
  ['tone',   1000, 400, 3000],
  ['width',  0.5,  0,   1],
  ['tail',   150,  30,  800],
  ['color',  0.15, 0,   1],
  ['snap',   0.5,  0,   1],
  ['drive',  0.2,  0,   1],
  ['level',  0,    -24, 12],
  ['strike', 0,    0,   1],
  // ── added by the rework ──
  ['loose',       0,   0,    1],
  ['burst_decay', 1,   0.25, 4],
  ['build',       0,   -1,   1],
  ['body',        0,   0,    1],
  ['air',         0,   0,    1],
  ['room_tone',   0,   -1,   1],
  ['room_gate',   0,   0,    1],
  ['room_early',  0,   0,    1],
  ['crush',       0,   0,    1],
  ['low_cut',     20,  20,   1000],
  ['tilt',        0,   -1,   1],
  ['attack',      0,   -1,   1],
  ['sustain',     0,   -1,   1],
  ['glue',        0,   0,    1],
  ['ceiling',     0,   0,    1],
  ['stereo',      0.5, 0,    1],
];

/** Params read k-rate + UNSMOOTHED: discrete events / counts. */
const UNSMOOTHED = new Set(['strike', 'pulses']);

/** Row index of a param in PARAM_TABLE, resolved once at module load. */
function row(name: string): number {
  const i = PARAM_TABLE.findIndex((r) => r[0] === name);
  if (i < 0) throw new Error(`clap worklet: no such param '${name}'`);
  return i;
}
const I_PULSES = row('pulses');
const I_SPREAD = row('spread');
const I_TONE = row('tone');
const I_WIDTH = row('width');
const I_TAIL = row('tail');
const I_COLOR = row('color');
const I_SNAP = row('snap');
const I_DRIVE = row('drive');
const I_LEVEL = row('level');
const I_STRIKE = row('strike');
const I_LOOSE = row('loose');
const I_BURST_DECAY = row('burst_decay');
const I_BUILD = row('build');
const I_BODY = row('body');
const I_AIR = row('air');
const I_ROOM_TONE = row('room_tone');
const I_ROOM_GATE = row('room_gate');
const I_ROOM_EARLY = row('room_early');
const I_CRUSH = row('crush');
const I_LOW_CUT = row('low_cut');
const I_TILT = row('tilt');
const I_ATTACK = row('attack');
const I_SUSTAIN = row('sustain');
const I_GLUE = row('glue');
const I_CEILING = row('ceiling');
const I_STEREO = row('stereo');

/** Choke damp: while choke_in is high the output is multiplied by a factor
 *  that falls to −60 dB in CHOKE_FALL_MS; on release it recovers through a
 *  one-pole. Both are short ramps, so neither edge clicks. At rest the factor
 *  is exactly 1, so an unpatched choke changes nothing. (The kick's values.) */
const CHOKE_FALL_MS = 30;
const CHOKE_RISE_HZ = 15;
const FLUSH = 1e-20;

// Not `export`ed at the top level by design — see the file-header note.
class ClapProcessor extends AudioWorkletProcessor {
  private sr: number;
  private st: ClapState;

  // Reused per-sample param object for the core (no per-sample GC).
  private p: ClapParams;

  // One smoother per continuous param (the 80 Hz one-pole pattern), indexed
  // like PARAM_TABLE. The two unsmoothed rows hold a smoother that is never
  // stepped, so the array stays dense.
  private sm: WtParamSmoother[] = [];
  // This block's AudioParam arrays, indexed like PARAM_TABLE. Refilled at the
  // top of every block; holds references, allocates nothing.
  private arr: Array<Float32Array | undefined> = [];
  // The core's output frame: [mono, left, right].
  private frame = new Float64Array(3);

  private chokeDamp = 1;
  private chokeFall: number;
  private chokeRise: number;

  constructor(options?: { processorOptions?: unknown }) {
    super(options);
    this.sr = sampleRate;
    this.st = makeClapState();
    this.p = { ...CLAP_DEFAULTS };
    for (const [, def] of PARAM_TABLE) {
      const s = new WtParamSmoother(this.sr);
      // Prime to the default so first-sample reads aren't a ramp from 0.
      s.prime(def);
      this.sm.push(s);
      this.arr.push(undefined);
    }
    this.chokeFall = decayCoeff(CHOKE_FALL_MS, this.sr);
    this.chokeRise = 1 - Math.exp((-2 * Math.PI * CHOKE_RISE_HZ) / this.sr);
  }

  static get parameterDescriptors() {
    return PARAM_TABLE.map(([name, def, min, max]) => ({
      name,
      defaultValue: def,
      minValue: min,
      maxValue: max,
      // `strike` (a pad) + `pulses` (a latched count) are discrete →
      // k-rate; everything else a-rate so per-sample CV reaches the DSP.
      automationRate: (UNSMOOTHED.has(name) ? 'k-rate' : 'a-rate') as 'a-rate' | 'k-rate',
    }));
  }

  /** Row `i`'s raw value at sample `s` (the table default when the host
   *  passed no array for it). */
  private raw(i: number, s: number): number {
    const a = this.arr[i];
    if (a === undefined || a.length === 0) return (PARAM_TABLE[i] as (typeof PARAM_TABLE)[number])[1];
    return (a.length > 1 ? a[s] : a[0]) as number;
  }

  /** Row `i`'s smoothed value at sample `s`. */
  private rd(i: number, s: number): number {
    return (this.sm[i] as WtParamSmoother).step(this.raw(i, s));
  }

  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean {
    const inTrig   = inputs[0]?.[0];
    const inAccent = inputs[1]?.[0];
    const inTone   = inputs[2]?.[0];
    const inTail   = inputs[3]?.[0];
    const inSpread = inputs[4]?.[0];
    const inChoke  = inputs[5]?.[0];
    const outM = outputs[0]?.[0];
    const outL = outputs[1]?.[0];
    const outR = outputs[2]?.[0];
    const n = outM ? outM.length : outL ? outL.length : outR ? outR.length : 0;
    if (n === 0) return true;

    const arr = this.arr;
    for (let i = 0; i < PARAM_TABLE.length; i++) {
      arr[i] = parameters[(PARAM_TABLE[i] as (typeof PARAM_TABLE)[number])[0]];
    }

    // The manual CLAP pad (k-rate): OR-ed with trigger_in below so the
    // core's per-sample edge detector fires exactly once per press.
    const strike = this.raw(I_STRIKE, 0) >= 0.5 ? 1 : 0;
    // Discrete pulse count (k-rate, unsmoothed — the core latches it at
    // the strike edge).
    const pulses = this.raw(I_PULSES, 0);

    const p = this.p;
    const st = this.st;
    const sr = this.sr;
    const frame = this.frame;
    for (let s = 0; s < n; s++) {
      p.pulses     = pulses;
      p.spread     = this.rd(I_SPREAD, s);
      p.tone       = this.rd(I_TONE, s);
      p.width      = this.rd(I_WIDTH, s);
      p.tail       = this.rd(I_TAIL, s);
      p.color      = this.rd(I_COLOR, s);
      p.snap       = this.rd(I_SNAP, s);
      p.drive      = this.rd(I_DRIVE, s);
      p.level      = this.rd(I_LEVEL, s);
      p.loose      = this.rd(I_LOOSE, s);
      p.burstDecay = this.rd(I_BURST_DECAY, s);
      p.build      = this.rd(I_BUILD, s);
      p.body       = this.rd(I_BODY, s);
      p.air        = this.rd(I_AIR, s);
      p.roomTone   = this.rd(I_ROOM_TONE, s);
      p.gate       = this.rd(I_ROOM_GATE, s);
      p.roomEarly  = this.rd(I_ROOM_EARLY, s);
      p.crush      = this.rd(I_CRUSH, s);
      p.lowCut     = this.rd(I_LOW_CUT, s);
      p.tilt       = this.rd(I_TILT, s);
      p.attack     = this.rd(I_ATTACK, s);
      p.sustain    = this.rd(I_SUSTAIN, s);
      p.glue       = this.rd(I_GLUE, s);
      p.ceiling    = this.rd(I_CEILING, s);
      p.stereo     = this.rd(I_STEREO, s);
      p.toneCv     = inTone ? (inTone[s] ?? 0) : 0;
      p.tailCv     = inTail ? (inTail[s] ?? 0) : 0;
      p.spreadCv   = inSpread ? (inSpread[s] ?? 0) : 0;

      const trig = Math.max(inTrig ? (inTrig[s] ?? 0) : 0, strike);
      const accent = inAccent ? (inAccent[s] ?? 0) : 0;
      clapStepStereo(trig, accent, p, sr, st, frame);

      // ── CHOKE (edge:'gate'): damp WHILE high through a fast ramp, recover
      // through a one-pole on release. Applied after the ceiling, to all three
      // outputs alike. ──
      const choke = inChoke ? (inChoke[s] ?? 0) : 0;
      if (choke >= 0.5) {
        this.chokeDamp *= this.chokeFall;
        if (this.chokeDamp < FLUSH) this.chokeDamp = 0;
      } else {
        this.chokeDamp += (1 - this.chokeDamp) * this.chokeRise;
      }
      const damp = this.chokeDamp;
      if (outM) outM[s] = (frame[0] as number) * damp;
      if (outL) outL[s] = (frame[1] as number) * damp;
      if (outR) outR[s] = (frame[2] as number) * damp;
    }

    return true;
  }
}

registerProcessor('clap', ClapProcessor);
