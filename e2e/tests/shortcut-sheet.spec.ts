// THE SHORTCUT TABLE, in a real browser. `shortcuts.test.ts` proves that every
// row has a handler and that no hint types a key of its own. What only a
// browser shows: that pressing a key the sheet lists does what its row says,
// that the sheet opens, reads and closes from the keyboard, and that the keys
// are off when the table says so.
//
// Browser calls cost about half a second each on CI, so the keys and the
// answers are read in batches.

import { test, expect, openFileMenu } from './_fixtures';
import type { Locator, Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { waitFrames } from '../_helpers/frames';
import { SHORTCUTS, shortcutLabels, type ShortcutId } from '../../packages/web/src/lib/graph/shortcuts';

test.describe.configure({ mode: 'parallel' });

const sheet = (page: Page): Locator => page.getByTestId('shortcut-sheet');

const NODES = [
  { id: 'pinned-mixmstrs', type: 'mixmstrs', position: { x: 700, y: 80 }, domain: 'audio' },
  { id: 'pinned-clipplayer', type: 'clipplayer', position: { x: 700, y: 400 }, domain: 'audio' },
  { id: 'pinned-timelorde', type: 'timelorde', position: { x: 700, y: 700 }, domain: 'audio', params: { running: 1 } },
  { id: 'dl', type: 'delay', position: { x: 80, y: 80 }, domain: 'audio' },
] satisfies Parameters<typeof spawnPatch>[1];

/** Everything a shortcut in these tests can change, in one call. */
const state = (page: Page) =>
  page.evaluate(() => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { params?: Record<string, number> } | undefined> };
    };
    return {
      panes: [...document.querySelectorAll('[data-pane-node]')].map((e) => e.getAttribute('data-pane-node')).sort(),
      running: w.__patch.nodes['pinned-timelorde']?.params?.running,
      view: (document.querySelector('.svelte-flow__viewport') as HTMLElement).style.transform,
      sheet: !!document.querySelector('[data-testid="shortcut-sheet"]'),
      tutorial: !!document.querySelector('[data-testid="tutorial-card"]'),
      dl: !!w.__patch.nodes.dl,
    };
  });

/** Nothing focused, so a key goes to the rack. */
const letGo = (page: Page): Promise<void> =>
  page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test('the sheet lists the table, and ?, Esc, its button and a click outside close it', async ({ page, rack }) => {
  await page.keyboard.press('?');
  await expect(sheet(page)).toBeVisible();

  // Row for row what the table says, for a computer that is not a Mac.
  const shown = await sheet(page).evaluate((el) =>
    [...el.querySelectorAll('section:not([data-group="doom"]) [data-shortcut]')].map((row) => ({
      id: row.getAttribute('data-shortcut'),
      keys: [...row.querySelectorAll('kbd')].map((k) => k.textContent),
      does: row.querySelector('dd')?.textContent,
    })),
  );
  const mac = await page.evaluate(() => /mac/i.test(navigator.platform));
  expect([...shown].sort((a, b) => a.id!.localeCompare(b.id!))).toEqual(
    SHORTCUTS.map((s) => ({ id: s.id as string, keys: shortcutLabels(s.id, mac), does: s.does })).sort((a, b) =>
      a.id.localeCompare(b.id),
    ),
  );

  // Reachable without a mouse: the list has focus, and its end scrolls into view.
  const scroll = () =>
    page.evaluate(() => {
      const el = document.activeElement as HTMLElement;
      return { label: el.getAttribute('aria-label'), top: el.scrollTop, over: el.scrollHeight - el.clientHeight };
    });
  await page.setViewportSize({ width: 1280, height: 480 });
  expect((await scroll()).label).toBe('All shortcuts');
  await page.keyboard.press('End');
  await expect.poll(async () => { const s = await scroll(); return s.over > 0 && s.over - s.top < 2; }).toBe(true);

  await page.keyboard.press('?');
  await expect(sheet(page)).toHaveCount(0);

  const button = page.getByTestId('workflow-shortcuts');
  await button.click();
  await expect(sheet(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  await button.click();
  await page.getByTestId('shortcut-sheet-close').click();
  await expect(sheet(page)).toHaveCount(0);

  await button.click();
  await expect(sheet(page)).toBeVisible();
  await page.mouse.click(4, 240);
  await expect(sheet(page)).toHaveCount(0);
});

test('on a Mac it says Cmd', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
  await page.goto('/rack?seed=none');
  await page.getByTestId('workflow-shortcuts').click();
  await expect(sheet(page).locator('[data-shortcut="redo"] dt')).toHaveText(/Cmd\+Shift\+Z\s*or\s*Cmd\+Y/);
  await expect(sheet(page)).not.toContainText('Ctrl+');
});

test('the keys do what their rows say', async ({ page, rack }) => {
  await spawnPatch(page, NODES);
  await letGo(page);
  const key = (id: ShortcutId) => {
    const k = SHORTCUTS.find((s) => s.id === id)!.keys[0]!;
    if (!('key' in k)) throw new Error(`${id} is not a key`);
    return page.keyboard.press(k.key === ' ' ? 'Space' : k.key);
  };

  // Open or close the clip player / the mixer.
  await key('clip-player');
  await key('mixer');
  await expect.poll(async () => (await state(page)).panes).toEqual(['pinned-clipplayer', 'pinned-mixmstrs']);
  // Show the tutorial, play and stop.
  await key('tutorial');
  await key('play');
  await expect
    .poll(async () => { const s = await state(page); return [s.tutorial, s.running]; })
    .toEqual([true, 0]);

  // Esc: what is on top first, then every pane.
  await key('close');
  await expect
    .poll(async () => { const s = await state(page); return [s.tutorial, s.panes.length]; })
    .toEqual([false, 2]);
  await key('close');
  await expect.poll(async () => (await state(page)).panes).toEqual([]);

  // Go to a lane, then to the video area.
  const start = (await state(page)).view;
  await page.keyboard.press('5');
  await expect.poll(async () => (await state(page)).view).not.toBe(start);
  await waitFrames(page, 30);
  const lane = (await state(page)).view;
  await key('video-area');
  await expect.poll(async () => (await state(page)).view).not.toBe(lane);

  // Add a module, and the search box takes the letters after it.
  await key('add-module');
  const palette = page.getByRole('dialog', { name: 'Add module' });
  await expect(palette).toBeVisible();
  await page.keyboard.type('mc');
  await page.keyboard.press('Escape');
  await expect(palette).toHaveCount(0);
  expect((await state(page)).panes, 'typed, not pressed').toEqual([]);
});

test('behind the sheet every other shortcut is off', async ({ page, rack }) => {
  await spawnPatch(page, NODES);
  await letGo(page);
  await page.keyboard.press('?');
  await expect(sheet(page)).toBeVisible();
  const before = await state(page);
  for (const k of ['m', 'c', 't', '5', 'Space', 'Delete', 'Tab']) await page.keyboard.press(k);
  await waitFrames(page, 4);
  expect(await state(page)).toEqual(before);

  // Control: the same keys are live once it is closed.
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);
  await letGo(page);
  await page.keyboard.press('m');
  await expect.poll(async () => (await state(page)).panes).toEqual(['pinned-mixmstrs']);
});

test('? is typed in a field, and still opens the sheet from a knob that has focus', async ({ page, rack }) => {
  await spawnPatch(page, NODES);
  await page.evaluate(() => {
    const input = document.createElement('input');
    input.id = 'probe';
    document.body.appendChild(input);
    input.focus();
  });
  await page.keyboard.type('m? c');
  expect(await page.evaluate(() => (document.getElementById('probe') as HTMLInputElement).value)).toBe('m? c');
  expect(await state(page)).toMatchObject({ sheet: false, panes: [], running: 1 });

  // A knob that has focus keeps Space; ? is not one of its keys.
  const knob = page.locator('.svelte-flow__node[data-id="dl"] [role="slider"]').first();
  await knob.click();
  await expect(knob).toBeFocused();
  await page.keyboard.press('Space');
  await waitFrames(page, 4);
  expect((await state(page)).running, 'the clock is left alone').toBe(1);
  await page.keyboard.press('?');
  await expect(sheet(page)).toBeVisible();
});

// DOOM takes the keyboard with a window capture listener that stops the key
// (DoomSurface.svelte). This stands in for it with the same three calls: the
// real one needs the game running, and its specs are not ours to edit.
test('a game that owns the keyboard keeps ? for itself', async ({ page, rack }) => {
  await page.evaluate(() => {
    const w = globalThis as unknown as { __took: string[]; __giveBack: () => void };
    w.__took = [];
    const game = (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); w.__took.push(e.key); };
    window.addEventListener('keydown', game, true);
    w.__giveBack = () => window.removeEventListener('keydown', game, true);
  });
  await page.keyboard.press('?');
  await waitFrames(page, 4);
  await expect(sheet(page)).toHaveCount(0);
  expect(await page.evaluate(() => (globalThis as unknown as { __took: string[] }).__took)).toContain('?');

  await page.evaluate(() => (globalThis as unknown as { __giveBack: () => void }).__giveBack());
  await page.keyboard.press('?');
  await expect(sheet(page)).toBeVisible();
});

test('one Esc closes one thing: an open list, then the pane it is in', async ({ page, rack }) => {
  await spawnPatch(page, [{ id: 'tl', type: 'timelorde', position: { x: 80, y: 80 }, domain: 'audio' }]);
  await page.waitForFunction(() => '__openDockFullView' in globalThis);
  await page.evaluate(() =>
    (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView('tl'),
  );
  const pane = page.locator('[data-pane-node="tl"]');
  const chip = pane.getByTestId('control-swingSource');
  await chip.click();
  await expect(page.locator('[data-selector-menu]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-selector-menu]')).toHaveCount(0);
  await expect(pane, 'the pane stays').toBeVisible();
  await page.keyboard.press('Escape');
  await expect(pane).toHaveCount(0);
});

test('one Esc closes one thing: an editor and a picture menu, then the pane under them', async ({ page, rack }) => {
  test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS);
  await spawnPatch(page, [
    { id: 'mp', type: 'mappy', position: { x: 80, y: 80 }, domain: 'video' },
    { id: 'out', type: 'videoOut', position: { x: 520, y: 80 }, domain: 'video' },
  ]);
  const open = (id: string) =>
    page.evaluate((i) => (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView(i), id);
  const panes = async () => (await state(page)).panes;

  await open('mp');
  await page.locator('[data-pane-node="mp"]').getByTestId('mappy-face-open-editor').click();
  await expect(page.getByTestId('mappy-editor')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('mappy-editor')).toHaveCount(0);
  expect(await panes()).toEqual(['mp']);
  await page.keyboard.press('Escape');
  await expect.poll(panes).toEqual([]);

  await open('out');
  await page.locator('[data-pane-node="out"] canvas[data-testid="videoout-face-canvas"]').click({ button: 'right' });
  const menu = page.getByTestId('video-canvas-context-menu');
  await expect(menu).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  expect(await panes()).toEqual(['out']);
});

/** Open a pane, open something over it, press Esc: that thing goes and the pane
 *  stays, then the next Esc has the pane to itself. */
async function escClosesOnly(page: Page, node: string, thing: Locator, openThing: () => Promise<void>): Promise<void> {
  await page.waitForFunction(() => '__openDockFullView' in globalThis);
  await page.evaluate(
    (i) => (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView(i),
    node,
  );
  await expect(page.locator(`[data-pane-node="${node}"]`)).toBeVisible();
  await openThing();
  await expect(thing).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(thing).toHaveCount(0);
  // Closing a pane takes a moment to draw, so give a wrong one time to go.
  await waitFrames(page, 5);
  expect((await state(page)).panes, 'the pane stays').toEqual([node]);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await state(page)).panes).toEqual([]);
}

test('one Esc closes one thing: the arrangement editor', async ({ page, rack }) => {
  await spawnPatch(page, [{ id: 'cp', type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio' }]);
  const pane = page.locator('[data-pane-node="cp"]');
  await escClosesOnly(page, 'cp', page.getByTestId('cliparrange-editor'), async () => {
    await pane.getByTestId('faceplate-tab-arrange').click();
    await pane.getByTestId('clipplayer-arrange-open-cp').click();
  });
});

test('one Esc closes one thing: the menu on a port', async ({ page, rack }) => {
  await spawnPatch(page, [{ id: 'dl', type: 'delay', position: { x: 80, y: 80 }, domain: 'audio' }]);
  const panel = page.locator('[data-patch-panel-chrome="dl"]').first();
  await escClosesOnly(page, 'dl', page.getByTestId('port-context-menu'), async () => {
    await page.locator('.svelte-flow__node[data-id="dl"] [data-testid="patch-trigger"]').click();
    await panel.locator('[data-testid="patch-panel-nav"][data-nav="outputs"]').click();
    // A right click opens the menu with no cable in hand, so Esc has only the
    // menu to close.
    await panel.getByTestId('patch-panel-port-row').first().click({ button: 'right' });
  });
});

test('one Esc closes one thing: the skin list, with the File menu it sits in', async ({ page, rack }) => {
  await spawnPatch(page, [{ id: 'dl', type: 'delay', position: { x: 80, y: 80 }, domain: 'audio' }]);
  await escClosesOnly(page, 'dl', page.getByTestId('skin-switcher-popover'), async () => {
    await openFileMenu(page);
    await page.getByTestId('workflow-file-theme').click();
    await page.getByTestId('skin-switcher-trigger').click();
  });
});

test('Delete on a note in score deletes the note, not the module', async ({ page, rack }) => {
  const note = { id: 'n1', bar: 0, tick: 0, duration: 'quarter', midi: 67, staffStep: 4, accidental: null };
  await spawnPatch(page, [{ id: 'sc', type: 'score', position: { x: 80, y: 80 }, domain: 'audio' }]);
  await page.evaluate((n) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
      __ydoc: { transact: (fn: () => void) => void };
    };
    w.__ydoc.transact(() => { w.__patch.nodes.sc!.data = { notes: [n], ties: [], pages: 1 }; });
  }, note);
  // Selected on the canvas, which is what a click on the module does.
  await page.locator('.svelte-flow__node[data-id="sc"]').locator('.name-button').first().click();
  await expect(page.locator('.svelte-flow__node[data-id="sc"]')).toHaveClass(/selected/);
  await page.evaluate(() =>
    (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView('sc'),
  );
  const el = page.locator('[data-pane-node="sc"] [data-note-id="n1"]').first();
  await expect(el).toBeVisible();
  await el.evaluate((n) => (n as unknown as HTMLElement).focus());
  await page.keyboard.press('Delete');
  const left = () =>
    page.evaluate(() => {
      const n = (globalThis as unknown as { __patch: { nodes: Record<string, { data?: { notes?: unknown[] } }> } })
        .__patch.nodes.sc;
      return n ? (n.data?.notes?.length ?? 0) : 'module gone';
    });
  await expect.poll(left).toBe(0);
});
