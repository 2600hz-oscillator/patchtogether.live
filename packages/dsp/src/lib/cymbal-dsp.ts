// CYMBAL (id `cymbal`) — pure DSP core. One resonant metal model that plays
// a closed hat, an open hat and a crash.
//
// THE MODEL, and why this one. A cymbal is a metal plate with hundreds of
// inharmonic modes packed so tightly that they read as a pitched-ish noise.
// The cheapest thing that gets close is the one the TR-808 used for all three
// of its metal voices: a cluster of detuned square waves (already a dense,
// inharmonic comb of partials) pushed through resonant band-pass filters that
// pick out the regions a real cymbal rings in, with a separate decay per
// region. This file is that idea, generalised:
//
//   METAL  — six band-limited square oscillators at inharmonic ratios of TUNE
//            (the 808's own six at the defaults). SPREAD scales the ratios,
//            RING cross-multiplies them (ring modulation: far more partials),
//            NOISE crossfades in white noise. The cluster is differentiated
//            before the filters so its partials are all the same strength,
//            which is closer to a real plate than a raw square's falling
//            spectrum and keeps the low clank out of the hats.
//   TONE   — three resonant band-pass filters around COLOR (low / mid / high).
//            RESO is their Q, BODY and AIR set the low and high band levels.
//            Each band has its OWN envelope, and DAMP makes the higher bands
//            die sooner, which is what makes a cymbal get darker as it fades.
//   STRIKE — closed, open and crash are three ways of hitting that same
//            model: they differ in decay time, and the crash also sits lower
//            (CRASH TUNE), swells in (BLOOM) and can be made noisier (WASH).
//   OUT    — a soft clip (DRIVE), a high-pass (HPF), the stereo WIDTH, LEVEL
//            and a final soft bound, so the output never reaches full scale.
//
// TWO BODIES OF THE SAME METAL. The model is instantiated twice: one body for
// the hats, one for the crash. Closed and open share the hat body, so a closed
// hit takes over a ringing open hat (the choke every hi-hat has). The crash
// has its own body so it keeps ringing while the hats play. Both bodies run
// the identical code below with different settings; an idle body costs
// nothing.
//
// STEREO. The six oscillators (and two noise sources) are split into an A
// half and a B half, each through its own copy of the filter bank. WIDTH pans
// the halves apart: 0 = both halves in both channels (L == R exactly), 1 = A
// hard left, B hard right. The halves share no oscillator and no noise, so a
// mono fold-down never combs; each channel keeps the same level at every
// WIDTH, and the mono sum of a fully wide voice is about 3 dB down.
//
// NO TWO HITS ARE SAMPLE-IDENTICAL. The oscillators run on between strikes of
// a ringing body and are never reset, as on the hardware, so each hit catches
// the cluster at a different point. A render from a fresh state is still
// fully deterministic.
//
// Discipline (cloned from kickdrum-dsp / clap-dsp): explicit state objects,
// every time constant derived from the LIVE sample rate, deterministic (two
// fixed-seed xorshift32 noise sources per body, no Math.random / Date.now),
// and NO allocation after `makeCymbalState()` — every scratch value lives in
// a typed-array or number field.

import { GATE_HI } from '../../../web/src/lib/audio/gate-trigger';
import { clamp } from './dsp-utils';

export { GATE_HI };

// ── Articulations ───────────────────────────────────────────────────────────

/** The three strikes. The numeric values are the `voice` param's steps, so
 *  they are part of the saved-rack contract: never renumber, only append. */
export const CYMBAL_CLOSED = 0;
export const CYMBAL_OPEN = 1;
export const CYMBAL_CRASH = 2;

// ── Voicing constants ───────────────────────────────────────────────────────

/** Oscillator ratios at SPREAD 0.5 — the TR-808's six metal oscillators
 *  (205.3 / 304.4 / 369.6 / 522.7 / 540 / 800 Hz) divided by the lowest. With
 *  TUNE at its 205 Hz default the cluster is the 808's own. */
export const CYMBAL_RATIOS: readonly number[] = [1, 1.4827, 1.8003, 2.546, 2.6303, 3.8967];
/** SPREAD maps 0..1 to a multiplier on (ratio − 1): 0 = a tight cluster,
 *  0.5 = the 808 ratios, 1 = stretched wide. */
const SPREAD_MIN = 0.25;
const SPREAD_SPAN = 1.5;
/** Band centres as multiples of COLOR: low / mid / high. At the 7 kHz default
 *  the low and mid bands sit where the TR-808 cymbal's two band-passes do
 *  (about 3.4 and 7.1 kHz); the high band adds the sizzle above them.
 *  Deliberately not octaves, so the bands never line up on the same partials. */
export const CYMBAL_BAND_RATIOS: readonly number[] = [0.48, 1, 1.75];
/** The gain at which each band carries the same energy as the mid band. The
 *  bands are constant-Q, so the low one is narrow and needs a lift and the
 *  high one is wide and needs a cut (measured on the flat source). */
const BAND_EQUAL: readonly number[] = [1.44, 1, 0.76];
/** How far each band's knob reaches past that match. AIR goes to twice the
 *  mid band's energy, so it has real reach above the middle of its travel. */
const BAND_REACH: readonly number[] = [1, 1, 2];
/** RESO maps 0..1 to band-pass Q, log: 0.6 (a broad wash) → 14.4 (whistling). */
const Q_MIN = 0.6;
const Q_RANGE = 24;
/** How far the loudness is evened out across RESO. 0 would leave narrow bands
 *  quiet, 1 would over-boost the ringing partials. Measured, see the test. */
const Q_COMP_EXP = 0.55;
const Q_REF = 1.75;
/** DAMP: each band up decays this much faster. ratio = 1 − DAMP_DEPTH·damp per
 *  band step, so damp 1 → the high band lasts 1/16 as long as the low band. */
const DAMP_DEPTH = 0.75;
/** BLOOM: the crash's swell. The low band comes in first, the high band last. */
const BLOOM_BAND: readonly number[] = [0.35, 0.7, 1];
/** The swell is a one-pole rise aimed this far past the target, so it gets
 *  there in a finite time instead of creeping up on it. */
const RISE_OVERSHOOT = 1.05;
/** Time constants in the stated bloom time: the rise covers the bloom in
 *  three of them, and lands on the target a hair after (× RISE_SPAN). */
const RISE_TAUS = 3;
const RISE_SPAN = Math.log(RISE_OVERSHOOT / (RISE_OVERSHOOT - 1)) / RISE_TAUS;
/** WASH (crash only): how much extra noise, ring modulation and low band it
 *  adds, and how much it widens the bands. */
const WASH_NOISE = 0.7;
const WASH_RING = 0.6;
const WASH_BODY = 0.6;
const WASH_Q = 0.5;
/** The crash is struck harder than a hat: a fixed +3 dB on its body. */
const CRASH_TRIM = 1.4;
/** SNAP: a burst of raw noise at the strike, like the stick landing. */
const SNAP_MS = 4;
const SNAP_GAIN = 1.6;
/** Source balance. A square wave's partials fall away with frequency (6 dB
 *  per octave), which would leave the cluster all low clank and no shimmer. So
 *  the cluster is differentiated before the filters: every partial then has
 *  the same strength, like the dense modes of a real plate, and the metal and
 *  the noise are both flat sources that the filter bank shapes the same way.
 *  DIFF_REF_HZ is where the differentiator has unity gain. NOISE_TRIM sets the
 *  NOISE knob to cross over at equal loudness (measured at the default TUNE). */
const DIFF_REF_HZ = 7000;
const NOISE_TRIM = 0.2;
const TUNE_REF = 205;
/** Accent (0..1, latched per hit): louder, a little longer, brighter. */
const ACCENT_VEL = 0.8;
const ACCENT_DECAY = 0.35;
const ACCENT_BRIGHT = 0.5;
/** choke_in: time for a held choke to pull a ringing body down by 60 dB. */
export const CYMBAL_CHOKE_MS = 30;
/** A body below this level is switched off (−100 dB) and costs nothing. */
const IDLE_LEVEL = 1e-5;
/** Trim on each body's output, set so a default hit peaks near DRIVE_REF
 *  going into the drive stage (measured; see the level test). */
const BODY_TRIM = 2.5;
/** DRIVE: pre-gain into the soft clipper is 1..1+DRIVE_GAIN. The make-up gain
 *  holds a peak of DRIVE_REF where it was, so DRIVE thickens the tail instead
 *  of being a second volume knob. */
const DRIVE_GAIN = 7;
const DRIVE_REF = 0.6;

/** The rate the noise levels were tuned at. */
const NOISE_REF_SR = 48000;

const LN_1000 = 6.907755278982137;
const INT32_TO_UNIT = 4.656612873077393e-10; // 1 / 2^31

// ── Params ──────────────────────────────────────────────────────────────────

/** The control values the core reads. Ids match the def's params (camelCase).
 *  The worklet owns smoothing; the core clamps. */
export interface CymbalParams {
  /** Base frequency of the oscillator cluster, Hz. */
  tune: number;
  /** 0..1 — how far apart the six oscillators sit. */
  spread: number;
  /** 0..1 — ring modulation between the oscillators. */
  ring: number;
  /** 0..1 — white noise mixed into the source. */
  noise: number;
  /** Filter-bank centre, Hz. */
  color: number;
  /** 0..1 — band-pass Q. */
  reso: number;
  /** 0..1 — level of the low band. */
  body: number;
  /** 0..1 — level of the high band. */
  air: number;
  /** 0..1 — how much sooner the higher bands die. */
  damp: number;
  /** Closed-hat decay, ms to −60 dB. */
  closedDecay: number;
  /** Open-hat decay, ms to −60 dB. */
  openDecay: number;
  /** 0..1 — stick click at the strike. */
  snap: number;
  /** Crash decay, ms to −60 dB. */
  crashDecay: number;
  /** Crash pitch offset, semitones. */
  crashTune: number;
  /** Crash swell time, ms. */
  bloom: number;
  /** 0..1 — crash-only extra noise and density. */
  wash: number;
  /** High-pass cutoff, Hz. */
  hpf: number;
  /** 0..1 — soft-clip amount. */
  drive: number;
  /** 0..1 — stereo width. */
  width: number;
  /** Output level, dB. */
  level: number;
  /** 1 V/oct transpose of the whole voice (0 = as tuned). */
  pitchCv: number;
}

export const CYMBAL_DEFAULTS: CymbalParams = {
  tune: 205,
  spread: 0.5,
  ring: 0.35,
  noise: 0.25,
  color: 7000,
  reso: 0.3,
  body: 0.3,
  air: 0.4,
  damp: 0.5,
  closedDecay: 60,
  openDecay: 500,
  snap: 0.25,
  crashDecay: 1800,
  crashTune: -7,
  bloom: 25,
  wash: 0.5,
  hpf: 1400,
  drive: 0.15,
  width: 0.6,
  level: 0,
  pitchCv: 0,
};

// ── Control laws (pure — the faceplate model imports these) ─────────────────

/** −60 dB decay time (ms) → per-sample envelope multiplier. */
export function cymbalDecayCoeff(ms: number, sr: number): number {
  const samples = Math.max(1, (clamp(ms, 0.5, 60000) / 1000) * sr);
  return Math.exp(-LN_1000 / samples);
}

/** Frequency ratio of oscillator `i` (0..5) at a SPREAD setting. */
export function cymbalRatio(i: number, spread: number): number {
  const m = SPREAD_MIN + SPREAD_SPAN * clamp(spread, 0, 1);
  return 1 + ((CYMBAL_RATIOS[i] ?? 1) - 1) * m;
}

/** Band-pass Q for a RESO setting (and the crash's WASH, which widens it). */
export function cymbalQ(reso: number, wash = 0): number {
  const q = Q_MIN * Math.pow(Q_RANGE, clamp(reso, 0, 1));
  return Math.max(0.5, q * (1 - WASH_Q * clamp(wash, 0, 1)));
}

/** Centre of band `k` (0 low, 1 mid, 2 high), Hz, before the transpose. */
export function cymbalBandHz(color: number, k: number): number {
  return clamp(color, 1000, 14000) * (CYMBAL_BAND_RATIOS[k] ?? 1);
}

/** How long band `k` lasts as a fraction of the stated decay. */
export function cymbalDampFactor(damp: number, k: number): number {
  return Math.pow(1 - DAMP_DEPTH * clamp(damp, 0, 1), k);
}

/** The decay knob an articulation reads, ms. */
export function cymbalVoiceDecayMs(voice: number, p: CymbalParams): number {
  if (voice === CYMBAL_CRASH) return clamp(p.crashDecay, 300, 8000);
  if (voice === CYMBAL_OPEN) return clamp(p.openDecay, 100, 4000);
  return clamp(p.closedDecay, 10, 400);
}

/** −60 dB time of band `k` for an articulation, ms (accent lengthens it). */
export function cymbalBandDecayMs(voice: number, k: number, p: CymbalParams, accent = 0): number {
  return (
    cymbalVoiceDecayMs(voice, p) *
    cymbalDampFactor(p.damp, k) *
    (1 + ACCENT_DECAY * clamp(accent, 0, 1))
  );
}

/** Swell time of band `k`, ms. Only the crash blooms. */
export function cymbalBloomMs(voice: number, k: number, p: CymbalParams): number {
  if (voice !== CYMBAL_CRASH) return 0;
  return clamp(p.bloom, 0, 150) * (BLOOM_BAND[k] ?? 1);
}

/** Gain that keeps the metal's loudness steady as TUNE moves. A higher
 *  cluster has fewer, stronger partials in any band and its energy there goes
 *  up in proportion, so this is the square root of the inverse, held to ±9 dB. */
export function cymbalMetalComp(tune: number): number {
  return clamp(Math.sqrt(TUNE_REF / clamp(tune, 50, 2000)), 0.35, 2.8);
}

/** Mix level of band `k` (before the fixed trim and the Q compensation).
 *  `wash` is the crash's WASH (0 for the hats): it fills in the low band. */
export function cymbalBandMix(k: number, p: CymbalParams, wash = 0): number {
  if (k === 0) {
    const body = clamp(p.body, 0, 1);
    return body + clamp(wash, 0, 1) * WASH_BODY * (1 - body);
  }
  if (k === 2) return clamp(p.air, 0, 1);
  return 1;
}

/** Band `k`'s loudness relative to the mid band: its mix level times how far
 *  its knob reaches. The faceplate picture weights the three band envelopes
 *  with this. */
export function cymbalBandWeight(k: number, p: CymbalParams, wash = 0): number {
  return cymbalBandMix(k, p, wash) * (BAND_REACH[k] ?? 1);
}

/**
 * One band's envelope, as a level 0..1 at `tMs` after an unaccented strike
 * from rest: the bloom rise (if any), then the decay to −60 dB over
 * `decayMs`. This is the closed form of what `cymbalBodyStep` does sample by
 * sample; the two are held together by a test.
 */
export function cymbalBandLevelAt(tMs: number, decayMs: number, bloomMs: number): number {
  if (tMs < 0) return 0;
  let t = tMs;
  if (bloomMs >= 0.25) {
    const riseMs = bloomMs * RISE_SPAN;
    if (t < riseMs) return RISE_OVERSHOOT * (1 - Math.exp((-RISE_TAUS * t) / bloomMs));
    t -= riseMs;
  }
  return Math.exp((-LN_1000 * t) / Math.max(0.5, decayMs));
}

/** Strike level for an accent (1 = unaccented). */
export function cymbalAccentGain(accent: number): number {
  return 1 + ACCENT_VEL * clamp(accent, 0, 1);
}

// ── State ───────────────────────────────────────────────────────────────────

/** One struck body of the metal: its oscillators, noise, filter bank and
 *  band envelopes. The hat body and the crash body are two of these. */
export interface CymbalBody {
  /** Oscillator phases 0..1 and per-sample increments (6 each). */
  phase: Float64Array;
  inc: Float64Array;
  /** Last sample of each half's oscillator mix (the differentiator's memory)
   *  and a flag that primes it on the first sample after a strike from rest. */
  prevA: number;
  prevB: number;
  fresh: boolean;
  /** xorshift32 states for the A and B noise sources. */
  rngA: number;
  rngB: number;
  /** Trapezoidal SVF integrator states, index = band·2 + side (6 each). */
  ic1: Float64Array;
  ic2: Float64Array;
  /** SVF coefficients per band (3 each). */
  a1: Float64Array;
  a2: Float64Array;
  a3: Float64Array;
  /** Output gain per band: mix × trim × Q normalisation. */
  gain: Float64Array;
  /** Band envelopes: current level, decay multiplier, swell coefficient and
   *  a flag for "still swelling". */
  lvl: Float64Array;
  dec: Float64Array;
  rise: Float64Array;
  rising: Uint8Array;
  /** Level the swell is heading for (the accent gain of the last strike). */
  tgt: number;
  /** Stick-click envelope and its decay multiplier. */
  click: number;
  clickDec: number;
  clickGain: number;
  /** Source mix. */
  metalGain: number;
  noiseGain: number;
  ringAmt: number;
  /** Which articulation last struck this body, and its latched accent. */
  voice: number;
  accent: number;
  /** 1 normally; the choke decay multiplier while choke_in is held. */
  chokeMul: number;
  active: boolean;
  /** This sample's two halves. */
  outA: number;
  outB: number;
}

export interface CymbalState {
  hat: CymbalBody;
  crash: CymbalBody;
  /** Output high-pass (trapezoidal SVF) coefficients and states per half. */
  hA1: number;
  hA2: number;
  hA3: number;
  hK: number;
  hIc1A: number;
  hIc2A: number;
  hIc1B: number;
  hIc2B: number;
  /** Width matrix: L = wa·A + wb·B, R = wb·A + wa·B. */
  wa: number;
  wb: number;
  /** Drive pre-gain and make-up (driveOn false = stage skipped). */
  driveOn: boolean;
  drivePre: number;
  drivePost: number;
  /** Linear output gain (the LEVEL knob). */
  outGain: number;
  /** Per-sample choke decay multiplier for this sample rate. */
  chokeCoef: number;
}

function makeBody(seedA: number, seedB: number): CymbalBody {
  return {
    phase: new Float64Array(6),
    inc: new Float64Array(6),
    prevA: 0,
    prevB: 0,
    fresh: true,
    rngA: seedA | 0,
    rngB: seedB | 0,
    ic1: new Float64Array(6),
    ic2: new Float64Array(6),
    a1: new Float64Array(3),
    a2: new Float64Array(3),
    a3: new Float64Array(3),
    gain: new Float64Array(3),
    lvl: new Float64Array(3),
    dec: new Float64Array(3),
    rise: new Float64Array(3),
    rising: new Uint8Array(3),
    tgt: 1,
    click: 0,
    clickDec: 0,
    clickGain: 0,
    metalGain: 1,
    noiseGain: 0,
    ringAmt: 0,
    voice: CYMBAL_CLOSED,
    accent: 0,
    chokeMul: 1,
    active: false,
    outA: 0,
    outB: 0,
  };
}

export function makeCymbalState(sr: number): CymbalState {
  const hat = makeBody(0x1f3d5b79, 0x6c8e9a2b);
  const crash = makeBody(0x2b992ddf, 0x7f4a7c15);
  // Start the six oscillators of each body at different phases so the first
  // strike is not six edges landing on one sample.
  for (let i = 0; i < 6; i++) {
    hat.phase[i] = (i * 0.173) % 1;
    crash.phase[i] = (i * 0.291 + 0.11) % 1;
  }
  return {
    hat,
    crash,
    hA1: 1,
    hA2: 0,
    hA3: 0,
    hK: 1.4142135623730951,
    hIc1A: 0,
    hIc2A: 0,
    hIc1B: 0,
    hIc2B: 0,
    wa: 0.7071067811865476,
    wb: 0.7071067811865476,
    driveOn: false,
    drivePre: 1,
    drivePost: 1,
    outGain: 1,
    chokeCoef: cymbalDecayCoeff(CYMBAL_CHOKE_MS, sr),
  };
}

// ── Control-rate updates ────────────────────────────────────────────────────

/** Recompute one body's coefficients from the current params. Called at
 *  control rate while the body rings, and once at each strike. */
export function cymbalBodyControl(
  b: CymbalBody,
  p: CymbalParams,
  sr: number,
  isCrash: boolean,
): void {
  const wash = isCrash ? clamp(p.wash, 0, 1) : 0;
  const oct = clamp(p.pitchCv, -5, 5) + (isCrash ? clamp(p.crashTune, -24, 12) / 12 : 0);
  const mult = Math.pow(2, oct);
  const nyq = 0.45 * sr;

  // Oscillators.
  const f0 = clamp(p.tune, 100, 1000) * mult;
  for (let i = 0; i < 6; i++) {
    b.inc[i] = clamp(f0 * cymbalRatio(i, p.spread), 20, nyq) / sr;
  }

  // Source mix: equal-power metal ↔ noise, plus the crash's WASH.
  const baseNoise = clamp(p.noise, 0, 1);
  const noise = baseNoise + wash * WASH_NOISE * (1 - baseNoise);
  const theta = noise * (Math.PI / 2);
  // White noise spreads its power over the whole band up to sr/2, so the part
  // that lands inside the filters shrinks as the rate goes up. Scale it back.
  const noiseNorm = Math.sqrt(sr / NOISE_REF_SR);
  // /3 normalises the three-oscillator sums; sr / (2π·ref) turns the first
  // difference in the step into a differentiator with unity gain at the ref.
  b.metalGain =
    (Math.cos(theta) / 3) * cymbalMetalComp(p.tune) * (sr / (2 * Math.PI * DIFF_REF_HZ));
  b.noiseGain = Math.sin(theta) * NOISE_TRIM * noiseNorm;
  const baseRing = clamp(p.ring, 0, 1);
  b.ringAmt = baseRing + wash * WASH_RING * (1 - baseRing);

  // Filter bank.
  const q = cymbalQ(p.reso, wash);
  const k = 1 / q;
  const qComp = Math.pow(q / Q_REF, Q_COMP_EXP);
  const bright = 1 + ACCENT_BRIGHT * b.accent;
  const trim = BODY_TRIM * (isCrash ? CRASH_TRIM : 1);
  for (let j = 0; j < 3; j++) {
    const fc = clamp(cymbalBandHz(p.color, j) * mult, 150, nyq);
    const g = Math.tan((Math.PI * fc) / sr);
    const a1 = 1 / (1 + g * (g + k));
    b.a1[j] = a1;
    b.a2[j] = g * a1;
    b.a3[j] = g * g * a1;
    // k normalises the band-pass to unity peak gain.
    const accentTilt = j === 2 ? bright : j === 1 ? 1 + 0.4 * (bright - 1) : 1;
    b.gain[j] = trim * cymbalBandWeight(j, p, wash) * (BAND_EQUAL[j] ?? 1) * k * qComp * accentTilt;
    b.dec[j] = cymbalDecayCoeff(cymbalBandDecayMs(b.voice, j, p, b.accent), sr);
    const bloomMs = cymbalBloomMs(b.voice, j, p);
    // One-pole swell: RISE_TAUS time constants in bloomMs (see cymbalBandLevelAt).
    b.rise[j] = bloomMs < 0.25 ? 1 : 1 - Math.exp((-RISE_TAUS * 1000) / (bloomMs * sr));
  }

  b.clickDec = cymbalDecayCoeff(SNAP_MS, sr);
  b.clickGain = SNAP_GAIN * clamp(p.snap, 0, 1) * noiseNorm;
}

/** Recompute the shared output stage (drive, high-pass, width, level). */
export function cymbalOutputControl(s: CymbalState, p: CymbalParams, sr: number): void {
  const fc = clamp(p.hpf, 20, 0.45 * sr);
  const g = Math.tan((Math.PI * fc) / sr);
  const k = 1.4142135623730951; // Butterworth
  const a1 = 1 / (1 + g * (g + k));
  s.hK = k;
  s.hA1 = a1;
  s.hA2 = g * a1;
  s.hA3 = g * g * a1;

  // Equal-power width: every setting keeps the same level per channel.
  const w = clamp(p.width, 0, 1);
  const norm = 1 / Math.sqrt(2 * (1 + w * w));
  s.wa = norm * (1 + w);
  s.wb = norm * (1 - w);

  const d = clamp(p.drive, 0, 1);
  s.driveOn = d > 0.001;
  s.drivePre = 1 + DRIVE_GAIN * d;
  // Make-up: a peak at DRIVE_REF comes out where it would with DRIVE at 0, so
  // the loud part keeps its level while the quiet tail comes up.
  s.drivePost = Math.tanh(DRIVE_REF) / Math.tanh(s.drivePre * DRIVE_REF);

  s.outGain = Math.pow(10, clamp(p.level, -24, 12) / 20);
}

// ── Strike and choke ────────────────────────────────────────────────────────

/** Strike a body with an articulation. A new strike takes the body over:
 *  that is the closed hat choking the open one. */
export function cymbalStrike(
  b: CymbalBody,
  voice: number,
  accent: number,
  p: CymbalParams,
  sr: number,
): void {
  const isCrash = voice === CYMBAL_CRASH;
  b.voice = voice;
  b.accent = clamp(accent, 0, 1);
  b.tgt = cymbalAccentGain(b.accent);
  cymbalBodyControl(b, p, sr, isCrash);
  for (let j = 0; j < 3; j++) {
    if ((b.rise[j] as number) >= 1) {
      // No swell: the hit lands at full level, unless the body is already
      // ringing louder than this strike would set it.
      if ((b.lvl[j] as number) < b.tgt) b.lvl[j] = b.tgt;
      b.rising[j] = 0;
    } else {
      // Swell up from wherever the band is now, so a re-strike never dips.
      b.rising[j] = (b.lvl[j] as number) < b.tgt ? 1 : 0;
    }
  }
  b.click = b.tgt;
  if (!b.active) b.fresh = true;
  b.active = true;
}

/** Hold or release the choke on both bodies (level-sensitive). */
export function cymbalSetChoke(s: CymbalState, held: boolean): void {
  const m = held ? s.chokeCoef : 1;
  s.hat.chokeMul = m;
  s.crash.chokeMul = m;
}

/** Switch a body off once every band has faded below −100 dB, and clear its
 *  filters so they cannot ring on into denormals. Returns whether it is off. */
export function cymbalBodyRetire(b: CymbalBody): boolean {
  if (!b.active) return true;
  if (
    (b.lvl[0] as number) > IDLE_LEVEL ||
    (b.lvl[1] as number) > IDLE_LEVEL ||
    (b.lvl[2] as number) > IDLE_LEVEL ||
    b.click > IDLE_LEVEL ||
    (b.chokeMul === 1 && (b.rising[0] | b.rising[1] | b.rising[2]) !== 0)
  ) {
    return false;
  }
  b.active = false;
  b.lvl.fill(0);
  b.rising.fill(0);
  b.ic1.fill(0);
  b.ic2.fill(0);
  b.click = 0;
  b.outA = 0;
  b.outB = 0;
  return true;
}

/** Clear the output stage's filter memory (called when both bodies are off). */
export function cymbalOutputReset(s: CymbalState): void {
  s.hIc1A = 0;
  s.hIc2A = 0;
  s.hIc1B = 0;
  s.hIc2B = 0;
}

// ── Per-sample ──────────────────────────────────────────────────────────────

/** A ±1 square with polyBLEP-rounded edges at phase `t`, increment `dt`. */
function blepSquare(t: number, dt: number): number {
  let v = t < 0.5 ? 1 : -1;
  if (t < dt) {
    const x = t / dt;
    v += x + x - x * x - 1;
  } else if (t > 1 - dt) {
    const x = (t - 1) / dt;
    v += x * x + x + x + 1;
  }
  let u = t + 0.5;
  if (u >= 1) u -= 1;
  if (u < dt) {
    const x = u / dt;
    v -= x + x - x * x - 1;
  } else if (u > 1 - dt) {
    const x = (u - 1) / dt;
    v -= x * x + x + x + 1;
  }
  return v;
}

/** One sample of one body. Writes `b.outA` / `b.outB`. */
export function cymbalBodyStep(b: CymbalBody): void {
  const ph = b.phase;
  const inc = b.inc;

  // Six oscillators. 0/2/5 are the A half and 1/3/4 the B half: that split
  // gives both halves the same total frequency, so they come out equally loud.
  let t = (ph[0] as number) + (inc[0] as number);
  if (t >= 1) t -= 1;
  ph[0] = t;
  const o0 = blepSquare(t, inc[0] as number);
  t = (ph[1] as number) + (inc[1] as number);
  if (t >= 1) t -= 1;
  ph[1] = t;
  const o1 = blepSquare(t, inc[1] as number);
  t = (ph[2] as number) + (inc[2] as number);
  if (t >= 1) t -= 1;
  ph[2] = t;
  const o2 = blepSquare(t, inc[2] as number);
  t = (ph[3] as number) + (inc[3] as number);
  if (t >= 1) t -= 1;
  ph[3] = t;
  const o3 = blepSquare(t, inc[3] as number);
  t = (ph[4] as number) + (inc[4] as number);
  if (t >= 1) t -= 1;
  ph[4] = t;
  const o4 = blepSquare(t, inc[4] as number);
  t = (ph[5] as number) + (inc[5] as number);
  if (t >= 1) t -= 1;
  ph[5] = t;
  const o5 = blepSquare(t, inc[5] as number);

  // Plain sum ↔ ring-modulated pairs.
  const sumA = o0 + o2 + o5;
  const sumB = o1 + o3 + o4;
  const ringA = o0 * o2 + o2 * o5 + o5 * o0;
  const ringB = o1 * o3 + o3 * o4 + o4 * o1;
  const ring = b.ringAmt;
  const mixA = sumA + ring * (ringA - sumA);
  const mixB = sumB + ring * (ringB - sumB);
  // Differentiate (see DIFF_REF_HZ). A body starting from rest primes the
  // memory first so the strike does not begin with a stray impulse.
  if (b.fresh) {
    b.prevA = mixA;
    b.prevB = mixB;
    b.fresh = false;
  }
  const metalA = mixA - b.prevA;
  const metalB = mixB - b.prevB;
  b.prevA = mixA;
  b.prevB = mixB;

  // Two white-noise sources (xorshift32).
  let r = b.rngA;
  r ^= r << 13;
  r ^= r >>> 17;
  r ^= r << 5;
  b.rngA = r;
  const nA = r * INT32_TO_UNIT;
  r = b.rngB;
  r ^= r << 13;
  r ^= r >>> 17;
  r ^= r << 5;
  b.rngB = r;
  const nB = r * INT32_TO_UNIT;

  const xA = metalA * b.metalGain + nA * b.noiseGain;
  const xB = metalB * b.metalGain + nB * b.noiseGain;

  // Three band-passes per half, each band under its own envelope.
  const ic1 = b.ic1;
  const ic2 = b.ic2;
  const choke = b.chokeMul;
  const tgt = b.tgt;
  let yA = 0;
  let yB = 0;
  for (let j = 0; j < 3; j++) {
    const a1 = b.a1[j] as number;
    const a2 = b.a2[j] as number;
    const a3 = b.a3[j] as number;
    const ia = j + j;
    const ib = ia + 1;

    let s1 = ic1[ia] as number;
    let s2 = ic2[ia] as number;
    let v3 = xA - s2;
    let v1 = a1 * s1 + a2 * v3;
    let v2 = s2 + a2 * s1 + a3 * v3;
    ic1[ia] = v1 + v1 - s1;
    ic2[ia] = v2 + v2 - s2;
    const bandA = v1;

    s1 = ic1[ib] as number;
    s2 = ic2[ib] as number;
    v3 = xB - s2;
    v1 = a1 * s1 + a2 * v3;
    v2 = s2 + a2 * s1 + a3 * v3;
    ic1[ib] = v1 + v1 - s1;
    ic2[ib] = v2 + v2 - s2;
    const bandB = v1;

    let l = b.lvl[j] as number;
    if (b.rising[j] !== 0 && choke === 1) {
      // Aim a little past the target so the swell arrives in finite time.
      l += (tgt * RISE_OVERSHOOT - l) * (b.rise[j] as number);
      if (l >= tgt) {
        l = tgt;
        b.rising[j] = 0;
      }
    } else {
      b.rising[j] = 0;
      l *= (b.dec[j] as number) * choke;
    }
    b.lvl[j] = l;
    const g = l * (b.gain[j] as number);
    yA += bandA * g;
    yB += bandB * g;
  }

  // The stick click: raw noise, around the filters.
  const c = b.click;
  if (c > IDLE_LEVEL) {
    const cg = c * b.clickGain;
    yA += nA * cg;
    yB += nB * cg;
    b.click = c * b.clickDec * choke;
  }

  b.outA = yA;
  b.outB = yB;
}

/**
 * One stereo sample of the whole voice: both bodies summed, then drive,
 * high-pass, width, level and the final soft bound (|out| < 1 always). The
 * high-pass sits AFTER the drive so it also removes the low rumble a clipper
 * makes out of high partials. Writes
 * out[0] = L, out[1] = R. The caller skips this entirely when both bodies are
 * off, so an unstruck voice is exact digital silence.
 */
export function cymbalStep(s: CymbalState, out: Float32Array): void {
  let a = 0;
  let b = 0;
  if (s.hat.active) {
    cymbalBodyStep(s.hat);
    a += s.hat.outA;
    b += s.hat.outB;
  }
  if (s.crash.active) {
    cymbalBodyStep(s.crash);
    a += s.crash.outA;
    b += s.crash.outB;
  }

  // Drive: a soft clip on each half (so WIDTH 0 stays exactly mono).
  if (s.driveOn) {
    a = Math.tanh(s.drivePre * a) * s.drivePost;
    b = Math.tanh(s.drivePre * b) * s.drivePost;
  }

  // High-pass, one per half.
  const a1 = s.hA1;
  const a2 = s.hA2;
  const a3 = s.hA3;
  const k = s.hK;
  let v3 = a - s.hIc2A;
  let v1 = a1 * s.hIc1A + a2 * v3;
  let v2 = s.hIc2A + a2 * s.hIc1A + a3 * v3;
  s.hIc1A = v1 + v1 - s.hIc1A;
  s.hIc2A = v2 + v2 - s.hIc2A;
  const hpA = a - k * v1 - v2;
  v3 = b - s.hIc2B;
  v1 = a1 * s.hIc1B + a2 * v3;
  v2 = s.hIc2B + a2 * s.hIc1B + a3 * v3;
  s.hIc1B = v1 + v1 - s.hIc1B;
  s.hIc2B = v2 + v2 - s.hIc2B;
  const hpB = b - k * v1 - v2;

  const l = s.wa * hpA + s.wb * hpB;
  const r = s.wb * hpA + s.wa * hpB;

  out[0] = Math.tanh(s.outGain * l);
  out[1] = Math.tanh(s.outGain * r);
}
