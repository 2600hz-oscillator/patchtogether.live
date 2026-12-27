// A TWOTRACKS that is recording cannot be removed (owner, 2026-12-27: "block").
// Its tape lives in the module's own audio worklet, so removing the module
// destroys the take and undo cannot bring it back.
//
// Each way a person can remove it is tried for real while it records, in a test
// of its own, so that a refusal seen is that try's. The room half, where the other
// person tries, is in rack-share.spec.ts.
//
// THE TAPE IS 20 SECONDS and a plain recording stops at its end, whatever the
// test is doing (CI run 52174860002). An overdub goes round until it is stopped,
// and counts as recording just the same, so the slower ways use that. The plain
// recording gets one key press, with everything else done before it starts.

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
    { id: 'tt', type: 'twotracks', position: { x: 200, y: 160 } },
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

async function arm(page: Page, pane: Locator): Promise<void> {
  await pane.getByTestId('shell-cell-twotracks-rec-a').click();
  await expect.poll(() => state(page)).toBe('armed');
}

/** Recording, and it stays so until something stops it. */
async function overdub(page: Page, pane: Locator): Promise<void> {
  await arm(page, pane);
  await pane.getByTestId('shell-cell-twotracks-play-a').click();
  await expect.poll(() => state(page)).toBe('rec');
  await pane.getByTestId('control-overdub_flag_a').click();
  await expect.poll(() => state(page)).toBe('overdub');
}

/** `remove` is refused, in words, and the recording runs on. */
async function refuses(page: Page, recording: 'rec' | 'overdub', remove: () => Promise<void>): Promise<void> {
  await expect(toast(page), 'no message yet, so the next one is about this').toHaveCount(0);
  expect(await state(page)).toBe(recording);
  await remove();
  await expect(toast(page)).toHaveText(WHY);
  const after = await reel(page);
  expect(after).toMatchObject({ state: recording });
  // Not "further on": an overdub goes round.
  await expect.poll(async () => (await reel(page))?.head).not.toBe(after!.head);
}

async function contextDelete(page: Page, id: string): Promise<void> {
  await tile(page, id).locator('.tile-kind').click({ button: 'right' });
  await page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name: /^Delete/ }).click();
}

test('Backspace is refused on a plain recording; once stopped, the take is kept and the module can go', async ({ page }) => {
  const pane = await boot(page);
  await arm(page, pane);
  await tile(page, 'tt').locator('.tile-kind').click();
  await expect(tile(page, 'tt')).toHaveClass(/selected/);
  await pane.getByTestId('shell-cell-twotracks-play-a').click();
  await expect.poll(() => state(page)).toBe('rec');
  await refuses(page, 'rec', () => tile(page, 'tt').press('Backspace'));

  await pane.getByTestId('shell-cell-twotracks-stop-a').click();
  await expect.poll(() => state(page)).toBe('idle');
  expect((await reel(page))!.saved).toBeGreaterThan(0);
  await contextDelete(page, 'tt');
  await expect(tile(page, 'tt')).toHaveCount(0);
  expect(await reel(page)).toBeNull();
});

test('Delete is refused for a selection it is in', async ({ page }) => {
  await overdub(page, await boot(page));
  await tile(page, 'tt').locator('.tile-kind').click();
  await tile(page, 'vca').press('Control+Enter');
  await expect(page.locator('.svelte-flow__node.selected')).toHaveCount(2);
  await refuses(page, 'overdub', () => page.keyboard.press('Delete'));
  await expect(tile(page, 'vca'), 'the rest of the selection stays too').toBeVisible();
});

test('Delete in the module menu is refused', async ({ page }) => {
  await overdub(page, await boot(page));
  await refuses(page, 'overdub', () => contextDelete(page, 'tt'));
});

for (const [name, row] of [['Clear rack', 'workflow-file-clear'], ['New rack', 'workflow-file-new-rack']] as const) {
  test(`File, ${name} is refused`, async ({ page }) => {
    await overdub(page, await boot(page));
    await refuses(page, 'overdub', () => fileMenuClick(page, row));
    await expect(page.getByTestId('rack-dialog')).toHaveCount(0);
  });
}
