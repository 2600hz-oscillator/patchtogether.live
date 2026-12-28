// The top bar's own controls: add a module, play and stop, the tempo, and the
// chip that says whether this browser is keeping the rack.
import { test, expect, type Page } from '@playwright/test';
import { BOOT_MS } from '../_helpers/boot-budget';
import { fileMenuClick } from './_fixtures';

type Node = { id: string; type: string; position: { x: number; y: number }; params?: Record<string, number>; data?: { channel?: number } };
type W = {
  __patch: { nodes: Record<string, Node | undefined>; edges: Record<string, unknown> };
  __ydoc: { transact: (fn: () => void) => void };
  __flow: {
    flowToScreenPosition: (p: { x: number; y: number }) => { x: number; y: number };
    setViewport: (vp: { x: number; y: number; zoom: number }) => void;
  };
};
const CLOCK = 'pinned-timelorde';

async function boot(page: Page, url = '/rack'): Promise<void> {
  await page.goto(url);
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  if (!url.includes('seed=none')) {
    await page.waitForFunction(
      (id) => !!(globalThis as unknown as W).__patch?.nodes[id],
      CLOCK,
      { timeout: BOOT_MS },
    );
  }
}

const running = (page: Page) =>
  page.evaluate((id) => (globalThis as unknown as W).__patch.nodes[id]?.params?.running ?? 1, CLOCK);
const nodesOf = (page: Page, type: string) =>
  page.evaluate(
    (t) => Object.values((globalThis as unknown as W).__patch.nodes).filter((n) => n?.type === t).map((n) => ({ ...n!, position: { ...n!.position } })),
    type,
  );
const search = (page: Page) => page.getByRole('dialog', { name: 'Add module' }).locator('input');

async function addByName(page: Page, name: string): Promise<void> {
  await search(page).fill(name);
  await page.keyboard.press('Enter');
  await expect(search(page)).toHaveCount(0);
}

test.describe('add module', () => {
  test('the button and `a` both open the menu, and `a` does not type into it', async ({ page }) => {
    await boot(page);
    await page.getByTestId('workflow-add-module').click();
    await expect(search(page)).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(search(page)).toHaveCount(0);

    await page.keyboard.press('a');
    await expect(search(page)).toBeFocused();
    await expect(search(page)).toHaveValue('');
  });

  test('on open canvas, modules land mid-view and side by side, not in a pile', async ({ page }) => {
    await boot(page, '/rack?seed=none');
    for (let i = 0; i < 2; i++) {
      await page.getByTestId('workflow-add-module').click();
      await addByName(page, 'reverb');
    }
    const [a, b] = await nodesOf(page, 'reverb');
    expect(a && b, 'two modules').toBeTruthy();

    const boxOf = async (id: string) => (await page.locator(`.svelte-flow__node[data-id="${id}"]`).boundingBox())!;
    const [ba, bb] = [await boxOf(a!.id), await boxOf(b!.id)];
    const pane = (await page.locator('div.flow').boundingBox())!;
    const first = [ba, bb].map((r) => Math.hypot(r.x + r.width / 2 - (pane.x + pane.width / 2), r.y + r.height / 2 - (pane.y + pane.height / 2)));
    expect(Math.min(...first), 'one of them sits on the middle of the view').toBeLessThanOrEqual(2);
    const overlap = ba.x < bb.x + bb.width - 1 && bb.x < ba.x + ba.width - 1 && ba.y < bb.y + bb.height - 1 && bb.y < ba.y + ba.height - 1;
    expect(overlap, 'the second one found a gap').toBe(false);
  });

  test('with a lane in the middle of the view, the module joins that lane', async ({ page }) => {
    await boot(page);
    // Lane 3, by its own key. Pressed until it takes: the rack frames its own
    // view once while loading, and that can land after an early press.
    await expect(async () => {
      await page.keyboard.press('3');
      await expect.poll(() => page.evaluate(() => {
        const f = document.querySelector('div.flow')!.getBoundingClientRect();
        const lane = document.querySelector('[data-testid="channel-column-label-3"]')!.getBoundingClientRect();
        return Math.abs(lane.left + lane.width / 2 - (f.left + f.width / 2));
      }), { timeout: 2_000 }).toBeLessThan(3);
    }).toPass({ timeout: BOOT_MS });
    await page.keyboard.press('a');
    await addByName(page, 'reverb');
    await expect.poll(async () => (await nodesOf(page, 'reverb'))[0]?.data?.channel).toBe(3);
  });
});

test.describe('play, stop and tempo', () => {
  test('the button stops and plays the rack, and the clip player agrees', async ({ page }) => {
    await boot(page);
    const btn = page.getByTestId('workflow-transport');
    await expect(btn).toHaveAttribute('data-running', 'true');
    await btn.click();
    await expect.poll(() => running(page)).toBe(0);
    await expect(btn).toHaveAttribute('data-running', 'false');

    // The other way round: the clip player's own button moves this one.
    await page.keyboard.press('c');
    const clip = page.getByTestId('clipplayer-transport-pinned-clipplayer').first();
    await clip.click();
    await expect.poll(() => running(page)).toBe(1);
    await expect(btn).toHaveAttribute('data-running', 'true');
  });

  test('Space plays and stops, including right after a button was clicked', async ({ page }) => {
    await boot(page);
    await page.keyboard.press('Space');
    await expect.poll(() => running(page)).toBe(0);
    await page.keyboard.press('Space');
    await expect.poll(() => running(page)).toBe(1);

    // A focused plain button must not be pressed by the same Space.
    const file = page.getByTestId('workflow-file-trigger');
    await file.focus();
    await page.keyboard.press('Space');
    await expect.poll(() => running(page)).toBe(0);
    await expect(file).toHaveAttribute('aria-expanded', 'false');
  });

  test('Space types a space in a text box and leaves the rack alone', async ({ page }) => {
    await boot(page);
    await page.keyboard.press('a');
    await search(page).pressSequentially('kick drum');
    await expect(search(page)).toHaveValue('kick drum');
    expect(await running(page)).toBe(1);
  });

  test('shows the tempo, and EXT while something else is clocking the rack', async ({ page }) => {
    await boot(page);
    const tempo = page.getByTestId('workflow-topbar-tempo');
    await expect(tempo).toHaveText('120');
    await page.evaluate((id) => {
      const w = globalThis as unknown as W;
      w.__ydoc.transact(() => { w.__patch.nodes[id]!.params!.bpm = 97; });
    }, CLOCK);
    await expect(tempo).toHaveText('97');
    await page.evaluate((id) => {
      const w = globalThis as unknown as W;
      w.__ydoc.transact(() => {
        w.__patch.edges['e-ext'] = {
          id: 'e-ext',
          source: { nodeId: 'pinned-midiclock', portId: 'clock' },
          target: { nodeId: id, portId: 'clock' },
          sourceType: 'gate', targetType: 'gate',
        };
      });
    }, CLOCK);
    await expect(tempo).toHaveText('EXT');
    // Play and stop can still be read, and still work.
    const btn = page.getByTestId('workflow-transport');
    await expect(btn).toHaveAttribute('data-running', 'true');
    await btn.click();
    await expect(btn).toHaveAttribute('data-running', 'false');
  });
});

test.describe('while a question or a dialog is up', () => {
  test('the top bar cannot be reached, its keys do nothing, and Space presses Cancel', async ({ page }) => {
    await boot(page);
    await page.keyboard.press('a');
    await addByName(page, 'reverb'); // so there is something to ask about
    await fileMenuClick(page, 'workflow-file-new-rack');
    const cancel = page.getByTestId('rack-dialog-cancel');
    await expect(cancel).toBeFocused();

    const reachable = await page.evaluate(() =>
      ['workflow-add-module', 'workflow-transport'].filter((id) => {
        const el = document.querySelector(`[data-testid="${id}"]`)!;
        const r = el.getBoundingClientRect();
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
      }),
    );
    expect(reachable, 'top bar buttons under the question').toEqual([]);

    await page.keyboard.press('a');
    await page.keyboard.press('c');
    await page.keyboard.press('Space');
    await expect(page.getByTestId('rack-dialog')).toHaveCount(0);
    await expect(search(page)).toHaveCount(0);
    await expect(page.getByTestId('clipplayer-transport-pinned-clipplayer')).toHaveCount(0);
    expect(await running(page)).toBe(1);

    // And the keys are back once it has gone.
    await page.keyboard.press('Space');
    await expect.poll(() => running(page)).toBe(0);
  });

  test('Space closes the wiring key from its own button and leaves the rack playing', async ({ page }) => {
    await boot(page);
    await page.keyboard.press('k');
    await expect(page.getByTestId('wiring-key-close')).toBeFocused();
    await page.keyboard.press('Space');
    await expect(page.getByTestId('wiring-key')).toHaveCount(0);
    expect(await running(page)).toBe(1);
  });

  test('Backspace in the add menu edits the search and does not delete the selected module', async ({ page }) => {
    await boot(page, '/rack?seed=none');
    await page.keyboard.press('a');
    await addByName(page, 'reverb');
    const [added] = await nodesOf(page, 'reverb');
    const node = page.locator(`.svelte-flow__node[data-id="${added!.id}"]`);
    await node.click({ position: { x: 20, y: 10 } });
    await expect(node).toHaveClass(/selected/);
    await page.keyboard.press('a');
    await search(page).pressSequentially('vca');
    await page.keyboard.press('Backspace');
    await expect(search(page)).toHaveValue('vc');
    expect((await nodesOf(page, 'reverb')).length).toBe(1);
  });
});

test.describe('is it saved?', () => {
  const chip = (page: Page) => page.getByTestId('workflow-save-chip');
  // Test runs normally have no saved copy (see routes/rack); these ask for one.
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      (window as unknown as { __ptScratchReplica?: boolean }).__ptScratchReplica = true;
    });
  });

  test('says so when this browser keeps a copy, and the bar is no taller for it', async ({ page }) => {
    await boot(page);
    await expect(chip(page)).toHaveText('Saved in this browser');
    for (const width of [1280, 1200, 1024, 860, 830, 740]) {
      await page.setViewportSize({ width, height: 720 });
      const [withChip, without, over] = await page.evaluate(() => {
        const bar = document.querySelector('[data-testid="workflow-topbar"]') as HTMLElement;
        const el = document.querySelector('[data-testid="workflow-save-chip"]') as HTMLElement;
        const a = bar.getBoundingClientRect().height;
        el.style.display = 'none';
        const b = bar.getBoundingClientRect().height;
        el.style.display = '';
        return [a, b, bar.scrollWidth - bar.clientWidth];
      });
      expect(withChip, `${width}px wide`).toBe(without);
      expect(withChip, `one row at ${width}px wide`).toBe(41);
      expect(over, `nothing past the edge at ${width}px wide`).toBeLessThanOrEqual(0);
    }
  });

  test('says it is not saved when the browser blocks the database', async ({ page }) => {
    await page.addInitScript(() => {
      IDBFactory.prototype.open = () => { throw new DOMException('denied', 'SecurityError'); };
    });
    await boot(page);
    await expect(chip(page)).toHaveText('Not saved: storage is blocked', { timeout: BOOT_MS });
  });

  test('says it is not saved when the rack could not be found again after a refresh', async ({ page }) => {
    // The database works, but the rack's id cannot be remembered.
    await page.addInitScript(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (k: string, v: string) {
        if (k === 'pt:local-scratch-id') throw new DOMException('denied', 'QuotaExceededError');
        set.call(this, k, v);
      };
    });
    await boot(page);
    await expect(chip(page)).toHaveText('Not saved: storage is blocked', { timeout: BOOT_MS });
  });
});
