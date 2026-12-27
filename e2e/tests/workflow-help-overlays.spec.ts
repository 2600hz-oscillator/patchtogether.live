// e2e/tests/workflow-help-overlays.spec.ts
//
// The rack's two help overlays (owner 2026-12-19):
//
//   "lets have a 'k' hotkey to open "default wiring key" which shows how clip
//    player, mixmsters, synesthesia, recorderbox are wired together."
//   "also 't' for a tutorial that also opens as an overlay"
//
// What the unit tests cannot see, and this can: that the keys reach the
// overlays through the rack's real key handler, that the wiring key's seven
// solid lines are the seven cables a new rack really has, that the tutorial
// card leaves the rack usable underneath, and that the tutorial opens by
// itself for a first visit and only then.

import { test, expect, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { applyCpuThrottle } from '../_helpers/cpu-throttle';
import { SYNC_BUDGET_MS } from './_collab-helpers';

// ── PER-FILE BOUND, NOT A BUDGET RAISE ──────────────────────────────────────
//
// On this file's first CI run one test went `timedOut -> passed`: 30 s gone
// inside plain actions (`mouse.move`, then `boundingBox`), on a shard whose
// page reported a 417 ms main-thread tick. Nothing was wrong on the page (the
// snapshot at the timeout shows the state the test was about to assert); every
// action completed and each one cost seconds. None of these tests claims a
// duration, and their actions carry no timeout of their own, so the test
// budget is the only bound. This is the suite's shared bound for that case
// (see boot-budget.ts): 30 s on a dev box, 90 s on CI.
//
// The cost was cut too, which is the real fix: the test that timed out adds
// its module with one right-click and a typed name instead of three menu
// clicks, and drags in 6 moves, not 16.
test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });
import { DEFAULT_CABLES } from '../../packages/web/src/lib/ui/help/wiring-key';

const CLIP_ID = 'pinned-clipplayer';
/** Pointer moves in a drag. Enough for the canvas to see a drag and not a
 *  click, and no more: each one is a round trip to the page. */
const DRAG_STEPS = 6;
const SEEN_KEY = 'pt.tutorial.seen';

const wiring = (page: Page) => page.getByTestId('wiring-key');
const tutorial = (page: Page) => page.getByTestId('tutorial-card');
const clipPane = (page: Page) =>
  page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP_ID}"]`);

async function waitForRack(page: Page): Promise<void> {
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await page.waitForFunction(
    (ids) => {
      const w = globalThis as unknown as { __patch?: { nodes: Record<string, unknown> } };
      return !!w.__patch && ids.every((id) => !!w.__patch!.nodes[id]);
    },
    ['pinned-mixmstrs', CLIP_ID, 'workflow-synesthesia', 'workflow-recorderbox', 'workflow-videoOut'],
    { timeout: BOOT_MS },
  );
}
async function gotoRack(page: Page): Promise<void> {
  // E2E_CPU_THROTTLE=8 (with E2E_SWIFTSHADER=1) stands in for a starved CI
  // shard on a dev box. A no-op otherwise.
  await applyCpuThrottle(page);
  await page.goto('/rack');
  await waitForRack(page);
}

test.describe('K: the default wiring key', () => {
  test('opens over the rack on K, and K, Esc, the close button or a click outside closes it', async ({ page }) => {
    await gotoRack(page);
    await expect(wiring(page)).toHaveCount(0);

    await page.keyboard.press('k');
    await expect(wiring(page)).toBeVisible();
    await expect(wiring(page)).toHaveAttribute('role', 'dialog');
    await expect(wiring(page).getByRole('heading', { name: 'Default wiring' })).toBeVisible();
    // The four things the owner named.
    for (const name of ['CLIP PLAYER', 'MIXMSTRS', 'SYNESTHESIA', 'RECORDERBOX'])
      await expect(wiring(page).getByText(name, { exact: true })).toBeVisible();
    // It is a picture you look at: it fits the window, nothing scrolls.
    const box = await wiring(page).boundingBox();
    const view = page.viewportSize()!;
    expect(box!.x).toBeGreaterThanOrEqual(0);
    expect(box!.y).toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width).toBeLessThanOrEqual(view.width);
    expect(box!.y + box!.height).toBeLessThanOrEqual(view.height);

    await page.keyboard.press('k');
    await expect(wiring(page)).toHaveCount(0);

    await page.keyboard.press('k');
    await page.keyboard.press('Escape');
    await expect(wiring(page)).toHaveCount(0);

    await page.keyboard.press('k');
    await page.getByTestId('wiring-key-close').click();
    await expect(wiring(page)).toHaveCount(0);

    await page.keyboard.press('k');
    await page.getByTestId('wiring-key-scrim').click({ position: { x: 6, y: 6 } });
    await expect(wiring(page)).toHaveCount(0);
  });

  // The key's solid lines are drawn from DEFAULT_CABLES. This is the check
  // that the list is true: a new rack has exactly these cables, no more and
  // no fewer. If the default wiring ever changes, this fails and the key is
  // corrected with it.
  test('its solid lines are exactly the cables a new rack starts with', async ({ page }) => {
    await gotoRack(page);
    const want = DEFAULT_CABLES.map((c) => `${c.from.type}.${c.from.port} > ${c.to.type}.${c.to.port}`).sort();
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const w = globalThis as unknown as {
              __patch: {
                nodes: Record<string, { type: string }>;
                edges: Record<string, { source: { nodeId: string; portId: string }; target: { nodeId: string; portId: string } }>;
              };
            };
            const type = (id: string) => w.__patch.nodes[id]?.type ?? `?${id}`;
            return Object.values(w.__patch.edges)
              .map((e) => `${type(e.source.nodeId)}.${e.source.portId} > ${type(e.target.nodeId)}.${e.target.portId}`)
              .sort();
          }),
        { timeout: BOOT_MS },
      )
      .toEqual(want);
  });

  test('Esc closes the wiring key before it closes the dock', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('c');
    await expect(clipPane(page)).toBeVisible();
    await page.keyboard.press('k');
    await expect(wiring(page)).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(wiring(page)).toHaveCount(0);
    await expect(clipPane(page), 'one press closed one thing').toBeVisible();

    await page.keyboard.press('Escape');
    await expect(clipPane(page)).toHaveCount(0);
  });
});

test.describe('T: the tutorial', () => {
  test('opens as a card, steps with the buttons and the arrows, and T brings back the slide it was left on', async ({ page }) => {
    await gotoRack(page);
    await expect(tutorial(page)).toHaveCount(0);

    await page.keyboard.press('t');
    await expect(tutorial(page)).toBeVisible();
    await expect(page.getByTestId('tutorial-count')).toHaveText('1 / 13');
    await expect(page.getByTestId('tutorial-title')).toHaveText('Make a beat');
    await expect(page.getByTestId('tutorial-back')).toBeDisabled();

    await page.getByTestId('tutorial-next').click();
    await expect(tutorial(page)).toHaveAttribute('data-slide', 'voice');
    // Focus is on the card's own button now, and the arrows still move it.
    await page.keyboard.press('ArrowRight');
    await expect(tutorial(page)).toHaveAttribute('data-slide', 'kinds');
    await page.keyboard.press('ArrowLeft');
    await expect(tutorial(page)).toHaveAttribute('data-slide', 'voice');
    await page.getByTestId('tutorial-back').click();
    await expect(tutorial(page)).toHaveAttribute('data-slide', 'intro');

    // To the end: the last slide is the owner's, and its button closes.
    for (let i = 0; i < 12; i++) await page.getByTestId('tutorial-next').click();
    await expect(page.getByTestId('tutorial-count')).toHaveText('13 / 13');
    await expect(page.getByTestId('tutorial-title')).toHaveText('Now jam with friends');
    await expect(page.getByTestId('tutorial-next')).toHaveText('Done');

    await page.getByTestId('tutorial-back').click();
    await page.keyboard.press('t');
    await expect(tutorial(page)).toHaveCount(0);
    await page.keyboard.press('t');
    await expect(page.getByTestId('tutorial-count'), 'the slide it was left on').toHaveText('12 / 13');

    await page.getByTestId('tutorial-close').click();
    await expect(tutorial(page)).toHaveCount(0);
  });

  // The card must not be a wall: every step of the tutorial is done in the
  // rack while the card is up.
  test('the rack stays usable under the card, and typing T into a field does not close it', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('t');
    await expect(tutorial(page)).toBeVisible();

    // A hotkey still works with the card open…
    await page.keyboard.press('c');
    await expect(clipPane(page)).toBeVisible();
    // …and so does a click on the rack: a pad is pressed and takes the selection.
    await clipPane(page).getByTestId('clipplayer-pad-1').click();
    await expect(clipPane(page).locator('[data-testid^="clipplayer-selected-"]')).toHaveAttribute(
      'data-selected-clip',
      '1',
    );
    await expect(tutorial(page)).toBeVisible();

    // Typing in a field is typing. The right-click menu's search box takes the
    // letters; neither overlay moves.
    await page.locator('.svelte-flow__pane:visible').first().click({ button: 'right', position: { x: 500, y: 90 } });
    const search = page.getByPlaceholder('Add module… (type to filter, Enter to add)');
    await expect(search).toBeVisible();
    await search.pressSequentially('kit');
    await expect(search).toHaveValue('kit');
    await expect(tutorial(page)).toBeVisible();
    await expect(wiring(page)).toHaveCount(0);
  });

  test('the card can be dragged out of the way by its top strip, and stays on screen', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('t');
    const before = (await tutorial(page).boundingBox())!;
    const handle = (await page.getByTestId('tutorial-handle').boundingBox())!;
    const from = { x: handle.x + 60, y: handle.y + handle.height / 2 };

    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(from.x - 150, from.y - 80, { steps: 6 });
    await page.mouse.move(from.x - 300, from.y - 160, { steps: 6 });
    await page.mouse.up();
    const moved = (await tutorial(page).boundingBox())!;
    expect(Math.round(before.x - moved.x)).toBe(300);
    expect(Math.round(before.y - moved.y)).toBe(160);

    // Thrown at a corner it stops at the edge instead of leaving the window.
    const h2 = (await page.getByTestId('tutorial-handle').boundingBox())!;
    await page.mouse.move(h2.x + 60, h2.y + h2.height / 2);
    await page.mouse.down();
    await page.mouse.move(-400, -400, { steps: 8 });
    await page.mouse.up();
    const pinned = (await tutorial(page).boundingBox())!;
    expect(pinned.x).toBe(0);
    expect(pinned.y).toBe(0);
  });

  // Two slides end with "press patch" in the patch bay, which is a wide panel
  // in the middle of the window. The full card sat on its bottom right corner,
  // on that button. While the patch bay is up the card is words only, in the
  // strip to the left of it. This runs at the default 1280×720, a small laptop;
  // tutorial-walkthrough.spec.ts checks the same thing at 1440×900, with the
  // tutorial's own modules.
  test('the card shrinks and steps aside for the patch bay, then comes back', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('t');
    const full = (await tutorial(page).boundingBox())!;
    await expect(tutorial(page)).not.toHaveAttribute('data-compact', 'true');

    // Add Lines above output1 and drop it on output1, as slides 10 and 11 say.
    //
    // KEPT CHEAP, because of what this cost on CI. With a video module on the
    // canvas the software renderer keeps the page's main thread busy enough
    // that ONE mouse move of a drag takes over a second (measured on this
    // test's first CI run: 16 moves, 22 s). So Lines is added through the
    // menu's search box (one right-click, five keys, Enter) instead of three
    // menu clicks, and the drag is DRAG_STEPS moves. It has to be a video
    // module: dropping one lane instrument on another moves it between lanes
    // and opens nothing.
    const screen = page.locator('.svelte-flow__node[data-id="workflow-videoOut"]');
    const s = (await screen.boundingBox())!;
    await page.mouse.click(s.x + s.width / 2, s.y - 90, { button: 'right' });
    const search = page.getByPlaceholder('Add module… (type to filter, Enter to add)');
    await expect(search).toBeFocused();
    await page.keyboard.type('lines');
    await expect(page.locator('[data-testid^="palette-item-"]').first()).toHaveAttribute(
      'data-testid',
      'palette-item-lines',
    );
    await page.keyboard.press('Enter');
    await expect(search).toHaveCount(0);
    const linesId = await page.waitForFunction(() => {
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { id: string; type: string }> } };
      return Object.values(w.__patch.nodes).find((n) => n.type === 'lines')?.id ?? null;
    });
    const grip = page.locator(`.svelte-flow__node[data-id="${await linesId.jsonValue()}"] .tile-kind`).first();
    await expect(grip).toBeVisible();
    const g = (await grip.boundingBox())!;
    const to = (await screen.boundingBox())!;
    const from = { x: g.x + g.width / 2, y: g.y + g.height / 2 };
    const dest = { x: to.x + to.width / 2, y: to.y + to.height / 2 };
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= DRAG_STEPS; i++)
      await page.mouse.move(
        from.x + ((dest.x - from.x) * i) / DRAG_STEPS,
        from.y + ((dest.y - from.y) * i) / DRAG_STEPS,
      );
    await page.mouse.up();
    const bay = page.getByTestId('drop-patch-modal');
    await expect(bay).toBeVisible();

    await expect(tutorial(page)).toHaveAttribute('data-compact', 'true');
    const c = (await tutorial(page).boundingBox())!;
    const b = (await bay.boundingBox())!;
    const overlap = c.x < b.x + b.width && c.x + c.width > b.x && c.y < b.y + b.height && c.y + c.height > b.y;
    expect(overlap, `card ${JSON.stringify(c)} is clear of the patch bay ${JSON.stringify(b)}`).toBe(false);
    // Still the tutorial: its words and its buttons are there.
    await expect(page.getByTestId('tutorial-title')).toBeVisible();
    await expect(page.getByTestId('tutorial-next')).toBeVisible();
    expect(c.width).toBeGreaterThanOrEqual(190);

    // Esc closes the patch bay and nothing else (it used to put the card away
    // with the same press), and the card is its full self, where it was.
    await page.keyboard.press('Escape');
    await expect(bay).toHaveCount(0);
    await expect(tutorial(page)).not.toHaveAttribute('data-compact', 'true');
    const back = (await tutorial(page).boundingBox())!;
    expect(Math.round(back.x)).toBe(Math.round(full.x));
    expect(Math.round(back.width)).toBe(Math.round(full.width));
  });

  test('Esc hides the tutorial before it closes the dock', async ({ page }) => {
    await gotoRack(page);
    await page.keyboard.press('c');
    await page.keyboard.press('t');
    await expect(tutorial(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(tutorial(page)).toHaveCount(0);
    await expect(clipPane(page)).toBeVisible();
  });
});

// A test browser reports itself as automated, and the app leaves automated
// browsers alone (every test starts as a first-time visitor, and a card over
// the rack in each of them would be testing the tutorial instead of the rack).
// These tests are about the rule itself, so they tell the page a person is
// driving. That is the real code path a first-time visitor takes.
test.describe('the tutorial opens by itself, once, for a first visit to your own rack', () => {
  const asAPerson = (page: Page) =>
    page.addInitScript(() => {
      Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
    });

  test('first visit: it is open on slide 1; second visit: it is not', async ({ page }) => {
    await asAPerson(page);
    await gotoRack(page);
    await expect(tutorial(page)).toBeVisible();
    await expect(page.getByTestId('tutorial-count')).toHaveText('1 / 13');
    expect(await page.evaluate((k) => localStorage.getItem(k), SEEN_KEY)).toBe('1');

    await page.reload();
    await waitForRack(page);
    await expect(tutorial(page)).toHaveCount(0);
    // It has not gone anywhere: T still opens it.
    await page.keyboard.press('t');
    await expect(tutorial(page)).toBeVisible();
  });

  // Someone who follows a friend's link came to play, not to be taught. And
  // the visit must not use up their one automatic showing: their own rack,
  // later, still gets it.
  test('a share link never opens it, and does not use up the first showing', async ({ page, browser }) => {
    // The owner makes a shared rack the way a person does: File.. → Share rack…
    await gotoRack(page);
    await page.getByTestId('workflow-file-trigger').click();
    await page.getByTestId('workflow-file-share').click();
    await page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
    await expect(page.getByTestId('role-badge')).toHaveAttribute('data-role', 'collaborator', {
      timeout: SYNC_BUDGET_MS,
    });

    // A friend, in a browser that has never been here.
    const ctx = await browser.newContext();
    try {
      const guest = await ctx.newPage();
      await asAPerson(guest);
      await guest.goto(page.url());
      await expect(guest.getByTestId('role-badge')).toHaveAttribute('data-role', 'collaborator', {
        timeout: SYNC_BUDGET_MS,
      });
      await expect(guest.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
      await expect(tutorial(guest)).toHaveCount(0);
      expect(await guest.evaluate((k) => localStorage.getItem(k), SEEN_KEY)).toBeNull();
      // T still works there if they want it.
      await guest.keyboard.press('t');
      await expect(tutorial(guest)).toBeVisible();

      // The same browser on a rack of its own: now it opens. (This is also the
      // proof that the guest really counted as a person above.)
      await gotoRack(guest);
      await expect(tutorial(guest)).toBeVisible();
      await expect(guest.getByTestId('tutorial-count')).toHaveText('1 / 13');
    } finally {
      await ctx.close();
    }
  });

  test('a test browser that does not say otherwise is left alone', async ({ page }) => {
    await gotoRack(page);
    await expect(tutorial(page)).toHaveCount(0);
    expect(await page.evaluate((k) => localStorage.getItem(k), SEEN_KEY)).toBeNull();
  });
});
