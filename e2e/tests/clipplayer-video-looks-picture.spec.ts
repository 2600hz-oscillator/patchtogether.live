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
// Driven on the shipping surface: the default rack, LINES dropped into the
// purple video area, the area framed with the `v` key, the pinned clip player
// opened with the `c` key.
//
// DETERMINISTIC BY CONSTRUCTION (the DRS harness, _render-smoke.ts): the video
// draw loop is paused and its clock pinned before boot, and this file steps
// the engine a fixed number of frames itself (see `readFrame` for why it does
// not use the shared stepAndReadStats). LINES's only moving term is a phase
// derived from that clock, so a frozen clock gives a bit-stable frame and the
// mean brightness depends on THICKNESS alone.
//
// ⚠ THE INSTRUMENT HAS TO SEE A PICTURE BEFORE IT CAN SEE ONE CHANGE, and the
// first two CI runs of this file did not (they read a mean of 0, and the first
// of them let "thin lines are dark" pass on it). The video engine draws on
// demand. A module is drawn in a step only when BOTH hold:
//   1. it is WATCHED — something read its output in the last 1.5 s; and
//   2. its card is not known to be OFF SCREEN (one IntersectionObserver over
//      the canvas feeds that; an off-screen card is skipped even if watched).
// The video area is below the fold of the default view, so (2) failed. The
// test now frames the area the way a person would, with `v`, and three things
// keep the instrument honest from here on:
//   * `readFrame` reports how many of its frames LINES was actually DRAWN in
//     (the engine's own per-module draw counter), and every read requires
//     that to be all of them;
//   * the dark picture has a floor as well as a ceiling, so "no picture"
//     cannot pass as "dark";
//   * the two settings are proven far apart before any look is saved.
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
import { waitForMounted } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { installRenderSmokeHooks } from './_render-smoke';

const CLIP = 'pinned-clipplayer';
const LINES = 'vl-lines';
const STEPS = 4;
/** Flow-space y of the video area's top edge (`COLUMN_BASELINE_Y`). */
const AREA_TOP = 4320;
/** Where LINES goes: inside the area, under the default row of outputs, and
 *  well inside the screen once `v` has put the area's top-left corner at the
 *  top-left of the canvas. */
const LINES_POS = { x: 60, y: AREA_TOP + 400 };

const THIN = 0.1;
const THICK = 0.9;

interface PageGlobals {
  __patch: {
    nodes: Record<
      string,
      { type?: string; params?: Record<string, number>; data?: Record<string, unknown> } | undefined
    >;
  };
  __ydoc: { transact: (fn: () => void) => void };
  __openDockFullView: (id: string) => void;
  __ensureEngine: () => Promise<unknown>;
  __engine: () => {
    getDomain: (d: string) => {
      gl: WebGL2RenderingContext;
      step: () => void;
      currentFrameCount: () => number;
      outputTexture: (id: string) => WebGLTexture | null;
      res: { width: number; height: number };
      pullStats: () => { framesDrawn: Record<string, number>; cardVisible: Record<string, boolean> };
    };
  } | null;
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

interface Frame {
  /** Engine frames stepped. */
  framesDelta: number;
  /** How many of those frames LINES was actually drawn in. */
  drawn: number;
  /** What the engine has been told about LINES's card (undefined = not told). */
  cardVisible: boolean | undefined;
  fbComplete: boolean;
  glErrors: number[];
  /** Mean of (r+g+b)/3 over every pixel, 0..255. */
  mean: number;
}

/**
 * Step the paused engine and read LINES's output.
 *
 * ⚠ ONE EVALUATE: MARK, STEP, READ. `outputTexture()` is the watch mark and it
 * lasts 1.5 s of wall clock. The shared `stepAndReadStats` takes it AFTER its
 * steps, so on its own it reads a frame the module was skipped in whenever the
 * previous mark has run out, which between two polls it has. Marking in a
 * separate evaluate first leaves a gap a loaded runner can stretch past the
 * 1.5 s, and several reads here are single reads, not polls. So the mark, the
 * steps and the read happen in one synchronous turn of the page.
 */
function readFrame(page: Page): Promise<Frame> {
  return page.evaluate(
    ({ id, steps }) => {
      const eng = (globalThis as unknown as PageGlobals).__engine();
      if (!eng) throw new Error('no engine');
      const vid = eng.getDomain('video');
      const gl = vid.gl;
      while (gl.getError() !== gl.NO_ERROR) { /* drain what was there before */ }
      const tex = vid.outputTexture(id); // the watch mark
      const drawnBefore = vid.pullStats().framesDrawn[id] ?? 0;
      const before = vid.currentFrameCount();
      for (let i = 0; i < steps; i++) vid.step();
      const framesDelta = vid.currentFrameCount() - before;
      const stats = vid.pullStats();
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
      // that skips rows could fall in step with the stripes.
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
      return {
        framesDelta,
        drawn: (stats.framesDrawn[id] ?? 0) - drawnBefore,
        cardVisible: stats.cardVisible[id],
        fbComplete,
        glErrors,
        mean: px.length ? sum / (px.length / 4) : 0,
      };
    },
    { id: LINES, steps: STEPS },
  );
}

/** Mean brightness (0..255) of the frame LINES draws right now. Every read
 *  first requires that LINES was really drawn in each frame it stepped: a
 *  module the engine skipped hands back a stale or black frame, and a number
 *  read off that would say nothing about the look. */
async function brightness(page: Page): Promise<number> {
  const f = await readFrame(page);
  expect(f.fbComplete, 'the LINES output can be read').toBe(true);
  expect(f.glErrors, 'no GL errors while drawing').toEqual([]);
  expect(f.framesDelta, 'the engine stepped exactly the frames this test asked for').toBe(STEPS);
  expect(
    f.drawn,
    `LINES was drawn in every one of those frames (the engine was told its card is ${
      f.cardVisible === undefined ? 'of unknown visibility' : f.cardVisible ? 'on screen' : 'OFF SCREEN'
    })`,
  ).toBe(STEPS);
  return f.mean;
}

const cell = (pane: Locator, scene: number): Locator => pane.getByTestId(`clipplayer-video-${scene}`);

/** The module ids and types in the look stored on `scene`. */
const storedLook = (page: Page, scene: number) =>
  page.evaluate(
    ({ id, scene }) => {
      const w = globalThis as unknown as PageGlobals;
      const looks = w.__patch.nodes[id]?.data?.videoLooks as
        | Record<string, { modules: Record<string, { type: string }> } | undefined>
        | undefined;
      const look = looks?.[String(scene)];
      if (!look) return null;
      const plain = JSON.parse(JSON.stringify(look)) as { modules: Record<string, { type: string }> };
      return { ids: Object.keys(plain.modules), types: Object.values(plain.modules).map((m) => m.type) };
    },
    { id: CLIP, scene },
  );

test.describe('video scene clips — the picture changes with the scene', () => {
  test('two scenes, two looks: launching each one changes what LINES draws', async ({ page, errorWatch }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS * 3);

    await installRenderSmokeHooks(page);
    await page.goto('/rack');
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
    await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
    await page.waitForFunction(
      (id) => {
        const w = globalThis as unknown as Partial<PageGlobals>;
        return (
          !!w.__patch?.nodes[id] &&
          // The `v` key is live only on a rack that has its mixer.
          !!w.__patch.nodes['pinned-mixmstrs'] &&
          typeof w.__openDockFullView === 'function' &&
          typeof w.__ensureEngine === 'function'
        );
      },
      CLIP,
      { timeout: BOOT_MS },
    );
    // Sound on: the same seam `spawnPatch` uses. It brings up the video engine
    // too, and from here a launch is queued and the clip engine applies it.
    await page.evaluate(() => (globalThis as unknown as PageGlobals).__ensureEngine());

    // LINES, dropped into the purple video area.
    await page.evaluate(
      ({ id, pos }) => {
        const w = globalThis as unknown as PageGlobals;
        w.__ydoc.transact(() => {
          (w.__patch.nodes as Record<string, unknown>)[id] = {
            id,
            type: 'lines',
            domain: 'video',
            position: pos,
            params: {},
          };
        });
      },
      { id: LINES, pos: LINES_POS },
    );
    await waitForMounted(page, [LINES]);

    // ── FRAME THE VIDEO AREA, as a person would: the `v` key. The area is
    //    below the fold of the default view, and the engine does not draw a
    //    module whose card is off screen. (A click on the top bar first, so
    //    the key is not typed into whatever had focus.)
    await page.locator('body').click({ position: { x: 5, y: 5 } });
    await page.keyboard.press('v');
    await expect(
      page.locator(`.svelte-flow__node[data-id="${LINES}"]`),
      'after `v`, LINES is on screen',
    ).toBeInViewport({ timeout: BOOT_MS });

    // ── THE INSTRUMENT, STEP 1: LINES IS DRAWN. Until the engine has both its
    //    output and the news that its card is on screen, a step skips it.
    await page.waitForFunction(
      (id) => !!(globalThis as unknown as PageGlobals).__engine()?.getDomain('video').outputTexture(id),
      LINES,
      { timeout: SLOW_BOOT_TEST_TIMEOUT_MS },
    );
    await expect
      .poll(async () => (await readFrame(page)).drawn, {
        timeout: BOOT_MS,
        message: 'LINES is drawn in every frame the test steps (it is watched and its card is on screen)',
      })
      .toBe(STEPS);

    await page.keyboard.press('c');
    const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
    await expect(pane.getByTestId('clipplayer-face-grid')).toBeVisible({ timeout: BOOT_MS });

    // ── THE INSTRUMENT, STEP 2: thickness alone moves the brightness, and by a
    //    wide margin. If this did not hold, nothing below would mean anything.
    //    (LINES starts at thickness 0.35, which draws a mean near 59, so the
    //    two bounds below are each on the far side of that from the other:
    //    neither can be met by the picture the module booted with — and the
    //    floor on the dark one means neither can be met by no picture at all.)
    await setThickness(page, THIN);
    await expect.poll(() => brightness(page), { timeout: 20_000, message: 'thin lines are a dark picture' }).toBeLessThan(35);
    const dark = await brightness(page);
    // …and it IS a picture. Thin lines light about 6% of the frame (a mean
    // near 16); a frame that was never drawn reads exactly 0.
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
    const look1 = await storedLook(page, 0);
    expect(look1?.ids, 'the look on scene 1 holds LINES').toContain(LINES);
    expect(look1?.types, 'a look never holds the video output').not.toContain('videoOut');
    // ── SCENE 2 = thick: right-click its cell → save video state. ──
    await setThickness(page, THICK);
    await cell(pane, 1).click({ button: 'right' });
    await page.getByTestId(`clipplayer-video-menu-save-${CLIP}`).click();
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
