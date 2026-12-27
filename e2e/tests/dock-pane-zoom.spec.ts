// ZOOM ON EVERY DOCK PANE.
//
// Owner request, 2026-12-21: "we should keep the scaling option for mixmisters
// -- but could we also apply that to ALL modules in the dock". Every pane has
// a zoom (50%–150% in 25% steps; the number resets), and Cmd/Ctrl+wheel over
// the pane steps it. The owner's rulings that this file pins:
//
//   ruling 3 — a pane remembers its zoom per module, per rack, on this
//              computer only. Never synced.
//   ruling 5 — DOOM's pane gets no zoom buttons for now.
//   compact  — (2026-12-21, after the first build made 89 of 194 panes wider)
//              only a small `100%` shows in the title bar; pointing at it
//              brings out − and +. The goal: no pane wider than it was before
//              zoom existed.
//
// ── THE COMPACT CONTROL, AND WHAT EVERY TEST HERE DOES ABOUT IT ─────────────
// − and + are HIDDEN until the number is pointed at, reached with the keyboard
// or tapped. So no test here may click − or + cold: `setZoom` points at the
// number first, the way a person does, and waits for the two to come out. A
// test that clicked a hidden button through `force` or by script would pass on
// a control nobody can use. And a click on one of them is always preceded by
// an assertion that it is showing: an unasserted `click()` on a hidden button
// waits out the whole test budget before it says anything.
//
// "No pane wider" is asserted, not assumed: a pane whose TITLE BAR is its
// widest part is measured with the control and with the control taken out of
// the page, and the two must match to the pixel. The same measurement is then
// shown a control that DOES take room (the first build's layout) and must see
// the pane grow, so it cannot be a ruler that reads the same for everything.
//
// ── WHAT A ZOOMED PANE CAN GET WRONG, AND WHY EVERY TEST HERE DRAGS ─────────
// The zoom is a CSS transform on the pane's content. A pointer event reports
// SCREEN pixels (after the transform); `offsetWidth`, `scrollTop`, an inline
// `style.width` are LAYOUT pixels (before it). At 100% the two are the same
// number, which is how code that adds one to the other gets written. So the
// failure is never "the control is missing" — it is "the corner outruns the
// pointer at 125% and lags it at 75%". A presence check cannot see that, and
// neither can `locator.click()` on a DOM element (the browser hit-tests
// through the transform for free). Every surface test below therefore moves
// the REAL mouse by a known number of screen pixels at 75% and at 125% and
// asserts the EFFECT: how far the value, the box or the group actually moved.
//
// The surfaces, and why these ones:
//   knob            — the commonest control on any face
//   fader           — the mixer's own, the module the request is about
//   clip player     — a pad (open a clip), the note grid (write a note where
//                     the pointer is) and the roll's opening scroll position,
//                     which was WRONG under zoom until this change
//   monitor corner  — the resize handle of a video monitor: WRONG until this
//                     change (eight modules share the code; one is driven)
//   control surface — dragging a group across the board: WRONG until this change
//   full editors    — the two full-window editors opened from a pane: WRONG
//                     until this change (they opened squeezed inside the pane)
//
// ⚠ POSITIVE CONTROL, MEASURED 2026-12-21. Each of the four fixes was taken
// back out (one line each) and the four tests that cover them were run; all
// four went red at 75%, the first zoom they try, with the number the defect
// predicts, and green again with the fixes restored:
//   monitor corner  — "the picture grew 60.0px wide for a 80px drag"
//   control surface — "the group moved 45.0px across for a 60px drag"
//   clip player     — "the root row … 1.17 vs 0.67 of the way down" (off the
//                     bottom of the roll)
//   full editors    — MAPPY's editor did not cover the window
// A test stops at its first failure, so 125% was not separately observed
// red; it is the same line of code with the ratio the other way.
// The knob and fader tests were NOT positive-controlled: there was no defect
// to put back (both were already correct), so they are regression pins.
//
// DOOM is opened in exactly one test, for exactly one claim: its pane has no
// zoom. Nothing here waits on, plays or measures the game.
//
// What is NOT here, and where it is: the store's side of persistence (an old
// payload with no zoom in it still parses, a deleted module's entry is swept,
// a second rack keeps its own values) is `dock.test.ts` — a second rack needs
// the relay, which this lane does not run. The mixer pane's own inventory is
// `workflow-drawer-face.spec.ts`; how many panes and how they scroll is
// `workflow-dock-occupancy.spec.ts`.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { pressFlipKey } from './_flip-key';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { settle } from '../_helpers/frames';

// Boot + spawn + several zoom steps per test. Derived from the shared boot
// bound, not a flat literal: a bound only costs wall-clock when it is exceeded.
test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS * 2 });

const MIX = 'pinned-mixmstrs';
const CLIP = 'pinned-clipplayer';
/** The zooms every surface is driven at. 100% is measured too, as the
 *  reference the other two are compared against — never a typed number. */
const ZOOMS = [0.75, 1.25] as const;
/** Where a rack keeps its dock state: `DOCK_STORAGE_PREFIX` + the rack's id.
 *  On this lane the rack is the local scratch rack, whose id is minted per
 *  browser and kept under `SCRATCH_ID_KEY`. Both mirrored: an e2e may not
 *  import from `packages/web`. */
const DOCK_PREFIX = 'pt.dock.v2:';
const SCRATCH_ID_KEY = 'pt:local-scratch-id';

const paneFor = (page: Page, id: string): Locator =>
  page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`);
/** The pane's root — carries `data-dock-scale` / `data-dock-zoomable`. */
const viewOf = (page: Page, id: string): Locator => paneFor(page, id).getByTestId('dock-full-view');

async function gotoRack(page: Page): Promise<void> {
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await waitForPinned(page);
}

/** The pinned modules exist (the dock keys only act once they do). Called
 *  again after `spawnPatch`, which clears the rack and lets them re-spawn. */
async function waitForPinned(page: Page): Promise<void> {
  await page.waitForFunction(
    (ids) => {
      const w = globalThis as unknown as {
        __patch?: { nodes: Record<string, { data?: { pinned?: boolean } } | undefined> };
      };
      return !!w.__patch && ids.every((id) => w.__patch!.nodes[id]?.data?.pinned === true);
    },
    [MIX, CLIP],
    { timeout: BOOT_MS },
  );
}

/** Give the canvas keyboard focus without touching a module (the
 *  workflow-drawer-face recipe: a point below the video-zone tile row). */
async function focusCanvas(page: Page): Promise<void> {
  await page.locator('.svelte-flow__pane:visible').first().click({ position: { x: 500, y: 560 } });
}

async function openPane(page: Page, id: string): Promise<Locator> {
  await page.waitForFunction(
    () => typeof (globalThis as unknown as { __openDockFullView?: unknown }).__openDockFullView === 'function',
  );
  await page.evaluate(
    (nodeId) => (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView(nodeId),
    id,
  );
  const pane = paneFor(page, id);
  await expect(pane).toBeVisible({ timeout: BOOT_MS });
  return pane;
}

/** How much bigger than its layout size the pane's content is DRAWN — read off
 *  the content itself, so it is the picture's scale and not the store's opinion. */
const drawnScale = (pane: Locator): Promise<number> =>
  pane
    .locator('.faceplate-body')
    .first()
    .evaluate((el) => {
      const h = el as HTMLElement;
      return h.offsetWidth > 0 ? h.getBoundingClientRect().width / h.offsetWidth : 0;
    });

/** Bring out a pane's − and + the way a mouse does: point at the number. */
async function revealZoomSteps(pane: Locator): Promise<void> {
  await pane.getByTestId('dock-zoom-reset').hover();
  await expect(pane.getByTestId('dock-zoom-in'), 'pointing at the number brings out +').toBeVisible();
  await expect(pane.getByTestId('dock-zoom-out'), 'and −').toBeVisible();
}

/** Step a pane to `target` with its OWN buttons — pointing at the number to
 *  bring them out first — then wait until the content is really drawn at that
 *  size. */
async function setZoom(page: Page, id: string, target: number): Promise<void> {
  const pane = paneFor(page, id);
  const view = viewOf(page, id);
  for (let guard = 0; guard < 8; guard++) {
    const cur = Number(await view.getAttribute('data-dock-scale'));
    if (cur === target) break;
    const up = cur < target;
    await revealZoomSteps(pane);
    await pane.getByTestId(up ? 'dock-zoom-in' : 'dock-zoom-out').click();
    await expect(view).toHaveAttribute('data-dock-scale', String(up ? cur + 0.25 : cur - 0.25));
  }
  await expect(view).toHaveAttribute('data-dock-scale', String(target));
  await expect(pane.getByTestId('dock-zoom-reset')).toHaveText(`${Math.round(target * 100)}%`);
  await expect
    .poll(() => drawnScale(pane), { message: `the content is really drawn at ${target * 100}%` })
    .toBeCloseTo(target, 1);
}

const valueNow = async (control: Locator): Promise<number> => Number(await control.getAttribute('aria-valuenow'));

/** Press at (x, y), move by (dx, dy) SCREEN pixels, release. */
async function dragBy(page: Page, x: number, y: number, dx: number, dy: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await page.mouse.move(x + dx, y + dy, { steps: 4 });
  await page.mouse.up();
}

const centreOf = async (el: Locator): Promise<{ x: number; y: number; w: number; h: number }> => {
  const b = await el.boundingBox();
  if (!b) throw new Error('no box to aim at');
  return { x: b.x + b.width / 2, y: b.y + b.height / 2, w: b.width, h: b.height };
};

/** The canvas viewport — what a wheel that leaked out of the dock would move. */
const flowViewport = (page: Page): Promise<{ x: number; y: number; zoom: number }> =>
  page.evaluate(() => {
    const f = (globalThis as unknown as { __flow: { getViewport: () => { x: number; y: number; zoom: number } } })
      .__flow;
    const v = f.getViewport();
    return { x: Math.round(v.x), y: Math.round(v.y), zoom: +v.zoom.toFixed(4) };
  });

/** Resolve once the element's box has not moved for three frames in a row —
 *  the dock has finished laying out (a pane that is still loading its content
 *  shifts its neighbours, and a pointer aimed before that lands elsewhere). */
const boxAtRest = (el: Locator): Promise<void> =>
  el.evaluate(
    (node) =>
      new Promise<void>((resolve) => {
        let last = '';
        let same = 0;
        const tick = (): void => {
          const r = node.getBoundingClientRect();
          const now = `${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)}`;
          same = now === last ? same + 1 : 0;
          last = now;
          if (same >= 3) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
  );

/** A point inside the pane's content that is on screen and NOT over a knob or
 *  fader. Taken once
 *  the pane has stopped moving. */
async function plainPointIn(pane: Locator): Promise<{ x: number; y: number }> {
  await boxAtRest(pane);
  const at = await pane
    .locator('.faceplate-body')
    .first()
    .evaluate((el) => {
      const r = el.getBoundingClientRect();
      for (let fy = 0.1; fy < 1; fy += 0.1) {
        for (let fx = 0.05; fx < 1; fx += 0.05) {
          const x = r.left + r.width * fx;
          const y = r.top + r.height * fy;
          const hit = document.elementFromPoint(x, y);
          if (!hit || !el.contains(hit)) continue;
          if (hit.closest('.knob-wrap, .fader-wrap, [role="slider"]')) continue;
          return { x, y };
        }
      }
      return null;
    });
  if (!at) throw new Error('no plain point inside the pane to aim the wheel at');
  return at;
}

/** Record every wheel event the page receives: which pane it was over and
 *  whether Ctrl was held. So a test that asserts "this wheel changed nothing"
 *  can first prove the wheel ARRIVED where it was aimed. */
async function recordWheels(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = globalThis as unknown as { __wheels: { pane: string | null; ctrl: boolean }[] };
    w.__wheels = [];
    window.addEventListener(
      'wheel',
      (e) => {
        const pane = (e.target as Element | null)?.closest?.('[data-pane-node]');
        w.__wheels.push({ pane: pane?.getAttribute('data-pane-node') ?? null, ctrl: e.ctrlKey });
      },
      { capture: true, passive: true },
    );
  });
}
const lastWheel = (page: Page): Promise<{ pane: string | null; ctrl: boolean } | undefined> =>
  page.evaluate(() => (globalThis as unknown as { __wheels: { pane: string | null; ctrl: boolean }[] }).__wheels.at(-1));

/** Hold Ctrl and turn the wheel one notch at (x, y). */
async function ctrlWheel(page: Page, x: number, y: number, deltaY: number): Promise<void> {
  await page.mouse.move(x, y);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, deltaY);
  await page.keyboard.up('Control');
  await settle(page);
}

/** The id of the rack this page is showing. */
async function rackId(page: Page): Promise<string> {
  await expect.poll(() => page.evaluate((k) => localStorage.getItem(k), SCRATCH_ID_KEY)).toMatch(/^local-scratch-/);
  return (await page.evaluate((k) => localStorage.getItem(k), SCRATCH_ID_KEY))!;
}

/** The stored pane zooms of ONE rack (by id), as `{ nodeId: scale }` — `{}`
 *  when that rack has stored none. */
const storedZooms = (page: Page, rack: string): Promise<Record<string, number>> =>
  page.evaluate(
    ({ prefix, rack }) => {
      const raw = localStorage.getItem(prefix + rack);
      const parsed = raw ? (JSON.parse(raw) as { paneScales?: Record<string, { scale: number }> }) : null;
      return Object.fromEntries(Object.entries(parsed?.paneScales ?? {}).map(([id, v]) => [id, v.scale]));
    },
    { prefix: DOCK_PREFIX, rack },
  );

test.describe('dock pane zoom — the control itself', () => {
  test('every pane has its zoom, each pane zooms on its own, and the title bar does not scale', async ({ page }) => {
    await gotoRack(page);
    await spawnPatch(page, [
      { id: 'amp', type: 'vca', position: { x: 60, y: 60 } },
      { id: 'env', type: 'adsr', position: { x: 320, y: 60 } },
    ]);
    const amp = await openPane(page, 'amp');
    const env = await openPane(page, 'env');

    for (const pane of [amp, env]) {
      // Only the number shows. − and + are there, and put away.
      await expect(pane.getByTestId('dock-zoom-reset')).toBeVisible();
      await expect(pane.getByTestId('dock-zoom-reset')).toHaveText('100%');
      await expect(pane.getByTestId('dock-zoom-out')).toBeHidden();
      await expect(pane.getByTestId('dock-zoom-in')).toBeHidden();
    }

    const bar = amp.locator('.faceplate-bar');
    const barAt100 = (await bar.boundingBox())!.height;
    const bodyAt100 = (await amp.locator('.faceplate-body').first().boundingBox())!;

    // ONE pane zooms; the one beside it does not.
    await setZoom(page, 'amp', 1.25);
    await expect(viewOf(page, 'env'), 'the other pane keeps its own zoom').toHaveAttribute('data-dock-scale', '1');
    expect(await drawnScale(env), 'and is still drawn at 100%').toBeCloseTo(1, 2);

    // The content grew by the zoom; the title bar it sits under did not.
    const bodyAt125 = (await amp.locator('.faceplate-body').first().boundingBox())!;
    expect(bodyAt125.width / bodyAt100.width, 'the content is 1.25× as wide').toBeCloseTo(1.25, 1);
    expect(bodyAt125.height / bodyAt100.height, 'and 1.25× as tall').toBeCloseTo(1.25, 1);
    expect(
      Math.abs((await bar.boundingBox())!.height - barAt100),
      'the title bar is chrome: it keeps its size at any zoom',
    ).toBeLessThanOrEqual(0.5);

    // The REAR is the same pane turned round, so it is zoomed too.
    await pressFlipKey(page);
    const rear = amp.getByTestId('rear-card');
    await expect(rear).toBeVisible();
    const rearScale = await rear.evaluate((el) => {
      const h = el as HTMLElement;
      return h.getBoundingClientRect().width / h.offsetWidth;
    });
    expect(rearScale, 'the rear card is drawn at the pane zoom').toBeCloseTo(1.25, 1);
    await pressFlipKey(page);
    await expect(rear).toBeHidden();

    // The limits: 50% and 150%, where the button for going further is off.
    await setZoom(page, 'amp', 1.5);
    await revealZoomSteps(amp);
    await expect(amp.getByTestId('dock-zoom-in')).toBeDisabled();
    await setZoom(page, 'amp', 0.5);
    await revealZoomSteps(amp);
    await expect(amp.getByTestId('dock-zoom-out')).toBeDisabled();

    // The number is the way back.
    await amp.getByTestId('dock-zoom-reset').click();
    await expect(viewOf(page, 'amp')).toHaveAttribute('data-dock-scale', '1');
    expect(await drawnScale(amp), 'reset really is 100%').toBeCloseTo(1, 2);
  });

  test('only the number shows: pointing at it, or reaching it with the keyboard, brings out − and +', async ({ page }) => {
    await gotoRack(page);
    await spawnPatch(page, [{ id: 'amp', type: 'vca', position: { x: 60, y: 60 } }]);
    const amp = await openPane(page, 'amp');
    const view = viewOf(page, 'amp');
    const pct = amp.getByTestId('dock-zoom-reset');
    const minus = amp.getByTestId('dock-zoom-out');
    const plus = amp.getByTestId('dock-zoom-in');

    await expect(pct).toBeVisible();
    await expect(minus).toBeHidden();
    await expect(plus).toBeHidden();

    // ── THE POINTER ──
    const pctAtRest = (await pct.boundingBox())!;
    await pct.hover();
    await expect(minus).toBeVisible();
    await expect(plus).toBeVisible();
    // The number did not move out from under the pointer when they came out…
    const pctOut = (await pct.boundingBox())!;
    expect(Math.abs(pctOut.x - pctAtRest.x), 'the number stays where it was').toBeLessThanOrEqual(0.5);
    expect(Math.abs(pctOut.y - pctAtRest.y)).toBeLessThanOrEqual(0.5);
    // …they sit either side of it, − then the number then +, touching it: a
    // pointer going from one to the next never crosses a strip with nothing
    // under it (which is where a hover reveal loses its buttons).
    const minusBox = (await minus.boundingBox())!;
    const plusBox = (await plus.boundingBox())!;
    expect(Math.abs(minusBox.x + minusBox.width - pctOut.x), '− touches the number on its left').toBeLessThanOrEqual(0.5);
    expect(Math.abs(pctOut.x + pctOut.width - plusBox.x), '+ touches the number on its right').toBeLessThanOrEqual(0.5);
    // …and all three are inside the pane, where they can be pressed.
    const paneBox = (await amp.boundingBox())!;
    expect(minusBox.x, '− is inside the pane').toBeGreaterThanOrEqual(paneBox.x);
    expect(plusBox.x + plusBox.width, '+ is inside the pane').toBeLessThanOrEqual(paneBox.x + paneBox.width);
    // They stay out while the pointer is on one of them.
    await plus.hover();
    await expect(minus).toBeVisible();
    // Pointing was only a look: point somewhere else and they are put away.
    const group = amp.getByTestId('dock-zoom');
    const look = await plainPointIn(amp);
    await page.mouse.move(look.x, look.y);
    await expect(minus).toBeHidden();
    await expect(plus).toBeHidden();
    await expect(pct).toBeVisible();
    await expect(group).toHaveAttribute('data-zoom-open', 'false');

    // ⚠ A STEP HOLDS THEM OUT, AND THIS IS THE CASE THAT WENT RED ON CI.
    // Pressing + makes the pane bigger, so the title bar — and this control
    // with it — moves out from under a pointer that has not moved. If − and +
    // were only ever out while hovered they would vanish after every step,
    // and the next step would have to find them again. (The first CI run of
    // this control: click +, the pane grew, the following click on − waited
    // 180 s for a button that had been put away.) So here the pointer is
    // MOVED OFF the control on purpose after the step, and − must still be
    // there to press.
    await pct.hover();
    await expect(plus).toBeVisible();
    await plus.click();
    await expect(view).toHaveAttribute('data-dock-scale', '1.25');
    const off = await plainPointIn(amp);
    await page.mouse.move(off.x, off.y);
    await expect
      .poll(() => group.evaluate((el) => el.matches(':hover')), { message: 'the pointer is no longer on the control' })
      .toBe(false);
    // ⚠ "STILL VISIBLE" IS NOT ENOUGH, AND THIS WAS MEASURED. The control waits
    // 160 ms before putting − and + away, so with the hold taken out of the
    // app a plain `toBeVisible()` here PASSED on a fast machine: the buttons
    // were visible, and on their way out. What a person needs is visible AND
    // staying: no hide in flight on the button (`getAnimations()` is where a
    // pending CSS transition shows). Polled, because the reveal's own short
    // fade may still be finishing.
    const outAndStaying = (button: Locator): Promise<boolean> =>
      button.evaluate((el) => getComputedStyle(el).visibility === 'visible' && el.getAnimations().length === 0);
    await expect
      .poll(() => outAndStaying(minus), { message: 'after a step − stays out, with the pointer somewhere else' })
      .toBe(true);
    await expect.poll(() => outAndStaying(plus), { message: 'and so does +' }).toBe(true);
    await expect(group).toHaveAttribute('data-zoom-open', 'true');
    await minus.click();
    await expect(view).toHaveAttribute('data-dock-scale', '1');
    // A press anywhere else puts them away.
    await amp.locator('.face-name').click();
    await expect(group).toHaveAttribute('data-zoom-open', 'false');
    await expect(minus).toBeHidden();
    await expect(plus).toBeHidden();
    await expect(pct).toBeVisible();

    // ── THE KEYBOARD ──
    // Bare Tab is the rack-flip key in this app, so focus is walked with
    // Shift-Tab, backwards: from the first window button it lands on the
    // number (the two hidden buttons are skipped), which brings them out; the
    // next two Shift-Tabs are + and then −.
    await amp.locator('[data-testid="faceplate-win-ctrls"] > button').first().focus();
    await page.keyboard.press('Shift+Tab');
    await expect(pct).toBeFocused();
    await expect(minus, 'keyboard focus on the number brings out −').toBeVisible();
    await expect(plus, 'and +').toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await expect(plus).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(view).toHaveAttribute('data-dock-scale', '1.25');
    await page.keyboard.press('Shift+Tab');
    await expect(minus).toBeFocused();
    await expect(plus, 'still out while focus is on −').toBeVisible();
    await page.keyboard.press('Enter');
    await expect(view).toHaveAttribute('data-dock-scale', '1');
    // Focus leaves the control and they are put away — a step from the
    // keyboard holds them out too, and this is what lets go.
    await page.keyboard.press('Shift+Tab');
    await expect(group).toHaveAttribute('data-zoom-open', 'false');
    await expect(minus).toBeHidden();
    await expect(plus).toBeHidden();
  });

  test('the zoom control makes no pane wider or taller: a pane measures the same with it and without it', async ({
    page,
  }) => {
    // Panes whose TITLE BAR is their widest part — asserted below, not assumed.
    // They are the ones that grew when the control sat in the title bar's row
    // (+120 px each on CI), because any room a control takes there is added to
    // the pane. A pane whose content is wider than its bar would pass this test
    // whatever the control did.
    const SUBJECTS = [
      { id: 'flt', type: 'filter' },
      { id: 'amp', type: 'vca' },
      { id: 'ill', type: 'illogic' },
    ];
    await gotoRack(page);
    await spawnPatch(
      page,
      SUBJECTS.map((s, i) => ({ id: s.id, type: s.type, position: { x: 60 + i * 260, y: 60 } })),
    );

    const STYLE_ID = 'zoom-width-probe';
    const setProbe = (css: string): Promise<void> =>
      page.evaluate(
        ({ id, css }) => {
          let el = document.getElementById(id) as HTMLStyleElement | null;
          if (!el) {
            el = document.createElement('style');
            el.id = id;
            document.head.appendChild(el);
          }
          el.textContent = css;
        },
        { id: STYLE_ID, css },
      );
    /** The pane's frame and its content, in CSS px, once it has stopped moving. */
    const measure = async (pane: Locator) => {
      await boxAtRest(pane);
      return pane.evaluate((el) => {
        const frame = el.querySelector('.faceplate')!.getBoundingClientRect();
        const body = el.querySelector('.faceplate-body')!.getBoundingClientRect();
        return { w: frame.width, h: frame.height, bodyW: body.width };
      });
    };

    for (const s of SUBJECTS) {
      const pane = await openPane(page, s.id);
      await expect(pane.getByTestId('dock-zoom-reset')).toBeVisible();

      await setProbe('');
      const withControl = await measure(pane);
      // The precondition: the title bar, not the content, sets this pane's
      // width. (The frame has a 1 px border each side.)
      expect(
        withControl.w - withControl.bodyW,
        `${s.type}: its content is as wide as its title bar, so it cannot show a control taking room`,
      ).toBeGreaterThan(3);

      // WITHOUT the control at all — which is the title bar as it was before
      // zoom existed.
      await setProbe('[data-testid="dock-zoom"]{display:none !important}');
      await expect(pane.getByTestId('dock-zoom-reset')).toBeHidden();
      const without = await measure(pane);
      expect(withControl.w, `${s.type}: the pane is ${withControl.w} px wide with the zoom control and ${without.w} px without it`).toBe(without.w);
      expect(withControl.h, `${s.type}: the pane is ${withControl.h} px tall with the zoom control and ${without.h} px without it`).toBe(without.h);

      // POSITIVE CONTROL: put the control IN the title bar's row, where the
      // first build had it, and the same measurement must see the pane grow.
      await setProbe('.dock-card-zoom.pane{position:static !important;transform:none !important}');
      await expect
        .poll(async () => (await measure(pane)).w - without.w, {
          message: `${s.type}: a control that takes room in the title bar must make this pane wider, or this test cannot see one`,
        })
        .toBeGreaterThan(20);

      await setProbe('');
      await expect.poll(async () => (await measure(pane)).w).toBe(withControl.w);
      await pane.getByTestId('faceplate-close').click();
      await expect(pane).toHaveCount(0);
    }
  });

  test('Ctrl+wheel zooms the pane under the pointer — not the canvas, and not when it is over a knob', async ({
    page,
  }) => {
    await gotoRack(page);
    await spawnPatch(page, [{ id: 'env', type: 'adsr', position: { x: 60, y: 60 } }]);
    const pane = await openPane(page, 'env');
    const view = viewOf(page, 'env');

    // POSITIVE CONTROL FOR THE CANVAS HALF: the same gesture over bare canvas
    // DOES move the canvas viewport. Without this leg "the canvas did not
    // move" below could be true because this build never reacts to the
    // gesture at all.
    const paneBox = (await pane.boundingBox())!;
    const bare = { x: Math.min(paneBox.x + paneBox.width + 200, page.viewportSize()!.width - 40), y: 200 };
    const rest = await flowViewport(page);
    await ctrlWheel(page, bare.x, bare.y, -120);
    const moved = await flowViewport(page);
    expect(moved, 'Ctrl+wheel over bare canvas moves the canvas (the instrument can see a leak)').not.toEqual(rest);

    // Over the pane: the PANE zooms, one step per notch, and the canvas stays.
    const at = await plainPointIn(pane);
    const before = await flowViewport(page);
    await ctrlWheel(page, at.x, at.y, -120);
    await expect(view, 'wheel up = zoom in').toHaveAttribute('data-dock-scale', '1.25');
    const again = await plainPointIn(pane);
    await ctrlWheel(page, again.x, again.y, 120);
    await expect(view, 'wheel down = zoom out').toHaveAttribute('data-dock-scale', '1');
    expect(await flowViewport(page), 'the canvas did not move or zoom').toEqual(before);

    // Without Ctrl it is an ordinary scroll: no zoom.
    const plain = await plainPointIn(pane);
    await page.mouse.move(plain.x, plain.y);
    await page.mouse.wheel(0, -120);
    await settle(page);
    await expect(view, 'a plain wheel is not a zoom gesture').toHaveAttribute('data-dock-scale', '1');

    // THE CONTROL GUARD. A FOCUSED knob uses Ctrl+wheel as its fine adjust, so
    // there the gesture belongs to the knob: the value moves, the zoom does not.
    const knob = pane.getByTestId('control-attack');
    await knob.scrollIntoViewIfNeeded();
    await knob.focus();
    const k = await centreOf(knob);
    const valueBefore = await valueNow(knob);
    await ctrlWheel(page, k.x, k.y, -120);
    await expect(view, 'Ctrl+wheel over a focused knob leaves the zoom alone').toHaveAttribute('data-dock-scale', '1');
    await expect
      .poll(() => valueNow(knob), { message: 'and fine-adjusts the knob instead' })
      .not.toBe(valueBefore);

    // Without focus the knob is not in the way: the same gesture zooms the pane
    // and the value stays.
    await knob.blur();
    const valueAfter = await valueNow(knob);
    await ctrlWheel(page, k.x, k.y, -120);
    await expect(view, 'Ctrl+wheel over an unfocused knob zooms the pane').toHaveAttribute('data-dock-scale', '1.25');
    expect(await valueNow(knob), 'and does not turn it').toBe(valueAfter);
  });

  test('a pane remembers its zoom across close and reload — per rack, on this computer only (nothing reaches the shared rack)', async ({
    page,
  }) => {
    await gotoRack(page);
    const rackA = await rackId(page);
    await focusCanvas(page);
    await page.keyboard.press('m');
    const pane = paneFor(page, MIX);
    await expect(pane).toBeVisible();

    /** Everything the rack SHARES about this module. */
    const sharedNode = (): Promise<string> =>
      page.evaluate((id) => {
        const w = globalThis as unknown as { __patch: { nodes: Record<string, unknown> } };
        return JSON.stringify(w.__patch.nodes[id]);
      }, MIX);
    /** The whole saved rack, as text. */
    const savedRack = (): Promise<string> =>
      page.evaluate(() =>
        JSON.stringify((globalThis as unknown as { __persistence: { save: () => unknown } }).__persistence.save()),
      );

    const nodeBefore = await sharedNode();
    await setZoom(page, MIX, 0.75);

    // STORED, on this computer, under this rack's id and this module's id.
    await expect
      .poll(() => storedZooms(page, rackA), { message: "the zoom is in this rack's own localStorage entry" })
      .toEqual({ [MIX]: 0.75 });

    // NOT SHARED (ruling 3). The module's own record is byte-for-byte what it
    // was, and the saved rack does not mention a pane zoom anywhere.
    expect(await sharedNode(), 'zooming wrote nothing to the module').toBe(nodeBefore);
    expect(await savedRack(), 'and nothing to the rack that is saved and synced').not.toContain('paneScales');

    // Closing the pane does not forget it…
    await pane.getByTestId('faceplate-close').click();
    await expect(pane).toHaveCount(0);
    await page.keyboard.press('m');
    await expect(viewOf(page, MIX), 'reopened at the zoom it was closed at').toHaveAttribute('data-dock-scale', '0.75');

    // …and neither does a reload.
    await page.reload();
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
    await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
    await waitForPinned(page);
    expect(await rackId(page), 'a reload is the same rack').toBe(rackA);
    await focusCanvas(page);
    await page.keyboard.press('m');
    await expect(viewOf(page, MIX), 'the zoom survives a reload').toHaveAttribute('data-dock-scale', '0.75');
    await expect(paneFor(page, MIX).getByTestId('dock-zoom-reset')).toHaveText('75%');
    await expect.poll(() => drawnScale(paneFor(page, MIX))).toBeCloseTo(0.75, 1);

    // PER RACK. File → New rack is a different rack with the SAME built-in
    // mixer (same module id). Its pane opens at 100%: the zoom belonged to the
    // other rack, and that rack's entry is still there, untouched.
    await page.getByTestId('workflow-file-trigger').click();
    await expect(page.getByTestId('workflow-file-menu')).toBeVisible();
    await page.getByTestId('workflow-file-new-rack').click();
    await expect
      .poll(() => page.evaluate((k) => localStorage.getItem(k), SCRATCH_ID_KEY), { message: 'a new rack has a new id' })
      .not.toBe(rackA);
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
    await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
    await waitForPinned(page);
    const rackB = await rackId(page);
    await focusCanvas(page);
    await page.keyboard.press('m');
    await expect(viewOf(page, MIX), 'the same mixer in ANOTHER rack starts at 100%').toHaveAttribute(
      'data-dock-scale',
      '1',
    );
    expect(await storedZooms(page, rackA), "the first rack's zoom is still stored").toEqual({ [MIX]: 0.75 });

    // 100% is "nothing to remember": going back to it removes the entry rather
    // than storing a 1, so the list cannot grow with modules that were only
    // looked at.
    await setZoom(page, MIX, 1.25);
    await expect.poll(() => storedZooms(page, rackB)).toEqual({ [MIX]: 1.25 });
    await paneFor(page, MIX).getByTestId('dock-zoom-reset').click();
    await expect(viewOf(page, MIX)).toHaveAttribute('data-dock-scale', '1');
    await expect
      .poll(() => storedZooms(page, rackB), { message: 'back at 100% the module has no stored zoom at all' })
      .toEqual({});
    expect(await storedZooms(page, rackA), 'and none of that touched the first rack').toEqual({ [MIX]: 0.75 });
  });

  test("DOOM's pane has no zoom buttons and ignores the zoom gesture (owner ruling)", async ({ page }) => {
    // ⚠ THE ONLY TEST HERE THAT OPENS DOOM, and it looks at the PANE, not the
    // game: which buttons the title bar has and what a wheel does to the
    // pane's zoom. It does not wait for the game, read its picture or try to
    // play it; the one input it gets is the Ctrl+wheel the claim is about.
    await gotoRack(page);
    const rack = await rackId(page);
    await spawnPatch(page, [
      { id: 'game', type: 'doom', position: { x: 60, y: 60 }, domain: 'video' },
      { id: 'amp', type: 'vca', position: { x: 520, y: 60 } },
    ]);
    const game = await openPane(page, 'game');
    const amp = await openPane(page, 'amp');

    await expect(viewOf(page, 'game')).toHaveAttribute('data-dock-zoomable', 'false');
    for (const id of ['dock-zoom', 'dock-zoom-out', 'dock-zoom-reset', 'dock-zoom-in']) {
      await expect(game.getByTestId(id), `DOOM's pane has no ${id}`).toHaveCount(0);
    }
    // …while the pane beside it, same dock, same moment, has its zoom: the
    // absence is DOOM's, not a dock with no zoom in it.
    await expect(viewOf(page, 'amp')).toHaveAttribute('data-dock-zoomable', 'true');
    await expect(amp.getByTestId('dock-zoom-reset')).toHaveText('100%');

    // The gesture: it zooms the ordinary pane (so it works here)…
    await recordWheels(page);
    const overAmp = await plainPointIn(amp);
    await ctrlWheel(page, overAmp.x, overAmp.y, -120);
    expect(await lastWheel(page), 'the wheel arrived over the ordinary pane, with Ctrl').toEqual({ pane: 'amp', ctrl: true });
    await expect(viewOf(page, 'amp'), 'the gesture works in this dock').toHaveAttribute('data-dock-scale', '1.25');

    // …and does nothing to DOOM's. The wheel is first PROVEN to have arrived
    // over DOOM's pane with Ctrl held: "nothing changed" means nothing unless
    // the gesture got there.
    await game.scrollIntoViewIfNeeded();
    await boxAtRest(game);
    const g = (await game.locator('.faceplate-scroll').first().boundingBox())!;
    const vp = page.viewportSize()!;
    const gx = Math.min(Math.max(g.x + g.width / 2, 20), vp.width - 20);
    const gy = Math.min(Math.max(g.y + g.height / 2, 20), vp.height - 20);
    await ctrlWheel(page, gx, gy, -120);
    expect(await lastWheel(page), "the wheel arrived over DOOM's pane, with Ctrl").toEqual({ pane: 'game', ctrl: true });
    await expect(viewOf(page, 'game'), "DOOM's pane stays at 100%").toHaveAttribute('data-dock-scale', '1');
    expect(await drawnScale(game), 'and is drawn at 100%').toBeCloseTo(1, 2);
    expect(await storedZooms(page, rack), 'only the ordinary pane has a stored zoom').toEqual({ amp: 1.25 });
  });
});

test.describe('dock pane zoom — surfaces still follow the pointer at 75% and 125%', () => {
  test('a KNOB turns by the same amount for the same drag at every zoom', async ({ page }) => {
    await gotoRack(page);
    await spawnPatch(page, [{ id: 'env', type: 'adsr', position: { x: 60, y: 60 } }]);
    const pane = await openPane(page, 'env');
    const knob = pane.getByTestId('control-attack');
    const DRAG_UP = 40;

    /** The value the knob rests at before anything here touches it. */
    const rest = await valueNow(knob);

    /** Reset the knob, drag it up by DRAG_UP screen px, report where it went. */
    const turn = async (zoom: number): Promise<{ start: number; end: number; size: number }> => {
      await setZoom(page, 'env', zoom);
      await knob.scrollIntoViewIfNeeded();
      await knob.dblclick(); // back to its default, so every zoom starts from one value
      await expect.poll(() => valueNow(knob), { message: 'double-click put the knob back' }).toBe(rest);
      const c = await centreOf(knob);
      await dragBy(page, c.x, c.y, 0, -DRAG_UP);
      await expect.poll(() => valueNow(knob), { message: 'the drag moved the knob' }).not.toBe(rest);
      return { start: rest, end: await valueNow(knob), size: c.w };
    };

    const ref = await turn(1);
    expect(ref.end, 'dragging up raises the value (the reference drag did something)').toBeGreaterThan(ref.start);

    for (const zoom of ZOOMS) {
      const got = await turn(zoom);
      expect(got.size / ref.size, `at ${zoom * 100}% the knob really is drawn ${zoom}× the size`).toBeCloseTo(zoom, 1);
      // The knob is a relative control: a hand that moves 40 px turns it the
      // same amount whether the knob is drawn small or large.
      expect(got.end, `at ${zoom * 100}% a ${DRAG_UP}px drag turns the knob exactly as far as at 100%`).toBeCloseTo(
        ref.end,
        6,
      );
    }
  });

  test('a FADER lands where it is clicked, and drags by the same amount, at every zoom', async ({ page }) => {
    await gotoRack(page);
    await focusCanvas(page);
    await page.keyboard.press('m');
    const pane = paneFor(page, MIX);
    await expect(pane).toBeVisible();
    const fader = pane.getByTestId('control-ch1_volume');

    /** Click the track `frac` of the way up, by coordinate. */
    const clickAt = async (frac: number): Promise<number> => {
      await fader.scrollIntoViewIfNeeded();
      const b = (await fader.boundingBox())!;
      await page.mouse.click(b.x + b.width / 2, b.y + b.height * (1 - frac));
      return valueNow(fader);
    };
    /** Three readings: a click low on the track, a click high on it, and a
     *  20 px drag up from there. */
    const play = async (zoom: number) => {
      await setZoom(page, MIX, zoom);
      await clickAt(0.5); // wherever it was, it is now mid-track
      const low = await clickAt(0.2);
      const high = await clickAt(0.7);
      await fader.scrollIntoViewIfNeeded();
      const b = (await fader.boundingBox())!;
      await dragBy(page, b.x + b.width / 2, b.y + b.height * 0.3, 0, -20);
      return { low, high, dragged: await valueNow(fader), trackH: b.height };
    };

    const span =
      Number(await fader.getAttribute('aria-valuemax')) - Number(await fader.getAttribute('aria-valuemin'));
    expect(span, 'the fader states its range').toBeGreaterThan(0);
    const ref = await play(1);
    expect(ref.high, 'a click higher up the track is a higher level').toBeGreaterThan(ref.low);
    expect(ref.dragged, 'dragging up raises it further').toBeGreaterThan(ref.high);

    // One on-screen pixel of track, as a share of the range — the tolerance a
    // click by coordinate is entitled to. A scale mix-up is 25% of the range.
    const tol = (z: number, trackH: number): number => (span * 2) / Math.min(trackH, trackH / z);
    for (const zoom of ZOOMS) {
      const got = await play(zoom);
      expect(got.trackH / ref.trackH, `at ${zoom * 100}% the track really is drawn ${zoom}× as tall`).toBeCloseTo(
        zoom,
        1,
      );
      const t = tol(zoom, ref.trackH);
      expect(Math.abs(got.low - ref.low), `${zoom * 100}%: a click 20% up the track`).toBeLessThanOrEqual(t);
      expect(Math.abs(got.high - ref.high), `${zoom * 100}%: a click 70% up the track`).toBeLessThanOrEqual(t);
      expect(Math.abs(got.dragged - ref.dragged), `${zoom * 100}%: then a 20px drag up`).toBeLessThanOrEqual(t);
    }
  });

  test('the CLIP PLAYER: a pad opens its clip, the roll opens on the root, and a click writes the note under the pointer', async ({
    page,
  }) => {
    await gotoRack(page);
    await focusCanvas(page);
    await page.keyboard.press('c');
    const pane = paneFor(page, CLIP);
    await expect(pane.getByTestId('clipplayer-face-deck')).toBeVisible({ timeout: BOOT_MS });
    const roll = pane.getByTestId('clipplayer-roll-scroll');
    /** A new clip's root: C3 (`defaultNoteClip`). Mirrored. */
    const ROOT = 48;
    /** `clipIndex(slot, lane) = lane * 64 + slot`. Mirrored. */
    const key = (lane: number, slot: number): number => lane * 64 + slot;

    /** How far down the roll's visible box the root row sits, 0 = top edge,
     *  1 = bottom edge. Screen px over screen px, so it means the same thing
     *  at any zoom. */
    const rootAt = (): Promise<number | null> =>
      roll.evaluate((el, midi) => {
        const cell = el.querySelector<HTMLElement>(`[data-step="0"][data-midi="${midi}"]`);
        if (!cell) return null;
        const box = el.getBoundingClientRect();
        const r = cell.getBoundingClientRect();
        return (r.top + r.height / 2 - box.top) / box.height;
      }, ROOT);

    /** Open lane 1's first clip from its PAD, then make the roll find the root
     *  again from the very top: scroll it to 0 and step to the next (empty)
     *  slot, which re-runs the opening scroll for a fresh selection. */
    const reopenFromTop = async (slotAfter: number): Promise<number> => {
      await pane.getByTestId('faceplate-tab-play').click();
      const pad = pane.getByTestId(`clipplayer-pad-${key(0, 0)}`);
      await pad.scrollIntoViewIfNeeded();
      const p = await centreOf(pad);
      await page.mouse.dblclick(p.x, p.y); // by coordinate: the pad under the pointer
      await expect(pane.getByTestId('faceplate-tab-edit')).toHaveAttribute('aria-selected', 'true');
      await expect(pane.getByTestId(`clipplayer-edit-id-${CLIP}`)).toHaveText('L1·S1');
      await roll.evaluate((el) => {
        el.scrollTop = 0;
      });
      await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
      await expect(pane.getByTestId(`clipplayer-edit-id-${CLIP}`)).toHaveText(`L1·S${slotAfter}`);
      await expect
        .poll(() => roll.evaluate((el) => el.scrollTop), { message: 'the roll scrolled itself to the clip' })
        .toBeGreaterThan(0);
      const at = await rootAt();
      if (at === null) throw new Error('the root row is not in the roll');
      return at;
    };

    const ref = await reopenFromTop(2);
    expect(ref, 'at 100% the root row opens inside the roll').toBeGreaterThan(0);
    expect(ref, 'at 100% the root row opens inside the roll').toBeLessThan(1);

    for (const zoom of ZOOMS) {
      await setZoom(page, CLIP, zoom);
      const got = await reopenFromTop(2);
      // THE OPENING SCROLL. Before this change the roll opened ABOVE the clip
      // at 75% and BELOW it at 125%: the root row was off the bottom or the
      // top of the box instead of where it sits at 100%.
      expect(
        Math.abs(got - ref),
        `at ${zoom * 100}% the roll opens with the root row where it is at 100% (${got.toFixed(2)} vs ${ref.toFixed(2)} of the way down)`,
      ).toBeLessThanOrEqual(0.1);

      // THE NOTE GRID. Click what is under the pointer, by coordinate, and the
      // note that is written must be that cell — its step and its pitch.
      await roll.scrollIntoViewIfNeeded();
      const cell = await roll.evaluate((el) => {
        const box = el.getBoundingClientRect();
        for (let dy = 0; dy < 24; dy++) {
          const x = box.left + box.width * 0.25;
          const y = box.top + box.height / 2 + dy;
          const hit = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-midi][data-step]');
          if (hit && el.contains(hit)) return { x, y, midi: Number(hit.dataset.midi), step: Number(hit.dataset.step) };
        }
        return null;
      });
      if (!cell) throw new Error(`no note cell under the middle of the roll at ${zoom * 100}%`);
      const clipKey = String(key(0, 1));
      const notes = (): Promise<{ step: number; midi: number }[]> =>
        page.evaluate(
          ({ id, k }) => {
            const w = globalThis as unknown as {
              __patch: {
                nodes: Record<string, { data?: { clips?: Record<string, { steps?: { step: number; midi: number }[] }> } }>;
              };
            };
            return (w.__patch.nodes[id]?.data?.clips?.[k]?.steps ?? []).map((n) => ({ step: n.step, midi: n.midi }));
          },
          { id: CLIP, k: clipKey },
        );
      const had = await notes();
      await page.mouse.click(cell.x, cell.y);
      await expect
        .poll(notes, { message: `at ${zoom * 100}% the click wrote the note under the pointer` })
        .toEqual([...had.filter((n) => !(n.step === cell.step && n.midi === cell.midi)), { step: cell.step, midi: cell.midi }]);
      // Take it back out, so the next zoom starts from the same clip.
      await page.mouse.click(cell.x, cell.y);
      await expect.poll(notes).toEqual(had);
    }
  });

  test('a video MONITOR corner grows the picture by exactly as far as the pointer moved', async ({ page }) => {
    await gotoRack(page);
    await spawnPatch(page, [{ id: 'shape', type: 'reshaper', position: { x: 60, y: 60 }, domain: 'video' }]);
    const pane = await openPane(page, 'shape');
    const canvas = pane.getByTestId('reshaper-face-canvas');
    const handle = pane.getByTestId('reshaper-face-resize-handle');
    await pane.getByTestId('reshaper-face-monitor-toggle').click();
    await expect(handle).toBeVisible();

    const stored = (): Promise<{ w: number | null; h: number | null }> =>
      page.evaluate(() => {
        const w = globalThis as unknown as {
          __patch: { nodes: Record<string, { data?: { resizedWidth?: number; resizedHeight?: number } }> };
        };
        const d = w.__patch.nodes['shape']?.data;
        return { w: d?.resizedWidth ?? null, h: d?.resizedHeight ?? null };
      });

    const DX = 80;
    const DY = 40;
    /** Drag the corner by (DX, DY) screen px; report how far the picture grew
     *  ON SCREEN and how far the stored size moved. */
    const pull = async (zoom: number) => {
      await setZoom(page, 'shape', zoom);
      await handle.scrollIntoViewIfNeeded();
      const before = (await canvas.boundingBox())!;
      const storedBefore = await stored();
      const c = await centreOf(handle);
      await dragBy(page, c.x, c.y, DX, DY);
      await expect.poll(async () => (await stored()).w, { message: 'the drag stored a width' }).not.toBe(storedBefore.w);
      await settle(page);
      const after = (await canvas.boundingBox())!;
      const storedAfter = await stored();
      return {
        grewW: after.width - before.width,
        grewH: after.height - before.height,
        // The layout size the picture had when the drag began (the stored
        // value, or what the canvas measured before anything was stored).
        storedW: storedAfter.w! - (storedBefore.w ?? Math.round(before.width / zoom)),
      };
    };

    const ref = await pull(1);
    expect(Math.abs(ref.grewW - DX), `at 100% the picture grows by the ${DX}px the pointer moved`).toBeLessThanOrEqual(3);

    for (const zoom of ZOOMS) {
      const got = await pull(zoom);
      // The corner stays under the pointer: the picture grows by the drag, in
      // SCREEN px, at every zoom. (Without the fix: DX × zoom — measured
      // 60 px at 75%. See the positive control in the header.)
      expect(Math.abs(got.grewW - DX), `at ${zoom * 100}% the picture grew ${got.grewW.toFixed(1)}px wide for a ${DX}px drag`).toBeLessThanOrEqual(3);
      // …which in LAYOUT px is the drag divided by the zoom.
      expect(Math.abs(got.storedW - DX / zoom), `at ${zoom * 100}% the stored width moved by ${DX}/${zoom}`).toBeLessThanOrEqual(1);
      expect(got.grewH, `at ${zoom * 100}% it grew taller too`).toBeGreaterThan(0);
    }
  });

  test('a CONTROL SURFACE group moves across the board by exactly as far as the pointer moved', async ({ page }) => {
    await gotoRack(page);
    await spawnPatch(page, [
      { id: 'surf', type: 'controlSurface', position: { x: 700, y: 80 }, domain: 'meta' },
      { id: 'env', type: 'adsr', position: { x: 80, y: 80 } },
    ]);
    // One bound control, so the board has a group to drag. Written the way
    // "Send to surface" writes it: a plain object appended to a fresh array.
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes['surf']!;
        if (!n.data) n.data = {};
        n.data.bindings = [{ moduleId: 'env', paramId: 'attack' }];
      });
    });
    const pane = await openPane(page, 'surf');
    const board = pane.getByTestId('cs-board');
    await expect(board).toHaveAttribute('data-locked', 'false');
    const group = board.getByTestId('cs-board-group');
    const label = board.getByTestId('cs-board-group-label');
    await expect(group).toHaveCount(1);

    /** Where the group sits ON ITS BOARD, in screen px. */
    const where = (): Promise<{ x: number; y: number }> =>
      board.evaluate((el) => {
        const c = el.querySelector('[data-testid="cs-board-canvas"]')!.getBoundingClientRect();
        const g = el.querySelector('[data-testid="cs-board-group"]')!.getBoundingClientRect();
        return { x: g.left - c.left, y: g.top - c.top };
      });

    const DX = 60;
    const DY = 30;
    const move = async (zoom: number) => {
      await setZoom(page, 'surf', zoom);
      await label.scrollIntoViewIfNeeded();
      const before = await where();
      const c = await centreOf(label);
      await dragBy(page, c.x, c.y, DX, DY);
      await expect.poll(async () => (await where()).x, { message: 'the group moved' }).not.toBe(before.x);
      await settle(page);
      const after = await where();
      return { dx: after.x - before.x, dy: after.y - before.y };
    };

    const ref = await move(1);
    expect(Math.abs(ref.dx - DX), 'at 100% the group follows the pointer across').toBeLessThanOrEqual(2);
    expect(Math.abs(ref.dy - DY), 'at 100% the group follows the pointer down').toBeLessThanOrEqual(2);

    for (const zoom of ZOOMS) {
      const got = await move(zoom);
      // Without the fix the group moves DX × zoom: it lags the pointer at
      // 75% (measured 45 px) and outruns it at 125%.
      expect(Math.abs(got.dx - DX), `at ${zoom * 100}% the group moved ${got.dx.toFixed(1)}px across for a ${DX}px drag`).toBeLessThanOrEqual(2);
      expect(Math.abs(got.dy - DY), `at ${zoom * 100}% the group moved ${got.dy.toFixed(1)}px down for a ${DY}px drag`).toBeLessThanOrEqual(2);
    }
  });

  test('the full-window editors still cover the WINDOW when opened from a zoomed pane', async ({ page }) => {
    await gotoRack(page);
    await spawnPatch(page, [{ id: 'map', type: 'mappy', position: { x: 60, y: 60 }, domain: 'video' }]);
    await waitForPinned(page);

    /** The editor fills the window: its box IS the viewport. Opened from a
     *  zoomed pane it used to be laid out inside the pane's own (scaled) box. */
    const expectCoversWindow = async (editor: Locator, label: string): Promise<void> => {
      await expect(editor).toBeVisible();
      const vp = page.viewportSize()!;
      await expect
        .poll(
          async () => {
            const b = (await editor.boundingBox())!;
            return [Math.round(b.x), Math.round(b.y), Math.round(b.width), Math.round(b.height)];
          },
          { message: `${label} covers the whole window` },
        )
        .toEqual([0, 0, vp.width, vp.height]);
    };

    // MAPPY's mapping editor, from a pane at 125%.
    const mapPane = await openPane(page, 'map');
    await setZoom(page, 'map', 1.25);
    const openMap = mapPane.getByTestId('mappy-face-open-editor');
    await openMap.scrollIntoViewIfNeeded();
    await openMap.click();
    const mapEditor = page.getByTestId('mappy-editor');
    await expectCoversWindow(mapEditor, "MAPPY's editor (pane at 125%)");
    // It is usable out there, not just drawn: its own close button closes it.
    await mapEditor.getByTestId('mappy-editor-close').click();
    await expect(mapEditor).toHaveCount(0);
    await mapPane.getByTestId('faceplate-close').click();
    await expect(mapPane).toHaveCount(0);

    // The clip player's full arranger, from a pane at 75%.
    await focusCanvas(page);
    await page.keyboard.press('c');
    const clipPane = paneFor(page, CLIP);
    await expect(clipPane.getByTestId('clipplayer-face-deck')).toBeVisible({ timeout: BOOT_MS });
    await setZoom(page, CLIP, 0.75);
    await clipPane.getByTestId('faceplate-tab-arrange').click();
    const openArr = clipPane.getByTestId(`clipplayer-arrange-open-${CLIP}`);
    await openArr.scrollIntoViewIfNeeded();
    await openArr.click();
    const arrEditor = page.getByTestId('cliparrange-editor');
    await expectCoversWindow(arrEditor, "the clip player's full editor (pane at 75%)");
    await arrEditor.getByTestId('cliparrange-editor-close').click();
    await expect(arrEditor).toHaveCount(0);
  });
});

test.describe('dock pane zoom — on a touch screen', () => {
  // A real touch screen: taps arrive as `pointerType: 'touch'`, which is what
  // the control reads. Nothing here hovers.
  test.use({ hasTouch: true });

  test('a tap on the number brings out − and + and changes nothing; with them out, a tap on it resets', async ({
    page,
  }) => {
    await gotoRack(page);
    await spawnPatch(page, [{ id: 'amp', type: 'vca', position: { x: 60, y: 60 } }]);
    const amp = await openPane(page, 'amp');
    const view = viewOf(page, 'amp');
    const group = amp.getByTestId('dock-zoom');
    const pct = amp.getByTestId('dock-zoom-reset');
    const minus = amp.getByTestId('dock-zoom-out');
    const plus = amp.getByTestId('dock-zoom-in');
    /** Somewhere in the pane that is not the zoom control. */
    const elsewhere = amp.locator('.face-name');

    await expect(group).toHaveAttribute('data-zoom-open', 'false');
    await expect(plus).toBeHidden();

    // The way in.
    await pct.tap();
    await expect(group).toHaveAttribute('data-zoom-open', 'true');
    await expect(minus).toBeVisible();
    await expect(plus).toBeVisible();
    await expect(view, 'the tap that brings them out changes nothing').toHaveAttribute('data-dock-scale', '1');

    // They work, and stay out while they are being used.
    await plus.tap();
    await expect(view).toHaveAttribute('data-dock-scale', '1.25');
    await expect(group).toHaveAttribute('data-zoom-open', 'true');
    await expect(pct).toHaveText('125%');

    // A tap anywhere else puts them away, and leaves the zoom alone.
    await elsewhere.tap();
    await expect(group).toHaveAttribute('data-zoom-open', 'false');
    await expect(plus).toBeHidden();
    await expect(view).toHaveAttribute('data-dock-scale', '1.25');

    // ⚠ THE CASE A CARELESS VERSION GETS WRONG: zoomed, with them away, a tap
    // on the number must bring them out and NOT reset — or a finger could
    // never get from 125% to 150% without going through 100%.
    await pct.tap();
    await expect(group).toHaveAttribute('data-zoom-open', 'true');
    await expect(view, 'the first tap does not reset').toHaveAttribute('data-dock-scale', '1.25');
    await expect(minus).toBeVisible();
    await minus.tap();
    await expect(view).toHaveAttribute('data-dock-scale', '1');
    await expect(minus, 'a step leaves − and + out for the next one').toBeVisible();
    await minus.tap();
    await expect(view).toHaveAttribute('data-dock-scale', '0.75');

    // With them out, the number is the way back to 100%.
    await pct.tap();
    await expect(view).toHaveAttribute('data-dock-scale', '1');
    expect(await drawnScale(amp), 'reset really is 100%').toBeCloseTo(1, 2);
  });
});
