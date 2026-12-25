// VIRTUAL CRT on the real GPU. A heavy WebGL spec (`*-render-smoke.spec.ts`),
// so it runs in the real-GPU attest set; the owner, 2026-12-25: "have good
// tests for this, it's fine if they are gpu attest tests".
//
// The harness is `_render-smoke.ts`: the engine's rAF loop is paused and its
// clock pinned, and the test steps the engine itself. Most checks read FROZEN
// frames: VIRTUAL CRT's `freeze` draws a canonical frame (fresh history, the
// module clocks at zero) that depends only on its params, its input and the
// size, so two frozen frames with the same settings are bit-identical. That is
// what lets a "this control changes nothing here" check be EXACT, and every
// such check below is paired with a "this control moves the picture" check on
// the same base frame, so a probe stuck at zero cannot pass for one.
//
// Claims:
//   1. INIT renders a structured picture with zero GL errors, and freeze holds it.
//   2. At rest, TUBE draws what TUBESET draws, on all twelve TUBESET looks and
//      on live frames (within the measured float tolerance of two programs).
//   3. Mix 0 is the input, exactly, in TUBE, LINE and Lite with every bend up.
//   4. Each control moves OUT in each picture that honours it, and leaves it
//      bit-identical in each picture that does not.
//   5. Drift Y (the one clock-driven bend) moves the picture on live frames.
//   6. Switching Output or Lite never shows a black or stale frame.
//   7. A real cable into mirror_x_gate flips the picture once per rising edge.
//   8. A real cable into MOD 1 moves a new control at depth 1, not at depth 0.
//   9. Every raster tier and every preset renders a structured frame.
//
// Frame counts and in-page observation only, no millisecond waits (AGENTS
// boundary 2).

import { test, expect } from './_fixtures';
import { type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { installRenderSmokeHooks, stepAndReadStats, assertRenderStats } from './_render-smoke';
import { TUBESET_PRESETS } from '../../packages/web/src/lib/video/tubeset/presets';
import { TUBESET_DEFAULTS } from '../../packages/web/src/lib/video/tubeset/params';
import { VC_DEFAULTS, VC_MOD_DESTINATIONS, VC_PRESETS } from '../../packages/web/src/lib/video/virtualcrt/params';

const FIXED_STEPS = 8;

/** A colourful, asymmetric, still source (the clock is pinned): MANDLEBLOT off-axis and turned. */
const SOURCE = { zoom: 0.12, center_x: -0.74, center_y: 0.2, rotation: 0.08, iterations: 120, color_cycle: 1 } as const;

/** "The same picture as TUBESET": no pixel more than 2 levels apart. Measured on
 *  Apple M5 / ANGLE Metal, 2026-12-25: every TUBESET look differs by at most 1
 *  level (13 to 48 507 of 786 432 px, the most on HOT PHOSPHOR), which is
 *  rounding in the two modules' final un-premultiply. The control (Fold 0.3)
 *  moves 784 319 px by more than 8 levels. */
const SAME_AS_TUBESET = { maxLevel: 2, maxOverRatio: 0 } as const;

/** "Moves the picture": at least this share of pixels change by more than 8 levels. */
const MOVED_RATIO = 0.002;

type Mode = 'TUBE' | 'LINE' | 'LITE';
const MODE_PARAMS: Record<Mode, Record<string, number>> = {
  TUBE: { output: 0, lite: 0 },
  LINE: { output: 1, lite: 0 },
  LITE: { output: 0, lite: 1 },
};

interface Diff {
  n: number;
  maxLevel: number;
  /** Pixels with any channel more than 8 levels apart. */
  over8: number;
  /** Pixels with any channel more than SAME_AS_TUBESET.maxLevel apart. */
  overTol: number;
  differing: number;
}

const ratio = (d: Diff, k: 'over8' | 'overTol' | 'differing'): number => d[k] / d.n;
const fmt = (d: Diff): string =>
  `${d.differing} of ${d.n} px differ, ${d.over8} by more than 8, ${d.overTol} by more than ${SAME_AS_TUBESET.maxLevel}, max ${d.maxLevel}`;

/** Write params straight to the engine handles (the CV bridge's entry point), so the next step uses them. */
async function setVideoParams(page: Page, nodeId: string, values: Record<string, number>): Promise<void> {
  await page.evaluate(({ nodeId, values }) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { setParam: (n: string, p: string, v: number) => void } };
    };
    const vid = w.__engine().getDomain('video');
    for (const [k, v] of Object.entries(values)) vid.setParam(nodeId, k, v);
  }, { nodeId, values });
}

/**
 * Step the engine `steps` frames, then copy each listed node's output into a
 * page-side store under its key (the pixels never leave the page). Returns the
 * exact frame delta, GL errors, and per-key floors for assertRenderStats.
 */
async function stepAndKeep(
  page: Page,
  steps: number,
  keep: Record<string, string>,
): Promise<{ framesDelta: number; glErrors: number[]; stats: Record<string, { fbComplete: boolean; nonZeroFrac: number; variance: number; mean: number }> }> {
  return page.evaluate(({ steps, keep }) => {
    const w = globalThis as unknown as {
      __vcShots?: Record<string, Uint8Array>;
      __engine: () => {
        getDomain: (d: string) => {
          gl: WebGL2RenderingContext;
          step: () => void;
          currentFrameCount: () => number;
          outputTexture: (id: string) => WebGLTexture | null;
          res: { width: number; height: number };
        };
      };
    };
    const vid = w.__engine().getDomain('video');
    const gl = vid.gl;
    while (gl.getError() !== gl.NO_ERROR) { /* drain */ }
    const before = vid.currentFrameCount();
    for (let i = 0; i < steps; i++) vid.step();
    const framesDelta = vid.currentFrameCount() - before;
    const glErrors: number[] = [];
    let e: number;
    while ((e = gl.getError()) !== gl.NO_ERROR) glErrors.push(e);
    const store = (w.__vcShots ??= {});
    const stats: Record<string, { fbComplete: boolean; nonZeroFrac: number; variance: number; mean: number }> = {};
    const { width: W, height: H } = vid.res;
    for (const [key, nodeId] of Object.entries(keep)) {
      const fb = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, vid.outputTexture(nodeId), 0);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      const px = new Uint8Array(W * H * 4);
      if (complete) gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fb);
      store[key] = px;
      let n = 0, sum = 0, sumSq = 0, nonZero = 0;
      for (let i = 0; i < px.length; i += 64) {
        const v = (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
        sum += v; sumSq += v * v; n++;
        if (v > 8) nonZero++;
      }
      const mean = n ? sum / n : 0;
      stats[key] = { fbComplete: complete, nonZeroFrac: n ? nonZero / n : 0, variance: n ? sumSq / n - mean * mean : 0, mean };
    }
    while (gl.getError() !== gl.NO_ERROR) { /* drain readback */ }
    return { framesDelta, glErrors, stats };
  }, { steps, keep });
}

/** Compare two kept frames, pixel by pixel, in the page. */
async function compare(page: Page, a: string, b: string): Promise<Diff> {
  return page.evaluate(({ a, b, tol }) => {
    const store = (globalThis as unknown as { __vcShots?: Record<string, Uint8Array> }).__vcShots ?? {};
    const x = store[a];
    const y = store[b];
    if (!x || !y || x.length !== y.length) throw new Error(`cannot compare ${a} with ${b}`);
    let maxLevel = 0, over8 = 0, overTol = 0, differing = 0;
    for (let i = 0; i < x.length; i += 4) {
      const d = Math.max(Math.abs(x[i]! - y[i]!), Math.abs(x[i + 1]! - y[i + 1]!), Math.abs(x[i + 2]! - y[i + 2]!), Math.abs(x[i + 3]! - y[i + 3]!));
      if (d > 0) differing++;
      if (d > 8) over8++;
      if (d > tol) overTol++;
      if (d > maxLevel) maxLevel = d;
    }
    return { n: x.length / 4, maxLevel, over8, overTol, differing };
  }, { a, b, tol: SAME_AS_TUBESET.maxLevel });
}

/** Keep one frame of `node` after `steps` and assert the standard floors on it. */
async function keepOne(page: Page, key: string, node: string, steps: number): Promise<void> {
  const r = await stepAndKeep(page, steps, { [key]: node });
  assertRenderStats({ ...r.stats[key]!, framesDelta: r.framesDelta, glErrors: r.glErrors }, steps);
}

async function read(page: Page, nodeId: string, key: string): Promise<unknown> {
  return page.evaluate(({ nodeId, key }) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { getNodeHandle: (n: string) => { read?: (k: string) => unknown } | null } };
    };
    return w.__engine().getDomain('video').getNodeHandle(nodeId)?.read?.(key);
  }, { nodeId, key });
}

const node = (id: string, type: string, x: number, y: number, params?: Record<string, number>) =>
  ({ id, type, position: { x, y }, domain: 'video' as const, ...(params ? { params } : {}) });
const vedge = (id: string, from: string, to: string, port = 'in') =>
  ({ id, from: { nodeId: from, portId: 'out' }, to: { nodeId: to, portId: port }, sourceType: 'video', targetType: 'video' });

/** MANDLEBLOT → VIRTUAL CRT → OUTPUT, optionally beside MANDLEBLOT → TUBESET → OUTPUT. */
async function spawnRig(page: Page, opts: { tubeset?: boolean; vc?: Record<string, number>; extraNodes?: unknown[]; extraEdges?: unknown[] } = {}): Promise<void> {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  const nodes: unknown[] = [
    node('src', 'mandleblot', 40, 40, { ...SOURCE }),
    node('vc', 'virtualcrt', 380, 40, opts.vc),
    node('out', 'videoOut', 720, 40),
    ...(opts.extraNodes ?? []),
  ];
  const edges: unknown[] = [vedge('e-src-vc', 'src', 'vc'), vedge('e-vc-out', 'vc', 'out'), ...(opts.extraEdges ?? [])];
  if (opts.tubeset) {
    nodes.push(node('ts', 'tubeset', 380, 360), node('out2', 'videoOut', 720, 360));
    edges.push(vedge('e-src-ts', 'src', 'ts'), vedge('e-ts-out2', 'ts', 'out2'));
  }
  await spawnPatch(page, nodes as never, edges as never);
}

/** Canonical frozen frame of the module with exactly these settings (on top of the defaults). Returns its floors. */
async function frozenShot(page: Page, key: string, values: Record<string, number>): Promise<{ nonZeroFrac: number; variance: number; mean: number; glErrors: number[] }> {
  await setVideoParams(page, 'vc', { ...VC_DEFAULTS, ...values, freeze: 1 });
  const r = await stepAndKeep(page, 1, { [key]: 'vc' });
  return { ...r.stats[key]!, glErrors: r.glErrors };
}

/** assertRenderStats' floors, as a reason string (empty when they hold). */
function floorsFail(s: { nonZeroFrac: number; variance: number; mean: number; glErrors: number[] }): string {
  if (s.glErrors.length) return `GL errors ${s.glErrors.join(',')}`;
  if (!(s.nonZeroFrac > 0.02)) return `all black (nonZero ${s.nonZeroFrac.toFixed(3)})`;
  if (!(s.variance > 15)) return `flat (variance ${s.variance.toFixed(1)}, mean ${s.mean.toFixed(1)})`;
  return '';
}

test.describe('VIRTUAL CRT — real-GPU render checks', () => {
  test('INIT renders structured, zero GL errors; freeze holds the frame bit-still', async ({ page, errorWatch }) => {
    test.setTimeout(90_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page);
    const a = await stepAndReadStats(page, { nodeId: 'vc', steps: FIXED_STEPS });
    assertRenderStats(a, FIXED_STEPS);
    await setVideoParams(page, 'vc', { freeze: 1 });
    const held = await stepAndReadStats(page, { nodeId: 'vc', steps: 1 });
    const frames = await read(page, 'vc', 'framesElapsed');
    const b = await stepAndReadStats(page, { nodeId: 'vc', steps: FIXED_STEPS });
    expect(b.framesDelta, 'the engine still advanced').toBe(FIXED_STEPS);
    expect(await read(page, 'vc', 'framesElapsed'), 'no VIRTUAL CRT draw ran while frozen').toBe(frames);
    expect([b.mean, b.variance], 'frozen output identical').toEqual([held.mean, held.variance]);
  });

  test('at rest, TUBE draws what TUBESET draws: all twelve TUBESET looks, frozen and live', async ({ page, errorWatch }) => {
    test.setTimeout(240_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page, { tubeset: true });
    for (let i = 0; i < TUBESET_PRESETS.length; i++) {
      const t = TUBESET_PRESETS[i]!;
      await setVideoParams(page, 'ts', { ...TUBESET_DEFAULTS, ...t.values, freeze: 1 });
      await setVideoParams(page, 'vc', { ...VC_DEFAULTS, ...VC_PRESETS[i]!.values, freeze: 1 });
      const r = await stepAndKeep(page, 1, { ts: 'ts', vc: 'vc' });
      assertRenderStats({ ...r.stats.vc!, framesDelta: r.framesDelta, glErrors: r.glErrors }, 1);
      const d = await compare(page, 'ts', 'vc');
      expect(ratio(d, 'overTol'), `${t.name}: ${fmt(d)}`).toBeLessThanOrEqual(SAME_AS_TUBESET.maxOverRatio);
    }
    // Live: both from INIT, the same frames, history and all.
    await setVideoParams(page, 'ts', { ...TUBESET_DEFAULTS, freeze: 0 });
    await setVideoParams(page, 'vc', { ...VC_DEFAULTS, freeze: 0 });
    await stepAndKeep(page, FIXED_STEPS, { ts: 'ts', vc: 'vc' });
    const live = await compare(page, 'ts', 'vc');
    expect(ratio(live, 'overTol'), `live INIT: ${fmt(live)}`).toBeLessThanOrEqual(SAME_AS_TUBESET.maxOverRatio);
    // The control: one circuit control moved must clear the tolerance by far.
    await setVideoParams(page, 'vc', { fold: 0.3 });
    await stepAndKeep(page, FIXED_STEPS, { ts: 'ts', vc: 'vc' });
    const ctl = await compare(page, 'ts', 'vc');
    expect(ratio(ctl, 'over8'), `the control (Fold 0.3) must differ from TUBESET: ${fmt(ctl)}`).toBeGreaterThan(10 * SAME_AS_TUBESET.maxOverRatio);
  });

  test('Mix 0 is the input, exactly, in TUBE, LINE and Lite with every bend up', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page);
    const bent = {
      lineTear: 1, wobble: 1, hDrift: 1, tint: 120, shimmer: 1, solar: 1, fold: 0.8, crush: 0.6, comb: 0.5, drive: 1.6,
      lock: 1, mirrorX: 1, mirrorY: 1, grain: 1, outputContrast: 1.4, outputBrightness: 0.2, geoCurve: 1, phosphor: 1,
    };
    for (const mode of ['TUBE', 'LINE', 'LITE'] as const) {
      await setVideoParams(page, 'vc', { ...VC_DEFAULTS, ...bent, ...MODE_PARAMS[mode], dryWet: 0 });
      await stepAndKeep(page, 2, { src: 'src', vc: 'vc' });
      const d = await compare(page, 'src', 'vc');
      expect(d.maxLevel, `${mode} at Mix 0: ${fmt(d)}`).toBe(0);
      // The control: a touch of Mix shows the bends, so the comparison can fail.
      await setVideoParams(page, 'vc', { dryWet: 0.25 });
      await stepAndKeep(page, 2, { src: 'src', vc: 'vc' });
      const c = await compare(page, 'src', 'vc');
      expect(ratio(c, 'over8'), `${mode} at Mix 0.25 differs from the input: ${fmt(c)}`).toBeGreaterThan(MOVED_RATIO);
    }
  });

  test('each control moves OUT where it is honoured and leaves it bit-identical where it is not', async ({ page, errorWatch }) => {
    test.setTimeout(300_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page);
    const ALL: readonly Mode[] = ['TUBE', 'LINE', 'LITE'];
    const SIGNAL: readonly Mode[] = ['TUBE', 'LINE'];
    // [control, value, where it is honoured, extra base settings]
    const ROWS: ReadonlyArray<readonly [string, number, readonly Mode[], Record<string, number>?]> = [
      ['dryWet', 0.5, ALL],
      ['outputBrightness', 0.2, ALL],
      ['outputContrast', 1.4, ALL],
      ['lineTear', 1, ALL],
      ['hDrift', 1, ALL],
      ['wobble', 1, ALL],
      ['tint', 120, ALL],
      ['shimmer', 1, ALL],
      ['swim', 1, ALL],
      ['solar', 1, ALL],
      ['solarGain', 2, ALL],
      ['fold', 0.8, ALL],
      ['crush', 0.9, ALL],
      ['grain', 1, ALL],
      ['mirrorX', 1, ALL],
      ['mirrorY', 1, ALL],
      ['comb', 0.8, SIGNAL],
      ['ripple', 0.8, SIGNAL],
      ['drive', 1.8, SIGNAL],
      ['bias', 0.4, SIGNAL],
      ['ac', 1, SIGNAL],
      ['enhance', 1, SIGNAL],
      ['starve', 1, SIGNAL],
      ['sparkle', 0.8, SIGNAL],
      ['lock', 1, SIGNAL, { jitter: 1, tear: 1 }],
      ['phosphorBloom', 0.9, ['TUBE', 'LITE']],
      ['geoCurve', 1, ['TUBE']],
      // Character also nudges the receiver's jitter: on LINE it must not.
      ['tube', 1, ['TUBE']],
      ['scanDepth', 0, ['LITE']],
      ['liteLines', 1, ['LITE']],
    ];
    const misses: string[] = [];
    for (const mode of ALL) {
      for (const [key, value, honoured, extra] of ROWS) {
        const base = { ...MODE_PARAMS[mode], ...(extra ?? {}) };
        const b = floorsFail(await frozenShot(page, 'base', base));
        if (b) misses.push(`${mode} base for ${key}: ${b}`);
        const p = floorsFail(await frozenShot(page, 'probe', { ...base, [key]: value }));
        if (p) misses.push(`${mode} ${key}=${value}: ${p}`);
        const d = await compare(page, 'base', 'probe');
        const what = `${mode} ${key}=${value}: ${fmt(d)}`;
        if (honoured.includes(mode)) {
          if (!(ratio(d, 'over8') >= MOVED_RATIO)) misses.push(`should move: ${what}`);
        } else if (d.maxLevel !== 0) {
          misses.push(`should not move: ${what}`);
        }
      }
    }
    expect(misses, misses.join('\n')).toEqual([]);
  });

  test('Drift Y scrolls the picture on live frames (Lite: exact; TUBE: far above the frame-to-frame floor)', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page);
    // Lite with the scanlines off draws a pure function of the pinned clock.
    await setVideoParams(page, 'vc', { ...VC_DEFAULTS, lite: 1, scanDepth: 0 });
    await keepOne(page, 'a', 'vc', 2);
    await setVideoParams(page, 'vc', { vDrift: 1 });
    await keepOne(page, 'b', 'vc', 2);
    await setVideoParams(page, 'vc', { vDrift: 0 });
    await keepOne(page, 'a2', 'vc', 2);
    const moved = await compare(page, 'a', 'b');
    const back = await compare(page, 'a', 'a2');
    expect(ratio(moved, 'over8'), `Lite, Drift Y 1: ${fmt(moved)}`).toBeGreaterThan(MOVED_RATIO);
    expect(back.maxLevel, `Lite, Drift Y back to 0: ${fmt(back)}`).toBe(0);
    // TUBE: the receiver's noise moves a quarter of the pixels from frame to
    // frame (measured), so compare band means down the picture instead: noise
    // averages out inside a band, a vertical scroll does not.
    await setVideoParams(page, 'vc', { lite: 0, scanDepth: 1 });
    const t1 = await stepAndReadStats(page, { nodeId: 'vc', steps: FIXED_STEPS, bands: 32 });
    const t2 = await stepAndReadStats(page, { nodeId: 'vc', steps: 4, bands: 32 });
    await setVideoParams(page, 'vc', { vDrift: 1 });
    const t3 = await stepAndReadStats(page, { nodeId: 'vc', steps: 4, bands: 32 });
    const maxBand = (a: { bandMeans?: number[] }, b: { bandMeans?: number[] }): number =>
      Math.max(...a.bandMeans!.map((m, i) => Math.abs(m - b.bandMeans![i]!)));
    const floor = maxBand(t1, t2);
    const drift = maxBand(t2, t3);
    expect(drift, `TUBE, Drift Y 1: largest band move ${drift.toFixed(2)} against the frame-to-frame floor ${floor.toFixed(2)}`).toBeGreaterThan(5 * floor + 4);
  });

  test('switching Output or Lite never shows a black or stale frame', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page);
    await keepOne(page, 'TUBE', 'vc', FIXED_STEPS);
    let prev = 'TUBE';
    for (const [key, settings] of [
      ['LINE', { output: 1 }],
      ['LITE', { lite: 1 }],
      ['LINE2', { lite: 0 }],
      ['TUBE2', { output: 0 }],
      ['LITE2', { lite: 1 }],
      ['TUBE3', { lite: 0 }],
    ] as const) {
      const before = Number(await read(page, 'vc', 'framesElapsed'));
      await setVideoParams(page, 'vc', settings);
      // The very first frame after the switch: drawn, structured, and new.
      await keepOne(page, key, 'vc', 1);
      expect(Number(await read(page, 'vc', 'framesElapsed')), `${key}: the module drew the frame`).toBe(before + 1);
      const d = await compare(page, prev, key);
      expect(ratio(d, 'over8'), `${prev} → ${key} shows the new picture at once: ${fmt(d)}`).toBeGreaterThan(MOVED_RATIO);
      prev = key;
    }
  });

  test('a real cable into mirror_x_gate flips the picture once per rising edge', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page, {
      vc: { lite: 1, scanDepth: 0 },
      extraNodes: [{ id: 'jo', type: 'joystick', position: { x: 40, y: 520 }, domain: 'audio', params: { pos_x: 0 } }],
      extraEdges: [{ id: 'e-jo-mx', from: { nodeId: 'jo', portId: 'x' }, to: { nodeId: 'vc', portId: 'mirror_x_gate' }, sourceType: 'cv', targetType: 'cv' }],
    });
    /**
     * In the page: note Mirror X, move the stick to `x`, then take one engine
     * step per animation frame until the gate level reaches its new side and
     * `hold` frames more, counting how often Mirror X flips. The cable's value
     * reaches the module on the bridge clock, outside step(), so the baseline
     * and the stick move share one page task: read after a separate
     * `page.evaluate`, the baseline can already be flipped (seen once in the
     * attest, 2026-12-25, and reproduced by waiting 10 frames in between).
     */
    const moveAndWatch = (x: 0 | 1, hold: number) =>
      page.evaluate(async ({ x, hold, cap }) => {
        const w = globalThis as unknown as {
          __engine: () => { getDomain: (d: string) => { step: () => void; getNodeHandle: (n: string) => { readParam: (k: string) => number | undefined } | null } };
          __patch: { nodes: Record<string, { params: Record<string, number> }> };
          __ydoc: { transact: (fn: () => void) => void };
        };
        const vid = w.__engine().getDomain('video');
        const h = () => vid.getNodeHandle('vc')!;
        const target = x === 1 ? 'high' : 'low';
        const t0 = performance.now();
        let last = h().readParam('mirrorX') ?? 0;
        w.__ydoc.transact(() => { w.__patch.nodes.jo!.params.pos_x = x; });
        let flips = 0, samples = 0, after = -1;
        while (samples < cap) {
          await new Promise((r) => requestAnimationFrame(() => r(null)));
          vid.step();
          samples++;
          const m = h().readParam('mirrorX') ?? 0;
          if (m !== last) { flips++; last = m; }
          const g = h().readParam('mirrorXGate') ?? 0;
          if (after < 0 && (target === 'high' ? g > 0.95 : g < 0.05)) after = 0;
          if (after >= 0 && ++after > hold) break;
        }
        if (samples === 0) throw new Error('watch took no samples');
        return { flips, final: last, reached: after >= 0, samples, ms: Math.round(performance.now() - t0) };
      }, { x, hold, cap: 600 });

    await keepOne(page, 'plain', 'vc', 2);
    const up = await moveAndWatch(1, 30);
    expect(up.reached, `the gate went high (${up.samples} frames, ${up.ms} ms)`).toBe(true);
    expect([up.flips, up.final], `one rising edge, one flip, then held (${up.samples} frames)`).toEqual([1, 1]);
    await keepOne(page, 'mirrored', 'vc', 2);
    expect(ratio(await compare(page, 'plain', 'mirrored'), 'over8'), 'the gate mirrored the picture').toBeGreaterThan(MOVED_RATIO);

    const down = await moveAndWatch(0, 30);
    expect([down.reached, down.flips, down.final], `falling does nothing (${down.samples} frames)`).toEqual([true, 0, 1]);

    const again = await moveAndWatch(1, 30);
    expect([again.reached, again.flips, again.final], `the second edge flips it back (${again.samples} frames)`).toEqual([true, 1, 0]);
    await keepOne(page, 'plain2', 'vc', 2);
    expect((await compare(page, 'plain', 'plain2')).maxLevel, 'back to the unmirrored picture, exactly').toBe(0);
  });

  test('MOD 1 through a real cable moves a new control at depth 1, not at depth 0', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    // Wobble: a smooth control, so a cable parked NEAR zero (the stick glides)
    // moves the picture by a fraction of a pixel, not by a torn row.
    const dest = VC_MOD_DESTINATIONS.indexOf('wobble') + 1;
    expect(dest, 'Wobble is a destination').toBeGreaterThan(0);
    await spawnRig(page, {
      vc: { lite: 1, scanDepth: 0, modDest1: dest, modDepth1: 0 },
      extraNodes: [{ id: 'jo', type: 'joystick', position: { x: 40, y: 520 }, domain: 'audio', params: { pos_x: 1 } }],
      extraEdges: [{ id: 'e-jo-mod1', from: { nodeId: 'jo', portId: 'x' }, to: { nodeId: 'vc', portId: 'mod1' }, sourceType: 'cv', targetType: 'cv' }],
    });
    /** In the page, one step per animation frame until MOD 1's raw level passes the test. */
    const until = (dir: 'high' | 'zero') =>
      page.evaluate(async ({ dir, cap }) => {
        const w = globalThis as unknown as {
          __engine: () => { getDomain: (d: string) => { step: () => void; getNodeHandle: (n: string) => { readParam: (k: string) => number | undefined } | null } };
        };
        const vid = w.__engine().getDomain('video');
        let samples = 0, v = Number.NaN;
        while (samples < cap) {
          await new Promise((r) => requestAnimationFrame(() => r(null)));
          vid.step();
          samples++;
          v = vid.getNodeHandle('vc')?.readParam('modIn1') ?? Number.NaN;
          if (dir === 'high' ? v > 0.95 : Math.abs(v) < 1e-3) return { ok: true, v, samples };
        }
        if (samples === 0) throw new Error('until took no samples');
        return { ok: false, v, samples };
      }, { dir, cap: 600 });

    const hi = await until('high');
    expect(hi.ok, `MOD 1 carries the joystick (${hi.v} after ${hi.samples} frames)`).toBe(true);
    await keepOne(page, 'depth0', 'vc', 2);
    await setVideoParams(page, 'vc', { modDepth1: 1 });
    await keepOne(page, 'depth1', 'vc', 2);
    expect(((await read(page, 'vc', 'effective')) as Record<string, number>).wobble, 'Wobble driven to the top').toBeCloseTo(1, 2);
    expect(ratio(await compare(page, 'depth0', 'depth1'), 'over8'), 'depth 1 moves the picture').toBeGreaterThan(MOVED_RATIO);
    await setVideoParams(page, 'vc', { modDepth1: 0 });
    await keepOne(page, 'back', 'vc', 2);
    expect((await compare(page, 'depth0', 'back')).maxLevel, 'depth 0 is exactly the depth-0 picture').toBe(0);
    await setVideoParams(page, 'vc', { modDepth1: 1 });
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { params: Record<string, number> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => { w.__patch.nodes.jo!.params.pos_x = 0; });
    });
    const zero = await until('zero');
    expect(zero.ok, `MOD 1 follows the stick to 0 (${zero.v} after ${zero.samples} frames)`).toBe(true);
    await keepOne(page, 'parked', 'vc', 2);
    const parked = await compare(page, 'depth0', 'parked');
    expect(parked.over8, `a parked cable at depth 1 changes nothing visible: ${fmt(parked)}`).toBe(0);
  });

  test('every raster tier and every preset renders a structured frame', async ({ page, errorWatch }) => {
    test.setTimeout(240_000);
    await installRenderSmokeHooks(page);
    await spawnRig(page);
    for (const tier of [0, 1, 2]) {
      await setVideoParams(page, 'vc', { ...VC_DEFAULTS, rasterTier: tier });
      assertRenderStats(await stepAndReadStats(page, { nodeId: 'vc', steps: FIXED_STEPS }), FIXED_STEPS);
      expect(await read(page, 'vc', 'tier'), `tier ${tier} is live`).toBe(tier);
    }
    for (const preset of VC_PRESETS) {
      await setVideoParams(page, 'vc', { ...VC_DEFAULTS, ...preset.values });
      // A NaN anywhere presents as black (the finish pass zeroes it), so this is also the NaN gate.
      const s = await stepAndReadStats(page, { nodeId: 'vc', steps: FIXED_STEPS });
      assertRenderStats(s, FIXED_STEPS);
      expect(await read(page, 'vc', 'lite'), `${preset.name}: Lite as the preset says`).toBe(preset.values.lite === 1);
    }
  });
});
