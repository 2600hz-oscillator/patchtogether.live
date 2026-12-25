// packages/web/src/lib/video/tubeset/signal-passes.ts
//
// TUBESET signal chain: source → post glow/halation → snow → composite encode
// → FM transport (tape damage, circuit bend) → receiver measure / analyze /
// demod / decode → post sharpen → wave bands + blend → optional feedback →
// 'decoded'. Every pass is a GLSL ES 3.00 full-screen fragment pass.
//
// Texture conventions
// - "Image" textures (source, sig.glow*, sig.snow, sig.dec, sig.sharp, sig.mod*,
//   decoded) are GL images: v_uv.y = 1 is the top of the picture.
// - "Raster" textures (sig.wave, sig.pre, sig.bent, sig.rx) are indexed
//   texel (x = raster sample, y = raster line n); line 0 is the first VBI line.
//   sig.demod is indexed (c − activeX0, n − activeY0). Per-line textures
//   (sig.meas, sig.lines) are 1 × lines, texel (0, n). sig.rxState is 2×1.
// - Uniforms are all float / vec / float[]; the pipeline-provided u_time,
//   u_frame, u_field and u_outSize are NOT used (sizes come from textureSize
//   or from our own uniforms).

import type { PassCtx, RasterGeometry, RasterTier, TubesetPass } from './types';
import {
  FM_CARRIER,
  FM_DEVIATION,
  FS_SD_MHZ,
  MOD_BLOCK,
  MOD_FINE,
  bendChunks,
  bendDelaySamples,
  bendDrive,
  bendLookback,
  bendRcBandwidth,
  bendStateWidth,
  decodeTaps,
  fmNoiseFloor,
  halationMaxLod,
  halationTint,
  hannWindow,
  modWarmup,
  postSharpenGain,
  rasterDerived,
  rasterGeometry as rasterGeometryImpl,
  rateEpoch,
  resolveSignal,
  signalClock,
  snowCell,
  snowRetention,
  type SignalParams,
} from './signal-math';

export function rasterGeometry(tier: RasterTier, srcW: number, srcH: number): RasterGeometry {
  return rasterGeometryImpl(tier, srcW, srcH);
}

type U = Record<string, number | readonly number[]>;

// ---------------------------------------------------------------------------
// Shared GLSL
// ---------------------------------------------------------------------------

function prelude(tier: RasterTier): string {
  return `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
#define SD_FROZEN ${tier === 0 ? 1 : 0}
#define PROGRESSIVE ${tier === 2 ? 1 : 0}
in vec2 v_uv;
out vec4 o_color;
const float PI = 3.14159265359;
const float TAU = 6.28318530718;
const uint SEED = 1u;
uniform vec4 u_geo;   // rasterW, rasterLines, activeX0, activeY0
uniform vec4 u_geo2;  // activeW, activeH, samplesPerCycle, sx
uniform vec4 u_clk;   // tf (frame epoch), field index 0..3, seconds, fps
uniform float u_sy;   // rasterLines / 525

float hashF(uint x, uint y, uint n, uint s) {
  uint h = (x * 0x9E3779B1u) ^ (y * 0x85EBCA77u) ^ (n * 0xC2B2AE3Du) ^ (s * 0x27D4EB2Fu);
  h ^= h >> 15u; h *= 0x2C1B3C6Du;
  h ^= h >> 12u; h *= 0x297A2D39u;
  h ^= h >> 15u;
  return float(h & 0xFFFFFFu) * (1.0 / 16777216.0);
}
float Hn(int x, int y, int n, uint s) {
  return hashF(uint(max(x, 0)), uint(max(y, 0)), uint(max(n, 0)), s);
}
float gaussF(int x, int y, int n, uint s) {
  float u1 = max(Hn(x, y, n, s), 1e-6);
  float u2 = Hn(x, y, n, s ^ 0x68BC21EBu);
  return sqrt(-2.0 * log(u1)) * cos(TAU * u2);
}
float vnoise(vec2 p, int epoch, uint s) {
  vec2 fl = floor(p);
  vec2 f = p - fl;
  ivec2 i = ivec2(max(fl, vec2(0.0)));
  float a = Hn(i.x, i.y, epoch, s);
  float b = Hn(i.x + 1, i.y, epoch, s);
  float c = Hn(i.x, i.y + 1, epoch, s);
  float d = Hn(i.x + 1, i.y + 1, epoch, s);
  vec2 w = f * f * (3.0 - 2.0 * f);
  return mix(mix(a, b, w.x), mix(c, d, w.x), w.y);
}
vec3 rgb2yiq(vec3 c) {
  return vec3(dot(c, vec3(0.299, 0.587, 0.114)),
              dot(c, vec3(0.595716, -0.274453, -0.321263)),
              dot(c, vec3(0.211456, -0.522591, 0.311135)));
}
vec3 yiq2rgb(vec3 y) {
  return vec3(y.x + 0.9563 * y.y + 0.6210 * y.z,
              y.x - 0.2721 * y.y - 0.6474 * y.z,
              y.x - 1.1070 * y.y + 1.7046 * y.z);
}
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float kneeC(float x) { return x < 0.82 ? x : 0.82 + 0.18 * (1.0 - exp(-(x - 0.82) / 0.18)); }
vec3 knee(vec3 c) { return vec3(kneeC(c.r), kneeC(c.g), kneeC(c.b)); }
float linePhase(int n) { return 0.5 * PI * u_clk.y + PI * float(n & 1); }
float rnd(float v) { return floor(v + 0.5); }
int tfI() { return int(u_clk.x); }
`;
}

function common(ctx: PassCtx): U {
  const g = ctx.raster;
  const d = rasterDerived(g);
  const c = signalClock(ctx);
  return {
    u_geo: [g.width, g.lines, g.activeX0, g.activeY0],
    u_geo2: [d.activeW, d.activeH, d.spc, d.sx],
    u_clk: [c.tf, c.field, c.seconds, c.fps],
    u_sy: d.sy,
  };
}

// Per-line transport parameters, shared by the pre and FM passes.
const LINE_PARAMS = `
uniform vec4 u_dmg;   // jitter, headSwitch, dropouts, dropoutStyle
uniform vec4 u_dmg2;  // ghosting, hum, tearDrive (T^3), vroll
uniform vec4 u_dmg3;  // sparkleDrive (s^3), sparkleShift, grit, FM noise floor
uniform vec4 u_dmg4;  // dropout length ×, head-switch height ×, echo delay ×, hum bands
uniform vec4 u_dmg5;  // hum speed ×, 0, 0, 0
uniform vec4 u_ep;    // hash epochs: tear, jitter, dropout, 0 (each = tf at rate 1)
uniform vec4 u_struct; // syncW, eqW, half, syncScan
uniform vec4 u_struct2; // eqEnd, broadEnd, vbiEnd, 0
struct LineP {
  float e; float bot; float hs; float slip;
  float drop; float start; float len; float tbc; float syncFault;
};
LineP lineParams(int n) {
  LineP lp;
  uint un = uint(n); uint ut = uint(tfI());
  uint uT = uint(u_ep.x), uJ = uint(u_ep.y), uD = uint(u_ep.z);
  float sx = u_geo2.w;
  float J = u_dmg.x, h = u_dmg.y, D = u_dmg.z;
  lp.e = (hashF(un, uJ, 47u, SEED) - 0.5) * 42.0 * J * sx;
  lp.bot = smoothstep((505.0 - 55.0 * u_dmg4.y) * u_sy, 505.0 * u_sy, float(n));
  lp.e += (hashF(un, ut, 49u, SEED) - 0.5) * 52.0 * h * lp.bot * sx;
  lp.hs = lp.bot * clamp(h, 0.0, 1.0);
  lp.slip = (hashF(un, ut, 50u, SEED) - 0.5) * 12.0 * lp.hs * sx;
  lp.drop = (D > 0.0 && hashF(un, uD, 53u, SEED) < 0.24 * D * D) ? 1.0 : 0.0;
  lp.start = (110.0 + 720.0 * hashF(un, uD, 59u, SEED)) * sx;
  lp.len = (8.0 + 230.0 * hashF(un, uD, 61u, SEED)) * sx * u_dmg4.x;
  lp.tbc = (hashF(un, uD, 67u, SEED) < 0.5 ? 1.0 : -1.0) * (24.0 + 170.0 * hashF(un, uD, 71u, SEED)) * sx;
  float td = u_dmg2.z;
  float lo = 1.0 - 0.55 * td, hi = 1.0 - 0.10 * td;
  lp.syncFault = hi > lo ? smoothstep(lo, hi, hashF(un, uT, 43u, SEED)) : 0.0;
  return lp;
}
`;

function damageUniforms(sp: SignalParams, ctx: PassCtx): U {
  const d = rasterDerived(ctx.raster);
  const c = signalClock(ctx);
  return {
    u_dmg: [sp.jitter, sp.headSwitch, sp.dropouts, sp.dropoutStyle],
    u_dmg2: [sp.ghosting, sp.hum, sp.tearDrive, sp.vroll],
    u_dmg3: [sp.sparkleDrive, sp.sparkleShift, sp.grit, fmNoiseFloor(sp.rfNoise)],
    u_dmg4: [sp.dropoutLength, sp.headSwitchHeight, sp.ghostDelay, sp.humBands],
    u_dmg5: [sp.humSpeed, 0, 0, 0],
    u_ep: [rateEpoch(c.tf, sp.tearRate), rateEpoch(c.tf, sp.jitterRate), rateEpoch(c.tf, sp.dropoutRate), 0],
    u_struct: [d.syncW, d.eqW, d.half, d.syncScan],
    u_struct2: [d.eqEnd, d.broadEnd, d.vbiEnd, 0],
  };
}

// ---------------------------------------------------------------------------
// P1/P2: post glow + halation (pre-encode)
// ---------------------------------------------------------------------------

function glowExtractFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_source;
uniform float u_glowKnee; // extract threshold (stock 0.22)
void main() {
  vec3 c = texture(u_source, v_uv).rgb;
  vec3 L = pow(max(c, vec3(0.0)), vec3(2.2));
  float w = smoothstep(u_glowKnee, 0.95, max(L.r, max(L.g, L.b)));
  o_color = vec4(L * w, 1.0);
}
`
  );
}

function glowFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_source;
uniform sampler2D u_sig_glowHalo;
uniform vec4 u_glow; // postGlow, halation, hMax, trail spread ×
uniform vec3 u_haloTint; // stock (1.30, 0.62, 0.40)
void main() {
  vec4 src = texture(u_source, v_uv);
  if (u_glow.x <= 0.0 && u_glow.y <= 0.0) { o_color = vec4(clamp(src.rgb, 0.0, 1.0), src.a); return; }
  vec3 lin = pow(max(src.rgb, vec3(0.0)), vec3(2.2));
  vec2 res = vec2(textureSize(u_source, 0));
  vec3 add = vec3(0.0);
  if (u_glow.x > 0.0) {
    float spreadPx = mix(0.0022, 0.0110, u_glow.x) * res.x * u_glow.w;
    vec3 acc = vec3(0.0); float ws = 0.0;
    for (int i = 1; i <= 20; i++) {
      float d = float(i) / 20.0;
      float px = d * spreadPx;
      float w = exp(-2.8 * d);
      float lod = clamp(log2(1.0 + 0.5 * px), 0.0, 3.0);
      vec2 o = vec2(px / res.x, 0.0);
      acc += w * textureLod(u_sig_glowHalo, v_uv + o, lod).rgb;
      acc += 0.32 * w * textureLod(u_sig_glowHalo, v_uv - o, lod).rgb;
      ws += 1.32 * w;
    }
    vec3 b = acc / max(ws, 1e-5);
    b = b / (1.0 + 1.6 * b);
    vec3 n = clamp(2.55 * b, 0.0, 1.0);
    b = n * n * (3.0 - 2.0 * n);
    add += b * (0.55 * u_glow.x);
  }
  if (u_glow.y > 0.0) {
    float hMax = u_glow.z;
    vec3 hs = vec3(1.0, 0.72, 0.54);
    vec3 acc = vec3(0.0); float ws = 0.0;
    for (int i = 0; i < 5; i++) {
      float t = float(i) / 4.0;
      float w = 1.0 / (1.0 + 1.9 * float(i));
      vec3 lod = clamp(0.5 + t * max(hMax - 0.5, 0.0) * hs, 0.0, hMax);
      acc.r += w * textureLod(u_sig_glowHalo, v_uv, lod.r).r;
      acc.g += w * textureLod(u_sig_glowHalo, v_uv, lod.g).g;
      acc.b += w * textureLod(u_sig_glowHalo, v_uv, lod.b).b;
      ws += w;
    }
    add += (acc / ws) * u_haloTint * (0.85 * u_glow.y);
  }
  o_color = vec4(clamp(pow(lin + add, vec3(1.0 / 2.2)), 0.0, 1.0), src.a);
}
`
  );
}

// ---------------------------------------------------------------------------
// Snow excitation (active-raster res, recursive)
// ---------------------------------------------------------------------------

function snowFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_source;
uniform sampler2D u_prev_sig_snow;
uniform vec4 u_snow;  // amount, cell px, pool, floor
uniform vec4 u_snow2; // retention base, fieldCount, lockT, 0
uniform vec4 u_res;   // outW, outH, 0, 0
void main() {
  float A = u_snow.x;
  if (A <= 0.0) { o_color = vec4(0.0); return; }
  float cell = u_snow.y, P = u_snow.z, sfloor = u_snow.w;
  vec2 res = u_res.xy;
  vec2 pos = vec2(v_uv.x, 1.0 - v_uv.y) * res;  // display px, top-down
#if SD_FROZEN
  mat2 R = mat2(1.0);
#else
  mat2 R = mat2(12.0 / 13.0, 5.0 / 13.0, -5.0 / 13.0, 12.0 / 13.0);
#endif
  mat2 Rt = transpose(R);
  vec2 cc = floor((R * pos) / cell);
  int row = int(u_geo2.y) - 1 - int(gl_FragCoord.y);
  float fieldPhase = linePhase(row + int(u_geo.w));
  int fcnt = int(u_snow2.y);
  float lockT = u_snow2.z;
  int le = int(floor(lockT));
  uint lseed = SEED ^ 0xB17C4u;
  float lv = mix(vnoise(cc / 7.0, le, lseed), vnoise(cc / 7.0, le + 1, lseed), smoothstep(0.0, 1.0, fract(lockT)));
  float lockWin = smoothstep(0.18, 0.42, lv);
  vec3 S = vec3(0.0); float C = 0.0;
  vec2 tapO = 1.5 * cell / res;
  for (int dy = -2; dy <= 2; dy++) {
    for (int dx = -2; dx <= 2; dx++) {
      vec2 nc = cc + vec2(float(dx), float(dy));
      vec2 ctr0 = Rt * ((nc + 0.5) * cell);
      vec2 cuv = vec2(ctr0.x / res.x, 1.0 - ctr0.y / res.y);
      vec3 sC = texture(u_source, cuv).rgb;
      vec3 sL = texture(u_source, cuv - vec2(tapO.x, 0.0)).rgb;
      vec3 sR = texture(u_source, cuv + vec2(tapO.x, 0.0)).rgb;
      vec3 sU = texture(u_source, cuv + vec2(0.0, tapO.y)).rgb;
      vec3 sD = texture(u_source, cuv - vec2(0.0, tapO.y)).rgb;
      vec3 area = (2.0 * sC + sL + sR + sU + sD) / 6.0;
      float aL = luma(area);
      float chromaSpan = max(area.r, max(area.g, area.b)) - min(area.r, min(area.g, area.b));
      float hf = length(vec2(luma(sR - sL), luma(sD - sU)));
      float edgeGate = smoothstep(mix(0.025, 0.010, P), mix(0.20, 0.095, P), hf);
      float brightGate = smoothstep(0.03, 0.45, aL);
      float chromaGate = smoothstep(0.015, 0.20, chromaSpan);
      float content = (1.22 * edgeGate + 0.045 * chromaGate + 0.005) * brightGate;
      float density = 0.95 * A * clamp(max(content, sfloor), 0.0, 1.0);
      if (density <= 0.0) continue;
      int qHF = int(floor(clamp(16.0 * hf, 0.0, 5.0)));
      int qCh = int(floor(clamp(24.0 * chromaSpan, 0.0, 5.0)));
      int qL = int(floor(clamp(5.0 * aL, 0.0, 4.0)));
      uint sig = uint(qHF | (qCh << 3) | (qL << 6));
      uint ss = SEED ^ 0x5F3759DFu ^ (sig * 0x9E3779B1u);
      int cx = int(nc.x) + 4096, cy = int(nc.y) + 4096;
      if (Hn(cx, cy, 91, ss) >= density) continue;
      vec2 j = vec2(Hn(cx, cy, 93, ss), Hn(cx, cy, 94, ss)) - 0.5;
      vec2 ctr = Rt * ((nc + 0.5 + 0.8 * j) * cell);
      float radius = 0.85 * cell * (1.0 + 0.26 * (Hn(cx, cy, 96, ss) - 0.5));
      float d = length(pos - ctr) / radius;
      if (d > 2.6) continue;
      float core = exp(-1.9 * d * d);
      float I0 = 0.62 * core + 0.28 * exp(-0.5 * d * d);
      float innov = 0.0, wsum = 0.0, wt = 1.0;
      for (int hh = 0; hh < 6; hh++) {
        innov += wt * Hn(cx, cy, max(fcnt - hh, 0), ss ^ 0x71A5u);
        wsum += wt; wt *= 0.22;
      }
      innov /= wsum;
      float thr = mix(0.58, 0.40, A);
      float presence = smoothstep(thr - 0.055, thr + 0.075, innov) * lockWin;
      if (presence <= 0.001) continue;
      float gain = mix(0.66, 1.26, innov) * presence;
      float hb = Hn(cx, cy, 92, ss);
      float colorAmt = clamp(mix(0.97, 0.72, core) + 0.08 * smoothstep(0.03, 0.14, chromaSpan), 0.0, 1.0);
      float hue = TAU * hb + fieldPhase + 0.28 * PI * (Hn(cx, cy, fcnt, ss ^ 0xC401u) - 0.5);
      vec3 rainbow = clamp(yiq2rgb(vec3(0.80, 1.05 * cos(hue), 1.05 * sin(hue))), 0.0, 1.0);
      float twinkle = 0.82 + 0.18 * cos(fieldPhase + PI * hb);
      vec3 spark = mix(vec3(1.0), rainbow, colorAmt) * twinkle;
      vec3 add = clamp(spark * I0 * gain, 0.0, 1.0);
      S = 1.0 - (1.0 - S) * (1.0 - add);
      C = 1.0 - (1.0 - C) * (1.0 - clamp(I0 * gain, 0.0, 1.0));
    }
  }
  vec4 prev = texelFetch(u_prev_sig_snow, ivec2(gl_FragCoord.xy), 0);
  float ret = u_snow2.x * mix(0.08, 1.0, lockWin);
  if (prev.w <= 1e-4) ret = 0.0;
  vec3 prevRGB = clamp(yiq2rgb(vec3(prev.z, prev.x, prev.y)), 0.0, 1.0);
  vec3 hist = prevRGB * ret * (1.0 - C);
  vec3 pooled = 1.0 - (1.0 - S) * (1.0 - hist);
  float cov = max(C, prev.w * ret);
  vec3 yiq = rgb2yiq(clamp(pooled, 0.0, 1.0));
  o_color = vec4(yiq.y, yiq.z, yiq.x, cov);
}
`
  );
}

// ---------------------------------------------------------------------------
// Waveform encode (raster)
// ---------------------------------------------------------------------------

function encodeFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_sig_glowOut;
uniform sampler2D u_sig_snow;
uniform vec4 u_enc;   // leftEdge, topSpectral, chromaBleed, grit
uniform vec4 u_enc2;  // source lod, snow on, burst b0, burst b1
uniform float u_gritCell; // grain blotch cell in samples (stock 104 = 26·4)
uniform vec4 u_struct; // syncW, eqW, half, syncScan
uniform vec4 u_struct2; // eqEnd, broadEnd, vbiEnd, 0
float srcY(vec2 suv, float lod) { return luma(textureLod(u_sig_glowOut, suv, lod).rgb); }
void main() {
  int x = int(gl_FragCoord.x), n = int(gl_FragCoord.y);
  int W = int(u_geo.x);
  int X0 = int(u_geo.z), Y0 = int(u_geo.w);
  int Wa = int(u_geo2.x), Ha = int(u_geo2.y);
  float spc = u_geo2.z;
  int syncW = int(u_struct.x), eqW = int(u_struct.y), half_ = int(u_struct.z);
  int eqEnd = int(u_struct2.x), broadEnd = int(u_struct2.y), vbiEnd = int(u_struct2.z);
  float v = 0.0;
  if (n < vbiEnd) {
    if (n >= eqEnd && n < broadEnd) {
      bool gap = (x >= half_ - syncW && x < half_) || (x >= W - syncW);
      v = gap ? 0.0 : -0.40;
    } else {
      v = (x < eqW || (x >= half_ && x < half_ + eqW)) ? -0.40 : 0.0;
    }
    o_color = vec4(v, 0.0, 0.0, 1.0);
    return;
  }
  if (x < syncW) { o_color = vec4(-0.40, 0.0, 0.0, 1.0); return; }
  if (float(x) >= u_enc2.z && float(x) < u_enc2.w) {
    o_color = vec4(0.20 * cos(TAU * float(x) / spc + linePhase(n)), 0.0, 0.0, 1.0);
    return;
  }
  if (x < X0 || x >= X0 + Wa || n < Y0 || n >= Y0 + Ha) { o_color = vec4(0.0, 0.0, 0.0, 1.0); return; }
  int tf = tfI();
  float a = u_enc.x, t = u_enc.y, sep = u_enc.z, g = u_enc.w;
  float lod = u_enc2.x;
  vec2 uv = vec2((float(x - X0) + 0.5) / float(Wa), (float(n - Y0) + 0.5) / float(Ha));
  float xf = uv.x, yf = uv.y;
  float maskL = 1.0 - smoothstep(0.0, 0.018 + 0.055 * a, xf);
  float r = Hn(n, tf, 307, SEED) - 0.5;
  uv.x = clamp(uv.x + maskL * r * (0.004 + 0.020 * a), 0.0, 1.0);
  vec2 suv = vec2(uv.x, 1.0 - uv.y);
  vec3 yiq = rgb2yiq(textureLod(u_sig_glowOut, suv, lod).rgb);
  float srcLuma = yiq.x;
  if (t > 0.0) {
    float hgt = 1.5 + 5.0 * t;
    float maskT = 1.0 - smoothstep(0.0, hgt / float(Ha), yf);
    float drive = maskT * t;
    yiq.x += 0.32 * drive * (Hn(x >> 3, tf, 317, SEED) - 0.5);
    float tau = TAU * Hn(tf, n, 313, SEED);
    yiq.yz += 0.52 * drive * vec2(cos(tau), sin(tau));
  }
  yiq.x += 0.28 * maskL * a * r;
  float cross = 0.0;
  if (sep > 0.0) {
    float du = (0.5 * spc) / float(Wa);
    float hp = srcLuma - 0.5 * (srcY(suv - vec2(du, 0.0), lod) + srcY(suv + vec2(du, 0.0), lod));
#if SD_FROZEN
    cross = clamp(sep * hp, -0.30, 0.30);
#else
    cross = 0.30 * tanh(sep * hp / 0.30);
#endif
  }
  if (u_enc2.y > 0.5) {
    vec4 s = texture(u_sig_snow, suv);
    yiq += vec3(s.z, s.x, s.y);
  }
  float th = TAU * float(x) / spc + linePhase(n) + maskL * a * r * 2.8;
  float ct = cos(th), st = sin(th);
  v = 0.075 + 0.75 * yiq.x + 0.35 * (yiq.y * ct + yiq.z * st) + cross;
  if (g > 0.0) {
    vec2 p = vec2(float(x), float(n)) / u_gritCell;
    float nI = vnoise(p, tf, SEED ^ 0x00AC1DEDu) - 0.5;
    float nQ = vnoise(p + 3.7, tf, SEED ^ 0x00C0FFEEu) - 0.5;
    v += 0.012 * g * (nI * ct + nQ * st);
  }
  o_color = vec4(v, 0.0, 0.0, 1.0);
}
`
  );
}

// ---------------------------------------------------------------------------
// Transport: pre (time base, dropout, head, ghost, hum)
// ---------------------------------------------------------------------------

function transportPreFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    LINE_PARAMS +
    `
uniform sampler2D u_sig_wave;
float Wv(int x, int n) {
  return texelFetch(u_sig_wave, ivec2(clamp(x, 0, int(u_geo.x) - 1), clamp(n, 0, int(u_geo.y) - 1)), 0).r;
}
void main() {
  int x = int(gl_FragCoord.x), n = int(gl_FragCoord.y);
  int Wm1 = int(u_geo.x) - 1;
  float sx = u_geo2.w, spc = u_geo2.z;
  int tf = tfI();
  LineP lp = lineParams(n);
  int src = clamp(int(rnd(float(x) - lp.e)), 0, Wm1);
  float b = Wv(src, n);
  float run = 0.0;
  if (lp.drop > 0.5) {
    float q = (float(x) - lp.start) / lp.len;
    run = smoothstep(0.0, 0.04, q) * (1.0 - smoothstep(0.55, 1.0, q));
    if (run > 0.0) {
      int style = int(u_dmg.w + 0.5);
      if (style == 0) b = mix(b, 0.825, 0.92 * run);
      else if (style == 1) b = mix(b, 0.075, run);
      else if (style == 2) b = mix(b, Wv(src, n - 1), run);
      else if (style == 3) {
        float m = 0.0;
        for (int k = -2; k <= 2; k++) m += Wv(src + int(rnd(float(k) * sx)), n);
        b = mix(b, m / 5.0, run);
      } else b = mix(b, Wv(src - int(rnd(lp.tbc * run)), n), run);
    }
  }
  if (lp.hs > 0.0) {
    uint xs = uint(floor(float(x) / sx));
    float g = hashF(xs >> 4u, uint(n), uint(tf), SEED ^ 0xB41Du);
    float slipped = Wv(src + int(rnd(lp.slip + (g - 0.5) * 7.0 * lp.hs * sx)), n);
    b = mix(b, slipped, lp.hs * (0.28 + 0.58 * g));
    b += lp.hs * (0.18 + 0.34 * g) * cos(TAU * float(x) / spc + linePhase(n) + TAU * (g + Hn(n, tf, 51, SEED)));
    float bl = smoothstep(0.72, 0.98, g) * lp.hs;
    b = mix(b, -0.10 + 0.95 * hashF(xs >> 2u, uint(n), uint(tf), SEED ^ 0xC731u), 0.62 * bl);
  }
  float gh = u_dmg2.x;
#if SD_FROZEN
  if (gh > 0.0) {
    int delay = int(rnd(float(8 + int(rnd(48.0 * gh))) * u_dmg4.z));
    b = (b + 0.34 * gh * Wv(src - delay, n)) / (1.0 + 0.34 * gh);
  }
#else
  if (gh != 0.0) {
    int delay = int(rnd((8.0 + 48.0 * abs(gh)) * sx * u_dmg4.z));
    float echo = Wv(src - int(sign(gh)) * delay, n);
    b = (b + 0.34 * abs(gh) * echo) / (1.0 + 0.34 * abs(gh));
  }
#endif
  b += 0.055 * u_dmg2.y * sin(TAU * (u_dmg4.w * float(n) / u_geo.y - 0.06 * u_dmg5.x * u_clk.z));
  o_color = vec4(b, run, 0.0, 1.0);
}
`
  );
}

// ---------------------------------------------------------------------------
// Circuit bend: chunk-state scan + per-sample replay
// ---------------------------------------------------------------------------

const BEND_COMMON = `
uniform sampler2D u_sig_pre;
uniform vec4 u_bend;  // wet, drive G, feedback, delay D (samples, 0..255)
uniform vec4 u_bend2; // freq MHz, Q, Fs MHz, chunk K
uniform vec4 u_bend3; // lo IRE, hi IRE, RC bandwidth Hz, lookback chunks
struct BQ { float b0; float b2; float a1; float a2; };
float dS(int k) { return 2.0 * Hn(k, 0, 92, SEED ^ 0xB37Du) - 1.0; }
BQ lineBiquad(int n) {
  float lineTime = u_clk.z + float(n) / (2.0 * max(u_clk.w, 1.0) * u_geo.y);
  float u = max(lineTime, 0.0) * 8.0 * u_bend3.z;
  float fk = floor(u);
  int k = int(fk);
  float ph = u - fk;
  float a = exp(-TAU / 8.0);
  float st = 0.0, aj = 1.0;
  for (int j = 0; j < 12; j++) { st += (1.0 - a) * aj * dS(max(k - 1 - j, 0)); aj *= a; }
  float dk = dS(k);
  float cv = dk + (st - dk) * pow(a, ph);
  float Fs = u_bend2.z;
  float f0 = clamp(u_bend2.x * (1.0 + 0.08 * cv), 0.05, 0.45 * Fs);
  float w = TAU * f0 / Fs;
  float al = sin(w) / (2.0 * clamp(u_bend2.y, 0.25, 30.0));
  float a0 = 1.0 + al;
  BQ q; q.b0 = al / a0; q.b2 = -al / a0; q.a1 = -2.0 * cos(w) / a0; q.a2 = (1.0 - al) / a0;
  return q;
}
// Re-run from u_bend3.w chunks earlier so the delay line is primed (bendLookback()).
int chunkStart(int i) {
  return max(0, i - int(u_bend3.w + 0.5));
}
// Runs samples t0..t1 (inclusive) from DF-I state st = (x1, x2, y1, y2).
// Feedback taps older than t0-2 are approximated as 0 (exact at the line start).
float bendRun(int n, int t0, int t1, inout vec4 st, BQ q) {
  float G = u_bend.y, fb = u_bend.z;
  int D = max(int(u_bend.w + 0.5), 1);
  float y = st.z;
  if (D <= 2) {
    float l1 = tanh(st.z), l2 = tanh(st.w);
    for (int t = t0; t <= t1; t++) {
      float del = D == 1 ? l1 : l2;
      float xin = G * ((texelFetch(u_sig_pre, ivec2(t, n), 0).r - 0.075) / 0.75 + fb * del);
      y = q.b0 * xin + q.b2 * st.y - q.a1 * st.z - q.a2 * st.w;
      st = vec4(xin, st.x, y, st.z);
      l2 = l1; l1 = tanh(y);
    }
  } else {
    float ring[256];
    float i1 = tanh(st.z), i2 = tanh(st.w);
    for (int t = t0; t <= t1; t++) {
      int td = t - D;
      float del = td >= t0 ? ring[(td - t0) & 255] : (td == t0 - 1 ? i1 : (td == t0 - 2 ? i2 : 0.0));
      float xin = G * ((texelFetch(u_sig_pre, ivec2(t, n), 0).r - 0.075) / 0.75 + fb * del);
      y = q.b0 * xin + q.b2 * st.y - q.a1 * st.z - q.a2 * st.w;
      st = vec4(xin, st.x, y, st.z);
      ring[(t - t0) & 255] = tanh(y);
    }
  }
  return y;
}
`;

function bendStateFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    BEND_COMMON +
    `
uniform sampler2D u_self;
uniform float u_iter;
uniform float u_bendLast; // last chunk column holding a state: max(1, NC - 1)
// Column c needs only the state at chunkStart(c - 1) = c - step (or 0), with
// step = back + 1, so iteration it computes the whole group of step columns
// 1 + it*step .. (it+1)*step from the previous iteration's states: the same
// runs from the same states as one column per draw, in 1/step of the draws.
void main() {
  int c = int(gl_FragCoord.x), n = int(gl_FragCoord.y);
  int it = int(u_iter + 0.5);
  int step = int(u_bend3.w + 0.5) + 1;
  int first = 1 + it * step;
  int last = min(first + step - 1, int(u_bendLast + 0.5));
  if (c == 0 || c > last) { o_color = vec4(0.0); return; }
  if (c < first) { o_color = texelFetch(u_self, ivec2(c, n), 0); return; }
  int X0 = int(u_geo.z), X1 = X0 + int(u_geo2.x);
  int K = int(u_bend2.w + 0.5);
  int s = chunkStart(c - 1);
  vec4 st = s == 0 ? vec4(0.0) : texelFetch(u_self, ivec2(s, n), 0);
  int t0 = X0 + s * K;
  int t1 = min(X0 + c * K - 1, X1 - 1);
  BQ q = lineBiquad(n);
  bendRun(n, t0, t1, st, q);
  o_color = st;
}
`
  );
}

function bendFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    BEND_COMMON +
    `
uniform sampler2D u_sig_bendSt;
void main() {
  int x = int(gl_FragCoord.x), n = int(gl_FragCoord.y);
  vec4 p = texelFetch(u_sig_pre, ivec2(x, n), 0);
  int X0 = int(u_geo.z), X1 = X0 + int(u_geo2.x);
  if (x < X0 || x >= X1 || u_bend.x <= 0.0) { o_color = p; return; }
  int K = int(u_bend2.w + 0.5);
  int s = chunkStart((x - X0) / K);
  vec4 st = s == 0 ? vec4(0.0) : texelFetch(u_sig_bendSt, ivec2(s, n), 0);
  BQ q = lineBiquad(n);
  float y = bendRun(n, X0 + s * K, x, st, q);
  float lim = tanh(y);
  float b = p.r;
  float ire = (b - 0.075) * 100.0 / 0.75;
  float lo = u_bend3.x, hi = u_bend3.y;
  float gate = smoothstep(lo - 2.0, lo + 2.0, ire) * (1.0 - smoothstep(hi - 2.0, hi + 2.0, ire));
  float bent = 0.075 + 0.42 * lim * gate;
  o_color = vec4(mix(b, bent, u_bend.x), p.g, 0.0, 1.0);
}
`
  );
}

// ---------------------------------------------------------------------------
// Transport: tear, roll, envelope, FM link (phase-difference discriminator)
// ---------------------------------------------------------------------------

function fmFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    LINE_PARAMS +
    `
uniform sampler2D u_sig_bent;
uniform sampler2D u_sig_wave;
uniform vec4 u_fm; // fc, fd (cycles/sample, already / sx), 0, 0
void postStep(int x, int n, LineP lp, out float b, out float A, out float na) {
  vec4 bt = texelFetch(u_sig_bent, ivec2(x, n), 0);
  b = bt.r;
  float run = bt.g;
  float sx = u_geo2.w;
  int tf = tfI();
  float td = u_dmg2.z;
  if (float(x) < u_struct.w && lp.syncFault > 0.0) {
    b = mix(b, 0.0, lp.syncFault);
    if (hashF(uint(x), uint(n), uint(u_ep.x), SEED ^ 0x51A9u) > 0.995 - 0.08 * td) b = -0.40;
  }
  if (float(n) < u_struct2.z && u_dmg2.w > 0.0) b = mix(b, 0.0, clamp(1.8 * u_dmg2.w, 0.0, 1.0));
  A = 1.0;
  uint xs = uint(floor(float(x) / sx));
  if (lp.hs > 0.0) A *= 1.0 - lp.hs * (0.20 + 0.55 * hashF(xs >> 3u, uint(n), uint(tf), SEED ^ 0xE11u));
  if (int(u_dmg.w + 0.5) == 0) A *= 1.0 - run * (0.38 + 0.22 * u_dmg.z);
  float sd = u_dmg3.x;
  if (sd > 0.0) {
    float prevRaw = texelFetch(u_sig_wave, ivec2(max(x - 1, 0), n), 0).r;
    float hf = abs(b - prevRaw);
    float m = smoothstep(0.25, 0.9, hashF(xs >> uint(u_dmg3.y), uint(n), uint(tf), SEED ^ 0xA701u) + 0.7 * hf);
    A *= 1.0 - 0.88 * m * sd;
  }
  na = u_dmg3.w + 0.010 * u_dmg3.z + (1.0 - A) * (0.12 + 0.32 * sd);
}
void main() {
  int x = int(gl_FragCoord.x), n = int(gl_FragCoord.y);
  int tf = tfI();
  LineP lp = lineParams(n);
  float b1, A1, na1;
  postStep(x, n, lp, b1, A1, na1);
  vec2 Cc = vec2(A1, 0.0) + na1 * vec2(gaussF(x, n, tf, SEED ^ 0x91u), gaussF(x, n, tf, SEED ^ 0xD3u));
  vec2 Cp = vec2(1.0, 0.0);
  if (x > 0) {
    float b0, A0, na0;
    postStep(x - 1, n, lp, b0, A0, na0);
    Cp = vec2(A0, 0.0) + na0 * vec2(gaussF(x - 1, n, tf, SEED ^ 0x91u), gaussF(x - 1, n, tf, SEED ^ 0xD3u));
  }
  float fc = u_fm.x, fd = u_fm.y;
  float f = fc + fd * clamp(b1 + 0.40, 0.0, 1.70);
  vec2 Z = vec2(Cp.x * Cc.x + Cp.y * Cc.y, Cp.x * Cc.y - Cp.y * Cc.x);
  float an = TAU * f;
  Z = vec2(Z.x * cos(an) - Z.y * sin(an), Z.x * sin(an) + Z.y * cos(an));
  float dl = dot(Z, Z) > 1e-30 ? atan(Z.y, Z.x) / TAU : 0.0;
  float outv = (dl - fc) / fd - 0.40;
  float mag = length(Cc);
  float conf = clamp(mag / (mag + 3.0 * na1), 0.0, 1.0);
  o_color = vec4(outv, conf, 0.0, 1.0);
}
`
  );
}

// ---------------------------------------------------------------------------
// Receiver: measure, analyze (persistent), demod, decode
// ---------------------------------------------------------------------------

function measureFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_sig_rx;
uniform vec4 u_meas; // syncScan, burst m0, burst m1, 0
void main() {
  int n = int(gl_FragCoord.y);
  float spc = u_geo2.z;
  int scan = int(u_meas.x);
  float tip = 0.0, edge = -1.0, tipSum = 0.0, tipN = 0.0;
  for (int x = 0; x < scan; x++) {
    vec4 r = texelFetch(u_sig_rx, ivec2(x, n), 0);
    tip = min(tip, r.r);
    if (r.r < -0.20) { tipSum += r.r; tipN += 1.0; }
    if (edge < 0.0 && r.r < -0.18 && r.g > 0.12) edge = float(x);
  }
  // DEVIATION (NOTES-signal #14): the spec's syncTip is the raw minimum, but the
  // discriminator carries the always-on FM noise floor, and the minimum of ~120
  // noisy samples sits ~3σ below the true tip (σ doubles in HI where fd halves).
  // That biased AGC to ≈0.90 (SD) / ≈0.81 (HI) on a CLEAN signal and darkened
  // the whole picture, against the spec's own validation "agc → 1". The sync
  // plateau's MEAN is the unbiased tip; lines with no real plateau (tear, no
  // sync) keep the raw minimum, so damage still reads as lost sync depth.
  if (tipN >= 4.0) tip = tipSum / tipN;
  int m0 = int(u_meas.y), m1 = int(u_meas.z);
  float Sc = 0.0, Ss = 0.0, Cs = 0.0;
  for (int x = m0; x < m1; x++) {
    vec4 r = texelFetch(u_sig_rx, ivec2(x, n), 0);
    float th = TAU * float(x) / spc;
    Sc += r.r * cos(th); Ss += r.r * sin(th); Cs += r.g;
  }
  float N = float(max(m1 - m0, 1));
  float ph = (abs(Sc) + abs(Ss)) > 1e-12 ? atan(-Ss, Sc) : 0.0;
  float ab = length(vec2(Sc, Ss)) / (0.5 * N);
  float bl = smoothstep(0.018, 0.12, ab) * clamp(Cs / N, 0.0, 1.0);
  int X0 = int(u_geo.z), X1 = X0 + int(u_geo2.x);
  float cs = 0.0, cn = 0.0;
  for (int x = X0; x < X1; x += 8) { cs += texelFetch(u_sig_rx, ivec2(x, n), 0).g; cn += 1.0; }
  o_color = vec4(edge, -tip, ph, min(bl, cs / max(cn, 1.0)));
}
`
  );
}

const ANALYZE_COMMON = `
uniform sampler2D u_sig_meas;
uniform sampler2D u_prev_sig_rxState;
uniform vec4 u_an; // hClamp (90·sx), vroll, vband, AGC speed ×
uniform vec4 u_an2; // roll speed ×, 0, 0, 0
struct RX { float hP; float hV; float bP; float bL; float agc; float vP; float vV; float cL; };
float wrapPi(float a) { return a - TAU * floor((a + PI) / TAU); }
bool bad(vec4 v) { return any(isnan(v)) || any(isinf(v)); }
RX loadState() {
  vec4 a = texelFetch(u_prev_sig_rxState, ivec2(0, 0), 0);
  vec4 b = texelFetch(u_prev_sig_rxState, ivec2(1, 0), 0);
  if (bad(a) || bad(b)) { a = vec4(0.0); b = vec4(0.0); }
  // Stored as offsets from the initial state so a cleared texture == initial state.
  return RX(a.x, a.y, a.z, 1.0 - a.w, 1.0 + b.x, b.y, b.z, 1.0 - b.w);
}
vec4 stepLine(inout RX r, vec4 m) {
  float depth = m.y;
  float syncLock = smoothstep(0.10, 0.34, depth);
  if (m.x >= 0.0) {
    float err = m.x - r.hP;
    r.hV = 0.82 * r.hV + 0.018 * err;
    r.hP += r.hV + 0.16 * err;
  } else {
    r.hP += r.hV;
    r.hV *= 1.008;
    syncLock = 0.0;
  }
  r.hV = clamp(r.hV, -2.0 * u_an.x, 2.0 * u_an.x);
  r.hP = clamp(r.hP, -u_an.x, u_an.x);
  float e = wrapPi(m.z - r.bP);
  r.bP = wrapPi(r.bP + e * mix(0.035, 1.0, m.w));
  r.bL = mix(0.985 * r.bL, m.w, 0.24);
  r.cL = mix(r.cL, m.w, 0.08);
  float target = clamp(0.40 / max(depth, 0.08), 0.55, 2.8);
  r.agc += (target - r.agc) * ((0.025 + 0.08 * syncLock) * u_an.w);
  return vec4(r.hP, r.agc, r.bP, min(syncLock, min(r.bL, r.cL)));
}
`;

function rxStateFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    ANALYZE_COMMON +
    `
void main() {
  RX r = loadState();
  int L = int(u_geo.y);
  int vband = int(u_an.z);
  float ev = 0.0;
  for (int n = 0; n < L; n++) {
    vec4 m = texelFetch(u_sig_meas, ivec2(0, n), 0);
    stepLine(r, m);
    if (n < vband) ev += m.y;
  }
#if SD_FROZEN
  float vLock = smoothstep(2.4, 3.4, ev);
#else
  float vLock = smoothstep(2.4, 3.4, ev * 9.0 / float(vband));
#endif
  float R = u_an.y;
  if (R > 0.0 && vLock < 0.9) {
    float nu = Hn(tfI(), 9, 71, SEED) - 0.5;
#if SD_FROZEN
    float target = (1.0 + 21.0 * pow(R, 1.3) + 1.5 * nu) * u_an2.x;
#else
    float target = (1.0 + 38.0 * pow(R, 1.2) + nu * (1.0 + 1.5 * R)) * u_sy * u_an2.x;
#endif
    r.vV += (target - r.vV) * 0.10;
    r.vP += r.vV;
  } else {
    r.vV *= 0.72;
    r.vP *= 0.84;
  }
  r.vP = r.vP - u_geo.y * trunc(r.vP / u_geo.y);
  if (int(gl_FragCoord.x) == 0) o_color = vec4(r.hP, r.hV, r.bP, 1.0 - r.bL);
  else o_color = vec4(r.agc - 1.0, r.vP, r.vV, 1.0 - r.cL);
}
`
  );
}

function linesFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    ANALYZE_COMMON +
    `
void main() {
  int target = int(gl_FragCoord.y);
  RX r = loadState();
  vec4 o = vec4(0.0, 1.0, 0.0, 1.0);
  for (int n = 0; n <= target; n++) o = stepLine(r, texelFetch(u_sig_meas, ivec2(0, n), 0));
  o_color = o;
}
`
  );
}

function demodFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_sig_rx;
uniform sampler2D u_sig_lines;
uniform vec4 u_dem; // taps N, drift, comb amount (1 - chromaBleed), wire gain gS
uniform float u_hann[64];
vec4 demodLine(int n, int c, vec4 ls) {
  int N = int(u_dem.x);
  float spc = u_geo2.z;
  float ph0 = TAU * float(c - N / 2) / spc + ls.z + u_dem.y * mix(0.25, 1.0, 1.0 - ls.w);
  vec2 p = vec2(cos(ph0), sin(ph0));
  vec2 rot = vec2(cos(TAU / spc), sin(TAU / spc));
  float g = ls.y * u_dem.w;
  float sw = 0.0, sy = 0.0, si = 0.0, sq = 0.0, sc = 0.0;
  for (int k = 0; k < N; k++) {
    vec4 v = texelFetch(u_sig_rx, ivec2(c - N / 2 + k, n), 0);
    float w = u_hann[k];
    float wire = v.r * g;
    sw += w; sy += w * wire; si += w * wire * p.x; sq += w * wire * p.y; sc += w * v.g;
    p = vec2(p.x * rot.x - p.y * rot.y, p.x * rot.y + p.y * rot.x);
  }
  return vec4((sy / sw - 0.075) / 0.75, (2.0 * si / sw) / 0.35, (2.0 * sq / sw) / 0.35, sc / sw);
}
void main() {
  int X0 = int(u_geo.z), Y0 = int(u_geo.w), Wa = int(u_geo2.x);
  int N = int(u_dem.x);
  int c = clamp(X0 + int(gl_FragCoord.x), X0 + N / 2, X0 + Wa - N / 2);
  int n = Y0 + int(gl_FragCoord.y);
  vec4 ls = texelFetch(u_sig_lines, ivec2(0, n), 0);
  vec4 lp = texelFetch(u_sig_lines, ivec2(0, max(n - 1, 0)), 0);
  vec4 cur = demodLine(n, c, ls);
  vec4 prv = demodLine(max(n - 1, 0), c, lp);
  cur.yz = mix(cur.yz, 0.5 * (cur.yz + prv.yz), u_dem.z);
  o_color = cur;
}
`
  );
}

function decodeFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_sig_demod;
uniform sampler2D u_sig_lines;
uniform sampler2D u_sig_rx;
uniform sampler2D u_sig_rxState;
uniform sampler2D u_source;
uniform vec4 u_dec; // taps N, burn, chromaGain, signalClean
uniform vec4 u_dec2; // soften, line blend ×, 0, 0
vec3 decodeLine(int line) {
  int X0 = int(u_geo.z), Y0 = int(u_geo.w);
  float Wa = u_geo2.x;
  float N = u_dec.x;
  vec4 ls = texelFetch(u_sig_lines, ivec2(0, line), 0);
  float ax = float(X0) + v_uv.x * Wa + ls.x;
  float cf = clamp(ax, float(X0) + 0.5 * N, float(X0) + Wa - 1.0 - 0.5 * N);
  float fl = floor(cf);
  int ci = int(fl);
  vec4 d0 = texelFetch(u_sig_demod, ivec2(ci - X0, line - Y0), 0);
  vec4 d1 = texelFetch(u_sig_demod, ivec2(ci + 1 - X0, line - Y0), 0);
  vec4 d = mix(d0, d1, cf - fl);
  float cLock = mix(0.32, 1.0, clamp(ls.w * d.w, 0.0, 1.0));
  vec3 yiq = vec3(d.x * u_dec.y, d.yz * (u_dec.z * cLock));
  return knee(yiq2rgb(yiq));
}
void main() {
  int L = int(u_geo.y), Y0 = int(u_geo.w), Y1 = Y0 + int(u_geo2.y);
  float vP = texelFetch(u_sig_rxState, ivec2(1, 0), 0).y;
  float aL = float(Y0) + (1.0 - v_uv.y) * u_geo2.y + vP;
  int li = int(floor(aL));
#if !PROGRESSIVE
  int parity = int(u_clk.y + 0.5) & 1;
  li = (li & ~1) | parity;
#endif
  li = ((li % L) + L) % L;
  vec3 rgb;
  if (li < Y0 || li >= Y1) {
    float s = texelFetch(u_sig_rx, ivec2(int(u_geo.z), li), 0).r;
    rgb = vec3(clamp(0.018 + 0.035 * s, 0.0, 0.08));
  } else {
    rgb = decodeLine(li);
#if !PROGRESSIVE
    float sigma = (0.95 + 0.85 * u_dec2.x) * u_dec2.y;
    float cellc = 2.0 * floor(aL / 2.0) + 1.0;
    float d = aL - cellc;
    float wUp = exp(-2.0 * (1.0 - d) / (sigma * sigma));
    float wDn = exp(-2.0 * (1.0 + d) / (sigma * sigma));
    float ws = 1.0;
    if (wUp > 0.02) { rgb += wUp * decodeLine(clamp(li + 2, Y0, Y1 - 1)); ws += wUp; }
    if (wDn > 0.02) { rgb += wDn * decodeLine(clamp(li - 2, Y0, Y1 - 1)); ws += wDn; }
    rgb /= ws;
#endif
  }
  if (u_dec.w > 0.0) rgb = mix(rgb, texture(u_source, v_uv).rgb, u_dec.w);
  o_color = vec4(clamp(rgb, 0.0, 1.0), 1.0);
}
`
  );
}

// ---------------------------------------------------------------------------
// Post sharpen, mod waves + blend, feedback
// ---------------------------------------------------------------------------

function sharpenFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_sig_dec;
uniform float u_sharpGain;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 mx = textureSize(u_sig_dec, 0) - 1;
  vec3 c = texelFetch(u_sig_dec, p, 0).rgb;
  vec3 cr = texelFetch(u_sig_dec, clamp(p + ivec2(1, 0), ivec2(0), mx), 0).rgb
          + texelFetch(u_sig_dec, clamp(p - ivec2(1, 0), ivec2(0), mx), 0).rgb
          + texelFetch(u_sig_dec, clamp(p + ivec2(0, 1), ivec2(0), mx), 0).rgb
          + texelFetch(u_sig_dec, clamp(p - ivec2(0, 1), ivec2(0), mx), 0).rgb;
  o_color = vec4(clamp(c + (c - 0.25 * cr) * u_sharpGain, 0.0, 1.0), 1.0);
}
`
  );
}

const MOD_COMMON = `
uniform sampler2D u_sig_sharp;
uniform vec4 u_mod;  // waves·fine, react, alpha, t0
uniform vec4 u_mod2; // vertical, rgb, back, blend mode
uniform vec4 u_mod3; // mix, warm-up taps, 0, 0
const int BLK = ${MOD_BLOCK};
bool vert() { return u_mod2.x > 0.5; }
int walkLen() { ivec2 s = textureSize(u_sig_sharp, 0); return vert() ? s.x : s.y; }
ivec2 walkPix(int k, int cr) {
  ivec2 s = textureSize(u_sig_sharp, 0);
  if (vert()) return ivec2(u_mod2.z > 0.5 ? s.x - 1 - k : k, cr);
  int ytd = u_mod2.z > 0.5 ? s.y - 1 - k : k;
  return ivec2(cr, s.y - 1 - ytd);
}
vec4 lanes(ivec2 p) { vec3 c = texelFetch(u_sig_sharp, p, 0).rgb; return vec4(c, luma(c)); }
vec4 incr(vec4 v) { return vec4(u_mod.x / float(walkLen())) + u_mod.y * v; }
`;

function modBlockFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    MOD_COMMON +
    `
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int b = vert() ? p.x : p.y;
  int cr = vert() ? p.y : p.x;
  int L = walkLen();
  if (b * BLK >= L) discard;
  vec4 s = vec4(0.0);
  for (int k = b * BLK; k < min(b * BLK + BLK, L); k++) s += incr(lanes(walkPix(k, cr)));
  o_color = fract(s);
}
`
  );
}

function modPrefixFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    MOD_COMMON +
    `
uniform sampler2D u_sig_modBlk;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  int b = vert() ? p.x : p.y;
  int cr = vert() ? p.y : p.x;
  if (b * BLK >= walkLen()) discard;
  vec4 s = vec4(0.0);
  for (int j = 0; j < b; j++) s = fract(s + texelFetch(u_sig_modBlk, vert() ? ivec2(j, cr) : ivec2(cr, j), 0));
  o_color = s;
}
`
  );
}

function modFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    MOD_COMMON +
    `
uniform sampler2D u_sig_modPre;
void main() {
  ivec2 p = ivec2(gl_FragCoord.xy);
  ivec2 s = textureSize(u_sig_sharp, 0);
  int k, cr;
  if (vert()) { k = u_mod2.z > 0.5 ? s.x - 1 - p.x : p.x; cr = p.y; }
  else { int ytd = s.y - 1 - p.y; k = u_mod2.z > 0.5 ? s.y - 1 - ytd : ytd; cr = p.x; }
  int b = k / BLK;
  vec4 ph = vec4(u_mod.w) + vec4(0.0, 0.23, 0.47, 0.0)
          + texelFetch(u_sig_modPre, vert() ? ivec2(b, cr) : ivec2(cr, b), 0);
  vec4 vk = vec4(0.0);
  for (int j = b * BLK; j <= k; j++) { vk = lanes(walkPix(j, cr)); ph += incr(vk); }
  float a = u_mod.z;
  vec4 sk = vk * (0.5 + 0.5 * sin(TAU * ph));
  vec4 e = a * sk;
  vec4 phj = ph;
  vec4 prevInc = incr(vk);
  float wj = a;
  int warm = int(u_mod3.y);
  for (int j = 1; j < 48; j++) {
    if (j >= warm || k - j < 0) break;
    phj -= prevInc;
    vec4 v = lanes(walkPix(k - j, cr));
    wj *= 1.0 - a;
    e += wj * v * (0.5 + 0.5 * sin(TAU * phj));
    prevInc = incr(v);
  }
  vec4 outv = clamp(2.0 * e + (sk - e), 0.0, 1.0);
  vec3 m = u_mod2.y > 0.5 ? outv.rgb : vec3(outv.w);
  vec3 orig = texelFetch(u_sig_sharp, p, 0).rgb;
  int mode = int(u_mod2.w + 0.5);
  vec3 r;
  if (mode == 1) r = pow(clamp(3.5 * max(m - orig, 0.0), 0.0, 1.0), vec3(0.7));
  else if (mode == 2) r = 1.0 - (1.0 - orig) * (1.0 - m);
  else if (mode == 3) r = clamp(orig + m, 0.0, 1.0);
  else r = m;
  o_color = vec4(clamp(mix(orig, r, u_mod3.x), 0.0, 1.0), 1.0);
}
`
  );
}

function feedbackFrag(tier: RasterTier): string {
  return (
    prelude(tier) +
    `
uniform sampler2D u_sig_mod;
uniform sampler2D u_prev_decoded;
uniform vec4 u_fb;  // mix k, zoom, rotate, hue
uniform vec4 u_fb2; // loop gain, aspect, transX, transY
void main() {
  float k = u_fb.x;
  vec3 cur = texture(u_sig_mod, v_uv).rgb;
  vec2 c = v_uv - 0.5;
  c.x *= u_fb2.y;
  float cs = cos(u_fb.z), sn = sin(u_fb.z);
  c = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs);
  c /= max(u_fb.y, 1e-3);
  c.x /= u_fb2.y;
  c += u_fb2.zw;
  vec3 pv = rgb2yiq(texture(u_prev_decoded, clamp(c + 0.5, 0.0, 1.0)).rgb);
  float hc = cos(u_fb.w), hs = sin(u_fb.w);
  pv.yz = vec2(pv.y * hc - pv.z * hs, pv.y * hs + pv.z * hc);
  vec3 loopv = yiq2rgb(pv) * u_fb2.x * mix(0.75, 1.35, k);
  float inK = mix(1.0, 0.15, smoothstep(0.40, 1.0, k));
  vec3 o = max(cur * inK, loopv);
  vec3 y = rgb2yiq(o);
  y.yz *= 1.0 + 1.6 * smoothstep(0.5, 1.0, k);
  o_color = vec4(clamp(yiq2rgb(y), 0.0, 1.0), 1.0);
}
`
  );
}

// ---------------------------------------------------------------------------
// Pass graph
// ---------------------------------------------------------------------------

/** Last chunk column the state scan fills (column 1 even when NC is 1). */
const bendLastColumn = (NC: number): number => Math.max(1, NC - 1);

function bendSetup(tier: RasterTier, ctx: PassCtx, sp: SignalParams) {
  const d = rasterDerived(ctx.raster);
  const fs = FS_SD_MHZ * d.sx;
  const { K, NC } = bendChunks(d.activeW, bendStateWidth(tier));
  const D = bendDelaySamples(sp.bendDelayUs, fs);
  return {
    K,
    NC,
    // Columns per scan draw: column c reads the state `lookback + 1` columns
    // back, so that many consecutive columns never depend on each other.
    step: bendLookback(D, K) + 1,
    u: {
      u_bend: [sp.bendWet, bendDrive(sp.bendBoost, ctx.outW, tier !== 0), sp.bendFb, D],
      u_bend2: [sp.bendFreq, sp.bendQ, fs, K],
      u_bend3: [sp.bendLo, sp.bendHi, bendRcBandwidth(sp.bendMotion), bendLookback(D, K)],
    } as U,
  };
}

function numMips(w: number, h: number): number {
  return Math.floor(Math.log2(Math.max(1, w, h))) + 1;
}

/** Mip level the encoder reads the (glow-out) source at: 0 except for a wide output off SD. */
function encodeSourceLod(tier: RasterTier, ctx: PassCtx): number {
  return tier === 0 ? 0 : Math.log2(Math.max(ctx.outW / 1440, 1));
}

/** True when the encoder needs the mipmapped glow-out copy of the source. */
function glowActive(tier: RasterTier, ctx: PassCtx, sp: SignalParams): boolean {
  return sp.postGlow > 0 || sp.halation > 0 || (tier !== 0 && ctx.outW > 1440);
}

export function buildSignalPasses(tier: RasterTier): TubesetPass[] {
  const S = (ctx: PassCtx) => resolveSignal(ctx.p);
  const passes: TubesetPass[] = [
    {
      id: 'sig.glowExtract',
      out: 'sig.glowHalo',
      inputs: ['source'],
      target: { size: { kind: 'source' }, format: 'rgba16f', mips: true },
      frag: glowExtractFrag(tier),
      uniforms: (ctx) => ({ u_glowKnee: S(ctx).glowThreshold }),
      enabled: (ctx) => {
        const sp = S(ctx);
        return sp.postGlow > 0 || sp.halation > 0;
      },
      bypass: 'source',
    },
    {
      id: 'sig.glow',
      out: 'sig.glowOut',
      inputs: ['source', 'sig.glowHalo'],
      target: { size: { kind: 'source' }, format: 'rgba16f', mips: true },
      frag: glowFrag(tier),
      uniforms: (ctx) => {
        const sp = S(ctx);
        return {
          u_glow: [sp.postGlow, sp.halation, halationMaxLod(numMips(ctx.srcW, ctx.srcH), sp.halationRadius), sp.postGlowSpread],
          u_haloTint: halationTint(sp.halationTint),
        };
      },
      enabled: (ctx) => glowActive(tier, ctx, S(ctx)),
      bypass: 'source',
      // Glow and halation read the extracted halo at their spread / radius lod.
      mipInputs: ['sig.glowHalo'],
    },
    {
      id: 'sig.snow',
      out: 'sig.snow',
      inputs: ['source', 'prev:sig.snow'],
      target: { size: { kind: 'active' }, format: 'rgba16f', persistent: true },
      frag: snowFrag(tier),
      // The encoder reads snow only when it is on (u_enc2.y); off, the field
      // would be all zeros, and re-enabling reads black history either way.
      enabled: (ctx) => S(ctx).snowAmt > 0,
      bypass: 'source',
      uniforms: (ctx) => {
        const sp = S(ctx);
        const c = signalClock(ctx);
        const cell = snowCell(sp.snowSize, ctx.outW, tier === 0);
        return {
          ...common(ctx),
          u_snow: [sp.snowAmt, cell, sp.snowPool, sp.snowFloor],
          u_snow2: [snowRetention(sp.snowPool, c.fps), c.fieldCount, c.lockT, 0],
          u_res: [ctx.outW, ctx.outH, 0, 0],
        };
      },
    },
    {
      id: 'sig.encode',
      out: 'sig.wave',
      inputs: ['sig.glowOut', 'sig.snow'],
      target: { size: { kind: 'raster' }, format: 'r32f', filter: 'nearest' },
      frag: encodeFrag(tier),
      uniforms: (ctx) => {
        const sp = S(ctx);
        const d = rasterDerived(ctx.raster);
        const lod = encodeSourceLod(tier, ctx);
        return {
          ...common(ctx),
          ...damageUniforms(sp, ctx),
          u_enc: [sp.leftEdge, sp.topSpectral, sp.chromaBleed, sp.grit],
          u_enc2: [lod, sp.snowAmt > 0 ? 1 : 0, d.burst0, d.burst1],
          u_gritCell: 104 * sp.gritSize,
        };
      },
      // The source is read at mip `lod`, which is above 0 only for a wide
      // output at HI / SOURCE (the reason glowActive() runs sig.glow there).
      mipInputs: (ctx) => (encodeSourceLod(tier, ctx) > 0 ? ['sig.glowOut'] : []),
    },
    {
      id: 'sig.transportPre',
      out: 'sig.pre',
      inputs: ['sig.wave'],
      target: { size: { kind: 'raster' }, format: 'rg32f', filter: 'nearest' },
      frag: transportPreFrag(tier),
      uniforms: (ctx) => ({ ...common(ctx), ...damageUniforms(S(ctx), ctx) }),
    },
    {
      id: 'sig.bendState',
      out: 'sig.bendSt',
      inputs: ['sig.pre', 'self'],
      target: { size: { kind: 'lines', w: bendStateWidth(tier) }, format: 'rgba32f', filter: 'nearest' },
      frag: bendStateFrag(tier),
      uniforms: (ctx) => {
        const b = bendSetup(tier, ctx, S(ctx));
        return { ...common(ctx), ...b.u, u_bendLast: bendLastColumn(b.NC) };
      },
      enabled: (ctx) => S(ctx).bendWet > 0,
      bypass: 'sig.pre',
      iterations: (ctx) => {
        const b = bendSetup(tier, ctx, S(ctx));
        return Math.ceil(bendLastColumn(b.NC) / b.step);
      },
    },
    {
      id: 'sig.bend',
      out: 'sig.bent',
      inputs: ['sig.pre', 'sig.bendSt'],
      target: { size: { kind: 'raster' }, format: 'rg32f', filter: 'nearest' },
      frag: bendFrag(tier),
      uniforms: (ctx) => ({ ...common(ctx), ...bendSetup(tier, ctx, S(ctx)).u }),
      enabled: (ctx) => S(ctx).bendWet > 0,
      bypass: 'sig.pre',
    },
    {
      id: 'sig.fm',
      out: 'sig.rx',
      inputs: ['sig.bent', 'sig.wave'],
      target: { size: { kind: 'raster' }, format: 'rg32f', filter: 'nearest' },
      frag: fmFrag(tier),
      uniforms: (ctx) => {
        const d = rasterDerived(ctx.raster);
        return {
          ...common(ctx),
          ...damageUniforms(S(ctx), ctx),
          u_fm: [FM_CARRIER / d.sx, FM_DEVIATION / d.sx, 0, 0],
        };
      },
    },
    {
      id: 'sig.measure',
      out: 'sig.meas',
      inputs: ['sig.rx'],
      target: { size: { kind: 'lines', w: 1 }, format: 'rgba32f', filter: 'nearest' },
      frag: measureFrag(tier),
      uniforms: (ctx) => {
        const d = rasterDerived(ctx.raster);
        return { ...common(ctx), u_meas: [d.syncScan, d.mburst0, d.mburst1, 0] };
      },
    },
    {
      id: 'sig.analyze',
      out: 'sig.rxState',
      inputs: ['sig.meas', 'prev:sig.rxState'],
      target: { size: { kind: 'fixed', w: 2, h: 1 }, format: 'rgba32f', filter: 'nearest', persistent: true },
      frag: rxStateFrag(tier),
      uniforms: (ctx) => analyzeUniforms(ctx),
    },
    {
      id: 'sig.lineState',
      out: 'sig.lines',
      inputs: ['sig.meas', 'prev:sig.rxState'],
      target: { size: { kind: 'lines', w: 1 }, format: 'rgba32f', filter: 'nearest' },
      frag: linesFrag(tier),
      uniforms: (ctx) => analyzeUniforms(ctx),
    },
    {
      id: 'sig.demod',
      out: 'sig.demod',
      inputs: ['sig.rx', 'sig.lines'],
      target: { size: { kind: 'active' }, format: 'rgba32f', filter: 'nearest' },
      frag: demodFrag(tier),
      uniforms: (ctx) => {
        const sp = S(ctx);
        const N = decodeTaps(tier, ctx.raster);
        const aw = ctx.raster.activeX1 - ctx.raster.activeX0;
        const gS = tier === 2 && aw > 1440 ? 1 + 0.22 * (aw / 1440 - 1) : 1;
        return { ...common(ctx), u_dem: [N, sp.drift, 1 - sp.chromaBleed, gS], u_hann: hannWindow(N, 64) };
      },
    },
    {
      id: 'sig.decode',
      out: 'sig.dec',
      inputs: ['sig.demod', 'sig.lines', 'sig.rx', 'sig.rxState', 'source'],
      target: { size: { kind: 'output' }, format: 'rgba16f' },
      frag: decodeFrag(tier),
      uniforms: (ctx) => {
        const sp = S(ctx);
        return {
          ...common(ctx),
          u_dec: [decodeTaps(tier, ctx.raster), sp.burn, sp.chromaGain, sp.signalClean],
          u_dec2: [sp.soften, sp.scanBlend, 0, 0],
        };
      },
    },
    {
      id: 'sig.sharpen',
      out: 'sig.sharp',
      inputs: ['sig.dec'],
      target: { size: { kind: 'output' }, format: 'rgba16f' },
      frag: sharpenFrag(tier),
      uniforms: (ctx) => ({ u_sharpGain: postSharpenGain(S(ctx).postSharpen) }),
      enabled: (ctx) => S(ctx).postSharpen > 0,
      bypass: 'sig.dec',
    },
    {
      id: 'sig.modBlocks',
      out: 'sig.modBlk',
      inputs: ['sig.sharp'],
      target: { size: { kind: 'output' }, format: 'rgba32f', filter: 'nearest' },
      frag: modBlockFrag(tier),
      uniforms: (ctx) => modUniforms(ctx, S(ctx)),
      enabled: (ctx) => S(ctx).modMix > 0,
      bypass: 'sig.sharp',
    },
    {
      id: 'sig.modPrefix',
      out: 'sig.modPre',
      inputs: ['sig.sharp', 'sig.modBlk'],
      target: { size: { kind: 'output' }, format: 'rgba32f', filter: 'nearest' },
      frag: modPrefixFrag(tier),
      uniforms: (ctx) => modUniforms(ctx, S(ctx)),
      enabled: (ctx) => S(ctx).modMix > 0,
      bypass: 'sig.sharp',
    },
    {
      id: 'sig.mod',
      out: 'sig.mod',
      inputs: ['sig.sharp', 'sig.modPre'],
      target: { size: { kind: 'output' }, format: 'rgba16f' },
      frag: modFrag(tier),
      uniforms: (ctx) => modUniforms(ctx, S(ctx)),
      enabled: (ctx) => S(ctx).modMix > 0,
      bypass: 'sig.sharp',
    },
    {
      id: 'sig.feedback',
      out: 'decoded',
      inputs: ['sig.mod', 'prev:decoded'],
      target: { size: { kind: 'output' }, format: 'rgba16f', persistent: true },
      frag: feedbackFrag(tier),
      uniforms: (ctx) => {
        const sp = S(ctx);
        return {
          u_fb: [sp.fbMix, sp.fbZoom, sp.fbRotate, sp.fbHue],
          u_fb2: [sp.fbLoopGain, ctx.outW / Math.max(ctx.outH, 1), 0, 0],
        };
      },
      enabled: (ctx) => S(ctx).fbMix >= 0.02,
      bypass: 'sig.mod',
    },
  ];
  return passes;
}

function analyzeUniforms(ctx: PassCtx): U {
  const d = rasterDerived(ctx.raster);
  const sp = resolveSignal(ctx.p);
  return { ...common(ctx), u_an: [90 * d.sx, sp.vroll, d.vbiEnd, sp.agcSpeed], u_an2: [sp.rollSpeed, 0, 0, 0] };
}

function modUniforms(ctx: PassCtx, sp: SignalParams): U {
  return {
    ...common(ctx),
    u_mod: [sp.modWaves * Math.max(MOD_FINE, 0.1), sp.modReact, sp.modAlpha, 0.04 * ctx.time * sp.modSpeed],
    u_mod2: [sp.modVertical ? 1 : 0, sp.modRgb ? 1 : 0, sp.modBack ? 1 : 0, sp.modBlend],
    u_mod3: [sp.modMix, modWarmup(sp.modAlpha), 0, 0],
  };
}
