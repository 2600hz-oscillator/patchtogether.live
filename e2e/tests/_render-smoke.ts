// Shared harness for Layer-B DETERMINISTIC render-smoke (DRS) specs — the cure
// for the wall-clock-sampling flake class (plan §5 Layer B). Instead of
// `spawn → waitForTimeout(N) → read pixels once and hope enough rAF frames +
// decode cadence happened` (three un-synchronized clocks, all flaky), the DRS:
//
//   1. installRenderSmokeHooks() BEFORE page.goto(): PAUSE the engine rAF loop
//      (so the test owns the exact frame count) + PIN the engine clock (so a
//      time-animated module renders an identical frame every step).
//   2. spawn a deterministic source (`shapes`) → module.
//   3. stepAndReadStats(): inside ONE page.evaluate (no await → rAF/decode/blit
//      can't interleave) drive engine.step() a FIXED number of times, then read
//      the node's output FBO ONCE via gl.readPixels and compute sparse luma
//      stats + the EXACT engine frame-count DELTA + any GL errors.
//   4. assertRenderStats(): floors + counts only — exact frame delta, FBO
//      readable, zero GL errors, non-black, structured. Renderer-tolerant
//      (SwiftShader vs real GPU disagree on exact pixels but both clear the
//      floors), so a genuine black/flat/GL-error regression still fails while
//      driver pixel divergence never trips it.
//
// No waitForTimeout, no poll, no animation-diff, no exact-pixel assert.

import { type Page, expect } from '@playwright/test';

export interface RenderStats {
  /** Engine frame count advanced by EXACTLY the steps we drove (loop paused). */
  framesDelta: number;
  fbComplete: boolean;
  glErrors: number[];
  nonZeroFrac: number;
  variance: number;
  mean: number;
  /** Only when `bands` was requested: the mean of (r+g+b)/3 over every 4th
   *  pixel of each horizontal band of the picture, listed TOP → BOTTOM. */
  bandMeans?: number[];
  /** Only when `grid` was requested: the picture cut into `grid` columns ×
   *  round(grid·H/W) rows, each cell's mean [r, g, b] over every 4th pixel,
   *  rows listed TOP → BOTTOM, left → right within a row. A COLOUR signature,
   *  for a check that two renders differ in hue as well as in brightness. */
  gridRgb?: Array<[number, number, number]>;
}

/** Install the determinism hooks BEFORE the app boots (call before page.goto):
 *  pause the engine rAF loop + pin the engine clock. `frozenTimeSec` is any
 *  constant (default 2.0, off-zero so drift terms are exercised, not the t=0
 *  degenerate). */
export async function installRenderSmokeHooks(page: Page, frozenTimeSec = 2.0): Promise<void> {
  await page.addInitScript((t) => {
    const g = globalThis as unknown as { __videoEnginePause?: boolean; __videoEngineFreezeTime?: number };
    g.__videoEnginePause = true;
    g.__videoEngineFreezeTime = t;
  }, frozenTimeSec);
}

/** Keep `nodeId` (and everything feeding it) drawing on every step, wherever its
 *  card is. Call after spawning, before the first step.
 *
 *  The engine skips a node whose card was last reported off screen. A new rack
 *  opens looking at another part of the canvas and then jumps to the spawned
 *  cards; the browser reports the change a frame or more later. Steps driven by
 *  hand in that gap draw nothing at all, and a module that is then frozen stays
 *  black for good. A render lease takes the card's position out of it, so there
 *  is nothing to wait for. */
export async function holdRender(page: Page, nodeId: string): Promise<void> {
  await page.evaluate((id) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { acquireRenderLease: (id: string) => () => void } };
    };
    w.__engine().getDomain('video').acquireRenderLease(id);
  }, nodeId);
}

/** How many frames `nodeId` has really drawn: a skipped node does not count,
 *  though the engine's own frame counter still moves. */
export async function framesDrawn(page: Page, nodeId: string): Promise<number> {
  return page.evaluate((id) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { framesDrawnFor: (id: string) => number } };
    };
    return w.__engine().getDomain('video').framesDrawnFor(id);
  }, nodeId);
}

/** Drive the video engine `steps` frames SYNCHRONOUSLY (one evaluate, no yield),
 *  then read `nodeId`'s output texture (optionally a named output `portId`) once
 *  and return luma stats + the exact engine frame-count delta + GL errors.
 *  `bands` (optional) additionally folds the SAME readback into per-band means
 *  (`RenderStats.bandMeans`, top → bottom) for a module whose law is banded
 *  down the picture; `grid` (optional) folds it into per-cell mean colours
 *  (`RenderStats.gridRgb`); omitted, nothing about the result changes. */
export async function stepAndReadStats(
  page: Page,
  opts: { nodeId: string; portId?: string; steps: number; bands?: number; grid?: number },
): Promise<RenderStats> {
  return page.evaluate(({ nodeId, portId, steps, bands, grid }) => {
    const w = globalThis as unknown as {
      __engine: () => {
        getDomain: (d: string) => {
          gl: WebGL2RenderingContext;
          step: () => void;
          currentFrameCount: () => number;
          outputTexture: (id: string, port?: string) => WebGLTexture | null;
          res: { width: number; height: number };
        };
      };
    };
    const vid = w.__engine().getDomain('video');
    const gl = vid.gl;
    while (gl.getError() !== gl.NO_ERROR) { /* drain pre-existing */ }

    const before = vid.currentFrameCount();
    for (let i = 0; i < steps; i++) vid.step();
    const framesDelta = vid.currentFrameCount() - before;

    const glErrors: number[] = [];
    let e: number;
    while ((e = gl.getError()) !== gl.NO_ERROR) glErrors.push(e);

    const tex = vid.outputTexture(nodeId, portId) as WebGLTexture | null;
    const { width: W, height: H } = vid.res;
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    const px = new Uint8Array(W * H * 4);
    if (complete) gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    while (gl.getError() !== gl.NO_ERROR) { /* drain readback (already captured) */ }

    let n = 0, sum = 0, sumSq = 0, nonZero = 0;
    for (let i = 0; i < px.length; i += 4 * 16) {
      const v = (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
      sum += v; sumSq += v * v; n++;
      if (v > 8) nonZero++;
    }
    const mean = n ? sum / n : 0;
    const variance = n ? sumSq / n - mean * mean : 0;
    const stats: RenderStats = { framesDelta, fbComplete: complete, glErrors, nonZeroFrac: n ? nonZero / n : 0, variance, mean };
    if (bands !== undefined && bands > 0) {
      // ⚠ gl.readPixels row 0 is the BOTTOM of the picture (GL's origin is the
      // bottom-left corner), so band 0 — the TOP band — is the LAST rows of the
      // buffer. Rather than reverse the buffer, derive each row's position from
      // the top exactly as a fragment shader does from vUv (rowFromTop =
      // 1 − uv.y, uv.y = (row + 0.5) / H) and bucket it with floor(rowFromTop ·
      // bands), clamped: the same band assignment a banded module makes per
      // pixel, so a band here IS that band on the picture.
      const sums = new Float64Array(bands);
      const counts = new Uint32Array(bands);
      for (let r = 0; r < H; r++) {
        const rowFromTop = 1 - (r + 0.5) / H;
        let k = Math.floor(rowFromTop * bands);
        if (k < 0) k = 0; else if (k > bands - 1) k = bands - 1;
        const row = r * W * 4;
        for (let x = 0; x < W; x += 4) {
          const i = row + x * 4;
          sums[k] += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
          counts[k]++;
        }
      }
      stats.bandMeans = Array.from(sums, (s, k) => (counts[k] ? s / counts[k]! : 0));
    }
    if (grid !== undefined && grid > 0) {
      // Same top-origin rule as `bands`: buffer row r is (H-1-r) from the top.
      const cols = grid;
      const rows = Math.max(1, Math.round((grid * H) / W));
      const acc = new Float64Array(cols * rows * 3);
      const cnt = new Uint32Array(cols * rows);
      for (let r = 0; r < H; r += 4) {
        const rowFromTop = 1 - (r + 0.5) / H;
        const cy = Math.min(rows - 1, Math.max(0, Math.floor(rowFromTop * rows)));
        const row = r * W * 4;
        for (let x = 0; x < W; x += 4) {
          const cx = Math.min(cols - 1, Math.floor(((x + 0.5) / W) * cols));
          const k = cy * cols + cx;
          const i = row + x * 4;
          acc[k * 3] += px[i]!;
          acc[k * 3 + 1] += px[i + 1]!;
          acc[k * 3 + 2] += px[i + 2]!;
          cnt[k]++;
        }
      }
      stats.gridRgb = Array.from(cnt, (n, k) =>
        (n ? [acc[k * 3]! / n, acc[k * 3 + 1]! / n, acc[k * 3 + 2]! / n] : [0, 0, 0]) as [number, number, number],
      );
    }
    return stats;
  }, opts);
}

/** The standard DRS assertion bundle: exact frame count, FBO readable, zero GL
 *  errors, non-black, structured. Floors only (renderer-tolerant). */
export function assertRenderStats(
  stats: RenderStats,
  steps: number,
  opts: { minNonZeroFrac?: number; minVariance?: number } = {},
): void {
  expect(stats.framesDelta, 'engine advanced exactly the fixed frame count (loop paused)').toBe(steps);
  expect(stats.fbComplete, 'output FBO readable').toBe(true);
  expect(stats.glErrors, `GL errors during render: [${stats.glErrors.join(',')}]`).toEqual([]);
  expect(stats.nonZeroFrac, 'output is not all-black').toBeGreaterThan(opts.minNonZeroFrac ?? 0.02);
  expect(stats.variance, 'output has spatial structure (not a flat fill)').toBeGreaterThan(opts.minVariance ?? 15);
}
