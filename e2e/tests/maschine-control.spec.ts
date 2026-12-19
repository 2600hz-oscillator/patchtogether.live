// MASCHINE CONTROL in the shipping shell: the "Send to … → Encoder n" menu
// writes the pointer, the dock board renders it as a live proxy, and a screen
// can be pointed at a video module. No hardware and no MIDI here — the device
// session is covered by the `maschine-*` unit tests against a simulated device.

import { test, expect } from './_fixtures';
import { type Page, type Locator } from '@playwright/test';
import { spawnPatch } from './_helpers';

interface PatchNode {
  id: string;
  type: string;
  params: Record<string, number>;
  data?: Record<string, unknown>;
}

async function readData(page: Page, id: string) {
  return await page.evaluate((nodeId) => {
    const w = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    const data = w.__patch.nodes[nodeId]?.data as
      | { slots?: Record<string, unknown>; screens?: Record<string, unknown> }
      | undefined;
    return { slots: data?.slots ?? {}, screens: data?.screens ?? {} };
  }, id);
}

async function readParam(page: Page, id: string, paramId: string) {
  return await page.evaluate(
    ([nodeId, p]) => {
      const w = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
      return w.__patch.nodes[nodeId]?.params[p];
    },
    [id, paramId] as const,
  );
}

async function setup(page: Page) {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [
    { id: 'mc-1', type: 'maschineControl', position: { x: 700, y: 60 }, domain: 'meta' },
    { id: 'adsr-1', type: 'adsr', position: { x: 60, y: 60 }, domain: 'audio' },
    { id: 'rec-1', type: 'recorderbox', position: { x: 60, y: 500 }, domain: 'video' },
  ]);
}

function laneShell(page: Page, nodeId: string): Locator {
  return page.locator(`.svelte-flow__node[data-id="${nodeId}"] [data-testid="module-shell"]`);
}

async function openBoard(page: Page, nodeId = 'mc-1'): Promise<Locator> {
  const shell = laneShell(page, nodeId);
  await expect(shell).toBeVisible();
  await shell.getByTestId('shell-open-dock').click();
  const dockShell = page
    .getByTestId('dock-full-view')
    .locator(`[data-testid="module-shell"][data-shell-tier="dock"][data-shell-node="${nodeId}"]`);
  await expect(dockShell).toBeVisible();
  return dockShell;
}

async function closeBoard(page: Page) {
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('dock-full-view')).toHaveCount(0);
}

async function sendToEncoder(page: Page, control: string, slot: number) {
  await laneShell(page, 'adsr-1').locator(`[data-testid="control-${control}"]`).click({ button: 'right' });
  const menu = page.locator('[data-testid="control-context-menu"]');
  await expect(menu).toBeVisible();
  await menu.locator('[data-testid="ctx-maschine-mc-1"]').click();
  await menu.locator(`[data-testid="ctx-maschine-mc-1-encoder-${slot}"]`).click();
}

test('an empty board shows eight encoder places, two screen pickers and CONNECT', async ({ page }) => {
  await setup(page);
  const board = await openBoard(page);
  await expect(board.locator('[data-cell-key="maschine-connect-button-{n}"] button')).toHaveText(
    /Connect Maschine/,
  );
  await expect(board.locator('[data-testid^="maschine-control-slot-"]')).toHaveCount(8);
  await expect(board.locator('[data-testid^="maschine-control-slot-"][data-filled="true"]')).toHaveCount(0);
  await expect(board.locator('[data-testid^="maschine-control-screen-pick-"]')).toHaveCount(2);
});

test('Send to → Encoder assigns the pointer, the proxy drives the source, and re-sending moves it', async ({ page }) => {
  await setup(page);

  await sendToEncoder(page, 'attack', 5);
  await expect.poll(async () => (await readData(page, 'mc-1')).slots).toEqual({
    '5': { moduleId: 'adsr-1', paramId: 'attack' },
  });

  await sendToEncoder(page, 'decay', 0);
  await expect
    .poll(async () => Object.keys((await readData(page, 'mc-1')).slots).sort())
    .toEqual(['0', '5']);

  // The board renders both as live proxies.
  const board = await openBoard(page);
  const slot5 = board.locator('[data-testid="maschine-control-slot-5"]');
  await expect(slot5).toHaveAttribute('data-filled', 'true');
  await expect(board.locator('[data-testid^="maschine-control-slot-"][data-filled="true"]')).toHaveCount(2);

  // The proxy writes the SOURCE module's param: park it off-default, then the
  // proxy's double-click reset must move the source back.
  await page.evaluate(() => {
    const w = window as unknown as { __patch: { nodes: Record<string, PatchNode> } };
    w.__patch.nodes['adsr-1'].params.attack = 0.9;
  });
  await expect.poll(async () => await readParam(page, 'adsr-1', 'attack')).toBe(0.9);
  await slot5.locator('[role="slider"]').dblclick();
  await expect.poll(async () => await readParam(page, 'adsr-1', 'attack')).not.toBe(0.9);
  await closeBoard(page);

  // Re-sending the same control to another encoder MOVES it.
  await sendToEncoder(page, 'attack', 7);
  await expect
    .poll(async () => Object.keys((await readData(page, 'mc-1')).slots).sort())
    .toEqual(['0', '7']);

  // "Remove from" clears it.
  await laneShell(page, 'adsr-1').locator('[data-testid="control-attack"]').click({ button: 'right' });
  await page.locator('[data-testid="ctx-maschine-mc-1-clear"]').click();
  await expect
    .poll(async () => Object.keys((await readData(page, 'mc-1')).slots))
    .toEqual(['0']);
});

test('a screen can be pointed at a video module and back to legends', async ({ page }) => {
  await setup(page);
  const board = await openBoard(page);
  const pick = board.locator('[data-testid="maschine-control-screen-pick-1"]');

  // Only video modules are offered: the ADSR is not, RECORDERBOX is.
  await expect(pick.locator('option[value="rec-1"]')).toHaveCount(1);
  await expect(pick.locator('option[value="adsr-1"]')).toHaveCount(0);

  await pick.selectOption('rec-1');
  await expect.poll(async () => (await readData(page, 'mc-1')).screens).toEqual({
    '1': { moduleId: 'rec-1' },
  });

  await pick.selectOption('');
  await expect.poll(async () => (await readData(page, 'mc-1')).screens).toEqual({});
});
