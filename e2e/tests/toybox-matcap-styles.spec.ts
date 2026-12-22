// TOYBOX OBJ SURFACE LOOKS — every entry of the face's MATCAP select draws its
// own picture on a model.
//
// What this proves, through the shipping face and the real engine:
//   1. the MATCAP select offers a contiguous run of look indexes 0..N-1, more
//      than the original three (the list is MATCAP_LABELS — no new control);
//   2. picking each one through that select writes material.matcap to the node;
//   3. the OBJ program COMPILES and every look's branch DRAWS: the layer's
//      output is lit and structured with zero GL errors and no console errors
//      (the style is a uniform, so there is ONE program; a compile failure would
//      leave the OBJ layer black for every look);
//   4. every look is DISTINCT from every other look, measured as a colour
//      difference over the model, not just a brightness difference.
//
// THE INSTRUMENT IS CONTROLLED, NOT ASSUMED. Before any look is compared, the
// same look is read twice and must agree (the noise floor), and the floor for
// "distinct" is set well above it — so "two looks differ" cannot be satisfied by
// readback jitter, and a select that wrote nothing (every look drawing style 0)
// fails the pairwise check. The lit floor is anchored against a frame read with
// the OBJ layer OFF, so the layer's black clear cannot pass as a picture.
//
// DETERMINISM: installRenderSmokeHooks pauses the engine rAF loop and pins the
// engine clock; the sphere has spin 0 and a fixed pose; each read drives a FIXED
// number of engine steps synchronously and reads the node's OUTPUT texture once
// (the shared DRS harness, e2e/tests/_render-smoke.ts) — no sleeps, no polling
// of pixels. A builtin primitive (sphere) needs no fetch, so the mesh is ready
// on the first step. A sphere is the canonical matcap subject: it shows the look
// at every normal.
//
// SwiftShader-cheap and renderer-tolerant: floors and pairwise distances only,
// never exact pixels. Tagged @webgl-smoke so CI's webgl-smoke job runs it on
// every PR (toybox-* specs are otherwise in the heavy lane, which PRs skip).

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch, openToyboxDock } from './_helpers';
import { installRenderSmokeHooks, stepAndReadStats, type RenderStats } from './_render-smoke';
import type { ToyboxLayer } from '../../packages/web/src/lib/video/toybox-content';

type PatchGlobal = {
  __patch: { nodes: Record<string, { data?: { layers?: ToyboxLayer[] } }> };
  __ydoc: { transact: (fn: () => void) => void };
};

const STEPS = 3;
/** Picture cut into GRID columns (× 9 rows at 4:3) for the colour signature. */
const GRID = 12;
/** A cell is part of the model when its mean luma clears this in any read. */
const CELL_LIT = 8;
/** Same look read twice must agree within this (mean per-cell RGB distance). */
const NOISE_MAX = 3;
/** Two different looks must differ by at least this (same metric, 0..441). */
const DISTINCT_MIN = 12;

const luma = (c: [number, number, number]): number => (c[0] + c[1] + c[2]) / 3;

/** Mean RGB distance between two grids over the `mask` cells. */
function gridDistance(
  a: Array<[number, number, number]>,
  b: Array<[number, number, number]>,
  mask: boolean[],
): number {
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

async function setLayer0(page: Page, kind: 'obj' | 'off'): Promise<void> {
  await page.evaluate((kind) => {
    const w = globalThis as unknown as PatchGlobal;
    w.__ydoc.transact(() => {
      const n = w.__patch.nodes['tb'];
      if (!n) return;
      if (!n.data) n.data = {};
      const off = (): ToyboxLayer => ({ kind: 'off', contentId: null, params: {} });
      n.data.layers = [
        kind === 'obj'
          ? {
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
                matcap: 0,
                tintR: 1,
                tintG: 1,
                tintB: 1,
              },
            }
          : off(),
        off(),
        off(),
        off(),
      ];
    });
  }, kind);
}

async function storedMatcap(page: Page): Promise<number | undefined> {
  return page.evaluate(
    () => (globalThis as unknown as PatchGlobal).__patch.nodes['tb']?.data?.layers?.[0]?.material?.matcap,
  );
}

async function read(page: Page): Promise<RenderStats & { gridRgb: Array<[number, number, number]> }> {
  const s = await stepAndReadStats(page, { nodeId: 'tb', steps: STEPS, grid: GRID });
  expect(s.framesDelta, 'engine advanced exactly the driven steps (loop paused)').toBe(STEPS);
  expect(s.fbComplete, 'output FBO readable').toBe(true);
  expect(s.glErrors, `GL errors: [${s.glErrors.join(',')}]`).toEqual([]);
  expect(s.gridRgb, 'grid requested').toBeDefined();
  return s as RenderStats & { gridRgb: Array<[number, number, number]> };
}

test('@webgl-smoke every MATCAP look draws a distinct, non-blank picture on a model', async ({ page }) => {
  test.setTimeout(120_000);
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

  // Anchor: the same composite with the OBJ layer OFF. The lit floor below is
  // measured against THIS, so an OBJ layer that drew nothing cannot pass.
  await setLayer0(page, 'off');
  await read(page); // first read marks the node watched; discard
  const empty = await read(page);

  await setLayer0(page, 'obj');
  const select = page
    .locator('[data-testid="dock-fullview-pane"][data-pane-node="tb"]')
    .getByTestId('toybox-matcap-select');
  await expect(select, 'the OBJ layer shows its MATCAP select').toBeVisible({ timeout: 30_000 });

  // (1) The select lists a contiguous run of indexes, more than the old three.
  const options = await select.locator('option').evaluateAll((els) =>
    els.map((e) => ({ value: (e as HTMLOptionElement).value, label: (e.textContent ?? '').trim() })),
  );
  expect(options.map((o) => o.value)).toEqual(options.map((_, i) => String(i)));
  expect(options.length, 'more looks than the original CHROME / CLAY / NEON').toBeGreaterThan(3);
  expect(options.slice(0, 3).map((o) => o.label)).toEqual(['CHROME', 'CLAY', 'NEON']);
  expect(new Set(options.map((o) => o.label)).size, 'labels are unique').toBe(options.length);

  // (2)+(3) Pick each look through the select and read the engine output.
  const reads: Array<{ label: string; s: RenderStats & { gridRgb: Array<[number, number, number]> } }> = [];
  for (const [i, o] of options.entries()) {
    await select.selectOption(o.value, { force: true, noWaitAfter: true });
    await expect.poll(() => storedMatcap(page), { message: `${o.label}: select wrote material.matcap` }).toBe(i);
    if (i === 0) await read(page); // first OBJ read: let the mesh land; discard
    reads.push({ label: o.label, s: await read(page) });
  }

  // Noise floor: the first look again must match its first read.
  await select.selectOption(options[0]!.value, { force: true, noWaitAfter: true });
  await expect.poll(() => storedMatcap(page)).toBe(0);
  const again = await read(page);

  // The model's cells: lit in any read. The OFF anchor must light none of them
  // (it is the black clear), or the mask is measuring the backdrop.
  const mask = reads[0]!.s.gridRgb.map((_, k) => reads.some((r) => luma(r.s.gridRgb[k]!) > CELL_LIT));
  const modelCells = mask.filter(Boolean).length;
  expect(modelCells, 'the sphere covers a real share of the picture').toBeGreaterThan(mask.length * 0.15);
  expect(empty.nonZeroFrac, 'OFF anchor is the black clear').toBeLessThan(0.01);

  const noise = gridDistance(reads[0]!.s.gridRgb, again.gridRgb, mask);
  expect(noise, `same look read twice drifted ${noise.toFixed(2)}`).toBeLessThan(NOISE_MAX);

  for (const { label, s } of reads) {
    // Lit and structured — and clearly above the OFF anchor.
    expect(s.nonZeroFrac, `${label}: lit share of the picture`).toBeGreaterThan(empty.nonZeroFrac + 0.1);
    expect(s.variance, `${label}: structured, not a flat fill`).toBeGreaterThan(20);
  }

  // (4) Every pair of looks differs by colour over the model.
  const tooClose: string[] = [];
  const table: string[] = [];
  for (let a = 0; a < reads.length; a++) {
    for (let b = a + 1; b < reads.length; b++) {
      const d = gridDistance(reads[a]!.s.gridRgb, reads[b]!.s.gridRgb, mask);
      table.push(`${reads[a]!.label}/${reads[b]!.label}=${d.toFixed(1)}`);
      if (d < DISTINCT_MIN) tooClose.push(`${reads[a]!.label} vs ${reads[b]!.label}: ${d.toFixed(1)}`);
    }
  }
  test.info().annotations.push({ type: 'matcap-distances', description: `noise=${noise.toFixed(2)} ${table.join(' ')}` });
  expect(tooClose, `looks that draw nearly the same picture (floor ${DISTINCT_MIN}, noise ${noise.toFixed(2)})`).toEqual([]);

  expect(errors.filter((e) => !e.includes('AudioContext')), 'no console / page errors').toEqual([]);
});
