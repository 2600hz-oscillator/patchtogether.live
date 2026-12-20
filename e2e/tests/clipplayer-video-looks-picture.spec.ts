// e2e/tests/clipplayer-video-looks-picture.spec.ts
//
// VIDEO SCENE CLIPS — THE PICTURE CHANGES.
//
// clipplayer-video-looks.spec.ts shows that launching a scene puts each
// module's controls back. This file shows the thing the owner asked for in the
// first place: "video changes and looks that clearly map to and change with
// audio when the scene changes" — that the PICTURE a module draws is different
// after the launch.
//
// HOW. LINES is a procedural source whose brightness follows one control:
// THICKNESS is the lit share of each stripe, so thin lines are a dark picture
// and thick lines a bright one. Two scenes get two looks (thin, thick). Each
// is then brought on through the launcher's own controls — the purple cell,
// and the scene's play button — and LINES's own output is read back.
//
// DETERMINISTIC BY CONSTRUCTION (the DRS harness, _render-smoke.ts): the video
// draw loop is paused and its clock pinned before boot, and this file steps
// the engine a fixed number of frames itself (see `brightness` for why it
// does not use the shared stepAndReadStats). LINES's only moving term is a
// phase derived from that clock, so a frozen clock gives a bit-stable frame
// and the mean brightness depends on THICKNESS alone.
//
// ⚠ THE WAIT AFTER A LAUNCH IS ON THE PICTURE, NOT ON A CLOCK. A launch writes
// the look into the patch and the engine takes the new values on its own turn.
// The read is therefore polled until the picture is the expected one (or the
// bound runs out and the message says what it was instead).
//
// ⚠ THE FILE NAME MATCHES NO HEAVY-WEBGL GLOB, ON PURPOSE. A name that does
// (`video-*`, `*-render-smoke`) is not run on pull requests at all (see
// e2e/webgl-heavy-globs.ts). This one reads one small frame with the draw
// loop paused, the same way edgefader.spec.ts does on the sharded matrix.

import { test, expect, type Page } from './_fixtures';
import type { Locator } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { installRenderSmokeHooks } from './_render-smoke';

const CP = 'cp';
const LINES = 'vl-lines';
const OUT = 'vl-out';
const STEPS = 4;
/** Inside the purple video area (it starts at flow y 4320 and is 1080 tall). */
const AREA_Y = 4320 + 620;

const THIN = 0.1;
const THICK = 0.9;

interface PageGlobals {
  __patch: { nodes: Record<string, { params?: Record<string, number>; data?: Record<string, unknown> }> };
  __ydoc: { transact: (fn: () => void) => void };
  __openDockFullView: (id: string) => void;
  __engine: () => {
    getDomain: (d: string) => {
      gl: WebGL2RenderingContext;
      step: () => void;
      currentFrameCount: () => number;
      outputTexture: (id: string) => WebGLTexture | null;
      res: { width: number; height: number };
    };
  };
}

/** Turn LINES's THICKNESS the way a mapped controller or a rack-mate would:
 *  a write to the patch. (The module's own fader is driven in
 *  clipplayer-video-looks.spec.ts; here the subject is the picture.) */
async function setThickness(page: Page, v: number): Promise<void> {
  await page.evaluate(
    ({ id, v }) => {
      const w = globalThis as unknown as PageGlobals;
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id];
        if (!n) throw new Error('LINES is not in the patch');
        if (!n.params) n.params = {};
        n.params.thickness = v;
      });
    },
    { id: LINES, v },
  );
}

const thickness = (page: Page) =>
  page.evaluate((id) => (globalThis as unknown as PageGlobals).__patch.nodes[id]?.params?.thickness ?? null, LINES);

/**
 * Mean brightness (0..255) of the frame LINES draws right now.
 *
 * ⚠ ONE EVALUATE: MARK, STEP, READ. The video engine draws on demand: a step
 * draws only what a recent watch mark reaches, `outputTexture()` is that mark,
 * and a mark lasts 1.5 s of wall clock. The shared `stepAndReadStats` takes
 * the mark AFTER its steps, so on its own it reads a frame the node was
 * skipped in — a black one — whenever the previous mark has run out, which
 * between two polls it has. Marking in a separate evaluate first (the
 * edgefader.spec.ts `readBands` way) leaves a gap a loaded runner can stretch
 * past the 1.5 s, and several reads here are single reads, not polls. So the
 * mark, the steps and the read happen in one synchronous turn of the page.
 *
 * The first CI run of this file read 0 for every setting. The floor on the
 * dark picture in the test is there so that can never pass again.
 */
async function brightness(page: Page): Promise<number> {
  const s = await page.evaluate(
    ({ id, steps }) => {
      const vid = (globalThis as unknown as PageGlobals).__engine().getDomain('video');
      const gl = vid.gl;
      while (gl.getError() !== gl.NO_ERROR) { /* drain what was there before */ }
      const tex = vid.outputTexture(id); // the watch mark
      const before = vid.currentFrameCount();
      for (let i = 0; i < steps; i++) vid.step();
      const framesDelta = vid.currentFrameCount() - before;
      const glErrors: number[] = [];
      let e: number;
      while ((e = gl.getError()) !== gl.NO_ERROR) glErrors.push(e);
      const { width: W, height: H } = vid.res;
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const fbComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      const px = new Uint8Array(W * H * 4);
      if (fbComplete) gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fb);
      while (gl.getError() !== gl.NO_ERROR) { /* drain the readback */ }
      // Every pixel, not a stride: LINES is horizontal stripes, and a stride
      // that lands on the same columns of every row is fine, but one that
      // skips rows could fall in step with the stripes.
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
      return { framesDelta, fbComplete, glErrors, mean: px.length ? sum / (px.length / 4) : 0 };
    },
    { id: LINES, steps: STEPS },
  );
  expect(s.fbComplete, 'the LINES output can be read').toBe(true);
  expect(s.glErrors, 'no GL errors while drawing').toEqual([]);
  expect(s.framesDelta, 'the engine drew exactly the frames this test asked for').toBe(STEPS);
  return s.mean;
}

const cell = (pane: Locator, scene: number): Locator => pane.getByTestId(`clipplayer-video-${scene}`);

test.describe('video scene clips — the picture changes with the scene', () => {
  test('two scenes, two looks: launching each one changes what LINES draws', async ({ page, errorWatch }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 2);

    await installRenderSmokeHooks(page);
    // An empty rack, so the video area holds exactly what this test puts in it.
    await page.goto('/rack?seed=none');
    await page.waitForLoadState('networkidle');

    // A clip player, and LINES → VIDEO OUT inside the video area. The output
    // is there so LINES is certainly drawn; it is never part of a look.
    await spawnPatch(
      page,
      [
        { id: CP, type: 'clipplayer', position: { x: 100, y: 100 } },
        { id: LINES, type: 'lines', position: { x: 100, y: AREA_Y }, domain: 'video' },
        { id: OUT, type: 'videoOut', position: { x: 500, y: AREA_Y }, domain: 'video' },
      ],
      [
        {
          id: 'e-lines-out',
          from: { nodeId: LINES, portId: 'out' },
          to: { nodeId: OUT, portId: 'in' },
          sourceType: 'video',
          targetType: 'video',
        },
      ],
    );
    // The DOM can be mounted before the video module has its output texture.
    await page.waitForFunction(
      (id) => !!(globalThis as unknown as PageGlobals).__engine().getDomain('video').outputTexture(id),
      LINES,
      { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
    );

    await page.evaluate((id) => (globalThis as unknown as PageGlobals).__openDockFullView(id), CP);
    const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CP}"]`);
    await expect(pane.getByTestId('clipplayer-face-grid')).toBeVisible({ timeout: BOOT_MS });

    // ── THE INSTRUMENT FIRST: thickness alone moves the brightness, and by a
    //    wide margin. If this did not hold, nothing below would mean anything.
    //    (LINES starts at thickness 0.35, which draws a mean near 59, so the
    //    two bounds below are each on the far side of that from the other:
    //    neither can be met by the picture the module booted with — and the
    //    floor on the dark one means neither can be met by no picture at all.)
    await setThickness(page, THIN);
    await expect.poll(() => brightness(page), { timeout: 20_000, message: 'thin lines are a dark picture' }).toBeLessThan(35);
    const dark = await brightness(page);
    // …and it IS a picture. Thin lines light about 6% of the frame (a mean
    // near 16); a frame that was never drawn reads exactly 0 and would pass
    // "dark" on its own.
    expect(dark, 'thin lines are still lines, not a black frame').toBeGreaterThan(4);
    await setThickness(page, THICK);
    await expect.poll(() => brightness(page), { timeout: 20_000, message: 'thick lines are a bright picture' }).toBeGreaterThan(120);
    const bright = await brightness(page);
    expect(bright - dark, `thick (${bright.toFixed(1)}) is far brighter than thin (${dark.toFixed(1)})`).toBeGreaterThan(60);
    // Frozen clock: the same setting draws the same frame again.
    expect(Math.abs((await brightness(page)) - bright), 'the frozen picture is stable').toBeLessThan(0.5);

    // ── SCENE 1 = thin: double-click its empty purple cell. ──
    await setThickness(page, THIN);
    await cell(pane, 0).dblclick();
    await expect(cell(pane, 0)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect(cell(pane, 0)).toHaveAttribute('data-modules', '1'); // LINES; never the output
    // ── SCENE 2 = thick: right-click its cell → save video state. ──
    await setThickness(page, THICK);
    await cell(pane, 1).click({ button: 'right' });
    await page.getByTestId(`clipplayer-video-menu-save-${CP}`).click();
    await expect(cell(pane, 1)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect(cell(pane, 0)).toHaveAttribute('data-state', 'look');

    const near = (target: number) => async (): Promise<number> => Math.abs((await brightness(page)) - target);

    // ── THE PURPLE CELL of scene 1: the picture goes dark. ──
    await cell(pane, 0).click();
    await expect(cell(pane, 0)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect.poll(() => thickness(page), { timeout: 20_000 }).toBeCloseTo(THIN, 5);
    await expect
      .poll(near(dark), { timeout: 20_000, message: `scene 1's look: LINES draws the thin picture again (${dark.toFixed(1)})` })
      .toBeLessThan(2);

    // ── THE PURPLE CELL of scene 2: the picture goes bright. ──
    await cell(pane, 1).click();
    await expect(cell(pane, 1)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect
      .poll(near(bright), { timeout: 20_000, message: `scene 2's look: LINES draws the thick picture again (${bright.toFixed(1)})` })
      .toBeLessThan(2);

    // ── THE SCENE'S PLAY BUTTON does the same: the look changes with the scene. ──
    await pane.getByTestId('clipplayer-scene-launch-0').click();
    await expect(cell(pane, 0)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect
      .poll(near(dark), { timeout: 20_000, message: 'scene 1 launched: the thin picture' })
      .toBeLessThan(2);
    await pane.getByTestId('clipplayer-scene-launch-1').click();
    await expect(cell(pane, 1)).toHaveAttribute('data-state', 'active', { timeout: 20_000 });
    await expect
      .poll(near(bright), { timeout: 20_000, message: 'scene 2 launched: the thick picture' })
      .toBeLessThan(2);

    // ── A scene with NO video clip leaves the picture as it is. ──
    await pane.getByTestId('clipplayer-scene-launch-2').click();
    await expect(cell(pane, 1), 'scene 2\'s look stays on').toHaveAttribute('data-state', 'active');
    expect(Math.abs((await brightness(page)) - bright), 'the picture did not change').toBeLessThan(2);
  });
});
