// Nothing replaces a rack without asking, and saves and shares say they worked.
//
// The words and the "is there anything in this rack" rule are unit-tested in
// replace-rack.test.ts. This file drives the real gestures: that each row asks
// when it should, stays quiet when it should not, does nothing on Cancel, and
// that Clear can be undone from its own message.
//
// The shared-room half (who may clear) is in rack-share.spec.ts.

import { test, expect, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { fileMenuClick, openFileMenu } from './_fixtures';
import { spawnPatch } from './_helpers';

test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

const dialog = (page: Page) => page.getByTestId('rack-dialog');
const toast = (page: Page) => page.getByTestId('dock-toast');

/** Nodes and edges as plain data, for a deep before/after compare. */
const graph = (page: Page): Promise<{ nodes: Record<string, unknown>; edges: Record<string, unknown> }> =>
  page.evaluate(() => {
    const doc = (window as unknown as { __ydoc?: { getMap(n: string): { toJSON(): Record<string, unknown> } } }).__ydoc;
    if (!doc) return { nodes: {}, edges: {} }; // the page is still starting
    return { nodes: doc.getMap('nodes').toJSON(), edges: doc.getMap('edges').toJSON() };
  });
const nodeIds = async (page: Page): Promise<string[]> => Object.keys((await graph(page)).nodes);

async function emptyFixture(page: Page): Promise<void> {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
}

/** Two modules and a cable, with settings worth losing. */
async function twoModules(page: Page): Promise<void> {
  await spawnPatch(
    page,
    [
      { id: 'vco', type: 'analogVco', position: { x: 120, y: 120 }, params: { tune: 7 } },
      { id: 'vca', type: 'vca', position: { x: 460, y: 120 } },
    ],
    [{ id: 'e1', from: { nodeId: 'vco', portId: 'sine' }, to: { nodeId: 'vca', portId: 'audio' } }],
  );
}

test('a new rack nobody has touched does not ask: File, New rack goes straight ahead', async ({ page }) => {
  await page.goto('/rack');
  // The LAST default to arrive. Everything a rack is born with is in by now,
  // so a default the rule forgot about would raise the question.
  await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
  await page.evaluate(() => { (window as unknown as { __before: boolean }).__before = true; });
  await fileMenuClick(page, 'workflow-file-new-rack');
  // The reload is the proof it went ahead: the mark is gone with the old page.
  await page.waitForFunction(() => !(window as unknown as { __before?: boolean }).__before);
  await expect(dialog(page)).toHaveCount(0);
});

test('New rack asks, says the old one is gone for good, and Cancel keeps everything', async ({ page }) => {
  await emptyFixture(page);
  await twoModules(page);
  const before = await graph(page);
  const scratchId = () => page.evaluate(() => localStorage.getItem('pt:local-scratch-id'));
  const idBefore = await scratchId();

  await fileMenuClick(page, 'workflow-file-new-rack');
  await expect(dialog(page)).toContainText('you will not be able to get back to it');
  await expect(page.getByTestId('rack-dialog-cancel'), 'Enter alone must not throw a rack away').toBeFocused();

  // The rack's own keys are off while the question is up: Backspace deletes a
  // module, Tab flips the rack, M opens the mixer.
  await page.keyboard.press('Backspace');
  await page.keyboard.press('m');
  await page.keyboard.press('Tab');
  await expect(page.getByTestId('rack-dialog-extra')).toBeFocused();

  // Exporting from the question saves a file and leaves the question up.
  // (Playwright's Chromium would open a system save dialog; take the fallback.)
  await page.evaluate(() => { delete (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker; });
  page.once('dialog', (d) => void d.accept());
  const download = page.waitForEvent('download');
  await page.getByTestId('rack-dialog-extra').click();
  expect((await download).suggestedFilename()).toMatch(/\.zip$/);
  await expect(dialog(page)).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(dialog(page)).toHaveCount(0);
  expect(await graph(page)).toEqual(before);
  expect(await scratchId()).toBe(idBefore);
});

test('Clear rack on your own rack acts at once, and Undo brings back every setting', async ({ page }) => {
  await emptyFixture(page);
  await twoModules(page);
  // A change made right before Clear must not be undone along with it.
  await page.evaluate(() => {
    type W = { __patch: { nodes: Record<string, { params: Record<string, number> }> };
      __ydoc: { transact(fn: () => void, origin: unknown): void }; __undoManager: { trackedOrigins: Set<unknown> } };
    const w = window as unknown as W;
    const local = [...w.__undoManager.trackedOrigins].find((o) => typeof o === 'symbol');
    w.__ydoc.transact(() => { w.__patch.nodes.vco!.params.tune = 3; }, local);
    document.querySelector<HTMLElement>('[data-testid="workflow-file-trigger"]')!.click();
  });
  const before = await graph(page);
  await page.getByTestId('workflow-file-clear').click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(toast(page)).toContainText('Rack cleared');
  await expect.poll(() => nodeIds(page)).toEqual([]);

  await page.getByTestId('dock-toast-action').click();
  await expect.poll(() => graph(page)).toEqual(before);
  await expect(page.locator('.svelte-flow__node[data-id="vco"]')).toBeVisible();
  await expect(toast(page)).toHaveCount(0);
});

test('the Undo button goes away once something else has been done', async ({ page }) => {
  await emptyFixture(page);
  await twoModules(page);
  await fileMenuClick(page, 'workflow-file-clear');
  await expect(page.getByTestId('dock-toast-action')).toBeVisible();
  // Cmd-Z: the clear is undone, so there is nothing left for the button to do.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(async () => (await nodeIds(page)).sort()).toEqual(['vca', 'vco']);
  await expect(toast(page)).toHaveCount(0);
});

test('Clear rack asks when undo would not bring everything back', async ({ page }) => {
  await emptyFixture(page);
  await spawnPatch(page, [{ id: 'tt', type: 'twotracks', position: { x: 120, y: 120 } }]);
  // Put real tape on reel A, then wait for the module to report it.
  await expect.poll(() => page.evaluate(() => {
    const w = window as unknown as {
      __patch: { nodes: Record<string, { data?: { bufLenA?: number } }> };
      __engine: () => { read(node: unknown, key: string): unknown } | null;
    };
    const node = w.__patch.nodes.tt!;
    if ((node.data?.bufLenA ?? 0) > 0) return true;
    const load = w.__engine()?.read(node, 'loadTape');
    if (typeof load === 'function') load('a', new Float32Array(4800).fill(0.1), new Float32Array(4800).fill(0.1), 4800);
    return false;
  })).toBe(true);
  await fileMenuClick(page, 'workflow-file-clear');
  await expect(dialog(page)).toContainText('Undo cannot bring back the TWOTRACKS tape.');
  await page.getByTestId('rack-dialog-cancel').click();
  expect(await nodeIds(page)).toEqual(['tt']);
  await fileMenuClick(page, 'workflow-file-clear');
  await page.getByTestId('rack-dialog-confirm').click();
  await expect.poll(() => nodeIds(page)).toEqual([]);
});

test('Quicksave says which slot; Quickload asks before it replaces the rack', async ({ page }) => {
  await emptyFixture(page);
  await twoModules(page);
  await fileMenuClick(page, 'workflow-quicksave-2', 'workflow-file-quicksave');
  await expect(toast(page)).toHaveText('Saved to slot 2');

  await spawnPatch(page, [{ id: 'later', type: 'noise', position: { x: 120, y: 400 } }]);
  await fileMenuClick(page, 'workflow-quickload-2', 'workflow-file-quickload');
  await expect(dialog(page)).toContainText('Load slot 2?');
  await page.getByTestId('rack-dialog-cancel').click();
  await expect(dialog(page)).toHaveCount(0);
  expect(await nodeIds(page)).toContain('later');

  await fileMenuClick(page, 'workflow-quickload-2', 'workflow-file-quickload');
  await page.getByTestId('rack-dialog-confirm').click();
  await expect.poll(async () => (await nodeIds(page)).sort()).toEqual(['vca', 'vco']);
});

test('Import JSON and Load performance ask after the file is picked, in the app’s own box', async ({ page }) => {
  await emptyFixture(page);
  await twoModules(page);
  const before = await graph(page);
  const native: string[] = [];
  page.on('dialog', (d) => { native.push(d.message()); void d.dismiss(); });

  const download = page.waitForEvent('download');
  await fileMenuClick(page, 'workflow-file-export-json', 'workflow-file-rawjson');
  const json = await (await download).path();
  await expect(toast(page)).toHaveText('Rack exported');

  const zip = Buffer.from(await page.evaluate(async () => {
    const w = window as unknown as { __perfZip: { export: () => Promise<Uint8Array> } };
    return Array.from(await w.__perfZip.export());
  }));

  const pick = async (row: string, file: string | { name: string; mimeType: string; buffer: Buffer }, section?: string) => {
    const chooser = page.waitForEvent('filechooser');
    await fileMenuClick(page, row, section);
    await (await chooser).setFiles(file);
  };
  await pick('workflow-file-import-json', json, 'workflow-file-rawjson');
  await expect(dialog(page)).toContainText('Import this file?');
  await page.getByTestId('rack-dialog-cancel').click();

  await pick('workflow-file-load-performance', { name: 'a.zip', mimeType: 'application/zip', buffer: zip });
  await expect(dialog(page)).toContainText('Load this performance?');
  await page.getByTestId('rack-dialog-cancel').click();
  await expect(dialog(page)).toHaveCount(0);

  expect(await graph(page)).toEqual(before);
  expect(native, 'no browser confirm boxes').toEqual([]);
});

test.describe('the NEW RACK tile on the front page', () => {
  test.beforeEach(async ({ page }) => {
    // The saved copy is off under a test browser by default; this is about it.
    await page.addInitScript(() => {
      (window as unknown as { __ptScratchReplica?: boolean }).__ptScratchReplica = true;
    });
  });

  test('asks when the saved rack has something in it, and only then', async ({ page }) => {
    await page.goto('/rack');
    await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
    const savedId = () => page.evaluate(() => localStorage.getItem('pt:local-scratch-id'));
    const untouched = await savedId();

    // Untouched: straight to a new one.
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('tile-new-rack').click();
    await page.waitForURL('**/rack');
    await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
    const second = await savedId();
    expect(second).not.toBe(untouched);

    await spawnPatch(page, [{ id: 'mine', type: 'noise', position: { x: 140, y: 140 } }]);
    await page.goto('/');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('tile-new-rack').click();
    await expect(dialog(page)).toContainText('Your last rack will be gone');
    await page.getByTestId('rack-dialog-cancel').click();
    expect(await savedId()).toBe(second);
    expect(new URL(page.url()).pathname).toBe('/');

    // "Open last rack" goes back to it, module and all.
    await page.getByTestId('tile-new-rack').click();
    await page.getByTestId('rack-dialog-extra').click();
    await page.waitForURL('**/rack');
    await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('mine');
  });

  // The browser drops saves still queued when a page goes, and a quick run of
  // edits queues plenty. The module added last must still raise the question,
  // and still be there afterwards.
  test('asks about a module added in the moment before leaving', async ({ page }) => {
    await page.goto('/rack');
    await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('workflow-recorderbox');
    await page.evaluate(() => {
      type W = { __patch: { nodes: Record<string, unknown> }; __ydoc: { transact(fn: () => void): void; getMap(n: string): { set(k: string, v: unknown): void } } };
      const w = window as unknown as W;
      for (let i = 0; i < 200; i++) w.__ydoc.getMap('test-knob').set('turn', i);
      w.__ydoc.transact(() => {
        w.__patch.nodes['last-moment'] = { id: 'last-moment', type: 'noise', domain: 'audio', position: { x: 140, y: 140 }, params: {} };
      });
      window.location.assign('/');
    });
    await page.waitForURL((u) => u.pathname === '/');
    await page.waitForLoadState('networkidle');
    await page.getByTestId('tile-new-rack').click();
    await expect(dialog(page)).toContainText('Your last rack will be gone');
    await page.getByTestId('rack-dialog-extra').click();
    await page.waitForURL('**/rack');
    await expect.poll(() => nodeIds(page), { timeout: BOOT_MS }).toContain('last-moment');
  });
});

test('the menu says what New rack does without mentioning accounts', async ({ page }) => {
  await emptyFixture(page);
  await openFileMenu(page);
  await expect(page.getByTestId('workflow-file-new-rack')).not.toHaveAttribute('title', /sign|logged/i);
});
