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
//   5. Lazy mips (built only when a declared reader binds them) give the same
//      pixels as building every chain after its pass, on every preset and tier.
//   6. MOD slots reach pixels through a REAL cable: a joystick's X cv into MOD 1,
//      Mod 1 Dest = Curve, moves the frame at Depth 1 and not at Depth 0; parking
//      the stick at 0 (cable still patched, Depth still 1) returns the frame —
//      so it is the cable's value, not the routing alone, that moves it.
//
// Frame counts only — no millisecond waits (AGENTS boundary 2).

import { test, expect } from './_fixtures';
import { type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { installRenderSmokeHooks, stepAndReadStats, assertRenderStats, type RenderStats } from './_render-smoke';
import { TUBESET_PRESETS } from '../../packages/web/src/lib/video/tubeset/presets';
import { TUBESET_DEFAULTS } from '../../packages/web/src/lib/video/tubeset/params';
import { TUBESET_MOD_DESTINATIONS } from '../../packages/web/src/lib/video/tubeset/mod-slots';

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

  test('a frozen frame is the same however many live frames ran first', async ({ page, errorWatch }) => {
    // The VRT harness sets freeze after the face has been drawing for a while,
    // and how long depends on the runner. The held picture must not.
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await spawnLinesTubeset(page);
    const frozenAfter = async (liveSteps: number): Promise<RenderStats> => {
      await setVideoParams(page, 'v-tube', { freeze: 0 });
      assertRenderStats(await stepAndReadStats(page, { nodeId: 'v-tube', steps: liveSteps }), liveSteps);
      await setVideoParams(page, 'v-tube', { freeze: 1 });
      return stepAndReadStats(page, { nodeId: 'v-tube', steps: 1, grid: 16 });
    };
    const a = await frozenAfter(FIXED_STEPS);
    const b = await frozenAfter(FIXED_STEPS + 5);
    assertRenderStats(a, 1);
    expect(b.mean, 'same frozen frame (mean)').toBe(a.mean);
    expect(b.variance, 'same frozen frame (variance)').toBe(a.variance);
    expect(b.gridRgb, 'same frozen frame (16-column colour grid)').toEqual(a.gridRgb);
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

  test('lazy mips render exactly what eager mips render, on every preset at every tier', async ({ page, errorWatch }) => {
    // The pipeline rebuilds a mip chain only when a pass that declares it in
    // `mipInputs` binds it. A pass that reads through mips without declaring it
    // would sample stale or never-built levels: that shows up here as a pixel
    // difference against the eager build-after-every-write behaviour. The
    // frozen frame is canonical (fresh history, clocks at 0), so the two
    // renders of a preset differ only in when the mips were built.
    test.setTimeout(240_000);
    await installRenderSmokeHooks(page);
    await spawnLinesTubeset(page);
    const rows: string[] = [];
    for (const tier of [0, 1, 2]) {
      for (const preset of TUBESET_PRESETS) {
        await setVideoParams(page, 'v-tube', { ...TUBESET_DEFAULTS, ...preset.values, rasterTier: tier, freeze: 1 });
        const r = await page.evaluate(() => {
          type Vid = {
            gl: WebGL2RenderingContext;
            step: () => void;
            res: { width: number; height: number };
            setParam: (n: string, k: string, v: number) => void;
            markWatched: (id: string) => void;
            outputTexture: (id: string) => WebGLTexture | null;
            currentFrameCount: () => number;
            getNodeHandle: (n: string) => { read?: (k: string) => unknown } | null;
          };
          const vid = (globalThis as unknown as { __engine: () => { getDomain: (d: string) => Vid } }).__engine().getDomain('video');
          const gl = vid.gl;
          const pipe = vid.getNodeHandle('v-tube')?.read?.('pipeline') as { eagerMips: boolean };
          const frames = () => Number(vid.getNodeHandle('v-tube')?.read?.('framesElapsed') ?? -1);
          const render = (eager: boolean): { px: Uint8Array; drew: number } => {
            pipe.eagerMips = eager;
            const before = frames();
            // One live frame, then the canonical frozen frame (fresh history,
            // clocks at 0: independent of the live frame, see the test above).
            vid.setParam('v-tube', 'freeze', 0);
            vid.markWatched('v-tube');
            vid.step();
            vid.setParam('v-tube', 'freeze', 1);
            vid.markWatched('v-tube');
            vid.step();
            const { width: W, height: H } = vid.res;
            const fb = gl.createFramebuffer()!;
            gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
            gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, vid.outputTexture('v-tube'), 0);
            const px = new Uint8Array(W * H * 4);
            gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
            gl.bindFramebuffer(gl.FRAMEBUFFER, null);
            gl.deleteFramebuffer(fb);
            return { px, drew: frames() - before };
          };
          const lazy = render(false);
          const eager = render(true);
          pipe.eagerMips = false;
          let diff = 0;
          let lit = 0;
          for (let i = 0; i < lazy.px.length; i++) {
            if (lazy.px[i] !== eager.px[i]) diff++;
            if ((i & 3) !== 3 && lazy.px[i]! > 8) lit++;
          }
          return { diff, lit, drew: [lazy.drew, eager.drew], bytes: lazy.px.length };
        });
        rows.push(`T${tier} ${preset.name}: ${r.diff} of ${r.bytes} bytes differ, lit ${r.lit}, drew ${r.drew.join('+')}`);
        expect(r.drew, `T${tier} ${preset.name}: each render drew one live and one frozen frame`).toEqual([2, 2]);
        expect(r.lit, `T${tier} ${preset.name}: the frame is not black (so equality means something)`).toBeGreaterThan(1000);
        expect(r.diff, `T${tier} ${preset.name}: lazy vs eager mips\n${rows.join('\n')}`).toBe(0);
      }
    }
  });

  test('MOD slot: a real cv cable into MOD 1 moves its destination’s pixels at depth 1, not at depth 0', async ({ page, errorWatch }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    await page.goto('/rack?seed=none');
    await page.waitForLoadState('networkidle');
    const curve = TUBESET_MOD_DESTINATIONS.indexOf('geoCurve') + 1;
    expect(curve, 'geoCurve is a destination').toBeGreaterThan(0);
    await spawnPatch(
      page,
      [
        { id: 'jo', type: 'joystick', position: { x: 40, y: 520 }, domain: 'audio', params: { pos_x: 1 } },
        { id: 'v-lines', type: 'lines', position: { x: 40, y: 40 }, domain: 'video' },
        { id: 'v-tube', type: 'tubeset', position: { x: 360, y: 40 }, domain: 'video', params: { modDest1: curve, modDepth1: 0 } },
        { id: 'v-out', type: 'videoOut', position: { x: 700, y: 40 }, domain: 'video' },
      ],
      [
        { id: 'e-lines-tube', from: { nodeId: 'v-lines', portId: 'out' }, to: { nodeId: 'v-tube', portId: 'in' }, sourceType: 'mono-video', targetType: 'video' },
        { id: 'e-tube-out', from: { nodeId: 'v-tube', portId: 'out' }, to: { nodeId: 'v-out', portId: 'in' }, sourceType: 'video', targetType: 'video' },
        { id: 'e-jo-mod1', from: { nodeId: 'jo', portId: 'x' }, to: { nodeId: 'v-tube', portId: 'mod1' }, sourceType: 'cv', targetType: 'cv' },
      ],
    );

    /** Step ONE engine frame (ticks the cv bridge) and read the slot's raw input. */
    const stepAndReadModIn = (): Promise<number> =>
      page.evaluate(() => {
        const w = globalThis as unknown as {
          __engine: () => { getDomain: (d: string) => { step: () => void; getNodeHandle: (n: string) => { readParam: (k: string) => number | undefined } | null } };
        };
        const vid = w.__engine().getDomain('video');
        vid.step();
        return Number(vid.getNodeHandle('v-tube')?.readParam('modIn1') ?? Number.NaN);
      });
    const setStick = (x: number) =>
      page.evaluate((x) => {
        const w = globalThis as unknown as {
          __patch: { nodes: Record<string, { params: Record<string, number> }> };
          __ydoc: { transact: (fn: () => void) => void };
        };
        w.__ydoc.transact(() => { w.__patch.nodes.jo!.params.pos_x = x; });
      }, x);

    // The module's field clock (frame mod 4: colour phase + interlace parity)
    // moves the frame by itself, and each poll below steps a VARIABLE number of
    // frames — so re-align every leg to the same field before reading it.
    const alignField = () =>
      page.evaluate(() => {
        const w = globalThis as unknown as {
          __engine: () => { getDomain: (d: string) => { step: () => void; getNodeHandle: (n: string) => { read?: (k: string) => unknown } | null } };
        };
        const vid = w.__engine().getDomain('video');
        const frames = () => Number(vid.getNodeHandle('v-tube')?.read?.('framesElapsed') ?? 0);
        for (let i = 0; i < 4 && frames() % 4 !== 0; i++) vid.step();
      });

    // Observable state, not a delay: the bridge has delivered the stick's +1.
    await expect.poll(stepAndReadModIn, { message: 'MOD 1 carries the joystick cv' }).toBeGreaterThan(0.95);
    await alignField();

    const depth0 = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    assertRenderStats(depth0, FIXED_STEPS);

    await setVideoParams(page, 'v-tube', { modDepth1: 1 });
    const depth1 = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    assertRenderStats(depth1, FIXED_STEPS);
    const eff = await page.evaluate(() => {
      const w = globalThis as unknown as {
        __engine: () => { getDomain: (d: string) => { getNodeHandle: (n: string) => { read?: (k: string) => unknown } | null } };
      };
      return (w.__engine().getDomain('video').getNodeHandle('v-tube')?.read?.('effective') as Record<string, number>).geoCurve;
    });
    expect(eff, 'Curve is driven to the top of its travel').toBeCloseTo(1, 2);
    const moved = relDelta(depth0, depth1);
    expect(moved.moved, `depth 1 moves the frame: ${moved.msg}`).toBeGreaterThan(0.02);

    // Negative control 1: depth back to 0 with the cable still at +1 → the INIT frame.
    await setVideoParams(page, 'v-tube', { modDepth1: 0 });
    const back = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    const same = relDelta(depth0, back);
    expect(same.moved, `depth 0 is a no-op: ${same.msg}`).toBeLessThan(0.005);

    // Negative control 2: depth 1, but the stick parked at 0 → no move either.
    await setVideoParams(page, 'v-tube', { modDepth1: 1 });
    await setStick(0);
    // The stick output glides to 0, so wait for the bridge to deliver (near) zero itself.
    await expect.poll(async () => Math.abs(await stepAndReadModIn()), { message: 'MOD 1 follows the stick to 0' }).toBeLessThan(1e-3);
    await alignField();
    const parked = await stepAndReadStats(page, { nodeId: 'v-tube', steps: FIXED_STEPS });
    const parkedD = relDelta(depth0, parked);
    expect(parkedD.moved, `a parked cable does not move the frame: ${parkedD.msg}`).toBeLessThan(0.005);
  });
});
