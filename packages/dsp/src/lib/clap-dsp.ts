// CLAP (id `clap`) — hand-clap voice, pure DSP core.
//
// Three decoupled LAYERS feed one BUS, the kick drum's shape applied to a
// clap:
//
//   1 BURST — the hands. PULSES onsets SPREAD ms apart. Each one is a fast
//             envelope on the noise; the last one rings twice as long. LOOSE
//             moves each hand off the grid and changes its level, tone and
//             position, BURST DECAY sets how long each hand rings against the
//             gap to the next, BUILD shapes the levels from first to last.
//   2 NOISE — the material. Seeded white noise through the COLOR pole and a
//             band-pass at TONE whose Q is WIDTH. BODY adds a second, lower
//             resonance; AIR adds high sizzle from above the band.
//   3 ROOM  — the tail. A second envelope on the same material, one pole
//             darker (ROOM TONE moves that pole), decaying over TAIL. GATE
//             morphs its shape from a natural fade to a held-then-shut gated
//             reverb. EARLY moves where it starts, from the last hand back to
//             the first. SNAP is the equal-power balance of burst against room.
//
//   BUS: DRIVE (2× oversampled tanh) → CRUSH (sample-rate reduction) → 20 Hz DC
//        block → LOW CUT → TILT → ATTACK / SUSTAIN transient shaper → GLUE
//        compressor → LEVEL → CEILING (the final per-channel tanh).
//
// STEREO. The voice has a MID and a SIDE. The mid is the whole clap and is the
// mono output. The side is (a) each hand pushed left or right by its own pan
// position and (b) a second, independent noise chain for the room, so the room
// differs between the speakers. left = mid + side, right = mid − side, so
// before the final clip (left + right) / 2 is the mid again: folding the pair
// to mono gives back the mono output and never thins it. The side passes the
// bus beside the mid: linear stages (DC block, low cut, tilt, the dynamics
// gain) are applied to it directly, and the drive gives it half the
// difference between driving (mid + side) and (mid − side), which is what
// driving left and right separately would do to the side. None of this
// changes the mid, so the mono output does not depend on STEREO at all.
//
// ⚠ THE SAVED-RACK PROMISE. Before the rework this voice had ten params and one
// mono output. A saved rack stores only those, with no migration step, so every
// param added here DEFAULTS TO A VALUE THAT LEAVES THE MONO PATH UNTOUCHED, and
// each new stage is skipped outright at that value rather than run at unity.
// With the new params at their defaults `out[0]` is the old output SAMPLE FOR
// SAMPLE: the arithmetic on that path keeps the old order of operations, and
// the values that used to be recomputed every sample are cached, not derived
// another way. `clap-dsp.v1-parity.test.ts` runs the frozen old core
// (clap-v1-oracle.fixture.ts) beside this one and asserts a max difference of
// exactly 0. Read that test before changing anything on the mono path.
//
// State-object discipline as before: sr-calibrated decays, seeded xorshift
// reseeded per strike, FLUSH = 1e-20, no Math.random / Date.now. Nothing here
// allocates per sample: scratch lives in the state object.

import { clamp, makeDcBlockState, type DcBlockState } from './dsp-utils';
import { createOversampler, type Oversampler } from './oversample';
import {
  biquadStep,
  makeBiquad,
  updateHighpass,
  updateHighShelf,
  updateLowShelf,
  type Biquad,
} from './rbj-biquad';

const FLUSH = 1e-20;

// ── Voicing constants carried over unchanged from the first clap ────────────

/** COLOR one-pole low-pass sweep (Hz, log): 0 = ~white (pole at 9 kHz), 1 =
 *  dark (700 Hz). */
const COLOR_FC_MAX = 9000;
const COLOR_FC_MIN = 700;
/** COLOR gain compensation: the dark pole eats broadband energy. */
const COLOR_COMP = 2.0;
/** WIDTH → Chamberlin q coefficient (q = 1/Q): 0 = 0.18 (Q≈5.5), 1 = 1.60. */
const WIDTH_Q_MIN = 0.18;
const WIDTH_Q_MAX = 1.6;
/** Band-pass output trim. A band-pass's peak gain is already 1/q, so white
 *  noise comes out with RMS ∝ 1/√q; the trim MULTIPLIES by √q to cancel it,
 *  normalised at the default WIDTH so the default hit keeps its level. */
const BP_GAIN = 3.0;
const WIDTH_Q_REF = (WIDTH_Q_MIN + WIDTH_Q_MAX) / 2;
const SQRT_WIDTH_Q_REF = Math.sqrt(WIDTH_Q_REF);
/** The last burst pulse rings this × the pulse time (the 808's final
 *  comparator discharge). */
export const FINAL_PULSE_RATIO = 2;
/** Room make-up gain: the room feed sits one pole under the band. */
const TAIL_GAIN = 1.15;
/** Accent: up to +80 % velocity and up to +60 % room excitation. */
const ACCENT_VEL = 0.8;
const ACCENT_TAIL = 0.6;
/** tone_cv: ±1.5 octaves per volt. tail_cv: 2 octaves of time per volt.
 *  spread_cv: ±1.3 octaves per volt, latched per strike. */
const TONE_CV_OCT = 1.5;
const TAIL_CV_OCT = 2;
const TAIL_CV_CLAMP = 2;
const SPREAD_CV_OCT = 1.3;
/** Whole-voice trim so a default hit peaks ~0.6 before the output bound. */
const VOICE_NORM = 1.35;
/** Per-strike noise seed for the mid chain. */
const NOISE_SEED_BASE = 0x2b992ddf;
/** Chamberlin SVF centre clamp (fraction of sr), a stability guard. */
const SVF_FC_FRAC = 0.153;

// ── Voicing constants for the rework ────────────────────────────────────────

/** The most hands a burst can have (the PULSES range tops out here). */
export const CLAP_MAX_PULSES = 5;

/** Per-strike noise seed for the SIDE chain (the stereo room). A different
 *  constant from the mid's, so the two noises are independent. */
const SIDE_SEED_BASE = 0x7f4a7c15;
/** Start value of the humanise generator LOOSE draws from. */
const HUMAN_SEED_BASE = 0x1b873593;

/** LOOSE at 1: each hand after the first moves by up to this fraction of the
 *  spacing. Under 0.5, so two hands can never swap places. */
export const CLAP_LOOSE_TIME = 0.45;
/** LOOSE at 1: a hand can land up to this much quieter (0.5 = −6 dB). */
const LOOSE_LEVEL = 0.5;
/** LOOSE at 1: each hand's band centre moves by up to ± this many octaves. */
const LOOSE_TONE_OCT = 0.25;
/** LOOSE at 1: each hand's pan position moves by up to ± this much. */
const LOOSE_PAN = 0.5;

/** BUILD at ±1: the quietest hand sits at 1 − this of full level. */
const BUILD_DEPTH = 0.85;

/** Where each hand sits across the speakers, by how far it is from the LAST
 *  hand: the last one is centred (it rings longest and starts the room), the
 *  ones before it alternate right and left. −1 = hard left, +1 = hard right. */
const PAN_BY_DISTANCE: readonly number[] = [0, 0.8, -0.8, 0.45, -0.45];

/** BODY: a second band-pass this far under TONE (0.42 ≈ 1¼ octaves down), with
 *  a fixed moderate resonance. */
const BODY_RATIO = 0.42;
const BODY_Q = 0.9;
const BODY_GAIN = 4.2;
/** AIR: white noise above this corner (one-pole high-pass), taken before the
 *  COLOR pole so a dark clap can still have sizzle. */
const AIR_FC_HZ = 6000;
const AIR_GAIN = 1.8;

/** ROOM TONE at ±1 moves the room's darkening pole by this many octaves. */
const ROOM_TONE_OCT = 2.5;
/** GATE: the room holds until its natural decay has fallen to this fraction
 *  (0.01 = −40 dB, reached two thirds of the way through TAIL), then shuts. */
const GATE_FLOOR = 0.01;

/** CRUSH maps 0..1 onto this playback rate (Hz, log). At or above the context
 *  rate the hold is one sample long, which is no hold at all. */
const CRUSH_RATE_MAX = 48000;
const CRUSH_RATE_MIN = 2500;

/** LOW CUT at or under this is off: the fixed 20 Hz DC block is the only
 *  high-pass in the path, exactly as before. */
const LOW_CUT_OFF_HZ = 20.5;
/** TILT: opposing shelves, ± this many dB at full tilt. */
const TILT_LO_HZ = 400;
const TILT_HI_HZ = 3000;
const TILT_DB = 6;

/** Transient shaper depths (gain change at ATTACK / SUSTAIN = ±1). */
const ATTACK_UP = 1.5;
const ATTACK_DOWN = 0.85;
const SUSTAIN_UP = 2.5;
const SUSTAIN_DOWN = 0.9;
/** Transient shaper followers, ms. Both are symmetric one-poles, so on steady
 *  noise they settle to the same level and the shaper does nothing; only a
 *  change in level (an onset, a decay) opens a gap between them. */
const FAST_FOLLOW_MS = 2;
const SLOW_FOLLOW_MS = 40;
/** GLUE: detector attack/release (ms), compression depth and make-up. The
 *  release is short on purpose: a clap is over in a tenth of a second, and a
 *  slower release would still be holding the gain down after the sound had
 *  gone, so the room would never come up. */
const GLUE_ATTACK_MS = 0.5;
const GLUE_RELEASE_MS = 15;
const GLUE_DEPTH = 4;
const GLUE_MAKEUP = 2;

/** The 2× oversampler's group delay in input samples: (63 − 1) / 2. The side
 *  is delayed by this while the drive is on, so it stays lined up with the
 *  mid. Pinned against the oversampler's own tap count in the unit test. */
export const CLAP_OS2_LATENCY = 31;
/** After this many zero samples in a row the oversampler's whole state is
 *  zero (32 samples of input history, then 63 oversampled taps at two per
 *  sample), so a zero in is a zero out and the FIR can be skipped until the
 *  next non-zero sample. */
const OS2_FLUSH_SAMPLES = 72;
const SIDE_DELAY_LEN = 64;
const SIDE_DELAY_MASK = SIDE_DELAY_LEN - 1;

/** Under this a 0..1 amount counts as off and its stage is skipped. */
const OFF = 0.001;

export interface ClapParams {
  // ── the ten params the first clap shipped with (unchanged) ──
  pulses: number; // burst onsets (2..5), latched at the strike
  spread: number; // inter-pulse spacing (ms, 4..25), latched at the strike
  tone: number; // band-pass centre (Hz, 400..3000)
  width: number; // band-pass resonance→bandwidth morph (0..1)
  tail: number; // room −60 dB time (ms, 30..800)
  color: number; // noise colour, white → dark (0..1)
  snap: number; // burst ↔ room balance (0 = room only, 1 = dry burst)
  drive: number; // oversampled tanh soft-clip amount (0..1)
  level: number; // output level (dB, −24..+12)
  // CV inputs fed per sample by the worklet.
  toneCv: number; // ±1.5 oct/V on the band centre
  tailCv: number; // 2 oct of room time per volt
  spreadCv: number; // ±1.3 oct/V on the spacing, latched per strike

  // ── added by the rework; each default leaves the mono path untouched ──
  loose: number; // humanise (0..1), latched at the strike. Default 0.
  burstDecay: number; // each hand's ring ÷ the spacing (0.25..4). Default 1.
  build: number; // level shape across the hands (−1..1). Default 0.
  body: number; // low resonance layer (0..1). Default 0.
  air: number; // high sizzle layer (0..1). Default 0.
  roomTone: number; // room darker ↔ brighter (−1..1). Default 0.
  gate: number; // room shape, natural → gated (0..1). Default 0.
  roomEarly: number; // room start, last hand → first hand (0..1). Default 0.
  crush: number; // sample-rate reduction (0..1). Default 0.
  lowCut: number; // high-pass corner (Hz, 20..1000). Default 20 = off.
  tilt: number; // spectral tilt (−1..1). Default 0.
  attack: number; // transient shaper, onsets (−1..1). Default 0.
  sustain: number; // transient shaper, tails (−1..1). Default 0.
  glue: number; // compressor amount (0..1). Default 0.
  ceiling: number; // gain into the final soft-clip (0..1). Default 0.
  stereo: number; // width of the left/right pair (0..1). Never reaches mono.
}

export const CLAP_DEFAULTS: ClapParams = {
  pulses: 3,
  spread: 10,
  tone: 1000,
  width: 0.5,
  tail: 150,
  color: 0.15,
  snap: 0.5,
  drive: 0.2,
  level: 0,
  toneCv: 0,
  tailCv: 0,
  spreadCv: 0,
  loose: 0,
  burstDecay: 1,
  build: 0,
  body: 0,
  air: 0,
  roomTone: 0,
  gate: 0,
  roomEarly: 0,
  crush: 0,
  lowCut: 20,
  tilt: 0,
  attack: 0,
  sustain: 0,
  glue: 0,
  ceiling: 0,
  stereo: 0.5,
};

// Shared primitives (defined locally — no cross-module coupling)

/** −60 dB decay-time (ms) → per-sample envelope multiplier (sr-calibrated).
 *  ln(1000) ≈ 6.9078: env·a^(ms·sr/1000) = 10^(−60/20). */
export function decayCoeff(ms: number, sr: number): number {
  const samples = Math.max(1, (clamp(ms, 1, 10000) / 1000) * sr);
  return Math.exp(-6.907755278982137 / samples);
}

/** Deterministic 32-bit xorshift PRNG step. */
export function xorshift32(x: number): number {
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return x >>> 0;
}

// Control laws (pure — unit-tested directly, and read by the faceplate model)

/** Effective band-pass centre (Hz): TONE knob × 2^(1.5·tone_cv), clamped
 *  200–4200 Hz. ±1 V covers the whole 400–3000 knob range from 1 kHz. */
export function clapToneHz(tone: number, toneCv: number): number {
  return clamp(
    clamp(tone, 400, 3000) * Math.pow(2, TONE_CV_OCT * clamp(toneCv, -2, 2)),
    200,
    4200,
  );
}

/** Effective room time (ms): TAIL knob × 2^(2·tail_cv), clamped 15–1600. */
export function clapTailMs(tail: number, tailCv: number): number {
  return clamp(
    clamp(tail, 30, 800) *
      Math.pow(2, TAIL_CV_OCT * clamp(tailCv, -TAIL_CV_CLAMP, TAIL_CV_CLAMP)),
    15,
    1600,
  );
}

/** Effective inter-pulse spacing (ms): SPREAD knob × 2^(1.3·spread_cv),
 *  clamped 2–50. Latched at the strike edge. */
export function clapSpreadMs(spread: number, spreadCv: number): number {
  return clamp(
    clamp(spread, 4, 25) * Math.pow(2, SPREAD_CV_OCT * clamp(spreadCv, -2, 2)),
    2,
    50,
  );
}

/** Latched burst pulse count (integer 2..5). */
export function clapPulseCount(pulses: number): number {
  return Math.round(clamp(pulses, 2, CLAP_MAX_PULSES));
}

/** WIDTH (0..1) → Chamberlin q coefficient (1/Q): ringy 0.18 → broad 1.6. */
export function clapWidthQ(width: number): number {
  return WIDTH_Q_MIN + (WIDTH_Q_MAX - WIDTH_Q_MIN) * clamp(width, 0, 1);
}

/** COLOR (0..1) → noise low-pass pole (Hz), log-swept 9 kHz → 700 Hz. */
export function clapColorFc(color: number): number {
  return COLOR_FC_MAX * Math.pow(COLOR_FC_MIN / COLOR_FC_MAX, clamp(color, 0, 1));
}

/** BURST DECAY as the knob gives it, clamped to its range (0.25..4). */
export function clapBurstDecayRatio(burstDecay: number): number {
  return clamp(burstDecay, 0.25, 4);
}

/** How long one hand rings to −60 dB (ms): the spacing × BURST DECAY, and
 *  twice that for the last hand. At BURST DECAY 1 a hand dies exactly as the
 *  next one lands. */
export function clapPulseMs(spreadMs: number, burstDecay: number, isLast: boolean): number {
  return spreadMs * (isLast ? FINAL_PULSE_RATIO : 1) * clapBurstDecayRatio(burstDecay);
}

/** BUILD: the level of hand `k` of `n` (0-based). 0 = every hand at full
 *  level. Above 0 the early hands are quieter and the burst swells into the
 *  last one; below 0 the first hand is loudest and the rest fall away. */
export function clapOnsetLevel(k: number, n: number, build: number): number {
  if (n <= 1) return 1;
  const b = clamp(build, -1, 1);
  const x = clamp(k / (n - 1), 0, 1);
  return b >= 0 ? 1 - b * BUILD_DEPTH * (1 - x) : 1 + b * BUILD_DEPTH * x;
}

/** The pan position (−1 left .. +1 right) of hand `k` of `n` before STEREO
 *  scales it: the last hand is centred, the earlier ones alternate sides. */
export function clapOnsetPan(k: number, n: number): number {
  const d = n - 1 - k;
  if (d < 0 || d >= PAN_BY_DISTANCE.length) return 0;
  return PAN_BY_DISTANCE[d] as number;
}

/** Where the room starts (ms after the strike), given when the last hand
 *  lands. EARLY 0 = with the last hand, 1 = with the first. */
export function clapRoomStartMs(lastOnsetMs: number, roomEarly: number): number {
  return lastOnsetMs * (1 - clamp(roomEarly, 0, 1));
}

/** ROOM TONE (−1..1) → a multiplier on the room's darkening pole. */
export function clapRoomToneMul(roomTone: number): number {
  return Math.pow(2, ROOM_TONE_OCT * clamp(roomTone, -1, 1));
}

/**
 * ROOM TONE loudness trim. A one-pole low-pass at `mul` × the band centre
 * passes the band at 1/√(1 + mul⁻²), so moving the pole down would mostly
 * just turn the room down. This divides that out, relative to the rest
 * position, so the knob changes the room's colour and leaves its level about
 * where it was. Exactly 1 at ROOM TONE 0.
 */
export function clapRoomToneTrim(roomTone: number): number {
  if (roomTone === 0) return 1;
  const mul = clapRoomToneMul(roomTone);
  return Math.sqrt(1 + 1 / (mul * mul)) / Math.SQRT2;
}

/**
 * GATE: the room's level for a natural envelope value `en` (1 at the start of
 * the room, falling to 0.001 at TAIL).
 *
 * At gate 0 this is `en` itself. At gate 1 the room holds near full level,
 * sagging about 10 dB, until the natural envelope reaches −40 dB (two thirds
 * of TAIL), then closes eight times as fast and is 60 dB down by about three
 * quarters of TAIL. In between is a straight blend of the two shapes.
 */
export function clapRoomShape(en: number, gate: number): number {
  const g = clamp(gate, 0, 1);
  if (!(en > 0)) return 0;
  if (g <= 0) return en;
  const r = en / GATE_FLOOR;
  let hold = 1;
  if (r < 1) {
    const r2 = r * r;
    const r4 = r2 * r2;
    hold = r4 * r4;
  }
  const held = hold * Math.sqrt(Math.sqrt(en));
  return en + g * (held - en);
}

/** CRUSH (0..1) → the playback rate it holds samples at (Hz). */
export function clapCrushRateHz(crush: number): number {
  return CRUSH_RATE_MAX * Math.pow(CRUSH_RATE_MIN / CRUSH_RATE_MAX, clamp(crush, 0, 1));
}

/** LOW CUT as the knob gives it, clamped (Hz). At or under 20.5 it is off. */
export function clapLowCutHz(lowCut: number): number {
  return clamp(lowCut, 20, 1000);
}

/** True when LOW CUT is doing anything (above its 20 Hz rest position). */
export function clapLowCutOn(lowCut: number): boolean {
  return clapLowCutHz(lowCut) > LOW_CUT_OFF_HZ;
}

/** CEILING (0..1) → the gain into the final soft-clip (1..3). */
export function clapCeilingGain(ceiling: number): number {
  return 1 + 2 * clamp(ceiling, 0, 1);
}


export interface ClapState {
  // MID noise source + COLOR pole + BAND SVF + room pole.
  rng: number;
  colorLp: number;
  svfLow: number;
  svfBand: number;
  tailLp: number;
  // SIDE noise chain: the same filters on an independent noise, room only.
  rngS: number;
  colorLpS: number;
  svfLowS: number;
  svfBandS: number;
  tailLpS: number;
  // BODY band-pass + AIR high-pass state (mid only).
  bodyLow: number;
  bodyBand: number;
  airLp: number;
  // Envelopes.
  burstEnv: number; // retriggered burst envelope
  tailEnv: number; // the room envelope
  tailEnv0: number; // the room envelope's value when it fired (1 + accent)
  // Burst schedule, latched at the strike edge.
  sinceStrike: number; // samples since the strike (−1 = nothing pending)
  pulseK: number; // next pulse index to fire
  pulsesN: number; // latched pulse count
  spreadSamp: number; // latched spacing (samples)
  spreadMsLatched: number; // latched spacing (ms)
  onsetAt: Float64Array; // when each hand lands (samples after the strike)
  onsetLvl: Float64Array; // each hand's level
  onsetPan: Float64Array; // each hand's pan position (−1..1)
  onsetTone: Float64Array; // each hand's band-centre multiplier
  roomAt: number; // when the room fires (samples after the strike)
  roomFired: number; // 0/1
  panNow: number; // pan position of the hand that fired last
  toneMulNow: number; // band-centre multiplier of the hand that fired last
  // Latched at the strike edge.
  accentLatch: number;
  vel: number;
  // Trigger edge memory.
  trigPrev: number;
  // Humanise generator (advances only when LOOSE is used).
  humanRng: number;
  // Bus.
  dc: DcBlockState;
  dcS: DcBlockState;
  os2: Oversampler;
  driveAmt: number;
  softFn: (x: number) => number;
  osZeroRun: number;
  driveWasOn: number;
  sideDelay: Float64Array;
  sideDelayPos: number;
  crushPhase: number;
  crushM: number;
  crushS: number;
  lowCutM: Biquad;
  lowCutS: Biquad;
  tiltLoM: Biquad;
  tiltHiM: Biquad;
  tiltLoS: Biquad;
  tiltHiS: Biquad;
  envFast: number;
  envSlow: number;
  glueEnv: number;
  /** Scratch frame for the mono wrapper: [mono, left, right]. */
  frame: Float64Array;

  // ── cached control values. Each group below is recomputed only when one of
  // its keys changes, so a knob at rest costs a comparison per sample and
  // none of the transcendental math it used to. A key starts as NaN, which
  // equals nothing, so the first sample always computes. ──
  kSr: number;
  dcR: number;
  airG: number;
  fastK: number;
  slowK: number;
  glueUpK: number;
  glueDnK: number;
  kColor: number;
  colorG: number;
  colorGain: number;
  kTone: number;
  kToneCv: number;
  fcBase: number;
  kFc: number;
  kRoomTone: number;
  fB: number;
  gT: number;
  roomTrim: number;
  fBody: number;
  kWidth: number;
  qB: number;
  sqQ: number;
  kSnap: number;
  sqBurst: number;
  sqRoom: number;
  kBurstMs: number;
  burstCoef: number;
  kTail: number;
  kTailCv: number;
  tailCoef: number;
  kLevel: number;
  lin: number;
  kCrush: number;
  crushStep: number;
}

export function makeClapState(): ClapState {
  const s: ClapState = {
    rng: NOISE_SEED_BASE,
    colorLp: 0,
    svfLow: 0,
    svfBand: 0,
    tailLp: 0,
    rngS: SIDE_SEED_BASE,
    colorLpS: 0,
    svfLowS: 0,
    svfBandS: 0,
    tailLpS: 0,
    bodyLow: 0,
    bodyBand: 0,
    airLp: 0,
    burstEnv: 0,
    tailEnv: 0,
    tailEnv0: 1,
    sinceStrike: -1,
    pulseK: 0,
    pulsesN: 0,
    spreadSamp: 1,
    spreadMsLatched: 10,
    onsetAt: new Float64Array(CLAP_MAX_PULSES),
    onsetLvl: new Float64Array(CLAP_MAX_PULSES),
    onsetPan: new Float64Array(CLAP_MAX_PULSES),
    onsetTone: new Float64Array(CLAP_MAX_PULSES),
    roomAt: 0,
    roomFired: 1,
    panNow: 0,
    toneMulNow: 1,
    accentLatch: 0,
    vel: 0,
    trigPrev: 0,
    humanRng: HUMAN_SEED_BASE,
    dc: makeDcBlockState(),
    dcS: makeDcBlockState(),
    os2: createOversampler(2),
    driveAmt: 0,
    softFn: (x) => x,
    osZeroRun: 0,
    driveWasOn: 0,
    sideDelay: new Float64Array(SIDE_DELAY_LEN),
    sideDelayPos: 0,
    crushPhase: 1,
    crushM: 0,
    crushS: 0,
    lowCutM: makeBiquad(),
    lowCutS: makeBiquad(),
    tiltLoM: makeBiquad(),
    tiltHiM: makeBiquad(),
    tiltLoS: makeBiquad(),
    tiltHiS: makeBiquad(),
    envFast: 0,
    envSlow: 0,
    glueEnv: 0,
    frame: new Float64Array(3),
    kSr: NaN,
    dcR: 0,
    airG: 0,
    fastK: 0,
    slowK: 0,
    glueUpK: 0,
    glueDnK: 0,
    kColor: NaN,
    colorG: 0,
    colorGain: 1,
    kTone: NaN,
    kToneCv: NaN,
    fcBase: 1000,
    kFc: NaN,
    kRoomTone: NaN,
    fB: 0,
    gT: 0,
    roomTrim: 1,
    fBody: 0,
    kWidth: NaN,
    qB: 1,
    sqQ: 1,
    kSnap: NaN,
    sqBurst: 0,
    sqRoom: 0,
    kBurstMs: NaN,
    burstCoef: 0,
    kTail: NaN,
    kTailCv: NaN,
    tailCoef: 0,
    kLevel: NaN,
    lin: 1,
    kCrush: NaN,
    crushStep: 1,
  };
  // Warm tanh soft-clip @2× — pre-gain 1..4 with drive. Created once per
  // state and closing over it, so the oversampler call allocates nothing.
  s.softFn = (x) => Math.tanh((1 + 3 * s.driveAmt) * x);
  return s;
}

/** One draw from the humanise generator: the raw 32-bit state. */
function humanBits(s: ClapState): number {
  s.humanRng = xorshift32(s.humanRng);
  return s.humanRng;
}

/** One uniform draw in [0, 1] from the humanise generator. */
function humanDraw(s: ClapState): number {
  return humanBits(s) / 0xffffffff;
}

/**
 * Strike: latch the burst (count, spacing, each hand's time, level, tone and
 * pan), the accent and the room's start, then reseed and reset the noise and
 * filter state.
 *
 * With LOOSE at 0 nothing here is random, so every strike is the same hit
 * sample for sample. With LOOSE up, each strike draws fresh values and a fresh
 * noise seed, so no two hits are the same; the sequence of draws is still
 * fixed from the moment the voice is created, so a render is repeatable.
 */
export function strikeClap(s: ClapState, accent: number, p: ClapParams, sr: number): void {
  s.sinceStrike = 0;
  s.pulseK = 0;
  const n = clapPulseCount(p.pulses);
  s.pulsesN = n;
  s.spreadMsLatched = clapSpreadMs(p.spread, p.spreadCv);
  s.spreadSamp = Math.max(1, Math.round((s.spreadMsLatched / 1000) * sr));
  s.accentLatch = clamp(accent, 0, 1);
  s.vel = 1 + ACCENT_VEL * s.accentLatch;
  s.burstEnv = 0; // pulse 0 fires in the schedule this same sample
  s.tailEnv = 0; // fires when the schedule reaches roomAt
  s.roomFired = 0;
  s.panNow = 0;
  s.toneMulNow = 1;

  const loose = clamp(p.loose, 0, 1);
  const human = loose > OFF;
  let midSeed = NOISE_SEED_BASE;
  let sideSeed = SIDE_SEED_BASE;
  if (human) {
    // A fresh noise for this hit. `| 1` keeps the xorshift state non-zero.
    midSeed = ((NOISE_SEED_BASE ^ humanBits(s)) | 1) >>> 0;
    sideSeed = ((SIDE_SEED_BASE ^ humanBits(s)) | 1) >>> 0;
  }
  let prevAt = 0;
  for (let k = 0; k < n; k++) {
    let at = k * s.spreadSamp;
    let lvl = clapOnsetLevel(k, n, p.build);
    let pan = clapOnsetPan(k, n);
    let tone = 1;
    if (human) {
      // The first hand stays on the strike: a clap must not arrive late.
      if (k > 0) {
        at += Math.round(loose * CLAP_LOOSE_TIME * s.spreadSamp * (2 * humanDraw(s) - 1));
        if (at <= prevAt) at = prevAt + 1;
      }
      lvl *= 1 - loose * LOOSE_LEVEL * humanDraw(s);
      tone = Math.pow(2, loose * LOOSE_TONE_OCT * (2 * humanDraw(s) - 1));
      pan = clamp(pan + loose * LOOSE_PAN * (2 * humanDraw(s) - 1), -1, 1);
    }
    s.onsetAt[k] = at;
    s.onsetLvl[k] = lvl;
    s.onsetPan[k] = pan;
    s.onsetTone[k] = tone;
    prevAt = at;
  }
  // The room starts with the last hand (EARLY 0) or earlier, back to the
  // strike itself (EARLY 1).
  s.roomAt = Math.round(prevAt * (1 - clamp(p.roomEarly, 0, 1)));

  s.rng = midSeed;
  s.colorLp = 0;
  s.svfLow = 0;
  s.svfBand = 0;
  s.tailLp = 0;
  s.rngS = sideSeed;
  s.colorLpS = 0;
  s.svfLowS = 0;
  s.svfBandS = 0;
  s.tailLpS = 0;
  s.bodyLow = 0;
  s.bodyBand = 0;
  s.airLp = 0;
}

// Per-sample step

/** Chamberlin SVF `f` coefficient for a centre freq, clamped for stability. */
function svfF(fc: number, sr: number): number {
  return 2 * Math.sin((Math.PI * Math.min(fc, SVF_FC_FRAC * sr)) / sr);
}

/** One-pole low-pass gain for a cutoff (Hz). */
function onePoleG(fc: number, sr: number): number {
  return 1 - Math.exp((-2 * Math.PI * Math.min(fc, 0.45 * sr)) / sr);
}

/** Per-sample one-pole coefficient for a time constant in ms. */
function followK(ms: number, sr: number): number {
  return 1 - Math.exp(-1000 / (ms * sr));
}

/**
 * One sample of the whole voice. Writes `out[0]` = MONO (the mid, the jack the
 * first clap had), `out[1]` = LEFT, `out[2]` = RIGHT. Every channel ends in
 * tanh, so each is bounded below full scale on its own.
 *
 * Detects the strike here (per-sample rising edge at the canonical 0.5
 * threshold — the worklet consumer pattern, exempt from createEdgeCounter; the
 * def declares edge:'trigger').
 */
export function clapStepStereo(
  trigger: number,
  accent: number,
  p: ClapParams,
  sr: number,
  s: ClapState,
  out: Float64Array | Float32Array,
): void {
  // ── values that depend only on the sample rate ──
  if (s.kSr !== sr) {
    s.kSr = sr;
    // The DC block's pole, by the same expression dcBlockStep uses at 20 Hz.
    s.dcR = Math.exp((-2 * Math.PI * clamp(20, 1, 0.45 * sr)) / sr);
    s.airG = onePoleG(AIR_FC_HZ, sr);
    s.fastK = followK(FAST_FOLLOW_MS, sr);
    s.slowK = followK(SLOW_FOLLOW_MS, sr);
    s.glueUpK = followK(GLUE_ATTACK_MS, sr);
    s.glueDnK = followK(GLUE_RELEASE_MS, sr);
    // Everything else below is keyed on sr through these.
    s.kColor = NaN;
    s.kTone = NaN;
    s.kFc = NaN;
    s.kBurstMs = NaN;
    s.kTail = NaN;
    s.kCrush = NaN;
  }

  // ── STRIKE: one clap per rising edge (edge:'trigger' semantics). ──
  const high = trigger >= 0.5;
  const prevHigh = s.trigPrev >= 0.5;
  s.trigPrev = trigger;
  if (high && !prevHigh) strikeClap(s, accent, p, sr);

  // ── BURST schedule: fire each hand at its time, and the room at its own. ──
  if (s.sinceStrike >= 0) {
    while (s.pulseK < s.pulsesN && s.sinceStrike >= (s.onsetAt[s.pulseK] as number)) {
      const lvl = s.onsetLvl[s.pulseK] as number;
      // A retrigger never pulls the envelope DOWN: a quiet hand landing on a
      // louder one that is still ringing must not cut it off.
      if (lvl > s.burstEnv) s.burstEnv = lvl;
      s.panNow = s.onsetPan[s.pulseK] as number;
      s.toneMulNow = s.onsetTone[s.pulseK] as number;
      s.pulseK++;
    }
    if (s.roomFired === 0 && s.sinceStrike >= s.roomAt) {
      s.tailEnv0 = 1 + ACCENT_TAIL * s.accentLatch;
      s.tailEnv = s.tailEnv0;
      s.roomFired = 1;
    }
    s.sinceStrike++;
    // Schedule complete: nothing reads the counter again until the next
    // strike, so it does not run on.
    if (s.pulseK >= s.pulsesN && s.roomFired === 1) s.sinceStrike = -1;
  }

  const stereoAmt = clamp(p.stereo, 0, 1);
  const stereoOn = stereoAmt > OFF;

  let pre = 0;
  let preS = 0;

  // ── GENERATOR. Skipped while the voice is silent: both envelopes are zero
  // and no hand is pending, so every product below would be zero, and the
  // next strike resets all of this state anyway. ──
  if (s.burstEnv > 0 || s.tailEnv > 0 || s.sinceStrike >= 0) {
    // NOISE → COLOR pole (white → dark, gain-compensated).
    s.rng = xorshift32(s.rng);
    const nz = (s.rng / 0xffffffff) * 2 - 1;
    if (s.kColor !== p.color) {
      s.kColor = p.color;
      const colorAmt = clamp(p.color, 0, 1);
      s.colorG = onePoleG(clapColorFc(colorAmt), sr);
      s.colorGain = 1 + COLOR_COMP * colorAmt;
    }
    s.colorLp += s.colorG * (nz - s.colorLp);
    if (Math.abs(s.colorLp) < FLUSH) s.colorLp = 0;
    const colored = s.colorLp * s.colorGain;

    // BAND: Chamberlin band-pass at TONE, WIDTH-mapped q, √q trim.
    if (s.kTone !== p.tone || s.kToneCv !== p.toneCv) {
      s.kTone = p.tone;
      s.kToneCv = p.toneCv;
      s.fcBase = clapToneHz(p.tone, p.toneCv);
      s.kFc = NaN;
    }
    const fcHz = s.fcBase * s.toneMulNow;
    if (s.kFc !== fcHz || s.kRoomTone !== p.roomTone) {
      s.kFc = fcHz;
      s.kRoomTone = p.roomTone;
      s.fB = svfF(fcHz, sr);
      // The room's darkening pole: at the band centre, moved by ROOM TONE.
      s.gT = onePoleG(fcHz * clapRoomToneMul(p.roomTone), sr);
      s.roomTrim = clapRoomToneTrim(p.roomTone);
      s.fBody = svfF(fcHz * BODY_RATIO, sr);
    }
    if (s.kWidth !== p.width) {
      s.kWidth = p.width;
      s.qB = clapWidthQ(p.width);
      s.sqQ = Math.sqrt(s.qB / WIDTH_Q_REF);
    }
    const hp = colored - s.svfLow - s.qB * s.svfBand;
    s.svfBand += s.fB * hp;
    s.svfLow += s.fB * s.svfBand;
    if (Math.abs(s.svfBand) < FLUSH) s.svfBand = 0;
    if (Math.abs(s.svfLow) < FLUSH) s.svfLow = 0;
    let material = (s.svfBand * BP_GAIN * s.sqQ) / SQRT_WIDTH_Q_REF;

    // BODY: a second, lower resonance on the same coloured noise.
    const bodyAmt = clamp(p.body, 0, 1);
    if (bodyAmt > OFF) {
      const hpB = colored - s.bodyLow - BODY_Q * s.bodyBand;
      s.bodyBand += s.fBody * hpB;
      s.bodyLow += s.fBody * s.bodyBand;
      if (Math.abs(s.bodyBand) < FLUSH) s.bodyBand = 0;
      if (Math.abs(s.bodyLow) < FLUSH) s.bodyLow = 0;
      material += s.bodyBand * BODY_GAIN * bodyAmt;
    }
    // AIR: the white noise above 6 kHz, taken before the COLOR pole.
    const airAmt = clamp(p.air, 0, 1);
    if (airAmt > OFF) {
      s.airLp += s.airG * (nz - s.airLp);
      if (Math.abs(s.airLp) < FLUSH) s.airLp = 0;
      material += (nz - s.airLp) * AIR_GAIN * airAmt;
    }

    // ROOM feed: one extra pole (the room loses its top end first).
    s.tailLp += s.gT * (material - s.tailLp);
    if (Math.abs(s.tailLp) < FLUSH) s.tailLp = 0;

    // The room envelope, through the GATE shape.
    const gateAmt = clamp(p.gate, 0, 1);
    let roomGain =
      gateAmt > OFF && s.tailEnv > 0
        ? s.tailEnv0 * clapRoomShape(s.tailEnv / s.tailEnv0, gateAmt)
        : s.tailEnv;
    // ROOM TONE's loudness trim. Skipped at rest so the old arithmetic is
    // untouched, not multiplied by one.
    if (s.roomTrim !== 1) roomGain *= s.roomTrim;

    // The two VCAs + SNAP equal-power balance.
    if (s.kSnap !== p.snap) {
      s.kSnap = p.snap;
      const snapEff = clamp(p.snap, 0, 1);
      s.sqBurst = Math.sqrt(snapEff);
      s.sqRoom = Math.sqrt(1 - snapEff);
    }
    const burst = material * s.burstEnv * s.sqBurst;
    const tail = s.tailLp * roomGain * TAIL_GAIN * s.sqRoom;
    pre = (burst + tail) * VOICE_NORM * s.vel;

    // SIDE: each hand at its pan position, plus an independent noise through
    // the same colour, band and room pole for a room that differs between the
    // speakers. Only the left/right pair hears it.
    if (stereoOn) {
      s.rngS = xorshift32(s.rngS);
      const nzS = (s.rngS / 0xffffffff) * 2 - 1;
      s.colorLpS += s.colorG * (nzS - s.colorLpS);
      if (Math.abs(s.colorLpS) < FLUSH) s.colorLpS = 0;
      const hpS = s.colorLpS * s.colorGain - s.svfLowS - s.qB * s.svfBandS;
      s.svfBandS += s.fB * hpS;
      s.svfLowS += s.fB * s.svfBandS;
      if (Math.abs(s.svfBandS) < FLUSH) s.svfBandS = 0;
      if (Math.abs(s.svfLowS) < FLUSH) s.svfLowS = 0;
      const bandS = (s.svfBandS * BP_GAIN * s.sqQ) / SQRT_WIDTH_Q_REF;
      s.tailLpS += s.gT * (bandS - s.tailLpS);
      if (Math.abs(s.tailLpS) < FLUSH) s.tailLpS = 0;
      const tailS = s.tailLpS * roomGain * TAIL_GAIN * s.sqRoom;
      // left = mid + side, so a hand panned right (+) is a NEGATIVE side.
      preS = (tailS - burst * s.panNow) * stereoAmt * VOICE_NORM * s.vel;
    }

    // Envelope decays (sr-calibrated). Each hand falls to −60 dB over the
    // spacing × BURST DECAY, the last over twice that; the room runs the
    // CV-modulatable TAIL time continuously.
    const burstMs =
      s.spreadMsLatched *
      (s.pulseK >= s.pulsesN ? FINAL_PULSE_RATIO : 1) *
      clapBurstDecayRatio(p.burstDecay);
    if (s.kBurstMs !== burstMs) {
      s.kBurstMs = burstMs;
      s.burstCoef = decayCoeff(burstMs, sr);
    }
    if (s.kTail !== p.tail || s.kTailCv !== p.tailCv) {
      s.kTail = p.tail;
      s.kTailCv = p.tailCv;
      s.tailCoef = decayCoeff(clapTailMs(p.tail, p.tailCv), sr);
    }
    s.burstEnv *= s.burstCoef;
    s.tailEnv *= s.tailCoef;
    if (s.burstEnv < FLUSH) s.burstEnv = 0;
    if (s.tailEnv < FLUSH) s.tailEnv = 0;
  }

  // ── DRIVE (2×-oversampled warm tanh, off entirely at drive ≈ 0). ──
  let driven = pre;
  let drivenS = preS;
  const driveAmt = clamp(p.drive, 0, 1);
  if (driveAmt > OFF) {
    s.driveAmt = driveAmt;
    if (pre === 0) {
      // Once the oversampler has taken enough zeros its state is all zero and
      // a zero in is a zero out, so the FIR is skipped until the next hit.
      if (s.osZeroRun < OS2_FLUSH_SAMPLES) {
        s.osZeroRun++;
        driven = s.os2.process(pre, s.softFn);
      } else {
        driven = 0;
      }
    } else {
      s.osZeroRun = 0;
      driven = s.os2.process(pre, s.softFn);
    }
    if (s.driveWasOn === 0) {
      // Whatever the side delay held from the last time the drive was on is
      // stale; without this it would play back as a 31-sample ghost.
      s.sideDelay.fill(0);
      s.driveWasOn = 1;
    }
    if (stereoOn) {
      // The side through the saturator: half the difference between driving
      // (mid + side) and (mid − side), which is what driving left and right
      // separately does to the side. Delayed by the oversampler's latency so
      // mid and side stay lined up.
      const k = 1 + 3 * driveAmt;
      s.sideDelay[s.sideDelayPos] =
        preS === 0 ? 0 : 0.5 * (Math.tanh(k * (pre + preS)) - Math.tanh(k * (pre - preS)));
      drivenS = s.sideDelay[(s.sideDelayPos - CLAP_OS2_LATENCY) & SIDE_DELAY_MASK] as number;
      s.sideDelayPos = (s.sideDelayPos + 1) & SIDE_DELAY_MASK;
    } else {
      drivenS = 0;
    }
  } else {
    s.driveWasOn = 0;
  }

  // ── CRUSH: hold each sample for longer than one sample period, the way an
  // early sampler plays a clap back. A hold is linear, so mid and side take
  // the same clock and the stereo sum stays exact. ──
  const crushAmt = clamp(p.crush, 0, 1);
  if (crushAmt > OFF) {
    if (s.kCrush !== crushAmt) {
      s.kCrush = crushAmt;
      s.crushStep = Math.min(1, clapCrushRateHz(crushAmt) / sr);
    }
    s.crushPhase += s.crushStep;
    if (s.crushPhase >= 1) {
      s.crushPhase -= 1;
      s.crushM = driven;
      s.crushS = drivenS;
    }
    driven = s.crushM;
    drivenS = s.crushS;
  } else {
    s.crushPhase = 1;
  }

  // ── DC block (20 Hz, as before). ──
  let m = driven - s.dc.x1 + s.dcR * s.dc.y1;
  s.dc.x1 = driven;
  s.dc.y1 = m;
  let sd = 0;
  if (stereoOn) {
    sd = drivenS - s.dcS.x1 + s.dcR * s.dcS.y1;
    if (Math.abs(sd) < FLUSH) sd = 0;
    s.dcS.x1 = drivenS;
    s.dcS.y1 = sd;
  }

  // ── LOW CUT (2-pole high-pass, off at 20 Hz). ──
  const lowCutHz = clapLowCutHz(p.lowCut);
  if (lowCutHz > LOW_CUT_OFF_HZ) {
    updateHighpass(s.lowCutM, lowCutHz, sr);
    m = biquadStep(s.lowCutM, m);
    if (stereoOn) {
      updateHighpass(s.lowCutS, lowCutHz, sr);
      sd = biquadStep(s.lowCutS, sd);
    }
  }

  // ── TILT (opposing shelves, off at 0). ──
  const tilt = clamp(p.tilt, -1, 1);
  if (tilt > OFF || tilt < -OFF) {
    updateLowShelf(s.tiltLoM, TILT_LO_HZ, -TILT_DB * tilt, sr);
    updateHighShelf(s.tiltHiM, TILT_HI_HZ, TILT_DB * tilt, sr);
    m = biquadStep(s.tiltHiM, biquadStep(s.tiltLoM, m));
    if (stereoOn) {
      updateLowShelf(s.tiltLoS, TILT_LO_HZ, -TILT_DB * tilt, sr);
      updateHighShelf(s.tiltHiS, TILT_HI_HZ, TILT_DB * tilt, sr);
      sd = biquadStep(s.tiltHiS, biquadStep(s.tiltLoS, sd));
    }
  }

  // ── DYNAMICS: a transient shaper and a compressor, both off at 0. The
  // detectors read the mid; the gain they compute is applied to mid and side
  // alike, so the image does not move when the level does. ──
  const atk = clamp(p.attack, -1, 1);
  const sus = clamp(p.sustain, -1, 1);
  const glue = clamp(p.glue, 0, 1);
  const shaperOn = atk > OFF || atk < -OFF || sus > OFF || sus < -OFF;
  const glueOn = glue > OFF;
  if (shaperOn || glueOn) {
    const mag = Math.abs(m);
    let g = 1;
    if (shaperOn) {
      s.envFast += (mag - s.envFast) * s.fastK;
      s.envSlow += (mag - s.envSlow) * s.slowK;
      if (s.envFast < FLUSH) s.envFast = 0;
      if (s.envSlow < FLUSH) s.envSlow = 0;
      const top = s.envFast > s.envSlow ? s.envFast : s.envSlow;
      if (top > 1e-9) {
        // +1 while the level is rising fast (an onset), −1 while it is
        // falling away (a tail), 0 on steady sound. Level-independent.
        const d = (s.envFast - s.envSlow) / top;
        if (d > 0) g *= 1 + atk * (atk >= 0 ? ATTACK_UP : ATTACK_DOWN) * d;
        else g *= 1 - sus * (sus >= 0 ? SUSTAIN_UP : SUSTAIN_DOWN) * d;
      }
    }
    if (glueOn) {
      s.glueEnv += (mag - s.glueEnv) * (mag > s.glueEnv ? s.glueUpK : s.glueDnK);
      if (s.glueEnv < FLUSH) s.glueEnv = 0;
      g *= (1 + GLUE_MAKEUP * glue) / (1 + GLUE_DEPTH * glue * s.glueEnv);
    }
    g = clamp(g, 0.1, 6);
    m *= g;
    sd *= g;
  }

  // ── LEVEL, then the CEILING: one tanh per channel, so each output is
  // bounded on its own. LEVEL runs INTO the clip, not past it. ──
  if (s.kLevel !== p.level) {
    s.kLevel = p.level;
    s.lin = Math.pow(10, clamp(p.level, -24, 12) / 20);
  }
  const ym = m * s.lin;
  const ceilAmt = clamp(p.ceiling, 0, 1);
  if (ceilAmt > 0) {
    const cg = clapCeilingGain(ceilAmt);
    out[0] = Math.tanh(cg * ym);
    if (stereoOn) {
      const ys = sd * s.lin;
      out[1] = Math.tanh(cg * (ym + ys));
      out[2] = Math.tanh(cg * (ym - ys));
    } else {
      out[1] = out[0] as number;
      out[2] = out[0] as number;
    }
  } else {
    out[0] = Math.tanh(ym);
    if (stereoOn) {
      const ys = sd * s.lin;
      out[1] = Math.tanh(ym + ys);
      out[2] = Math.tanh(ym - ys);
    } else {
      out[1] = out[0] as number;
      out[2] = out[0] as number;
    }
  }
}

/**
 * One MONO sample: the mid alone, which is the output the first clap had and
 * the `audio_out` jack. Same voice as `clapStepStereo`; this returns `out[0]`.
 */
export function clapStep(
  trigger: number,
  accent: number,
  p: ClapParams,
  sr: number,
  s: ClapState,
): number {
  clapStepStereo(trigger, accent, p, sr, s, s.frame);
  return s.frame[0] as number;
}
