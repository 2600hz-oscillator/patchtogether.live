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
//   - the rail is no wider than the module's own faceplate body;
//   - every tab sits in one row, inside the rail, with nothing to scroll;
//   - no label is clipped (scrollWidth <= clientWidth) or wrapped (one line box).
// The first of those is the one the default rail fails, and the last test in
// the fitted block proves the measurement can see that failure.
//
// A pane SQUEEZED BELOW THE MODULE'S OWN WIDTH (a split beside a much wider
// module) is a different state and is asserted separately: there the module
// itself does not fit its pane, the rail scrolls sideways like the pane does,
// and the claim that survives is "one row, no label clipped or wrapped, every
// tab reachable".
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
/** A face much wider than the clip player. Opened beside it, the split gives
 *  the clip player's pane less than its own faceplate width. */
const WIDE_TYPE = 'dx7';

/** Sub-pixel slack for comparing fractional layout boxes. */
const PX = 0.5;

/**
 * How much width a fitted rail must have LEFT OVER after its labels, in px.
 *
 * The labels' width depends on the machine. The app asks for Inter and does not
 * ship it, so each machine draws tab labels in whatever it has: on a Mac with
 * Inter installed the clip player's five labels take 246 px, and on Linux CI
 * the system font makes them about 280. The first cut of the rail fitted with
 * 33 px to spare on the Mac and was 0.56 px too wide on CI.
 *
 * ⚠ WHAT THIS CAN AND CANNOT SEE. It measures the fonts of the machine it runs
 * on. It cannot tell a Mac run that Linux will not fit; only the Linux run can
 * see Linux's font. What it adds there is a margin: a rail that only just fits
 * on CI is one label edit from scrolling, and now says so.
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
  /** The width the tab NEEDS: its label's text, its padding and its border.
   *  Anything the tab is wider than this by is spare width it was handed. */
  needs: number;
}

interface RailGeometry {
  /** The rail's `data-rail` attribute, or null when it has none. */
  attr: string | null;
  railWidth: number;
  railLeft: number;
  railRight: number;
  railScrollWidth: number;
  railClientWidth: number;
  /** The module's own faceplate body: what the rail must not be wider than. */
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
      const cs = getComputedStyle(tab);
      const edges =
        parseFloat(cs.paddingLeft) +
        parseFloat(cs.paddingRight) +
        parseFloat(cs.borderLeftWidth) +
        parseFloat(cs.borderRightWidth);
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
        needs: range.getBoundingClientRect().width + edges,
      };
    });
    return {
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

/** The fitted claim proper: the rail is no wider than the module, and every tab
 *  is in view with nothing to scroll. */
function expectRailFitsTheModule(g: RailGeometry, where: string): void {
  // Geometry first, the marker last: when the shell stops honouring the option
  // the failure must name what the user would see, not an attribute.
  expect(
    g.railWidth,
    `${where}: the rail (${g.railWidth.toFixed(1)} px) is wider than the module's faceplate body ` +
      `(${g.bodyWidth.toFixed(1)} px)`,
  ).toBeLessThanOrEqual(g.bodyWidth + PX);
  expect(
    g.railScrollWidth,
    `${where}: the rail scrolls sideways (needs ${g.railScrollWidth} px, has ${g.railClientWidth} px)`,
  ).toBeLessThanOrEqual(g.railClientWidth);
  for (const t of g.tabs) {
    expect(t.left, `${where}: tab '${t.id}' starts outside the rail`).toBeGreaterThanOrEqual(g.railLeft - PX);
    expect(t.right, `${where}: tab '${t.id}' ends outside the rail`).toBeLessThanOrEqual(g.railRight + PX);
  }
  // …and it fits with room. See MIN_SPARE_PX.
  const spare = g.tabs.reduce((sum, t) => sum + (t.right - t.left - t.needs), 0);
  expect(
    spare,
    `${where}: the labels fit with only ${spare.toFixed(2)} px to spare ` +
      `(${g.tabs.map((t) => `${t.id} ${(t.right - t.left).toFixed(1)}/${t.needs.toFixed(1)}`).join(', ')}); ` +
      `a slightly wider font or label will push the row past the faceplate`,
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
        widths.push(`${id}: rail ${g.railWidth.toFixed(1)} / body ${g.bodyWidth.toFixed(1)}`);
      }
      test.info().annotations.push({ type: 'rail widths', description: widths.join(' · ') });
    });
  });
}

test.describe('fitted rail — clip player squeezed beside a wider module, 1280×720', () => {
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
    await openPane(page, WIDE);

    // What this guards: a fitted rail that "fits" by SHRINKING its tabs would
    // pass every test above and clip its labels here. The default rail also
    // keeps its labels at this width, so the marker is asserted to make sure
    // it is the fitted layout being measured.
    await expect(async () => {
      const g = await railGeometry(pane);
      // The precondition, asserted so the test cannot pass on an un-squeezed
      // pane: the split gave the clip player LESS than its own faceplate.
      expect(g.paneWidth, 'the split did not squeeze the clip player pane').toBeLessThan(alone.paneWidth - PX);
      expect(g.attr, 'squeezed: the rail is not marked fitted').toBe('fit');
      expectLabelsIntactInOneRow(g, 'squeezed');
      // The rail's box stays inside the pane and inside the module; what it
      // cannot show at this width it scrolls.
      expect(g.railWidth, 'the rail is wider than its pane').toBeLessThanOrEqual(g.paneWidth + PX);
      expect(g.railWidth, 'the rail is wider than the module').toBeLessThanOrEqual(g.bodyWidth + PX);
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
      /wider than the module's faceplate body/,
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
