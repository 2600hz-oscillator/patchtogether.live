// CYMBAL — closed hat, open hat and crash from one resonant metal model.
// AudioWorkletProcessor wrapper; the per-sample DSP is ./lib/cymbal-dsp.ts.
//
// IMPORTANT: this file does NOT `export` anything at the top level —
// top-level exports leak into the bundled dist/<name>.js and break the ART
// classic-script eval. The Processor class is registered through the
// `registerProcessor` side effect; tests capture it through a shim.
//
// Inputs (audio-rate node connections):
//   inputs[0] = trigger_in (edge:'trigger') — strikes the articulation the
//               VOICE param selects, read at the edge sample (so a voice CV
//               that changes on the same sample as the trigger is honoured).
//               The manual STRIKE button sums in here.
//   inputs[1] = closed_in  (edge:'trigger') — always a closed hat
//   inputs[2] = open_in    (edge:'trigger') — always an open hat
//   inputs[3] = crash_in   (edge:'trigger') — always a crash
//   inputs[4] = accent_in  (cv 0..1, read at the strike edge only)
//   inputs[5] = choke_in   (edge:'gate') — damps both bodies WHILE high
//   inputs[6] = pitch_cv   (1 V/oct, transposes the whole voice)
//
// Every trigger is a per-sample rising edge against GATE_HI. When more than
// one lands on the same sample, the dedicated inputs win over trigger_in and
// OPEN wins over CLOSED (a hi-hat cannot be both).
//
// Output: outputs[0] = one STEREO output. The web factory fans it into
// audio_l / audio_r through a ChannelSplitter.
//
// CONTROL RATE. Params are read, smoothed (80 Hz one-pole) and turned into
// filter / envelope coefficients every CONTROL_PERIOD samples, not every
// sample: a cymbal has no audio-rate destinations, and this keeps all the
// transcendental math out of the inner loop.
//
// NO ALLOCATION IN process(): the smoothed values, the param object and the
// stereo frame are fields; nothing below creates an array, closure or string
// per block.

import {
  CYMBAL_CLOSED,
  CYMBAL_CRASH,
  CYMBAL_DEFAULTS,
  CYMBAL_OPEN,
  GATE_HI,
  cymbalBodyControl,
  cymbalBodyRetire,
  cymbalOutputControl,
  cymbalOutputReset,
  cymbalSetChoke,
  cymbalStep,
  cymbalStrike,
  makeCymbalState,
  type CymbalParams,
  type CymbalState,
} from './lib/cymbal-dsp';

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
// parameterDescriptors and the smoother. Index 0 (`voice`) is the discrete
// articulation selector: it is never smoothed and is read only at a
// trigger_in edge. The rest are continuous.
const PARAM_TABLE: ReadonlyArray<readonly [string, number, number, number]> = [
  ['voice',        0,    0,    2],
  ['tune',         205,  100,  1000],
  ['spread',       0.5,  0,    1],
  ['ring',         0.35, 0,    1],
  ['noise',        0.25, 0,    1],
  ['color',        7000, 2000, 12000],
  ['reso',         0.3,  0,    1],
  ['body',         0.3,  0,    1],
  ['air',          0.4,  0,    1],
  ['damp',         0.5,  0,    1],
  ['closed_decay', 60,   10,   400],
  ['open_decay',   500,  100,  4000],
  ['snap',         0.25, 0,    1],
  ['crash_decay',  1800, 300,  8000],
  ['crash_tune',   -7,   -24,  12],
  ['bloom',        25,   0,    150],
  ['wash',         0.5,  0,    1],
  ['hpf',          1400, 100,  8000],
  ['drive',        0.15, 0,    1],
  ['width',        0.6,  0,    1],
  ['level',        0,    -24,  12],
];
const N_PARAMS = PARAM_TABLE.length;

/** Samples between control updates (3 kHz at 48 kHz). */
const CONTROL_PERIOD = 16;
/** Param smoother corner, Hz. */
const SMOOTH_HZ = 80;

// Not `export`ed at the top level by design — see the file-header note.
class CymbalProcessor extends AudioWorkletProcessor {
  private sr: number;
  private st: CymbalState;
  /** Reused param object handed to the core. */
  private p: CymbalParams;
  /** Smoothed param values, indexed like PARAM_TABLE. */
  private sm = new Float64Array(N_PARAMS);
  private alpha: number;
  private primed = false;
  /** Samples left until the next control update (0..CONTROL_PERIOD). */
  private untilControl = 0;
  /** Previous sample of each trigger input, for the rising-edge compare. */
  private prevTrig = 0;
  private prevClosed = 0;
  private prevOpen = 0;
  private prevCrash = 0;
  private chokeHeld = false;
  /** Reused stereo frame. */
  private lr = new Float32Array(2);

  constructor(options?: { processorOptions?: unknown }) {
    super(options);
    this.sr = sampleRate;
    this.st = makeCymbalState(this.sr);
    this.p = { ...CYMBAL_DEFAULTS };
    for (let i = 0; i < N_PARAMS; i++) this.sm[i] = (PARAM_TABLE[i] as readonly [string, number, number, number])[1];
    this.alpha = 1 - Math.exp((-2 * Math.PI * SMOOTH_HZ * CONTROL_PERIOD) / this.sr);
    cymbalOutputControl(this.st, this.p, this.sr);
  }

  static get parameterDescriptors() {
    return PARAM_TABLE.map(([name, def, min, max]) => ({
      name,
      defaultValue: def,
      minValue: min,
      maxValue: max,
      automationRate: 'a-rate' as const,
    }));
  }

  /** Read every continuous param at sample `s`, smooth it, and copy the
   *  result into the core's param object. `snap` = jump straight to the
   *  target (first block only, so a saved rack does not ramp in). */
  private readParams(parameters: Record<string, Float32Array>, s: number, snap: boolean): void {
    const sm = this.sm;
    const alpha = snap ? 1 : this.alpha;
    for (let i = 1; i < N_PARAMS; i++) {
      const arr = parameters[(PARAM_TABLE[i] as readonly [string, number, number, number])[0]];
      if (!arr || arr.length === 0) continue;
      const v = (arr.length > 1 ? arr[s] : arr[0]) as number;
      sm[i] = (sm[i] as number) + alpha * (v - (sm[i] as number));
    }
    const p = this.p;
    p.tune = sm[1] as number;
    p.spread = sm[2] as number;
    p.ring = sm[3] as number;
    p.noise = sm[4] as number;
    p.color = sm[5] as number;
    p.reso = sm[6] as number;
    p.body = sm[7] as number;
    p.air = sm[8] as number;
    p.damp = sm[9] as number;
    p.closedDecay = sm[10] as number;
    p.openDecay = sm[11] as number;
    p.snap = sm[12] as number;
    p.crashDecay = sm[13] as number;
    p.crashTune = sm[14] as number;
    p.bloom = sm[15] as number;
    p.wash = sm[16] as number;
    p.hpf = sm[17] as number;
    p.drive = sm[18] as number;
    p.width = sm[19] as number;
    p.level = sm[20] as number;
  }

  process(
    inputs: Float32Array[][],
    outputs: Float32Array[][],
    parameters: Record<string, Float32Array>,
  ): boolean {
    const outL = outputs[0]?.[0];
    const outR = outputs[0]?.[1];
    if (!outL) return true;
    const n = outL.length;

    const inTrig = inputs[0]?.[0];
    const inClosed = inputs[1]?.[0];
    const inOpen = inputs[2]?.[0];
    const inCrash = inputs[3]?.[0];
    const inAccent = inputs[4]?.[0];
    const inChoke = inputs[5]?.[0];
    const inPitch = inputs[6]?.[0];

    const st = this.st;
    const hat = st.hat;
    const crash = st.crash;
    const p = this.p;
    const sr = this.sr;
    const lr = this.lr;

    if (!this.primed) {
      this.readParams(parameters, 0, true);
      cymbalOutputControl(st, p, sr);
      this.primed = true;
    }

    // The articulation trigger_in plays. Read per sample at the edge below.
    const voiceArr = parameters.voice;
    const voiceLen = voiceArr ? voiceArr.length : 0;

    for (let s = 0; s < n; s++) {
      // ── control rate: smooth params, refresh coefficients, retire bodies ──
      if (this.untilControl === 0) {
        this.untilControl = CONTROL_PERIOD;
        this.readParams(parameters, s, false);
        p.pitchCv = inPitch ? (inPitch[s] as number) : 0;
        if (hat.active && !cymbalBodyRetire(hat)) cymbalBodyControl(hat, p, sr, false);
        if (crash.active && !cymbalBodyRetire(crash)) cymbalBodyControl(crash, p, sr, true);
        if (hat.active || crash.active) cymbalOutputControl(st, p, sr);
        else cymbalOutputReset(st);
      }
      this.untilControl--;

      // ── choke: level-sensitive, both edges seen per sample ──
      const held = inChoke ? (inChoke[s] as number) >= GATE_HI : false;
      if (held !== this.chokeHeld) {
        this.chokeHeld = held;
        cymbalSetChoke(st, held);
      }

      // ── strikes: one per rising edge on each trigger input ──
      const tg = inTrig ? (inTrig[s] as number) : 0;
      const tc = inClosed ? (inClosed[s] as number) : 0;
      const to = inOpen ? (inOpen[s] as number) : 0;
      const tx = inCrash ? (inCrash[s] as number) : 0;
      const eg = tg >= GATE_HI && this.prevTrig < GATE_HI;
      const ec = tc >= GATE_HI && this.prevClosed < GATE_HI;
      const eo = to >= GATE_HI && this.prevOpen < GATE_HI;
      const ex = tx >= GATE_HI && this.prevCrash < GATE_HI;
      this.prevTrig = tg;
      this.prevClosed = tc;
      this.prevOpen = to;
      this.prevCrash = tx;
      if (eg || ec || eo || ex) {
        const wasIdle = !hat.active && !crash.active;
        const accent = inAccent ? (inAccent[s] as number) : 0;
        // Later lines win on the same sample: dedicated inputs over the
        // selector, OPEN over CLOSED.
        let hatVoice = -1;
        let crashHit = ex;
        if (eg) {
          const v = voiceLen > 1 ? (voiceArr![s] as number) : voiceLen === 1 ? (voiceArr![0] as number) : 0;
          if (v >= 1.5) crashHit = true;
          else hatVoice = v >= 0.5 ? CYMBAL_OPEN : CYMBAL_CLOSED;
        }
        if (ec) hatVoice = CYMBAL_CLOSED;
        if (eo) hatVoice = CYMBAL_OPEN;
        if (hatVoice >= 0) cymbalStrike(hat, hatVoice, accent, p, sr);
        if (crashHit) cymbalStrike(crash, CYMBAL_CRASH, accent, p, sr);
        if (wasIdle) cymbalOutputControl(st, p, sr);
      }

      // ── audio ──
      if (hat.active || crash.active) {
        cymbalStep(st, lr);
        outL[s] = lr[0] as number;
        if (outR) outR[s] = lr[1] as number;
      } else {
        outL[s] = 0;
        if (outR) outR[s] = 0;
      }
    }

    return true;
  }
}

registerProcessor('cymbal', CymbalProcessor);
