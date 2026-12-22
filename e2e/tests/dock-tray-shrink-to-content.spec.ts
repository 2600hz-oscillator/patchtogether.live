// #1573 — an expanded card's tray must be only as WIDE AS ITS CONTENT NEEDS.
//
// Owner, on dev: expanding a ~300 px SOURCERY card opened a tray spanning the whole
// viewport, so ~900 px of empty chrome sat on top of the canvas and the ⤡/✕ controls
// were parked a screen-width away from the card they act on.
//
// ── Why these assertions and not a width number ───────────────────────────────
//
// The requirement is not "the tray is N px". It is "the space the tray does not need
// shows the canvas beneath". So the load-bearing assertion is a HIT TEST, not a
// measurement: `elementFromPoint` beside the tray must reach the canvas.
//
// That distinction is not pedantic — it is the actual failure mode. `.dock-fullview-drawer`
// still spans the viewport for POSITIONING, so a width-only fix leaves a full-width
// invisible drawer swallowing clicks: the canvas would LOOK exposed and not be clickable.
// A pixel assertion passes on that broken state. The hit test does not.
//
// Widths are asserted only as RELATIONS (tray < viewport, tray >= its own content), never
// as literals, so the test does not need re-tuning when a card's design changes.
//
// ── The constraint this must not re-break ─────────────────────────────────────
//
// A pane beside another pane must keep its title bar and ✕ reachable rather than dragging
// them out of view — an owner-reported fix. Shrink-wrapping must not resurrect that: the
// ✕ has to stay visible AND clickable in every pane, front and flipped. Re-breaking it is
// worse than the wasted space, so it is asserted here in all four combinations rather
// than assumed.
//
// ⚠ "BESIDE ANOTHER PANE" USED TO MEAN "SQUEEZED TO HALF THE DOCK". Since 2026-12-21
// (owner ruling) panes are never squeezed: each keeps its own width and the ROW scrolls
// sideways when they do not all fit. So a pane may legitimately start off-screen, and the
// reachability claim becomes "once its pane is scrolled into view, the ✕ is on screen,
// inside its pane, and hittable" — which is what the last test does, pane by pane.
//
// ⚠ THE MECHANISM BEHIND THAT CONSTRAINT CHANGED IN #1796, and this paragraph used to
// name the old one: *"`.faceplate-body`'s 900 px min-width exists so a half-width split
// pane still gets horizontal SCROLL"*. That floor is gone — owner ruling, *"we do not
// want useless gray horizontal space on cards, ever"* — because it padded EVERY face to
// 900 px to buy scroll behaviour for the few that need it. The guarantee now lives where
// it always belonged, on `.faceplate-scroll { overflow: auto }`: a face whose content
// genuinely exceeds the pane scrolls, and one that fits simply fits. The ✕ assertions
// below are unchanged and still pass, because they were always about CLICKABILITY rather
// than about the floor.

import { test, expect } from './_fixtures';
import { spawnPatch } from './_helpers';
import { pressFlipKey } from './_flip-key';

/** Geometry of the dock trays, read in one page round-trip. */
async function trayGeometry(page: import('@playwright/test').Page) {
  return page.evaluate(() => {
    const panes = [...document.querySelectorAll('[data-testid="dock-fullview-pane"]')];
    return {
      vw: window.innerWidth,
      panes: panes.map((pane) => {
        const face = pane.querySelector('.faceplate') as HTMLElement;
        const ctrls = pane.querySelector('[data-testid="faceplate-win-ctrls"]') as HTMLElement;
        const body = pane.querySelector('.faceplate-body') as HTMLElement | null;
        const f = face.getBoundingClientRect();
        const c = ctrls.getBoundingClientRect();
        return {
          left: Math.round(f.left),
          right: Math.round(f.right),
          top: Math.round(f.top),
          width: Math.round(f.width),
          // The content the tray is wrapping. `.faceplate-body` is the scrolled
          // content region, so a tray narrower than this is one that CUT its
          // occupant off rather than one that shrink-wrapped it.
          contentWidth: body ? Math.round(body.getBoundingClientRect().width) : Math.round(f.width),
          ctrlsInsetRight: Math.round(f.right - c.right),
          ctrlsInsetTop: Math.round(c.top - f.top),
          ctrlsVisible: c.width > 0 && c.height > 0,
        };
      }),
    };
  });
}

/**
 * Does a click at (x, y) reach the canvas, or is it swallowed by dock chrome?
 *
 * This is the assertion the requirement actually names. Reported as the offending
 * element's identity so a failure says WHAT is covering the canvas, not just "false".
 */
async function whatIsAt(page: import('@playwright/test').Page, x: number, y: number) {
  return page.evaluate(({ x, y }) => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    if (!el) return { desc: '<null>', inDrawer: false };
    const inDrawer = !!el.closest('[data-testid="dock-fullview-drawer"]');
    const id = el.getAttribute('data-testid') ?? el.className ?? el.tagName;
    return { desc: `${el.tagName}.${String(id).slice(0, 60)}`, inDrawer };
  }, { x, y });
}

test.describe('#1573 expanded tray hugs its content', () => {
  test('a narrow occupant leaves the canvas exposed AND clickable beside it', async ({ page }) => {
    test.setTimeout(120_000);
    // ── ⚠ THE SUBJECT IS A NARROW MODULE, AND THAT IS ALL IT EVER NEEDED ─────
    //
    // This test asserts "a narrow occupant leaves the canvas exposed beside
    // it", so its only real requirement is a narrow occupant. It nonetheless
    // got re-pointed twice — `sourcery`, then `mappy` — and then wired to a
    // dev seam, because each time it was written as a claim about the tray's
    // second RENDER BRANCH rather than about width.
    //
    // That branch is gone: every dock pane is a faceplate now, so there is no
    // path to choose and nothing to force. The subject stays `mappy` because it
    // is narrow and the geometry claim is about a narrow occupant — any other
    // narrow module would do just as well, and none of them has to be in any
    // particular state for this to mean what it says. The churn is over because
    // the thing that caused it was deleted, not routed around.
    await page.goto('/rack');
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: 30_000 });
    await spawnPatch(page, [{ id: 'p1', type: 'mappy', domain: 'video' }], [], { mountTimeout: 30_000 });

    await page.evaluate((id) => (globalThis as never as { __openDockFullView(i: string): void }).__openDockFullView(id), 'p1');
    await expect(page.getByTestId('dock-full-view')).toHaveCount(1, { timeout: 20_000 });

    const g = await trayGeometry(page);
    const [tray] = g.panes;

    // The tray wraps its content rather than the viewport. Stated as a relation:
    // it must not be consuming space its content did not ask for.
    expect(
      tray.width,
      `tray ${tray.width}px vs viewport ${g.vw}px — a content-sized tray cannot need most of the screen for a ${tray.contentWidth}px occupant`,
    ).toBeLessThan(g.vw / 2);
    expect(tray.width, 'the tray must still fully contain its occupant').toBeGreaterThanOrEqual(tray.contentWidth);

    // THE LOAD-BEARING ASSERTION: the space the tray gave back is really the canvas.
    // Sampled at the vertical middle of the tray, where the full-width drawer used to sit.
    const probeX = Math.round((tray.right + g.vw) / 2);
    const probeY = tray.top + 40;
    const hit = await whatIsAt(page, probeX, probeY);
    expect(
      hit.inDrawer,
      `at x=${probeX} (right of the ${tray.width}px tray) the click lands on ${hit.desc} — dock chrome still covers the canvas, so it only LOOKS exposed`,
    ).toBe(false);

    // NEGATIVE CONTROL, permanent: the same probe INSIDE the tray must be swallowed.
    // Without this leg the assertion above would pass just as happily if the drawer had
    // vanished entirely, or if elementFromPoint were returning null for an unrelated
    // reason — i.e. it proves the probe can still see dock chrome when chrome is there.
    const insideHit = await whatIsAt(page, tray.left + Math.round(tray.width / 2), probeY);
    expect(
      insideHit.inDrawer,
      `the probe must still detect chrome INSIDE the tray, else it is not measuring what it claims (saw ${insideHit.desc})`,
    ).toBe(true);

    // The controls belong to the tray's upper right, next to the card.
    expect(tray.ctrlsVisible).toBe(true);
    expect(tray.ctrlsInsetRight, 'CSS px from the tray right edge to the ⤡/✕ cluster').toBeLessThan(48);
    expect(tray.ctrlsInsetRight).toBeGreaterThanOrEqual(0);
    expect(tray.ctrlsInsetTop, 'CSS px from the tray top to the ⤡/✕ cluster').toBeLessThan(64);
  });

  test('a curated face is CONTENT-SIZED too, not padded to a kit width', async ({ page }) => {
    // ⚠ THIS TEST ASSERTED ITS OWN OPPOSITE UNTIL #1796, and the reversal is the owner's.
    //
    // It was the POSITIVE CONTROL for #1573: shrink-wrapping was scoped to ONE KIND
    // of occupant, and a faceplate "asks for the kit width by design", so this checked
    // that a face did NOT shrink — `kitMin > 0` and `tray.width >= kitMin`.
    //
    // That design was the defect. Owner, 2026-08-17: *"tidyvco is fully twice as wide as
    // it needs to be"* and *"we do not want useless gray horizontal space on cards,
    // ever. prefer compact."* Measured off the committed baselines: 39 of the 50 dock
    // faces were EXACTLY 900 px wide, against ~450 px of real content on tidyVco.
    //
    // So the control INVERTS rather than disappears: it still proves the scoping claim,
    // just the other way round — a face must be content-sized like the narrow occupant
    // in the test above, and must NOT carry a width floor.
    //
    // ⚠ THE TWO TESTS NOW SHARE A SUBJECT KIND, and that is deliberate rather than
    // redundant. `mappy` above is NARROW, `adsr` here is a fuller face: the pair asserts
    // that content sizing holds at both ends, which is exactly the claim a single
    // width-floor rule used to break at one end and satisfy at the other.
    test.setTimeout(120_000);
    await page.goto('/rack');
    await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: 30_000 });
    await spawnPatch(page, [{ id: 'p1', type: 'adsr', domain: 'audio' }], [], { mountTimeout: 30_000 });

    await page.evaluate((id) => (globalThis as never as { __openDockFullView(i: string): void }).__openDockFullView(id), 'p1');
    await expect(page.getByTestId('dock-full-view')).toHaveCount(1, { timeout: 20_000 });

    const g = await trayGeometry(page);
    const [tray] = g.panes;

    // Read off the element, never a typed constant — the rule is "no floor", so the
    // assertion is about the DECLARATION rather than about any particular number.
    // ⚠ SCOPED TO THE TRAY PANE — the same root `trayGeometry` above uses.
    //
    // ⚠ AND THE FIRST VERSION OF THIS COMMENT WAS WRONG, WHICH IS WHY THE
    // CORRECTION IS RECORDED RATHER THAN QUIETLY APPLIED. It claimed that
    // promoting `audioOut` had put a second `.faceplate-body` on the page (in
    // the always-mounted 🎧 topbar panel) and that this bare `querySelector`
    // was therefore silently measuring the wrong module. MEASURED, and it is
    // NOT TRUE: `<div class="faceplate-body">` is emitted in exactly ONE place
    // in the tree — `DockFullView.svelte` — and the 🎧 panel mounts through
    // `DockCardHost`, which renders `section.dock-card` → `[data-dock-card-frame]`
    // → `<ModuleShell view='drawer'>` and never a `.faceplate-body` at all (it
    // only NAMES the class, in a comment). The panel is invisible to this
    // selector, before and after that promotion.
    //
    // The scoping stays, for the reason that IS real: this file opens a SPLIT
    // view further down, so "the first `.faceplate-body` in the document" is
    // ambiguous by this spec's own construction rather than by anything a
    // module promotion did. Naming the pane makes the subject explicit, and the
    // two throws below turn "there was nothing to measure" into a loud failure
    // instead of a `null` deref — which a bare `as HTMLElement` cast hid.
    //
    // Kept as a note because a comment asserting a mechanism that does not
    // exist is the same hazard as a gate that cannot fail: the next reader
    // inherits a false cause and stops looking for the real one.
    const sizing = await page.evaluate(() => {
      const pane = document.querySelector('[data-testid="dock-fullview-pane"]');
      if (!pane) throw new Error('dock-tray-shrink: no dock full-view pane to measure');
      const body = pane.querySelector('.faceplate-body');
      if (!body) throw new Error('dock-tray-shrink: the tray pane has no .faceplate-body');
      const cs = getComputedStyle(body as HTMLElement);
      return { minWidth: cs.minWidth, width: cs.width };
    });
    expect(
      parseInt(sizing.minWidth, 10) || 0,
      'a curated face carries NO width floor — a floor IS the wasted space, since every ' +
        'element above `.faceplate-body` shrink-wraps and `.rl-tile` is `width: 100%`',
    ).toBe(0);

    // …and it really did shrink: the tray must be a fraction of the viewport rather than
    // the ~900 px the kit used to impose. A RELATION, not a literal, exactly like the
    // rest of this file.
    expect(
      tray.width,
      `a curated face is content-sized (tray ${tray.width} CSS px in a ${g.vw} px viewport)`,
    ).toBeLessThan(g.vw * 0.75);
    expect(tray.width, 'and it still has real width').toBeGreaterThan(0);
    expect(tray.ctrlsInsetRight).toBeLessThan(48);
  });

  for (const flipped of [false, true]) {
    test(`two panes: every pane's ✕ stays reachable (${flipped ? 'flipped' : 'front'})`, async ({ page }) => {
      // THE REGRESSION THIS GUARDS: the 900px body min-width was added so a pane narrower
      // than its content scrolls instead of pushing the ✕ off-screen. Shrink-wrapping must
      // not bring that back. Asserted by CLICKABILITY, not visibility — an element can be
      // painted and still be under something.
      test.setTimeout(120_000);
      await page.setViewportSize({ width: 900, height: 800 }); // deliberately cramped
      await page.goto('/rack');
      await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: 30_000 });
      await spawnPatch(
        page,
        [
          { id: 'p1', type: 'sourcery', domain: 'video' },
          { id: 'p2', type: 'adsr', domain: 'audio' },
        ],
        [],
        { mountTimeout: 30_000 },
      );

      for (const id of ['p1', 'p2']) {
        await page.evaluate((i) => (globalThis as never as { __openDockFullView(x: string): void }).__openDockFullView(i), id);
      }
      await expect(page.getByTestId('dock-fullview-pane')).toHaveCount(2, { timeout: 20_000 });

      if (flipped) {
        // The flip key is the dock's flip shortcut while the full-view is open,
        // and the dock is its SINGLE owner in that state (Canvas.svelte isFlip /
        // onDockKey, split by occupancy). Use the real keystroke rather than a
        // synthetic event so the guard is exercised too.
        await pressFlipKey(page);
        await expect(page.locator('[data-fullview-flipped="true"]')).toHaveCount(1, { timeout: 10_000 });
      }

      const g = await trayGeometry(page);
      expect(g.panes.length, 'both panes render').toBe(2);

      // Each pane in turn, brought on screen the way a player would — by scrolling
      // the ROW. (In a 900 px window these two usually both fit, and then the
      // scroll is a no-op; the test must not depend on that, because it is a fact
      // about two modules' widths, not about the dock.)
      const paneEls = page.getByTestId('dock-fullview-pane');
      for (let i = 0; i < 2; i++) {
        await paneEls.nth(i).evaluate((el) => el.scrollIntoView({ block: 'nearest', inline: 'nearest' }));
        const p = (await trayGeometry(page)).panes[i];
        // The pane is inside the viewport — neither pushed off nor cut at the edge.
        expect(p.left, `pane ${i} left edge is on-screen`).toBeGreaterThanOrEqual(0);
        expect(p.right, `pane ${i} right edge is on-screen (was the ✕-off-screen bug)`).toBeLessThanOrEqual(g.vw);
        expect(p.ctrlsVisible, `pane ${i} controls render`).toBe(true);
        expect(p.ctrlsInsetRight, `pane ${i}: ✕ sits inside its own tray`).toBeGreaterThanOrEqual(0);

        // Its ✕ is actually hittable — a hit test, which accounts for occlusion.
        const close = paneEls.nth(i).getByTestId('faceplate-close');
        const box = await close.boundingBox();
        expect(box, `pane ${i} ✕ has a hit box`).not.toBeNull();
        const at = await whatIsAt(page, box!.x + box!.width / 2, box!.y + box!.height / 2);
        expect(at.inDrawer, `pane ${i} ✕ is covered by ${at.desc}`).toBe(true);
      }
      const closes = page.getByTestId('faceplate-close');
      await expect(closes).toHaveCount(2);
      // And it WORKS: closing one pane leaves exactly the other.
      await closes.first().click({ timeout: 10_000 });
      await expect(page.getByTestId('dock-fullview-pane')).toHaveCount(1, { timeout: 10_000 });
    });
  }
});
