// PICKING UP A PATCHED INPUT KEEPS ITS CABLE UNTIL A NEW ONE LANDS, and a patch
// that is refused says why.
//
// Grabbing a patched input used to delete its cable first and ask questions
// later: Esc, a cancel or a wrong jack all left the rack with a cable missing,
// and in a shared room every peer saw it go. The verdict here is therefore the
// GRAPH and the count of Yjs updates, not what the gesture looks like.

import { test, expect } from './_fixtures';
import { type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';

interface Endpoint { nodeId: string; portId: string }

async function graph(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __patch: { edges: Record<string, { source: Endpoint; target: Endpoint } | undefined> };
    };
    return Object.values(w.__patch.edges)
      .filter((e) => !!e)
      .map((e) => `${e!.source.nodeId}.${e!.source.portId} -> ${e!.target.nodeId}.${e!.target.portId}`)
      .sort();
  });
}

const expectGraph = (page: Page, want: string[]) =>
  expect.poll(() => graph(page), { timeout: 5000 }).toEqual([...want].sort());

/** Count the Yjs transactions that touch CABLES from here on. This is what a
 *  peer would receive. */
async function countCableWrites(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __ydoc: { getMap: (n: string) => { observeDeep: (f: () => void) => void } };
      __cableWrites: number;
    };
    w.__cableWrites = 0;
    w.__ydoc.getMap('edges').observeDeep(() => { w.__cableWrites++; });
  });
  return () => page.evaluate(() => (window as unknown as { __cableWrites: number }).__cableWrites);
}

const carrying = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __connectDragState: { mode: string } }).__connectDragState.mode,
  );

/** Open a card's patch panel on one rail. Never presses Escape: that would drop
 *  a cable already being carried. */
async function openPanel(page: Page, nodeId: string, nav: 'inputs' | 'outputs') {
  await page.locator(`.svelte-flow__node[data-id="${nodeId}"] [data-testid="patch-trigger"]`).click();
  const chrome = page.locator(`[data-patch-panel-chrome="${nodeId}"]`);
  await expect(chrome).toHaveAttribute('aria-hidden', 'false');
  await chrome.locator(`[data-testid="patch-panel-nav"][data-nav="${nav}"]`).click();
}

const row = (page: Page, nodeId: string, portId: string) =>
  page
    .locator(`[data-patch-panel-chrome="${nodeId}"]`)
    .locator(`[data-testid="patch-panel-port-row"][data-port-id="${portId}"]`);

async function grab(page: Page, nodeId: string, portId: string, rail: 'inputs' | 'outputs') {
  await openPanel(page, nodeId, rail);
  await row(page, nodeId, portId).click();
  await expect.poll(() => carrying(page)).toBe('pickup');
}

const toast = (page: Page) => page.getByTestId('dock-toast');

const edge = (from: string, fromPort: string, to: string, toPort: string) => ({
  id: `e-${from}-${fromPort}-${to}-${toPort}`,
  from: { nodeId: from, portId: fromPort },
  to: { nodeId: to, portId: toPort },
});

async function spawnMono(page: Page) {
  await spawnPatch(
    page,
    [
      { id: 'vco', type: 'analogVco', position: { x: 80, y: 120 } },
      { id: 'vco2', type: 'analogVco', position: { x: 420, y: 120 } },
      { id: 'flt', type: 'filter', position: { x: 760, y: 120 } },
    ],
    [edge('vco', 'saw', 'flt', 'audio')],
  );
}

test.describe('re-patching an input', () => {
  test('grabbing it and pressing Escape writes nothing at all', async ({ page, rack }) => {
    await spawnMono(page);
    const writes = await countCableWrites(page);
    const cable = page.locator('.svelte-flow__edge');

    await grab(page, 'flt', 'audio', 'inputs');
    await expect(cable, 'the cable being replaced is drawn faded').toHaveClass(/cable-lifted/);
    expect(await graph(page)).toEqual(['vco.saw -> flt.audio']);

    await page.keyboard.press('Escape');
    await expect.poll(() => carrying(page)).toBe('idle');
    await expect(cable).not.toHaveClass(/cable-lifted/);
    expect(await graph(page)).toEqual(['vco.saw -> flt.audio']);
    expect(await writes(), 'a cancelled gesture must reach no peer').toBe(0);
  });

  test('a new cable replaces the old one in one write and one undo', async ({ page, rack }) => {
    await spawnMono(page);
    const writes = await countCableWrites(page);

    await grab(page, 'flt', 'audio', 'inputs');
    await openPanel(page, 'vco2', 'outputs');
    await row(page, 'vco2', 'saw').click();
    await expectGraph(page, ['vco2.saw -> flt.audio']);
    expect(await writes(), 'old out and new in, together').toBe(1);

    await page.evaluate(() =>
      (window as unknown as { __undoManager: { undo: () => void } }).__undoManager.undo(),
    );
    await expectGraph(page, ['vco.saw -> flt.audio']);
  });

  test('a stereo cable leaves whole, even when the new one fills one side', async ({ page, rack }) => {
    await spawnPatch(
      page,
      [
        { id: 'vco', type: 'analogVco', position: { x: 80, y: 120 } },
        { id: 'src', type: 'clouds', position: { x: 420, y: 120 } },
        { id: 'cld', type: 'clouds', position: { x: 800, y: 120 } },
      ],
      [edge('src', 'out_l', 'cld', 'in_l'), edge('src', 'out_r', 'cld', 'in_r')],
    );
    const before = ['src.out_l -> cld.in_l', 'src.out_r -> cld.in_r'];
    const chooser = page.getByTestId('stereo-drop-choice');

    // Cancelling at the LAST step, the left/right question, still loses nothing.
    await grab(page, 'cld', 'in_l', 'inputs');
    await openPanel(page, 'vco', 'outputs');
    await row(page, 'vco', 'saw').click();
    await expect(chooser).toBeVisible();
    expect(await graph(page)).toEqual(before);
    await page.keyboard.press('Escape');
    await expect(chooser).toHaveCount(0);
    expect(await graph(page)).toEqual(before);

    await grab(page, 'cld', 'in_l', 'inputs');
    await openPanel(page, 'vco', 'outputs');
    await row(page, 'vco', 'saw').click();
    await chooser.locator('[data-mode="left"]').click();
    await expectGraph(page, ['vco.saw -> cld.in_l']);
  });
});

test.describe('a refused patch says why', () => {
  test('a wrong signal type: message at the drop, old cable still there', async ({ page, rack }) => {
    await spawnPatch(
      page,
      [
        { id: 'vco', type: 'analogVco', position: { x: 80, y: 120 } },
        { id: 'env', type: 'adsr', position: { x: 420, y: 120 } },
        { id: 'flt', type: 'filter', position: { x: 760, y: 120 } },
      ],
      [edge('vco', 'saw', 'flt', 'audio')],
    );
    const writes = await countCableWrites(page);

    await grab(page, 'flt', 'audio', 'inputs');
    await openPanel(page, 'env', 'outputs');
    const target = row(page, 'env', 'env');
    const box = (await target.boundingBox())!;
    await target.click();

    await expect(toast(page)).toHaveText("CV can't go into an audio jack");
    const at = (await toast(page).boundingBox())!;
    const drop = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    // Beside the pointer: the nearest edge of the box, on whichever side it fit.
    const gap = (p: number, lo: number, size: number) => Math.max(lo - p, 0, p - (lo + size));
    expect(gap(drop.x, at.x, at.width)).toBeLessThan(40);
    expect(gap(drop.y, at.y, at.height)).toBeLessThan(40);

    expect(await graph(page)).toEqual(['vco.saw -> flt.audio']);
    expect(await writes()).toBe(0);
  });

  test('two outputs are refused even when their port ids also name an input', async ({ page, rack }) => {
    // filter has an `audio` INPUT and an `audio` OUTPUT. Judged by id alone,
    // dropping on the output row patched the input nobody clicked.
    await spawnMono(page);
    await grab(page, 'vco2', 'saw', 'outputs');
    await openPanel(page, 'flt', 'outputs');
    await row(page, 'flt', 'audio').click();
    await expect(toast(page)).toHaveText("An output can't go into another output");
    expect(await graph(page)).toEqual(['vco.saw -> flt.audio']);
  });
});

test.describe('scrolling the canvas', () => {
  const viewport = (page: Page) =>
    page.evaluate(() =>
      (window as unknown as {
        __flow: { getViewport: () => { x: number; y: number; zoom: number } };
      }).__flow.getViewport(),
    );

  /** One wheel event on the canvas background, shaped like a given device's. */
  async function wheel(
    page: Page,
    e: { dx?: number; dy: number; legacyX?: number; legacyY: number; ctrl?: boolean },
  ) {
    await page.evaluate((e) => {
      const pane = document.querySelector('.svelte-flow__pane')!;
      const r = pane.getBoundingClientRect();
      const ev = new WheelEvent('wheel', {
        deltaX: e.dx ?? 0, deltaY: e.dy, ctrlKey: e.ctrl ?? false,
        clientX: r.x + r.width / 2, clientY: r.y + r.height / 2,
        bubbles: true, cancelable: true,
      });
      Object.defineProperty(ev, 'wheelDeltaX', { value: e.legacyX ?? 0 });
      Object.defineProperty(ev, 'wheelDeltaY', { value: e.legacyY });
      pane.dispatchEvent(ev);
    }, e);
  }

  test('a two-finger scroll pans, and a pinch zooms', async ({ page, rack }) => {
    await spawnMono(page);
    const a = await viewport(page);
    await wheel(page, { dx: 12, dy: 30, legacyX: -36, legacyY: -90 });
    await expect.poll(() => viewport(page)).toEqual({ x: a.x - 12, y: a.y - 30, zoom: a.zoom });

    await wheel(page, { dy: 5, legacyY: -15, ctrl: true });
    await expect.poll(async () => (await viewport(page)).zoom).toBeLessThan(a.zoom);
  });

  test('a mouse wheel still zooms', async ({ page, rack }) => {
    await spawnMono(page);
    const a = await viewport(page);
    // A slow notch from a mouse on a Mac, the closest any wheel gets to a trackpad.
    await wheel(page, { dy: 4.000244140625, legacyY: -12 });
    await expect.poll(async () => (await viewport(page)).zoom).toBeLessThan(a.zoom);

    // And a real one, through the browser's own input path.
    const b = await viewport(page);
    const pane = (await page.locator('.svelte-flow__pane').boundingBox())!;
    await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height - 20);
    await page.mouse.wheel(0, 100);
    await expect.poll(async () => (await viewport(page)).zoom).toBeLessThan(b.zoom);
  });

  test('a control that takes the wheel keeps the canvas still', async ({ page, rack }) => {
    await spawnMono(page);
    const a = await viewport(page);
    const after = await page.evaluate(() => {
      const child = document.createElement('div');
      document.querySelector('.svelte-flow__pane')!.appendChild(child);
      const flow = (window as unknown as { __flow: { getViewport: () => unknown } }).__flow;
      const send = (deltaY: number, legacy: number) => {
        const ev = new WheelEvent('wheel', { deltaY, bubbles: true, cancelable: true });
        Object.defineProperty(ev, 'wheelDeltaY', { value: legacy });
        child.dispatchEvent(ev);
        return flow.getViewport();
      };
      const take = (e: Event) => e.preventDefault();
      child.addEventListener('wheel', take);
      const taken = { trackpad: send(30, -90), wheel: send(100, -120) };
      child.removeEventListener('wheel', take);
      // Control: the same element, not taking the wheel, does move the canvas.
      const free = send(100, -120);
      child.remove();
      return { taken, free };
    });
    expect(after.taken).toEqual({ trackpad: a, wheel: a });
    expect(after.free).not.toEqual(a);
  });
});
