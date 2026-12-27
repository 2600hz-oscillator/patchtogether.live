// e2e/tests/one-undo.spec.ts
//
// One undo for the screen (owner, 2026-12-26): Cmd/Ctrl-Z takes back whichever
// edit was most recent, clip or canvas, and a delete says so with an Undo
// button. The ordering itself is covered against a real Y.Doc in
// control/edit-undo.test.ts; this is the keys, the button and the message.

import { test, expect, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { fileMenuClick } from './_fixtures';
import { spawnPatch } from './_helpers';

const CLIP = 'pinned-clipplayer';
type Node = { position: { x: number; y: number }; data?: { clips?: Record<string, unknown> } };
type W = {
  __patch: { nodes: Record<string, Node | undefined>; edges: Record<string, unknown> };
  __ydoc: { transact: (fn: () => void) => void };
  __organizeModules: () => void;
};

const clips = (page: Page) =>
  page.evaluate((id) => Object.keys((globalThis as unknown as W).__patch.nodes[id]?.data?.clips ?? {}), CLIP);
const has = (page: Page, id: string) =>
  page.evaluate((id) => !!(globalThis as unknown as W).__patch.nodes[id], id);
const edges = (page: Page) =>
  page.evaluate(() => Object.keys((globalThis as unknown as W).__patch.edges).length);

test('Cmd-Z after clearing a clip brings the clip back, and the canvas edit before it stays', async ({ page }) => {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.waitForFunction((id) => !!(globalThis as unknown as Partial<W>).__patch?.nodes[id], CLIP, {
    timeout: BOOT_MS,
  });
  await page.keyboard.press('c');
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
  await expect(pane.getByTestId('clipplayer-face-grid')).toBeVisible({ timeout: BOOT_MS });
  await page.evaluate((id) => {
    const w = globalThis as unknown as W;
    w.__ydoc.transact(() => {
      const n = w.__patch.nodes[id]!;
      if (!n.data) n.data = {};
      n.data.clips = { '0': { kind: 'note', lengthSteps: 16, root: 60, steps: [{ step: 0, midi: 60, velocity: 100 }] } };
    });
  }, CLIP);
  // A canvas edit first: the tempo, through the header's own button.
  const tempo = pane.getByTestId(`clipplayer-tempo-${CLIP}`);
  const before = Number(await tempo.textContent());
  await pane.getByTestId(`clipplayer-tempo-up-${CLIP}`).click();
  await expect(tempo).toHaveText(String(before + 2));

  const pad = pane.getByTestId('clipplayer-pad-0');
  await expect(pad).toHaveAttribute('data-state', 'loaded');
  const clear = async () => {
    await pad.click({ button: 'right' });
    await page.getByTestId(`clipplayer-clip-prob-menu-${CLIP}`).getByRole('menuitem', { name: /^clear/i }).click();
    await expect(pad).toHaveAttribute('data-state', 'empty');
  };
  const toast = page.getByTestId('dock-toast');

  await clear();
  await expect(toast).toContainText('Deleted');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(pad).toHaveAttribute('data-state', 'loaded');
  await expect(tempo, 'the edit before it is untouched').toHaveText(String(before + 2));
  await expect(toast, 'the message has nothing left to undo').toHaveCount(0);

  await page.keyboard.press('ControlOrMeta+Shift+z');
  await expect(pad).toHaveAttribute('data-state', 'empty');
  await page.keyboard.press('ControlOrMeta+z');
  await expect(pad).toHaveAttribute('data-state', 'loaded');

  // The button does the same, with the pane open and in the way of nothing.
  await clear();
  await toast.getByTestId('dock-toast-action').click();
  await expect(pad).toHaveAttribute('data-state', 'loaded');
  expect(await clips(page)).toEqual(['0']);
});

test('deleting a module, or all its cables, says Deleted; Undo brings them back', async ({ page }) => {
  await page.goto('/rack?seed=none');
  await spawnPatch(
    page,
    [
      { id: 'v', type: 'lfo', position: { x: 60, y: 60 } },
      { id: 'm', type: 'filter', position: { x: 460, y: 60 } },
    ],
    [{ id: 'e1', from: { nodeId: 'v', portId: 'phase0' }, to: { nodeId: 'm', portId: 'cutoff' }, sourceType: 'cv', targetType: 'cv' }],
  );
  const cables = await edges(page);
  expect(cables).toBeGreaterThan(0);
  const menu = async (name: RegExp) => {
    await page
      .locator('.svelte-flow__node:has([data-shell-type="filter"])')
      .locator('.tile-name')
      .click({ button: 'right' });
    await page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name }).click();
  };
  const toast = page.getByTestId('dock-toast');

  await menu(/unpatch/i);
  await expect.poll(() => edges(page)).toBe(0);
  await expect(toast).toContainText('Deleted');
  await toast.getByTestId('dock-toast-action').click();
  await expect.poll(() => edges(page)).toBe(cables);
  await expect(toast).toHaveCount(0);

  await menu(/^delete/i);
  await expect.poll(() => has(page, 'm')).toBe(false);
  await toast.getByTestId('dock-toast-action').click();
  await expect.poll(() => has(page, 'm')).toBe(true);
  expect(await edges(page), 'with its cables').toBe(cables);
});

test('one message at a time: the newer of Deleted and Rack cleared stays, and its Undo undoes only that', async ({ page }) => {
  await page.goto('/rack?seed=none');
  await spawnPatch(page, [
    { id: 'a', type: 'lfo', position: { x: 60, y: 60 } },
    { id: 'b', type: 'filter', position: { x: 460, y: 60 } },
  ]);
  const toast = page.getByTestId('dock-toast');
  const deleteB = async () => {
    await page.locator('.svelte-flow__node[data-id="b"] .tile-name').click({ button: 'right' });
    await page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name: /^delete/i }).click();
    await expect.poll(() => has(page, 'b')).toBe(false);
  };

  // Deleted, then Rack cleared: the clear's message, and only the clear undone.
  await deleteB();
  await expect(toast).toContainText('Deleted');
  await fileMenuClick(page, 'workflow-file-clear');
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText('Rack cleared');
  await expect.poll(() => has(page, 'a')).toBe(false);
  await toast.getByTestId('dock-toast-action').click();
  await expect.poll(() => has(page, 'a')).toBe(true);
  expect(await has(page, 'b'), 'the delete before it stands').toBe(false);
  await expect(toast).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => has(page, 'b')).toBe(true);

  // Rack cleared and undone, then Deleted: the delete's message and Undo.
  await fileMenuClick(page, 'workflow-file-clear');
  await expect(toast).toContainText('Rack cleared');
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => has(page, 'b')).toBe(true);
  await deleteB();
  await expect(toast).toHaveCount(1);
  await expect(toast).toContainText('Deleted');
  await toast.getByTestId('dock-toast-action').click();
  await expect.poll(() => has(page, 'b')).toBe(true);
  expect(await has(page, 'a')).toBe(true);
  await expect(toast).toHaveCount(0);
});

test('Deleted does not cover the save chip, with a pane open or without; Space on its Undo is still play and stop', async ({ page }) => {
  test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS);
  // Test runs normally keep no saved copy, and so show no chip; ask for one.
  await page.addInitScript(() => {
    (window as unknown as { __ptScratchReplica?: boolean }).__ptScratchReplica = true;
  });
  await page.goto('/rack');
  const chip = page.getByTestId('workflow-save-chip');
  await expect(chip).toHaveText('Saved in this browser', { timeout: BOOT_MS });
  await page.waitForFunction((id) => !!(globalThis as unknown as Partial<W>).__patch?.nodes[id], CLIP, {
    timeout: BOOT_MS,
  });
  await page.evaluate((id) => {
    const w = globalThis as unknown as W;
    const clip = () => ({ kind: 'note', lengthSteps: 16, root: 60, steps: [] });
    w.__ydoc.transact(() => {
      const n = w.__patch.nodes[id]!;
      if (!n.data) n.data = {};
      n.data.clips = { '0': clip(), '1': clip(), '2': clip(), '3': clip() };
    });
  }, CLIP);
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
  const toast = page.getByTestId('dock-toast');
  const undo = toast.getByTestId('dock-toast-action');
  /** Read in one go: a slow runner takes a second for each question, and the
   *  message is only up for eight. */
  const apart = async (what: string) => {
    const r = await page.evaluate(() => {
      const el = (id: string) => document.querySelector(`[data-testid="${id}"]`);
      const [t, c, u] = [el('dock-toast'), el('workflow-save-chip'), el('dock-toast-action')];
      if (!t || !c || !u) return null;
      const [a, b, m] = [t, c, u].map((e) => e.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect];
      return {
        laidOut: a.width > 0 && b.width > 0,
        over: a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom,
        undoOnTop: u.contains(document.elementFromPoint(m.left + m.width / 2, m.top + m.height / 2)),
      };
    });
    expect(r, what).toEqual({ laidOut: true, over: false, undoOnTop: true });
  };

  let slot = 0;
  for (const width of [1280, 1024, 860]) {
    await page.setViewportSize({ width, height: 720 });
    await page.keyboard.press('c');
    const pad = pane.getByTestId(`clipplayer-pad-${slot++}`);
    await pad.click({ button: 'right' });
    await page.getByTestId(`clipplayer-clip-prob-menu-${CLIP}`).getByRole('menuitem', { name: /^clear/i }).click();
    await expect(toast).toContainText('Deleted');
    await apart(`${width}px, pane open`);
    await page.keyboard.press('c');
    await expect(pane).toHaveCount(0);
    await apart(`${width}px, no pane`);
  }

  // Space belongs to the rack even here; Undo is pressed by a click or Enter.
  const running = () =>
    page.evaluate(() => {
      const n = (globalThis as unknown as W).__patch.nodes['pinned-timelorde'] as { params?: Record<string, number> } | undefined;
      return n?.params?.running ?? 1;
    });
  await undo.focus();
  await page.keyboard.press('Space');
  await expect.poll(running).toBe(0);
  expect(await clips(page), 'the last clear stands').not.toContain('2');
});

test('undoing a delete puts modules back where they were in their lane', async ({ page }) => {
  test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS);
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.waitForFunction(() => !!(globalThis as unknown as Partial<W>).__patch?.nodes['pinned-mixmstrs'], undefined, {
    timeout: BOOT_MS,
  });
  await spawnPatch(page, [
    { id: 'lane-a', type: 'filter' },
    { id: 'lane-b', type: 'filter' },
    { id: 'lane-c', type: 'filter' },
    { id: 'pic', type: 'lines', domain: 'video', position: { x: 5400, y: 4700 } },
  ]);
  await page.evaluate(() => {
    const w = globalThis as unknown as { __patch: { nodes: Record<string, { data?: { channel?: number } }> } } & Pick<W, '__ydoc'>;
    w.__ydoc.transact(() => {
      for (const id of ['lane-a', 'lane-b', 'lane-c']) {
        const n = w.__patch.nodes[id]!;
        if (!n.data) n.data = {};
        n.data.channel = 8;
      }
    });
  });
  // What is stored, and the tiles as they stand on screen. A lane fills from the bottom up.
  const lane = () =>
    page.evaluate(() => {
      const mixer = (globalThis as unknown as W).__patch.nodes['pinned-mixmstrs'] as unknown as {
        data?: { columns?: Record<string, string[]> };
      };
      const drawn = [...document.querySelectorAll<HTMLElement>('.svelte-flow__node[data-id^="lane-"]')]
        .sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top)
        .map((el) => el.dataset.id);
      return { stored: [...(mixer.data?.columns?.['8'] ?? [])], drawn };
    });
  const reads = (...ids: string[]) => expect.poll(lane).toEqual({ stored: ids, drawn: ids });
  const place = () =>
    page.evaluate(() => {
      const p = (globalThis as unknown as W).__patch.nodes['pic']?.position;
      return p ? [p.x, p.y] : null;
    });
  const name = (id: string) => page.locator(`.svelte-flow__node[data-id="${id}"] .tile-name`);
  const undoButton = page.getByTestId('dock-toast').getByTestId('dock-toast-action');
  await reads('lane-a', 'lane-b', 'lane-c');
  // Bring the lane into view, with the video module just below it.
  await page.evaluate(() => {
    const w = globalThis as unknown as W & {
      __flow: {
        getInternalNode: (id: string) => { position: { x: number; y: number } };
        setViewport: (v: { x: number; y: number; zoom: number }) => void;
      };
    };
    const { x, y } = w.__flow.getInternalNode('lane-a').position;
    w.__ydoc.transact(() => {
      w.__patch.nodes['pic']!.position.x = x;
      w.__patch.nodes['pic']!.position.y = y + 450;
    });
    w.__flow.setViewport({ x: 450 - x * 0.4, y: 330 - y * 0.4, zoom: 0.4 });
  });
  const pic = await place();

  // One module from the middle, with the message's button and then the keys.
  await name('lane-b').click({ button: 'right' });
  await page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name: /^delete/i }).click();
  await reads('lane-a', 'lane-c');
  await undoButton.click();
  await reads('lane-a', 'lane-b', 'lane-c');
  await page.keyboard.press('ControlOrMeta+Shift+z');
  await reads('lane-a', 'lane-c');
  await page.keyboard.press('ControlOrMeta+z');
  await reads('lane-a', 'lane-b', 'lane-c');

  // Two from the lane and one from the video area, all at once.
  // Added to the selection by keyboard: on a Mac a Control-click is a right-click.
  await name('lane-a').click();
  for (const id of ['lane-b', 'pic']) await page.locator(`.svelte-flow__node[data-id="${id}"]`).press('Control+Enter');
  await expect(page.locator('.svelte-flow__node.selected')).toHaveCount(3);
  await page.keyboard.press('Backspace');
  await reads('lane-c');
  expect(await place()).toBeNull();
  await page.keyboard.press('ControlOrMeta+z');
  await reads('lane-a', 'lane-b', 'lane-c');
  expect(await place()).toEqual(pic);

  // The whole rack.
  await fileMenuClick(page, 'workflow-file-clear');
  await reads();
  await undoButton.click();
  await reads('lane-a', 'lane-b', 'lane-c');
});

test('Organize modules is one undo step', async ({ page }) => {
  await page.goto('/rack?seed=none');
  await spawnPatch(page, [
    { id: 'a', type: 'mixer', position: { x: 200, y: 200 } },
    { id: 'b', type: 'mixer', position: { x: 210, y: 210 } },
    { id: 'c', type: 'mixer', position: { x: 220, y: 220 } },
  ]);
  const at = () =>
    page.evaluate(() =>
      ['a', 'b', 'c'].map((id) => {
        const p = (globalThis as unknown as W).__patch.nodes[id]!.position;
        return [p.x, p.y];
      }),
    );
  const before = await at();
  await page.evaluate(() => (globalThis as unknown as W).__organizeModules());
  await expect.poll(at).not.toEqual(before);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(at).toEqual(before);
});
