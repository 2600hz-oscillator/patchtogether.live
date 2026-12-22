// TOYBOX PICTURE surfaces — each picture on the SURFACE select wraps a photo
// round a model, lit by the MATCAP look, in both renderers.
//
// What this proves, through the shipping face and the real engine:
//   1. the SURFACE select keeps its old options and adds a PICTURES group with
//      one option per picture (TOYBOX_PICTURES; no new control);
//   2. picking a picture through that select writes material.surfacePicture
//      to the node (and sets surfaceSource back to MATCAP);
//   3. the picture is fetched and DRAWN: the model's colours move well away
//      from the plain look, with zero GL errors and no console errors;
//   4. every picture draws its own colours (pairwise distinct), so each option
//      loads its own file;
//   5. the MATCAP look still LIGHTS the picture: the same picture under two
//      looks draws differently.
//
// POSITIVE CONTROL, inside the test: with a picture loaded, SURF MIX 0 must
// bring back the plain look to within the noise floor. So the distance in (3)
// is the picture itself, not a side effect of touching the select.
//
// THE INSTRUMENT IS CONTROLLED: the plain look is read twice to set the noise
// floor, and every "distinct" floor sits well above it.
//
// DETERMINISM (main-thread test): installRenderSmokeHooks pauses the engine
// loop and pins the clock; the sphere has spin 0 and a fixed pose; each read
// drives a FIXED number of engine steps and reads the node's OUTPUT texture
// (e2e/tests/_render-smoke.ts). A picture is fetched the first time a layer
// draws it, so its arrival is waited for as OBSERVABLE STATE: reads repeat
// until the model's colours leave the plain look, then two reads must agree.
// No sleeps.
//
// The WORKER test runs a picture through the render worker (the experimental
// TOYBOX worker path, flag on). CI's SwiftShader cannot start WebGL2 in a
// worker, so there the test SKIPS with the reason rather than passing on the
// main-thread fallback; it is untagged, so it runs in the real-GPU attest (the
// heavy toybox-* pass), where the worker is live.
//
// ⚠ What the worker test cannot see: on this path the worker gets node.data
// when the node is added and when the TOYBOX console MOUNTS; the console's
// sync effect does not re-run on later edits (measured 2026-12-22: no sync
// call after a raw Y.Doc edit or a MATCAP select change). So the test writes
// each state, then (re)opens the console, whose mount sends it. It proves the
// worker DRAWS pictures, not that the worker follows live edits.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch, openToyboxDock } from './_helpers';
import { installRenderSmokeHooks, stepAndReadStats, type RenderStats } from './_render-smoke';
import type { ToyboxLayer } from '../../packages/web/src/lib/video/toybox-content';
import { TOYBOX_PICTURES } from '../../packages/web/src/lib/video/toybox-pictures';

type Rgb = [number, number, number];
type PatchGlobal = {
  __patch: { nodes: Record<string, { data?: { layers?: ToyboxLayer[] } }> };
  __ydoc: { transact: (fn: () => void) => void };
};

const STEPS = 3;
/** Picture cut into GRID columns (× 9 rows at 4:3) for the colour signature. */
const GRID = 12;
/** A cell is part of the model when its mean luma clears this in any read. */
const CELL_LIT = 8;
/** The same picture read twice must agree within this (mean per-cell RGB distance). */
const NOISE_MAX = 3;
/** A picture must move the model's colours at least this far from the plain look. */
const PICTURE_MIN = 20;
/** Two different pictures (or two looks on one picture) must differ by at least this. */
const DISTINCT_MIN = 10;
const CLAY = 1;
const CHROME = 0;

const luma = (c: Rgb): number => (c[0] + c[1] + c[2]) / 3;

function gridDistance(a: Rgb[], b: Rgb[], mask: boolean[]): number {
  let sum = 0;
  let n = 0;
  for (let k = 0; k < a.length; k++) {
    if (!mask[k]) continue;
    sum += Math.hypot(a[k]![0] - b[k]![0], a[k]![1] - b[k]![1], a[k]![2] - b[k]![2]);
    n++;
  }
  if (n === 0) throw new Error('gridDistance: empty mask — nothing was measured');
  return sum / n;
}

/** Layer 0 = a fixed-pose sphere (builtin: no fetch), the rest off. */
async function setSphere(page: Page, matcap: number): Promise<void> {
  await page.evaluate((matcap) => {
    const w = globalThis as unknown as PatchGlobal;
    w.__ydoc.transact(() => {
      const n = w.__patch.nodes['tb'];
      if (!n) return;
      if (!n.data) n.data = {};
      const off = (): ToyboxLayer => ({ kind: 'off', contentId: null, params: {} });
      n.data.layers = [
        {
          kind: 'obj',
          contentId: null,
          params: {},
          material: {
            modelId: 'sphere',
            rotX: 0.5,
            rotY: 0.7,
            rotZ: 0,
            scale: 1,
            spin: 0,
            matcap,
            tintR: 1,
            tintG: 1,
            tintB: 1,
          },
        },
        off(),
        off(),
        off(),
      ];
    });
  }, matcap);
}

async function setMaterial(page: Page, field: 'matcap' | 'surfaceMix', value: number): Promise<void> {
  await page.evaluate(
    ({ field, value }) => {
      const w = globalThis as unknown as PatchGlobal;
      w.__ydoc.transact(() => {
        const m = w.__patch.nodes['tb']?.data?.layers?.[0]?.material;
        if (m) (m as unknown as Record<string, number>)[field] = value;
      });
    },
    { field, value },
  );
}

async function stored(page: Page): Promise<{ picture: unknown; source: unknown }> {
  return page.evaluate(() => {
    const m = (globalThis as unknown as PatchGlobal).__patch.nodes['tb']?.data?.layers?.[0]?.material;
    return { picture: m?.surfacePicture, source: m?.surfaceSource };
  });
}

function surfaceSelect(page: Page) {
  return page
    .locator('[data-testid="dock-fullview-pane"][data-pane-node="tb"]')
    .getByTestId('toybox-surface-select');
}

async function read(page: Page): Promise<RenderStats & { gridRgb: Rgb[] }> {
  const s = await stepAndReadStats(page, { nodeId: 'tb', steps: STEPS, grid: GRID });
  expect(s.framesDelta, 'engine advanced exactly the driven steps (loop paused)').toBe(STEPS);
  expect(s.fbComplete, 'output FBO readable').toBe(true);
  expect(s.glErrors, `GL errors: [${s.glErrors.join(',')}]`).toEqual([]);
  expect(s.gridRgb, 'grid requested').toBeDefined();
  return s as RenderStats & { gridRgb: Rgb[] };
}

/** Read until the model leaves the plain look (the picture has landed), then
 *  return a read that agrees with the one before it. */
async function readPicture(page: Page, plain: Rgb[], mask: boolean[], what: string): Promise<Rgb[]> {
  let last: Rgb[] = plain;
  await expect
    .poll(async () => gridDistance((last = (await read(page)).gridRgb), plain, mask), {
      message: `${what}: the picture reaches the model`,
      timeout: 20_000,
    })
    .toBeGreaterThanOrEqual(PICTURE_MIN);
  const settled = (await read(page)).gridRgb;
  const drift = gridDistance(settled, last, mask);
  expect(drift, `${what}: two reads after it landed drifted ${drift.toFixed(2)}`).toBeLessThan(NOISE_MAX);
  return settled;
}

test('@webgl-smoke every PICTURE on the SURFACE select wraps its own photo round a model, lit by the look', async ({ page }) => {
  test.setTimeout(150_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });

  await installRenderSmokeHooks(page);
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [{ id: 'tb', type: 'toybox', position: { x: 80, y: 40 }, domain: 'video' }], []);
  await openToyboxDock(page, 'tb');

  await setSphere(page, CLAY);
  const select = surfaceSelect(page);
  await expect(select, 'the OBJ layer shows its SURFACE select').toBeVisible({ timeout: 30_000 });

  // (1) Old options first, then the PICTURES group.
  const options = await select.locator('option').evaluateAll((els) =>
    els.map((e) => ({
      value: (e as HTMLOptionElement).value,
      label: (e.textContent ?? '').trim(),
      group: (e.parentElement as HTMLOptGroupElement | null)?.label ?? null,
    })),
  );
  expect(options.slice(0, 2).map((o) => o.label)).toEqual(['MATCAP', 'LAYER INPUT']);
  const pictures = options.filter((o) => o.group === 'PICTURES');
  expect(pictures.map((o) => o.label)).toEqual(TOYBOX_PICTURES.map((p) => p.label));
  expect(pictures.map((o) => o.value)).toEqual(TOYBOX_PICTURES.map((p) => `picture:${p.id}`));

  // The plain look, read twice: the mask and the noise floor.
  await read(page); // first read marks the node watched + lets the mesh land; discard
  const plain = (await read(page)).gridRgb;
  const plainAgain = (await read(page)).gridRgb;
  const mask = plain.map((c) => luma(c) > CELL_LIT);
  expect(mask.filter(Boolean).length, 'the sphere covers a real share of the picture').toBeGreaterThan(mask.length * 0.15);
  const noise = gridDistance(plain, plainAgain, mask);
  expect(noise, `plain look read twice drifted ${noise.toFixed(2)}`).toBeLessThan(NOISE_MAX);

  // (2)+(3) Pick each picture through the select; it must reach the model.
  const shots: Array<{ id: string; grid: Rgb[]; fromPlain: number }> = [];
  for (const pic of TOYBOX_PICTURES) {
    await select.selectOption(`picture:${pic.id}`, { force: true, noWaitAfter: true });
    await expect
      .poll(() => stored(page), { message: `${pic.id}: the select wrote the picture to the node` })
      .toEqual({ picture: pic.id, source: -1 });
    const grid = await readPicture(page, plain, mask, pic.id);
    shots.push({ id: pic.id, grid, fromPlain: gridDistance(grid, plain, mask) });
  }

  // (4) Every pair of pictures draws different colours.
  const table: string[] = [];
  const tooClose: string[] = [];
  for (let a = 0; a < shots.length; a++) {
    for (let b = a + 1; b < shots.length; b++) {
      const d = gridDistance(shots[a]!.grid, shots[b]!.grid, mask);
      table.push(`${shots[a]!.id}/${shots[b]!.id}=${d.toFixed(1)}`);
      if (d < DISTINCT_MIN) tooClose.push(`${shots[a]!.id} vs ${shots[b]!.id}: ${d.toFixed(1)}`);
    }
  }

  // (5) The look lights the picture: the last picture under CHROME vs CLAY.
  const lastPic = shots[shots.length - 1]!;
  await setMaterial(page, 'matcap', CHROME);
  const chromeLit = (await read(page)).gridRgb;
  const lookDelta = gridDistance(chromeLit, lastPic.grid, mask);
  await setMaterial(page, 'matcap', CLAY);

  // POSITIVE CONTROL: SURF MIX 0 brings back the plain look.
  await setMaterial(page, 'surfaceMix', 0);
  const mixedOut = (await read(page)).gridRgb;
  const backToPlain = gridDistance(mixedOut, plain, mask);

  test.info().annotations.push({
    type: 'picture-distances',
    description:
      `noise=${noise.toFixed(2)} fromPlain ${shots.map((s) => `${s.id}=${s.fromPlain.toFixed(1)}`).join(' ')} ` +
      `| pairs ${table.join(' ')} | ${lastPic.id} CHROME vs CLAY=${lookDelta.toFixed(1)} | SURF MIX 0 vs plain=${backToPlain.toFixed(2)}`,
  });
  expect(tooClose, `pictures that draw nearly the same colours (floor ${DISTINCT_MIN})`).toEqual([]);
  expect(lookDelta, `${lastPic.id}: CHROME and CLAY light it differently`).toBeGreaterThanOrEqual(DISTINCT_MIN);
  expect(backToPlain, 'SURF MIX 0 shows the plain look again').toBeLessThan(NOISE_MAX);

  // Back to MATCAP through the select clears the picture from the node.
  await select.selectOption('-1', { force: true, noWaitAfter: true });
  await expect.poll(() => stored(page)).toEqual({ picture: undefined, source: -1 });

  expect(errors.filter((e) => !e.includes('AudioContext')), 'no console / page errors').toEqual([]);
});

// ---------------- the render worker ----------------

async function videoRead(page: Page, key: string): Promise<unknown> {
  return page.evaluate((key) => {
    const w = globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => { read: (n: string, k: string) => unknown } };
    };
    return w.__engine().getDomain('video').read('tb', key);
  }, key);
}

/** Colour grid of a node's output texture, read without stepping (the worker
 *  runs on its own clock). Null until the node has a readable texture. */
async function outputGrid(page: Page, nodeId: string): Promise<Rgb[] | null> {
  return page.evaluate(({ GRID, nodeId }) => {
    const w = globalThis as unknown as {
      __engine?: () => {
        getDomain: (d: string) => {
          gl: WebGL2RenderingContext;
          outputTexture: (n: string) => WebGLTexture | null;
          res: { width: number; height: number };
        };
      };
    };
    if (!w.__engine) return null;
    const vid = w.__engine().getDomain('video');
    const gl = vid.gl;
    const tex = vid.outputTexture(nodeId);
    if (!tex) return null;
    const { width: W, height: H } = vid.res;
    const fb = gl.createFramebuffer()!;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    const px = new Uint8Array(W * H * 4);
    if (ok) gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    while (gl.getError() !== gl.NO_ERROR) { /* drain */ }
    if (!ok) return null;
    const cols = GRID;
    const rows = Math.round((GRID * H) / W);
    const sums = Array.from({ length: cols * rows }, () => [0, 0, 0, 0]);
    for (let y = 0; y < H; y += 4) {
      const r = Math.min(rows - 1, Math.floor(((H - 1 - y) * rows) / H)); // top-origin rows
      for (let x = 0; x < W; x += 4) {
        const c = Math.min(cols - 1, Math.floor((x * cols) / W));
        const i = (y * W + x) * 4;
        const s = sums[r * cols + c]!;
        s[0] += px[i]!; s[1] += px[i + 1]!; s[2] += px[i + 2]!; s[3]++;
      }
    }
    return sums.map((s) => [s[0]! / s[3]!, s[1]! / s[3]!, s[2]! / s[3]!] as [number, number, number]);
  }, { GRID, nodeId });
}

test('a PICTURE draws through the render worker too', async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => {
    (globalThis as unknown as { __videoWorkerEnabled?: boolean }).__videoWorkerEnabled = true;
  });
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(
    page,
    [
      { id: 'tb', type: 'toybox', position: { x: 80, y: 40 }, domain: 'video' },
      { id: 'out', type: 'videoOut', position: { x: 560, y: 40 }, domain: 'video' },
    ],
    [{ id: 'e1', from: { nodeId: 'tb', portId: 'out' }, to: { nodeId: 'out', portId: 'in' }, sourceType: 'video', targetType: 'video' }],
  );

  // The worker must be the live path, or there is nothing to test here.
  await expect
    .poll(async () => String(await videoRead(page, 'workerState')), { timeout: 30_000 })
    .not.toBe('initialising');
  const active = (await videoRead(page, 'workerActive')) === true;
  test.skip(!active, `render worker not live on this renderer (workerState=${String(await videoRead(page, 'workerState'))}) — the main-thread test covers this build`);

  // The plain sphere, sent by the console's mount.
  await setSphere(page, CLAY);
  await openToyboxDock(page, 'tb');

  // The plain sphere from the worker: two reads agree (spin 0, fixed pose).
  let plain: Rgb[] = [];
  let mask: boolean[] = [];
  await expect
    .poll(
      async () => {
        const a = await outputGrid(page, 'tb');
        const b = await outputGrid(page, 'tb');
        if (!a || !b) return false;
        mask = a.map((c) => luma(c) > CELL_LIT);
        const lit = mask.filter(Boolean).length;
        if (lit <= mask.length * 0.15 || lit >= mask.length * 0.9) return false; // a sphere, not a backdrop
        plain = b;
        return gridDistance(a, b, mask) < NOISE_MAX;
      },
      { message: 'the worker draws the plain sphere', timeout: 30_000 },
    )
    .toBe(true);
  const deliveredBefore = Number(await videoRead(page, 'workerFramesDelivered'));

  // Write the picture, then close and reopen the console: its mount sends
  // node.data to the worker (see the note at the top of this file).
  const pic = TOYBOX_PICTURES[0]!;
  await page.evaluate((id) => {
    const w = globalThis as unknown as PatchGlobal;
    w.__ydoc.transact(() => {
      const m = w.__patch.nodes['tb']?.data?.layers?.[0]?.material;
      if (m) {
        m.surfacePicture = id;
        m.surfaceSource = -1;
      }
    });
  }, pic.id);
  await page
    .locator('[data-testid="dock-fullview-pane"][data-pane-node="tb"]')
    .getByTestId('faceplate-close')
    .click();
  await expect(page.locator('[data-testid="dock-fullview-pane"][data-pane-node="tb"]')).toHaveCount(0);
  await openToyboxDock(page, 'tb');
  await expect(surfaceSelect(page), 'the console shows the picture').toHaveValue(`picture:${pic.id}`);

  let fromPlain = 0;
  await expect
    .poll(
      async () => {
        const g = await outputGrid(page, 'tb');
        return g ? (fromPlain = gridDistance(g, plain, mask)) : 0;
      },
      { message: `${pic.id}: the worker wraps the picture round the sphere`, timeout: 30_000 },
    )
    .toBeGreaterThanOrEqual(PICTURE_MIN);

  expect((await videoRead(page, 'workerActive')) === true, 'still the worker path').toBe(true);
  expect(Number(await videoRead(page, 'workerFramesDelivered')), 'the worker delivered the frames').toBeGreaterThan(deliveredBefore);
  test.info().annotations.push({ type: 'worker-picture', description: `${pic.id} fromPlain=${fromPlain.toFixed(1)}` });
});
