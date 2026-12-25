// packages/web/src/lib/video/tubeset/signal-math.ts
//
// TUBESET signal chain — pure TS mirrors of the non-trivial maths used by the
// signal passes (signal-passes.ts): raster geometry, composite levels, the
// integer hash, YIQ, the soft knee, subcarrier phase, the bend resonator
// design, the FM link, the receiver analyze step, and every param → uniform
// transform. Everything here is deterministic and unit-tested.

import type { PassCtx, RasterGeometry, RasterTier, TubesetResolved } from './types';

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

/** Composite levels in "volts" (1.0 = 100 IRE, blank-referenced). */
export const LEVEL = {
  syncTip: -0.4,
  blank: 0,
  black: 0.075,
  white: 0.825,
  lumaScale: 0.75,
  chromaScale: 0.35,
  burst: 0.2,
} as const;

/** Sample rate at SD (4·fsc), MHz. */
export const FS_SD_MHZ = 14.31818;
/** Subcarrier cycles per line (odd half-cycle count → 180° per line). */
export const CYCLES_PER_LINE = 227.5;
/** SD reference raster. */
export const SD_RASTER_W = 910;
export const SD_RASTER_L = 525;
/** FM link (SD, cycles/sample). Scaled tiers divide both by sx. */
export const FM_CARRIER = 0.155;
export const FM_DEVIATION = 0.05;
/** Global seed (the reference host writes a constant 1). */
export const SIGNAL_SEED = 1;
/** Video-amp soft knee. */
export const KNEE = 0.82;
/** Circuit-bend chunk length for the chunked exact scan. */
export const BEND_CHUNK = 32;
/** Mod prefix-sum block length. */
export const MOD_BLOCK = 16;

const TAU = Math.PI * 2;

// ---------------------------------------------------------------------------
// Raster geometry (50-host-params §3.2, 40-rf-transport §1)
// ---------------------------------------------------------------------------

export function rasterGeometry(tier: RasterTier, srcW: number, srcH: number): RasterGeometry {
  if (tier === 0) {
    return {
      width: 910,
      lines: 525,
      activeX0: 135,
      activeX1: 887,
      activeY0: 20,
      activeY1: 500,
      samplesPerCycle: 910 / CYCLES_PER_LINE,
      interlaced: true,
    };
  }
  if (tier === 1) {
    return {
      width: 1822,
      lines: 525,
      activeX0: 270,
      activeX1: 1774,
      activeY0: 20,
      activeY1: 500,
      samplesPerCycle: 1822 / CYCLES_PER_LINE,
      interlaced: true,
    };
  }
  // SOURCE: raster derived from the footage size.
  const w = Math.max(Math.round(Number.isFinite(srcW) ? srcW : 64), 64);
  const h = Math.max(Math.round(Number.isFinite(srcH) ? srcH : 48), 48);
  let rasterW = Math.round((w * 910) / 752);
  // Snap up so rasterW ≡ 2 (mod 4) (UNCERTAIN: direction of the snap; we round up).
  rasterW += (((2 - (rasterW % 4)) % 4) + 4) % 4;
  const k = rasterW / 910;
  const burstEnd = 4 * Math.round(19 * k) + 4 * Math.round(9 * k);
  const activeX0 = Math.max(burstEnd | 2, Math.round(135 * k));
  while (rasterW < activeX0 + w + 2) rasterW += 4;
  const L0 = Math.round((h * 525) / 480);
  const activeY0 = Math.max(Math.round((L0 * 20) / 525), 1);
  const lines = Math.max(activeY0 + h + 1, L0);
  return {
    width: rasterW,
    lines,
    activeX0,
    activeX1: activeX0 + w,
    activeY0,
    activeY1: activeY0 + h,
    samplesPerCycle: rasterW / CYCLES_PER_LINE,
    interlaced: false,
  };
}

export interface RasterDerived {
  sx: number;
  sy: number;
  activeW: number;
  activeH: number;
  spc: number;
  syncW: number;
  eqW: number;
  half: number;
  eqEnd: number;
  broadEnd: number;
  vbiEnd: number;
  syncScan: number;
  /** Encoder burst window [b0, b1). */
  burst0: number;
  burst1: number;
  /** Measure burst window [m0, m1). */
  mburst0: number;
  mburst1: number;
}

export function rasterDerived(g: RasterGeometry): RasterDerived {
  const sx = g.width / SD_RASTER_W;
  const sy = g.lines / SD_RASTER_L;
  const q = Math.max(1, Math.round(g.width / CYCLES_PER_LINE));
  const burst0 = q * Math.round((76 * sx) / q);
  const burst1 = burst0 + q * Math.round((36 * sx) / q);
  const mburst0 = 4 * Math.round(19 * sx);
  const mburst1 = mburst0 + 4 * Math.round(9 * sx);
  return {
    sx,
    sy,
    activeW: g.activeX1 - g.activeX0,
    activeH: g.activeY1 - g.activeY0,
    spc: g.width / CYCLES_PER_LINE,
    syncW: Math.round(67 * sx),
    eqW: Math.round(34 * sx),
    half: Math.floor(g.width / 2),
    eqEnd: Math.round(3 * sy),
    broadEnd: Math.round(6 * sy),
    vbiEnd: Math.max(1, Math.round(9 * sy)),
    syncScan: Math.round(120 * sx),
    burst0,
    burst1,
    mburst0,
    mburst1,
  };
}

/** Hann demod taps: 16 at SD, else 4 subcarrier cycles (even, 4..64). */
export function decodeTaps(tier: RasterTier, g: RasterGeometry): number {
  if (tier === 0) return 16;
  const n = 2 * Math.floor((Math.round((4 * g.width) / CYCLES_PER_LINE) + 1) / 2);
  return Math.min(64, Math.max(4, n));
}

/** Periodic Hann window, padded with zeros to `pad` entries. */
export function hannWindow(N: number, pad = 64): number[] {
  const w: number[] = new Array(pad).fill(0);
  for (let k = 0; k < N && k < pad; k++) w[k] = 0.5 - 0.5 * Math.cos((TAU * (k + 0.5)) / N);
  return w;
}

/** Bend chunk length and chunk count for the active width. */
export function bendChunks(activeW: number, maxChunks: number): { K: number; NC: number } {
  const K = Math.max(BEND_CHUNK, Math.ceil(activeW / maxChunks));
  return { K, NC: Math.ceil(activeW / K) };
}

/** State-texture width reserved per tier for the bend chunk scan. */
export function bendStateWidth(tier: RasterTier): number {
  if (tier === 0) return Math.ceil(752 / BEND_CHUNK);
  if (tier === 1) return Math.ceil(1504 / BEND_CHUNK);
  return 128;
}

// ---------------------------------------------------------------------------
// Hash / noise (30 §2)
// ---------------------------------------------------------------------------

const u32 = (v: number): number => (v < 0 ? 0 : v >>> 0);

/** 32-bit wrapping integer hash; negative coordinates clamp to 0 (as the shaders do). */
export function hash32(x: number, y: number, n: number, s: number): number {
  let h =
    (Math.imul(u32(x), 0x9e3779b1) ^
      Math.imul(u32(y), 0x85ebca77) ^
      Math.imul(u32(n), 0xc2b2ae3d) ^
      Math.imul(s >>> 0, 0x27d4eb2f)) >>>
    0;
  h ^= h >>> 15;
  h = Math.imul(h, 0x2c1b3c6d) >>> 0;
  h ^= h >>> 12;
  h = Math.imul(h, 0x297a2d39) >>> 0;
  h ^= h >>> 15;
  return h >>> 0;
}

/** H(x,y,n,s) → [0,1). */
export function hashH(x: number, y: number, n: number, s: number): number {
  return (hash32(x, y, n, s) & 0xffffff) / 16777216;
}

/** Box–Muller Gaussian G(x,y,n,s). */
export function gaussG(x: number, y: number, n: number, s: number): number {
  const u1 = Math.max(hashH(x, y, n, s), 1e-6);
  const u2 = hashH(x, y, n, (s ^ 0x68bc21eb) >>> 0);
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(TAU * u2);
}

/** Value noise V(p, epoch, s) in [0,1]; lattice clamped ≥ 0. */
export function valueNoise(px: number, py: number, epoch: number, s: number): number {
  const fx = Math.floor(px);
  const fy = Math.floor(py);
  const tx = px - fx;
  const ty = py - fy;
  const ix = Math.max(fx, 0);
  const iy = Math.max(fy, 0);
  const a = hashH(ix, iy, epoch, s);
  const b = hashH(ix + 1, iy, epoch, s);
  const c = hashH(ix, iy + 1, epoch, s);
  const d = hashH(ix + 1, iy + 1, epoch, s);
  const wx = tx * tx * (3 - 2 * tx);
  const wy = ty * ty * (3 - 2 * ty);
  return a + (b - a) * wx + (c + (d - c) * wx - (a + (b - a) * wx)) * wy;
}

// ---------------------------------------------------------------------------
// Colour helpers
// ---------------------------------------------------------------------------

export type Vec3 = [number, number, number];

export function rgbToYiq([r, g, b]: Vec3): Vec3 {
  return [
    0.299 * r + 0.587 * g + 0.114 * b,
    0.595716 * r - 0.274453 * g - 0.321263 * b,
    0.211456 * r - 0.522591 * g + 0.311135 * b,
  ];
}

export function yiqToRgb([y, i, q]: Vec3): Vec3 {
  return [y + 0.9563 * i + 0.621 * q, y - 0.2721 * i - 0.6474 * q, y - 1.107 * i + 1.7046 * q];
}

/** Per-channel video-amp soft knee (k = 0.82); negatives pass through. */
export function softKnee(x: number, k = KNEE): number {
  if (x < k) return x;
  return k + (1 - k) * (1 - Math.exp(-(x - k) / (1 - k)));
}

export function smoothstep(e0: number, e1: number, x: number): number {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v));
const clampR = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ---------------------------------------------------------------------------
// Clocks / subcarrier
// ---------------------------------------------------------------------------

/** Field index from a continuous field clock: round(2·max(clock,0)) & 3. */
export function fieldFromClock(clock: number): number {
  return Math.round(2 * Math.max(clock, 0)) & 3;
}

/** Receiver line phase: 90° per field + 180° per line. */
export function linePhase(field: number, line: number): number {
  return (Math.PI / 2) * (((field % 4) + 4) % 4) + Math.PI * (line & 1);
}

/** Carrier angle at raster sample x on line n. */
export function carrierAngle(x: number, line: number, field: number, spc: number): number {
  return (TAU * x) / spc + linePhase(field, line);
}

/** Composite value of an active sample (no damage). */
export function compositeSample(yiq: Vec3, theta: number): number {
  return LEVEL.black + LEVEL.lumaScale * yiq[0] + LEVEL.chromaScale * (yiq[1] * Math.cos(theta) + yiq[2] * Math.sin(theta));
}

/** Picture IRE of a composite value (black 0, white 100). */
export function compositeToIre(v: number): number {
  return ((v - LEVEL.black) * 100) / LEVEL.lumaScale;
}

/** Frame rate estimate from dt (snow pool half-life, bend line time). */
export function fpsFromDt(dt: number): number {
  return dt > 1e-4 ? clampR(1 / dt, 1, 240) : 30;
}

// ---------------------------------------------------------------------------
// FM link (40 §4.4)
// ---------------------------------------------------------------------------

/** Instantaneous frequency in cycles/sample for composite b (clipped to [−0.40, 1.30]). */
export function fmFrequency(b: number, sx = 1): number {
  return (FM_CARRIER + FM_DEVIATION * clampR(b + 0.4, 0, 1.7)) / sx;
}

/** Discriminator output for a phase delta Δ (cycles). */
export function fmDemod(delta: number, sx = 1): number {
  return (delta - FM_CARRIER / sx) / (FM_DEVIATION / sx) - 0.4;
}

/**
 * Phase-difference FM step, noise-free or with explicit noise, in each
 * sample's own carrier frame (exact in distribution, 40 §10).
 */
export function fmStep(
  prev: { A: number; m: [number, number] } | null,
  cur: { A: number; m: [number, number]; b: number },
  sx = 1,
): number {
  const cp: [number, number] = prev ? [prev.A + prev.m[0], prev.m[1]] : [1, 0];
  const cc: [number, number] = [cur.A + cur.m[0], cur.m[1]];
  let zr = cp[0] * cc[0] + cp[1] * cc[1];
  let zi = cp[0] * cc[1] - cp[1] * cc[0];
  const a = TAU * fmFrequency(cur.b, sx);
  const c = Math.cos(a);
  const s = Math.sin(a);
  [zr, zi] = [zr * c - zi * s, zr * s + zi * c];
  return fmDemod(Math.atan2(zi, zr) / TAU, sx);
}

// ---------------------------------------------------------------------------
// Circuit bend (40 §4.3)
// ---------------------------------------------------------------------------

export interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

/** Constant-0-dB-peak RBJ band-pass, normalised by a0. */
export function bendBiquad(fcMHz: number, Q: number, fsMHz: number): Biquad {
  const w = (TAU * fcMHz) / fsMHz;
  const q = clampR(Q, 0.25, 30);
  const alpha = Math.sin(w) / (2 * q);
  const a0 = 1 + alpha;
  return { b0: alpha / a0, b1: 0, b2: -alpha / a0, a1: (-2 * Math.cos(w)) / a0, a2: (1 - alpha) / a0 };
}

/** |H(e^{iω})| of a biquad. */
export function biquadMagnitude(c: Biquad, w: number): number {
  const re = (z: number) => Math.cos(-z * w);
  const im = (z: number) => Math.sin(-z * w);
  const nr = c.b0 + c.b1 * re(1) + c.b2 * re(2);
  const ni = c.b1 * im(1) + c.b2 * im(2);
  const dr = 1 + c.a1 * re(1) + c.a2 * re(2);
  const di = c.a1 * im(1) + c.a2 * im(2);
  return Math.hypot(nr, ni) / Math.hypot(dr, di);
}

/** Resonator centre with control-voltage wobble (±8 %), clamped to [0.05, 0.45·Fs]. */
export function bendCenter(freqMHz: number, cv: number, fsMHz: number): number {
  return clampR(freqMHz * (1 + 0.08 * cv), 0.05, 0.45 * fsMHz);
}

/** Feedback delay in samples (µs·Fs, 0..255). */
export function bendDelaySamples(us: number, fsMHz: number): number {
  return clampR(Math.round(us * fsMHz), 0, 255);
}

/**
 * Chunks the bend scan re-runs before a chunk boundary so a feedback delay of
 * D samples is primed again (taps older than the restart read 0; within D − 2
 * samples of it they are exact). Also the number of consecutive chunk columns,
 * minus one, that one scan draw can fill: column c only reads column c − back − 1.
 */
export function bendLookback(D: number, K: number): number {
  return Math.ceil(Math.max(D - 2, 0) / Math.max(K, 1));
}

/** Linear drive from dB; scaled tiers normalise by min(1, 1440/outW). */
export function bendDrive(boostDB: number, outW: number, scaled: boolean): number {
  const g = Math.pow(10, clampR(boostDB, 0, 48) / 20);
  return scaled ? g * Math.min(1, 1440 / Math.max(outW, 1)) : g;
}

/** Control-voltage RC bandwidth (Hz), 0.08..8 log over motion −1..1. */
export function bendRcBandwidth(motion: number): number {
  const m = clamp01(0.5 * motion + 0.5);
  return Math.pow(2, Math.log2(0.08) + (Math.log2(8) - Math.log2(0.08)) * m);
}

/** RC-filtered sample-and-hold contact noise at time t (s) for bandwidth fc (Hz). */
export function rcNoise(t: number, fc: number, seed = SIGNAL_SEED): number {
  const u = Math.max(t, 0) * 8 * fc;
  const k = Math.floor(u);
  const ph = u - k;
  const a = Math.exp(-TAU / 8);
  const d = (i: number) => 2 * hashH(Math.max(i, 0), 0, 92, (seed ^ 0xb37d) >>> 0) - 1;
  let state = 0;
  for (let j = 0; j < 12; j++) state += (1 - a) * Math.pow(a, j) * d(k - 1 - j);
  const dk = d(k);
  return dk + (state - dk) * Math.pow(a, ph);
}

// ---------------------------------------------------------------------------
// Receiver analyze (40 §6) — mirror of the shader's per-line step
// ---------------------------------------------------------------------------

export interface RxState {
  hP: number;
  hV: number;
  bP: number;
  bL: number;
  agc: number;
  vP: number;
  vV: number;
  cL: number;
}

export const RX_INITIAL: Readonly<RxState> = { hP: 0, hV: 0, bP: 0, bL: 1, agc: 1, vP: 0, vV: 0, cL: 1 };

export function wrapPi(a: number): number {
  return a - TAU * Math.floor((a + Math.PI) / TAU);
}

/** Free-run velocity safety bound (deviation: the reference is unbounded). */
export const H_VEL_LIMIT = 180;

/** One line of the analyze walk. meas = (edge, syncDepth, burstPhase, burstLock). */
export function analyzeLine(
  r: RxState,
  meas: [number, number, number, number],
  sx = 1,
  agcSpeed = 1,
): [number, number, number, number] {
  const [edge, depth, ph, bl] = meas;
  let syncLock = smoothstep(0.1, 0.34, depth);
  if (edge >= 0) {
    const err = edge - r.hP;
    r.hV = 0.82 * r.hV + 0.018 * err;
    r.hP += r.hV + 0.16 * err;
  } else {
    r.hP += r.hV;
    r.hV *= 1.008;
    syncLock = 0;
  }
  r.hV = clampR(r.hV, -H_VEL_LIMIT * sx, H_VEL_LIMIT * sx);
  r.hP = clampR(r.hP, -90 * sx, 90 * sx);
  const e = wrapPi(ph - r.bP);
  r.bP = wrapPi(r.bP + e * (0.035 + (1 - 0.035) * bl));
  r.bL = 0.985 * r.bL + (bl - 0.985 * r.bL) * 0.24;
  r.cL = r.cL + (bl - r.cL) * 0.08;
  const target = clampR(0.4 / Math.max(depth, 0.08), 0.55, 2.8);
  r.agc += (target - r.agc) * ((0.025 + 0.08 * syncLock) * agcSpeed);
  return [r.hP, r.agc, r.bP, Math.min(syncLock, r.bL, r.cL)];
}

/** V-roll target velocity (lines/frame), times the Roll Speed sub-control. */
export function rollTarget(R: number, nu: number, sdFrozen: boolean, sy = 1, speed = 1): number {
  if (sdFrozen) return (1 + 21 * Math.pow(R, 1.3) + 1.5 * nu) * speed;
  return (1 + 38 * Math.pow(R, 1.2) + nu * (1 + 1.5 * R)) * sy * speed;
}

/**
 * Hash epoch for a damage pattern that refreshes at `rate` of the frame rate:
 * floor(tf · rate). rate 1 is exactly tf (a new pattern every frame, the stock
 * behaviour); lower rates hold each pattern for ~1/rate frames.
 */
export function rateEpoch(tf: number, rate: number): number {
  const r = clampR(rate, 0.02, 1);
  return Math.floor(Math.max(tf, 0) * r);
}

/** Halation tint, stock warm red at 1, neutral (same luma) at 0, extrapolated above 1. */
export const HALATION_TINT: Vec3 = [1.3, 0.62, 0.4];
export function halationTint(t: number): Vec3 {
  const k = clampR(t, 0, 2);
  const g = 0.299 * HALATION_TINT[0] + 0.587 * HALATION_TINT[1] + 0.114 * HALATION_TINT[2];
  return HALATION_TINT.map((c) => Math.max(g * (1 - k) + c * k, 0)) as Vec3;
}

/** Highest halation mip LOD: min(mips − 1, 3.5 · radius). */
export function halationMaxLod(numMips: number, radius: number): number {
  return Math.min(numMips - 1, 3.5 * clampR(radius, 0.25, 2));
}

/** RF link noise floor σ (stock 0.004) plus the RF Hiss sub-control. */
export const FM_NOISE_FLOOR = 0.004;
export const fmNoiseFloor = (rf: number): number => FM_NOISE_FLOOR + 0.05 * clamp01(rf);

// ---------------------------------------------------------------------------
// Snow / post / mod / feedback transforms
// ---------------------------------------------------------------------------

/** Per-frame snow pool retention base (before the lock-window factor). */
export function snowRetention(pool: number, fps: number): number {
  const P = clamp01(pool);
  if (P <= 0.001) return 0;
  const halfLife = 0.005 + (0.42 - 0.005) * P * P * P;
  return Math.exp(-Math.LN2 / (halfLife * Math.max(fps, 1)));
}

/** Snow cell size in display px. SD (frozen kernel) is inverted and axis-aligned. */
export function snowCell(size: number, outW: number, sdFrozen: boolean): number {
  const z = clamp01(size);
  const ref = Math.max(1, outW / 854);
  return (sdFrozen ? 3 + (1.5 - 3) * z : 1 + 7 * z) * ref * 2;
}

/** Post-sharpen peaking gain 1.15k + 4.85k⁴. */
export function postSharpenGain(k: number): number {
  const c = clamp01(k);
  return 1.15 * c + 4.85 * c ** 4;
}

/** Mod IIR α = 1/(1 + max(1, r)). */
export function modAlpha(lowpass: number): number {
  return 1 / (1 + Math.max(1, lowpass));
}

/** IIR warm-up length so (1−α)^W < 0.004, 8..48. */
export function modWarmup(alpha: number): number {
  return clampR(Math.ceil(Math.log(0.004) / Math.log(1 - alpha)), 8, 48);
}

/** Host constant fine frequency of the wave bands. */
export const MOD_FINE = 0.95;

/** Mod pass reference (one walk, one lane) — exact sequential definition. */
export function modWalk(values: number[], f0: number, rho: number, alpha: number, phase0: number): number[] {
  let ph = phase0;
  let e = 0;
  return values.map((v) => {
    ph += f0 + rho * v;
    const s = v * (0.5 + 0.5 * Math.sin(TAU * ph));
    e = alpha * s + (1 - alpha) * e;
    return clamp01(2 * e + (s - e));
  });
}

// ---------------------------------------------------------------------------
// Param model → resolved signal params
// ---------------------------------------------------------------------------

/** Every ctx.p key this chain reads, with the default used when absent. */
export const SIGNAL_PARAM_DEFAULTS = {
  burn: 1,
  bleed: 1,
  postSharpen: 0,
  postGlow: 0,
  halation: 0,
  signalClean: 0,
  drift: 0,
  chromaBleed: 0,
  circuitBend: 0,
  bendMotion: 0,
  bendFrequencyMHz: 0.914,
  bendQ: 5,
  bendBoostDB: 24,
  bendThresholdLowIRE: 18,
  bendThresholdHighIRE: 160,
  bendFeedback: 0.009,
  bendFeedbackDelay: 0,
  jitter: 0,
  tear: 0,
  vroll: 0,
  dropouts: 0,
  dropoutStyle: 0,
  ghosting: 0,
  humBar: 0,
  headSwitch: 0,
  topSpectral: 0,
  sparkle: 0,
  sparkleBand: 0.5,
  grit: 0,
  modMix: 0,
  modWaves: 50,
  modReact: 0,
  modLowpass: 3,
  modOrient: 1,
  modColor: 1,
  modDir: 0,
  modBlend: 2,
  soften: 0,
  // Sub-controls (NOTES-subcontrols.md): each default reproduces the stock constant.
  postGlowSpread: 1,
  glowThreshold: 0.22,
  halationRadius: 1,
  halationTint: 1,
  tearRate: 1,
  jitterRate: 1,
  rollSpeed: 1,
  agcSpeed: 1,
  dropoutLength: 1,
  dropoutRate: 1,
  headSwitchHeight: 1,
  humSpeed: 1,
  humBands: 1,
  ghostDelay: 1,
  gritSize: 1,
  rfNoise: 0,
  modSpeed: 1,
  scanBlend: 1,
  feedbackMix: 0,
  fbZoom: 1,
  fbRotate: 0,
  fbHue: 0,
  fbTrails: 0.94,
  // Snow (dormant until the user raises Snow) and start-of-line instability.
  analogSnow: 0,
  analogSnowSize: 1,
  analogSnowPool: 0,
  snowFloor: 0,
  leftEdge: 0,
} as const;

export type SignalKey = keyof typeof SIGNAL_PARAM_DEFAULTS;

export function readParam(p: TubesetResolved, key: SignalKey): number {
  const v = p[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : SIGNAL_PARAM_DEFAULTS[key];
}

export interface SignalParams {
  burn: number;
  chromaGain: number;
  postSharpen: number;
  postGlow: number;
  halation: number;
  signalClean: number;
  drift: number;
  chromaBleed: number;
  bendWet: number;
  bendMotion: number;
  bendFreq: number;
  bendQ: number;
  bendBoost: number;
  bendLo: number;
  bendHi: number;
  bendFb: number;
  bendDelayUs: number;
  jitter: number;
  tear: number;
  tearDrive: number;
  vroll: number;
  dropouts: number;
  dropoutStyle: number;
  ghosting: number;
  hum: number;
  headSwitch: number;
  topSpectral: number;
  sparkleDrive: number;
  sparkleShift: number;
  grit: number;
  modMix: number;
  modWaves: number;
  modReact: number;
  modAlpha: number;
  modVertical: boolean;
  modRgb: boolean;
  modBack: boolean;
  modBlend: number;
  soften: number;
  fbMix: number;
  fbZoom: number;
  fbRotate: number;
  fbHue: number;
  fbLoopGain: number;
  snowAmt: number;
  snowSize: number;
  snowPool: number;
  snowFloor: number;
  leftEdge: number;
  postGlowSpread: number;
  glowThreshold: number;
  halationRadius: number;
  halationTint: number;
  tearRate: number;
  jitterRate: number;
  rollSpeed: number;
  agcSpeed: number;
  dropoutLength: number;
  dropoutRate: number;
  headSwitchHeight: number;
  humSpeed: number;
  humBands: number;
  ghostDelay: number;
  gritSize: number;
  rfNoise: number;
  modSpeed: number;
  scanBlend: number;
}

/**
 * ctx.p (already macro-resolved and tube-coupled by HOST) → signal params.
 * Applies the 50 §1 range clamps and the uniform-fill transforms that belong
 * to the signal chain. The beat pulse is not modelled (always 0).
 */
export function resolveSignal(p: TubesetResolved): SignalParams {
  const r = (k: SignalKey) => readParam(p, k);
  const sparkle = clamp01(r('sparkle'));
  const tear = clamp01(r('tear'));
  return {
    burn: clampR(r('burn'), 0.4, 2),
    chromaGain: clampR(r('bleed'), 0, 2.5),
    postSharpen: clamp01(r('postSharpen')),
    postGlow: clamp01(r('postGlow')),
    halation: clamp01(r('halation')),
    signalClean: clamp01(r('signalClean')),
    drift: clampR(r('drift'), 0, 1.2),
    chromaBleed: clamp01(r('chromaBleed')),
    bendWet: clamp01(r('circuitBend')),
    bendMotion: clampR(r('bendMotion'), -1, 1),
    bendFreq: clampR(r('bendFrequencyMHz'), 0.05, 5.5),
    bendQ: clampR(r('bendQ'), 0.25, 30),
    bendBoost: clampR(r('bendBoostDB'), 0, 48),
    bendLo: Math.min(clampR(r('bendThresholdLowIRE'), -40, 160), clampR(r('bendThresholdHighIRE'), -40, 160)),
    bendHi: Math.max(clampR(r('bendThresholdLowIRE'), -40, 160), clampR(r('bendThresholdHighIRE'), -40, 160)),
    bendFb: clampR(r('bendFeedback'), 0, 0.25),
    bendDelayUs: clampR(r('bendFeedbackDelay'), 0, 1.5),
    jitter: clamp01(r('jitter')),
    tear,
    tearDrive: tear ** 3,
    vroll: clamp01(r('vroll')),
    dropouts: clamp01(r('dropouts')),
    dropoutStyle: Math.round(clampR(r('dropoutStyle'), 0, 4)),
    ghosting: clampR(r('ghosting'), -1, 1),
    hum: clamp01(r('humBar')),
    headSwitch: clamp01(r('headSwitch')),
    topSpectral: clamp01(r('topSpectral')),
    sparkleDrive: sparkle ** 3,
    sparkleShift: Math.round(1 + 4 * clamp01(r('sparkleBand'))),
    grit: clamp01(r('grit')),
    modMix: clamp01(r('modMix')),
    modWaves: clampR(r('modWaves'), 10, 150),
    modReact: clampR(r('modReact'), 0, 0.3),
    modAlpha: modAlpha(clampR(r('modLowpass'), 0, 8)),
    modVertical: r('modOrient') >= 0.5,
    modRgb: r('modColor') > 0.5,
    modBack: r('modDir') > 0.5,
    modBlend: Math.round(clampR(r('modBlend'), 0, 3)),
    soften: clamp01(r('soften')),
    fbMix: clamp01(r('feedbackMix')),
    fbZoom: clampR(r('fbZoom'), 0.88, 1.12),
    fbRotate: clampR(r('fbRotate'), -0.12, 0.12),
    fbHue: clampR(r('fbHue'), 0, 0.2),
    // fbGain = 1, fbDecay = min(fbTrails, 0.99) — only the product matters.
    fbLoopGain: clampR(r('fbTrails'), 0.8, 0.99),
    snowAmt: clamp01(r('analogSnow')),
    snowSize: clamp01(r('analogSnowSize')),
    snowPool: clamp01(r('analogSnowPool')),
    snowFloor: clamp01(r('snowFloor')),
    leftEdge: clamp01(r('leftEdge')),
    postGlowSpread: clampR(r('postGlowSpread'), 0.25, 4),
    glowThreshold: clampR(r('glowThreshold'), 0, 0.9),
    halationRadius: clampR(r('halationRadius'), 0.25, 2),
    halationTint: clampR(r('halationTint'), 0, 2),
    tearRate: clampR(r('tearRate'), 0.02, 1),
    jitterRate: clampR(r('jitterRate'), 0.02, 1),
    rollSpeed: clampR(r('rollSpeed'), -3, 3),
    agcSpeed: clampR(r('agcSpeed'), 0.1, 4),
    dropoutLength: clampR(r('dropoutLength'), 0.1, 4),
    dropoutRate: clampR(r('dropoutRate'), 0.02, 1),
    headSwitchHeight: clampR(r('headSwitchHeight'), 0.25, 4),
    humSpeed: clampR(r('humSpeed'), -3, 3),
    humBands: clampR(r('humBands'), 1, 8),
    ghostDelay: clampR(r('ghostDelay'), 0.25, 4),
    gritSize: clampR(r('gritSize'), 0.25, 4),
    rfNoise: clamp01(r('rfNoise')),
    modSpeed: clampR(r('modSpeed'), 0, 8),
    scanBlend: clampR(r('scanBlend'), 0.25, 3),
  };
}

/** Clock values the passes use, derived from the pipeline context. */
export function signalClock(ctx: Pick<PassCtx, 'frame' | 'field' | 'time' | 'dt'>): {
  tf: number;
  field: number;
  fieldCount: number;
  lockT: number;
  seconds: number;
  fps: number;
} {
  const tf = Math.max(0, Math.floor(ctx.frame));
  // Field clock advances 0.5 per rendered frame (one field per frame):
  // field counter == frame, colour phase from the pipeline's field index.
  return {
    tf,
    field: ((Math.round(ctx.field) % 4) + 4) % 4,
    fieldCount: tf,
    lockT: 0.72 * 0.5 * tf,
    seconds: ctx.time,
    fps: fpsFromDt(ctx.dt),
  };
}
