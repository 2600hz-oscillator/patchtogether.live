// packages/web/src/lib/video/tubeset/display-passes.ts
//
// TUBESET display chain: decoded picture → lit phosphor raster → phosphor
// bloom → faceplate glow → glass → master mix → 'final' (output size,
// premultiplied RGBA). Specs: 10-crt-core.md, 20-glass-bloom-post.md (P4–P7),
// 50-host-params.md §1 (param → uniform transforms).
//
// Coordinates: all per-pixel maths run in "spec space" (screen uv 0..1, y
// DOWN, pixel p = signed display pixel). Fetches convert to GL (y up).
// The lit / emission / glow textures are padded by DISPLAY_PAD·outH on every
// side so blur light can spill past the raster edge; consumers derive the
// padding origin from the bound texture size, so only the CRT pass depends on
// the pipeline's padding rounding (see padPixels()).

import type { PassCtx, TubesetPass, TubesetResolved } from './types';
import {
  DISPLAY_PAD,
  PERSIST_EPS,
  TUBE_SEED,
  blurLod,
  blurScale,
  clamp,
  clamp01,
  convergeShiftPx,
  flashState,
  flickerGain,
  geometryActive,
  glassScatterFrac,
  glowSigmas,
  mainsFor,
  maskPitch,
  masterIsBypass,
  mix,
  p22DecayPerFrame,
  p22TauFields,
  padPixels,
  phosphorBloomFrac,
  phosphorBloomSigma,
  phosphorResolve,
  proceduralMeans,
  pv,
  resolveDisplayUniforms,
  rgbSplitOffset,
  screenPulseEps,
  screenPulseFrame,
  screenPulseMean,
  screenPulseN,
  slotColourRetention,
  snapRefresh,
  snapShutter,
  tubeClocks,
  vignetteK,
  CURVE_K,
  type DisplayUniforms,
} from './display-math';
import { maskNormalisation } from './mask';

// ---------------------------------------------------------------------------
// Shared GLSL
// ---------------------------------------------------------------------------

const HEADER = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_uv;
out vec4 o_color;
uniform vec2 u_res; // module output size (W,H) in px
#define GA 2.39996323
#define TAU 6.28318530718
vec3 lin3(vec3 c) { return pow(max(c, vec3(0.0)), vec3(2.2)); }
vec3 delin3(vec3 c) { return pow(max(c, vec3(0.0)), vec3(1.0 / 2.2)); }
float luma(vec3 c) { return dot(c, vec3(0.299, 0.587, 0.114)); }
float hashU(uint x, uint y, uint n, uint s) {
  uint h = (x * 0x9E3779B1u) ^ (y * 0x85EBCA77u) ^ (n * 0xC2B2AE3Du) ^ (s * 0x27D4EB2Fu);
  h ^= h >> 15u; h *= 0x2C1B3C6Du; h ^= h >> 12u; h *= 0x297A2D39u; h ^= h >> 15u;
  return float(h & 0xFFFFFFu) / 16777216.0;
}
// spec uv (y down, 0..1 over the active picture) -> GL uv of a padded texture
vec2 padUV(vec2 uv, vec2 storeSize) {
  vec2 o = 0.5 * (storeSize - u_res);
  return vec2((uv.x * u_res.x + o.x) / storeSize.x, 1.0 - (uv.y * u_res.y + o.y) / storeSize.y);
}
// finite-field sampling: outside the storage (or non-finite) reads transparent black
vec4 zeroOut(sampler2D t, vec2 suv, float lod) {
  if (any(isnan(suv)) || any(isinf(suv)) || any(lessThan(suv, vec2(0.0))) || any(greaterThan(suv, vec2(1.0)))) return vec4(0.0);
  return textureLod(t, suv, lod);
}
`;

const GEOMETRY = /* glsl */ `
uniform float u_geoCurve; // crtCurve * per-type scale
uniform float u_geoZoom;
uniform float u_geoLin;
vec2 tubeWarp(vec2 uv) {
  vec2 c = uv * 2.0 - 1.0;
  c /= 1.0 + 0.12 * u_geoZoom;
  if (u_geoLin != 0.0) {
    c.x += 0.09 * u_geoLin * (1.0 - c.x * c.x);
    c.y += 0.05 * u_geoLin * (1.0 - c.y * c.y);
  }
  float A = u_res.x / u_res.y;
  float rn = (A * A * c.x * c.x + c.y * c.y) / (A * A + 1.0);
  c *= 1.0 + u_geoCurve * (0.035 * rn + 0.16 * rn * rn);
  return 0.5 * c + 0.5;
}
vec4 rasterD(vec2 uv) { vec2 g = tubeWarp(uv); return vec4(g.x, 1.0 - g.x, g.y, 1.0 - g.y); }
float edgeCoverage(vec4 Dc, vec4 xp, vec4 xm, vec4 yp, vec4 ym) {
  vec4 fp = max(abs(xp - xm) + abs(yp - ym), vec4(1e-8));
  vec4 c = clamp(Dc / fp + 0.5, 0.0, 1.0);
  return c.x * c.y * c.z * c.w;
}
`;

// ---------------------------------------------------------------------------
// CRT raster pass (padded, premultiplied, mipmapped, persistent)
// ---------------------------------------------------------------------------

const CRT_FRAG =
  HEADER +
  GEOMETRY +
  /* glsl */ `
uniform sampler2D u_decoded;
uniform sampler2D u_mask;
uniform vec2 u_mask_size;
uniform sampler2D u_prev_disp_lit;
uniform float u_pad;
uniform float u_geoActive;
uniform float u_type;
uniform float u_typeTrunc;
uniform float u_pitch;
uniform float u_maskAmt;
uniform float u_maskNorm;
uniform float u_pc;
uniform float u_resolve;
uniform float u_mMean;
uniform float u_conv;
uniform vec2 u_convDir;   // 1.118*(cos th, sin th), spec space
uniform float u_convFlat; // Static Shift in px (0 = stock)
uniform vec2 u_split;     // RGB split offset, uv (y/W quirk applied host-side)
uniform float u_soften;
uniform float u_softR;    // Soft Size (stock 1)
uniform float u_hum;
uniform vec2 u_humRate;   // hum speed ×, hum bands (stock 1, 1)
uniform float u_mt;
uniform float u_phosConv;
uniform float u_tbeAmp;
uniform float u_hvSin;
uniform float u_breathK;
uniform float u_smearK;
uniform float u_tubeField;
uniform float u_seed;
uniform float u_moire;
uniform vec2 u_moireK;    // sensor pitch ratio (stock 1.06), drift rad/s (stock 1.5)
uniform float u_rainbow;
uniform vec2 u_rainbowK;  // stripes (stock 3.2), speed Hz (stock 1.25)
uniform float u_flashOn;
uniform float u_flashE;
uniform vec4 u_flash1;
uniform float u_flash1I;
uniform float u_flash2On;
uniform vec4 u_flash2;
uniform float u_flash2I;
uniform vec2 u_flashAxis;
uniform float u_sp;
uniform float u_spGainK;
uniform float u_spReadout;
uniform float u_spTheta;
uniform float u_spLines;
uniform float u_spN;
uniform float u_spEps;
uniform vec3 u_spTau;
uniform vec3 u_spMean;
uniform float u_spBeam;
uniform float u_spSlipC;
uniform float u_spYab;
uniform float u_spBNew;
uniform float u_spRipple;
uniform float u_spRippleW;
uniform float u_spTubeTime;
uniform float u_spRefresh;
uniform float u_persistOn;
uniform vec3 u_persist;

vec3 srcAt(vec2 q) { return texture(u_decoded, vec2(q.x, 1.0 - q.y)).rgb; }
vec3 tapConv(vec2 q, vec2 dR, vec2 dB, bool conv) {
  if (!conv) return srcAt(q);
  return vec3(srcAt(q + dR).r, srcAt(q).g, srcAt(q + dB).b);
}
vec3 applyMask(vec3 L, vec3 m, float amt, float mMean) {
  vec3 fill = 0.85 * smoothstep(vec3(0.18), vec3(0.85), L);
  vec3 mEff = mix(m, vec3(1.0), fill);
  vec3 meanEff = mix(vec3(mMean), vec3(1.0), fill);
  vec3 num = mix(vec3(1.0), mEff, amt);
  vec3 den = max(mix(vec3(1.0), meanEff, amt), vec3(0.30));
  return L * num / den;
}
vec3 onehot(float col) {
  float c = mod(col, 3.0);
  return c < 0.5 ? vec3(1.0, 0.0, 0.0) : (c < 1.5 ? vec3(0.0, 1.0, 0.0) : vec3(0.0, 0.0, 1.0));
}

vec3 slotMask(vec2 p, vec2 guv, float fold) {
  float pitch = u_pitch;
  vec2 tpo = (96.0 / pitch) / u_mask_size;
  vec2 st = (p + 0.5) * tpo;
  float lodM = log2(96.0 / pitch);
  float lodC = max(lodM - 2.0, 0.0);
  float line = floor(guv.y * u_res.y);
  float tbe = (hashU(uint(int(line)), uint(u_tubeField), 11u, uint(u_seed)) - 0.5) * u_tbeAmp;
  float breath = u_breathK * (guv.x - 0.5);
  float land = tbe + breath * u_hvSin;
  float smear = u_smearK * abs(breath);
  vec2 shift = vec2(0.0);
  if (u_phosConv > 0.0) {
    vec2 f = 2.0 * guv - 1.0;
    vec2 fA = vec2(f.x * u_res.x / u_res.y, f.y);
    float lf = length(fA);
    float r = clamp(lf / 1.41421356, 0.0, 1.0);
    vec2 dir = lf > 1e-6 ? fA / lf : vec2(0.0);
    shift = dir * (1.8 * u_phosConv * r * r) * pitch * tpo;
  }
  if (!(u_phosConv > 0.0 || max(abs(land), smear) > 1e-4)) {
    float tl = luma(textureLod(u_mask, st, lodM).rgb);
    float b = clamp(tl * u_maskNorm, 0.0, 1.6) * fold;
    vec3 txC = textureLod(u_mask, st, lodC).rgb;
    vec3 chroma = txC / max(luma(txC), 1e-4);
    return b * mix(vec3(1.0), chroma, u_pc);
  }
  vec3 gun = land * vec3(0.62, 1.0, 1.38) * tpo.x;
  vec2 sm = vec2(0.5 * smear * tpo.x, 0.0);
  vec2 oR = st + shift + vec2(gun.r, 0.0);
  vec2 oG = st + vec2(gun.g, 0.0);
  vec2 oB = st - shift + vec2(gun.b, 0.0);
  float lr = luma(0.5 * (textureLod(u_mask, oR - sm, lodM).rgb + textureLod(u_mask, oR + sm, lodM).rgb));
  float lg = luma(0.5 * (textureLod(u_mask, oG - sm, lodM).rgb + textureLod(u_mask, oG + sm, lodM).rgb));
  float lb = luma(0.5 * (textureLod(u_mask, oB - sm, lodM).rgb + textureLod(u_mask, oB + sm, lodM).rgb));
  vec3 cR = textureLod(u_mask, oR, lodC).rgb;
  vec3 cG = textureLod(u_mask, oG, lodC).rgb;
  vec3 cB = textureLod(u_mask, oB, lodC).rgb;
  vec3 own = vec3(cR.r / max(luma(cR), 1e-4), cG.g / max(luma(cG), 1e-4), cB.b / max(luma(cB), 1e-4));
  vec3 gc = mix(vec3(1.0), own, u_pc);
  return clamp(vec3(lr, lg, lb) * gc * u_maskNorm, 0.0, 1.6) * fold;
}

vec3 grilleMask(vec2 p) {
  vec2 xy = p + 0.5;
  float s = max(1.25, u_pitch / 3.0);
  float col = floor(xy.x / s);
  float e = 2.0 * abs(fract(xy.x / s) - 0.5);
  float ap = 1.0 - smoothstep(0.64, 0.84, e);
  float wd = min(abs(xy.y - u_res.y / 3.0), abs(xy.y - 2.0 * u_res.y / 3.0));
  float wire = mix(0.72, 1.0, smoothstep(0.35, 1.10, wd));
  return (0.045 + min(onehot(col) * ap * 1.62, vec3(1.62))) * wire;
}
vec3 deltaMask(vec2 p) {
  float q = max(1.45, u_pitch);
  vec2 w = (p + 0.5) / q;
  vec3 dmin = vec3(1e9);
  float r0 = floor(w.y / 0.8660254);
  for (int i = 0; i < 2; i++) {
    float r = r0 + float(i);
    float off = mod(r, 2.0) > 0.5 ? 0.5 : 0.0;
    float cy = r * 0.8660254;
    for (int c = 0; c < 3; c++) {
      float fc = float(c);
      float k = floor((w.x - fc - off) / 3.0 + 0.5);
      float cx = 3.0 * k + fc + off;
      dmin[c] = min(dmin[c], length(vec2(w.x - cx, w.y - cy)));
    }
  }
  vec3 d = 1.0 - smoothstep(vec3(0.34), vec3(0.48), dmin);
  return 0.040 + min(d * 1.68, vec3(1.68));
}
vec3 fineMask(vec2 p) {
  vec2 xy = p + 0.5;
  float s = max(1.30, u_pitch / 3.0);
  float rp = 1.72 * s;
  float col = floor(xy.x / s);
  float odd = mod(col, 2.0);
  float dx = 2.0 * abs(fract(xy.x / s) - 0.5);
  float dy = 2.0 * abs(fract(xy.y / rp + 0.5 * odd) - 0.5);
  float sh = max(0.0, dy - 0.30);
  float d = sqrt(dx * dx + sh * sh);
  float ap = 1.0 - smoothstep(0.62, 0.74, d);
  return 0.040 + min(onehot(col) * ap * 1.66, vec3(1.66));
}
vec3 squareMask(vec2 p) {
  vec2 xy = p + 0.5;
  float P = u_pitch;
  vec2 l = fract(xy / P) * P - 0.5 * P;
  float inside = 0.5 * P * 0.78 - max(abs(l.x), abs(l.y));
  float ap = smoothstep(-0.5, 0.5, inside);
  float un = 0.99 + 0.01 * sin(0.0019 * xy.x + 0.0013 * xy.y);
  return vec3(0.038 + 0.962 * ap * un);
}

float flashBand(vec4 b, float axis) {
  return smoothstep(b.x - b.z, b.x + b.z, axis) * (1.0 - smoothstep(b.y - b.w, b.y + b.w, axis));
}

vec3 spCur(float a) { return vec3(1.0 + u_spRipple * sin(u_spRippleW * (u_spTubeTime - a / u_spRefresh))); }

vec3 screenPulseGain(vec2 guv) {
  float A = u_res.x / u_res.y;
  float R = u_spReadout;
  float th = u_spTheta;
  float phase = abs(th) < 1e-7
    ? R * guv.y - guv.y - guv.x / u_spLines
    : (R - 1.0) * (guv.y * cos(th) - (guv.x - 0.5) * A * sin(th)) - guv.x / u_spLines;
  float N = u_spN;
  float eps = u_spEps;
  vec3 tau = u_spTau;
  float so = fract(u_spBeam + phase);
  vec3 Lt = vec3(0.0);
  if (u_spSlipC < 0.0) {
    for (int k = 0; k < 9; k++) {
      float a = so + float(k);
      float w = 1.0 - smoothstep(N - eps, N + eps, a);
      if (w <= 0.001) break;
      Lt += w * spCur(a) * (1.0 - exp(-a / tau));
    }
  } else {
    float c = u_spSlipC;
    float sn = fract(u_spBNew + phase);
    for (int k = 0; k < 9; k++) {
      float a = sn + float(k);
      if (a >= c) break;
      Lt += spCur(a) * (1.0 - exp(-a / tau));
    }
    bool missed = fract(-phase) > u_spYab;
    for (int k = 0; k < 9; k++) {
      float a = so + float(k);
      float w = 1.0 - smoothstep(N - eps, N + eps, a);
      if (w <= 0.001) break;
      if (a < c) continue;
      if (missed && a < c + 1.0) continue;
      Lt += w * spCur(a) * (1.0 - exp(-a / tau));
    }
  }
  vec3 q = exp(-1.0 / tau);
  vec3 eN = exp(-N / tau);
  float r = ceil(N - so) - (N - so);
  Lt += (1.0 - eN) * exp(-r / tau) / max(1.0 - q, vec3(1e-5));
  vec3 lit = Lt / u_spMean;
  vec3 g = max(1.0 + (lit - 1.0) * u_spGainK, vec3(0.0));
  return min(g, vec3(2.9)) + 1.2 * (1.0 - exp(-max(g - 2.9, vec3(0.0)) / 1.2));
}

void main() {
  float storeH = u_res.y + 2.0 * u_pad;
  vec2 pc = vec2(gl_FragCoord.x - u_pad, storeH - gl_FragCoord.y - u_pad); // = p + 0.5
  vec2 p = floor(pc);
  vec2 uv = pc / u_res;
  vec2 lim = 0.06 + 2.0 / u_res;
  if (any(lessThan(uv, -lim)) || any(greaterThan(uv, 1.0 + lim))) { o_color = vec4(0.0); return; }

  vec2 guv = tubeWarp(uv);
  float cov = 1.0;
  if (u_geoActive > 0.5) {
    vec2 h = 0.5 / u_res;
    cov = edgeCoverage(rasterD(uv), rasterD(uv + vec2(h.x, 0.0)), rasterD(uv - vec2(h.x, 0.0)),
                       rasterD(uv + vec2(0.0, h.y)), rasterD(uv - vec2(0.0, h.y)));
    if (cov <= 0.0) { o_color = vec4(0.0); return; }
  }

  // Convergence + RGB split offsets (green is the reference).
  vec2 dC = vec2(0.0);
  if (u_conv > 0.0) {
    vec2 f = 2.0 * guv - 1.0;
    float r = clamp(length(vec2(f.x * u_res.x / u_res.y, f.y)) / 1.41421356, 0.0, 1.0);
    float m = 0.0075 * u_res.x * u_conv * r * r;
    dC = m * u_convDir / u_res;
  }
  if (u_convFlat > 0.0) dC += u_convFlat * u_convDir / u_res;
  vec2 dR = dC + u_split;
  vec2 dB = -(dC + u_split);
  bool conv = any(notEqual(dR, vec2(0.0)));

  vec3 rgb = tapConv(guv, dR, dB, conv);

  // Beam softness: 11 converged taps, gamma space, weights sum 1.01.
  if (u_soften > 0.0) {
    vec2 e = vec2(1.8 / u_res.x, 1.0 / u_res.y) * (1.0 + 1.8 * u_soften) * u_softR;
    vec2 ex = vec2(e.x, 0.0);
    vec2 ey = vec2(0.0, e.y);
    vec3 blur = 0.24 * rgb
      + 0.17 * (tapConv(guv + ex, dR, dB, conv) + tapConv(guv - ex, dR, dB, conv))
      + 0.085 * (tapConv(guv + 2.0 * ex, dR, dB, conv) + tapConv(guv - 2.0 * ex, dR, dB, conv))
      + 0.10 * (tapConv(guv + ey, dR, dB, conv) + tapConv(guv - ey, dR, dB, conv))
      + 0.03 * (tapConv(guv + 2.0 * ey, dR, dB, conv) + tapConv(guv - 2.0 * ey, dR, dB, conv));
    rgb = mix(rgb, blur, u_soften);
  }

  // Exposure roll (hum) in gamma space, screen space.
  if (u_hum > 0.0) {
    float resp = pow(u_hum, 1.8);
    float band = fract(uv.y * u_humRate.y - u_mt / 6.0 * u_humRate.x);
    float T = exp(-pow((band - 0.5) * 3.6, 2.0));
    float Cp = fract(band + 0.38);
    float C = exp(-pow((Cp - 0.5) * 6.0, 2.0));
    float ac = 0.45 * (C - 0.295) - 0.82 * (T - 0.487);
    float g = 1.0 + resp * ac;
    if (g > 1.0) g = 1.0 + 0.35 * (1.0 - exp(-(g - 1.0) / 0.35));
    rgb *= g;
  }

  // Linear light from here on (every later stage is a linear gain; the
  // reference's lin/delin round trips between them are identities on >= 0).
  vec3 L = lin3(rgb);

  int dtype = int(u_type + 0.5);
  if (u_maskAmt > 0.0) {
    if (dtype == 0) {
      float s = sin(3.14159265 * u_res.y * guv.y);
      float fold = 0.91 + 0.09 * s * s;
      vec3 m = slotMask(p, guv, fold);
      L = clamp(applyMask(L, m, u_maskAmt, 0.4995), 0.0, 1.0);
    } else {
      vec3 m = dtype == 1 ? grilleMask(p) : (dtype == 2 ? deltaMask(p) : (dtype == 3 ? fineMask(p) : squareMask(p)));
      float ap = clamp(max(m.r, max(m.g, m.b)), 0.0, 1.0);
      m = mix(vec3(ap), m, u_resolve);
      L = clamp(applyMask(L, m, u_maskAmt, u_mMean), 0.0, 1.0);
    }
  }

  // Mask diffraction fringe (truncated type selects the grating direction).
  if (u_conv > 0.0) {
    vec2 f = 2.0 * guv - 1.0;
    float dd = clamp(length(vec2(f.x * u_res.x / u_res.y, f.y)) / 1.41421356, 0.0, 1.0);
    int tt = int(u_typeTrunc);
    vec2 dir = (tt == 2 || tt == 4) ? vec2(0.70710678) : vec2(1.0, 0.0);
    float h = TAU * fract(dot(p, dir) / u_pitch);
    vec3 rain = vec3(cos(h), cos(h - 2.094), cos(h + 2.094));
    L = max(L + rain * (0.32 * u_conv * dd * dd) * L, 0.0);
  }

  if (u_moire > 0.0) {
    float g1 = sin(3.14159265 * u_res.y * guv.y + u_moireK.y * u_mt);
    float g2 = sin(3.14159265 * u_res.y * (u_moireK.x * guv.y + 0.10 * guv.x));
    L = max(L * (1.0 + 0.20 * u_moire * g1 * g2), 0.0);
  }

  if (u_rainbow > 0.0) {
    vec2 rc = guv - 0.5;
    float axis = rc.x * 0.30901699 + rc.y * 0.95105652 + 0.5;
    float w = TAU * (u_rainbowK.x * axis - u_rainbowK.y * u_mt);
    float k = 0.20 * u_rainbow;
    L = max(L * vec3(1.0 + k * sin(w), 1.0 + k * sin(w + 2.0943951), 1.0 + k * sin(w + 4.1887902)), 0.0);
  }

  if (u_flashOn > 0.5) {
    vec2 e = uv - 0.5;
    float axis = e.x * u_flashAxis.x + e.y * u_flashAxis.y + 0.5;
    float field = flashBand(u_flash1, axis) * u_flash1I;
    if (u_flash2On > 0.5) field = max(field, 0.66 * flashBand(u_flash2, axis) * u_flash2I);
    float G = exp2(u_flashE * field);
    float Y = max(0.0, dot(L, vec3(0.2126, 0.7152, 0.0722)));
    float prot = G + (1.0 - G) * 0.72 * smoothstep(0.72, 1.18, Y);
    float couple = smoothstep(0.006, 0.35, Y);
    float applied = 1.0 + (prot - 1.0) * mix(0.32, 1.0, couple);
    float lift = 0.02 * clamp(G - 1.0, 0.0, 1.0) * (0.65 + 0.35 * smoothstep(0.0, 0.18, Y));
    L = max(L * applied + lift, 0.0);
  }

  if (u_sp > 0.0) L = L * screenPulseGain(guv);

  // Phosphor persistence: afterglow of the previous lit frame (P22 decay).
  if (u_persistOn > 0.5) {
    vec4 pr = texelFetch(u_prev_disp_lit, ivec2(gl_FragCoord.xy), 0);
    vec3 ps = pr.a > 0.0 ? pr.rgb / pr.a : vec3(0.0);
    L = max(L, u_persist * lin3(ps));
  }

  o_color = vec4(clamp(delin3(L), 0.0, 1.0) * cov, cov);
}
`;

// ---------------------------------------------------------------------------
// Phosphor emission bloom: the blur (padded, stored at blurScale) and the
// full-resolution emission it is mixed into (padded, mipmapped)
// ---------------------------------------------------------------------------

// The 12 taps read disp.lit at mip u_lod, so when that is >= 1 the blur holds
// nothing a half-size store loses (blurScale). v_uv is the normalised padded
// field, whatever the storage size; tap offsets stay in full-size texels.
const BLOOM_BLUR_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D u_disp_lit;
uniform vec2 u_disp_lit_size;
uniform float u_sigma;
uniform float u_lod;
const vec3 BLOOM_TAPS[12] = vec3[12](vec3(0.2569192, -0.0996495, 0.9770833), vec3(-0.4447153, -0.1733228, 0.9312500), vec3(0.2721950, 0.5528086, 0.8854167), vec3(0.2043518, -0.6998592, 0.8395833), vec3(-0.7069040, 0.4286307, 0.7937500), vec3(0.8963564, 0.1784873, 0.7479167), vec3(-0.5874537, -0.8013024, 0.7020833), vec3(-0.1161201, 1.0609329, 0.6562500), vec3(0.8540851, -0.7493172, 0.6104167), vec3(-1.2008942, -0.0257986, 0.5645833), vec3(0.9126206, 0.8728179, 0.5187500), vec3(-0.0872371, -1.3186934, 0.4729167));
void main() {
  vec2 S = u_disp_lit_size;
  vec2 suv = v_uv;
  vec3 acc = vec3(0.0);
  float ws = 0.0;
  for (int i = 0; i < 12; i++) {
    // golden-angle disc, precomputed (offset 0.37, radius 1.35·ring; -sin: spec y is down)
    vec2 off = BLOOM_TAPS[i].xy * u_sigma;
    float w = BLOOM_TAPS[i].z;
    acc += w * lin3(zeroOut(u_disp_lit, suv + off / S, u_lod).rgb);
    ws += w;
  }
  o_color = vec4(acc / ws, 1.0); // linear light
}
`;

const BLOOM_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D u_disp_lit;
uniform vec2 u_disp_lit_size;
uniform sampler2D u_disp_bloomBlur;
uniform float u_frac;
void main() {
  vec2 suv = gl_FragCoord.xy / u_disp_lit_size;
  vec4 base = textureLod(u_disp_lit, suv, 0.0);
  vec3 b = textureLod(u_disp_bloomBlur, suv, 0.0).rgb;
  o_color = vec4(delin3(lin3(base.rgb) * (1.0 - u_frac) + b * u_frac), base.a);
}
`;

// ---------------------------------------------------------------------------
// Faceplate glow scatter field (padded, linear light)
// ---------------------------------------------------------------------------

const GLOW_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D u_disp_emission;
uniform vec2 u_disp_emission_size;
uniform float u_core;
uniform float u_tail;
uniform float u_coreLod;
uniform float u_tailLod;
uniform float u_tailMix;
const vec3 GLOW_TAPS[16] = vec3[16](vec3(0.2343539, -0.0450709, 0.9828125), vec3(-0.3520397, -0.2166274, 0.9484375), vec3(0.1462095, 0.5132138, 0.9140625), vec3(0.2826237, -0.5646200, 0.8796875), vec3(-0.6687627, 0.2556064, 0.8453125), vec3(0.7360524, 0.2910520, 0.8109375), vec3(-0.3762931, -0.7738179, 0.7765625), vec3(-0.2634297, 0.8859468, 0.7421875), vec3(0.8438864, -0.5060225, 0.7078125), vec3(-1.0192023, -0.2081729, 0.6734375), vec3(0.6422581, 0.8851667, 0.6390625), vec3(0.1301267, -1.1370967, 0.6046875), vec3(-0.9008335, 0.7825133, 0.5703125), vec3(1.2396219, 0.0327393, 0.5359375), vec3(-0.9243884, -0.8928307, 0.5015625), vec3(0.0811791, 1.3262567, 0.4671875));
void main() {
  vec2 S = u_disp_emission_size;
  vec2 suv = v_uv; // normalised padded field: the store may be glowScale of S
  vec3 ca = vec3(0.0);
  vec3 ta = vec3(0.0);
  float ws = 0.0;
  for (int i = 0; i < 16; i++) {
    vec2 dir = GLOW_TAPS[i].xy; // golden-angle disc, precomputed (offset 0.19, radius 1.35·ring)
    float w = GLOW_TAPS[i].z;
    ca += w * lin3(zeroOut(u_disp_emission, suv + dir * u_core / S, u_coreLod).rgb);
    ta += w * lin3(zeroOut(u_disp_emission, suv + dir * u_tail / S, u_tailLod).rgb);
    ws += w;
  }
  o_color = vec4(mix(ca / ws, ta / ws, u_tailMix), 1.0);
}
`;

// ---------------------------------------------------------------------------
// Glass: projection, lens, coverage, light model, DoF, glass point
// ---------------------------------------------------------------------------

const GLASS_FRAG =
  HEADER +
  GEOMETRY +
  /* glsl */ `
uniform sampler2D u_disp_lit;
uniform vec2 u_disp_lit_size;
uniform sampler2D u_disp_emission;
uniform vec2 u_disp_emission_size;
uniform sampler2D u_disp_glow;
uniform float u_camActive;
uniform float u_camRoll;
uniform vec2 u_camTan;
uniform vec2 u_camS;
uniform vec2 u_camSin;
uniform vec2 u_camF;
uniform float u_camScale;
uniform float u_dof;
uniform float u_focus;
uniform float u_fish;
uniform float u_extend;
uniform float u_transparent;
uniform float u_bloomFrac;
uniform float u_scatter;
uniform float u_spectral;
uniform float u_specSpread; // Prism Spread (stock 1)
uniform float u_vignette;
uniform float u_vigK;       // vignette falloff (stock 0.45)
uniform float u_flicker;
uniform float u_mt;

vec3 project(vec2 pix) {
  vec2 uv = (pix + 0.5) / u_res;
  if (u_camActive < 0.5) return vec3(uv, 0.0);
  vec2 c = uv - 0.5;
  float cr = cos(-u_camRoll);
  float sr = sin(-u_camRoll);
  c = vec2(cr * c.x - sr * c.y, sr * c.x + cr * c.y);
  float den = 1.0 + c.x * 0.72 * u_camTan.x + c.y * 0.72 * u_camTan.y;
  if (abs(den) < 0.08) den = den < 0.0 ? -0.08 : 0.08;
  vec2 pp = (c / u_camS) / den;
  vec2 ctr = 0.5 + 0.5 * u_camF;
  uv = ctr + pp * u_camScale;
  if (u_extend > 0.5) uv = clamp(uv, 0.0, 1.0);
  float depth = c.x * u_camSin.x + c.y * u_camSin.y;
  float coc = u_dof * smoothstep(0.008, 0.28, abs(depth - u_focus)) * 0.05;
  vec2 lc = uv - ctr;
  float A = u_res.x / max(u_res.y, 1.0);
  float r2 = 4.0 * ((lc.x * A) * (lc.x * A) + lc.y * lc.y);
  float k = 1.0;
  if (u_fish > 0.0) k = 1.0 + u_fish * r2 * (1.15 + 0.85 * u_fish);
  else if (u_fish < 0.0) { float q = -u_fish; k = 1.0 / (1.0 + q * r2 * (2.0 + 0.55 * q)); }
  uv = lc * k + ctr;
  if (u_extend > 0.5) uv = clamp(uv, 0.0, 1.0);
  if (u_dof > 0.0) coc = max(coc, u_dof * smoothstep(0.18, 1.15, r2) * mix(0.12, 1.0, smoothstep(0.04, 0.50, abs(u_fish))) * 0.065);
  return vec3(uv, coc);
}

vec2 probeUV(vec2 pix, vec2 dir) { vec3 pr = project(pix); return pr.xy + dir * pr.z; }

float coverageAt(vec2 pix, vec2 dir) {
  if (u_extend > 0.5) return 1.0;
  vec2 q = probeUV(pix, dir);
  vec2 lim = 0.06 + 2.0 / u_res;
  if (any(isnan(q)) || any(isinf(q)) || any(lessThan(q, -lim)) || any(greaterThan(q, 1.0 + lim))) return 0.0;
  return edgeCoverage(rasterD(q),
    rasterD(probeUV(pix + vec2(0.5, 0.0), dir)), rasterD(probeUV(pix - vec2(0.5, 0.0), dir)),
    rasterD(probeUV(pix + vec2(0.0, 0.5), dir)), rasterD(probeUV(pix - vec2(0.0, 0.5), dir)));
}

vec2 glassUV(vec2 uv) { return u_extend > 0.5 ? clamp(uv, 0.5 / u_res, 1.0 - 0.5 / u_res) : uv; }
vec3 emS(vec2 uv) { return zeroOut(u_disp_emission, padUV(glassUV(uv), u_disp_emission_size), 0.0).rgb; }

void lightAt(vec2 uv, out vec3 inside, out vec3 outside) {
  vec2 q = glassUV(uv);
  vec4 base = zeroOut(u_disp_lit, padUV(q, u_disp_lit_size), 0.0);
  vec3 em = zeroOut(u_disp_emission, padUV(q, u_disp_emission_size), 0.0).rgb;
  float f = u_bloomFrac;
  vec3 diffuse = max(lin3(em) - lin3(base.rgb) * (1.0 - f), 0.0);
  vec3 straight = base.a > 0.0 ? base.rgb / base.a : vec3(0.0);
  inside = base.a >= 1.0 ? em : (f == 0.0 ? straight : delin3(lin3(straight) * (1.0 - f) + diffuse));
  outside = delin3(diffuse);
}

vec3 hue2rgb(float h) {
  h = fract(h);
  return clamp(vec3(abs(6.0 * h - 3.0) - 1.0, 2.0 - abs(6.0 * h - 2.0), 2.0 - abs(6.0 * h - 4.0)), 0.0, 1.0);
}

vec3 spectralBloom(vec3 rgb, vec2 uv) {
  float amt = u_spectral;
  float r = amt * amt * (3.0 - 2.0 * amt);
  float AR = u_res.x / u_res.y;
  float rad = (5.0 + 34.0 * r) * u_specSpread / u_res.x;
  vec2 e1 = vec2(rad, 0.0);
  vec2 e2 = vec2(0.0, rad * AR);
  vec2 ed = vec2(rad, rad * AR) * 0.7071;
  vec2 ed2 = vec2(ed.x, -ed.y);
  vec3 c0 = emS(uv);
  vec3 blur = 0.28 * c0
    + 0.12 * (emS(uv + e1) + emS(uv - e1) + emS(uv + e2) + emS(uv - e2))
    + 0.06 * (emS(uv + ed) + emS(uv - ed) + emS(uv + ed2) + emS(uv - ed2));
  float lumB = luma(blur);
  vec2 face = vec2((uv.x - 0.5) * AR, uv.y - 0.5);
  float lf = length(face);
  float faceR = clamp(lf / 0.86, 0.0, 1.0);
  vec2 axis = lf > 1e-6 ? face / lf : normalize(vec2(1.0, -0.42));
  axis.x /= AR;
  vec2 disp = axis * (1.5 + 15.0 * r) * u_specSpread * faceR / u_res.y;
  vec3 nearC = vec3(emS(uv + disp).r, c0.g, emS(uv - disp).b);
  vec3 wideC = vec3(emS(uv + 2.15 * disp).r, blur.g, emS(uv - 2.15 * disp).b);
  vec3 dispersed = mix(nearC, wideC, 0.42 + 0.28 * r);
  vec3 edge = max(dispersed - 0.48 * blur, 0.0);
  vec3 spec = hue2rgb(2.4 * lumB + 0.55 * faceR + 0.125 * max(u_mt, 0.0));
  float gate = clamp(0.72 * smoothstep(0.18, 0.88, lumB) + 0.38 * faceR, 0.0, 1.0);
  vec3 tinted = mix(rgb, rgb * (0.48 + spec), gate * (0.22 * amt + 0.38 * r));
  vec3 seep = spec * blur * gate * (0.18 * amt + 0.34 * r) + edge * (0.35 * amt + 0.90 * r);
  vec3 s = clamp(seep, 0.0, 0.92);
  return tinted + s - tinted * s; // screen blend
}

vec4 glassPoint(vec3 rgb, bool isInside, vec2 uv) {
  if (u_scatter > 0.0) {
    // Same padded field as the emission, possibly stored smaller: map with the
    // emission's full size so the glow's storage size never matters here.
    vec3 g = zeroOut(u_disp_glow, padUV(glassUV(uv), u_disp_emission_size), 0.0).rgb;
    rgb = delin3(lin3(rgb) * (1.0 - u_scatter) + g * u_scatter);
    vec3 kn = 0.82 + 0.18 * (1.0 - exp(-(rgb - 0.82) / 0.18));
    rgb = mix(rgb, kn, step(vec3(0.82), rgb));
  }
  if (u_spectral > 0.0) rgb = spectralBloom(rgb, uv);
  if (u_vignette > 0.0) {
    vec2 cc = 2.0 * uv - 1.0;
    float v = clamp(1.0 - u_vignette * dot(cc, cc) * u_vigK, 0.0, 1.0);
    rgb = delin3(lin3(rgb) * v);
  }
  if (u_flicker != 1.0) rgb = delin3(lin3(rgb) * u_flicker);
  float a = (isInside || u_transparent <= 0.5) ? 1.0 : 0.0;
  return vec4(clamp(rgb, 0.0, 1.0) * a, a);
}

void main() {
  vec2 pix = vec2(gl_FragCoord.x - 0.5, u_res.y - gl_FragCoord.y - 0.5);
  vec3 pr = project(pix);
  vec2 uv = pr.xy;
  float coc = pr.z;
  float cov = coverageAt(pix, vec2(0.0));
  vec3 inside;
  vec3 outside;
  lightAt(uv, inside, outside);
  if (u_camActive > 0.5 && coc > 0.0008) {
    float phi = TAU * fract(sin(dot(pix, vec2(12.9898, 78.233))) * 43758.5453);
    vec3 inAcc = inside * cov;
    vec3 outAcc = outside * (1.0 - cov);
    float inW = cov;
    float outW = 1.0 - cov;
    float wsum = 1.0;
    for (int i = 0; i < 16; i++) {
      float fi = float(i);
      float ring = sqrt((fi + 0.5) / 16.0);
      float th = phi + fi * GA;
      vec2 dir = vec2(cos(th) * u_res.y / u_res.x, sin(th)) * ring;
      float wt = 1.0 - 0.7 * ring * ring;
      float ci = coverageAt(pix, dir);
      vec3 ii;
      vec3 oo;
      lightAt(uv + dir * coc, ii, oo);
      inAcc += ii * ci * wt;
      outAcc += oo * (1.0 - ci) * wt;
      inW += ci * wt;
      outW += (1.0 - ci) * wt;
      wsum += wt;
    }
    inside = inW > 0.0 ? inAcc / inW : vec3(0.0);
    outside = outW > 0.0 ? outAcc / outW : vec3(0.0);
    cov = clamp(inW / wsum, 0.0, 1.0);
  }
  if (cov >= 1.0) o_color = glassPoint(inside, true, uv);
  else if (cov <= 0.0) o_color = glassPoint(outside, false, uv);
  else o_color = mix(glassPoint(outside, false, uv), glassPoint(inside, true, uv), cov);
}
`;

// ---------------------------------------------------------------------------
// Master mix (dry/wet vs source, contrast pivot, brightness boost)
// ---------------------------------------------------------------------------

const MASTER_FRAG =
  HEADER +
  /* glsl */ `
uniform sampler2D u_source;
uniform sampler2D u_disp_glass;
uniform float u_wet;
uniform float u_bright;
uniform float u_contrast;
void main() {
  vec4 raw = texture(u_source, v_uv);
  vec4 wet = texture(u_disp_glass, v_uv);
  vec4 m = mix(raw, wet, u_wet);
  if (abs(u_bright) < 1e-7 && abs(u_contrast - 1.0) < 1e-7) { o_color = m; return; }
  float a = clamp(m.a, 0.0, 1.0);
  vec3 s = a > 1e-6 ? m.rgb / a : vec3(0.0);
  s = clamp((s - 0.5) * u_contrast + 0.5, 0.0, 1.0);
  float v = max(s.r, max(s.g, s.b));
  s = clamp(s * (1.0 + 2.0 * u_bright * smoothstep(0.12, 0.90, v)), 0.0, 1.0);
  o_color = vec4(s * a, a);
}
`;

// ---------------------------------------------------------------------------
// Uniform builders
// ---------------------------------------------------------------------------

const memo = new WeakMap<TubesetResolved, DisplayUniforms>();
function U(ctx: PassCtx): DisplayUniforms {
  let u = memo.get(ctx.p);
  if (!u) {
    u = resolveDisplayUniforms(ctx.p);
    memo.set(ctx.p, u);
  }
  return u;
}

const pitchOf = (u: DisplayUniforms): number => maskPitch(u.type, u.maskScale, u.hostPreviewScale);

function geoUniforms(u: DisplayUniforms): Record<string, number> {
  return {
    u_geoCurve: u.crtCurve * (CURVE_K[u.type] ?? 1),
    u_geoZoom: u.geoZoom,
    u_geoLin: u.geoLin,
  };
}

export function crtUniforms(ctx: PassCtx): Record<string, number | readonly number[]> {
  const u = U(ctx);
  const W = ctx.outW;
  const H = ctx.outH;
  const pitch = pitchOf(u);
  const clk = tubeClocks(ctx.time);
  const tubeTime = Math.max(clk.vshimmer, 0) / Math.max(clk.vfps, 1);

  // Procedural-family means (neutral blend).
  const resolve = phosphorResolve(u.maskScale);
  const pm = proceduralMeans(u.type, pitch);
  const mMean = mix(pm.nMean, pm.mMean, resolve);

  // Landing error (raw refresh / raw shutter).
  const mainsEffRaw = 1.0012 * mainsFor(u.spRefresh);
  const expo = 1 / clamp(u.spShutter, 8, 2000);
  const cyc = clamp(2 * expo * mainsEffRaw, 0, 8);
  const coherent = Math.max(1 - cyc, 0);

  // Screen Pulse (snapped ladders).
  const refresh = snapRefresh(u.spRefresh);
  const shutter = snapShutter(u.spShutter);
  const N = screenPulseN(refresh, shutter);
  const lines = Math.max(ctx.raster.lines / 2, 1);
  const tau = p22TauFields(u.spPersistence, refresh);
  const spf = u.screenPulse > 0 ? screenPulseFrame(clk.vshimmer, clk.vfps, refresh, u.spJitter, N) : null;
  const mains = mainsFor(refresh);

  // Exposure flashes.
  const fl = flashState(clk.mt, clk.vfps, u.exposureFlash, u.flashRate);
  const b2 = fl.band2;

  const theta = u.beamConvergeAngle;
  const decay = p22DecayPerFrame(u.spPersistence, ctx.dt);
  const persistOn = Math.max(...decay) > PERSIST_EPS ? 1 : 0;

  return {
    u_res: [W, H],
    u_pad: padPixels(H),
    ...geoUniforms(u),
    u_geoActive: geometryActive(u.crtCurve, u.geoLin, u.geoZoom) ? 1 : 0,
    u_type: u.type,
    u_typeTrunc: u.typeTrunc,
    u_pitch: pitch,
    u_maskAmt: u.crtMask,
    u_maskNorm: maskNormalisation(),
    u_pc: slotColourRetention(pitch),
    u_resolve: resolve,
    u_mMean: mMean,
    u_conv: u.tubeConverge,
    u_convDir: [1.118034 * Math.cos(theta), 1.118034 * Math.sin(theta)],
    u_convFlat: convergeShiftPx(u.convergeShift, W),
    u_split: rgbSplitOffset(u.rgbShift, W, u.rgbShiftAngle),
    u_soften: u.crtSoften,
    u_softR: u.softenRadius,
    u_hum: u.sigHum,
    u_humRate: [u.humSpeed, u.humBands],
    u_mt: clk.mt,
    u_phosConv: u.phosphorConverge,
    u_tbeAmp: 2.6 * u.spJitter + 0.55 * u.sigJitter,
    u_hvSin: Math.sin(2 * Math.PI * 2 * mainsEffRaw * tubeTime) * coherent,
    u_breathK: u.spEdge * 1.15,
    u_smearK: 2 * Math.min(cyc, 1),
    u_tubeField: Math.floor(Math.max(clk.vshimmer, 0) * 2),
    u_seed: TUBE_SEED,
    u_moire: u.crtMoire,
    u_moireK: [1 + u.moireBeat, u.moireSpeed],
    u_rainbow: u.rainbow,
    u_rainbowK: [u.rainbowStripes, u.rainbowSpeed],
    u_flashOn: fl.active ? 1 : 0,
    u_flashE: fl.E,
    u_flash1: [fl.band1.lo, fl.band1.hi, fl.band1.wlo, fl.band1.whi],
    u_flash1I: fl.band1.inten,
    u_flash2On: b2 ? 1 : 0,
    u_flash2: b2 ? [b2.lo, b2.hi, b2.wlo, b2.whi] : [0, 0, 1, 1],
    u_flash2I: b2 ? b2.inten : 0,
    u_flashAxis: [Math.sin(u.spAngle), Math.cos(u.spAngle)],
    u_sp: u.screenPulse,
    u_spGainK: u.screenPulse * u.spRatio,
    u_spReadout: u.spReadout,
    u_spTheta: u.camRoll + u.spAngle,
    u_spLines: lines,
    u_spN: N,
    u_spEps: screenPulseEps(u.crtSoften, N, lines, u.spSoft),
    u_spTau: tau,
    u_spMean: tau.map((t) => screenPulseMean(N, t)),
    u_spBeam: spf ? spf.beam : 0,
    u_spSlipC: spf ? spf.slipC : -1,
    u_spYab: spf ? spf.yab : 0,
    u_spBNew: spf ? spf.bNew : 0,
    u_spRipple: 0.55 * u.spEdge,
    u_spRippleW: 2 * Math.PI * 2 * mains * 1.0012,
    u_spTubeTime: tubeTime,
    u_spRefresh: refresh,
    u_persistOn: persistOn,
    u_persist: decay,
  };
}

export function bloomBlurUniforms(ctx: PassCtx): Record<string, number | readonly number[]> {
  const u = U(ctx);
  const sigma = phosphorBloomSigma(pitchOf(u), u.phosphorBloom, u.phosphorBloomRadius);
  return {
    u_res: [ctx.outW, ctx.outH],
    u_sigma: sigma,
    u_lod: blurLod(sigma),
  };
}

export function bloomUniforms(ctx: PassCtx): Record<string, number | readonly number[]> {
  const u = U(ctx);
  return {
    u_res: [ctx.outW, ctx.outH],
    u_frac: phosphorBloomFrac(u.phosphorBloom),
  };
}

/** Storage scale of the bloom blur (its taps read disp.lit at u_lod). */
export function bloomBlurScale(ctx: PassCtx): number {
  const u = U(ctx);
  return blurScale(blurLod(phosphorBloomSigma(pitchOf(u), u.phosphorBloom, u.phosphorBloomRadius)));
}

/** Storage scale of the glow field (the finer of its two tap sets decides). */
export function glowScale(ctx: PassCtx): number {
  const u = U(ctx);
  const g = glowSigmas(ctx.outH, u.crtBloom, u.type, u.glowCore, u.glowTail);
  return blurScale(Math.min(blurLod(g.core), blurLod(g.tail)));
}

export function glowUniforms(ctx: PassCtx): Record<string, number | readonly number[]> {
  const u = U(ctx);
  const g = glowSigmas(ctx.outH, u.crtBloom, u.type, u.glowCore, u.glowTail);
  return {
    u_res: [ctx.outW, ctx.outH],
    u_core: g.core,
    u_tail: g.tail,
    u_coreLod: blurLod(g.core),
    u_tailLod: blurLod(g.tail),
    u_tailMix: g.tailMix,
  };
}

export interface CameraUniforms {
  active: boolean;
  roll: number;
  tan: [number, number];
  s: [number, number];
  sin: [number, number];
  frame: [number, number];
  scale: number;
  dof: number;
  focus: number;
  fish: number;
}

/**
 * Continuous camera rig. Preset camera angles are not exposed (the host forces
 * cameraAngle 0); the cam* keys are optional and default to identity, so in
 * practice only lensFisheye activates the projection.
 */
export function cameraUniforms(p: TubesetResolved, fishRaw: number): CameraUniforms {
  const yaw = pv(p, 'camYaw', 0);
  const pitch = pv(p, 'camPitch', 0);
  const dist = pv(p, 'camDist', 0);
  const zoomRaw = pv(p, 'camZoom', 1);
  const roll = pv(p, 'camRoll', 0);
  const dofRaw = pv(p, 'camDoF', 0);
  const focusRaw = pv(p, 'camFocus', 0);
  const fish = clamp(fishRaw, -2, 4);
  const active =
    yaw !== 0 || pitch !== 0 || dist !== 0 || zoomRaw !== 1 || roll !== 0 || dofRaw !== 0 || focusRaw !== 0 || fish !== 0;
  const distF = Math.max(0.05, 1 + dist);
  const fit = Math.max(
    0.18,
    Math.min(Math.cos(yaw) - 0.36 * Math.abs(Math.sin(yaw)), Math.cos(pitch) - 0.36 * Math.abs(Math.sin(pitch))),
  );
  const zoom = clamp(zoomRaw, 0.2, 5);
  return {
    active,
    roll,
    tan: [Math.tan(yaw), Math.tan(pitch)],
    s: [Math.max(0.12, Math.cos(yaw)), Math.max(0.12, Math.cos(pitch))],
    sin: [Math.sin(yaw), Math.sin(pitch)],
    frame: [0, 0],
    scale: (fit * distF) / zoom,
    dof: clamp01(dofRaw),
    focus: clamp(focusRaw, -1, 1),
    fish,
  };
}

export function glassUniforms(ctx: PassCtx): Record<string, number | readonly number[]> {
  const u = U(ctx);
  const cam = cameraUniforms(ctx.p, u.lensFisheye);
  const clk = tubeClocks(ctx.time);
  return {
    u_res: [ctx.outW, ctx.outH],
    ...geoUniforms(u),
    u_camActive: cam.active ? 1 : 0,
    u_camRoll: cam.roll,
    u_camTan: cam.tan,
    u_camS: cam.s,
    u_camSin: cam.sin,
    u_camF: cam.frame,
    u_camScale: cam.scale,
    u_dof: cam.dof,
    u_focus: cam.focus,
    u_fish: cam.fish,
    u_extend: u.extendEdges,
    u_transparent: u.transparentOutside,
    u_bloomFrac: phosphorBloomFrac(u.phosphorBloom),
    u_scatter: u.crtBloom > 0 ? glassScatterFrac(u.crtBloom, u.type) : 0,
    u_spectral: u.spectral,
    u_specSpread: u.spectralSpread,
    u_vignette: u.crtVignette,
    u_vigK: vignetteK(u.vignetteSize),
    u_flicker: flickerGain(clk.vframe, clk.mt, u.tubeFlicker, TUBE_SEED, u.flickerSpeed),
    u_mt: clk.mt,
  };
}

export function masterUniforms(ctx: PassCtx): Record<string, number | readonly number[]> {
  const u = U(ctx);
  return {
    u_res: [ctx.outW, ctx.outH],
    u_wet: u.dryWet,
    u_bright: u.outputBrightness,
    u_contrast: u.outputContrast,
  };
}

// ---------------------------------------------------------------------------
// Pass graph
// ---------------------------------------------------------------------------

export const DISPLAY_FRAGS = {
  crt: CRT_FRAG,
  bloomBlur: BLOOM_BLUR_FRAG,
  bloom: BLOOM_FRAG,
  glow: GLOW_FRAG,
  glass: GLASS_FRAG,
  master: MASTER_FRAG,
} as const;

export function buildDisplayPasses(): TubesetPass[] {
  const padded = { kind: 'padded', pad: DISPLAY_PAD } as const;
  return [
    {
      id: 'disp.crt',
      out: 'disp.lit',
      inputs: ['decoded', 'mask', 'prev:disp.lit'],
      target: { size: padded, format: 'rgba16f', mips: true, persistent: true },
      frag: CRT_FRAG,
      uniforms: crtUniforms,
    },
    {
      id: 'disp.bloomBlur',
      out: 'disp.bloomBlur',
      inputs: ['disp.lit'],
      target: { size: { ...padded, scale: bloomBlurScale }, format: 'rgba16f' },
      frag: BLOOM_BLUR_FRAG,
      uniforms: bloomBlurUniforms,
      enabled: (ctx) => U(ctx).phosphorBloom > 0,
      bypass: 'disp.lit',
      mipInputs: ['disp.lit'],
    },
    {
      id: 'disp.bloom',
      out: 'disp.emission',
      inputs: ['disp.lit', 'disp.bloomBlur'],
      target: { size: padded, format: 'rgba16f', mips: true },
      frag: BLOOM_FRAG,
      uniforms: bloomUniforms,
      enabled: (ctx) => U(ctx).phosphorBloom > 0,
      bypass: 'disp.lit',
    },
    {
      id: 'disp.glow',
      out: 'disp.glow',
      inputs: ['disp.emission'],
      target: { size: { ...padded, scale: glowScale }, format: 'rgba16f' },
      frag: GLOW_FRAG,
      uniforms: glowUniforms,
      // Reads disp.emission (or disp.lit, when bloom is off) at u_coreLod / u_tailLod.
      mipInputs: ['disp.emission'],
      // The glass pass reads the glow field only when crtBloom > 0.
      enabled: (ctx) => U(ctx).crtBloom > 0,
      bypass: 'disp.emission',
    },
    {
      id: 'disp.glass',
      out: 'disp.glass',
      inputs: ['disp.lit', 'disp.emission', 'disp.glow'],
      target: { size: { kind: 'output' }, format: 'rgba16f' },
      frag: GLASS_FRAG,
      uniforms: glassUniforms,
    },
    {
      id: 'disp.master',
      out: 'final',
      inputs: ['source', 'disp.glass'],
      target: { size: { kind: 'output' }, format: 'rgba16f' },
      frag: MASTER_FRAG,
      uniforms: masterUniforms,
      enabled: (ctx) => {
        const u = U(ctx);
        return !masterIsBypass({ wet: u.dryWet, brightness: u.outputBrightness, contrast: u.outputContrast });
      },
      bypass: 'disp.glass',
    },
  ];
}
