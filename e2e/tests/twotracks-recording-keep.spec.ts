// A TWOTRACKS that is recording cannot be removed (owner, 2026-12-27: "block").
// Its tape lives in the module's own audio worklet, so removing the module
// destroys the take and undo cannot bring it back.
//
// Each way a person can remove it is tried for real while it records, in a test
// of its own, so that a refusal seen is that try's. The room half, where the other
// person tries, is in rack-share.spec.ts.
//
// THE TAPE IS 20 SECONDS and a recording stops at its end, whatever the test is
// doing (CI run 52174860002). So the tape runs at a twentieth of its speed: it
// then lasts 400 seconds, longer than a test may take.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { applyCpuThrottle } from '../_helpers/cpu-throttle';
import { fileMenuClick } from './_fixtures';
import { spawnPatch } from './_helpers';

test.describe.configure({ timeout: 120_000 });

const WHY = 'TWOTRACKS is recording. Stop the recording first.';

type W = {
  __patch: { nodes: Record<string, { data?: { bufLenA?: number; transportState_a?: string } }> };
  __engine: () => { read(node: unknown, key: string): unknown };
  __openDockFullView?: (id: string) => void;
};

const tile = (page: Page, id: string) => page.locator(`.svelte-flow__node[data-id="${id}"]`);
/** The part of a module to click. The open dock view covers the rest of `tt`:
 *  Playwright reaches a covered part by scrolling the page, which snaps back, so
 *  the click can miss (CI job 161479140865). */
const name = (page: Page, id: string) => tile(page, id).locator('.tile-name');
const toast = (page: Page) => page.getByTestId('dock-toast');

/** The reel as this page has it, or null when the module is gone. */
const reel = (page: Page) =>
  page.evaluate(() => {
    const w = globalThis as unknown as W;
    const node = w.__patch.nodes.tt;
    if (!node) return null;
    return {
      state: node.data?.transportState_a ?? 'idle',
      saved: node.data?.bufLenA ?? 0,
      head: Number(w.__engine().read(node, 'playheadA') ?? 0),
    };
  });
const state = async (page: Page) => (await reel(page))?.state;

/** A rack with a TWOTRACKS and a VCA; returns the reel's transport. */
async function boot(page: Page): Promise<Locator> {
  await page.goto('/rack?seed=none');
  await spawnPatch(page, [
    { id: 'tt', type: 'twotracks', position: { x: 200, y: 160 }, params: { rate_a: 0.05 } },
    { id: 'vca', type: 'vca', position: { x: 620, y: 160 } },
  ]);
  await expect(tile(page, 'tt').getByTestId('module-shell')).toBeVisible();
  await page.waitForFunction(() => typeof (globalThis as unknown as W).__openDockFullView === 'function');
  await page.evaluate(() => (globalThis as unknown as W).__openDockFullView!('tt'));
  const pane = page.locator('[data-testid="dock-fullview-pane"][data-pane-node="tt"]');
  await pane.getByTestId('faceplate-tab-a-transport').click();
  await applyCpuThrottle(page);
  return pane;
}

async function record(page: Page, pane: Locator): Promise<void> {
  await pane.getByTestId('shell-cell-twotracks-rec-a').click();
  await expect.poll(() => state(page)).toBe('armed');
  await pane.getByTestId('shell-cell-twotracks-play-a').click();
  await expect.poll(() => state(page)).toBe('rec');
}

/** `remove` is refused, in words, and the recording runs on. */
async function refuses(page: Page, remove: () => Promise<void>): Promise<void> {
  await expect(toast(page), 'no message yet, so the next one is about this').toHaveCount(0);
  expect(await state(page)).toBe('rec');
  await remove();
  await expect(toast(page)).toHaveText(WHY);
  const after = await reel(page);
  expect(after).toMatchObject({ state: 'rec' });
  await expect.poll(async () => (await reel(page))?.head ?? -1).toBeGreaterThan(after!.head);
}

async function contextDelete(page: Page, id: string): Promise<void> {
  await name(page, id).click({ button: 'right' });
  await page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name: /^Delete/ }).click();
}

/** Shift-drag a box from the empty canvas above one module onto another. */
async function boxSelect(page: Page, from: string, to: string): Promise<void> {
  const a = (await tile(page, from).boundingBox())!;
  const b = (await tile(page, to).boundingBox())!;
  await page.keyboard.down('Shift');
  await page.mouse.move(a.x + a.width / 2, a.y - 50);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2, b.y + 30, { steps: 5 });
  for (const id of [from, to]) await expect(tile(page, id), `${id} is in the box`).toHaveClass(/selected/);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(page.locator('.svelte-flow__node.selected')).toHaveCount(2);
}

test('Backspace is refused; once stopped, the take is kept and the module can go', async ({ page }) => {
  const pane = await boot(page);
  await record(page, pane);
  await name(page, 'tt').click();
  await expect(tile(page, 'tt')).toHaveClass(/selected/);
  await refuses(page, () => tile(page, 'tt').press('Backspace'));

  await pane.getByTestId('shell-cell-twotracks-stop-a').click();
  await expect.poll(() => state(page)).toBe('idle');
  expect((await reel(page))!.saved).toBeGreaterThan(0);
  await contextDelete(page, 'tt');
  await expect(tile(page, 'tt')).toHaveCount(0);
  expect(await reel(page)).toBeNull();
});

test('Delete is refused for a selection it is in', async ({ page }) => {
  await record(page, await boot(page));
  await boxSelect(page, 'tt', 'vca');
  await refuses(page, () => page.keyboard.press('Delete'));
  await expect(tile(page, 'vca'), 'the rest of the selection stays too').toBeVisible();
});

test('Delete in the module menu is refused', async ({ page }) => {
  await record(page, await boot(page));
  await refuses(page, () => contextDelete(page, 'tt'));
});

for (const [name, row] of [['Clear rack', 'workflow-file-clear'], ['New rack', 'workflow-file-new-rack']] as const) {
  test(`File, ${name} is refused`, async ({ page }) => {
    await record(page, await boot(page));
    await refuses(page, () => fileMenuClick(page, row));
    await expect(page.getByTestId('rack-dialog')).toHaveCount(0);
  });
}
