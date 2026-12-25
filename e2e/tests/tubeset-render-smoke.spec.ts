// DRS for TUBESET (the virtual CRT television). Deterministic render smoke on
// the shared harness (`_render-smoke.ts`): engine rAF loop paused + engine clock
// pinned, a structured frozen source (LINES) into TUBESET, a fixed number of
// engine steps, then ONE read of TUBESET's own output FBO.
//
// Claims, each renderer-tolerant (SwiftShader vs a real GPU agree on the floors
// and on "this changes the frame", never on exact pixels):
//   1. INIT renders a non-black, structured picture with zero GL errors, and the
//      module's own `freeze` param holds it bit-still (the VRT contract).
//   2. Params reach pixels: a curved, masked, glowing tube differs measurably
//      from INIT on the same frozen input.
//   3. Every raster tier (SD / HI / SOURCE) renders — the tier switch rebuilds
//      the pass graph and its raster-sized targets.
//   4. Every built-in preset renders a non-black, structured frame.
//
// Frame counts only — no millisecond waits (AGENTS boundary 2).

import { test, expect } from './_fixtures';
import { type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { installRenderSmokeHooks, stepAndReadStats, assertRenderStats, type RenderStats } from './_render-smoke';
import { TUBESET_PRESETS } from '../../packages/web/src/lib/video/tubeset/presets';
import { TUBESET_DEFAULTS } from '../../packages/web/src/lib/video/tubeset/params';

// The receiver's sync / colour lock settles over a few frames from a cleared
// state; 8 steps is past it at every tier.
const FIXED_STEPS = 8;

/** Write params straight to the engine handle (the CV-bridge entry point) —
 *  synchronous, so the NEXT step renders with them. */
async function setVideoParams(page: Page, nodeId: string, values: Record<string, number>): Promise<void> {
  await page.evaluate(({ nodeId, values }) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { setParam: (n: string, p: string, v: number) => void } };
    };
    const vid = w.__engine().getDomain('video');
    for (const [k, v] of Object.entries(values)) vid.setParam(nodeId, k, v);
  }, { nodeId, values });
}

async function readFrames(page: Page, nodeId: string): Promise<number> {
  return page.evaluate((id) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { getNodeHandle: (n: string) => { read?: (k: string) => unknown } | null } };
    };
    return Number(w.__engine().getDomain('video').getNodeHandle(id)?.read?.('framesElapsed') ?? -1);
  }, nodeId);
}

async function spawnLinesTubeset(page: Page): Promise<void> {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(
    page,
    [
      { id: 'v-lines', type: 'lines', position: { x: 40, y: 40 }, domain: 'video' },
      { id: 'v-tube', type: 'tubeset', position: { x: 360, y: 40 }, domain: 'video' },
      { id: 'v-out', type: 'videoOut', position: { x: 700, y: 40 }, domain: 'video' },
    ],
    [
      { id: 'e-lines-tube', from: { nodeId: 'v-lines', portId: 'out' }, to: { nodeId: 'v-tube', portId: 'in' }, sourceType: 'mono-video', targetType: 'video' },
      { id: 'e-tube-out', from: { nodeId: 'v-tube', portId: 'out' }, to: { nodeId: 'v-out', portId: 'in' }, sourceType: 'video', targetType: 'video' },
    ],
  );
}

function relDelta(a: RenderStats, b: RenderStats): { moved: number; msg: string } {
  const meanRel = Math.abs(b.mean - a.mean) / Math.max(1, a.mean, b.mean);
  const varRel = Math.abs(b.variance - a.variance) / Math.max(1, a.variance, b.variance);
  return {
    moved: Math.max(meanRel, varRel),
    msg: `meanRel=${meanRel.toFixed(3)} varRel=${varRel.toFixed(3)} (a mean=${a.mean.toFixed(1)} var=${a.variance.toFixed(1)}, b mean=${b.mean.toFixed(1)} var=${b.variance.toFixed(1)})`,
  };
}

test.describe('TUBESET — deterministic render smoke', () => {
  test('INIT renders structured, zero GL errors; freeze holds the frame bit-still', async ({ page, errorWatch }) => {
    test.setTimeout(90_000);
    await installRenderSmokeHooks(page);
    await spawnLinesTubeset(page);

    const a = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    assertRenderStats(a, FIXED_STEPS);

    // The module's own freeze: the first frozen draw renders, every later one holds.
    await setVideoParams(page, 'v-tube', { freeze: 1 });
    const held = await stepAndReadStats(page, { nodeId: 'v-tube', steps: 1 });
    const framesAtFreeze = await readFrames(page, 'v-tube');
    const b = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    expect(b.framesDelta, 'engine still advanced the exact frame count').toBe(FIXED_STEPS);
    expect(await readFrames(page, 'v-tube'), 'no TUBESET draw ran while frozen').toBe(framesAtFreeze);
    expect(b.mean, 'frozen output identical (mean)').toBe(held.mean);
    expect(b.variance, 'frozen output identical (variance)').toBe(held.variance);
  });

  test('params reach pixels: a curved, masked, glowing tube differs from INIT', async ({ page, errorWatch }) => {
    test.setTimeout(90_000);
    await installRenderSmokeHooks(page);
    await spawnLinesTubeset(page);

    await setVideoParams(page, 'v-tube', { ...TUBESET_DEFAULTS });
    const init = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    assertRenderStats(init, FIXED_STEPS);

    await setVideoParams(page, 'v-tube', { geoCurve: 1, tube: 1, phosphor: 1, displayType: 1, phosphorBloom: 0.6 });
    const tube = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    assertRenderStats(tube, FIXED_STEPS);
    const d = relDelta(init, tube);
    expect(d.moved, `screen params move the frame: ${d.msg}`).toBeGreaterThan(0.02);
  });

  test('every raster tier renders (SD / HI / SOURCE)', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await spawnLinesTubeset(page);
    for (const tier of [0, 1, 2]) {
      await setVideoParams(page, 'v-tube', { ...TUBESET_DEFAULTS, rasterTier: tier });
      const s = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
      assertRenderStats(s, FIXED_STEPS);
      const t = await page.evaluate(() => {
        const w = globalThis as unknown as {
          __engine: () => { getDomain: (d: string) => { getNodeHandle: (n: string) => { read?: (k: string) => unknown } | null } };
        };
        return w.__engine().getDomain('video').getNodeHandle('v-tube')?.read?.('tier');
      });
      expect(t, `tier ${tier} is live`).toBe(tier);
    }
  });

  test('every preset renders a non-black, structured frame', async ({ page, errorWatch }) => {
    test.setTimeout(240_000);
    await installRenderSmokeHooks(page);
    await spawnLinesTubeset(page);
    for (const preset of TUBESET_PRESETS) {
      await setVideoParams(page, 'v-tube', { ...TUBESET_DEFAULTS, ...preset.values });
      const s = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
      // Same floors as everywhere; a NaN in any pass presents as black (the
      // present pass zeroes non-finite texels), so this is also the NaN gate.
      assertRenderStats(s, FIXED_STEPS);
    }
  });
});
