// Text you can read: a module's name stays at 10 px or more on screen however
// far the canvas is zoomed out, and it stays inside its own tile, clear of the
// jacks. The rule is `lib/ui/canvas/lane-name.ts`.
//
// The sizes here are SCREEN px, measured in the live page: the tile lives under
// the canvas's own scale, so the stylesheet's number is not what is drawn.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { TEXT_FLOOR_PX, expectReadableText, readDrawnText } from '../vrt/_text-size';

test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

/** A short name, the longest kind of name, one with a space, and a picture. */
const NAMES = [
  { id: 'n-short', type: 'adsr', domain: 'audio', name: null },
  { id: 'n-long', type: 'macrooscillator', domain: 'audio', name: null },
  { id: 'n-words', type: 'mixer', domain: 'audio', name: 'Drums and bass bus' },
  { id: 'n-video', type: 'videovarispeed', domain: 'video', name: null },
] as const;

async function boot(page: Page): Promise<void> {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
}

async function zoomTo(page: Page, zoom: number): Promise<void> {
  await page.evaluate((z) => {
    (
      globalThis as unknown as {
        __flow: { setViewport: (v: { x: number; y: number; zoom: number }, o: { duration: number }) => void };
      }
    ).__flow.setViewport({ x: 60, y: 60, zoom: z }, { duration: 0 });
  }, zoom);
}

interface Drawn {
  onScreen: number;
  insideTile: boolean;
  clearOfJacks: boolean;
}

/** What is drawn for one tile's name, in screen px. */
function readName(page: Page, id: string): Promise<Drawn | null> {
  return page.evaluate((nodeId) => {
    const tile = document.querySelector<HTMLElement>(
      `.svelte-flow__node[data-id="${nodeId}"] [data-testid="module-shell"]`,
    );
    const label = tile?.querySelector<HTMLElement>('.tile-name .name-button');
    const jacks = tile?.querySelector<HTMLElement>('.jacks');
    if (!tile || !label || !jacks) return null;
    const t = tile.getBoundingClientRect();
    // The NAME'S box, cut where its row cuts it.
    const row = tile.querySelector<HTMLElement>('.tile-name')!.getBoundingClientRect();
    const scale = t.width / tile.offsetWidth;
    return {
      onScreen: parseFloat(getComputedStyle(label).fontSize) * scale,
      insideTile: row.left >= t.left && row.right <= t.right + 0.5 && row.top >= t.top && row.bottom <= t.bottom,
      clearOfJacks: row.bottom <= jacks.getBoundingClientRect().top + 0.5,
    };
  }, id);
}

test('a module name stays readable, in its tile and clear of the jacks, at every zoom', async ({ page }) => {
  await boot(page);
  await spawnPatch(
    page,
    NAMES.map((n, i) => ({
      id: n.id,
      type: n.type,
      domain: n.domain,
      position: { x: 60 + i * 216, y: 120 },
    })),
  );
  await page.evaluate((names) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
      __ydoc: { transact: (f: () => void) => void };
    };
    w.__ydoc.transact(() => {
      for (const n of names) {
        const node = w.__patch.nodes[n.id]!;
        node.data ??= {};
        node.data.name = n.name;
      }
    });
  }, NAMES.flatMap((n) => (n.name ? [{ id: n.id, name: n.name }] : [])));
  for (const zoom of [0.2, 0.27, 0.45, 0.6, 1]) {
    await zoomTo(page, zoom);
    for (const n of NAMES) {
      await expect
        .poll(async () => {
          const d = await readName(page, n.id);
          return d && { readable: d.onScreen >= TEXT_FLOOR_PX - 0.05, insideTile: d.insideTile, clearOfJacks: d.clearOfJacks };
        }, { message: `${n.type} at zoom ${zoom}` })
        .toEqual({ readable: true, insideTile: true, clearOfJacks: true });
    }
  }
});

test('NEGATIVE CONTROL: without the rule the same name is under the floor', async ({ page }) => {
  await boot(page);
  await spawnPatch(page, [{ id: 'n', type: 'adsr', position: { x: 60, y: 120 } }]);
  await zoomTo(page, 0.2);
  await expect.poll(async () => (await readName(page, 'n'))?.onScreen ?? 0).toBeGreaterThanOrEqual(TEXT_FLOOR_PX - 0.05);
  await page.evaluate(() => document.querySelector('[data-big-names]')!.removeAttribute('data-big-names'));
  await expect.poll(async () => (await readName(page, 'n'))?.onScreen ?? 99).toBeLessThan(3);
});

test('the DX7 map keeps its text readable with six operators side by side', async ({ page }) => {
  await boot(page);
  await spawnPatch(page, [{ id: 'dx', type: 'dx7', position: { x: 60, y: 120 }, params: { algorithm: 32 } }]);
  await zoomTo(page, 1);
  await page.locator('.svelte-flow__node[data-id="dx"]').getByTestId('shell-open-dock').click();
  const map = page.getByTestId('dx7-operator-map');
  await expect(map).toHaveAttribute('data-algorithm', '32');
  await expect
    .poll(async () => (await readDrawnText(map)).filter((t) => t.px < TEXT_FLOOR_PX - 0.05).map((t) => t.text))
    .toEqual([]);
  const m = (await map.boundingBox())!;
  const d = (await page.getByTestId('dx7-op-detail').boundingBox())!;
  const apart = m.x + m.width <= d.x + 1 || m.y + m.height <= d.y + 1;
  expect(apart, 'the wider map does not run into the operator panel').toBe(true);
});

test('the shortcut sheet and the top bar are readable', async ({ page }) => {
  await boot(page);
  await expectReadableText(page.getByTestId('workflow-topbar'), 'top bar');
  await page.getByTestId('workflow-shortcuts').click();
  const sheet = page.getByTestId('shortcut-sheet');
  await expect(sheet).toBeVisible();
  await expectReadableText(sheet, 'shortcut sheet');
});
