// e2e/tests/clipplayer-tab-edit.spec.ts
//
// The clip player's EDIT tab, after the owner-accepted redesign (2026-12-19):
// one clip, and everything about it. A clip bar (‹ › through the lane's slots,
// the lane's colour and "L n · S n", and the face's only Now / Queue pair),
// the clip tools, the piano roll, the clip's audio take when it has one, and a
// foot row with EMPTY CLIP.
//
// Driven on the shipping surface: the default rack, the pinned clip player,
// opened with the `c` key. Every test asserts an EFFECT on the node's stored
// data, not that a control exists: a button that is painted and does nothing
// would pass a presence check.
//
// ⚠ THE ROLL TESTS CLICK BY COORDINATE, ON PURPOSE. `locator.click()` scrolls
// its target into view first, so it would find the root row wherever the roll
// had opened and could never see the defect this tab fixes: the roll used to
// open at the top of eight octaves, on C8, and a new clip's first note landed
// far above anything a synth plays. `page.mouse.click(x, y)` clicks what is on
// screen and nothing else.
//
// The other four tabs have their own specs (clipplayer-tab-*.spec.ts).

import { test, expect, type Locator, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { applyCpuThrottle } from '../_helpers/cpu-throttle';

const CLIP = 'pinned-clipplayer';
/** A new clip's root: C3 (`defaultNoteClip` in clip-types.ts). */
const ROOT = 48;

/** `clipIndex(slot, lane) = lane * 64 + slot`. Mirrored: an e2e may not import
 *  from `packages/web`. */
const key = (lane: number, slot: number): number => lane * 64 + slot;

interface Note {
  step: number;
  midi: number;
}
interface StoredClip {
  kind: string;
  steps?: Note[];
  live?: boolean;
}
interface Data {
  clips?: Record<string, StoredClip>;
  audio?: Record<string, StoredClip>;
  playing?: (number | null)[];
  queued?: (number | string | null)[];
}

async function openClipPlayer(page: Page): Promise<Locator> {
  // E2E_CPU_THROTTLE=8 (with E2E_SWIFTSHADER=1) stands in for a starved CI
  // shard on a dev box. A no-op otherwise.
  await applyCpuThrottle(page);
  await page.goto('/rack');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await page.waitForFunction(
    (id) => {
      const w = globalThis as unknown as { __patch?: { nodes: Record<string, unknown> } };
      return !!w.__patch?.nodes[id] && !!w.__patch.nodes['pinned-timelorde'];
    },
    CLIP,
    { timeout: BOOT_MS },
  );
  await page.keyboard.press('c');
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
  await expect(pane.getByTestId('clipplayer-face-deck')).toBeVisible({ timeout: BOOT_MS });
  return pane;
}

const clipData = (page: Page) =>
  page.evaluate((id) => {
    const w = globalThis as unknown as { __patch: { nodes: Record<string, { data?: unknown }> } };
    return JSON.parse(JSON.stringify(w.__patch.nodes[id]?.data ?? {})) as Data;
  }, CLIP);

/** Add clips (and takes) to the pinned clip player, keeping what is there. */
const seed = (page: Page, clips: Record<string, unknown>, audio: Record<string, unknown> = {}) =>
  page.evaluate(
    ({ id, clips, audio }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id]!;
        if (!n.data) n.data = {};
        n.data.clips = { ...((n.data.clips as object | undefined) ?? {}), ...clips };
        if (Object.keys(audio).length) {
          n.data.audio = { ...((n.data.audio as object | undefined) ?? {}), ...audio };
        }
      });
    },
    { id: CLIP, clips, audio },
  );

const noteClip = (midis: number[]) => ({
  kind: 'note',
  lengthSteps: 16,
  root: ROOT,
  scale: 'major',
  loop: true,
  steps: midis.map((midi, i) => ({ step: i, midi, velocity: 100, lengthSteps: 1 })),
});

/** Double-click a pad on the Play tab: opens that clip on the Edit tab. */
async function openClip(pane: Locator, lane: number, slot: number): Promise<void> {
  await pane.getByTestId(`clipplayer-pad-${key(lane, slot)}`).dblclick();
  await expect(pane.getByTestId('faceplate-tab-edit')).toHaveAttribute('aria-selected', 'true');
  await expect(pane.getByTestId('clipplayer-face-editor')).toBeVisible();
  await expect(pane.getByTestId(`clipplayer-edit-id-${CLIP}`)).toHaveText(`L${lane + 1}·S${slot + 1}`);
}

/** The pitches of the rows that are WHOLLY on screen in the roll, top first. */
const rowsOnScreen = (pane: Locator) =>
  pane.getByTestId('clipplayer-roll-scroll').evaluate((el) => {
    const box = el.getBoundingClientRect();
    return Array.from(el.querySelectorAll<HTMLElement>('[data-step="0"][data-midi]'))
      .filter((c) => {
        const r = c.getBoundingClientRect();
        return r.top >= box.top && r.bottom <= box.top + el.clientHeight;
      })
      .map((c) => Number(c.dataset.midi));
  });

/** The cell under the middle of the roll as it stands. The roll's box is
 *  brought into the window first (the dock scrolls, at a short window height);
 *  that moves the box, not the rows inside it, so the roll's own scroll
 *  position is still exactly where it opened. */
const cellMidScreen = async (pane: Locator) => {
  const roll = pane.getByTestId('clipplayer-roll-scroll');
  const opened = await roll.evaluate((el) => el.scrollTop);
  await roll.scrollIntoViewIfNeeded();
  expect(await roll.evaluate((el) => el.scrollTop), 'bringing the roll into the window did not scroll it').toBe(opened);
  return roll.evaluate((el) => {
    const box = el.getBoundingClientRect();
    const x = box.left + 8;
    // Rows have a 2 px gap between them: walk down until a cell is under the point.
    for (let dy = 0; dy < 16; dy++) {
      const y = box.top + el.clientHeight / 2 + dy;
      const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-midi][data-step]');
      if (cell) return { x, y, midi: Number(cell.dataset.midi), step: Number(cell.dataset.step) };
    }
    return null;
  });
};

const notesOf = async (page: Page, k: number): Promise<Note[] | undefined> =>
  (await clipData(page)).clips?.[String(k)]?.steps?.map((n) => ({ step: n.step, midi: n.midi }));

test.describe('clip player: the Edit tab', () => {
  test('a new clip opens on its root, and a click on screen writes a note near it', async ({ page }) => {
    const pane = await openClipPlayer(page);
    await openClip(pane, 0, 0);

    // The root row is on screen and the top of the grid is not.
    await expect.poll(() => rowsOnScreen(pane), { message: 'the root row is on screen' }).toContain(ROOT);
    const shown = await rowsOnScreen(pane);
    expect(Math.max(...shown), `rows on screen: ${shown.join(' ')}`).toBeLessThan(ROOT + 24);

    // Click what is on screen. No scrolling: see the header.
    const at = await cellMidScreen(pane);
    if (!at) throw new Error('no cell under the middle of the roll');
    expect(Math.abs(at.midi - ROOT), `the middle of the roll is at midi ${at.midi}`).toBeLessThanOrEqual(12);
    await page.mouse.click(at.x, at.y);
    await expect.poll(() => notesOf(page, key(0, 0))).toEqual([{ step: at.step, midi: at.midi }]);
  });

  test('a clip with notes opens on its lowest note', async ({ page }) => {
    const pane = await openClipPlayer(page);
    // Slot 2 sits two octaves above the root, slot 3 two below it. Neither
    // pitch is on screen when the roll is on the root, so each has to move it.
    await seed(page, { [key(0, 1)]: noteClip([84, 91]), [key(0, 2)]: noteClip([31, 24]) });
    await openClip(pane, 0, 0);
    await expect.poll(() => rowsOnScreen(pane)).toContain(ROOT);
    expect(await rowsOnScreen(pane)).not.toContain(84);

    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect.poll(() => rowsOnScreen(pane), { message: 'slot 2 opens on its lowest note' }).toContain(84);
    expect(await rowsOnScreen(pane)).not.toContain(ROOT);

    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect.poll(() => rowsOnScreen(pane), { message: 'slot 3 opens on its lowest note' }).toContain(24);
  });

  test('‹ › step through the lane, and a note lands in the clip they show', async ({ page }) => {
    const pane = await openClipPlayer(page);
    await openClip(pane, 1, 0);
    const id = pane.getByTestId(`clipplayer-edit-id-${CLIP}`);
    const bar = pane.getByTestId('clipplayer-face-editor').getByRole('group');
    const rootCell = pane.locator(`[data-testid^="clipplayer-cell-"][data-midi="${ROOT}"][data-step="3"]`);
    await expect(bar).toHaveAttribute('aria-label', /^channel 2 slot 1, root C3,/i);

    // Stepping is selection only: it writes nothing to the rack.
    const before = JSON.stringify(await clipData(page));
    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect(id).toHaveText('L2·S2');
    await expect(bar).toHaveAttribute('aria-label', /^channel 2 slot 2,/);
    expect(JSON.stringify(await clipData(page))).toBe(before);

    // The slot is empty, so there is nothing to launch or to empty yet.
    await expect(pane.getByTestId('clipplayer-edit-now')).toBeDisabled();
    await expect(pane.getByTestId('clipplayer-edit-queue')).toBeDisabled();
    await expect(pane.getByTestId('clipplayer-clear')).toBeDisabled();

    // The first note makes the clip, in slot 2 and nowhere else.
    await rootCell.click();
    await expect.poll(() => notesOf(page, key(1, 1))).toEqual([{ step: 3, midi: ROOT }]);
    expect(await notesOf(page, key(1, 0))).toEqual([]);
    await expect(pane.getByTestId('clipplayer-edit-queue')).toBeEnabled();

    // ‹ twice from slot 2 wraps past slot 1 to the lane's LAST slot, 64, not
    // to slot 8: the Play grid shows eight slots but the lane has 64, and this
    // is the only control on screen that reaches the rest (the SLOT picker it
    // replaced listed all of them).
    await pane.getByTestId(`clipplayer-edit-prev-${CLIP}`).click();
    await expect(id).toHaveText('L2·S1');
    await pane.getByTestId(`clipplayer-edit-prev-${CLIP}`).click();
    await expect(id).toHaveText('L2·S64');
    await rootCell.click();
    await expect.poll(() => notesOf(page, key(1, 63))).toEqual([{ step: 3, midi: ROOT }]);
    // …and › from slot 64 wraps forward to slot 1.
    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect(id).toHaveText('L2·S1');

    // Shift-click moves a grid's worth: slot 1 to slot 9, the first slot the
    // Play grid does not show. A note written there lands there.
    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click({ modifiers: ['Shift'] });
    await expect(id).toHaveText('L2·S9');
    await expect(bar).toHaveAttribute('aria-label', /^channel 2 slot 9,/);
    await rootCell.click();
    await expect.poll(() => notesOf(page, key(1, 8))).toEqual([{ step: 3, midi: ROOT }]);
    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect(id).toHaveText('L2·S10');
    await pane.getByTestId(`clipplayer-edit-prev-${CLIP}`).click({ modifiers: ['Shift'] });
    await expect(id).toHaveText('L2·S2');
  });

  test('QUEUE and NOW launch the clip being edited', async ({ page }) => {
    // A BOUND, not a claim: nothing here asserts how long a launch takes.
    //
    // This is the one test in the file that runs the audio engine, and with it
    // running a loaded CI shard needs seconds for one click. On this test's
    // second CI run it went `timedOut -> passed`: every step completed (clicks
    // of 3.6 s and 10.2 s, an evaluate of 3.3 s) and the default 30 s was gone
    // one assertion from the end. Its two launch waits are bounded at 20 s
    // each, which a 30 s budget could never have covered. So it takes the
    // suite's shared bound for that case (boot-budget.ts): 30 s on a dev box,
    // 90 s on CI.
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS);
    const pane = await openClipPlayer(page);
    await seed(page, { [key(0, 1)]: noteClip([60]) });
    await openClip(pane, 0, 0);
    // Clips only advance once the audio engine is up. In the app that happens
    // when the first module is added or audio is switched on; a bare default
    // rack has neither, so start it through the same seam `spawnPatch` uses.
    await page.evaluate(async () => {
      await (globalThis as unknown as { __ensureEngine: () => Promise<unknown> }).__ensureEngine();
    });
    await expect(pane.getByTestId(`clipplayer-transport-${CLIP}`)).toHaveAttribute('title', /^Stop transport/);
    const playing = async () => (await clipData(page)).playing?.[0] ?? null;

    await pane.getByTestId('clipplayer-edit-queue').click();
    await expect.poll(playing, { timeout: 20_000, message: 'QUEUE starts slot 1' }).toBe(0);

    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect(pane.getByTestId(`clipplayer-edit-id-${CLIP}`)).toHaveText('L1·S2');
    await pane.getByTestId('clipplayer-edit-now').click();
    await expect.poll(playing, { timeout: 20_000, message: 'NOW jumps to slot 2' }).toBe(1);

    // One pair on the whole face.
    await expect(pane.locator('[data-testid="clipplayer-edit-now"]')).toHaveCount(1);
    await expect(pane.locator('[data-testid^="clipplayer-audio-now"], [data-testid^="clipplayer-audio-queue"]')).toHaveCount(0);
  });

  test('EMPTY CLIP removes the notes and keeps the clip', async ({ page }) => {
    const pane = await openClipPlayer(page);
    await seed(page, { [key(0, 0)]: noteClip([48, 52, 55]) });
    await openClip(pane, 0, 0);
    expect(await notesOf(page, key(0, 0))).toHaveLength(3);

    const empty = pane.getByTestId('clipplayer-clear');
    await expect(empty).toHaveText('EMPTY CLIP');
    await empty.click();
    await expect.poll(() => notesOf(page, key(0, 0))).toEqual([]);
    // The clip is still there: its pad stays a clip, and it can still be queued.
    expect((await clipData(page)).clips?.[String(key(0, 0))]?.kind).toBe('note');
    await expect(pane.getByTestId('clipplayer-edit-queue')).toBeEnabled();
  });

  test('a clip with an audio take says what it plays and where; a clip without one does not', async ({ page }) => {
    const pane = await openClipPlayer(page);
    await seed(
      page,
      { [key(2, 0)]: noteClip([60]), [key(2, 1)]: noteClip([62]) },
      {
        [key(2, 0)]: {
          kind: 'audio', mediaId: 'e2e-edit-tab-take', lengthSteps: 16, frames: 14_400,
          sampleRate: 48_000, channels: 2, format: 'pcm-f32', takeAt: 1,
        },
      },
    );
    await openClip(pane, 2, 0);
    const take = pane.getByTestId('clipplayer-audio-panel');
    await expect(take).toBeVisible();
    await expect(take.getByTestId('clipplayer-take-route')).toHaveText('→ MIXMSTRS 3');

    // The switch writes which layer the clip plays.
    const notes = take.getByTestId('clipplayer-source-notes');
    const audio = take.getByTestId('clipplayer-source-recorded');
    await expect(audio).toHaveText('AUDIO TAKE');
    const live = async () => (await clipData(page)).audio?.[String(key(2, 0))]?.live === true;
    await notes.click();
    await expect.poll(live, { message: 'NOTES plays the notes' }).toBe(true);
    await expect(notes).toHaveAttribute('aria-pressed', 'true');
    await audio.click();
    await expect.poll(live, { message: 'AUDIO TAKE plays the take' }).toBe(false);
    await expect(audio).toHaveAttribute('aria-pressed', 'true');

    // Recording and replacing a take belong to the Audio Recorder tab, and
    // picking a clip belongs to the pads and ‹ ›: none of it is in here.
    for (const gone of [
      'clipplayer-replace-take', 'clipplayer-selected-record', 'clipplayer-confirm-replace',
      'clipplayer-record-status', 'clipplayer-audio-now', 'clipplayer-audio-queue',
    ]) {
      await expect(take.getByTestId(gone), gone).toHaveCount(0);
    }
    await expect(take.getByRole('combobox')).toHaveCount(0);

    // The next slot has notes and no take: no take section at all.
    await pane.getByTestId(`clipplayer-edit-next-${CLIP}`).click();
    await expect(pane.getByTestId(`clipplayer-edit-id-${CLIP}`)).toHaveText('L3·S2');
    await expect(pane.getByTestId('clipplayer-audio-panel')).toHaveCount(0);
  });
});
