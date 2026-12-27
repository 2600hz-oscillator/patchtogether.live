// A TWOTRACKS that is recording cannot be removed (owner, 2026-12-27: "block").
// Its tape lives in the module's own audio worklet, so removing the module
// destroys the take and undo cannot bring it back.
//
// Each way a person can remove it is tried for real while it records. The room
// half, where the other person tries, is in rack-share.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { fileMenuClick } from './_fixtures';
import { spawnPatch } from './_helpers';

// Each refusal is a message that stays up for four seconds, and the next try
// waits for it to go so that it cannot be mistaken for its own.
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

/** It is still there, still in record, and the head has moved on since. */
async function stillRecording(page: Page): Promise<void> {
  const before = await reel(page);
  expect(before).toMatchObject({ state: 'rec' });
  await expect.poll(async () => (await reel(page))?.head ?? -1).toBeGreaterThan(before!.head);
}

/** Refused, in words, and the message is gone before the next try. */
async function refused(page: Page): Promise<void> {
  await expect(toast(page)).toHaveText(WHY);
  await stillRecording(page);
  await expect(toast(page)).toHaveCount(0, { timeout: 15_000 });
}

async function contextDelete(page: Page, id: string): Promise<void> {
  await tile(page, id).locator('.tile-kind').click({ button: 'right' });
  await page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name: /^Delete/ }).click();
}

test('while a TWOTRACKS records, nothing removes it; once stopped, it goes', async ({ page }) => {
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
  await pane.getByTestId('shell-cell-twotracks-rec-a').click();
  await expect.poll(async () => (await reel(page))?.state).toBe('armed');
  await pane.getByTestId('shell-cell-twotracks-play-a').click();
  await expect.poll(async () => (await reel(page))?.state).toBe('rec');

  await test.step('Backspace and Delete, alone and in a selection', async () => {
    await tile(page, 'tt').locator('.tile-kind').click();
    await page.keyboard.press('Backspace');
    await refused(page);
    await tile(page, 'vca').press('Control+Enter');
    await expect(page.locator('.svelte-flow__node.selected')).toHaveCount(2);
    await page.keyboard.press('Delete');
    await refused(page);
    await expect(tile(page, 'vca'), 'the rest of the selection stays too').toBeVisible();
  });

  await test.step('Delete in the module menu', async () => {
    await contextDelete(page, 'tt');
    await refused(page);
  });

  await test.step('File, Clear rack and New rack', async () => {
    await fileMenuClick(page, 'workflow-file-clear');
    await refused(page);
    await fileMenuClick(page, 'workflow-file-new-rack');
    await refused(page);
    await expect(page.getByTestId('rack-dialog')).toHaveCount(0);
  });

  await test.step('stopping keeps the take, and then the module can go', async () => {
    await pane.getByTestId('shell-cell-twotracks-stop-a').click();
    await expect.poll(async () => (await reel(page))?.state).toBe('idle');
    // Longer than the head was from the start of the tape when we began trying.
    expect((await reel(page))!.saved).toBeGreaterThan(0);
    await contextDelete(page, 'tt');
    await expect(tile(page, 'tt')).toHaveCount(0);
    expect(await reel(page)).toBeNull();
  });
});
