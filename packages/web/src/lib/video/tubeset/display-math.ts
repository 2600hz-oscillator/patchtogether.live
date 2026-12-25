// packages/web/src/lib/video/tubeset/display-math.ts
//
// TUBESET display chain — pure TypeScript mirrors of the non-trivial maths
// used by the display passes (CRT raster, phosphor bloom, faceplate glow,
// glass, master mix). Everything that can be computed once per frame on the
// CPU lives here (and is unit tested); the shaders only do per-pixel work.
//
// Coordinate convention for everything in this file: "spec space" — screen
// uv in 0..1 with y growing DOWNWARD (top of picture = 0). The shaders flip
// to GL convention only at texture fetch.

import type { TubesetResolved } from './types';

// ---------------------------------------------------------------------------
// Basics
// ---------------------------------------------------------------------------

export const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x));
export const clamp01 = (x: number): number => clamp(x, 0, 1);
/** GLSL mix (x·(1−t) + y·t): exact at t = 0 and t = 1. */
export const mix = (a: number, b: number, t: number): number => a * (1 - t) + b * t;
export const fract = (x: number): number => x - Math.floor(x);
export function smoothstep(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
}
/** Pure 2.2 power law (not piecewise sRGB). */
export const lin = (c: number): number => Math.pow(Math.max(c, 0), 2.2);
export const delin = (c: number): number => Math.pow(Math.max(c, 0), 1 / 2.2);
export const luma601 = (r: number, g: number, b: number): number => 0.299 * r + 0.587 * g + 0.114 * b;

/** Read a param with a fallback (keys owned by HOST; missing → default). */
export function pv(p: TubesetResolved, key: string, def: number): number {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : def;
}

/** uint32 integer mixer H(x,y,n,seed) → [0,1). Bit-exact with the GLSL `hashU`. */
export function hashU32(x: number, y: number, n: number, seed: number): number {
  let h =
    (Math.imul(x | 0, 0x9e3779b1) ^
      Math.imul(y | 0, 0x85ebca77) ^
      Math.imul(n | 0, 0xc2b2ae3d) ^
      Math.imul(seed | 0, 0x27d4eb2f)) >>>
    0;
  h = (h ^ (h >>> 15)) >>> 0;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h = (h ^ (h >>> 12)) >>> 0;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h = (h ^ (h >>> 15)) >>> 0;
  return (h & 0xffffff) / 16777216;
}

/** Float sin-hash S(v) = fract(sin(v)·43758.5453123). Approximate vs GPU by nature. */
export const sinHash = (v: number): number => fract(Math.sin(v) * 43758.5453123);

export const GOLDEN_ANGLE = 2.39996323;
export const DEG = Math.PI / 180;

// ---------------------------------------------------------------------------
// Clocks (§4.6 of the host spec). The engine gives us `time` (seconds,
// deterministic, frozen with the module's freeze param). The tube clock and
// footage frame clock are derived from it at a fixed nominal footage rate.
// ---------------------------------------------------------------------------

/** Nominal footage fps (host default for stills / non-video sources). */
export const TUBE_FPS = 30;
/** Hash seed (host writes the constant 1). */
export const TUBE_SEED = 1;

export interface TubeClocks {
  /** Media time `mt` in seconds. */
  mt: number;
  /** Tube clock in frames (`vshimmer`). */
  vshimmer: number;
  /** Footage frame clock (`vframe`). */
  vframe: number;
  vfps: number;
}

export function tubeClocks(time: number, vfps = TUBE_FPS): TubeClocks {
  const t = Math.max(time, 0);
  return { mt: t, vshimmer: t * vfps, vframe: t * vfps, vfps };
}

// ---------------------------------------------------------------------------
// Screen type / mask pitch (§3.3 — single source of truth)
// ---------------------------------------------------------------------------

export const SCREEN_SLOT = 0;
export const SCREEN_GRILLE = 1;
export const SCREEN_DELTA = 2;
export const SCREEN_FINE = 3;
export const SCREEN_SQUARE = 4;

/** Rounded + clamped Screen Type (used everywhere except the diffraction direction). */
export const screenType = (v: number): number => Math.round(clamp(v, 0, 4));
/** Truncated Screen Type (diffraction-fringe direction only — reproduction quirk). */
export const screenTypeTrunc = (v: number): number => Math.trunc(clamp(v, 0, 4));

export const PITCH_MAX = [12, 24, 11, 24, 8] as const;
export const CURVE_K = [1.0, 0.58, 0.82, 0.7, 0.78] as const;
export const GLOW_FAMILY = [1.0, 0.88, 0.96, 0.82, 0.9] as const;
export const GLASS_EFF = [1.0, 0.92, 0.88, 0.9, 0.86] as const;

const at = <T>(arr: readonly T[], i: number): T => arr[clamp(i, 0, arr.length - 1)] as T;

/** Mask pitch in output px for a screen type, mask scale and host preview scale. */
export function maskPitch(type: number, maskScale: number, hostPreviewScale = 1): number {
  const d = screenType(type);
  const hi = at(PITCH_MAX, d);
  const lo = hi / 4;
  const n = clamp01(maskScale);
  const authored = clamp(Math.floor(lo * Math.pow(4, n) + 0.5), lo, hi);
  const s = hostPreviewScale > 0 ? clamp(hostPreviewScale, 1 / 999, 1) : 1;
  return Math.max(1, Math.floor(authored * s + 0.5));
}

/** Square Grid neutral mean table, pitch 3..24. */
export const SQUARE_MEAN = [
  0.7820955, 0.7038733, 0.6461379, 0.6088893, 0.5921274, 0.5958523, 0.6200639, 0.6461379, 0.6530368,
  0.6479354, 0.6366746, 0.623866, 0.6131648, 0.6074886, 0.6091855, 0.6201615, 0.6341758, 0.6386728,
  0.636495, 0.6304854, 0.6231358, 0.6166315,
] as const;

export const squareMean = (pitch: number): number => at(SQUARE_MEAN, Math.round(pitch) - 3);

/** Raw (mMean, nMean) per procedural family (types 1..4). Slot uses bAvg 0.4995. */
export function proceduralMeans(type: number, pitch: number): { mMean: number; nMean: number } {
  switch (screenType(type)) {
    case SCREEN_GRILLE:
      return { mMean: 0.46, nMean: 0.81 };
    case SCREEN_DELTA:
      return { mMean: 0.43, nMean: 0.64 };
    case SCREEN_FINE:
      return { mMean: 0.45, nMean: 0.58 };
    case SCREEN_SQUARE: {
      const m = squareMean(pitch);
      return { mMean: m, nMean: m };
    }
    default:
      return { mMean: 0.4995, nMean: 0.4995 };
  }
}

/** Saturated-phosphor colour kept by the procedural families. */
export const phosphorResolve = (maskScale: number): number => mix(0.22, 0.1, clamp01(maskScale));
/** Slot-texture colour retention by pitch. */
export const slotColourRetention = (pitch: number): number => clamp01(1 - Math.exp(-pitch / 3.2));

/** Mask bloom helper (§3.4), one channel. Caller clamps. */
export function applyMask(L: number, m: number, amt: number, mMean: number): number {
  const fill = 0.85 * smoothstep(0.18, 0.85, L);
  const mEff = mix(m, 1, fill);
  const meanEff = mix(mMean, 1, fill);
  const num = mix(1, mEff, amt);
  const den = Math.max(mix(1, meanEff, amt), 0.3);
  return (L * num) / den;
}

// ---------------------------------------------------------------------------
// Geometry
// ---------------------------------------------------------------------------

export interface GeoParams {
  curve: number; // crtCurve
  zoom: number; // geoZoom
  lin: number; // geoLin
  type: number;
  aspect: number;
}

/** Tube raster coordinate guv for a screen uv (spec space). */
export function warp(uv: readonly [number, number], g: GeoParams): [number, number] {
  let cx = 2 * uv[0] - 1;
  let cy = 2 * uv[1] - 1;
  const z = 1 + 0.12 * g.zoom;
  cx /= z;
  cy /= z;
  if (g.lin !== 0) {
    cx += 0.09 * g.lin * (1 - cx * cx);
    cy += 0.05 * g.lin * (1 - cy * cy);
  }
  const a2 = g.aspect * g.aspect;
  const rn = (a2 * cx * cx + cy * cy) / (a2 + 1);
  const dc = g.curve * at(CURVE_K, screenType(g.type));
  const k = 1 + dc * (0.035 * rn + 0.16 * rn * rn);
  return [0.5 * cx * k + 0.5, 0.5 * cy * k + 0.5];
}

export const geometryActive = (curve: number, lin: number, zoom: number): boolean =>
  curve !== 0 || lin !== 0 || zoom !== 0;

// ---------------------------------------------------------------------------
// Convergence / RGB split (§4.3)
// ---------------------------------------------------------------------------

/** Beam-convergence red offset in UV units at raster position guv (blue = −that). */
export function convergenceOffset(
  guv: readonly [number, number],
  W: number,
  H: number,
  cv: number,
  theta: number,
  shift = 0,
): [number, number] {
  if (cv <= 0 && shift <= 0) return [0, 0];
  const aspect = W / H;
  const fx = (2 * guv[0] - 1) * aspect;
  const fy = 2 * guv[1] - 1;
  const r = clamp01(Math.hypot(fx, fy) / Math.SQRT2);
  const m = (cv > 0 ? 0.0075 * W * cv * r * r : 0) + convergeShiftPx(shift, W);
  const L = 1.118034;
  return [(m * L * Math.cos(theta)) / W, (m * L * Math.sin(theta)) / H];
}

/** Static Shift: a uniform beam offset in px, same scale as a full edge misconvergence. */
export const convergeShiftPx = (shift: number, W: number): number => 0.0075 * W * clamp01(shift);

/** Convergence magnitude in px (the 0.75%-of-width curve). */
export const convergencePx = (r: number, W: number, cv: number): number => 0.0075 * W * cv * clamp01(r) ** 2;

/** Creative RGB split offset (UV). Quirk: y is divided by W, not H. `angleDeg` turns it (Skew Dir). */
export function rgbSplitOffset(a: number, W: number, angleDeg = 0): [number, number] {
  if (a <= 0) return [0, 0];
  const phi = 0.35 + 2.4 * a + angleDeg * DEG;
  const mag = (2 + 44 * a) / W;
  return [Math.cos(phi) * mag, Math.sin(phi) * mag];
}

// ---------------------------------------------------------------------------
// Beam softness (§4.4)
// ---------------------------------------------------------------------------

/** 11-tap weights: centre, ±1ex, ±2ex, ±1ey, ±2ey. Sums to 1.01 (reproduced gain). */
export const BEAM_WEIGHTS = { c: 0.24, x1: 0.17, x2: 0.085, y1: 0.1, y2: 0.03 } as const;
export const beamWeightSum = (): number =>
  BEAM_WEIGHTS.c + 2 * (BEAM_WEIGHTS.x1 + BEAM_WEIGHTS.x2 + BEAM_WEIGHTS.y1 + BEAM_WEIGHTS.y2);
/** Softness step in px per axis (× the Soft Size sub-control). */
export const beamStepPx = (s: number, radius = 1): [number, number] => [
  1.8 * (1 + 1.8 * clamp01(s)) * radius,
  1.0 * (1 + 1.8 * clamp01(s)) * radius,
];

// ---------------------------------------------------------------------------
// Hum display band (§4.5)
// ---------------------------------------------------------------------------

export function humGain(uvY: number, mt: number, amt: number, speed = 1, bands = 1): number {
  if (amt <= 0) return 1;
  const resp = Math.pow(clamp01(amt), 1.8);
  const band = fract(uvY * bands - (mt / 6) * speed);
  const T = Math.exp(-(((band - 0.5) * 3.6) ** 2));
  const Cp = fract(band + 0.38);
  const C = Math.exp(-(((Cp - 0.5) * 6.0) ** 2));
  const ac = 0.45 * (C - 0.295) - 0.82 * (T - 0.487);
  let g = 1 + resp * ac;
  if (g > 1) g = 1 + 0.35 * (1 - Math.exp(-(g - 1) / 0.35));
  return g;
}

// ---------------------------------------------------------------------------
// Phosphor persistence (P22) — tau and per-frame decay
// ---------------------------------------------------------------------------

export const P22_SPREAD = [1.15, 1.0, 0.45] as const;

/** Phosphor tau in milliseconds for persistence P (0..1). */
export const p22TauMs = (P: number): number => mix(0.05, 2.0, clamp01(P) ** 2);

/** Per-channel tau in field periods at a refresh rate (Screen Pulse model). */
export function p22TauFields(P: number, refresh: number): [number, number, number] {
  const t = p22TauMs(P) * 0.001 * refresh;
  return [Math.max(t * P22_SPREAD[0], 1e-4), Math.max(t * P22_SPREAD[1], 1e-4), Math.max(t * P22_SPREAD[2], 1e-4)];
}

/**
 * Per-channel multiplicative afterglow surviving from one rendered frame to the
 * next (exp(−dt/τ)). dt ≤ 0 (frozen / first frame) returns 0 so a paused engine
 * never accumulates trails. With the P22 constants this is < 1e-3 at 60 fps —
 * faithful to the reference, which models persistence analytically in-frame.
 */
export function p22DecayPerFrame(P: number, dt: number): [number, number, number] {
  if (!(dt > 0)) return [0, 0, 0];
  const tauS = p22TauMs(P) * 0.001;
  return [Math.exp(-dt / (tauS * P22_SPREAD[0])), Math.exp(-dt / (tauS * P22_SPREAD[1])), Math.exp(-dt / (tauS * P22_SPREAD[2]))];
}

/** Below this the persistence feedback is skipped entirely. */
export const PERSIST_EPS = 1 / 1024;

// ---------------------------------------------------------------------------
// Screen Pulse (§4.13)
// ---------------------------------------------------------------------------

export const REFRESH_LADDER = [50, 59.94, 60, 75, 85, 100, 120] as const;
export const SHUTTER_LADDER = [24, 30, 40, 48, 50, 60, 90, 96, 100, 120, 125, 144, 180, 250, 500] as const;

function snapTo(ladder: readonly number[], v: number): number {
  let best = ladder[0] as number;
  for (const x of ladder) if (Math.abs(x - v) < Math.abs(best - v)) best = x;
  return best;
}
export const snapRefresh = (hz: number): number => snapTo(REFRESH_LADDER, hz);
export const snapShutter = (d: number): number => snapTo(SHUTTER_LADDER, d);
/** Mains frequency rule (50 near 50/100 Hz, else 60). */
export const mainsFor = (refresh: number): number =>
  Math.abs(refresh - 50) < 2 || Math.abs(refresh - 100) < 3 ? 50 : 60;
/** Field passes per exposure. */
export const screenPulseN = (refreshSnapped: number, shutterSnapped: number): number =>
  clamp(refreshSnapped / shutterSnapped, 0.02, 8);
/** Window edge half-width in fields. */
export const screenPulseEps = (soft: number, N: number, lines: number, scale = 1): number =>
  ((1.5 + 2.5 * clamp01(soft)) / lines + mix(0.02, 0.05, clamp01(soft)) * N) * scale;

/** Analytic mean of the exposure integral for one channel (exposure neutrality). */
export function screenPulseMean(N: number, tau: number): number {
  const q = Math.exp(-1 / tau);
  const eN = Math.exp(-N / tau);
  const wd = N - Math.floor(N);
  const Kh = Math.floor(N) + 1;
  const E0 = tau * (1 - Math.exp(-wd / tau));
  const E1 = tau * (Math.exp(-wd / tau) - Math.exp(-1 / tau));
  const corr = ((1 - Math.pow(q, Kh)) * E0 + (1 - Math.pow(q, Math.max(Kh - 1, 0))) * E1) / Math.max(1 - q, 1e-5);
  return Math.max(N - corr + tau * (1 - eN), 1e-4);
}

/** Slip-free, ripple-free exposure integral for one channel (CPU mirror of the shader loop). */
export function screenPulseLt(so: number, N: number, tau: number, eps: number): number {
  let Lt = 0;
  for (let k = 0; k < 9; k++) {
    const a = so + k;
    const w = 1 - smoothstep(N - eps, N + eps, a);
    if (w <= 0.001) break;
    Lt += w * (1 - Math.exp(-a / tau));
  }
  const q = Math.exp(-1 / tau);
  const eN = Math.exp(-N / tau);
  const r = Math.ceil(N - so) - (N - so);
  Lt += ((1 - eN) * Math.exp(-r / tau)) / Math.max(1 - q, 1e-5);
  return Lt;
}

/** Pulse gain shoulder at 2.9. */
export function screenPulseShoulder(g: number): number {
  const x = Math.max(g, 0);
  return Math.min(x, 2.9) + 1.2 * (1 - Math.exp(-Math.max(x - 2.9, 0) / 1.2));
}

export interface ScreenPulseFrame {
  beam: number;
  /** Slip position in fields before close, or −1 for no slip. */
  slipC: number;
  yab: number;
  bNew: number;
}

/** Per-frame beam phase, lock wander and sync slip (all hash-driven). */
export function screenPulseFrame(
  vshimmer: number,
  vfps: number,
  refresh: number,
  lock: number,
  N: number,
  seed = TUBE_SEED,
): ScreenPulseFrame {
  const F = Math.floor(Math.max(vshimmer, 0));
  const fps = vfps > 1 ? vfps : 24;
  let beam = fract(F * fract(refresh / fps));
  let slipC = -1;
  let yab = 0;
  let bNew = 0;
  if (lock > 0) {
    const k8 = Math.floor(F / 8);
    const w0 = hashU32(7, 31, k8, seed);
    const w1 = hashU32(7, 31, k8 + 1, seed);
    const wander = mix(w0, w1, smoothstep(0, 1, fract(F / 8))) - 0.5;
    const white = hashU32(13, 71, F, seed ^ 0x5f) - 0.5;
    beam += lock * (0.45 * wander + 0.03 * white);
    if (hashU32(23, 97, F, seed ^ 0xa3) < 0.4 * lock * lock) {
      slipC = hashU32(29, 53, F, seed ^ 0x2b) * N;
      yab = fract(beam - slipC);
      bNew = fract(slipC);
    }
  }
  return { beam, slipC, yab, bNew };
}

// ---------------------------------------------------------------------------
// Exposure flashes (§4.12) — the event system is per-frame; the shader only
// evaluates the two band shapes.
// ---------------------------------------------------------------------------

export interface FlashBand {
  lo: number;
  hi: number;
  wlo: number;
  whi: number;
  inten: number;
}
export interface FlashState {
  active: boolean;
  /** Exposure in stops at field = 1 (1.62·amt·age). */
  E: number;
  band1: FlashBand;
  band2: FlashBand | null;
}

export function flashBand(B: number, sA: number, sigma: number): FlashBand {
  const pos = sinHash(47.73 * B + 1.91 * sA);
  const ext = sinHash(73.11 * B + 2.37 * sA);
  const inten = 0.48 + 0.52 * sinHash(19.19 * B + sA);
  let lo: number;
  let hi: number;
  if (pos < 0.21) {
    lo = -0.14;
    hi = 0.2 + 0.31 * ext;
  } else if (pos < 0.51) {
    lo = 0.17 + 0.31 * ext;
    hi = Math.min(0.86, lo + 0.16 + 0.27 * sinHash(31.37 * B + sA));
  } else {
    lo = 0.48 + 0.31 * ext;
    hi = 1.14;
  }
  const hard = 0.0025 + 0.013 * sigma * sigma;
  const soft = 0.035 + 0.145 * sigma * sigma;
  const hardLow = sinHash(11.83 * B + 3.13 * sA) > 0.48;
  return { lo, hi, wlo: hardLow ? hard : soft, whi: hardLow ? soft : hard, inten };
}

const FLASH_AGE = [1.0, 0.86, 0.63] as const;

/** `rate` scales the 25 Hz event clock (Flash Rate; 1 = stock). */
export function flashState(mt: number, vfps: number, amt: number, rate = 1): FlashState {
  const off: FlashState = { active: false, E: 0, band1: { lo: 0, hi: 0, wlo: 1, whi: 1, inten: 0 }, band2: null };
  if (!(amt > 0)) return off;
  const fps = Math.max(vfps, 1);
  const ts = Math.floor(Math.max(mt, 0) * fps + 1e-4) / fps;
  const q = Math.floor(25 * clamp(rate, 0.1, 4) * ts + 1e-4);
  const B = Math.floor(q / 3);
  const l = q - 3 * B;
  const hold = 1 + Math.min(2, Math.floor(3 * sinHash(29.17 * B + 8.31)));
  if (l >= hold) return off;
  const sigma = 0.65;
  const band1 = flashBand(B, 17, sigma);
  const band2 = sinHash(61.71 * B + 2.9) > 0.78 ? flashBand(B, 83, 0.84 * sigma) : null;
  return { active: true, E: 1.62 * clamp01(amt) * at(FLASH_AGE, l), band1, band2 };
}

// ---------------------------------------------------------------------------
// Phosphor bloom / faceplate glow / glass scatter
// ---------------------------------------------------------------------------

export const phosphorBloomSigma = (pitch: number, a: number, radius = 1): number =>
  Math.max(0.55, pitch * mix(0.18, 0.7, clamp01(a)) * radius);
export const phosphorBloomFrac = (a: number): number => (a > 1e-5 ? 0.62 * Math.pow(clamp01(a), 1.1) : 0);
export const blurLod = (sigma: number, maxMip = 16): number => clamp(Math.log2(Math.max(1, 2.35 * sigma)), 0, maxMip);
/**
 * Storage scale for a padded blur whose taps read mip `lod`. From mip 1 up the
 * taps see nothing finer than a half-size store keeps, so the blur is rendered
 * at half size (a quarter of the fragments) and read back bilinear.
 */
export const blurScale = (lod: number): number => (lod >= 1 ? 0.5 : 1);

/** Glow dial → crtBloom uniform (host curve). */
export const crtBloomFromGlow = (glow: number): number => Math.min(Math.pow(Math.max(glow, 0), 0.72), 1);

export function glowSigmas(
  H: number,
  a: number,
  type: number,
  coreK = 1,
  tailK = 1,
): { core: number; tail: number; tailMix: number } {
  const A = clamp01(a);
  const F = at(GLOW_FAMILY, screenType(type));
  return {
    core: Math.max(0.75, H * (0.004 + 0.007 * A) * F * coreK),
    tail: Math.max(1.25, H * (0.018 + 0.032 * A) * F * tailK),
    tailMix: mix(0.2, 0.28, A),
  };
}

export const glassScatterFrac = (crtBloom: number, type: number): number =>
  0.55 * Math.pow(clamp01(crtBloom), 1.15) * at(GLASS_EFF, screenType(type));

export const highlightKnee = (x: number): number => (x < 0.82 ? x : 0.82 + 0.18 * (1 - Math.exp(-(x - 0.82) / 0.18)));

/** Golden-angle disc taps: offsets in units of sigma·1.35, plus weights. */
export function goldenDisc(n: number, angle0: number): { x: number; y: number; w: number }[] {
  const out: { x: number; y: number; w: number }[] = [];
  for (let i = 0; i < n; i++) {
    const ring = Math.sqrt((i + 0.5) / n);
    const th = i * GOLDEN_ANGLE + angle0;
    out.push({ x: Math.cos(th) * ring, y: Math.sin(th) * ring, w: 1 - 0.55 * ring * ring });
  }
  return out;
}

/** Per-frame tube flicker gain (mean-preserving). */
export function flickerGain(vframe: number, time: number, flicker: number, seed = TUBE_SEED, speed = 1): number {
  const k = clamp01(flicker);
  if (k <= 0) return 1;
  const kc = k * k;
  const r2 = Math.round(2 * vframe);
  const ph = ((((r2 % 4) + 4) % 4) >> 1) & 1;
  const fn = hashU32(Math.floor(vframe), 3, 17, seed);
  const fRad = mix(8.0, 94.25, kc) * speed;
  const sag = 0.5 + 0.5 * Math.sin(Math.max(time, 0) * fRad);
  const A1 = 0.035 + 0.16 * kc;
  const A2 = 0.02 + 0.05 * kc;
  const A3 = 0.09 * kc;
  const dip = A1 * ph + A2 * fn + A3 * sag;
  const mean = 0.5 * (A1 + A2 + A3);
  return clamp(1 - (dip - mean), 0, 2);
}

/** Vignette falloff constant: 0.45 / size² (size 1 = stock 0.45). */
export const vignetteK = (size: number): number => 0.45 / (clamp(size, 0.5, 2) * clamp(size, 0.5, 2));
export const vignetteGain = (cx: number, cy: number, v: number, size = 1): number =>
  clamp01(1 - v * (cx * cx + cy * cy) * vignetteK(size));

// ---------------------------------------------------------------------------
// Glass camera / lens
// ---------------------------------------------------------------------------

/** Lens fisheye radial scale for r² (computed before scaling). */
export function fisheyeScale(fish: number, r2: number): number {
  const f = clamp(fish, -2, 4);
  if (f > 0) return 1 + f * r2 * (1.15 + 0.85 * f);
  if (f < 0) {
    const q = -f;
    return 1 / (1 + q * r2 * (2.0 + 0.55 * q));
  }
  return 1;
}

// ---------------------------------------------------------------------------
// Master mix (P7)
// ---------------------------------------------------------------------------

export interface MasterParams {
  wet: number;
  brightness: number;
  contrast: number;
}

export function masterIsBypass(m: MasterParams): boolean {
  const b = clamp(m.brightness, -0.25, 0.25);
  const k = clamp(m.contrast, 0.5, 2.5);
  return clamp01(m.wet) >= 1 && Math.abs(b) < 1e-7 && Math.abs(k - 1) < 1e-7;
}

/** Premultiplied RGBA master mix. */
export function masterMix(
  raw: readonly [number, number, number, number],
  wet: readonly [number, number, number, number],
  m: MasterParams,
): [number, number, number, number] {
  const w = clamp01(m.wet);
  const mm = [0, 1, 2, 3].map((i) => mix(raw[i] as number, wet[i] as number, w)) as [number, number, number, number];
  const b = clamp(m.brightness, -0.25, 0.25);
  const k = clamp(m.contrast, 0.5, 2.5);
  if (Math.abs(b) < 1e-7 && Math.abs(k - 1) < 1e-7) return mm;
  const a = clamp01(mm[3]);
  let s = [0, 1, 2].map((i) => (a > 1e-6 ? (mm[i] as number) / a : 0));
  s = s.map((x) => clamp01((x - 0.5) * k + 0.5));
  const v = Math.max(s[0] as number, s[1] as number, s[2] as number);
  const g = 1 + 2 * b * smoothstep(0.12, 0.9, v);
  s = s.map((x) => clamp01(x * g));
  return [(s[0] as number) * a, (s[1] as number) * a, (s[2] as number) * a, a];
}

// ---------------------------------------------------------------------------
// Param → uniform resolution (50-host-params §1; tube coupling applied by HOST)
// ---------------------------------------------------------------------------

/** Apron (fraction of output HEIGHT per side) for padded display targets. */
export const DISPLAY_PAD = 0.07;
/**
 * Apron in px for an output height. ASSUMPTION shared with the pipeline: a
 * `{kind:'padded', pad}` target is (outW + 2·round(pad·outH)) × (outH + 2·round(pad·outH)).
 * Consumers of padded textures re-derive the origin from the bound texture size,
 * only the CRT pass (which writes padded storage) relies on this formula.
 */
export const padPixels = (outH: number, pad = DISPLAY_PAD): number => Math.round(pad * outH);

/** Display-side uniform values after host transforms (all clamped). */
export interface DisplayUniforms {
  type: number;
  typeTrunc: number;
  crtMask: number;
  maskScale: number;
  crtCurve: number;
  geoZoom: number;
  geoLin: number;
  crtVignette: number;
  crtMoire: number;
  sigJitter: number;
  tubeConverge: number;
  beamConvergeAngle: number; // rad
  rgbShift: number;
  phosphorConverge: number;
  crtSoften: number;
  sigHum: number;
  tubeFlicker: number;
  phosphorBloom: number;
  crtBloom: number;
  spectral: number;
  lensFisheye: number;
  transparentOutside: number;
  extendEdges: number;
  screenPulse: number;
  spShutter: number; // raw
  spRefresh: number; // raw
  spRatio: number;
  spPersistence: number;
  spReadout: number;
  spAngle: number; // rad
  spJitter: number;
  spEdge: number;
  rainbow: number;
  exposureFlash: number;
  hostPreviewScale: number;
  dryWet: number;
  outputBrightness: number;
  outputContrast: number;
  camRoll: number;
  // Sub-controls (NOTES-subcontrols.md); defaults reproduce the stock constants.
  rgbShiftAngle: number; // deg
  softenRadius: number;
  phosphorBloomRadius: number;
  flickerSpeed: number;
  humSpeed: number;
  humBands: number;
  flashRate: number;
  spSoft: number;
  moireBeat: number; // stock 0.06 (sensor/mask pitch ratio − 1)
  moireSpeed: number; // rad/s, stock 1.5
  rainbowStripes: number; // stock 3.2
  rainbowSpeed: number; // Hz, stock 1.25
  convergeShift: number;
  glowCore: number;
  glowTail: number;
  spectralSpread: number;
  vignetteSize: number;
}

export function resolveDisplayUniforms(p: TubesetResolved): DisplayUniforms {
  // HOST resolveParams() already folds the hidden `tube` coupling into phosphor,
  // geoCurve, moire, jitter, fringe, flicker, phosphorBloom and emits crtVignette.
  return {
    type: screenType(pv(p, 'displayType', 0)),
    typeTrunc: screenTypeTrunc(pv(p, 'displayType', 0)),
    crtMask: clamp01(pv(p, 'phosphor', 0)),
    maskScale: clamp01(pv(p, 'maskScale', 0.5)),
    crtCurve: clamp01(pv(p, 'geoCurve', 0)),
    geoZoom: clamp01(pv(p, 'geoZoom', 0)),
    geoLin: clamp(pv(p, 'geoStretch', 0), -1, 1),
    crtVignette: clamp01(pv(p, 'crtVignette', 0)),
    crtMoire: clamp01(pv(p, 'moire', 0)),
    sigJitter: clamp01(pv(p, 'jitter', 0)),
    tubeConverge: clamp01(pv(p, 'fringe', 0)),
    beamConvergeAngle: clamp(pv(p, 'beamConvergeAngle', 333.4349), 0, 360) * DEG,
    rgbShift: clamp01(pv(p, 'rgbShift', 0)),
    phosphorConverge: clamp01(pv(p, 'phosphorConverge', 0)),
    crtSoften: clamp01(pv(p, 'soften', 0)),
    sigHum: clamp01(pv(p, 'humBar', 0)),
    tubeFlicker: clamp01(pv(p, 'flicker', 0)),
    phosphorBloom: clamp01(pv(p, 'phosphorBloom', 0)),
    crtBloom: crtBloomFromGlow(clamp01(pv(p, 'glow', 0))),
    spectral: clamp01(pv(p, 'spectral', 0)),
    lensFisheye: clamp(pv(p, 'lensFisheye', 0), -1, 2),
    transparentOutside: pv(p, 'transparentOutside', 1) > 0.5 ? 1 : 0,
    extendEdges: pv(p, 'extendEdges', 0) > 0.5 ? 1 : 0,
    screenPulse: clamp01(pv(p, 'screenPulse', 0)),
    spShutter: clamp(pv(p, 'screenPulseShutter', 48), 24, 500),
    spRefresh: clamp(pv(p, 'screenPulseRefresh', 59.94), 50, 120),
    spRatio: clamp(pv(p, 'screenPulseRatio', 1), 0, 2),
    spPersistence: clamp01(pv(p, 'screenPulsePersistence', 0.35)),
    spReadout: clamp(pv(p, 'screenPulseReadout', 0), 0, 1.5),
    spAngle: clamp(pv(p, 'screenPulseAngle', 0), -90, 90) * DEG,
    spJitter: clamp01(pv(p, 'screenPulseJitter', 0)),
    spEdge: clamp01(pv(p, 'screenPulseEdge', 0.25)),
    rainbow: clamp01(pv(p, 'rainbowInterference', 0)),
    exposureFlash: clamp01(pv(p, 'exposureFlash', 0)),
    hostPreviewScale: pv(p, 'hostPreviewScale', 1),
    dryWet: clamp01(pv(p, 'dryWet', 1)),
    outputBrightness: clamp(pv(p, 'outputBrightness', 0), -0.25, 0.25),
    outputContrast: clamp(pv(p, 'outputContrast', 1), 0.5, 2.5),
    camRoll: pv(p, 'camRoll', 0),
    rgbShiftAngle: clamp(pv(p, 'rgbShiftAngle', 0), -180, 180),
    softenRadius: clamp(pv(p, 'softenRadius', 1), 0.25, 4),
    phosphorBloomRadius: clamp(pv(p, 'phosphorBloomRadius', 1), 0.25, 4),
    flickerSpeed: clamp(pv(p, 'flickerSpeed', 1), 0.1, 4),
    humSpeed: clamp(pv(p, 'humSpeed', 1), -3, 3),
    humBands: clamp(pv(p, 'humBands', 1), 1, 8),
    flashRate: clamp(pv(p, 'flashRate', 1), 0.1, 4),
    spSoft: clamp(pv(p, 'screenPulseSoft', 1), 0.25, 4),
    moireBeat: clamp(pv(p, 'moireBeat', 0.06), 0, 0.3),
    moireSpeed: clamp(pv(p, 'moireSpeed', 1.5), -6, 6),
    rainbowStripes: clamp(pv(p, 'rainbowStripes', 3.2), 0.5, 12),
    rainbowSpeed: clamp(pv(p, 'rainbowSpeed', 1.25), -5, 5),
    convergeShift: clamp01(pv(p, 'convergeShift', 0)),
    glowCore: clamp(pv(p, 'glowCore', 1), 0.25, 4),
    glowTail: clamp(pv(p, 'glowTail', 1), 0.25, 4),
    spectralSpread: clamp(pv(p, 'spectralSpread', 1), 0.25, 3),
    vignetteSize: clamp(pv(p, 'vignetteSize', 1), 0.5, 2),
  };
}

/** Every ctx.p key the display chain reads (documented in NOTES-display.md). */
export const DISPLAY_PARAM_KEYS = [
  'crtVignette',
  'displayType',
  'phosphor',
  'maskScale',
  'geoCurve',
  'geoZoom',
  'geoStretch',
  'moire',
  'jitter',
  'fringe',
  'beamConvergeAngle',
  'rgbShift',
  'phosphorConverge',
  'soften',
  'humBar',
  'flicker',
  'phosphorBloom',
  'glow',
  'spectral',
  'lensFisheye',
  'transparentOutside',
  'extendEdges',
  'screenPulse',
  'screenPulseShutter',
  'screenPulseRefresh',
  'screenPulseRatio',
  'screenPulsePersistence',
  'screenPulseReadout',
  'screenPulseAngle',
  'screenPulseJitter',
  'screenPulseEdge',
  'rainbowInterference',
  'exposureFlash',
  'dryWet',
  'outputBrightness',
  'outputContrast',
  // sub-controls
  'rgbShiftAngle',
  'softenRadius',
  'phosphorBloomRadius',
  'flickerSpeed',
  'humSpeed',
  'humBands',
  'flashRate',
  'screenPulseSoft',
  'moireBeat',
  'moireSpeed',
  'rainbowStripes',
  'rainbowSpeed',
  'convergeShift',
  'glowCore',
  'glowTail',
  'spectralSpread',
  'vignetteSize',
] as const;

/** Optional keys read with neutral defaults (not in §1; nothing breaks if absent). */
export const DISPLAY_OPTIONAL_KEYS = [
  'hostPreviewScale',
  'camRoll',
  'camYaw',
  'camPitch',
  'camDist',
  'camZoom',
  'camDoF',
  'camFocus',
] as const;
