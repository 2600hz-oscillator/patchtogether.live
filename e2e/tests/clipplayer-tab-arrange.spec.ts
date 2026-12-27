// e2e/tests/clipplayer-tab-arrange.spec.ts
//
// The clip player's ARRANGE tab, driven on the real faceplate.
//
// The tab is the arranger: a switch for what drives playback, the record mode,
// the recorded launches as an inline timeline, the scene chain, and the printed
// song folded away at the bottom. Every control here writes `node.data`, so
// every test asserts the stored value it changed, not that a button exists.
//
// No TIMELORDE in these racks: the clip player free-runs at its 120 bpm
// fallback, so song time advances and scenes count without a transport to
// start. Nothing waits on a duration; each wait is on stored data or on
// something the page paints.

import { test, expect } from './_fixtures';
import { type Locator, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';

test.describe.configure({ mode: 'parallel' });

const CP = 'cp';

type ArrEvent = { beat: number; lane: number; slot: number | 'stop' };
type CPData = {
  clips?: Record<string, unknown>;
  arrangement?: { events?: ArrEvent[]; lengthBeats?: number };
  clipMode?: string;
  recordMode?: string;
  recording?: boolean;
  playing?: (number | null)[];
  sceneRepeats?: Record<string, number>;
  songRec?: { armed?: boolean; mode?: string; recorderId?: number } | null;
  song?: unknown;
  sv?: number;
};
type W = {
  __patch: { nodes: Record<string, { data?: CPData }> };
  __ydoc: { transact: (fn: () => void) => void };
};

async function readData(page: Page): Promise<CPData> {
  return page.evaluate((id) => {
    const w = globalThis as unknown as W;
    return JSON.parse(JSON.stringify(w.__patch.nodes[id]?.data ?? {})) as CPData;
  }, CP);
}

/** Write fields straight onto the node, in one transaction, as a peer would. */
async function seed(page: Page, fields: CPData): Promise<void> {
  await page.evaluate(
    ({ id, fields }) => {
      const w = globalThis as unknown as W;
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id];
        if (!n.data) n.data = {};
        Object.assign(n.data, JSON.parse(JSON.stringify(fields)));
      });
    },
    { id: CP, fields },
  );
}

/** Note clips at flat indices (lane * 64 + slot), in the current key schema. */
function clipsAt(indices: number[], lengthSteps = 16): CPData {
  const clips: Record<string, unknown> = {};
  for (const i of indices) {
    clips[String(i)] = {
      kind: 'note',
      lengthSteps,
      root: 48,
      loop: true,
      steps: [{ step: 0, midi: 60, velocity: 127, lengthSteps: 1 }],
    };
  }
  return { clips, sv: 2 };
}

/** lane 0: slot 0 over bars 1–2, slot 1 over bars 3–4. lane 1: slot 0 for one
 *  bar, then stopped. Four bars long. */
const THREE_BLOCKS: CPData['arrangement'] = {
  events: [
    { beat: 0, lane: 0, slot: 0 },
    { beat: 8, lane: 0, slot: 1 },
    { beat: 0, lane: 1, slot: 0 },
    { beat: 4, lane: 1, slot: 'stop' },
  ],
  lengthBeats: 16,
};

async function spawn(page: Page, params: Record<string, number> = {}): Promise<void> {
  await spawnPatch(page, [
    { id: CP, type: 'clipplayer', position: { x: 80, y: 80 }, domain: 'audio', params },
  ]);
}

function pane(page: Page): Locator {
  return page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CP}"]`);
}

async function showTab(page: Page, id: string): Promise<void> {
  const tab = pane(page).getByTestId(`faceplate-tab-${id}`);
  await tab.click();
  await expect(tab, `the ${id} tab opens`).toHaveAttribute('aria-selected', 'true');
}

/** Open the clip player's dock view on the Arrange tab. */
async function openArrange(page: Page): Promise<Locator> {
  const tile = page.locator(`.svelte-flow__node[data-id="${CP}"] [data-testid="module-shell"]`);
  await expect(tile).toBeVisible();
  await tile.getByTestId('shell-open-dock').click();
  await expect(pane(page)).toBeVisible();
  await showTab(page, 'arrange');
  const tab = pane(page).getByTestId('clipplayer-face-arrange');
  await expect(tab).toBeVisible();
  return tab;
}

const events = async (page: Page) => (await readData(page)).arrangement?.events ?? [];
/** Events in one fixed order. A write stores them sorted by beat, so two lists
 *  that hold the same launches can differ in order. */
const inOrder = (evs: ArrEvent[]) =>
  [...evs].sort((a, b) => a.lane - b.lane || a.beat - b.beat).map((e) => `${e.lane}@${e.beat}=${e.slot}`);
const blocks = (tab: Locator) => tab.getByTestId('clipplayer-arrange-block');
const block = (tab: Locator, lane: number, start: number) =>
  tab.locator(`[data-testid="clipplayer-arrange-block"][data-lane="${lane}"][data-start="${start}"]`);

test('PLAYS FROM writes what drives playback, and shows it', async ({ page, rack }) => {
  await spawn(page);
  const tab = await openArrange(page);
  const session = tab.getByTestId(`clipplayer-plays-session-${CP}`);
  const arrangement = tab.getByTestId(`clipplayer-plays-arrangement-${CP}`);

  // A fresh player has no stored mode: that is the session.
  expect((await readData(page)).clipMode).toBeUndefined();
  await expect(session).toHaveAttribute('aria-pressed', 'true');
  await expect(arrangement).toHaveAttribute('aria-pressed', 'false');

  await arrangement.click();
  await expect.poll(async () => (await readData(page)).clipMode).toBe('arrangement');
  await expect(arrangement).toHaveAttribute('aria-pressed', 'true');
  await expect(session).toHaveAttribute('aria-pressed', 'false');
  await expect(tab.getByTestId(`clipplayer-plays-${CP}`)).toHaveAttribute('data-mode', 'arrangement');
  // The one-button toggle this switch replaced is gone from the whole face.
  await expect(pane(page).getByTestId(`clipplayer-mode-${CP}`)).toHaveCount(0);

  // Pressing the side that is already lit keeps it there: a switch, not a toggle.
  await arrangement.click();
  await expect.poll(async () => (await readData(page)).clipMode).toBe('arrangement');

  await session.click();
  await expect.poll(async () => (await readData(page)).clipMode).toBe('session');
  await expect(session).toHaveAttribute('aria-pressed', 'true');

  // A change made elsewhere (a collaborator, the Launchpad) shows here too.
  await seed(page, { clipMode: 'arrangement' });
  await expect(arrangement).toHaveAttribute('aria-pressed', 'true');
});

test('record mode writes Replace or Overdub', async ({ page, rack }) => {
  await spawn(page);
  const tab = await openArrange(page);
  const replace = tab.getByTestId(`clipplayer-recmode-replace-${CP}`);
  const overdub = tab.getByTestId(`clipplayer-recmode-overdub-${CP}`);

  await expect(replace).toHaveAttribute('aria-pressed', 'true');
  await overdub.click();
  await expect.poll(async () => (await readData(page)).recordMode).toBe('overdub');
  await expect(overdub).toHaveAttribute('aria-pressed', 'true');
  await expect(replace).toHaveAttribute('aria-pressed', 'false');
  await expect(tab.getByTestId(`clipplayer-recmode-switch-${CP}`)).toHaveAttribute('data-mode', 'overdub');
  await expect(pane(page).getByTestId(`clipplayer-recmode-${CP}`)).toHaveCount(0);

  await replace.click();
  await expect.poll(async () => (await readData(page)).recordMode).toBe('replace');
  await expect(replace).toHaveAttribute('aria-pressed', 'true');
});

test('a stored arrangement paints one block per launch, placed by its beat', async ({ page, rack }) => {
  await spawn(page);
  await seed(page, { ...clipsAt([0, 1, 64]), arrangement: THREE_BLOCKS });
  const tab = await openArrange(page);

  // Three launches, three blocks. The stop paints nothing: it ends lane 1's block.
  await expect(blocks(tab)).toHaveCount(3);
  await expect(block(tab, 0, 0)).toHaveText('1');
  await expect(block(tab, 0, 8)).toHaveText('2');
  await expect(block(tab, 1, 0)).toHaveText('1');
  await expect(tab.getByTestId(`clipplayer-arrange-bars-${CP}`)).toHaveText('4');

  const tl = (await tab.getByTestId(`clipplayer-arrange-tl-${CP}`).boundingBox())!;
  const frac = async (lane: number, start: number) => {
    const b = (await block(tab, lane, start).boundingBox())!;
    return { left: (b.x - tl.x) / tl.width, width: b.width / tl.width };
  };
  const first = await frac(0, 0);
  const second = await frac(0, 8);
  const short = await frac(1, 0);
  expect(first.left).toBeCloseTo(0, 1);
  expect(first.width).toBeCloseTo(0.5, 1);
  expect(second.left).toBeCloseTo(0.5, 1);
  expect(second.width).toBeCloseTo(0.5, 1);
  // Lane 1 was stopped after one bar: its block is a quarter of the loop.
  expect(short.width).toBeCloseTo(0.25, 1);

  // An empty arrangement paints none (the control for the count above).
  await seed(page, { arrangement: { events: [], lengthBeats: 16 } });
  await expect(blocks(tab)).toHaveCount(0);
});

test('select a block, step its slot, delete it', async ({ page, rack }) => {
  await spawn(page);
  await seed(page, { ...clipsAt([0, 1, 64]), arrangement: THREE_BLOCKS });
  const tab = await openArrange(page);
  const second = block(tab, 0, 8);
  const slotAt = async (lane: number, beat: number) =>
    (await events(page)).find((e) => e.lane === lane && e.beat === beat)?.slot;

  // Nothing is selected, so there is nothing to step or delete.
  await expect(tab.getByTestId(`clipplayer-arrange-del-${CP}`)).toHaveCount(0);

  await second.click();
  await expect(second).toHaveAttribute('aria-pressed', 'true');
  await expect(tab.getByTestId(`clipplayer-arrange-slot-${CP}`)).toHaveText('SLOT 2');
  // Selecting writes nothing.
  expect(await events(page)).toEqual(THREE_BLOCKS!.events);

  await tab.getByTestId(`clipplayer-arrange-slot-next-${CP}`).click();
  await expect.poll(() => slotAt(0, 8)).toBe(2);
  await expect(tab.getByTestId(`clipplayer-arrange-slot-${CP}`)).toHaveText('SLOT 3');
  await expect(second).toHaveText('3');

  await tab.getByTestId(`clipplayer-arrange-slot-prev-${CP}`).click();
  await tab.getByTestId(`clipplayer-arrange-slot-prev-${CP}`).click();
  await expect.poll(() => slotAt(0, 8)).toBe(0);
  // Only the selected block changed.
  expect(await slotAt(0, 0)).toBe(0);
  expect(await slotAt(1, 0)).toBe(0);

  await tab.getByTestId(`clipplayer-arrange-del-${CP}`).click();
  await expect.poll(async () => (await events(page)).length).toBe(3);
  expect((await events(page)).some((e) => e.lane === 0 && e.beat === 8)).toBe(false);
  await expect(blocks(tab)).toHaveCount(2);
  // The selection went with the block.
  await expect(tab.getByTestId(`clipplayer-arrange-del-${CP}`)).toHaveCount(0);
});

test('dragging a block moves its launch, snapped to the bar or the beat', async ({ page, rack }) => {
  await spawn(page);
  await seed(page, { ...clipsAt([0, 1, 64]), arrangement: THREE_BLOCKS });
  const tab = await openArrange(page);
  const tl = (await tab.getByTestId(`clipplayer-arrange-tl-${CP}`).boundingBox())!;
  const beatPx = tl.width / 16;
  const beatOf = async (slot: number) =>
    (await events(page)).find((e) => e.lane === 0 && e.slot === slot)?.beat;

  const drag = async (from: Locator, byBeats: number) => {
    const b = (await from.boundingBox())!;
    const x = b.x + 6;
    const y = b.y + b.height / 2;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + byBeats * beatPx, y, { steps: 8 });
    await page.mouse.up();
  };

  // BAR snap (the default): 3 beats left of beat 8 is 5, which snaps to bar 2 (beat 4).
  await drag(block(tab, 0, 8), -3);
  await expect.poll(() => beatOf(1)).toBe(4);
  expect(await beatOf(0), 'the other block did not move').toBe(0);
  expect((await events(page)).length).toBe(4);
  // It is still selected, at the beat it landed on.
  await expect(block(tab, 0, 4)).toHaveAttribute('aria-pressed', 'true');

  // BEAT snap: 3 beats right of beat 4 is beat 7.
  await tab.getByTestId(`clipplayer-arrange-snap-beat-${CP}`).click();
  await drag(block(tab, 0, 4), 3);
  await expect.poll(() => beatOf(1)).toBe(7);

  // A press and release with no movement is a click: nothing is written.
  const before = await events(page);
  await drag(block(tab, 0, 7), 0);
  expect(await events(page)).toEqual(before);
});

test('LENGTH adds and removes whole bars', async ({ page, rack }) => {
  await spawn(page);
  await seed(page, { arrangement: THREE_BLOCKS });
  const tab = await openArrange(page);
  const bars = tab.getByTestId(`clipplayer-arrange-bars-${CP}`);
  const length = async () => (await readData(page)).arrangement?.lengthBeats;

  await expect(bars).toHaveText('4');
  await tab.getByTestId(`clipplayer-arrange-lengthen-${CP}`).click();
  await expect.poll(length).toBe(20);
  await expect(bars).toHaveText('5');

  await tab.getByTestId(`clipplayer-arrange-shorten-${CP}`).click();
  await tab.getByTestId(`clipplayer-arrange-shorten-${CP}`).click();
  await expect.poll(length).toBe(12);
  await expect(bars).toHaveText('3');
  // The launches are untouched by a length change.
  expect(inOrder(await events(page))).toEqual(inOrder(THREE_BLOCKS!.events!));
});

test('FULL EDITOR opens the same arrangement, without its own mode and record buttons', async ({ page, rack }) => {
  await spawn(page);
  await seed(page, { ...clipsAt([0, 1, 64]), arrangement: THREE_BLOCKS });
  const tab = await openArrange(page);

  await tab.getByTestId(`clipplayer-arrange-open-${CP}`).click();
  const editor = page.getByTestId('cliparrange-editor');
  await expect(editor).toBeVisible();
  await expect(editor.locator('.block')).toHaveCount(3);

  // Its copies of the faceplate's mode / record / replace buttons are gone.
  for (const id of ['cliparrange-editor-mode', 'cliparrange-editor-rec', 'cliparrange-editor-recmode']) {
    await expect(editor.getByTestId(id)).toHaveCount(0);
  }
  // What is left still edits the one arrangement: step a slot, then delete.
  await editor.locator('.block').first().click();
  await page.getByTestId('cliparrange-editor-next').click();
  await expect
    .poll(async () => (await events(page)).find((e) => e.lane === 0 && e.beat === 0)?.slot)
    .toBe(1);
  await page.getByTestId('cliparrange-editor-del').click();
  await expect.poll(async () => (await events(page)).length).toBe(3);
  await page.getByTestId('cliparrange-editor-lengthen').click();
  await expect.poll(async () => (await readData(page)).arrangement?.lengthBeats).toBe(20);

  // Closed with its own button (Escape would close the dock view under it too).
  await page.getByTestId('cliparrange-editor-close').click();
  await expect(editor).toBeHidden();
  // The inline timeline shows what the big editor did.
  await expect(blocks(tab)).toHaveCount(2);
  await expect(tab.getByTestId(`clipplayer-arrange-bars-${CP}`)).toHaveText('5');
});

test('the header record button is what this tab reports', async ({ page, rack }) => {
  await spawn(page, { quantize: 0 });
  await seed(page, clipsAt([0]));
  const tab = await openArrange(page);
  const msg = tab.getByTestId(`clipplayer-arrange-msg-${CP}`);

  await expect(msg).toHaveAttribute('data-recording', '0');
  await expect(msg).toContainText('Press ● in the header');

  await pane(page).getByTestId(`clipplayer-record-${CP}`).click();
  await expect.poll(async () => (await readData(page)).recording).toBe(true);
  await expect(msg).toHaveAttribute('data-recording', '1');
  await expect(msg).toContainText('Recording');
});

test('the playhead runs while the arrangement drives playback, and only then', async ({ page, rack }) => {
  await spawn(page);
  await seed(page, { ...clipsAt([0, 1, 64]), arrangement: THREE_BLOCKS });
  const tab = await openArrange(page);
  const head = tab.getByTestId(`clipplayer-arrange-playhead-${CP}`);

  // Session: the clock is running (free-run) and there is no playhead.
  await expect(head).toHaveAttribute('data-on', '0');
  await expect(head).toBeHidden();

  await tab.getByTestId(`clipplayer-plays-arrangement-${CP}`).click();
  await expect(head).toHaveAttribute('data-on', '1');
  await expect(head).toBeVisible();
  // It moves: two readings of its position differ.
  const left = () => head.evaluate((el) => (el as HTMLElement).style.left);
  const first = await left();
  await expect.poll(left, { message: 'the playhead advances with song time' }).not.toBe(first);

  await tab.getByTestId(`clipplayer-plays-session-${CP}`).click();
  await expect(head).toHaveAttribute('data-on', '0');
  await expect(head).toBeHidden();
});

test('the scene chain sets repeat counts, and no longer launches scenes', async ({ page, rack }) => {
  await spawn(page);
  const tab = await openArrange(page);
  const rep = (slot: number) => tab.getByTestId(`clipplayer-scene-repeat-${slot}`);
  const stored = async () => (await readData(page)).sceneRepeats ?? {};

  await expect(tab.locator('[data-testid^="clipplayer-scene-repeat-"]')).toHaveCount(16);
  await expect(rep(2)).toHaveText('∞');

  // ∞ → 2 → 3 → 4 → 8 → ∞, each step stored.
  for (const want of [2, 3, 4, 8]) {
    await rep(2).click();
    await expect.poll(async () => (await stored())['2']).toBe(want);
    await expect(rep(2)).toHaveText(`×${want}`);
  }
  await rep(2).click();
  await expect.poll(async () => '2' in (await stored())).toBe(false);
  await expect(rep(2)).toHaveText('∞');
  // The other scenes were never touched.
  expect(Object.keys(await stored())).toEqual([]);

  // The second ▶ per scene that used to sit here is gone from the whole face.
  await expect(pane(page).locator('[data-testid^="clipplayer-face-scene-go-"]')).toHaveCount(0);
});

test('a counting scene shows the pass it is on, then goes back to its count', async ({ page, rack }) => {
  // quantize off: the scene launch applies at once.
  await spawn(page, { quantize: 0 });
  // Scene 1 and scene 2 each hold a 16-step clip in lane 1. Scene 1 plays twice.
  await seed(page, { ...clipsAt([0, 1]), sceneRepeats: { '0': 2 } });
  const tab = await openArrange(page);
  const rep = tab.getByTestId('clipplayer-scene-repeat-0');

  // At rest: the count, and nothing counting.
  await expect(rep).toHaveText('×2');
  await expect(rep).toHaveAttribute('data-counting', '0');

  await showTab(page, 'play');
  await pane(page).getByTestId('clipplayer-scene-launch-0').click();
  await expect.poll(async () => (await readData(page)).playing?.[0] ?? null).toBe(0);
  await showTab(page, 'arrange');

  // Counting: "1/2" or "2/2", read off the engine.
  await expect(rep).toHaveText(/^[12]\/2$/);
  await expect(rep).toHaveAttribute('data-counting', '1');
  // A scene that is not counting keeps its own label.
  await expect(tab.getByTestId('clipplayer-scene-repeat-1')).toHaveText('∞');

  // After two passes the chain hands over to scene 2, and scene 1 reads ×2 again.
  await expect
    .poll(async () => (await readData(page)).playing?.[0] ?? null, { timeout: 30_000 })
    .toBe(1);
  await expect(rep).toHaveText('×2');
  await expect(rep).toHaveAttribute('data-counting', '0');
});

test('PRINT keeps the printed-song controls, and they write what the header ones did', async ({ page, rack }) => {
  await spawn(page);
  const tab = await openArrange(page);
  const print = tab.getByTestId(`clipplayer-print-${CP}`);
  const info = tab.getByTestId(`clipplayer-song2-info-${CP}`);
  const play = tab.getByTestId(`clipplayer-song2-mode-${CP}`);
  const rec = tab.getByTestId(`clipplayer-song2-rec-${CP}`);

  // Folded away until asked for.
  await expect(play).toBeHidden();
  await expect(info).toHaveText('empty');
  await print.locator('summary').click();
  await expect(play).toBeVisible();

  // PLAY PRINT: the print drives playback, so neither side of PLAYS FROM is lit.
  await play.click();
  await expect.poll(async () => (await readData(page)).clipMode).toBe('song');
  await expect(play).toHaveAttribute('aria-pressed', 'true');
  await expect(tab.getByTestId(`clipplayer-plays-session-${CP}`)).toHaveAttribute('aria-pressed', 'false');
  await expect(tab.getByTestId(`clipplayer-plays-arrangement-${CP}`)).toHaveAttribute('aria-pressed', 'false');
  await play.click();
  await expect.poll(async () => (await readData(page)).clipMode).toBe('session');

  // Record mode first (it must survive arming), then ● PRINT.
  await tab.getByTestId(`clipplayer-song2-recmode-overdub-${CP}`).click();
  await expect.poll(async () => (await readData(page)).songRec?.mode).toBe('overdub');
  await rec.click();
  await expect.poll(async () => (await readData(page)).songRec?.armed).toBe(true);
  const armed = (await readData(page)).songRec!;
  expect(armed.mode, 'arming keeps the chosen mode').toBe('overdub');
  expect(typeof armed.recorderId, 'arming stamps who is recording').toBe('number');
  await expect(rec).toHaveAttribute('aria-pressed', 'true');

  // Disarm. That clears the stored record state, mode included (it always
  // did), so the switch reads Replace again.
  await rec.click();
  await expect.poll(async () => (await readData(page)).songRec ?? null).toBeNull();
  await expect(rec).toHaveAttribute('aria-pressed', 'false');
  const replace = tab.getByTestId(`clipplayer-song2-recmode-replace-${CP}`);
  const overdub = tab.getByTestId(`clipplayer-song2-recmode-overdub-${CP}`);
  await expect(replace).toHaveAttribute('aria-pressed', 'true');
  // Pressing the lit side writes nothing; the other side and back both write.
  await replace.click();
  expect((await readData(page)).songRec ?? null).toBeNull();
  await overdub.click();
  await expect.poll(async () => (await readData(page)).songRec?.mode).toBe('overdub');
  await replace.click();
  await expect.poll(async () => (await readData(page)).songRec?.mode).toBe('replace');
  expect((await readData(page)).songRec?.armed ?? false, 'changing the mode does not arm').toBe(false);

  // The size of what is printed is painted in the heading.
  const ev = (beat: number) => ({ beat, midi: 60, velocity: 100, lengthBeats: 1 });
  await seed(page, {
    song: { v: 1, lengthBeats: 0, loop: true, notes: { '0': { events: [ev(0), ev(4), ev(17)] }, '3': { events: [ev(2)] } } },
  });
  await expect(info).toHaveText('5 bars · 4 notes');
});
