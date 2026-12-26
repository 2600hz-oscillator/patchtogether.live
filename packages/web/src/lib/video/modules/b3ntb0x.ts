// packages/web/src/lib/video/modules/b3ntb0x.ts
//
// B3NTB0X — a circuit-level NTSC composite RE-ARCHITECTURE of BENTBOX.
//
// Where BENTBOX does a single symbolic RGB/YIQ-domain pass, B3NTB0X runs a
// REAL multi-pass composite pipeline that synthesizes an actual per-column
// composite VOLTAGE, processes that voltage through an analog bend circuit,
// then demodulates it back to RGB and renders it on a CRT. Sync crush,
// dot-crawl, and rainbow EMERGE from the signal path — they are not cosmetic.
//
// FOUR chained passes in ONE module factory (mirrors shapedramps.ts: bind
// FBO → viewport → useProgram → bind prior-pass texture(s) → set uniforms →
// drawFullscreenQuad → bindFramebuffer(null) at the end):
//
//   1. EncodeComposite → fboEncode (FLOAT RGBA16F, OVERSAMPLED width).
//      R = composite voltage (Y + I·cos φ + Q·sin φ in active region; sync /
//      blank / burst voltages elsewhere). G = clean Y (luma helper). B =
//      burst-reference phase φ (so the decoder demods by the SAME phase).
//      A = sync mask (0 sync / 0.25 blank / 0.5 burst / 1.0 active).
//      RGBA16F is MANDATORY: R swings < -0.3 (sync tip) and > 1.0 (overdrive
//      headroom) — RGBA8 can't hold it (it degrades — "reduced precision").
//
//      processed as an analog voltage (AC/DC coupling → gain/ENHANCE → bias →
//      BEND NETWORK A-D → soft-clip + diode-clamp). Carries G/B/A through
//      unchanged so the decoder can still recover phase even when sync is
//      crushed. ONE ping-pong float pair so the AC-coupling leaky baseline can
//      read last frame's baseline (channel A of the back buffer — see below).
//      Bend A-D are LIVE circuit-bend taps: A=wavefold, B=comb ripple,
//      C=crush/posterise, D=chroma→sync bleed (see BEND_FRAG / b3ntb0x-dsp.ts).
//
//   3. DecodeComposite → fboDecode (RGBA8, ENGINE RES). For each output
//      pixel: recover line-start x-offset from the (damaged) sync, then run a
//      13-tap (N=6) quadrature demod across the oversampled neighbours,
//      phase from B (recovered burst), Gaussian-weighted LP. Decoder type
//      P1 = single forgiving-CRT path; TBC/Lock blends the recovered offset
//      toward nominal.
//
//   4. CRTDisplay → fboCrtA / fboCrtB (RGBA8 ping-pong, persistence). Beam
//      blur, phosphor RGB-triad mask, scanline gap (interlace via field
//      parity derived from decoded line timing), bloom, persistence,
//      overscan + barrel + 4:3 active area INSIDE the shader (never re-impose
//      4:3 in the card blit). The CRT front buffer is surface.texture/fbo,
//      repointed at end of draw() so downstream chaining + the card blit see
//      the fresh frame.
//
// Total P1 FBOs = encode(1 float) + bend(2 float) + decode(1 rgba8) +
// crt(2 rgba8) = 6.
//
// The pure DSP math (rgbToYiq, encodeComposite, quadDemod, softClip, …) lives
// in ./b3ntb0x-dsp.ts and is unit-tested in jsdom (no GL). The GLSL below
// mirrors it. NOTHING is imported from BENTBOX / TOYBOX / QUADRALOGICAL.
//
// Attribution: YIQ matrix + 3.579545 MHz subcarrier + RS-170A line geometry
// are public-domain physics. Algorithm shape informed by LMP88959 NTSC-CRT
// (MIT) + Blargg ntsc (MIT) — no code copied.

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import { VIDEO_RES } from '$lib/video/engine';
import { detectEdge, makeEdgeState, type EdgeState } from '$lib/doom/cv-gate-edge';
// Constants the GLSL templates below INLINE (so the shaders + the CPU mirror
// in b3ntb0x-dsp.ts cannot diverge). These are a real import (used at build
// time to build the shader strings); the `export { … } from` block lower down
// is a separate RE-export for the unit test (a re-export does not bring names
// into local scope, so both are needed).
import {
  HUE_MAX_RAD,
  DRIFT_PHASE_GAIN,
  DRIFT_TIME_RATE,
  AC_LEAK_ALPHA,
} from './b3ntb0x-dsp';

/** Active-line pixel count used in the NTSC carrier + texel math below. Equals
 *  the engine FBO width (the encode/bend FBOs are allocated at this width ×
 *  OVERSAMPLE; the decode/CRT FBOs at this width), so the shader-side texel
 *  steps + subcarrier column count track the live resolution. */
const ENGINE_W = VIDEO_RES.width;

// ---------- knobs / constants ----------

/** Horizontal oversample factor for the composite carrier. The real NTSC
 *  line holds 227.5 subcarrier cycles; 8× oversample over the engine width
 *  gives tens of cycles per active line — enough for visible dot-crawl
 *  without exploding cost. This is the deliberate fidelity↔cost knob (raise
 *  in Phase 2 for higher subcarrier fidelity). */
export const OVERSAMPLE = 8;

/** Oversampled pixels per subcarrier cycle. With OVERSAMPLE=8 a 4-px period
 *  packs 2 cycles per engine pixel of active width — plenty of carrier for
 *  the demod loop to integrate over while staying cheap. */
export const SUBCARRIER_PERIOD = 4;

/**
 * The oversampled-width of the encode/bend FLOAT FBOs, given a base width and
 * the GPU's MAX_TEXTURE_SIZE. `baseWidth · OVERSAMPLE`, clamped to maxTexSize so
 * a wide base never exceeds the GPU's cap: in 16:9 the base is 1366, so
 * 1366·8 = 10928 px exceeds an 8192-cap GPU (and approaches the common 16384
 * limit) → framebuffer-incomplete / context loss. This clamp is the #1 wide-
 * aspect correctness guardrail and is ALWAYS applied. Pure + GL-free for unit
 * testing. */
export function b3ntb0xOsWidth(baseWidth: number, maxTexSize: number): number {
  const want = Math.max(1, Math.round(baseWidth)) * OVERSAMPLE;
  const cap = maxTexSize > 0 ? maxTexSize : 4096;
  return Math.min(want, cap);
}

// ---------- pure mirror re-exports (shared with the unit test) ----------

export {
  rgbToYiq,
  yiqToRgb,
  softClip,
  diodeClamp,
  asymSat,
  onePoleHP,
  acCoupleMix,
  enhancePeak,
  subcarrierPhase,
  encodeComposite,
  quadDemod,
  gaussianWeight,
  syncVoltageForColumn,
  regionTagForColumn,
  burstVoltage,
  b3ntb0xMirrorUv,
  b3ntb0xHueRotate,
  b3ntb0xDriftPhase,
  b3ntb0xBendFold,
  b3ntb0xBendComb,
  b3ntb0xBendCrush,
  b3ntb0xBendBleed,
  HUE_MAX_RAD,
  DRIFT_PHASE_GAIN,
  DRIFT_TIME_RATE,
  AC_LEAK_ALPHA,
} from './b3ntb0x-dsp';

// ---------- MIRROR gate edge tracking (clean, NOT imported from bentbox) ----------

export interface B3ntb0xMirrorGateState {
  x: EdgeState;
  y: EdgeState;
}
export function makeB3ntb0xMirrorGateState(): B3ntb0xMirrorGateState {
  return { x: makeEdgeState(), y: makeEdgeState() };
}
/** Feed one gate sample; true iff it produced a RISING edge (caller flips the
 *  matching mirror boolean). Mutates `edge` in place. */
export function b3ntb0xMirrorGateTick(edge: EdgeState, sample: number): boolean {
  return detectEdge(edge, sample)?.pressed === true;
}

// ===========================================================================
// PASS 1 — EncodeComposite. RGB input → oversampled composite-voltage FLOAT
// texture. Output column u maps to a position along the NTSC line.
// ===========================================================================

const ENCODE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uIn;       // upstream RGB (active picture)
uniform float uHasInput;
uniform float uTime;         // for subcarrier drift
uniform float uBurstStarve;  // 0..1 — starves the burst phase reference
uniform float uSubDrift;     // 0..1 — subcarrier drift rate (phase error vs burst)

const float PI = 3.14159265;
const float TWO_PI = 6.2831853;

// Region fractions of the line (must match b3ntb0x-dsp.ts).
const float SYNC_TIP_END = 0.075;
const float BLANK_END    = 0.10;
const float BURST_END    = 0.14;
const float ACTIVE_START  = 0.16;
const float SYNC_TIP_V   = -0.3;
const float BURST_AMP    = 0.15;

const float OVERSAMPLE       = ${OVERSAMPLE}.0;
const float SUBCARRIER_PERIOD = ${SUBCARRIER_PERIOD}.0;
const float DRIFT_PHASE_GAIN  = ${DRIFT_PHASE_GAIN}.0;  // mirror b3ntb0x-dsp
const float DRIFT_TIME_RATE   = ${DRIFT_TIME_RATE};     // mirror b3ntb0x-dsp

vec3 rgb2yiq(vec3 c) {
  return vec3(
    0.299 * c.r + 0.587 * c.g + 0.114 * c.b,
    0.595716 * c.r - 0.274453 * c.g - 0.321263 * c.b,
    0.211456 * c.r - 0.522591 * c.g + 0.311135 * c.b
  );
}

void main() {
  // vUv.x runs across the oversampled width; it IS the line-fraction.
  float lineFrac = vUv.x;

  // Burst REFERENCE phase: a fixed 180deg per-line reference. This is what the
  // receiver locks to (it is written verbatim to B), so HUE is NOT applied here
  // (a carrier-phase shift the decoder also tracks cancels out — hue must be a
  // DECODE-side demod-axis rotation to be visible). Drift is NOT folded in here
  // either — that is the whole point: the active carrier drifts AWAY from this
  // burst lock, and the mismatch is what the eye sees.
  float burstPhase = PI;

  // Region tag (A channel).
  float region;
  if (lineFrac < SYNC_TIP_END)      region = 0.0;   // sync tip
  else if (lineFrac < BLANK_END)    region = 0.25;  // blanking / front porch
  else if (lineFrac < BURST_END)    region = 0.5;   // colour burst
  else if (lineFrac < ACTIVE_START) region = 0.25;  // back porch
  else                              region = 1.0;    // active video

  // Oversampled column index along the ACTIVE region (for the carrier phase).
  // Map the active span [ACTIVE_START,1) to oversampled column indices.
  float activeFrac = (lineFrac - ACTIVE_START) / (1.0 - ACTIVE_START);
  float activeColIdx = activeFrac * (1.0 - ACTIVE_START) * ${ENGINE_W}.0 * OVERSAMPLE / SUBCARRIER_PERIOD;
  // The clean burst-locked carrier phase (what B records / the decoder demods by).
  float refPhase = activeColIdx * TWO_PI + burstPhase;
  // SUBCARRIER DRIFT: an uncorrected phase ERROR that GROWS across the active
  // line (activeFrac) and wanders in time — modulating the picture on a carrier
  // that has slipped away from the burst the decoder is locked to. Mirror of
  // b3ntb0xDriftPhase(). Added to the ACTUAL modulation carrier only.
  float driftErr = clamp(uSubDrift, 0.0, 1.0) * DRIFT_PHASE_GAIN
                   * (clamp(activeFrac, 0.0, 1.0) + uTime * DRIFT_TIME_RATE);
  float carrierPhase = refPhase + driftErr;

  float comp;   // R: composite voltage
  float cleanY = 0.0; // G: undistorted luma helper

  if (region < 0.1) {
    comp = SYNC_TIP_V;               // sync tip below blanking
  } else if (region > 0.4 && region < 0.6) {
    // Colour burst on the back porch: blanking + starvable carrier. Burst is on
    // the CLEAN reference phase (drift hits the picture carrier, not the burst).
    float burst = BURST_AMP * (1.0 - clamp(uBurstStarve, 0.0, 1.0)) * cos(refPhase + PI);
    comp = burst;
  } else if (region < 0.9) {
    comp = 0.0;                       // blanking / porches
  } else {
    // ACTIVE: sample the picture at the active fraction (vertical = vUv.y).
    // Modulate on the DRIFTED carrier so the decode (burst-locked) sees the slip.
    vec3 src = uHasInput > 0.5 ? texture(uIn, vec2(clamp(activeFrac, 0.0, 1.0), vUv.y)).rgb : vec3(0.0);
    vec3 yiq = rgb2yiq(src);
    cleanY = yiq.x;
    comp = yiq.x + yiq.y * cos(carrierPhase) + yiq.z * sin(carrierPhase);
  }

  // R = composite voltage, G = clean Y, B = the BURST-LOCKED reference phase
  // (NOT the drifted carrier — that is what makes drift visible), wrapped to
  // [0,1) so it survives RGBA16F. A = region tag.
  float phaseRef = fract(refPhase / TWO_PI);
  outColor = vec4(comp, cleanY, phaseRef, region);
}`;

// ===========================================================================
// PASS 2 — BendCircuit. Processes fboEncode.R as an analog composite voltage;
// G/B/A pass through. Reads last frame's baseline from the back buffer's A
// channel (we repurpose the bend buffer's .a to carry the leaky baseline so
// AC coupling is a real cross-frame one-pole integrator).
// ===========================================================================

const BEND_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uEncode;   // this frame's composite (R=v, G=Y, B=phase, A=region)
uniform sampler2D uPrevBend; // last frame's bend output (A = baseline state)
uniform float uHasPrev;

uniform float uEnhance;    // 0..1 HF peaking
uniform float uBias;       // -1..1 DC offset before clip
uniform float uAcDc;       // 0..1 coupling (0=DC passthrough, 1=AC leaky-HP)
uniform float uSyncCrush;  // 0..2 transistor/master gain into the clip
uniform float uBendA;      // -1..1 — WAVEFOLD (reflect past shrinking thresh)
uniform float uBendB;      // -1..1 — COMB RIPPLE (delayed-tap mix → ringing)
uniform float uBendC;      // -1..1 — CRUSH (quantise → posterise banding)
uniform float uBendD;      // -1..1 — CHROMA→SYNC BLEED (HF onto DC path)

const float OVERSAMPLE = ${OVERSAMPLE}.0;
const float AC_LEAK_ALPHA = ${AC_LEAK_ALPHA}; // mirror b3ntb0x-dsp

float softClip(float v) {
  float v2 = v * v;
  return v * (27.0 + v2) / (27.0 + 9.0 * v2);
}

void main() {
  vec4 enc = texture(uEncode, vUv);
  float v = enc.r;          // composite voltage
  float region = enc.a;

  float dx = 1.0 / (${ENGINE_W}.0 * OVERSAMPLE);

  // --- 1. INPUT COUPLING (AC/DC). Leaky baseline lives in prev .a. ---
  // Leak fast ENOUGH (AC_LEAK_ALPHA) that even a STILL frame loses its DC
  // pedestal: AC coupling can't hold DC, so big flat bright/dark areas droop
  // back toward mid-grey. (The old 0.02 leak left baseline≈DC on a static scene
  // → the control did nothing — owner-reported "weak".)
  float baseline = uHasPrev > 0.5 ? texture(uPrevBend, vUv).a : 0.0;
  float nb = baseline + AC_LEAK_ALPHA * (v - baseline);
  float vHp = v - nb;
  float c = clamp(uAcDc, 0.0, 1.0);
  float vc = v * (1.0 - c) + vHp * c;

  // --- 2. TRANSISTOR GAIN + ENHANCE (HF peaking). ---
  // Neighbour average for the HF high-pass (one oversampled px each side).
  float vl = texture(uEncode, vec2(vUv.x - dx, vUv.y)).r;
  float vr = texture(uEncode, vec2(vUv.x + dx, vUv.y)).r;
  float neighborAvg = (vl + vr) * 0.5;
  vc = vc + (vc - neighborAvg) * uEnhance * 2.0;
  vc = vc * uSyncCrush;

  // --- 3. BIAS (asymmetric clip). ---
  vc = vc + uBias;

  // --- 4. BEND NETWORK (Bend A–D) — the circuit-bend patch points, applied to
  //     the analog composite voltage BEFORE the diode clamp so they interact
  //     with the nonlinearity. Each is identity at 0. Mirrors b3ntb0x-dsp.ts
  //     (b3ntb0xBendFold / Comb / Crush / Bleed). ---
  // A — WAVEFOLD: reflect excursions past a shrinking threshold (solarise).
  {
    float a = clamp(uBendA, -1.0, 1.0);
    if (abs(a) > 1e-4) {
      float mag = abs(a);
      float t = max(0.1, 1.0 - 0.8 * mag);
      float folded = vc * (1.0 + 1.5 * mag);
      if (folded > t) folded = t - (folded - t);
      else if (folded < -t) folded = -t - (folded + t);
      vc = vc * (1.0 - mag) + folded * mag + a * 0.05;
    }
  }
  // B — COMB RIPPLE: mix a horizontally-delayed copy back in (ringing/ghost).
  {
    float b = clamp(uBendB, -1.0, 1.0);
    if (abs(b) > 1e-4) {
      float vDelayed = texture(uEncode, vec2(vUv.x - 6.0 * dx, vUv.y)).r * uSyncCrush + uBias;
      vc = vc + b * 0.6 * (vDelayed - vc);
    }
  }
  // C — CRUSH: quantise to a few steps (posterise / bit-crush banding).
  {
    float cc = abs(clamp(uBendC, -1.0, 1.0));
    if (cc > 1e-4) {
      float steps = max(3.0, floor(64.0 * (1.0 - cc) + 3.0 * cc + 0.5));
      vc = floor(vc * steps + 0.5) / steps;
    }
  }
  // D — CHROMA→SYNC BLEED: cross-couple the HF ripple onto the DC path so the
  //     picture modulates the baseline (luma buzz / rolling contamination).
  {
    float d = clamp(uBendD, -1.0, 1.0);
    if (abs(d) > 1e-4) {
      float ripple = vc - neighborAvg; // local HF/chroma content
      vc = vc + d * 0.8 * ripple;
    }
  }

  // --- 5. NONLINEARITY: soft-clip + one-sided diode clamp. ---
  // No clamp protecting the sync region: high gain/bias drag the sync tip
  // up THROUGH the clamp and crush it -> the decoder later fails to lock.
  vc = softClip(vc);
  vc = clamp(vc, -0.6, 1.4);   // diode clamp (asymmetric ceil/floor)

  // --- 6. OUTPUT COUPLING (DC restore) — re-center lightly before decode. ---
  vc = vc - nb * c * 0.5;

  // Write R = bent voltage; carry G (clean Y) + B (phase) + store the NEW
  // baseline in A for next frame's leaky integrator. NOTE: A no longer
  // carries the region tag for the decoder — the decoder reads the region
  // from the ENCODE texture's A (helper side-channel), not from bend.
  outColor = vec4(vc, enc.g, enc.b, nb);
}`;

// ===========================================================================
// PASS 3 — DecodeComposite. Quadrature demod + horizontal LP back to RGB at
// engine res. Reads bent voltage (R) from fboBend, region/phase helpers from
// fboEncode (the side-channel truth: region tag A + clean Y G), recovered
// phase from fboBend.B.
// ===========================================================================

const DECODE_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uBend;    // bent composite (R=v, G=Y, B=phase, A=baseline)
uniform sampler2D uEncode;  // helper truth (A=region tag, B=clean phase)
uniform float uChromaLeak;  // 0..1 — chroma the LP leaks into luma (dot crawl)
uniform float uLumaPeak;    // 0..1 — decode-side unsharp on Y
uniform float uTbc;         // 0..1 — line-relock + timebase-jitter correction
uniform float uBurstStarve; // 0..1 — colour-burst starvation (decoder loses lock)
uniform float uHue;         // -1..1 — receiver TINT (demod-axis rotation)
uniform float uBendC;       // -1..1 — CRUSH: posterise the DECODED picture (the
                            //   composite-domain crush in PASS 2 is smoothed by
                            //   this pass's horizontal LP, so the visible bit-
                            //   crush is applied here on the recovered RGB)
uniform float uTime;        // for the analog timebase wobble TBC corrects

const float PI = 3.14159265;
const float TWO_PI = 6.2831853;
const float OVERSAMPLE        = ${OVERSAMPLE}.0;
const float ACTIVE_START      = 0.16;
const float SUBCARRIER_PERIOD = ${SUBCARRIER_PERIOD}.0;
const float N = 6.0;
const float HUE_MAX_RAD = ${HUE_MAX_RAD};  // mirror b3ntb0x-dsp

vec3 yiq2rgb(vec3 c) {
  return clamp(vec3(
    c.x + 0.9563 * c.y + 0.6210 * c.z,
    c.x - 0.2721 * c.y - 0.6474 * c.z,
    c.x - 1.1070 * c.y + 1.7046 * c.z
  ), 0.0, 1.0);
}

// Recover the line-start x-offset by searching the bent sync near line start
// for the sync-tip -> blanking rising edge in R (threshold crossing).
float recoverLineOffset(float y) {
  float dx = 1.0 / (${ENGINE_W}.0 * OVERSAMPLE);
  float nominalEdge = 0.075; // SYNC_TIP_END
  float detected = nominalEdge;
  // Scan a small window around the nominal sync-tip end.
  for (int k = 0; k < 24; k++) {
    float x = 0.02 + float(k) * (0.10 / 24.0);
    float v = texture(uBend, vec2(x, y)).r;
    // sync tip is the most-negative region; the edge is where v rises above
    // a mid-sync threshold.
    if (v > -0.15) { detected = x; break; }
  }
  float rawOffset = detected - nominalEdge;
  // ANALOG TIMEBASE WOBBLE: even with intact sync, an un-time-base-corrected
  // signal has a small per-line horizontal wander (the playback clock isn't
  // perfectly steady) — lines shimmy left/right and the picture "breathes".
  // It is keyed off the row + time so it animates and differs per scanline.
  // TBC=0 lets the FULL wobble + the recovered (damaged) sync offset through;
  // TBC=1 corrects BOTH to rock-steady. This gives TBC a clear, always-visible
  // effect on a clean signal, not just on crushed sync.
  float wobble = 0.012 * sin(y * 47.0 + uTime * 3.3) * sin(y * 11.0 - uTime * 1.7);
  float tbc = clamp(uTbc, 0.0, 1.0);
  return (rawOffset + wobble) * (1.0 - tbc);
}

void main() {
  // Map this output pixel to the active region of the oversampled line.
  float y = vUv.y;
  float offset = recoverLineOffset(y);

  // Output x in [0,1) -> active fraction -> oversampled center column.
  float activeFrac = vUv.x;
  float centerLineFrac = ACTIVE_START + activeFrac * (1.0 - ACTIVE_START) - offset;
  float dx = 1.0 / (${ENGINE_W}.0 * OVERSAMPLE);

  float ySum = 0.0;
  float iSum = 0.0;
  float qSum = 0.0;
  float wSum = 0.0;

  // 13-tap quadrature demod loop (k = -6..6) across oversampled neighbours.
  for (int k = -6; k <= 6; k++) {
    float fk = float(k);
    float lf = centerLineFrac + fk * dx;
    vec4 b = texture(uBend, vec2(clamp(lf, 0.0, 1.0), y));
    float c = b.r;
    // Recovered carrier phase from B (wrapped fraction -> radians).
    float phase = b.z * TWO_PI;
    float w = exp(-(fk * fk) / (N * N) * 2.0);
    ySum += c * w;
    iSum += c * 2.0 * cos(phase) * w;
    qSum += c * 2.0 * sin(phase) * w;
    wSum += w;
  }

  float Y = ySum / wSum;
  float I = iSum / wSum;
  float Q = qSum / wSum;

  // BURST STARVE: starving the colour burst robs the decoder of its phase /
  // ACC reference. Two faithful consequences, both keyed off uBurstStarve:
  //   1) COLOUR KILLER — chroma gain collapses toward 0 -> the picture
  //      desaturates toward monochrome.
  //   2) SUBCARRIER CRAWL — with no burst lock the chroma subcarrier is no
  //      longer cleanly notched out of luma, so its RAW (pre-kill) energy
  //      crawls into the B&W picture as dot-crawl / herringbone. That is a
  //      real LUMINANCE change (not just chroma), so it survives a luma-only
  //      observer — the colour killer alone would be invisible to one.
  // (CPU mirror + unit test: b3ntb0xBurstStarve in b3ntb0x-dsp.ts. Keep the
  //  0.35 crawl strength in sync with BURST_STARVE_CRAWL there.)
  float burstStarve = clamp(uBurstStarve, 0.0, 1.0);
  float subcarrierEnergy = abs(I) + abs(Q); // pre-kill, for the luma crawl
  float colourKill = 1.0 - burstStarve;
  I *= colourKill;
  Q *= colourKill;
  Y += subcarrierEnergy * burstStarve * 0.35;

  // HUE — receiver TINT. A real hue knob rotates the synchronous-demodulator's
  // reference AXIS relative to the burst the receiver locked to; rotating the
  // recovered (I,Q) vector by θ = hue·HUE_MAX_RAD is the same operation. This is
  // DECODE-side on purpose: a carrier-phase shift in ENCODE the decoder also
  // tracks would cancel out (the old "dead Hue" bug). Mirror of b3ntb0xHueRotate.
  {
    float theta = clamp(uHue, -1.0, 1.0) * HUE_MAX_RAD;
    float ch = cos(theta);
    float sh = sin(theta);
    float nI = I * ch - Q * sh;
    float nQ = I * sh + Q * ch;
    I = nI; Q = nQ;
  }

  // CHROMA LEAK: let some chroma energy bleed into luma (under-filtered
  // chroma -> dot crawl on the luma). Intentional.
  Y += (abs(I) + abs(Q)) * uChromaLeak * 0.25;

  // LUMA PEAK: decode-side unsharp on Y using the bent neighbours.
  if (uLumaPeak > 0.0) {
    float yl = texture(uBend, vec2(clamp(centerLineFrac - 3.0 * dx, 0.0, 1.0), y)).r;
    float yr = texture(uBend, vec2(clamp(centerLineFrac + 3.0 * dx, 0.0, 1.0), y)).r;
    Y += (Y - (yl + yr) * 0.5) * uLumaPeak;
  }

  vec3 rgb = yiq2rgb(vec3(Y, I, Q));
  // C — CRUSH (visible): posterise the recovered picture. The PASS-2 composite
  // crush survives only as subtle banding once this pass's horizontal LP averages
  // it out, so apply the bit-crush here on RGB where it's unmistakable. 256 levels
  // (≈no-op) at 0 → 3 levels at full.
  float cc = abs(clamp(uBendC, -1.0, 1.0));
  if (cc > 1e-4) {
    float steps = floor(mix(256.0, 3.0, cc) + 0.5);
    rgb = floor(rgb * steps + 0.5) / steps;
  }
  outColor = vec4(rgb, 1.0);
}`;

// ===========================================================================
// PASS 4 — CRTDisplay. Decoded RGB + persistence -> CRT-rendered RGBA8 at
// engine res. 4:3 active area inside 16:9 FBO, overscan, barrel, beam blur,
// phosphor triad, scanline gap (interlace), bloom, persistence.
// ===========================================================================

const CRT_FRAG = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uDecode;
uniform sampler2D uPrev;     // last CRT frame (persistence)
uniform float uHasPrev;
uniform float uFieldParity;  // 0/1 — interlace field (decoded line timing)
uniform float uTubeBloom;    // 0..1
uniform float uFeedback;     // 0..1 persistence amount
uniform float uOverscan;     // 0..1
uniform float uBarrel;       // 0..1
uniform float uMirrorX;
uniform float uMirrorY;

const float TWO_PI = 6.2831853;
const float LINES = 240.0;

vec2 mirrorUv(vec2 uv) {
  if (uMirrorX > 0.5) uv.x = uv.x < 0.5 ? uv.x : (1.0 - uv.x);
  if (uMirrorY > 0.5) uv.y = uv.y >= 0.5 ? uv.y : (1.0 - uv.y);
  return uv;
}

void main() {
  vec2 uv = mirrorUv(vUv);

  // --- 4:3 active area inside the 16:9 FBO (pillarbox in-shader). ---
  // Engine FBO is 640x480 (4:3) already, but we still carve a centered 4:3
  // active region + apply overscan so edges fall outside the visible area
  // (real TVs overscan). For a 4:3 FBO the active fraction is the full width;
  // we keep the pillarbox math so it's correct if the FBO aspect changes.
  float activeW = 1.0;     // full width on a 4:3 FBO
  float pillar = (1.0 - activeW) * 0.5;
  vec2 a = vec2((uv.x - pillar) / activeW, uv.y);

  // --- Overscan: scale the sampled UV slightly > 1 about the center. ---
  float scale = 1.0 + uOverscan * 0.08;
  a = (a - 0.5) / scale + 0.5;

  // --- Barrel distortion: bend outward about center; mask outside. ---
  vec2 cc = a - 0.5;
  float r2 = dot(cc, cc);
  a = 0.5 + cc * (1.0 + uBarrel * 0.42 * r2);

  // Outside the curved active area -> black bezel.
  if (a.x < 0.0 || a.x > 1.0 || a.y < 0.0 || a.y > 1.0) {
    outColor = vec4(0.0, 0.0, 0.0, 1.0);
    return;
  }

  // --- BEAM BLUR: small horizontal-biased gaussian (beam wider than a px). ---
  float dx = 1.0 / ${ENGINE_W}.0;
  vec3 col = texture(uDecode, a).rgb * 0.5;
  col += texture(uDecode, a + vec2(dx, 0.0)).rgb * 0.2;
  col += texture(uDecode, a - vec2(dx, 0.0)).rgb * 0.2;
  col += texture(uDecode, a + vec2(2.0 * dx, 0.0)).rgb * 0.05;
  col += texture(uDecode, a - vec2(2.0 * dx, 0.0)).rgb * 0.05;

  // --- BLOOM / HALATION: bright areas SPILL into their neighbours (the glass +
  //     phosphor glow). A real spatial gather of the bright-pass — horizontally
  //     biased (the beam smears along the line) — added back, so highlights bleed
  //     and bloom instead of just getting brighter in place. Off at 0 (guarded).
  if (uTubeBloom > 0.0) {
    vec3 glow = vec3(0.0);
    float wsum = 0.0;
    for (int i = -4; i <= 4; i++) {
      for (int j = -2; j <= 2; j++) {
        vec2 off = vec2(float(i) * 2.0 * dx, float(j) * 1.5 / LINES);
        vec3 s = texture(uDecode, a + off).rgb;
        float bright = max(dot(s, vec3(0.299, 0.587, 0.114)) - 0.4, 0.0);
        // horizontally-biased gaussian (beam wider along the scanline)
        float gw = exp(-(float(i * i) * 0.12 + float(j * j) * 0.6));
        glow += s * bright * gw;
        wsum += gw;
      }
    }
    vec3 halo = (glow / max(wsum, 1e-3)) * uTubeBloom * 2.8;
    halo *= vec3(1.0, 0.97, 0.90);                 // warm phosphor glow (CRT halation runs warm)
    col += halo;
    // Highlight blow-out: the brightest phosphors saturate the tube + wash toward white.
    float hi = smoothstep(0.85, 1.3, dot(col, vec3(0.299, 0.587, 0.114)));
    col = mix(col, vec3(max(max(col.r, col.g), col.b)), hi * uTubeBloom * 0.4);
  }

  // --- SCANLINE GAP (240p), field parity offsets the gap half a line. ---
  float lineFrac = fract(a.y * LINES + uFieldParity * 0.5);
  float scanDark = 0.45 + 0.55 * smoothstep(0.0, 0.4, lineFrac) *
                                 smoothstep(1.0, 0.6, lineFrac);
  col *= scanDark;

  // --- APERTURE-GRILLE PHOSPHOR (screen-space, smooth, BLENDED). ---
  // The phosphor stripes are a property of the physical SCREEN, not the picture,
  // so key them off gl_FragCoord (the real output pixel) — they stay straight
  // while the image warps behind them (that's what reads as "image behind glass"
  // instead of an RGB pattern painted INTO the picture). Smooth cosine lobes
  // (period 3px = one R/G/B triad) instead of hard 1.15/0.85 bands, mean lifted
  // to ~1 so it doesn't net-darken, then MIXED toward neutral so the underlying
  // video colour reads through the grille rather than being replaced by it.
  float ph = gl_FragCoord.x * (TWO_PI / 3.0);
  vec3 grille = 0.55 + 0.45 * cos(ph - vec3(0.0, 1.0, 2.0) * (TWO_PI / 3.0));
  grille *= 1.0 / 0.55;                       // lift mean to ~1 (no net darkening)
  col *= mix(vec3(1.0), grille, 0.6);         // 60% grille / 40% flat → present but image reads through

  // --- VIGNETTE: corners fall off with the glass curvature, selling the bulge
  //     (scaled by barrel + a touch of overscan; identity when both are 0). ---
  float vig = 1.0 - (uBarrel * 0.65 + uOverscan * 0.22) * r2 * 1.8;
  col *= clamp(vig, 0.0, 1.0);

  vec3 cur = clamp(col, 0.0, 1.0);

  // --- PERSISTENCE: phosphor decay / motion trails. ---
  if (uHasPrev > 0.5 && uFeedback > 0.0) {
    vec3 prev = texture(uPrev, vUv).rgb;
    cur = max(cur, prev * uFeedback);
  }

  outColor = vec4(clamp(cur, 0.0, 1.0), 1.0);
}`;

/**
 * The four GLSL pass sources, exported SOLELY so the unit test can statically
 * verify that EVERY param's uniform is not just declared but actually CONSUMED
 * in the pass body (the "no dead control" guard) — catching the class of bug
 * the owner reported (a uniform read into a no-op like `* 0.0`). Not used by the
 * factory (it inlines these constants directly). The map ties each param id to
 * the pass(es) whose shader must reference its uniform in a non-trivial way.
 */
export const B3NTB0X_SHADERS = {
  encode: ENCODE_FRAG,
  bend: BEND_FRAG,
  decode: DECODE_FRAG,
  crt: CRT_FRAG,
} as const;

// ---------- module def ----------

interface B3ntb0xParams {
  enhance: number;
  bias: number;
  ac_dc: number;
  sync_crush: number;
  burst_starve: number;
  chroma_leak: number;
  luma_peak: number;
  bend_a: number;
  bend_b: number;
  bend_c: number;
  bend_d: number;
  feedback: number;
  tbc: number;
  tube_bloom: number;
  overscan: number;
  barrel: number;
  hue: number;
  sub_drift: number;
  mirrorX: number;
  mirrorY: number;
  mirrorXGate: number;
  mirrorYGate: number;
  freeze: number;
}

const DEFAULTS: B3ntb0xParams = {
  enhance: 0,
  bias: 0,
  ac_dc: 0,
  sync_crush: 1,
  burst_starve: 0,
  chroma_leak: 0.15,
  luma_peak: 0,
  bend_a: 0,
  bend_b: 0,
  bend_c: 0,
  bend_d: 0,
  feedback: 0,
  tbc: 1, // default rock-steady (trust the time-base corrector)
  tube_bloom: 0.35,
  overscan: 0.2,
  barrel: 0.25,
  hue: 0,
  sub_drift: 0,
  mirrorX: 0,
  mirrorY: 0,
  mirrorXGate: 0,
  mirrorYGate: 0,
  freeze: 0,
};

export const b3ntb0xDef: VideoModuleDef = {
  type: 'b3ntb0x',
  // DEPRECATED (2026-12-25): VIRTUAL CRT replaces this module. It stays loadable
  // so old racks still open, and sits in the menu's Deprecated group.
  palette: { top: 'Deprecated', sub: 'Deprecated' },
  domain: 'video',
  label: 'b3ntb0x',
  category: 'output',
  inputs: [
    { id: 'in',              type: 'video' },
    { id: 'enhance_cv',      type: 'cv', paramTarget: 'enhance',      cvScale: { mode: 'linear' } },
    { id: 'bias_cv',         type: 'cv', paramTarget: 'bias',         cvScale: { mode: 'linear' } },
    { id: 'ac_dc_cv',        type: 'cv', paramTarget: 'ac_dc',        cvScale: { mode: 'linear' } },
    { id: 'sync_crush_cv',   type: 'cv', paramTarget: 'sync_crush',   cvScale: { mode: 'linear' } },
    { id: 'burst_starve_cv', type: 'cv', paramTarget: 'burst_starve', cvScale: { mode: 'linear' } },
    { id: 'chroma_leak_cv',  type: 'cv', paramTarget: 'chroma_leak',  cvScale: { mode: 'linear' } },
    { id: 'luma_peak_cv',    type: 'cv', paramTarget: 'luma_peak',    cvScale: { mode: 'linear' } },
    { id: 'bend_a_cv',       type: 'cv', paramTarget: 'bend_a',       cvScale: { mode: 'linear' } },
    { id: 'bend_b_cv',       type: 'cv', paramTarget: 'bend_b',       cvScale: { mode: 'linear' } },
    { id: 'bend_c_cv',       type: 'cv', paramTarget: 'bend_c',       cvScale: { mode: 'linear' } },
    { id: 'bend_d_cv',       type: 'cv', paramTarget: 'bend_d',       cvScale: { mode: 'linear' } },
    { id: 'feedback_cv',     type: 'cv', paramTarget: 'feedback',     cvScale: { mode: 'linear' } },
    { id: 'tbc_cv',          type: 'cv', paramTarget: 'tbc',          cvScale: { mode: 'linear' } },
    { id: 'tube_bloom_cv',   type: 'cv', paramTarget: 'tube_bloom',   cvScale: { mode: 'linear' } },
    { id: 'overscan_cv',     type: 'cv', paramTarget: 'overscan',     cvScale: { mode: 'linear' } },
    { id: 'barrel_cv',       type: 'cv', paramTarget: 'barrel',       cvScale: { mode: 'linear' } },
    // MIRROR gate inputs — gate/clock style (NO cvScale => raw passthrough).
    { id: 'mirror_x_gate',   type: 'cv', paramTarget: 'mirrorXGate' },
    { id: 'mirror_y_gate',   type: 'cv', paramTarget: 'mirrorYGate' },
  ],
  outputs: [
    { id: 'out', type: 'video' },
  ],
  params: [
    { id: 'enhance',      label: 'Enhance',     defaultValue: DEFAULTS.enhance,      min: 0,  max: 1, curve: 'linear' },
    { id: 'bias',         label: 'Bias',        defaultValue: DEFAULTS.bias,         min: -1, max: 1, curve: 'linear' },
    { id: 'ac_dc',        label: 'AC/DC',       defaultValue: DEFAULTS.ac_dc,        min: 0,  max: 1, curve: 'linear' },
    { id: 'sync_crush',   label: 'Sync Crush',  defaultValue: DEFAULTS.sync_crush,   min: 0,  max: 2, curve: 'linear' },
    { id: 'burst_starve', label: 'Burst Starve',defaultValue: DEFAULTS.burst_starve, min: 0,  max: 1, curve: 'linear' },
    { id: 'chroma_leak',  label: 'Chroma Leak', defaultValue: DEFAULTS.chroma_leak,  min: 0,  max: 1, curve: 'linear' },
    { id: 'luma_peak',    label: 'Luma Peak',   defaultValue: DEFAULTS.luma_peak,    min: 0,  max: 1, curve: 'linear' },
    { id: 'bend_a',       label: 'Bend A',      defaultValue: DEFAULTS.bend_a,       min: -1, max: 1, curve: 'linear' },
    { id: 'bend_b',       label: 'Bend B',      defaultValue: DEFAULTS.bend_b,       min: -1, max: 1, curve: 'linear' },
    { id: 'bend_c',       label: 'Bend C',      defaultValue: DEFAULTS.bend_c,       min: -1, max: 1, curve: 'linear' },
    { id: 'bend_d',       label: 'Bend D',      defaultValue: DEFAULTS.bend_d,       min: -1, max: 1, curve: 'linear' },
    { id: 'feedback',     label: 'Feedback',    defaultValue: DEFAULTS.feedback,     min: 0,  max: 1, curve: 'linear' },
    { id: 'tbc',          label: 'TBC/Lock',    defaultValue: DEFAULTS.tbc,          min: 0,  max: 1, curve: 'linear' },
    { id: 'tube_bloom',   label: 'Tube Bloom',  defaultValue: DEFAULTS.tube_bloom,   min: 0,  max: 1, curve: 'linear' },
    { id: 'overscan',     label: 'Overscan',    defaultValue: DEFAULTS.overscan,     min: 0,  max: 1, curve: 'linear' },
    { id: 'barrel',       label: 'Barrel',      defaultValue: DEFAULTS.barrel,       min: 0,  max: 1, curve: 'linear' },
    { id: 'hue',          label: 'Hue',         defaultValue: DEFAULTS.hue,          min: -1, max: 1, curve: 'linear' },
    { id: 'sub_drift',    label: 'Drift',       defaultValue: DEFAULTS.sub_drift,    min: 0,  max: 1, curve: 'linear' },
    { id: 'mirrorX',      label: 'Mirror X',    defaultValue: DEFAULTS.mirrorX,      min: 0,  max: 1, curve: 'discrete' },
    { id: 'mirrorY',      label: 'Mirror Y',    defaultValue: DEFAULTS.mirrorY,      min: 0,  max: 1, curve: 'discrete' },
    { id: 'mirrorXGate',  label: 'Mir X Gate',  defaultValue: DEFAULTS.mirrorXGate,  min: 0,  max: 1, curve: 'linear' },
    { id: 'mirrorYGate',  label: 'Mir Y Gate',  defaultValue: DEFAULTS.mirrorYGate,  min: 0,  max: 1, curve: 'linear' },
    // ── freeze — the hidden VRT/determinism toggle ─────────────────────
    //
    // ⚠ THIS MODULE ANIMATES BY CONSTRUCTION and had no way to stop for a
    // PARAM-driven harness. The subcarrier phase and the sync wobble both
    // advance with uTime (the wobble is literally
    // `sin(y*47 + uTime*3.3) * sin(y*11 - uTime*1.7)`), and the CRT
    // persistence path feeds the previous frame back on top of that — so every
    // rendered frame differs from the last. Fine for a player, fatal for a
    // pixel baseline: without this the faceplate's scenes are a moving target
    // and their capture can NEVER SETTLE. Measured: the first dispatch of this
    // face timed out at 90 s on BOTH scenes, inside the screenshot's own
    // stability retry, and committed zero baselines.
    //
    // ⚠ THE EXISTING `__b3ntb0xFreezeTimeSec` SEAM DOES NOT COVER IT. That is a
    // globalThis flag read in `draw`, used by the render-smoke specs; the face
    // VRT harness writes `params.freeze` through the Y.Doc and sets no globals,
    // so the pin was dead for it (#1941 — grep the setters). And pinning time
    // alone would still leave the persistence feedback evolving.
    //
    // Written ONLY by the VRT harness — see `videoFaceWhy` on this module's
    // FACES roster entry, and `noUserControl` above. At >= 0.5 `draw` is a
    // no-op so every surface holds its last frame, which is the same shape
    // `spirographs`, `backdraft` and `grainsOfVision` already use.
    { id: 'freeze',       label: 'Freeze',      defaultValue: DEFAULTS.freeze,       min: 0,  max: 1, curve: 'linear' },
  ],

  // #1726 — the two SYNTHETIC params. Neither is a control: each exists so the
  // `mirror_*_gate` CV bridge has somewhere to write a raw gate swing that the
  // module edge-detects into a mirror TOGGLE. Painting them would put a
  // continuous rotary over a voltage nobody sets by hand, on a face whose
  // MIRROR X / MIRROR Y toggles are right beside them — two controls that look
  // like four, with the two fakes indistinguishable from the real pair.
  //
  // Hash-transparent (`HASH_TRANSPARENT_PROPS`), so declaring this costs no
  // re-attest — which is the whole reason #1726 put it here rather than on
  // `params`.
  noUserControl: [
    {
      param: 'mirrorXGate',
      writer: 'cv-port',
      why: "The mirror_x_gate input's raw level. A RISING EDGE on it toggles Mirror X; the level itself is never a setting, and the face paints the mirrorX toggle it drives instead.",
    },
    {
      param: 'mirrorYGate',
      writer: 'cv-port',
      why: "The mirror_y_gate input's raw level. A RISING EDGE on it toggles Mirror Y; the level itself is never a setting, and the face paints the mirrorY toggle it drives instead.",
    },
    {
      param: 'freeze',
      writer: 'internal',
      why: "A determinism toggle for VRT capture, with NO control anywhere - not on the faceplate, not on the faceplate, not on the patch surface. This module animates by construction (subcarrier phase and sync wobble both advance with uTime, and CRT persistence feeds the previous frame back), so a screenshot can never settle without it. The visual-regression harness writes it before comparing; nothing else ever does.",
    },
  ],

  // ── THE FACEPLATE (queue Q24) ─────────────────────────────────────────────
  //
  // WHAT IT IS FOR. Every other video module in the rack applies an EFFECT to a
  // picture. B3NTB0X does not have effects — it has a SIGNAL PATH. It encodes
  // the picture into a composite voltage on a 3.58 MHz subcarrier, abuses that
  // voltage as an analog electrician would, and decodes whatever survives. Every
  // artefact a player wants from it — tearing, dot crawl, rainbow swim, rolling
  // — EMERGES from that abuse rather than being drawn. So the verb is not
  // "choose a look", it is BREAKING A CIRCUIT AND WATCHING WHAT THE DECODER
  // MAKES OF THE WRECKAGE, and the face is organised as the path itself.
  //
  // THE LADDER, read back as a sentence: mini shows SYNC CRUSH, the master gain
  // that drives the signal into the clip; compact adds BIAS, the other half of
  // the module's own documented headline gesture; the plate completes the
  // wrecking set with TBC, BURST STARVE, ENHANCE and BEND D; the dock shows the
  // whole path, six pages of it.
  //
  // ⚠ TBC RANKS THIRD BECAUSE IT IS AN ENABLER, AND THAT IS A MEASUREMENT
  // (#1946). The docs tell a player to "crank Sync Crush + Bias to tear and roll
  // the picture". At the shipped defaults they cannot: `recoverLineOffset`
  // returns `(rawOffset + wobble) * (1.0 - tbc)` and `tbc` DEFAULTS TO 1, so the
  // returned offset is bit-exactly 0.0 and the picture never moves sideways no
  // matter how far the sync tip is crushed. Ranking TBC into the same tier as
  // the pair it gates is the surface-level half of that finding: no lane tier
  // can show "crank these two" without also showing the control that permits it.
  // (The pixel-level half is an owner decision and is NOT taken here — this face
  // moves no pixels.)
  //
  // ⚠ ENHANCE AND BEND D ARE RANKED TOGETHER, ALSO ON A MEASUREMENT. They are
  // not independent: both scale the same `neighborAvg` ripple, and the ripple
  // gain is `sync_crush · (1 + 2·enhance) · (1 + 0.8·bend_d)` — verified against
  // a numeric replay of the shader to 1.8e-15 over 972 points. The product
  // carries a real `1.6·d·E` cross term, so at both full the gain is ×5.40 where
  // two independent controls would give ×3.80. A tier that showed one without
  // the other would hide the entire interaction; they sit at 5 and 6 so the
  // plate is the first tier to show either, and it shows both.
  //
  // ⚠ THEY ARE NOT ONE CONTROL, THOUGH — the earlier "bend_d IS enhance" reading
  // is refuted (#1940). The two act at different points in the chain: ENHANCE is
  // applied before the `sync_crush` multiply and the `bias` add, BEND D after
  // both. So ENHANCE is purely a ripple-gain control, while BEND D is a
  // ripple-gain control AND a pedestal multiplier — it scales `bias` by
  // `(1+0.8d)` where ENHANCE does not touch it at all.
  //
  // PAGES ARE THE SIGNAL PATH, one per stage of the module's own architecture:
  // the bend circuit, its four patch points, the demodulator, the timebase, the
  // CRT, and the mirror fold. `order` and `pages` therefore disagree throughout
  // — the ranking is "what wrecks the picture most", the pages are "where in the
  // circuit this happens", and neither is a reordering of the other.
  //
  // ⚠ SIX PAGES, WHICH DOES NOT REACH THE TAB RAIL, AND NO PAGE IS PADDED TO
  // MAKE IT. `DOCK_TAB_MIN_BANDS` is 7. This module is control-heavy (20 painted
  // params) and the 2026-08-18 ruling says a control-heavy module gets a tabbed
  // face — but the same ruling says NOT to pad pages to force the rail, and to
  // raise the threshold to the owner instead. Six is the honest count: FEEDBACK
  // is grouped with the CRT controls because it is literally a uniform of the
  // `crtProgram` (phosphor persistence, beside `tube_bloom`), not to avoid a
  // seventh page. The threshold question is raised in the PR and is NOT settled
  // here.
  //
  // GLYPH: `'none'`, which is the counter-intuitive but required declaration for
  // a video def — `primaryAudioOutPortId` is null with no audio out, so any
  // other kind resolves to a dead `{kind:'static'}`. The picture arrives through
  // `hasVideoSurface`, not through the glyph.
  //
  // THE READOUTS. Two, and neither is a knob relabelled:
  //   `ripple gain`  the JOIN above, over THREE params. A readback of ENHANCE is
  //                  blind to both `sync_crush` and `bend_d`, and the cross term
  //                  means it cannot even be recovered by reading two dials.
  //   `line shift`   how much of the recovered sync offset and timebase wobble
  //                  actually reaches the picture — `(1 - tbc)`. It reads
  //                  `locked` at the shipped default, which is the one-word
  //                  statement of #1946 that no dial on this face can make.
  //
  // ⚠ AND THERE IS DELIBERATELY NO HUE READOUT. Printing a rotation in degrees
  // here would print the UNIFORM'S ARGUMENT rather than the rotation a viewer
  // receives: `theta` rotates the recovered (I,Q) vector, and the YIQ basis is
  // not isotropic, so a rigid rotation there arrives in the RGB chroma plane
  // warped by the input colour. Measured through the GLSL harness at three input
  // hues, full HUE travel delivers 172.5° / 157.7° / 161.9° — it clusters around
  // the shader's 162 constant, equals it at no input, and depends on the picture
  // (#1909). The only input-independent statement is that it never reaches 180°,
  // which is a property for a gate to assert, not a number for a face to print.
  face: {
    extension: 'b3ntb0x',
    glyph: 'none',
    order: [
      'sync_crush', 'bias', 'tbc', 'burst_starve', 'enhance', 'bend_d',
      'ac_dc', 'bend_a', 'bend_b', 'bend_c',
      'chroma_leak', 'luma_peak', 'hue', 'sub_drift',
      'feedback', 'tube_bloom', 'overscan', 'barrel',
      'mirrorX', 'mirrorY',
    ],
    // ── NO HERO READOUT ROW ────────────────────────────────────────────────
    //
    // Owner ruling, 2026-08-19 (the fourth statement of the day, widening the
    // sidebar ruling): the RESTING face paints NO derived-state text of any
    // shape — no sidebars, no hero readout rows or banners, no state words, no
    // decimals. The permitted resting text is exhaustively: the module name,
    // tab/section labels, control captions, and option/landmark NAMES under a
    // control. Derived values live in `aria-valuetext`.
    //
    // This face declared two readouts and they are DELETED, not hidden — the
    // `persistentReadout` lesson (a hover reveal is "there but hidden", which
    // was refused by name).
    //
    // ⚠ AND THE TWO DID NOT SURVIVE EQUALLY, which is worth recording because
    // it is a property of the RULE rather than of this module:
    //
    //   `line shift` = 1 - tbc          ONE param, so it RELOCATES: the value
    //                                   is `tbc`'s own aria-valuetext.
    //   `ripple gain` = sync_crush
    //                 * (1 + 2*enhance)
    //                 * (1 + 0.8*bend_d) THREE params across TWO pages. There
    //                                   is no single control whose value this
    //                                   is, and `aria-valuetext` is a
    //                                   per-control attribute — so it has no
    //                                   host. It is REMOVED from the product,
    //                                   not relocated.
    //
    // The arithmetic is KEPT in `b3ntb0x-face-model.ts` and stays pinned by
    // `b3ntb0x-face-model.test.ts`: it is the derivation that refutes #1940's
    // "bend_d IS enhance" reading (they share `neighborAvg` but ENHANCE lands
    // before the sync_crush multiply and the bias add, BEND D after both), and
    // that refutation is worth keeping whether or not a pixel prints it.
    pages: [
      // 1 — THE BEND CIRCUIT, in the order the voltage meets it: how it is
      // coupled in, the master gain, the offset, then the HF peaking.
      { id: 'bend', label: 'bend', controls: ['ac_dc', 'sync_crush', 'bias', 'enhance'] },
      // 2 — THE FOUR PATCH POINTS. One idea (a circuit-bend tap) four times, so
      // one page rather than four.
      { id: 'taps', label: 'taps', controls: ['bend_a', 'bend_b', 'bend_c', 'bend_d'] },
      // 3 — THE DEMODULATOR: what the decoder recovers, and how badly.
      { id: 'decode', label: 'decode', controls: ['burst_starve', 'chroma_leak', 'luma_peak', 'hue'] },
      // 4 — THE TIMEBASE. Distinct from `decode` because it recovers TIMING
      // rather than colour, and because #1946 makes TBC load-bearing.
      { id: 'lock', label: 'lock', controls: ['tbc', 'sub_drift'] },
      // 5 — THE DISPLAY. All four are uniforms of `crtProgram`.
      { id: 'crt', label: 'crt', controls: ['feedback', 'tube_bloom', 'overscan', 'barrel'] },
      // 6 — THE FOLD, which happens after everything else, on the sampled uv.
      { id: 'mirror', label: 'mirror', controls: ['mirrorX', 'mirrorY'] },
    ],
  },

  docs: {
    blurb: 'Earlier broken TV signal effect, replaced by Virtual CRT',
    explanation: "A circuit-level NTSC/composite video destroyer. Where the original BENTBOX does one symbolic RGB/YIQ pass, B3NTB0X runs a real four-stage analog pipeline: it ENCODES the incoming picture into a per-column composite VOLTAGE on a 3.58 MHz subcarrier (with sync tip, blanking, colour burst, and active video), runs that voltage through an analog BEND CIRCUIT (AC/DC coupling, gain, bias, soft-clip + diode clamp, plus four circuit-bend taps), DECODES it back to RGB with a quadrature demodulator and recovered sync, then renders it on a curved CRT (beam blur, phosphor grille, scanlines/interlace, bloom, persistence, overscan, barrel). Sync crush, dot-crawl, rainbow swim and rolling all EMERGE from the signal path — they are not cosmetic filters. Patch a video source into IN and it is the chainable, CRT-rendered OUT. Crank Sync Crush + Bias to tear and roll the picture, starve the Burst to kill colour and bring on herringbone, push Drift for swimming rainbow, and use Bend A–D for wavefold/comb/crush/bleed mangling. The preview is a resizable CRT screen (drag the bottom-right handle; default 540x540, min 360x540) that letterboxes at the live engine aspect with the 4:3 active area, overscan and barrel applied inside the shader; right-click for fullscreen / full-frame / present-on-second-display, and a \"reduced precision\" badge appears if the GPU cannot allocate the float buffers the composite voltage needs.",
    inputs: {
      in: "Video input — the upstream RGB picture that becomes the active-video region of the synthesized NTSC line. With nothing patched the encoder feeds black (a clean blanked raster you can still bend).",
      enhance_cv: "Modulates Enhance (HF peaking / edge over-ring in the bend circuit).",
      bias_cv: "Modulates Bias (the DC offset added before the soft-clip/diode-clamp; drives sync crush and tearing).",
      ac_dc_cv: "Modulates AC/DC (input-coupling blend, DC passthrough to leaky AC-coupled so flat areas droop toward grey).",
      sync_crush_cv: "Modulates Sync Crush (master transistor gain into the clip; high gain drags the sync tip through the clamp so the decoder loses lock).",
      burst_starve_cv: "Modulates Burst Starve (attenuates the colour-burst reference: desaturation toward mono plus subcarrier dot-crawl into luma).",
      chroma_leak_cv: "Modulates Chroma Leak (how much chroma energy bleeds into luma in the decoder, i.e. dot-crawl amount).",
      luma_peak_cv: "Modulates Luma Peak (decode-side unsharp sharpening on the recovered luma).",
      bend_a_cv: "Modulates Bend A (WAVEFOLD — reflect the composite voltage past a shrinking threshold for solarised creases).",
      bend_b_cv: "Modulates Bend B (COMB RIPPLE — mix a horizontally-delayed copy back in for ringing/ghost edges).",
      bend_c_cv: "Modulates Bend C (CRUSH — quantise/posterise the picture into hard contour bands).",
      bend_d_cv: "Modulates Bend D (CHROMA→SYNC BLEED — cross-couple HF ripple onto the DC path for luma buzz/rolling).",
      feedback_cv: "Modulates Feedback (CRT phosphor persistence / motion-trail amount).",
      tbc_cv: "Modulates TBC/Lock (time-base correction; 1 is rock-steady, 0 lets sync offset + timebase wobble shimmy the lines).",
      tube_bloom_cv: "Modulates Tube Bloom (highlight halation/glow spilling into neighbours).",
      overscan_cv: "Modulates Overscan (how far the image is pushed past the visible CRT edge).",
      barrel_cv: "Modulates Barrel (CRT glass bulge / barrel distortion and corner vignette).",
      mirror_x_gate: "Gate input on the CV cable (edge-detected): a RISING edge TOGGLES the Mirror X kaleidoscope fold — it fires on the rising edge, not on the held level. Feeds the mirrorXGate param.",
      mirror_y_gate: "Gate input on the CV cable (edge-detected): a RISING edge TOGGLES the Mirror Y kaleidoscope fold — it fires on the rising edge, not on the held level. Feeds the mirrorYGate param.",
    },
    outputs: {
      out: "Video output — the final CRT-rendered frame (decoded RGB after the full encode→bend→decode→CRT chain, with overscan, barrel, scanlines, phosphor and persistence baked in). Chainable into any video input.",
    },
    controls: {
      enhance: "Enhance (0–1): high-frequency peaking on the composite voltage; sharpens edges and adds over-ringing. 0 is flat.",
      bias: "Bias (-1–1): DC offset added before the nonlinear clip. Pushes the signal asymmetrically into the soft-clip/diode-clamp; with Sync Crush it drags the sync tip up and crushes it (tearing/rolling).",
      ac_dc: "AC/DC (0–1): input-coupling blend. 0 = DC passthrough; 1 = leaky AC coupling that loses the DC pedestal so big flat bright/dark areas droop back toward mid-grey.",
      sync_crush: "Sync Crush (0–2, default 1): master transistor gain into the clip. At 1 it is unity; above 1 it overdrives and can crush the sync tip so the decoder fails to lock; below 1 it underdrives.",
      burst_starve: "Burst Starve (0–1): starves the colour-burst phase reference. Desaturates the picture toward monochrome (colour killer) AND leaks raw subcarrier energy into luma as dot-crawl/herringbone.",
      chroma_leak: "Chroma Leak (0–1, default 0.15): amount of under-filtered chroma energy that bleeds into the recovered luma in the decoder — visible dot-crawl on the picture.",
      luma_peak: "Luma Peak (0–1): decode-side unsharp masking on the recovered luma; sharpens detail using the bent neighbours. 0 is off.",
      bend_a: "Bend A — Wavefold (-1–1): reflects the composite voltage back on itself past a shrinking threshold for solarised banding/creases. Identity at 0; sign picks fold polarity.",
      bend_b: "Bend B — Comb Ripple (-1–1): mixes a horizontally-delayed copy of the voltage back in (one-tap comb) for ringing, ghost edges and colour beating. Identity at 0.",
      bend_c: "Bend C — Crush (-1–1): quantises/posterises the picture into a few hard steps (bit-crush banding); the visible crush is applied on the recovered RGB, stepping from ~256 levels down toward 3 as magnitude approaches 1. Identity at 0.",
      bend_d: "Bend D — Chroma→Sync Bleed (-1–1): cross-couples the HF/chroma ripple onto the DC/baseline path, so the picture modulates the baseline as luma buzz / rolling contamination. Identity at 0.",
      feedback: "Feedback (0–1): CRT phosphor persistence; blends a decayed copy of the previous frame for motion trails. 0 is no trails.",
      tbc: "TBC/Lock (0–1, default 1): time-base correction. 1 corrects the recovered sync offset and analog timebase wobble to rock-steady; 0 lets both through so lines shimmy left/right and the picture breathes.",
      tube_bloom: "Tube Bloom (0–1, default 0.35): highlight halation — bright phosphors spill warm glow into neighbours and blow out toward white. 0 is off.",
      overscan: "Overscan (0–1, default 0.2): scales the image slightly past the visible CRT edge so borders fall outside the active area, like a real TV.",
      barrel: "Barrel (0–1, default 0.25): CRT glass barrel distortion (outward bulge about center) plus the matching corner vignette.",
      hue: "Hue (-1–1): receiver TINT — rotates the synchronous-demodulator reference axis (the recovered I/Q chroma vector) up to ±0.9π. Shifts colour angle while preserving saturation. 0 is no shift.",
      sub_drift: "Drift (0–1): subcarrier instability. Injects an uncorrected carrier phase error that grows across each line and wanders in time, so chroma swims as a rainbow over the picture. 0 is stable.",
      mirrorX: "Mirror X (0/1): kaleidoscope toggle that folds the left half over the right. Driven by the faceplate's MIRROR X button and by a rising edge on the Mir X Gate input.",
      mirrorY: "Mirror Y (0/1): kaleidoscope toggle that folds the top half over the bottom. Driven by the faceplate's MIRROR Y button and by a rising edge on the Mir Y Gate input.",
      mirrorXGate: "Mir X Gate (0–1): the synthetic gate level fed by the mirror_x_gate input; a rising edge on it toggles Mirror X. Read for edge detection, not as a continuous control.",
      mirrorYGate: "Mir Y Gate (0–1): the synthetic gate level fed by the mirror_y_gate input; a rising edge on it toggles Mirror Y. Read for edge detection, not as a continuous control.",
      freeze: "Freeze (0/1, default 0): a hidden determinism toggle with NO control anywhere — not on the faceplate, not on the faceplate, not on the patch surface. At 0.5 or above the draw step is a no-op, so every surface holds its last frame instead of going black. It exists because this module animates by construction: the subcarrier phase and the sync wobble both advance with elapsed time, and the CRT persistence path feeds the previous frame back on top of that, so two captures of the same settings are never the same pixels. The visual-regression harness writes it before comparing a screenshot; nothing else ever does.",
    },
  },
  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const encodeProgram = ctx.compileFragment(ENCODE_FRAG);
    const bendProgram = ctx.compileFragment(BEND_FRAG);
    const decodeProgram = ctx.compileFragment(DECODE_FRAG);
    const crtProgram = ctx.compileFragment(CRT_FRAG);

    // Oversampled float FBOs for encode + bend ping-pong. createFloatFbo is
    // optional on the interface (test mocks omit it) but the real engine always
    // provides it; assert here rather than degrade silently.
    if (!ctx.createFloatFbo) throw new Error('B3NTB0X: engine ctx lacks createFloatFbo');
    const createFloatFbo = ctx.createFloatFbo.bind(ctx);
    // The 8× oversampled float passes are the VRAM hogs + the wide-aspect risk.
    // osWidth is ALWAYS clamped to the GPU's MAX_TEXTURE_SIZE (1366·8 = 10928 >
    // 8192 on a cap'd GPU in 16:9). osWidth/osHeight are MUTABLE so the OUTPUT
    // aspect switch (surface.resize) can rebuild the float FBOs at the new size;
    // draw() reads them live for the viewport.
    const maxTex = (gl.getParameter(gl.MAX_TEXTURE_SIZE) as number) || 4096;
    let osWidth = b3ntb0xOsWidth(ctx.res.width, maxTex);
    let osHeight = ctx.res.height;
    let fboEncode = createFloatFbo(osWidth, osHeight, { filter: 'nearest' });
    let fboBendA = createFloatFbo(osWidth, osHeight, { filter: 'nearest' });
    let fboBendB = createFloatFbo(osWidth, osHeight, { filter: 'nearest' });
    // True iff the GPU could give us real float targets (else reduced precision).
    let isFloat = fboEncode.isFloat && fboBendA.isFloat && fboBendB.isFloat;

    // Engine-res RGBA8 for decode + CRT ping-pong.
    const fboDecode = ctx.createFbo();
    const fboCrtA = ctx.createFbo();
    const fboCrtB = ctx.createFbo();

    // Cache uniform locations.
    const eU = {
      uIn: gl.getUniformLocation(encodeProgram, 'uIn'),
      uHasInput: gl.getUniformLocation(encodeProgram, 'uHasInput'),
      uTime: gl.getUniformLocation(encodeProgram, 'uTime'),
      uBurstStarve: gl.getUniformLocation(encodeProgram, 'uBurstStarve'),
      uSubDrift: gl.getUniformLocation(encodeProgram, 'uSubDrift'),
    };
    const bU = {
      uEncode: gl.getUniformLocation(bendProgram, 'uEncode'),
      uPrevBend: gl.getUniformLocation(bendProgram, 'uPrevBend'),
      uHasPrev: gl.getUniformLocation(bendProgram, 'uHasPrev'),
      uEnhance: gl.getUniformLocation(bendProgram, 'uEnhance'),
      uBias: gl.getUniformLocation(bendProgram, 'uBias'),
      uAcDc: gl.getUniformLocation(bendProgram, 'uAcDc'),
      uSyncCrush: gl.getUniformLocation(bendProgram, 'uSyncCrush'),
      uBendA: gl.getUniformLocation(bendProgram, 'uBendA'),
      uBendB: gl.getUniformLocation(bendProgram, 'uBendB'),
      uBendC: gl.getUniformLocation(bendProgram, 'uBendC'),
      uBendD: gl.getUniformLocation(bendProgram, 'uBendD'),
    };
    const dU = {
      uBend: gl.getUniformLocation(decodeProgram, 'uBend'),
      uEncode: gl.getUniformLocation(decodeProgram, 'uEncode'),
      uChromaLeak: gl.getUniformLocation(decodeProgram, 'uChromaLeak'),
      uLumaPeak: gl.getUniformLocation(decodeProgram, 'uLumaPeak'),
      uTbc: gl.getUniformLocation(decodeProgram, 'uTbc'),
      uBurstStarve: gl.getUniformLocation(decodeProgram, 'uBurstStarve'),
      uHue: gl.getUniformLocation(decodeProgram, 'uHue'),
      uBendC: gl.getUniformLocation(decodeProgram, 'uBendC'),
      uTime: gl.getUniformLocation(decodeProgram, 'uTime'),
    };
    const cU = {
      uDecode: gl.getUniformLocation(crtProgram, 'uDecode'),
      uPrev: gl.getUniformLocation(crtProgram, 'uPrev'),
      uHasPrev: gl.getUniformLocation(crtProgram, 'uHasPrev'),
      uFieldParity: gl.getUniformLocation(crtProgram, 'uFieldParity'),
      uTubeBloom: gl.getUniformLocation(crtProgram, 'uTubeBloom'),
      uFeedback: gl.getUniformLocation(crtProgram, 'uFeedback'),
      uOverscan: gl.getUniformLocation(crtProgram, 'uOverscan'),
      uBarrel: gl.getUniformLocation(crtProgram, 'uBarrel'),
      uMirrorX: gl.getUniformLocation(crtProgram, 'uMirrorX'),
      uMirrorY: gl.getUniformLocation(crtProgram, 'uMirrorY'),
    };

    // Black sentinel for cold-start feedback reads.
    const emptyTex = gl.createTexture();
    if (!emptyTex) throw new Error('B3NTB0X: createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const params: B3ntb0xParams = { ...DEFAULTS, ...(node.params as Partial<B3ntb0xParams>) };
    let framesElapsed = 0;
    let bendFrontIsA = true; // which bend buffer is SAMPLED as uPrevBend next
    let crtFrontIsA = true;  // which CRT buffer holds the latest frame
    const mirrorGate = makeB3ntb0xMirrorGateState();
    const startWallMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());

    const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
    const clampSym = (v: number) => Math.max(-1, Math.min(1, v));

    const surface: VideoNodeSurface = {
      // surface.texture/fbo point at the CRT front buffer (the chainable out).
      get fbo() { return crtFrontIsA ? fboCrtA.fbo : fboCrtB.fbo; },
      get texture() { return crtFrontIsA ? fboCrtA.texture : fboCrtB.texture; },
      draw(frame) {
        // FREEZE — hold the last frame. Every surface this module owns keeps
        // whatever it last held, so the picture does not go black; it stops.
        // See the `freeze` ParamDef for why this module needs one at all.
        //
        // ⚠ THIS IS NOT THE SAME SEAM AS `__b3ntb0xFreezeTimeSec` BELOW, and the
        // difference is the whole reason this param exists. That one is a
        // globalThis flag that PINS uTime for the render-smoke specs; the face
        // VRT harness (`freezeFaceVideo`) writes a PARAM and never touches a
        // global, so the existing seam was dead for it — a pin gated on a flag
        // nothing sets (#1941). Pinning time would also not be enough on its own:
        // the CRT persistence path feeds the previous frame back, so the picture
        // keeps evolving at a fixed uTime. Stopping the draw stops both.
        if ((params.freeze ?? 0) >= 0.5) return;
        const g = frame.gl;
        const inputTex = frame.getInputTexture(node.id, 'in');
        // Subcarrier-drift clock (subcarrier phase + sync wobble advance with
        // uTime → the decoded frame changes every tick). A TEST-ONLY seam
        // (`globalThis.__b3ntb0xFreezeTimeSec`, flag-gated, zero production impact)
        // PINS it to a constant so both the per-control pixel diff (#859) and the
        // deterministic render-smoke (b3ntb0x.spec.ts) get an IDENTICAL uTime phase
        // on every step; production leaves it unset → live wall-clock.
        const freezeT = (globalThis as unknown as { __b3ntb0xFreezeTimeSec?: number }).__b3ntb0xFreezeTimeSec;
        const tSec = typeof freezeT === 'number' && Number.isFinite(freezeT)
          ? freezeT
          : ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startWallMs) / 1000;

        // MIRROR gate rising edge flips the matching mirror boolean.
        if (b3ntb0xMirrorGateTick(mirrorGate.x, params.mirrorXGate)) {
          params.mirrorX = params.mirrorX >= 0.5 ? 0 : 1;
        }
        if (b3ntb0xMirrorGateTick(mirrorGate.y, params.mirrorYGate)) {
          params.mirrorY = params.mirrorY >= 0.5 ? 0 : 1;
        }

        // ---- PASS 1: EncodeComposite -> fboEncode (oversampled float) ----
        g.bindFramebuffer(g.FRAMEBUFFER, fboEncode.fbo);
        g.viewport(0, 0, osWidth, osHeight);
        g.useProgram(encodeProgram);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, inputTex ?? emptyTex);
        g.uniform1i(eU.uIn, 0);
        g.uniform1f(eU.uHasInput, inputTex ? 1.0 : 0.0);
        g.uniform1f(eU.uTime, tSec);
        g.uniform1f(eU.uBurstStarve, clamp01(params.burst_starve));
        g.uniform1f(eU.uSubDrift, clamp01(params.sub_drift));
        ctx.drawFullscreenQuad();

        // ---- PASS 2: BendCircuit -> fboBend (ping-pong float) ----
        const bendWrite = bendFrontIsA ? fboBendB : fboBendA;
        const bendPrev = framesElapsed > 0 ? (bendFrontIsA ? fboBendA.texture : fboBendB.texture) : null;
        g.bindFramebuffer(g.FRAMEBUFFER, bendWrite.fbo);
        g.viewport(0, 0, osWidth, osHeight);
        g.useProgram(bendProgram);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, fboEncode.texture);
        g.uniform1i(bU.uEncode, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, bendPrev ?? emptyTex);
        g.uniform1i(bU.uPrevBend, 1);
        g.uniform1f(bU.uHasPrev, bendPrev ? 1.0 : 0.0);
        g.uniform1f(bU.uEnhance, clamp01(params.enhance));
        g.uniform1f(bU.uBias, clampSym(params.bias));
        g.uniform1f(bU.uAcDc, clamp01(params.ac_dc));
        g.uniform1f(bU.uSyncCrush, Math.max(0, Math.min(2, params.sync_crush)));
        g.uniform1f(bU.uBendA, clampSym(params.bend_a));
        g.uniform1f(bU.uBendB, clampSym(params.bend_b));
        g.uniform1f(bU.uBendC, clampSym(params.bend_c));
        g.uniform1f(bU.uBendD, clampSym(params.bend_d));
        ctx.drawFullscreenQuad();
        const bentTex = bendWrite.texture;

        // ---- PASS 3: DecodeComposite -> fboDecode (engine res RGBA8) ----
        g.bindFramebuffer(g.FRAMEBUFFER, fboDecode.fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(decodeProgram);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, bentTex);
        g.uniform1i(dU.uBend, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, fboEncode.texture);
        g.uniform1i(dU.uEncode, 1);
        g.uniform1f(dU.uChromaLeak, clamp01(params.chroma_leak));
        g.uniform1f(dU.uLumaPeak, clamp01(params.luma_peak));
        g.uniform1f(dU.uTbc, clamp01(params.tbc));
        g.uniform1f(dU.uBurstStarve, clamp01(params.burst_starve));
        g.uniform1f(dU.uHue, clampSym(params.hue));
        g.uniform1f(dU.uBendC, clampSym(params.bend_c));
        g.uniform1f(dU.uTime, tSec);
        ctx.drawFullscreenQuad();

        // ---- PASS 4: CRTDisplay -> CRT ping-pong (engine res RGBA8) ----
        const crtWrite = crtFrontIsA ? fboCrtB : fboCrtA;
        const crtPrev = framesElapsed > 0 ? (crtFrontIsA ? fboCrtA.texture : fboCrtB.texture) : null;
        g.bindFramebuffer(g.FRAMEBUFFER, crtWrite.fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(crtProgram);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, fboDecode.texture);
        g.uniform1i(cU.uDecode, 0);
        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, crtPrev ?? emptyTex);
        g.uniform1i(cU.uPrev, 1);
        g.uniform1f(cU.uHasPrev, crtPrev ? 1.0 : 0.0);
        g.uniform1f(cU.uFieldParity, framesElapsed & 1 ? 1.0 : 0.0);
        g.uniform1f(cU.uTubeBloom, clamp01(params.tube_bloom));
        g.uniform1f(cU.uFeedback, clamp01(params.feedback));
        g.uniform1f(cU.uOverscan, clamp01(params.overscan));
        g.uniform1f(cU.uBarrel, clamp01(params.barrel));
        g.uniform1f(cU.uMirrorX, params.mirrorX >= 0.5 ? 1.0 : 0.0);
        g.uniform1f(cU.uMirrorY, params.mirrorY >= 0.5 ? 1.0 : 0.0);
        ctx.drawFullscreenQuad();

        g.bindFramebuffer(g.FRAMEBUFFER, null);

        // Repoint surface to the just-written CRT buffer + swap states.
        bendFrontIsA = !bendFrontIsA;
        crtFrontIsA = !crtFrontIsA;
        framesElapsed++;
      },
      resize(w, h) {
        // OUTPUT aspect switch. The RGBA8 passes (fboDecode, fboCrtA/B) are
        // engine-managed (auto-resized). Here we rebuild the OVERSAMPLED FLOAT
        // encode/bend passes at the new base width — createFloatFbo returns
        // fresh objects, so delete the old ones + recreate. osWidth is always
        // MAX_TEXTURE_SIZE-clamped (the wide-aspect guardrail). Persistence/
        // ping-pong history is reset (framesElapsed back to a cold start) — the
        // accepted cost of a deliberate mode switch.
        osWidth = b3ntb0xOsWidth(Math.max(2, Math.round(w)), maxTex);
        osHeight = Math.max(2, Math.round(h));
        for (const f of [fboEncode, fboBendA, fboBendB]) {
          gl.deleteFramebuffer(f.fbo);
          gl.deleteTexture(f.texture);
        }
        fboEncode = createFloatFbo(osWidth, osHeight, { filter: 'nearest' });
        fboBendA = createFloatFbo(osWidth, osHeight, { filter: 'nearest' });
        fboBendB = createFloatFbo(osWidth, osHeight, { filter: 'nearest' });
        isFloat = fboEncode.isFloat && fboBendA.isFloat && fboBendB.isFloat;
        framesElapsed = 0;
      },
      dispose() {
        for (const f of [fboEncode, fboBendA, fboBendB, fboDecode, fboCrtA, fboCrtB]) {
          gl.deleteFramebuffer(f.fbo);
          gl.deleteTexture(f.texture);
        }
        gl.deleteTexture(emptyTex);
        gl.deleteProgram(encodeProgram);
        gl.deleteProgram(bendProgram);
        gl.deleteProgram(decodeProgram);
        gl.deleteProgram(crtProgram);
      },
    };

    return {
      domain: 'video',
      surface,
      setParam(paramId, value) {
        if (paramId in params) (params as unknown as Record<string, number>)[paramId] = value;
      },
      readParam(paramId) {
        return (params as unknown as Record<string, number>)[paramId];
      },
      read(key) {
        if (key === 'hasInput') return framesElapsed > 0;
        if (key === 'framesElapsed') return framesElapsed;
        // Surfaced so the card can show a "reduced precision" badge when the
        // GPU couldn't allocate float targets (EXT_color_buffer_float absent).
        if (key === 'isFloat') return isFloat;
        if (key === 'fboTexture') return crtFrontIsA ? fboCrtA.texture : fboCrtB.texture;
        return undefined;
      },
      dispose() { surface.dispose(); },
    };
  },
};
