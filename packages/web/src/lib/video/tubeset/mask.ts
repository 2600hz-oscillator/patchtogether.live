// packages/web/src/lib/video/tubeset/mask.ts
//
// TUBESET procedural slot-mask phosphor tile (Screen Type 0).
//
// A staggered ("brick") slot mask of vertical rounded capsules, generated
// from the measurements in 10-crt-core.md §5.0 — no image asset ships:
//   - native cell = 96 texels (one cell spans `pitch` output px on both axes)
//   - capsule column spacing 64 texels, colour order R,G,B left to right
//     (triad = 192 texels = 2 cells)
//   - row period 96 texels; alternate columns offset by half a row (48)
//   - capsule half-max width ≈ 43/64 (67 % duty), half-max height ≈ 75/96 (78 %)
//   - soft edges with a ≈10-texel ramp, black matrix 0
//   - peak colours R (0.93,0.25,0.22), G (0.29,0.92,0.33), B (0.27,0.47,1.00)
//   - optional ±2 % per-capsule peak variance
// Luma repeats every 128×96 texels, full colour every 384×96 — so the tile is
// 384×96 and repeat-wrapped. The CRT pass multiplies luma by
// `maskNormalisation()` (= 0.5 / mean luma) so the structure mean lands at 0.5.

import type { StaticTexture } from './types';
import { hashU32, luma601, smoothstep } from './display-math';

export const MASK_NAME = 'mask';
export const MASK_CELL = 96;
export const MASK_COLUMN = 64;
export const MASK_TILE_W = 384;
export const MASK_TILE_H = 96;

/** Measured peak colours of the coloured asset. */
export const MASK_PEAKS_MEASURED: readonly (readonly [number, number, number])[] = [
  [0.93, 0.25, 0.22],
  [0.29, 0.92, 0.33],
  [0.27, 0.47, 1.0],
];

/**
 * Peaks actually used: the measured chromaticities rescaled to a common luma
 * (the mean of the three peak lumas). The CRT pass takes STRUCTURE from luma and
 * COLOUR from luma-normalised chroma, so equal-luma peaks keep the measured
 * 128×96 luma period (otherwise green columns would read ~1.5× brighter than red).
 */
export const MASK_PEAKS: readonly (readonly [number, number, number])[] = (() => {
  const l = MASK_PEAKS_MEASURED.map((c) => luma601(c[0], c[1], c[2]));
  const target = (l[0]! + l[1]! + l[2]!) / 3;
  return MASK_PEAKS_MEASURED.map((c, i) => {
    const k = target / l[i]!;
    return [c[0] * k, c[1] * k, c[2] * k] as const;
  });
})();

export interface MaskOptions {
  /** Per-capsule peak variance (± fraction). Default 0.02. */
  variance?: number;
  /** Edge ramp width in texels (full width of the smoothstep). Default 10. */
  ramp?: number;
  /** Half-max capsule width / height in texels. Defaults 43 / 75. */
  width?: number;
  height?: number;
}

/** Capsule (vertical stadium) coverage at a texel centre; 0.5 at the half-max contour. */
function capsule(dx: number, dy: number, halfW: number, halfH: number, ramp: number): number {
  const seg = Math.max(halfH - halfW, 0);
  const sd = Math.hypot(dx, Math.max(Math.abs(dy) - seg, 0)) - halfW;
  return 1 - smoothstep(-ramp / 2, ramp / 2, sd);
}

export function buildMaskTexture(opts: MaskOptions = {}): StaticTexture {
  const variance = opts.variance ?? 0.02;
  const ramp = opts.ramp ?? 10;
  const halfW = (opts.width ?? 43) / 2;
  const halfH = (opts.height ?? 75) / 2;
  const W = MASK_TILE_W;
  const H = MASK_TILE_H;
  const data = new Float32Array(W * H * 4);
  const cols = W / MASK_COLUMN;
  for (let y = 0; y < H; y++) {
    const ty = y + 0.5;
    for (let x = 0; x < W; x++) {
      const tx = x + 0.5;
      // Nearest capsule column (and its neighbours, for soft-edge overlap).
      const k = Math.floor(tx / MASK_COLUMN);
      let r = 0;
      let g = 0;
      let b = 0;
      for (let dk = -1; dk <= 1; dk++) {
        const kk = k + dk;
        const kw = ((kk % cols) + cols) % cols;
        const cx = (kk + 0.5) * MASK_COLUMN;
        const yOff = kw & 1 ? MASK_CELL / 2 : 0;
        // Nearest row centre (wrapped).
        const rowPos = (ty - MASK_CELL / 2 - yOff) / MASK_CELL;
        for (let dj = 0; dj <= 1; dj++) {
          const j = Math.floor(rowPos) + dj;
          const cy = MASK_CELL / 2 + yOff + j * MASK_CELL;
          const c = capsule(tx - cx, ty - cy, halfW, halfH, ramp);
          if (c <= 0) continue;
          // One capsule row per tile height, so a capsule is identified by its column.
          const v = 1 + variance * (2 * hashU32(kw, 0, 41, 1) - 1);
          const peak = MASK_PEAKS[kw % 3] as readonly [number, number, number];
          r = Math.max(r, c * v * peak[0]);
          g = Math.max(g, c * v * peak[1]);
          b = Math.max(b, c * v * peak[2]);
        }
      }
      const i = (y * W + x) * 4;
      data[i] = r;
      data[i + 1] = g;
      data[i + 2] = b;
      data[i + 3] = 1;
    }
  }
  return { name: MASK_NAME, width: W, height: H, data, mips: true, wrap: 'repeat' };
}

export function maskMeanLuma(tex: StaticTexture): number {
  let s = 0;
  const n = tex.width * tex.height;
  for (let i = 0; i < n; i++) s += luma601(tex.data[i * 4] as number, tex.data[i * 4 + 1] as number, tex.data[i * 4 + 2] as number);
  return s / n;
}

let cached: { tex: StaticTexture; norm: number } | null = null;

/** Memoised default tile (what the pipeline uploads as the 'mask' texture). */
export function defaultMaskTexture(): StaticTexture {
  if (!cached) {
    const tex = buildMaskTexture();
    cached = { tex, norm: 0.5 / Math.max(maskMeanLuma(tex), 0.001) };
  }
  return cached.tex;
}

/** Host normalisation multiplier for the slot texture: 0.5 / mean luma of the default tile. */
export function maskNormalisation(): number {
  defaultMaskTexture();
  return (cached as { norm: number }).norm;
}
