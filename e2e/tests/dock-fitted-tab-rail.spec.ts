// THE FITTED TAB RAIL and NO PANEL CAPTIONS, in the real dock.
//
// Two layout options a face can declare (`graph/types.ts`):
//
//   * `face.tabRail: 'fit'` — the dock's tab rail keeps only the padding its
//     labels need and shares the faceplate's width in one row. Without it the
//     rail is laid out at its own padded width, and on a module narrower than
//     its tabs that width is what the faceplate takes: the rail overhangs the
//     module.
//   * `face.panelCaptions: false` — the shell stops painting a panel cell's
//     registry label under the panel ("the launch grid"), and puts the same
//     label on the cell as its accessible name instead.
//
// Both are opt-in per face. The clip player is the adopter this spec reads,
// and each test first asserts that it declares the field under test: a clip
// player that dropped one fails here by name, instead of passing tests that
// then measure a rail it no longer has.
//
// What "fits" means here, measured rather than assumed:
//   - the rail NEEDS no more width than the module's own faceplate body has,
//     with a margin: it is never the part that makes the module wide;
//   - every tab sits in one row, inside the rail, with nothing to scroll;
//   - no label is clipped (scrollWidth <= clientWidth) or wrapped (one line box).
// The first of those is the one the default rail fails, and the last test in
// the fitted block proves the measurement can see that failure.
//
// A pane SQUEEZED BELOW THE MODULE'S OWN WIDTH is a different state and is
// asserted separately: there the module itself does not fit its pane, the rail
// scrolls sideways like the pane does, and the claim that survives is "one row,
// no label clipped or wrapped, every tab reachable".
//
// ⚠ ONLY THE WINDOW CAN SQUEEZE A PANE NOW. This state used to be reached by
// opening a much wider module beside the clip player, when two panes split the
// dock between them. Owner ruling 2026-12-21 (the "scroll sideways" option):
// panes keep their own size and the dock scrolls. So a neighbour no longer
// narrows a pane, and that test asserts exactly that before it reaches the
// squeezed state the one way that is left: a window narrower than the module.
//
// No waits on time: every wait is on an attribute, a visible element, or a
// layout measurement retried until it holds.

import type { Locator, Page } from '@playwright/test';
import { test, expect } from './_fixtures';
import { spawnPatch } from './_helpers';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';

test.describe.configure({ timeout: SLOW_BOOT_TEST_TIMEOUT_MS });

const CLIP = 'fit-clip';
const WIDE = 'fit-wide';
const CONTROL = 'fit-control';
/** A TABBED face with a panel cell that has not opted in to either option: the
 *  "nothing else moved" control. */
const CONTROL_TYPE = 'pentemelodica';
/** A face much wider than the clip player. Opened beside it, the two together
 *  are wider than the window — which used to squeeze the clip player's pane and
 *  now must leave it alone. */
const WIDE_TYPE = 'dx7';

/** Sub-pixel slack for comparing fractional layout boxes. */
const PX = 0.5;

/**
 * How much of the module's width a fitted rail must leave UNUSED, in px.
 *
 * How wide a label is depends on the machine. The app asks for Inter and does
 * not ship it, so each machine draws the tab labels in what it has. On a Mac
 * with Inter the clip player's rail needs 296 px of its 349 px faceplate; in
 * DejaVu Sans, which is what Linux CI has, it needs 328. With the rail's first
 * padding the CI figure was 348.3: under a pixel from scrolling, while every
 * check in this file was green on the Mac it was written on.
 *
 * ⚠ WHAT THIS CAN AND CANNOT SEE. It measures the fonts of the machine it runs
 * on. A Mac run cannot say Linux will fit; only the Linux run sees Linux's
 * fonts. What the margin adds is that a rail which only just fits THERE fails
 * now, with the numbers, and not when the next label is a letter longer.
 */
const MIN_SPARE_PX = 4;

interface FaceOptIns {
  tabRail: unknown;
  panelCaptions: unknown;
}

/** What the REGISTERED def declares — read from the def, not from the DOM, so
 *  the precondition is about the face and not about how the shell painted it. */
async function faceOptIns(page: Page, type: string): Promise<FaceOptIns> {
  return page.evaluate((type) => {
    const w = globalThis as unknown as {
      __listModuleDefs?: () => { type: string; face?: { tabRail?: unknown; panelCaptions?: unknown } }[];
    };
    const def = w.__listModuleDefs?.().find((d) => d.type === type);
    if (!def) throw new Error(`${type} is not a registered module`);
    return { tabRail: def.face?.tabRail ?? null, panelCaptions: def.face?.panelCaptions ?? null };
  }, type);
}

async function openPane(page: Page, nodeId: string): Promise<Locator> {
  await page.evaluate(
    (id) => (globalThis as unknown as { __openDockFullView(id: string): void }).__openDockFullView(id),
    nodeId,
  );
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${nodeId}"]`);
  await expect(pane.getByTestId('faceplate-tabrail')).toBeVisible({ timeout: BOOT_MS });
  return pane;
}

interface TabBox {
  id: string;
  top: number;
  left: number;
  right: number;
  scrollWidth: number;
  clientWidth: number;
  /** Line boxes the label's text occupies. One = not wrapped. */
  labelLines: number;
  labelLeft: number;
  labelRight: number;
}

interface RailGeometry {
  /** The rail's `data-rail` attribute, or null when it has none. */
  attr: string | null;
  railWidth: number;
  railLeft: number;
  railRight: number;
  railScrollWidth: number;
  railClientWidth: number;
  /** The width the rail NEEDS (its max-content width: every label, its padding
   *  and the gaps), as opposed to `railWidth`, the width it was laid out at. */
  railNeeds: number;
  /** What each part of the faceplate needs, widest first, for failure messages:
   *  the faceplate is as wide as the widest of them. */
  parts: string;
  /** The module's own faceplate body: what the rail must not need more than. */
  bodyWidth: number;
  paneWidth: number;
  tabs: TabBox[];
}

/** One synchronous read of the rail's layout, after fonts have loaded. */
async function railGeometry(pane: Locator): Promise<RailGeometry> {
  return pane.evaluate(async (paneEl) => {
    await document.fonts.ready;
    const rail = paneEl.querySelector<HTMLElement>('[data-testid="faceplate-tabrail"]');
    const body = paneEl.querySelector<HTMLElement>('.faceplate-body');
    if (!rail || !body) throw new Error('the pane has no tab rail or no faceplate body');
    const rr = rail.getBoundingClientRect();
    const tabs = [...rail.querySelectorAll<HTMLElement>('[data-face-tab]')].map((tab) => {
      const tr = tab.getBoundingClientRect();
      const label = tab.querySelector<HTMLElement>('.t1');
      if (!label) throw new Error(`tab ${tab.dataset.faceTab} has no label`);
      const range = document.createRange();
      range.selectNodeContents(label);
      const lines = new Set([...range.getClientRects()].map((r) => Math.round(r.top)));
      const lr = label.getBoundingClientRect();
      return {
        id: tab.dataset.faceTab ?? '',
        top: tr.top,
        left: tr.left,
        right: tr.right,
        scrollWidth: tab.scrollWidth,
        clientWidth: tab.clientWidth,
        labelLines: lines.size,
        labelLeft: lr.left,
        labelRight: lr.right,
      };
    });
    const laidOut = {
      attr: rail.getAttribute('data-rail'),
      railWidth: rr.width,
      railLeft: rr.left,
      railRight: rr.right,
      railScrollWidth: rail.scrollWidth,
      railClientWidth: rail.clientWidth,
      bodyWidth: body.getBoundingClientRect().width,
      paneWidth: paneEl.getBoundingClientRect().width,
      tabs,
    };
    // LAST, after everything above is read: what an element NEEDS, which is its
    // max-content width. Its sizing is lifted for one synchronous measurement
    // and its style put back; nothing is painted in between.
    const needs = (el: HTMLElement): number => {
      const saved = el.getAttribute('style');
      el.style.width = 'max-content';
      el.style.maxWidth = 'none';
      el.style.flex = 'none';
      const w = el.getBoundingClientRect().width;
      if (saved === null) el.removeAttribute('style');
      else el.setAttribute('style', saved);
      return w;
    };
    const railNeeds = needs(rail);
    const face = body.closest<HTMLElement>('.faceplate');
    const parts = [...(face?.children ?? [])]
      .filter((el): el is HTMLElement => el instanceof HTMLElement && el.getBoundingClientRect().width > 0)
      .map((el) => ({ name: el.getAttribute('data-testid') ?? el.classList[0] ?? el.tagName, px: needs(el) }))
      .sort((a, b) => b.px - a.px)
      .map((p) => `${p.name} ${p.px.toFixed(2)}`)
      .join(', ');
    return { ...laidOut, railNeeds, parts };
  });
}

/** One row, and no label clipped or wrapped. True of a fitted rail at ANY pane
 *  width, squeezed or not. */
function expectLabelsIntactInOneRow(g: RailGeometry, where: string): void {
  expect(g.tabs.length, `${where}: a rail with fewer than two tabs proves nothing`).toBeGreaterThan(1);
  const tops = g.tabs.map((t) => Math.round(t.top));
  expect(new Set(tops).size, `${where}: tabs on more than one row (tops ${tops.join(', ')})`).toBe(1);
  for (const [i, t] of g.tabs.entries()) {
    expect(t.scrollWidth, `${where}: tab '${t.id}' clips its content`).toBeLessThanOrEqual(t.clientWidth);
    expect(t.labelLines, `${where}: tab '${t.id}' label wraps`).toBe(1);
    expect(t.labelLeft, `${where}: tab '${t.id}' label starts left of its tab`).toBeGreaterThanOrEqual(t.left - PX);
    expect(t.labelRight, `${where}: tab '${t.id}' label ends right of its tab`).toBeLessThanOrEqual(t.right + PX);
    const next = g.tabs[i + 1];
    if (next) {
      expect(t.right, `${where}: tab '${t.id}' overlaps '${next.id}'`).toBeLessThanOrEqual(next.left + PX);
    }
  }
}

/** The fitted claim proper: the rail is never what makes the module wide, and
 *  every tab is in view with nothing to scroll. */
function expectRailFitsTheModule(g: RailGeometry, where: string): void {
  // Geometry first, the marker last: when the shell stops honouring the option
  // the failure must name what the user would see, not an attribute.
  //
  // What the rail NEEDS, not the width it was laid out at. The rail is
  // stretched to the faceplate, and the faceplate is as wide as its widest
  // part, which is not always the body. In DejaVu Sans (Linux CI) the header
  // bar above the rail needs 349.56 px over the clip player's 349 px body, so
  // the rail is LAID OUT 0.56 px wider than the body while needing 328. The
  // first cut of this check compared the laid-out width, and was red on CI
  // twice for the header's sake while a change to the rail moved nothing.
  //
  // ⚠ So this cannot see a header wider than the body. That is the shared
  // header's doing, on any module with a long name and a narrow body, and not
  // what this option claims.
  const needsVersusParts = `the rail needs ${g.railNeeds.toFixed(2)} px; the faceplate's parts need: ${g.parts}`;
  expect(
    g.railNeeds,
    `${where}: the rail's tabs are wider than the module's faceplate body ` +
      `(${g.bodyWidth.toFixed(2)} px): ${needsVersusParts}`,
  ).toBeLessThanOrEqual(g.bodyWidth + PX);
  expect(g.railWidth, `${where}: the rail sticks out of its pane`).toBeLessThanOrEqual(g.paneWidth + PX);
  expect(
    g.railScrollWidth,
    `${where}: the rail scrolls sideways (needs ${g.railScrollWidth} px, has ${g.railClientWidth} px)`,
  ).toBeLessThanOrEqual(g.railClientWidth);
  for (const t of g.tabs) {
    expect(t.left, `${where}: tab '${t.id}' starts outside the rail`).toBeGreaterThanOrEqual(g.railLeft - PX);
    expect(t.right, `${where}: tab '${t.id}' ends outside the rail`).toBeLessThanOrEqual(g.railRight + PX);
  }
  // …and it fits with room. See MIN_SPARE_PX.
  const spare = g.bodyWidth - g.railNeeds;
  expect(
    spare,
    `${where}: the tabs fit the module's faceplate body (${g.bodyWidth.toFixed(2)} px) with only ` +
      `${spare.toFixed(2)} px to spare, so a slightly wider font or label makes them the widest part: ` +
      needsVersusParts,
  ).toBeGreaterThanOrEqual(MIN_SPARE_PX);
  expect(g.attr, `${where}: the rail is not marked fitted`).toBe('fit');
}

async function tabIds(pane: Locator): Promise<string[]> {
  return pane
    .getByTestId('faceplate-tabrail')
    .locator('[data-face-tab]')
    .evaluateAll((els) => els.map((e) => (e as HTMLElement).dataset.faceTab ?? ''));
}

async function selectTab(pane: Locator, id: string): Promise<void> {
  const tab = pane.getByTestId(`faceplate-tab-${id}`);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

// The clip player is the face these tests measure, and it declares both
// opt-ins. If it ever stops, that is a failure to look at, not a reason to
// skip: a skipped test here would report a rail nobody measured as fine.
const RAIL_DECLARED = "the clip player's face declares tabRail: 'fit'";
const CAPTIONS_DECLARED = "the clip player's face declares panelCaptions: false";

// Two viewports. At both, the dock gives a lone pane its faceplate's own width,
// so the narrowest width the clip player gets on its own is its narrowest tab —
// which the per-tab loop below visits. 480 px is here to prove that holds on a
// narrow window too, and it also squeezes the widest tab under its own width.
for (const viewport of [
  { width: 1280, height: 720 },
  { width: 480, height: 720 },
]) {
  test.describe(`fitted rail — clip player alone, ${viewport.width}×${viewport.height}`, () => {
    test.use({ viewport });

    test('on every tab: one row, no wider than the module, no label clipped or wrapped', async ({
      page,
      rack,
    }) => {
      void rack;
      await spawnPatch(page, [{ id: CLIP, type: 'clipplayer' }]);
      expect((await faceOptIns(page, 'clipplayer')).tabRail, RAIL_DECLARED).toBe('fit');
      const pane = await openPane(page, CLIP);
      const ids = await tabIds(pane);
      expect(ids.length, 'the clip player rail must have tabs to visit').toBeGreaterThan(1);

      const widths: string[] = [];
      for (const id of ids) {
        await selectTab(pane, id);
        // The faceplate's width follows the active tab's content, so each tab
        // is its own layout. Retried: the measurement must come to hold.
        await expect(async () => {
          const g = await railGeometry(pane);
          expect(g.tabs.map((t) => t.id), 'the rail lost or reordered a tab').toEqual(ids);
          expectLabelsIntactInOneRow(g, `tab ${id}`);
          expectRailFitsTheModule(g, `tab ${id}`);
        }).toPass({ timeout: BOOT_MS });
        const g = await railGeometry(pane);
        widths.push(
          `${id}: rail needs ${g.railNeeds.toFixed(1)}, laid out ${g.railWidth.toFixed(1)} / body ${g.bodyWidth.toFixed(1)}`,
        );
      }
      test.info().annotations.push({ type: 'rail widths', description: widths.join(' · ') });
    });
  });
}

test.describe('fitted rail — clip player squeezed by a window narrower than the module', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('one row, no label clipped or wrapped, every tab reachable', async ({ page, rack }) => {
    void rack;
    await spawnPatch(page, [
      { id: CLIP, type: 'clipplayer', position: { x: 120, y: 120 } },
      { id: WIDE, type: WIDE_TYPE, position: { x: 620, y: 120 } },
    ]);
    expect((await faceOptIns(page, 'clipplayer')).tabRail, RAIL_DECLARED).toBe('fit');
    const pane = await openPane(page, CLIP);
    const alone = await railGeometry(pane);
    const widePane = await openPane(page, WIDE);

    // A NEIGHBOUR DOES NOT SQUEEZE. The two panes together are wider than the
    // window (asserted, or this leg would prove nothing), and the clip player's
    // pane is exactly as wide as it was alone.
    await expect(async () => {
      const g = await railGeometry(pane);
      const wideWidth = await widePane.evaluate((el) => el.getBoundingClientRect().width);
      const windowWidth = await page.evaluate(() => window.innerWidth);
      expect(
        g.paneWidth + wideWidth,
        'the two panes fit the window side by side, so nothing here could have squeezed either',
      ).toBeGreaterThan(windowWidth);
      expect(
        Math.abs(g.paneWidth - alone.paneWidth),
        `a pane opened beside the clip player changed its width (${alone.paneWidth} px alone, ` +
          `${g.paneWidth} px beside): panes keep their own size`,
      ).toBeLessThanOrEqual(PX);
    }).toPass({ timeout: BOOT_MS });

    // THE WINDOW DOES. Narrower than the rail's own tabs need, so the rail has
    // to scroll; the width comes from the measurement, not from a typed number,
    // because how wide the tabs are depends on the machine's fonts.
    const windowHeight = await page.evaluate(() => window.innerHeight);
    await page.setViewportSize({ width: Math.floor(alone.railNeeds * 0.8), height: windowHeight });

    // What this guards: a fitted rail that "fits" by SHRINKING its tabs would
    // pass every test above and clip its labels here. The default rail also
    // keeps its labels at this width, so the marker is asserted to make sure
    // it is the fitted layout being measured.
    await expect(async () => {
      const g = await railGeometry(pane);
      // The precondition, asserted so the test cannot pass on an un-squeezed
      // pane: the window gave the clip player LESS than its tabs need, which
      // is less again than its own faceplate.
      expect(g.paneWidth, 'the narrow window did not squeeze the clip player pane').toBeLessThan(
        alone.railNeeds - PX,
      );
      expect(g.paneWidth, 'the narrow window did not squeeze the clip player pane').toBeLessThan(
        alone.paneWidth - PX,
      );
      expect(g.attr, 'squeezed: the rail is not marked fitted').toBe('fit');
      expectLabelsIntactInOneRow(g, 'squeezed');
      // The rail's box stays inside the pane and inside the module; what it
      // cannot show at this width it scrolls.
      expect(g.railWidth, 'the rail is wider than its pane').toBeLessThanOrEqual(g.paneWidth + PX);
      expect(g.railWidth, 'the rail is wider than the module').toBeLessThanOrEqual(g.bodyWidth + PX);
      expect(
        g.railScrollWidth,
        'the rail has nothing to scroll, so "every tab reachable" below would be true without it',
      ).toBeGreaterThan(g.railClientWidth);
    }).toPass({ timeout: BOOT_MS });

    // Every tab can be brought fully into the rail's own box.
    for (const id of await tabIds(pane)) {
      const box = await pane.getByTestId(`faceplate-tab-${id}`).evaluate((tab) => {
        tab.scrollIntoView({ block: 'nearest', inline: 'nearest' });
        const rail = tab.closest<HTMLElement>('[data-testid="faceplate-tabrail"]')!;
        const t = tab.getBoundingClientRect();
        const r = rail.getBoundingClientRect();
        return { left: t.left, right: t.right, railLeft: r.left, railRight: r.right };
      });
      expect(box.left, `tab '${id}' cannot be scrolled fully into the rail (left)`).toBeGreaterThanOrEqual(
        box.railLeft - PX,
      );
      expect(box.right, `tab '${id}' cannot be scrolled fully into the rail (right)`).toBeLessThanOrEqual(
        box.railRight + PX,
      );
    }
  });
});

test.describe('fitted rail — NEGATIVE CONTROL of the measurement, 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('the default rail on the clip player IS wider than its module, and this spec sees it', async ({
    page,
    rack,
  }) => {
    void rack;
    // Runs whether or not the clip player has opted in: the fitted marker is
    // removed in the page (a no-op when it is absent), so this is the layout
    // every face gets by default. If `expectRailFitsTheModule` could not fail
    // on it, the tests above would be green for any rail.
    await spawnPatch(page, [{ id: CLIP, type: 'clipplayer' }]);
    const pane = await openPane(page, CLIP);
    await pane.getByTestId('faceplate-tabrail').evaluate((rail) => rail.removeAttribute('data-rail'));

    await expect(async () => {
      const g = await railGeometry(pane);
      expect(g.attr).toBeNull();
      expect(
        g.railWidth,
        `the un-fitted rail (${g.railWidth.toFixed(1)} px) should overhang the module ` +
          `(${g.bodyWidth.toFixed(1)} px)`,
      ).toBeGreaterThan(g.bodyWidth + PX);
    }).toPass({ timeout: BOOT_MS });

    const unfitted = await railGeometry(pane);
    expect(() => expectRailFitsTheModule({ ...unfitted, attr: 'fit' }, 'un-fitted')).toThrow(
      /the rail's tabs are wider than the module's faceplate body/,
    );
  });
});

test.describe('panel captions, 1280×720', () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test('clip player: no caption is painted, and every panel still has an accessible name', async ({
    page,
    rack,
  }) => {
    void rack;
    await spawnPatch(page, [{ id: CLIP, type: 'clipplayer' }]);
    expect((await faceOptIns(page, 'clipplayer')).panelCaptions, CAPTIONS_DECLARED).toBe(false);
    const pane = await openPane(page, CLIP);
    const panels = pane.locator('.ms-cell-panel');
    await expect(panels.first()).toBeAttached();

    // Every panel cell in the faceplate, including the ones on tabs that are
    // not showing: none carries a caption, each is a named group.
    const named = await panels.evaluateAll((els) =>
      els.map((el) => ({
        key: el.getAttribute('data-cell-key') ?? '',
        role: el.getAttribute('role'),
        label: el.getAttribute('aria-label'),
        captions: el.querySelectorAll(':scope > .cell-cap').length,
      })),
    );
    expect(named.length, 'the clip player must have panel cells for this to mean anything').toBeGreaterThan(0);
    for (const p of named) {
      expect(p.captions, `panel '${p.key}' still paints a caption`).toBe(0);
      expect(p.role, `panel '${p.key}' has no role to carry its name`).toBe('group');
      expect((p.label ?? '').trim(), `panel '${p.key}' has no accessible name`).not.toBe('');
    }

    // …and on each tab, the panels that are showing are exposed under that
    // name to assistive tech (the computed accessible name, not the attribute).
    const seen = new Set<string>();
    for (const id of await tabIds(pane)) {
      await selectTab(pane, id);
      await expect(pane.locator('.ms-cell-panel > .cell-cap')).toHaveCount(0);
      for (const p of named) {
        const cell = pane.locator(`.ms-cell-panel[data-cell-key="${p.key}"]`);
        if (!(await cell.isVisible())) continue;
        await expect(cell).toHaveRole('group');
        await expect(cell).toHaveAccessibleName(p.label!);
        seen.add(p.key);
      }
    }
    expect([...seen].sort(), 'every panel is showing, and named, on at least one tab').toEqual(
      named.map((p) => p.key).sort(),
    );
  });

  test(`${CONTROL_TYPE}, which did not opt in: default rail, captions painted, no added attributes`, async ({
    page,
    rack,
  }) => {
    void rack;
    await spawnPatch(page, [{ id: CONTROL, type: CONTROL_TYPE }]);
    const optIns = await faceOptIns(page, CONTROL_TYPE);
    expect(optIns, `${CONTROL_TYPE} is this spec's un-opted control; pick another if it opts in`).toEqual({
      tabRail: null,
      panelCaptions: null,
    });
    const pane = await openPane(page, CONTROL);
    const g = await railGeometry(pane);
    expect(g.tabs.length, `${CONTROL_TYPE} must be a tabbed face to be a control for the rail`).toBeGreaterThan(1);
    expect(g.attr, 'the default rail carries no data-rail attribute').toBeNull();
    // The default rail's own spacing, as computed: the fitted rules reach no
    // rail that is not marked.
    const spacing = await pane.getByTestId('faceplate-tabrail').evaluate((rail) => {
      const tab = rail.querySelector<HTMLElement>('[data-face-tab]')!;
      const r = getComputedStyle(rail);
      const t = getComputedStyle(tab);
      return {
        railPaddingLeft: r.paddingLeft,
        railGap: r.columnGap,
        tabPaddingLeft: t.paddingLeft,
        tabPaddingRight: t.paddingRight,
        tabGrow: t.flexGrow,
      };
    });
    expect(spacing).toEqual({
      railPaddingLeft: '16px',
      railGap: '4px',
      tabPaddingLeft: '15px',
      tabPaddingRight: '15px',
      tabGrow: '0',
    });

    const panels = pane.locator('.ms-cell-panel');
    await expect(panels.first()).toBeAttached();
    const cells = await panels.evaluateAll((els) =>
      els.map((el) => ({
        key: el.getAttribute('data-cell-key') ?? '',
        hasRole: el.hasAttribute('role'),
        hasLabel: el.hasAttribute('aria-label'),
        caption: el.querySelector(':scope > .cell-cap')?.textContent?.trim() ?? '',
      })),
    );
    expect(cells.length, `${CONTROL_TYPE} must have panel cells to be a control`).toBeGreaterThan(0);
    for (const c of cells) {
      expect(c.caption, `panel '${c.key}' lost its caption`).not.toBe('');
      expect(c.hasRole, `panel '${c.key}' gained a role`).toBe(false);
      expect(c.hasLabel, `panel '${c.key}' gained an aria-label`).toBe(false);
    }
  });
});
