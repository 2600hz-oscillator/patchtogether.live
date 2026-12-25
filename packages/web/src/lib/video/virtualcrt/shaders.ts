// packages/web/src/lib/video/virtualcrt/shaders.ts
//
// VIRTUAL CRT's own shaders. TUBESET's passes run unchanged around them:
//
//   PRE     source → picture bends (BENTBOX's row moves, hue, shimmer, swim,
//           Solarize) → handed to TUBESET's pipeline as its source.
//   CIRCUIT spliced in after sig.transportPre: B3NTB0X's bend circuit on
//           TUBESET's composite voltage (in-graph pass, see graph.ts).
//   LOCK    spliced in after sig.lineState: scales the receiver's line error.
//   FINISH  wet picture + untouched source → mirror, crush, grain, trims, mix,
//           straight-alpha RGBA8 for the engine.
//   LITE    the whole module in one pass: BENTBOX's shader, without its
//           feedback, plus Fold, Crush, Lines and Scanlines.
//
// BENTBOX's helpers (hash11, YIQ, wavefold, softClip, mirrorUv) are copied
// here, not imported, because BENTBOX is deprecated and will be deleted.

/** Engine-pass header: the engine's quad vertex shader feeds `vUv`. */
const ENGINE_HEAD = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
`;

const BENT_HELPERS = `
const float TWO_PI = 6.2831853;
float hash11(float n) { return fract(sin(n * 78.233) * 43758.5453); }
float hash21(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 rgb2yiq(vec3 c) {
  return vec3(
    0.299 * c.r + 0.587 * c.g + 0.114 * c.b,
    0.596 * c.r - 0.274 * c.g - 0.322 * c.b,
    0.211 * c.r - 0.523 * c.g + 0.312 * c.b);
}
vec3 yiq2rgb(vec3 c) {
  return clamp(vec3(
    c.x + 0.956 * c.y + 0.621 * c.z,
    c.x - 0.272 * c.y - 0.647 * c.z,
    c.x - 1.106 * c.y + 1.703 * c.z), 0.0, 1.0);
}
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
// B3NTB0X Bend A: reflect past a threshold that shrinks as |a| grows.
float foldA(float v, float a) {
  float mag = abs(a);
  if (mag <= 1e-4) return v;
  float t = max(0.1, 1.0 - 0.8 * mag);
  float f = v * (1.0 + 1.5 * mag);
  if (f > t) f = t - (f - t);
  else if (f < -t) f = -t - (f + t);
  return v * (1.0 - mag) + f * mag + a * 0.05;
}
// B3NTB0X Bend C step count (crush 0 → none).
float crushSteps(float c) { return max(3.0, floor(64.0 * (1.0 - c) + 3.0 * c + 0.5)); }
`;

const MIRROR = `
uniform vec2 uMirror;
// MIRROR X keeps the left half and reflects it over the right; MIRROR Y keeps
// the visual top (uv.y >= 0.5 in this engine) and reflects it over the bottom.
// BENTBOX's convention, so a patch moved across mirrors the same way.
vec2 mirrorUv(vec2 uv) {
  if (uMirror.x > 0.5) uv.x = uv.x < 0.5 ? uv.x : (1.0 - uv.x);
  if (uMirror.y > 0.5) uv.y = uv.y >= 0.5 ? uv.y : (1.0 - uv.y);
  return uv;
}
`;

// Row moves shared by PRE and LITE. `uRows` is the line count the rows step in:
// the real raster line count in the main renderer, 240 or the output height in
// LITE. Wobble's wave is scaled by 240 / rows so its shape on screen does not
// depend on the row count; Drift X and Tear are per row, so they get finer.
const ROW_MOVES = `
uniform float uRows;
uniform float uTime;
uniform vec4 uMove;   // tear, driftX, wobble, driftY
vec2 rowMove(vec2 uv, out float lineIdx) {
  lineIdx = floor(uv.y * uRows);
  float t = uTime;
  float driftRand = (hash11(lineIdx + floor(t * 12.0)) - 0.5) * 2.0;
  float hOff = driftRand * uMove.y * 0.12
             + sin(lineIdx * 0.21 * (240.0 / uRows) + t * 1.7) * uMove.z * 0.06;
  float lossRoll = hash11(lineIdx * 1.913 + floor(t * 3.7));
  if (lossRoll < uMove.x * 0.18) hOff += (hash11(lineIdx * 7.91 + t) - 0.5) * 0.6;
  float vOff = sin(t * 0.7) * uMove.w * 0.4 + t * uMove.w * 0.05;
  return vec2(hOff, vOff);
}
`;

// Colour stage shared by PRE and LITE: hue turn, per-row shimmer, swim, then
// BENTBOX's Solarize pair. `uColour.w` > 0.5 turns the stage on; when every
// colour control is at rest it is skipped, so the YIQ round trip (which
// clamps) never touches a clean picture.
const COLOUR = `
uniform vec4 uColour;  // tint (turns), shimmer, swim, enabled
uniform vec3 uSolar;   // solarize, gain, weight engage
vec3 colourStage(vec3 rgb, float lineIdx, vec2 uv) {
  if (uColour.w < 0.5) return rgb;
  vec3 yiq = rgb2yiq(rgb);
  float phaseNoise = (hash11(lineIdx * 2.31 + uTime * 0.9) - 0.5) * uColour.y;
  float swim = fract(uTime * uColour.z * 0.25 + uv.y * uColour.z * 0.5);
  float ang = (uColour.x + phaseNoise + swim) * TWO_PI;
  float ca = cos(ang), sa = sin(ang);
  vec2 iq = vec2(yiq.y * ca - yiq.z * sa, yiq.y * sa + yiq.z * ca);
  yiq.y = iq.x;
  yiq.z = iq.y;
  if (uSolar.z > 0.0) {
    float chroma = (iq.x + iq.y) * 0.5;
    float comp = wavefold(yiq.x + chroma, uSolar.x);
    comp = softClip(comp * uSolar.y);
    float w = (uSolar.x * 0.7 + uSolar.y * 0.1) * uSolar.z;
    yiq.x = mix(yiq.x, comp - chroma, w);
  }
  return yiq2rgb(yiq);
}
`;

/** PRE: the picture bends, ahead of TUBESET's encoder. Straight RGBA8 in and out. */
export const PRE_FRAG =
  ENGINE_HEAD +
  BENT_HELPERS +
  ROW_MOVES +
  COLOUR +
  `
uniform sampler2D uIn;
void main() {
  float lineIdx;
  vec2 off = rowMove(vUv, lineIdx);
  vec2 suv = vec2(fract(vUv.x + off.x), fract(vUv.y - off.y));
  vec4 src = texture(uIn, suv);
  outColor = vec4(colourStage(src.rgb, lineIdx, suv), src.a);
}
`;

/** FINISH: mirror, crush and grain on the wet picture, trims, then the mix. */
export const FINISH_FRAG =
  ENGINE_HEAD +
  BENT_HELPERS +
  MIRROR +
  `
uniform sampler2D uWet;   // premultiplied (TUBESET's disp.glass, or the decoded signal)
uniform sampler2D uDry;   // the untouched input, straight alpha
uniform float uMix;
uniform vec3 uTrim;       // bright, contrast, trims enabled
uniform vec3 uFx;         // crush, grain, seconds
void main() {
  vec4 dry = texture(uDry, vUv);
  // Mix 0 is the input, exactly: no colour round trip at all.
  if (uMix <= 0.0) { outColor = dry; return; }
  vec2 uv = mirrorUv(vUv);
  vec4 w = texture(uWet, uv);
  if (any(isnan(w)) || any(isinf(w))) w = vec4(0.0);
  w = clamp(w, 0.0, 1.0);
  float a = w.a;
  vec3 s = a > 1e-4 ? w.rgb / a : vec3(0.0);
  if (uFx.x > 0.0) {
    float steps = crushSteps(uFx.x);
    s = floor(s * steps + 0.5) / steps;
  }
  if (uFx.y > 0.0) {
    float n = hash21(uv * vec2(740.0, 421.0) + uFx.z) - 0.5;
    s += vec3(n) * uFx.y * 0.18;
  }
  if (uTrim.z > 0.5) {
    s = clamp((s - 0.5) * uTrim.y + 0.5, 0.0, 1.0);
    float v = max(s.r, max(s.g, s.b));
    s = s * (1.0 + 2.0 * uTrim.x * smoothstep(0.12, 0.90, v));
  }
  s = clamp(s, 0.0, 1.0);
  vec4 m = mix(vec4(dry.rgb * dry.a, dry.a), vec4(s * a, a), uMix);
  outColor = m.a > 1e-4 ? vec4(m.rgb / m.a, m.a) : vec4(0.0);
}
`;

/** LITE: the whole module in one pass. */
export const LITE_FRAG =
  ENGINE_HEAD +
  BENT_HELPERS +
  MIRROR +
  ROW_MOVES +
  COLOUR +
  `
uniform sampler2D uIn;
uniform float uMix;
uniform vec3 uTrim;       // bright, contrast, trims enabled
uniform vec4 uLite;       // fold, crush, bloom, grain
uniform vec2 uScan;       // scanline depth, field parity
void main() {
  vec4 dry = texture(uIn, vUv);
  if (uMix <= 0.0) { outColor = dry; return; }
  vec2 uv = mirrorUv(vUv);
  float lineIdx;
  vec2 off = rowMove(uv, lineIdx);
  float lineY = (lineIdx + 0.5) / uRows;
  vec2 suv = vec2(fract(uv.x + off.x), fract(lineY - off.y));
  vec3 c = texture(uIn, suv).rgb;
  c = colourStage(c, lineIdx, suv);
  if (abs(uLite.x) > 1e-4) {
    // Fold on BENTBOX's composite-ish scalar, then back into luma.
    vec3 yiq = rgb2yiq(c);
    float chroma = (yiq.y + yiq.z) * 0.5;
    yiq.x = foldA(yiq.x + chroma, uLite.x) - chroma;
    c = yiq2rgb(yiq);
  }
  if (uLite.y > 0.0) {
    float steps = crushSteps(uLite.y);
    c = floor(c * steps + 0.5) / steps;
  }
  if (uLite.z > 0.0) {
    float luma = dot(c, vec3(0.299, 0.587, 0.114));
    c += smoothstep(0.6, 1.0, luma) * uLite.z * 0.5;
  }
  float lineFrac = fract(uv.y * uRows + uScan.y * 0.5);
  float scanDark = 0.4 + 0.6 * smoothstep(0.0, 0.4, lineFrac) * smoothstep(1.0, 0.6, lineFrac);
  c *= mix(1.0, scanDark, uScan.x);
  float phase = mod(floor(uv.x * 240.0 * 3.0), 3.0);
  vec3 mask = vec3(phase < 0.5 ? 1.15 : 0.85, phase >= 0.5 && phase < 1.5 ? 1.15 : 0.85, phase >= 1.5 ? 1.15 : 0.85);
  c *= mix(vec3(1.0), mask, uScan.x);
  if (uLite.w > 0.0) {
    float n = hash21(uv * vec2(740.0, 421.0) + uTime) - 0.5;
    c += vec3(n) * uLite.w * 0.18;
  }
  c = clamp(c, 0.0, 1.0);
  if (uTrim.z > 0.5) {
    c = clamp((c - 0.5) * uTrim.y + 0.5, 0.0, 1.0);
    float v = max(c.r, max(c.g, c.b));
    c = clamp(c * (1.0 + 2.0 * uTrim.x * smoothstep(0.12, 0.90, v)), 0.0, 1.0);
  }
  vec4 m = mix(vec4(dry.rgb * dry.a, dry.a), vec4(c, 1.0), uMix);
  outColor = m.a > 1e-4 ? vec4(m.rgb / m.a, m.a) : vec4(0.0);
}
`;

// ── in-graph passes (TUBESET pipeline conventions: v_uv, o_color, u_<input>) ──

/** CIRCUIT: B3NTB0X's bend circuit on the composite voltage. Writes (voltage, dropout envelope, AC baseline, 1). */
export const CIRCUIT_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_vc_preRaw;     // TUBESET's sig.transportPre: (voltage, dropout envelope)
uniform sampler2D u_prev_sig_pre;  // last frame's circuit output (AC baseline in .b)
uniform vec4 u_c1;   // drive, bias (volts), ac, enhance
uniform vec4 u_c2;   // fold, comb, crush, bleed
uniform vec4 u_c3;   // starve, nonlinearity engage, comb delay (samples), AC leak
uniform vec2 u_burst; // burst window start, end (raster samples)
float softClip(float v) { float v2 = v * v; return v * (27.0 + v2) / (27.0 + 9.0 * v2); }
float foldA(float v, float a) {
  float mag = abs(a);
  if (mag <= 1e-4) return v;
  float t = max(0.1, 1.0 - 0.8 * mag);
  float f = v * (1.0 + 1.5 * mag);
  if (f > t) f = t - (f - t);
  else if (f < -t) f = -t - (f + t);
  return v * (1.0 - mag) + f * mag + a * 0.05;
}
float volt(int x, int y, int W) {
  float v = texelFetch(u_vc_preRaw, ivec2(clamp(x, 0, W - 1), y), 0).r;
  // A starved burst: the reference the receiver locks colour to is weaker.
  if (float(x) >= u_burst.x && float(x) < u_burst.y) v *= 1.0 - u_c3.x;
  return v;
}
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int W = textureSize(u_vc_preRaw, 0).x;
  vec4 s = texelFetch(u_vc_preRaw, p, 0);
  float v = volt(p.x, p.y, W);
  float nbAvg = 0.5 * (volt(p.x - 1, p.y, W) + volt(p.x + 1, p.y, W));
  float drive = u_c1.x, bias = u_c1.y, ac = u_c1.z, enhance = u_c1.w;

  // 1. Input coupling: a leaky per-sample baseline carried frame to frame.
  float base = texelFetch(u_prev_sig_pre, p, 0).b;
  float nb = base + u_c3.w * (v - base);
  float vc = mix(v, v - nb, ac);
  // 2. Enhance (high-frequency peaking), then gain into the clipper.
  vc = vc + (vc - nbAvg) * enhance * 2.0;
  vc *= drive;
  // 3. Bias.
  vc += bias;
  // 4. The bend taps, each identity at 0.
  vc = foldA(vc, u_c2.x);
  if (abs(u_c2.y) > 1e-4) {
    float late = volt(p.x - int(u_c3.z), p.y, W) * drive + bias;
    vc = vc + u_c2.y * 0.6 * (late - vc);
  }
  if (u_c2.z > 1e-4) {
    float steps = max(3.0, floor(64.0 * (1.0 - u_c2.z) + 3.0 * u_c2.z + 0.5));
    vc = floor(vc * steps + 0.5) / steps;
  }
  if (abs(u_c2.w) > 1e-4) vc = vc + u_c2.w * 0.8 * (vc - nbAvg);
  // 5. Soft clip and the one-sided diode clamp. High gain or bias drags the
  //    sync tip up through it, so the receiver loses lock by itself. Engaged
  //    gradually so the first touch of any circuit control doesn't jump.
  vc = mix(vc, clamp(softClip(vc), -0.6, 1.4), u_c3.y);
  // 6. DC restore.
  vc -= nb * ac * 0.5;
  o_color = vec4(vc, s.g, nb, 1.0);
}
`;

/** LOCK: a time-base corrector on the receiver's per-line state (.x = horizontal error). */
export const LOCK_FRAG = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_uv;
out vec4 o_color;
uniform sampler2D u_vc_linesRaw;
uniform float u_lock;
void main() {
  vec4 ls = texelFetch(u_vc_linesRaw, ivec2(0, int(gl_FragCoord.y)), 0);
  ls.x *= 1.0 - u_lock;
  o_color = ls;
}
`;
