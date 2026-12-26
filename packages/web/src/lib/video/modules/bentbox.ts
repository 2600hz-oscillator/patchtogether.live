// packages/web/src/lib/video/modules/bentbox.ts
//
// BENTBOX — CRT display output that simulates an NTSC composite signal
// fed through an Archer-Video-Enhancer-style "AVEmod" bending circuit.
//
// Spec aesthetic (from user brief 2026-05-18):
//   - A virtual CRT being driven by a hand-bent analog composite line.
//   - Composite glitches are TIMING glitches, not pixel glitches: encode
//     the input to a fake composite signal, distort the timing/phase,
//     decode back to RGB, then render through a CRT phosphor mask with
//     scanline gaps + bloom.
//   - 240p source field per 60Hz output (480i interlaced visually);
//     resizeable card (mirror VIDEOOUT's resize plumbing). The card
//     ALWAYS displays at 4:3 letterboxed inside its resizable bounds.
//   - 12 CV-controllable bending knobs (timing, chroma, feedback, CRT).
//
// Pipeline (single fragment shader, one pass):
//   1. Resample input to a 240-line raster (snap-to-line via floor()).
//   2. Per-line horizontal offset (hsync_drift, hsync_loss, scan_wobble).
//   3. Convert sampled RGB → YIQ (NTSC analog colorspace).
//   4. Modulate Q+I onto a virtual 3.579545 MHz chroma subcarrier (we
//      model phase only, not the literal carrier — this is the math
//      that gives convincing chroma corruption when phase is wiggled).
//   5. Wavefolding waveshaper on the composite voltage — overdrives
//      gain stages and folds back, creating ghosting + color tearing.
//   6. Demodulate back to YIQ → RGB, with a chroma_phase rotation.
//   7. Mix with previous frame texture (ping-pong feedback) for
//      recursive image accumulation.
//   8. Apply CRT effects: scanline gap mask, phosphor RGB-triad mask,
//      bloom on bright pixels, mild Gaussian-ish blur for "soft pixels".
//
// Pure-math helpers (rgbToYiq / yiqToRgb / wavefold) are unit-tested.
// The shader is the only renderer; it ports the same math to GLSL.
//
// Field interlace:
//   The visual model: each 60Hz tick draws ONE field (odd or even
//   scanlines). The shader takes a uFieldParity uniform (0 or 1) and
//   shifts the scanline mask phase by half a line. At rest this looks
//   like a single 240p frame; under hsync_loss the two fields decouple
//   and "tear" against each other — same as a real CRT losing vlock.
//
// Attribution: the YIQ matrix + 3.579545 MHz NTSC subcarrier constant
// are public-domain physics. Algorithm shape inspired by LMP88959's
// MIT-licensed NTSC-CRT (https://github.com/LMP88959/NTSC-CRT) and the
// classic Blargg ntsc filter (MIT, ~2003), but no code copied — both
// referenced for the chroma demod approach (sin/cos at carrier
// frequency, then low-pass on Y).
//
// Inputs:
//   in (video): RGB input.
//   hsync_drift_cv / hsync_loss_cv / vsync_drift_cv (cv, linear, paramTarget=…):
//     per-axis sync-timing CV.
//   chroma_phase_cv / chroma_instability_cv (cv, linear, paramTarget=…): chroma CV.
//   feedback_gain_cv / feedback_delay_cv (cv, linear, paramTarget=…): AVEmod feedback loop CV.
//   wavefold_cv (cv, linear, paramTarget=wavefold): displaces in-line wavefolder amount.
//   scan_wobble_cv (cv, linear, paramTarget=scan_wobble): displaces scan-line wobble.
//   bloom_cv / noise_cv (cv, linear, paramTarget=…): CRT post CV.
//   master_gain_cv (cv, linear, paramTarget=master_gain): displaces master gain.
//   mirror_x_gate / mirror_y_gate (cv, paramTarget=mirror{X,Y}Gate): rising edge toggles mirror.
//
// Outputs:
//   out (video): the rendered CRT field.
//
// Params:
//   hsync_drift / hsync_loss / vsync_drift / scan_wobble / chroma_phase / chroma_instability /
//     feedback_gain / feedback_delay / wavefold / bloom / noise / master_gain / mirrorX / mirrorY /
//     mirrorXGate / mirrorYGate: 12 bending knobs + 4 mirror controls covering timing /
//     chroma / wavefolding / recursion / CRT phosphor. Default ranges/values per the
//     constants below; CV inputs scale around the knob position.

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import { detectEdge, makeEdgeState, type EdgeState } from '$lib/doom/cv-gate-edge';

// ---------- pure helpers (unit-testable) ----------

/** RGB (0..1) -> YIQ (Y in 0..1; I and Q roughly in [-0.6, 0.6]).
 *  Standard NTSC matrix from FCC RS-170A. */
export function rgbToYiq(r: number, g: number, b: number): { y: number; i: number; q: number } {
  const y = 0.299 * r + 0.587 * g + 0.114 * b;
  const i = 0.596 * r - 0.274 * g - 0.322 * b;
  const q = 0.211 * r - 0.523 * g + 0.312 * b;
  return { y, i, q };
}

/** YIQ -> RGB (clamped to 0..1). Inverse of rgbToYiq. */
export function yiqToRgb(y: number, i: number, q: number): { r: number; g: number; b: number } {
  const r = y + 0.956 * i + 0.621 * q;
  const g = y - 0.272 * i - 0.647 * q;
  const b = y - 1.106 * i + 1.703 * q;
  return {
    r: Math.max(0, Math.min(1, r)),
    g: Math.max(0, Math.min(1, g)),
    b: Math.max(0, Math.min(1, b)),
  };
}

/** Wavefolding waveshaper. Standard Buchla-style triangle fold:
 *  for amount > 0, voltages above 1 (or below -1) fold back. At
 *  amount=0 it's identity. Used both on luma (creates ghost edges)
 *  and on the modeled composite waveform (the AVEmod aesthetic). */
export function wavefold(v: number, amount: number): number {
  if (amount <= 0) return v;
  // Scale voltage up by (1 + amount * 3) so even modest amount values
  // push the signal past unity and start folding. Then triangle-fold
  // back into [-1, 1] using the sawtooth-of-sin trick.
  const scaled = v * (1 + amount * 3);
  // Triangle wave from sawtooth: 4*|x/2 - floor(x/2 + 0.5)| - 1 maps
  // sawtooth → triangle. We want the unfolded portion to stay linear,
  // so use a piecewise: identity in [-1,1], fold above.
  const t = ((((scaled + 1) % 4) + 4) % 4) - 1; // map to [-1, 3) then shift
  return t > 1 ? 2 - t : t < -1 ? -2 - t : t;
}

/** Soft-clip via tanh approximation. Used on the final composite
 *  signal voltage to keep wavefolded values from blowing past +/-1
 *  in a way that decodes as white-clipping rather than musical
 *  saturation. */
export function softClip(v: number): number {
  // tanh approximation that's monotonic + smooth + cheap.
  const v2 = v * v;
  return v * (27 + v2) / (27 + 9 * v2);
}

/**
 * Pure MIRROR fold of an output UV — the exact CPU mirror of the shader's
 * `mirrorUv()`. MIRROR X folds the LEFT half over the right (right half =
 * mirror of left); MIRROR Y folds the TOP half over the bottom. With this
 * repo's FBO→card-blit chain the VISUAL TOP corresponds to uv.y>=0.5 (same
 * convention BACKDRAFT verified via e2e), so MIRROR Y KEEPS uv.y>=0.5 and
 * reflects the low half via (1-uv.y) — the visual top mirrors into the
 * bottom. Both on = quadrant fold (kaleidoscope). Idempotent on the kept
 * half. Exported so the unit tests + shader share one fold definition.
 */
export function bentboxMirrorUv(
  u: number,
  v: number,
  mirrorX: boolean,
  mirrorY: boolean,
): { u: number; v: number } {
  return {
    u: mirrorX ? (u < 0.5 ? u : 1 - u) : u,
    v: mirrorY ? (v >= 0.5 ? v : 1 - v) : v,
  };
}

/**
 * Per-instance MIRROR-GATE tracker. A RISING EDGE on the mirror_x_gate /
 * mirror_y_gate CV input FLIPS (toggles) that axis's mirror boolean — so a
 * clock/sequencer can flip the kaleidoscope rhythmically. Hysteresis edge
 * detection (rise>0.6 / fall<0.4), the same convention DOOM + BACKDRAFT use.
 * (Toggle-on-edge, NOT hold-style — see report.)
 */
export interface BentboxMirrorGateState {
  x: EdgeState;
  y: EdgeState;
}

export function makeBentboxMirrorGateState(): BentboxMirrorGateState {
  return { x: makeEdgeState(), y: makeEdgeState() };
}

/** Feed one gate sample to the edge detector; true iff it produced a RISING
 *  edge (caller flips the matching mirror boolean). Mutates `edge` in place. */
export function bentboxMirrorGateTick(edge: EdgeState, sample: number): boolean {
  const ev = detectEdge(edge, sample);
  return ev?.pressed === true;
}

// ---------- shader ----------

// All-in-one fragment shader. Takes the input texture, previous-frame
// feedback texture, and 12 uniforms for the bending params. Outputs
// the final CRT-rendered RGB.
const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform sampler2D uIn;
uniform sampler2D uPrev;
uniform float     uHasInput;
uniform float     uTime;          // seconds, for noise drift
uniform float     uFieldParity;   // 0 or 1 — odd/even field this frame

// Timing
uniform float uHsyncDrift;        // 0..1
uniform float uHsyncLoss;         // 0..1
uniform float uVsyncDrift;        // 0..1
uniform float uScanWobble;        // 0..1

// Chroma
uniform float uChromaPhase;       // -1..+1 (radians/2π scale)
uniform float uChromaInstability; // 0..1

// Feedback / wavefolding
uniform float uFeedbackGain;      // 0..1
uniform float uFeedbackDelay;     // 0..1 (sub-frame: shifts which lines/fields are recirculated)
uniform float uWavefold;          // 0..1

// CRT
uniform float uBloom;             // 0..1
uniform float uNoise;             // 0..1
uniform float uMasterGain;        // 0..2

// MIRROR kaleidoscope fold on the FINAL output coordinate (1 = on).
uniform float uMirrorX;
uniform float uMirrorY;

const float LINES = 240.0;        // 240p effective vertical resolution
const float TWO_PI = 6.2831853;

// Cheap deterministic noise. Not a hash function — good enough for
// per-line jitter that animates with uTime.
float hash11(float n) {
  return fract(sin(n * 78.233) * 43758.5453);
}
float hash21(vec2 p) {
  return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453);
}

vec3 rgb2yiq(vec3 c) {
  return vec3(
    0.299 * c.r + 0.587 * c.g + 0.114 * c.b,
    0.596 * c.r - 0.274 * c.g - 0.322 * c.b,
    0.211 * c.r - 0.523 * c.g + 0.312 * c.b
  );
}
vec3 yiq2rgb(vec3 c) {
  return clamp(vec3(
    c.x + 0.956 * c.y + 0.621 * c.z,
    c.x - 0.272 * c.y - 0.647 * c.z,
    c.x - 1.106 * c.y + 1.703 * c.z
  ), 0.0, 1.0);
}

// Triangle wavefolder applied per-channel to a composite-ish voltage.
float wavefold(float v, float amt) {
  if (amt <= 0.0) return v;
  float s = v * (1.0 + amt * 3.0);
  float t = mod(s + 1.0, 4.0) - 1.0;
  if (t > 1.0) return 2.0 - t;
  if (t < -1.0) return -2.0 - t;
  return t;
}

float softClip(float v) {
  float v2 = v * v;
  return v * (27.0 + v2) / (27.0 + 9.0 * v2);
}

// MIRROR fold on the OUTPUT coordinate. MIRROR X folds the LEFT half over the
// right (keep uv.x<0.5, mirror the right half via 1-uv.x). MIRROR Y folds the
// visual TOP half into the bottom. With this repo's FBO→card-blit chain the
// VISUAL TOP corresponds to uv.y>=0.5 (same convention BACKDRAFT verified via
// e2e), so KEEP uv.y>=0.5 and reflect the low half via (1.0-uv.y). Both =
// kaleidoscope (quadrant fold).
vec2 mirrorUv(vec2 uv) {
  if (uMirrorX > 0.5) uv.x = uv.x < 0.5 ? uv.x : (1.0 - uv.x);
  if (uMirrorY > 0.5) uv.y = uv.y >= 0.5 ? uv.y : (1.0 - uv.y);
  return uv;
}

void main() {
  if (uHasInput < 0.5) {
    // Idle pattern when nothing is patched in: a dim sweeping color
    // bar field so the user sees BENTBOX is alive. Matches VIDEOOUT's
    // pattern aesthetic.
    float v = vUv.y * 0.05;
    outColor = vec4(0.04, 0.06, 0.10 + v, 1.0);
    return;
  }

  // MIRROR kaleidoscope fold on the FINAL output coordinate — the whole CRT
  // pipeline below renders in this folded space so the DISPLAYED image is
  // mirrored. Identity when both mirrors are off (default).
  vec2 uv = mirrorUv(vUv);

  // ---- Snap to scanline ----
  // 240p effective vertical resolution. Round uv.y down to the
  // nearest scanline center so subsequent per-line distortions all
  // share the same line index.
  float lineIdx = floor(uv.y * LINES);
  float lineY = (lineIdx + 0.5) / LINES;

  // ---- Per-line horizontal sync drift ----
  // The signal source is fine; the CRT's beam-position-vs-time tracking
  // wanders. Each scanline starts at a slightly different X. Combined
  // hsync_drift (high-freq, per-line) + scan_wobble (low-freq, swept).
  float driftRand = (hash11(lineIdx + floor(uTime * 12.0)) - 0.5) * 2.0;
  float hWobble = sin(lineIdx * 0.21 + uTime * 1.7) * uScanWobble * 0.06;
  float hOffset = driftRand * uHsyncDrift * 0.12 + hWobble;

  // ---- Hsync loss: random scanlines lose lock entirely, displacing
  // far. Acts as discrete tears rather than smooth drift. ----
  float lossRoll = hash11(lineIdx * 1.913 + floor(uTime * 3.7));
  if (lossRoll < uHsyncLoss * 0.18) {
    hOffset += (hash11(lineIdx * 7.91 + uTime) - 0.5) * 0.6;
  }

  // ---- Vsync drift: vertical scroll over time ----
  float vOff = sin(uTime * 0.7) * uVsyncDrift * 0.4
             + (uTime * uVsyncDrift * 0.05);
  // Sample the input straight through in vUv space so upstream video
  // passes through upright. (A 1.0-minus-lineY term used to live here to
  // cancel the BentboxCard 2D-blit Y-flip; that card flip has been
  // removed -- drawImage from a WebGL canvas is already upright -- so the
  // CRT must NOT flip its input or it would render upside down. The
  // vsync-drift vertical scroll effect is preserved via vOff.) Internal
  // FBO state (uPrev / scanline mask) is unaffected -- it is all in vUv
  // space.
  vec2 sampleUv = vec2(fract(uv.x + hOffset), fract(lineY - vOff));

  // ---- Sample input ----
  vec3 srcRgb = texture(uIn, sampleUv).rgb;

  // ---- Convert to YIQ (NTSC analog colorspace) ----
  vec3 yiq = rgb2yiq(srcRgb);

  // ---- Chroma phase rotation: hue shift in IQ plane.
  // Constant rotation (chroma_phase) + per-line noise (instability). ----
  float phaseNoise = (hash11(lineIdx * 2.31 + uTime * 0.9) - 0.5) * uChromaInstability;
  float ang = (uChromaPhase + phaseNoise) * TWO_PI;
  float ca = cos(ang);
  float sa = sin(ang);
  vec2 iq = vec2(yiq.y * ca - yiq.z * sa, yiq.y * sa + yiq.z * ca);
  yiq.y = iq.x;
  yiq.z = iq.y;

  // ---- Composite "voltage" = Y + chroma carrier (modeled as scalar).
  // Wavefolding operates on this composite voltage — that's the AVEmod
  // signature: overdriving the signal stage folds the wave back,
  // creating harmonic-rich ghost edges that decode as color tearing. ----
  float comp = yiq.x + (iq.x + iq.y) * 0.5;
  comp = wavefold(comp, uWavefold);
  comp = softClip(comp * uMasterGain);

  // Reconstruct Y by subtracting the (un-folded) chroma estimate. The
  // missing high-frequency content from wavefolding leaks INTO Y, which
  // is the desired "white smear" effect. We blend old yiq.x with comp
  // proportionally to wavefold so the effect ramps in cleanly.
  yiq.x = mix(yiq.x, comp - (iq.x + iq.y) * 0.5, uWavefold * 0.7 + uMasterGain * 0.1);

  vec3 decoded = yiq2rgb(yiq);

  // ---- Feedback: blend previous frame.
  // Delay shifts the sampling Y position so larger delay values pull
  // from previous scanlines, creating line-level vs field-level
  // recursion (the analog feedback is "alive" because the delay isn't
  // exactly one frame). ----
  vec2 prevUv = vec2(sampleUv.x, fract(sampleUv.y + uFeedbackDelay * 0.04 - 0.02));
  vec3 prev = texture(uPrev, prevUv).rgb;
  decoded = mix(decoded, max(decoded, prev), uFeedbackGain);

  // ---- CRT bloom on bright pixels (cheap luma-weighted boost) ----
  if (uBloom > 0.0) {
    float luma = dot(decoded, vec3(0.299, 0.587, 0.114));
    float bloomBoost = smoothstep(0.6, 1.0, luma) * uBloom * 0.5;
    decoded += bloomBoost;
  }

  // ---- Scanline gap mask (240p look). Field parity offsets the gap
  // by half a line so interlaced fields don't both darken the same
  // pixels. ----
  float lineFrac = fract(uv.y * LINES + uFieldParity * 0.5);
  float scanDark = 0.4 + 0.6 * smoothstep(0.0, 0.4, lineFrac) *
                                  smoothstep(1.0, 0.6, lineFrac);
  decoded *= scanDark;

  // ---- Phosphor RGB-triad mask. Every 3rd subpixel column favors a
  // primary, giving the soft-pixel CRT triad look at high resolutions. ----
  float col = floor(uv.x * 240.0 * 3.0);
  float phase = mod(col, 3.0);
  vec3 mask = vec3(
    phase < 0.5 ? 1.15 : 0.85,
    phase >= 0.5 && phase < 1.5 ? 1.15 : 0.85,
    phase >= 1.5 ? 1.15 : 0.85
  );
  decoded *= mask;

  // ---- RF/film grain noise added LAST so it isn't soaked by the
  // feedback path (otherwise noise self-reinforces into a haze). ----
  if (uNoise > 0.0) {
    float n = hash21(uv * vec2(740.0, 421.0) + uTime) - 0.5;
    decoded += vec3(n) * uNoise * 0.18;
  }

  outColor = vec4(clamp(decoded, 0.0, 1.0), 1.0);
}`;

// ---------- module def ----------

interface BentboxParams {
  hsync_drift: number;
  hsync_loss: number;
  vsync_drift: number;
  chroma_phase: number;
  chroma_instability: number;
  feedback_gain: number;
  feedback_delay: number;
  wavefold: number;
  scan_wobble: number;
  bloom: number;
  noise: number;
  master_gain: number;
  // MIRROR kaleidoscope fold (0/1). Buttons toggle these; a rising edge on
  // the matching gate input also FLIPS them. Default off (identity).
  mirrorX: number;
  mirrorY: number;
  // Synthetic gate params the mirror_x_gate / mirror_y_gate CV bridge writes
  // (raw 0..1 swing). Hidden — no card knob; the module edge-detects a rising
  // edge to FLIP mirrorX / mirrorY.
  mirrorXGate: number;
  mirrorYGate: number;
}

const DEFAULTS: BentboxParams = {
  hsync_drift: 0,
  hsync_loss: 0,
  vsync_drift: 0,
  chroma_phase: 0,
  chroma_instability: 0,
  feedback_gain: 0,
  feedback_delay: 0,
  wavefold: 0,
  scan_wobble: 0,
  bloom: 0.4,        // mild glow even at rest — CRTs always have some
  noise: 0.05,       // tiny baseline grain
  master_gain: 1,
  // Mirror fold OFF by default → identity output (unchanged behaviour).
  mirrorX: 0,
  mirrorY: 0,
  mirrorXGate: 0,
  mirrorYGate: 0,
};

export const bentboxDef: VideoModuleDef = {
  type: 'bentbox',
  // DEPRECATED (2026-12-25): VIRTUAL CRT replaces this module. It stays loadable
  // so old racks still open, and sits in the menu's Deprecated group.
  palette: { top: 'Deprecated', sub: 'Deprecated' },
  domain: 'video',
  label: 'bentbox',
  category: 'output',
  inputs: [
    { id: 'in',                   type: 'video' },
    { id: 'hsync_drift_cv',       type: 'cv', paramTarget: 'hsync_drift',        cvScale: { mode: 'linear' } },
    { id: 'hsync_loss_cv',        type: 'cv', paramTarget: 'hsync_loss',         cvScale: { mode: 'linear' } },
    { id: 'vsync_drift_cv',       type: 'cv', paramTarget: 'vsync_drift',        cvScale: { mode: 'linear' } },
    { id: 'chroma_phase_cv',      type: 'cv', paramTarget: 'chroma_phase',       cvScale: { mode: 'linear' } },
    { id: 'chroma_instability_cv',type: 'cv', paramTarget: 'chroma_instability', cvScale: { mode: 'linear' } },
    { id: 'feedback_gain_cv',     type: 'cv', paramTarget: 'feedback_gain',      cvScale: { mode: 'linear' } },
    { id: 'feedback_delay_cv',    type: 'cv', paramTarget: 'feedback_delay',     cvScale: { mode: 'linear' } },
    { id: 'wavefold_cv',          type: 'cv', paramTarget: 'wavefold',           cvScale: { mode: 'linear' } },
    { id: 'scan_wobble_cv',       type: 'cv', paramTarget: 'scan_wobble',        cvScale: { mode: 'linear' } },
    { id: 'bloom_cv',             type: 'cv', paramTarget: 'bloom',              cvScale: { mode: 'linear' } },
    { id: 'noise_cv',             type: 'cv', paramTarget: 'noise',              cvScale: { mode: 'linear' } },
    { id: 'master_gain_cv',       type: 'cv', paramTarget: 'master_gain',        cvScale: { mode: 'linear' } },
    // MIRROR gate inputs — gate/clock style (NO cvScale => raw passthrough).
    // A RISING edge FLIPS (toggles) the matching mirror axis, so a clock can
    // flip the kaleidoscope rhythmically. The module edge-detects them.
    { id: 'mirror_x_gate',        type: 'cv', paramTarget: 'mirrorXGate' },
    { id: 'mirror_y_gate',        type: 'cv', paramTarget: 'mirrorYGate' },
  ],
  outputs: [
    // Chainable pass-through of the bent CRT image, so users can stack
    // BENTBOX → another video processor (FEEDBACK, VDELAY, etc.).
    { id: 'out', type: 'video' },
  ],
  params: [
    { id: 'hsync_drift',        label: 'HS Drift',  defaultValue: DEFAULTS.hsync_drift,        min: 0,  max: 1, curve: 'linear' },
    { id: 'hsync_loss',         label: 'HS Loss',   defaultValue: DEFAULTS.hsync_loss,         min: 0,  max: 1, curve: 'linear' },
    { id: 'vsync_drift',        label: 'VS Drift',  defaultValue: DEFAULTS.vsync_drift,        min: 0,  max: 1, curve: 'linear' },
    { id: 'scan_wobble',        label: 'Wobble',    defaultValue: DEFAULTS.scan_wobble,        min: 0,  max: 1, curve: 'linear' },
    { id: 'chroma_phase',       label: 'Hue',       defaultValue: DEFAULTS.chroma_phase,       min: -1, max: 1, curve: 'linear' },
    { id: 'chroma_instability', label: 'Shimmer',   defaultValue: DEFAULTS.chroma_instability, min: 0,  max: 1, curve: 'linear' },
    { id: 'feedback_gain',      label: 'Feedback',  defaultValue: DEFAULTS.feedback_gain,      min: 0,  max: 1, curve: 'linear' },
    { id: 'feedback_delay',     label: 'Delay',     defaultValue: DEFAULTS.feedback_delay,     min: 0,  max: 1, curve: 'linear' },
    // id stays 'wavefold' (persisted patches + the wavefold_cv edge), but the
    // USER-FACING label is 'Solarize': a triangle wavefold of the composite
    // voltage reads on screen as tonal reversal/solarization, which is what the
    // operator actually sees — 'wavefold' is the audio-synth mechanism, not the
    // visible effect.
    { id: 'wavefold',           label: 'Solarize',  defaultValue: DEFAULTS.wavefold,           min: 0,  max: 1, curve: 'linear' },
    { id: 'bloom',              label: 'Bloom',     defaultValue: DEFAULTS.bloom,              min: 0,  max: 1, curve: 'linear' },
    { id: 'noise',              label: 'Noise',     defaultValue: DEFAULTS.noise,              min: 0,  max: 1, curve: 'linear' },
    { id: 'master_gain',        label: 'Gain',      defaultValue: DEFAULTS.master_gain,        min: 0,  max: 2, curve: 'linear' },
    // MIRROR kaleidoscope toggles (0/1). Buttons on the card set these; the
    // gate inputs flip them on a rising edge. Default off.
    //
    // ⚠ `curve: 'discrete'` IS THE CORRECTION, NOT THE ORIGINAL. Both were
    // declared `linear` while `mirrorUv` hard-thresholds them
    // (`mirrorX ? … : …` on a `>= 0.5` reduction at :659-660), so `linear` was
    // always a lie about a two-state value. It went unnoticed because the CARD
    // renders them as BUTTONS — the def-vs-card divergence class — and a
    // def-driven face would have painted TWO CONTINUOUS ROTARIES over a switch.
    // `looksLikeToggle` keys on exactly this shape (`discrete 0..1 → true`,
    // `linear 0..1 → false`), so the declaration is what decides the primitive.
    // Identical to the `cloudseed` stage-enable precedent and to the sibling
    // `b3ntb0x`, which corrected the same two ids when its own face landed.
    //
    // ⚠ PIXEL-NEUTRAL BY CONSTRUCTION, and that is a claim about the THRESHOLD
    // rather than about care: the shader compares `>= 0.5` either way, so every
    // value a card, a face, an automation lane or a persisted patch could
    // already hold still lands on the same side of it. Narrowing what is
    // WRITABLE cannot move a pixel when the READ is a threshold.
    //
    // ⚠ AND IT COSTS A REAL-GPU RE-ATTEST — MEASURED, not assumed. `params` is
    // NOT in `HASH_TRANSPARENT_PROPS`, so this two-word edit moves the WebGL
    // content hash while the `noUserControl` block below does not. That A/B is
    // the instrument's own negative control and both halves are recorded.
    { id: 'mirrorX',            label: 'Mirror X',  defaultValue: DEFAULTS.mirrorX,            min: 0,  max: 1, curve: 'discrete' },
    { id: 'mirrorY',            label: 'Mirror Y',  defaultValue: DEFAULTS.mirrorY,            min: 0,  max: 1, curve: 'discrete' },
    // Synthetic gate params the mirror_x_gate / mirror_y_gate bridge writes —
    // hidden (no card knob); the module edge-detects a rising edge to FLIP.
    { id: 'mirrorXGate',        label: 'Mir X Gate', defaultValue: DEFAULTS.mirrorXGate,       min: 0, max: 1, curve: 'linear' },
    { id: 'mirrorYGate',        label: 'Mir Y Gate', defaultValue: DEFAULTS.mirrorYGate,       min: 0, max: 1, curve: 'linear' },
  ],

  // #1726 — the two SYNTHETIC params. Neither is a control: each exists so the
  // `mirror_*_gate` CV bridge has somewhere to write a raw gate swing that the
  // module edge-detects into a mirror TOGGLE. The def has called them "hidden
  // (no card knob)" since it was written; `module-face-lint` has no skip-list
  // and `ModuleFace` has no `hidden` field, so without this a face would paint
  // a continuous rotary over a voltage nobody sets by hand — right beside the
  // MIRROR X / MIRROR Y toggles they drive. Two controls that look like four,
  // with the two fakes indistinguishable from the real pair.
  //
  // Hash-transparent (`HASH_TRANSPARENT_PROPS`), so declaring this costs no
  // re-attest — MEASURED on this branch, not assumed: the content hash is
  // 0a711a14… both before and after this block. That is the negative control
  // for the `curve` correction below, which DOES move it.
  //
  // The sibling `b3ntb0x` declares the identical pair for the identical reason;
  // it also declares a third entry for a `freeze` param, and ⚠ THIS MODULE
  // DELIBERATELY HAS NO SUCH PARAM — see the FREEZE note on the face below.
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
  ],

  docs: {
    blurb: 'Earlier bent TV signal effect, replaced by Virtual CRT',
    explanation: "A virtual CRT driven by a hand-bent analog composite line. The patched RGB image is resampled to a 240-line raster, converted to NTSC YIQ, given a modeled chroma-subcarrier phase, run through a triangle wavefolder + soft-clip on the composite \"voltage\", decoded back to RGB, blended with the previous frame (ping-pong feedback, max-blend trails), then painted through a CRT phosphor pipeline: scanline-gap mask (with odd/even field parity), RGB-triad subpixel mask, luma bloom, and RF grain. The result is timing-domain glitch (sync tearing, hue shimmer, ghosting, solarization) rather than pixel mosh. With nothing patched into IN it shows a dim blue idle field so you can see it is alive. Card layout: a resizable 4:3-letterboxed CRT screen over a 4x3 knob grid (timing / chroma+gain / feedback+destruction rows) plus two MIRROR toggle buttons. The image is always letterboxed at the live engine aspect (4:3 by default) and never stretched; the screen has DOM-only chrome (right-click for fullscreen, full-frame in-app expand, and present-on-second-display); OUT is a chainable video pass-through so you can stack BENTBOX into another video processor.",
    inputs: {
      in: "Video input — the RGB image bent through the CRT/NTSC pipeline. Unpatched, the screen shows a dim blue idle field.",
      hsync_drift_cv: "CV (linear) modulates HS Drift — adds high-frequency per-scanline random horizontal jitter.",
      hsync_loss_cv: "CV (linear) modulates HS Loss — raises the chance a scanline loses lock entirely and tears far sideways.",
      vsync_drift_cv: "CV (linear) modulates VS Drift — the vertical roll/scroll speed of the picture over time.",
      chroma_phase_cv: "CV (linear) modulates Hue — rotates the whole image's color in the YIQ plane (bipolar).",
      chroma_instability_cv: "CV (linear) modulates Shimmer — per-line random chroma-phase wobble for unstable, shimmering color.",
      feedback_gain_cv: "CV (linear) modulates Feedback — how much of the previous frame is mixed back in (recursive trails).",
      feedback_delay_cv: "CV (linear) modulates Delay — the sub-frame line offset of the feedback tap, between line- and field-level recursion.",
      wavefold_cv: "CV (linear) modulates Solarize — the triangle-wavefold amount on the composite voltage (tonal reversal / ghost edges).",
      scan_wobble_cv: "CV (linear) modulates Wobble — the slow, swept low-frequency horizontal scanline waviness.",
      bloom_cv: "CV (linear) modulates Bloom — the brightness threshold glow on bright pixels.",
      noise_cv: "CV (linear) modulates Noise — the RF/film grain added at the end of the chain.",
      master_gain_cv: "CV (linear) modulates Gain — the composite signal level driving wavefold/soft-clip (overdrive into white smear).",
      mirror_x_gate: "Gate input (edge / trigger): a rising edge TOGGLES Mirror X on/off. Reads as a rising edge, not a held level — a clock can flip the kaleidoscope rhythmically (hysteresis rise>0.6 / fall<0.4).",
      mirror_y_gate: "Gate input (edge / trigger): a rising edge TOGGLES Mirror Y on/off. Edge-triggered (hysteresis rise>0.6 / fall<0.4), not level-held.",
    },
    outputs: {
      out: "Video output — the rendered bent CRT field (after mirror fold, NTSC bend, feedback and phosphor pass), chainable into another video processor.",
    },
    controls: {
      hsync_drift: "HS Drift (0..1) — high-frequency per-scanline random horizontal jitter; the beam wanders line to line.",
      hsync_loss: "HS Loss (0..1) — probability a scanline drops lock and tears hard sideways as a discrete glitch.",
      vsync_drift: "VS Drift (0..1) — vertical roll/scroll of the whole picture, like a CRT losing vertical hold.",
      scan_wobble: "Wobble (0..1) — slow, swept low-frequency horizontal waviness across the scanlines.",
      chroma_phase: "Hue (-1..1) — constant rotation of color in the NTSC YIQ plane; a global hue shift (bipolar).",
      chroma_instability: "Shimmer (0..1) — per-line random chroma-phase noise for unstable, shimmering color.",
      feedback_gain: "Feedback (0..1) — amount of the previous frame blended back in (max-blend) for recursive image trails.",
      feedback_delay: "Delay (0..1) — sub-frame Y offset of the feedback tap, sliding between line-level and field-level recursion.",
      wavefold: "Solarize (0..1; param id 'wavefold') — triangle wavefold of the composite voltage; reads on screen as tonal reversal/solarization and color tearing.",
      bloom: "Bloom (0..1, default 0.4) — luma-weighted glow boost on bright pixels; CRTs always have some glow even at rest.",
      noise: "Noise (0..1, default 0.05) — RF/film grain added last so it doesn't self-reinforce through the feedback path.",
      master_gain: "Gain (0..2, default 1) — composite signal level into the wavefold/soft-clip stage; higher overdrives into white smear.",
      mirrorX: "Mirror X (0/1, default off; MIRROR X button) — kaleidoscope fold of the left half over the right. Also toggled by a rising edge on mirror_x_gate.",
      mirrorY: "Mirror Y (0/1, default off; MIRROR Y button) — kaleidoscope fold of the top half over the bottom (both on = quadrant fold). Also toggled by a rising edge on mirror_y_gate.",
      mirrorXGate: "Hidden synthetic gate param written by the mirror_x_gate CV bridge (raw 0..1). No knob; the module edge-detects its rising edge to flip Mirror X.",
      mirrorYGate: "Hidden synthetic gate param written by the mirror_y_gate CV bridge (raw 0..1). No knob; the module edge-detects its rising edge to flip Mirror Y.",
    },
  },

  // ── THE FACEPLATE (queue Q24) ─────────────────────────────────────────────
  //
  // WHAT IT IS FOR. BENTBOX is a VIRTUAL CRT fed a hand-bent composite line.
  // The picture is resampled to a 240-line raster, encoded to NTSC YIQ, abused
  // as a "voltage" (wavefold → soft-clip), decoded back, blended with the
  // previous frame, and finally painted through a phosphor pipeline. So the
  // verb is not "pick a look" — it is BREAK THE SIGNAL AND WATCH THE SET TRY TO
  // HOLD LOCK, and the face is organised as that path, one page per stage.
  //
  // ⚠ IT IS NOT "b3ntb0x WITH FEWER KNOBS", and the pages are where that shows.
  // The two modules share exactly FOUR param ids (`mirrorX`, `mirrorY` and
  // their two gates) and nothing else; `b3ntb0x.ts:51` says outright that
  // NOTHING is imported from here. Its pages are a BEND CIRCUIT with four patch
  // points; these are a BROADCAST CHAIN. Only the MIRROR page is legitimately
  // the same idea, and it is the only one whose controls are the same controls.
  //
  // ⚠ AND THE TWO IDENTICALLY-LABELLED "Hue" DIALS ARE NOT INTERCHANGEABLE —
  // measured, because it is the sharpest reason the family cannot share one
  // spec sentence. Here `ang = (uChromaPhase + phaseNoise) * TWO_PI` over
  // `chroma_phase ∈ [-1, 1]`, so the dial spans a FULL TURN: 0.5 is 180° (the
  // real maximum hue shift) and BOTH ENDS return to the centre's colour
  // (±1.0 → ±360°, cos = 1.0). b3ntb0x's `hue` tops out at 0.9π = 162° and
  // never wraps. Same word, opposite geometry.
  //
  // ── RANKING, AND WHAT IT DESCENDS FROM ────────────────────────────────────
  //
  // Every destructive control ships at ZERO (only `bloom` 0.4 and `noise` 0.05
  // are non-zero, and both are "a CRT always has some"), so nothing here is
  // ranked by what moves at spawn — an effect is inert until you bend it. The
  // rank instead follows the module's OWN stated outcome list, in its own docs:
  // *"timing-domain glitch (sync tearing, hue shimmer, ghosting, solarization)
  // rather than pixel mosh."*
  //
  //   1 `hsync_loss`    the tear — whole scanlines lose lock and displace far.
  //                     First-named outcome and the most decisive single dial.
  //   2 `feedback_gain` the ghost — max-blend recursion against the last frame.
  //   3 `wavefold`      the solarize, and the DOMINANT composite term: it
  //                     carries 0.7 of the luma blend weight against
  //                     master_gain's 0.1 (`:343`).
  //   4 `master_gain`   the DRIVE. It acts twice — `softClip(comp * gain)` at
  //                     :337 and that 0.1 blend term at :343.
  //
  // ⚠ ONE CORRECTION TO THE QUEUE SPEC, MEASURED. It records that
  // `master_gain = 0` "discards the whole composite stage", unconditionally.
  // The blend weight is `uWavefold * 0.7 + uMasterGain * 0.1`, so that is true
  // ONLY while `wavefold` is also 0 — which it is at the shipped defaults, and
  // is not once SOLARIZE is engaged. At `wavefold = 0.5, master_gain = 0` the
  // weight is 0.35 and the picture blends toward a zero-composite term, i.e. a
  // DIFFERENT picture rather than a bypass. Both statements matter: at factory
  // settings Gain-to-zero really is the cleanest image the module can make.
  //
  // ⚠ `order` AND `pages` DISAGREE ON PURPOSE, as always: `order` ranks by
  // PRIORITY for the tiers that show a subset; `pages` follows the SIGNAL PATH
  // for the tier that shows everything. Rank 1 therefore sits in band 1 here
  // only by coincidence of the chain starting at sync.
  //
  // NOT CONTROL-HEAVY: six honest stages against `DOCK_TAB_MIN_BANDS = 7`, so
  // stacked bands and no rail. Per the 2026-08-18 ruling the pages are NOT
  // padded to reach it — the seventh stage does not exist.
  //
  // NO READOUTS, NO SIDEBAR, NO HERO — the 2026-08-19 rulings deleted the
  // fields. See the FACE-READOUT note below for the two findings that lost
  // their surface, recorded rather than quietly dropped.
  //
  // ⚠ FREEZE: THIS MODULE NEEDS NO `freeze` PARAM, AND THAT IS A MEASURED
  // DIFFERENCE FROM ITS SIBLING rather than an oversight. `b3ntb0x` declares
  // one because it animates by construction (subcarrier phase and sync wobble
  // both advance with uTime, and CRT persistence feeds the previous frame
  // back), so its capture can never settle. BENTBOX returns EARLY when nothing
  // is patched — `if (uHasInput < 0.5)` at :266 outputs
  // `vec4(0.04, 0.06, 0.10 + vUv.y * 0.05, 1.0)`, a pure function of `vUv` with
  // NO time term — and the face VRT scene spawns exactly one node with nothing
  // patched. The surface is therefore a STATIC gradient, identical frame to
  // frame by construction. Adding a param would be a `params` edit on a def in
  // the WebGL attest basis (an owner-machine re-attest) to buy an assertion
  // that already holds. ⚠ What would change the answer: patching anything into
  // IN, at which point every uTime term above comes alive.
  face: {
    // The SCREEN switch AND the four display affordances that live only on
    // `BentboxCard.svelte` — fullscreen, full-frame, present-on-second-display
    // and the resize handle. Promotion stops that card rendering on both
    // surfaces, so without this extension they are deleted by the very change
    // meant to preserve them (#1928 / #1935).
    extension: 'bentbox',
    glyph: 'none',
    order: [
      'hsync_loss', 'feedback_gain', 'wavefold', 'master_gain',
      'chroma_phase', 'chroma_instability',
      'hsync_drift', 'vsync_drift', 'scan_wobble',
      'feedback_delay', 'bloom', 'noise',
      'mirrorX', 'mirrorY',
    ],
    pages: [
      // 1 — THE TIMEBASE. Everything that happens before a pixel has a colour:
      // where each line starts and whether it holds lock at all.
      {
        id: 'sync',
        label: 'sync',
        hint: 'where each scanline starts, and whether it holds lock at all',
        controls: ['hsync_drift', 'hsync_loss', 'vsync_drift', 'scan_wobble'],
      },
      // 2 — THE SUBCARRIER. Colour is a phase relationship in NTSC, so both of
      // these are the same quantity: one static, one wandering.
      {
        id: 'chroma',
        label: 'chroma',
        hint: 'colour is a phase angle on the subcarrier — hold it, or let it wander',
        controls: ['chroma_phase', 'chroma_instability'],
      },
      // 3 — THE BEND. The composite voltage itself: folded, then driven into
      // the soft clipper.
      {
        id: 'bend',
        label: 'bend',
        hint: 'the composite voltage folded and driven into the clipper',
        controls: ['wavefold', 'master_gain'],
      },
      // 4 — THE RECURSION. A max-blend against the previous frame, offset by a
      // sub-frame delay so the trails are "alive".
      {
        id: 'feedback',
        label: 'feedback',
        hint: 'max-blend recursion against the last frame',
        controls: ['feedback_gain', 'feedback_delay'],
      },
      // 5 — THE PHOSPHOR. What the tube adds after the signal is decoded.
      {
        id: 'crt',
        label: 'crt',
        hint: 'what the tube adds once the signal is decoded',
        controls: ['bloom', 'noise'],
      },
      // 6 — THE FOLD, applied to the FINAL output coordinate, so the whole
      // pipeline above renders inside it.
      {
        id: 'mirror',
        label: 'mirror',
        hint: 'a kaleidoscope fold of the finished picture',
        controls: ['mirrorX', 'mirrorY'],
      },
    ],
  },

  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const program = ctx.compileFragment(FRAG_SRC);

    // Uniform locations cached up front.
    const uIn          = gl.getUniformLocation(program, 'uIn');
    const uPrev        = gl.getUniformLocation(program, 'uPrev');
    const uHasInput    = gl.getUniformLocation(program, 'uHasInput');
    const uTime        = gl.getUniformLocation(program, 'uTime');
    const uFieldParity = gl.getUniformLocation(program, 'uFieldParity');

    const uHsyncDrift        = gl.getUniformLocation(program, 'uHsyncDrift');
    const uHsyncLoss         = gl.getUniformLocation(program, 'uHsyncLoss');
    const uVsyncDrift        = gl.getUniformLocation(program, 'uVsyncDrift');
    const uScanWobble        = gl.getUniformLocation(program, 'uScanWobble');
    const uChromaPhase       = gl.getUniformLocation(program, 'uChromaPhase');
    const uChromaInstability = gl.getUniformLocation(program, 'uChromaInstability');
    const uFeedbackGain      = gl.getUniformLocation(program, 'uFeedbackGain');
    const uFeedbackDelay     = gl.getUniformLocation(program, 'uFeedbackDelay');
    const uWavefold          = gl.getUniformLocation(program, 'uWavefold');
    const uBloom             = gl.getUniformLocation(program, 'uBloom');
    const uNoise             = gl.getUniformLocation(program, 'uNoise');
    const uMasterGain        = gl.getUniformLocation(program, 'uMasterGain');
    const uMirrorX           = gl.getUniformLocation(program, 'uMirrorX');
    const uMirrorY           = gl.getUniformLocation(program, 'uMirrorY');

    // Ping-pong FBOs for frame feedback. Each draw writes to the
    // "back" buffer, sampling the "front" as uPrev, then swaps. The
    // surface.texture pointer is updated at the end of draw() so
    // downstream modules sample the just-written frame.
    const fboA = ctx.createFbo();
    const fboB = ctx.createFbo();
    let frontIsA = true; // which FBO will be SAMPLED on the next draw

    // Tiny black sentinel for the cold-start case (avoids feedback
    // loops binding our own output as input).
    const emptyTex = gl.createTexture();
    if (!emptyTex) throw new Error('BENTBOX: createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

    const params: BentboxParams = { ...DEFAULTS, ...(node.params as Partial<BentboxParams>) };
    let framesElapsed = 0;
    // MIRROR gate edge trackers — a rising edge on either gate FLIPS the
    // matching mirror boolean (toggle-on-edge; see report for the hold-style
    // alternative). The bridge writes the raw gate sample each frame while
    // patched, so an unpatched gate never fires.
    const mirrorGate = makeBentboxMirrorGateState();
    const startWallMs = (typeof performance !== 'undefined' ? performance.now() : Date.now());

    const surface: VideoNodeSurface = {
      // surface.texture must be live — point it at whichever FBO holds
      // the most-recently-drawn frame. We update this AFTER draw().
      get fbo() { return frontIsA ? fboA.fbo : fboB.fbo; },
      get texture() { return frontIsA ? fboA.texture : fboB.texture; },
      draw(frame) {
        const g = frame.gl;
        const inputTex = frame.getInputTexture(node.id, 'in');

        // Read the front buffer (last frame's output) as uPrev, write
        // into the back buffer. Cold-start binds the empty sentinel.
        const writeTarget = frontIsA ? fboB : fboA;
        const prevTex = framesElapsed > 0 ? (frontIsA ? fboA.texture : fboB.texture) : emptyTex;

        // MIRROR gates: a rising edge on either gate FLIPS the matching mirror
        // boolean. Mutating `params` means the card button reflects the new
        // (gate-toggled) state.
        if (bentboxMirrorGateTick(mirrorGate.x, params.mirrorXGate)) {
          params.mirrorX = params.mirrorX >= 0.5 ? 0 : 1;
        }
        if (bentboxMirrorGateTick(mirrorGate.y, params.mirrorYGate)) {
          params.mirrorY = params.mirrorY >= 0.5 ? 0 : 1;
        }

        g.bindFramebuffer(g.FRAMEBUFFER, writeTarget.fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(program);

        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, inputTex ?? emptyTex);
        g.uniform1i(uIn, 0);

        g.activeTexture(g.TEXTURE1);
        g.bindTexture(g.TEXTURE_2D, prevTex);
        g.uniform1i(uPrev, 1);

        g.uniform1f(uHasInput, inputTex ? 1.0 : 0.0);
        // Noise/scan-drift clock. Normally wall-clock-relative; a TEST-ONLY seam
        // (`globalThis.__bentboxFreezeTime`, flag-gated, zero production impact —
        // parallels b3ntb0x's __b3ntb0xFreezeTimeSec / the engine
        // __videoEngineFreezeTime) pins it to a constant so the deterministic
        // render-smoke gets an IDENTICAL uTime on every step. Without this the
        // shader's performance.now()-based noise/drift makes the frozen frame
        // irreproducible.
        const frozenT = (globalThis as { __bentboxFreezeTime?: number }).__bentboxFreezeTime;
        const tSec = typeof frozenT === 'number'
          ? frozenT
          : ((typeof performance !== 'undefined' ? performance.now() : Date.now()) - startWallMs) / 1000;
        g.uniform1f(uTime, tSec);
        g.uniform1f(uFieldParity, framesElapsed & 1 ? 1.0 : 0.0);

        const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
        const clampSym = (v: number) => Math.max(-1, Math.min(1, v));
        g.uniform1f(uHsyncDrift,        clamp01(params.hsync_drift));
        g.uniform1f(uHsyncLoss,         clamp01(params.hsync_loss));
        g.uniform1f(uVsyncDrift,        clamp01(params.vsync_drift));
        g.uniform1f(uScanWobble,        clamp01(params.scan_wobble));
        g.uniform1f(uChromaPhase,       clampSym(params.chroma_phase));
        g.uniform1f(uChromaInstability, clamp01(params.chroma_instability));
        g.uniform1f(uFeedbackGain,      clamp01(params.feedback_gain));
        g.uniform1f(uFeedbackDelay,     clamp01(params.feedback_delay));
        g.uniform1f(uWavefold,          clamp01(params.wavefold));
        g.uniform1f(uBloom,             clamp01(params.bloom));
        g.uniform1f(uNoise,             clamp01(params.noise));
        g.uniform1f(uMasterGain,        Math.max(0, Math.min(2, params.master_gain)));
        // MIRROR kaleidoscope fold (applied to the FINAL output coordinate).
        g.uniform1f(uMirrorX,           params.mirrorX >= 0.5 ? 1.0 : 0.0);
        g.uniform1f(uMirrorY,           params.mirrorY >= 0.5 ? 1.0 : 0.0);

        ctx.drawFullscreenQuad();
        g.bindFramebuffer(g.FRAMEBUFFER, null);

        // The buffer we just wrote becomes the new front — that's what
        // surface.texture (via the getter) now points to, and what the
        // next draw will sample as uPrev.
        frontIsA = !frontIsA;
        framesElapsed++;
      },
      dispose() {
        gl.deleteFramebuffer(fboA.fbo);
        gl.deleteTexture(fboA.texture);
        gl.deleteFramebuffer(fboB.fbo);
        gl.deleteTexture(fboB.texture);
        gl.deleteTexture(emptyTex);
        gl.deleteProgram(program);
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
        if (key === 'fboTexture') return frontIsA ? fboA.texture : fboB.texture;
        if (key === 'framesElapsed') return framesElapsed;
        return undefined;
      },
      dispose() { surface.dispose(); },
    };
  },
};
