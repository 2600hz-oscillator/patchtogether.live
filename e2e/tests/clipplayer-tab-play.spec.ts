// e2e/tests/clipplayer-tab-play.spec.ts
//
// The clip player's HEADER and its PLAY tab, after the owner-accepted redesign
// (2026-12-19): five tabs with one job each, a header that is one transport
// row and one lamp strip, and a Play tab that holds only what you touch while
// performing.
//
// Driven on the shipping surface: the default rack, the pinned clip player,
// opened with the `c` key. Every test asserts an EFFECT on the node's stored
// data (or on TIMELORDE's), not that a control exists: a button that is
// painted and does nothing would pass a presence check.
//
// The other four tabs have their own specs (clipplayer-tab-*.spec.ts).

import { test, expect, type Locator, type Page } from '@playwright/test';
import { BOOT_MS, SLOW_BOOT_TEST_TIMEOUT_MS } from '../_helpers/boot-budget';
import { applyCpuThrottle } from '../_helpers/cpu-throttle';

const CLIP = 'pinned-clipplayer';
const NOTE_CLIP = { kind: 'note', lengthSteps: 16, root: 60, steps: [{ step: 0, midi: 60, velocity: 100 }] };

type Data = Record<string, unknown>;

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
    const w = globalThis as unknown as { __patch: { nodes: Record<string, { data?: Data }> } };
    return JSON.parse(JSON.stringify(w.__patch.nodes[id]?.data ?? {})) as Data;
  }, CLIP);

const writeClipData = (page: Page, d: Data) =>
  page.evaluate(
    ({ id, d }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Data }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id]!;
        if (!n.data) n.data = {};
        for (const [k, v] of Object.entries(d)) n.data[k] = v;
      });
    },
    { id: CLIP, d },
  );

const storedBpm = (page: Page) =>
  page.evaluate(() => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { type?: string; params?: Record<string, number> }> };
    };
    const t = Object.values(w.__patch.nodes).find((n) => n.type === 'timelorde');
    return t?.params?.bpm ?? null;
  });

async function selectTab(pane: Locator, id: string): Promise<void> {
  const tab = pane.getByTestId(`faceplate-tab-${id}`);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

test.describe('clip player: five tabs and the header', () => {
  test('five tabs in the accepted order, Play first, and the header stays on every one', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const tabs = pane.locator('[data-testid^="faceplate-tab-"]');
    expect((await tabs.allTextContents()).map((t) => t.trim())).toEqual([
      'play', 'edit', 'audio recorder', 'arrange', 'setup',
    ]);
    await expect(pane.getByTestId('faceplate-tab-play')).toHaveAttribute('aria-selected', 'true');

    for (const id of ['edit', 'rec', 'arrange', 'setup', 'play']) {
      await selectTab(pane, id);
      await expect(pane.getByTestId(`clipplayer-transport-${CLIP}`), `transport on the ${id} tab`).toBeVisible();
      await expect(pane.getByTestId(`clipplayer-lamp-drive-${CLIP}`), `lamp strip on the ${id} tab`).toBeVisible();
    }
  });

  test('the header is two rows; what left it is not in it', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const deck = pane.getByTestId('clipplayer-face-deck');
    // Control: the things that stay ARE found by this very query shape.
    for (const kept of ['clipplayer-transport-', 'clipplayer-record-', 'clipplayer-tempo-', 'clipplayer-strip-6-']) {
      await expect(deck.locator(`[data-testid^="${kept}"]`).first(), kept).toBeVisible();
    }
    for (const gone of [
      'clipplayer-reset', 'clipplayer-grid-', 'clipplayer-stopall-', 'clipplayer-mode-', 'clipplayer-recmode-',
      'clipplayer-arrange-open-', 'clipplayer-song2-', 'clipplayer-auto-override-', 'clipplayer-auto-assigned-',
    ]) {
      await expect(deck.locator(`[data-testid^="${gone}"]`), `${gone} left the header`).toHaveCount(0);
    }
    // Two rows: the lamp strip sits wholly under the transport row, and the
    // header is no taller than those two rows need.
    const [row, strip, box] = await Promise.all([
      deck.getByRole('toolbar').boundingBox(),
      deck.getByTestId(`clipplayer-lamp-drive-${CLIP}`).boundingBox(),
      deck.boundingBox(),
    ]);
    if (!row || !strip || !box) throw new Error('header is not laid out');
    expect(strip.y).toBeGreaterThanOrEqual(row.y + row.height);
    expect(box.height).toBeLessThan(60);
  });

  test('the tempo number is painted, on a fresh rack too, and the two buttons change TIMELORDE', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const readout = pane.getByTestId(`clipplayer-tempo-${CLIP}`);
    // A fresh rack stores no bpm (a param at its default is absent), and the
    // number is there anyway: that was the old lamp's blind spot.
    expect(await storedBpm(page)).toBeNull();
    await expect(readout).toHaveText(/^\d+$/);
    const start = Number(await readout.textContent());

    await pane.getByTestId(`clipplayer-tempo-up-${CLIP}`).click();
    await expect(readout).toHaveText(String(start + 2));
    expect(await storedBpm(page)).toBe(start + 2);

    await pane.getByTestId(`clipplayer-tempo-down-${CLIP}`).click();
    await pane.getByTestId(`clipplayer-tempo-down-${CLIP}`).click();
    await expect(readout).toHaveText(String(start - 2));
    expect(await storedBpm(page)).toBe(start - 2);
  });

  test('the record button records the arrangement, and its lamp says so', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const rec = pane.getByTestId(`clipplayer-record-${CLIP}`);
    const lamp = pane.getByTestId(`clipplayer-lamp-arrrec-${CLIP}`);
    await expect(lamp).toHaveAttribute('data-lit', '0');

    await rec.click();
    await expect.poll(async () => (await clipData(page)).recording).toBe(true);
    await expect(rec).toHaveAttribute('aria-pressed', 'true');
    await expect(lamp).toHaveAttribute('data-lit', '1');

    await rec.click();
    await expect.poll(async () => (await clipData(page)).recording).toBe(false);
    await expect(lamp).toHaveAttribute('data-lit', '0');
  });

  test('the lamps follow what is driving and what is armed, and open the tab that sets it', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const drive = pane.getByTestId(`clipplayer-lamp-drive-${CLIP}`);
    await expect(drive).toHaveAttribute('data-drive', 'session');
    await writeClipData(page, { clipMode: 'arrangement' });
    await expect(drive).toHaveAttribute('data-drive', 'arrange');
    await expect(drive).toHaveText('ARRANGE');
    await writeClipData(page, { clipMode: 'session' });
    await expect(drive).toHaveText('SESSION');

    // Armed lanes are counted from the stored arms, whichever tab set them.
    const audio = pane.getByTestId(`clipplayer-lamp-audio-${CLIP}`);
    await expect(audio).toHaveAttribute('data-count', '0');
    await expect(audio).toHaveText('AUDIO');
    await writeClipData(page, { recArm: { '1': true, '4': true } });
    await expect(audio).toHaveAttribute('data-count', '2');
    await expect(audio).toHaveText('AUDIO 2');

    await audio.click();
    await expect(pane.getByTestId('faceplate-tab-rec')).toHaveAttribute('aria-selected', 'true');
    await drive.click();
    await expect(pane.getByTestId('faceplate-tab-arrange')).toHaveAttribute('aria-selected', 'true');
  });
});

test.describe('clip player: the Play tab', () => {
  test('mute above the grid, stop under it, and none of the recorder rows', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const grid = pane.getByTestId('clipplayer-face-grid');
    const y = async (testid: string) => {
      // From the pane: the stop row sits in the pane's foot, outside the grid.
      const b = await pane.getByTestId(testid).boundingBox();
      if (!b) throw new Error(`${testid} is not laid out`);
      return b;
    };
    const [chip, mute, firstPad, lastPad, stop, stopAll] = await Promise.all([
      y('clipplayer-lane-chip-0'), y('clipplayer-mute-0'), y('clipplayer-pad-0'),
      y('clipplayer-pad-7'), y('clipplayer-stop-0'), y(`clipplayer-stopall-${CLIP}`),
    ]);
    expect(chip.y).toBeLessThan(mute.y);
    expect(mute.y + mute.height).toBeLessThanOrEqual(firstPad.y);
    // Under the region the grid scrolls in, so no pad can cover it.
    const scroller = await pane.locator('.faceplate-scroll').boundingBox();
    if (!scroller) throw new Error('the scroll region is not laid out');
    expect(stop.y).toBeGreaterThanOrEqual(scroller.y + scroller.height);
    // Lane 1's chip, mute, pads and stop are one column.
    for (const b of [mute, firstPad, lastPad, stop]) expect(b.x).toBe(chip.x);
    // Stop-all is in the row's corner: same row as stop, left of lane 1.
    expect(stopAll.y).toBe(stop.y);
    expect(stopAll.x).toBeLessThan(stop.x);

    for (const moved of ['clipplayer-rec-arm-', 'clipplayer-rec-mode-', 'clipplayer-color-', 'clipplayer-session-auto-arm-']) {
      await expect(grid.locator(`[data-testid^="${moved}"]`), `${moved} left the Play tab`).toHaveCount(0);
    }
  });

  test('mute, stop, stop-all and NOW do what they say', async ({ page }) => {
    // A BOUND, not a claim: nothing here asserts how long a launch takes.
    //
    // This test has NOT itself been seen to time out. Its sibling on the Edit
    // tab has (clipplayer-tab-edit.spec.ts, `timedOut -> passed` on CI with
    // single clicks of 3.6 s and 10.2 s once the audio engine was running),
    // and this one does the same thing twice over: the engine running, and
    // four launch waits bounded at 20 s each inside a 30 s default budget. So
    // it takes the same shared bound (boot-budget.ts): 30 s on a dev box, 90 s
    // on CI.
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS);
    const pane = await openClipPlayer(page);
    await pane.getByTestId('clipplayer-mute-2').click();
    await expect.poll(async () => ((await clipData(page)).muted as boolean[] | undefined)?.[2]).toBe(true);
    await pane.getByTestId('clipplayer-mute-2').click();
    await expect.poll(async () => ((await clipData(page)).muted as boolean[] | undefined)?.[2]).not.toBe(true);

    // Clips only advance once the audio engine is up. In the app that happens
    // when the first module is added or audio is switched on; a bare default
    // rack has neither, so start it through the same seam `spawnPatch` uses.
    await page.evaluate(async () => {
      await (globalThis as unknown as { __ensureEngine: () => Promise<unknown> }).__ensureEngine();
    });
    await expect(pane.getByTestId(`clipplayer-transport-${CLIP}`)).toHaveAttribute('title', /^Stop transport/);

    // Launch lanes 1 and 2 one straight after the other, as two fingers would.
    // Both must start. A launch once waited for a possible double-click, on one
    // timer for the whole grid, and the second pad cancelled the first.
    await writeClipData(page, { clips: { '0': NOTE_CLIP, '64': NOTE_CLIP } });
    const playing = async () => {
      const p = ((await clipData(page)).playing ?? []) as (number | null)[];
      return [p[0] ?? null, p[1] ?? null];
    };
    // BOTH CLICKS IN ONE TURN OF THE PAGE, not two round trips from here: two
    // clicks sent from the test arrive whenever a loaded machine gets to them,
    // and far apart they prove nothing about pads hit together.
    await pane.evaluate((root) => {
      for (const id of ['clipplayer-pad-0', 'clipplayer-pad-64']) {
        const pad = root.querySelector<HTMLElement>(`[data-testid="${id}"]`);
        if (!pad) throw new Error(`${id} is not on the Play tab`);
        pad.click();
      }
    });
    await expect.poll(playing, { timeout: 20_000 }).toEqual([0, 0]);

    await pane.getByTestId('clipplayer-stop-0').click();
    await expect.poll(playing, { timeout: 20_000 }).toEqual([null, 0]);

    await pane.getByTestId('clipplayer-pad-0').click();
    await expect.poll(playing, { timeout: 20_000 }).toEqual([0, 0]);
    await pane.getByTestId(`clipplayer-stopall-${CLIP}`).click();
    await expect.poll(playing, { timeout: 20_000 }).toEqual([null, null]);

    const now = pane.getByTestId(`clipplayer-now-${CLIP}`);
    await expect(now).toHaveAttribute('aria-pressed', 'false');
    await now.click();
    await expect(now).toHaveAttribute('aria-pressed', 'true');
  });

  test('the selected-clip line names the clip and what it holds, and Edit opens it', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const line = pane.getByTestId(`clipplayer-selected-${CLIP}`);
    await expect(line).toContainText('L1·S1');
    await expect(line).toContainText('empty');

    // Lane 3, slot 2: a click on an empty pad selects it and does nothing else.
    // A pad's flat index is lane × 64 + slot, both from zero.
    const index = 2 * 64 + 1;
    const pad = pane.getByTestId(`clipplayer-pad-${index}`);
    await pad.click();
    await expect(line).toHaveAttribute('data-selected-clip', String(index));
    await expect(line).toContainText('L3·S2');
    await expect(line).toContainText('empty');
    const after = await clipData(page);
    expect(Object.keys((after.clips ?? {}) as Data), 'no clip was made').toEqual([]);
    expect(((after.queued ?? []) as unknown[])[2] ?? null, 'nothing was queued').toBeNull();
    // …and lane 3's recorder is aimed at it.
    await selectTab(pane, 'rec');
    await expect(pane.getByTestId('clipplayer-rec-target-2')).toHaveAttribute('data-slot', '1');
    await selectTab(pane, 'play');

    // A double-click makes the clip and opens it, and still queues nothing.
    await pad.dblclick();
    await expect(pane.getByTestId('clipplayer-face-editor')).toBeVisible();
    const made = await clipData(page);
    expect(Object.keys((made.clips ?? {}) as Data)).toEqual([String(index)]);
    expect(((made.queued ?? []) as unknown[])[2] ?? null).toBeNull();
    await selectTab(pane, 'play');
    await expect(line).toContainText('notes');

    await pane.getByTestId(`clipplayer-edit-open-${CLIP}`).click();
    await expect(pane.getByTestId('faceplate-tab-edit')).toHaveAttribute('aria-selected', 'true');
    await expect(pane.getByTestId('clipplayer-face-editor')).toBeVisible();
  });

  test('a scene with a repeat count shows it on its launch button', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const scene = pane.getByTestId('clipplayer-scene-launch-1');
    await expect(scene).toHaveAttribute('data-repeat', '0');
    await expect(scene.locator('small')).toHaveCount(0);

    // Set the count where it is set: the scene chain on the Arrange tab.
    await selectTab(pane, 'arrange');
    await pane.getByTestId('clipplayer-scene-repeat-1').click();
    await expect.poll(async () => (await clipData(page)).sceneRepeats).toBeTruthy();
    await selectTab(pane, 'play');
    await expect(scene).not.toHaveAttribute('data-repeat', '0');
    const count = await scene.getAttribute('data-repeat');
    await expect(scene.locator('small')).toHaveText(`×${count}`);
  });

  // No audio engine runs in the next three, so what a press WRITES stays where
  // it was put and can be read back.
  const lane0 = async (page: Page) => {
    const d = await clipData(page);
    return [((d.queued ?? []) as unknown[])[0] ?? null, ((d.queuedImmediate ?? []) as unknown[])[0] ?? false];
  };

  test('Space with focus in the pane plays or stops the rack once, and presses nothing in the pane', async ({ page }) => {
    test.setTimeout(SLOW_BOOT_TEST_TIMEOUT_MS);
    const pane = await openClipPlayer(page);
    await writeClipData(page, { clips: { '0': NOTE_CLIP } });
    await expect(pane.getByTestId('clipplayer-pad-0')).toHaveAttribute('data-state', 'loaded');
    // Every click in the pane, and every write to the clock's `running`.
    await page.evaluate((id) => {
      type Doc = { on: (e: 'update', fn: () => void) => void };
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { params?: Record<string, number> }> };
        __ydoc: Doc;
        __space: { clicks: number; flips: number };
      };
      const seen = (w.__space = { clicks: 0, flips: 0 });
      const running = () => w.__patch.nodes['pinned-timelorde']!.params?.running ?? 1;
      let last = running();
      w.__ydoc.on('update', () => {
        if (running() !== last) seen.flips++;
        last = running();
      });
      document
        .querySelector(`[data-testid="dock-fullview-pane"][data-pane-node="${id}"]`)!
        .addEventListener('click', () => seen.clicks++, true);
    }, CLIP);
    const seen = () => page.evaluate(() => (globalThis as unknown as { __space: { clicks: number; flips: number } }).__space);

    let flips = 0;
    for (const id of [
      'clipplayer-pad-0',
      'clipplayer-pad-1', // empty
      'clipplayer-stop-0',
      `clipplayer-stopall-${CLIP}`,
      'clipplayer-mute-0',
      'clipplayer-bank-1',
      `clipplayer-now-${CLIP}`,
      `clipplayer-transport-${CLIP}`, // the pane's own play button
      'faceplate-tab-edit',
    ]) {
      const el = pane.getByTestId(id);
      await el.focus();
      await expect(el, id).toBeFocused();
      await page.keyboard.press('Space');
      flips++;
      await expect.poll(seen, { message: id }).toEqual({ clicks: 0, flips });
    }

    // The control: the same count sees a real press, by Enter.
    await pane.getByTestId('clipplayer-mute-0').focus();
    await page.keyboard.press('Enter');
    await expect.poll(seen).toEqual({ clicks: 1, flips });
  });

  test('the first click launches at once; a double-click opens the clip and leaves the lane alone', async ({ page }) => {
    const pane = await openClipPlayer(page);
    await writeClipData(page, { clips: { '0': NOTE_CLIP, '1': NOTE_CLIP } });
    const pad = pane.getByTestId('clipplayer-pad-0');
    await expect(pad).toHaveAttribute('data-state', 'loaded');

    // Read in the same turn as the click: nothing waits for a second one.
    const queued = await pad.evaluate((el, id) => {
      (el as HTMLElement).click();
      const w = globalThis as unknown as { __patch: { nodes: Record<string, { data: { queued?: unknown[] } }> } };
      return w.__patch.nodes[id]!.data.queued?.[0] ?? null;
    }, CLIP);
    expect(queued).toBe(0);

    // The lane now waits for slot 1. Double-clicking slot 2 opens it, and the
    // lane still waits for slot 1.
    await pane.getByTestId('clipplayer-pad-1').dblclick();
    await expect(pane.getByTestId('clipplayer-face-editor')).toBeVisible();
    await expect(pane.getByTestId(`clipplayer-edit-id-${CLIP}`)).toContainText('L1·S2');
    expect(await lane0(page)).toEqual([0, false]);
  });

  test('shift or NOW makes a stop immediate, as it does a launch', async ({ page }) => {
    const pane = await openClipPlayer(page);
    await pane.getByTestId('clipplayer-stop-0').click();
    expect(await lane0(page)).toEqual(['stop', false]);
    await pane.getByTestId('clipplayer-stop-0').click({ modifiers: ['Shift'] });
    expect(await lane0(page)).toEqual(['stop', true]);

    await writeClipData(page, { queued: [], queuedImmediate: [] });
    await pane.getByTestId(`clipplayer-now-${CLIP}`).click();
    await pane.getByTestId(`clipplayer-stopall-${CLIP}`).click();
    const d = await clipData(page);
    expect(d.queued).toEqual(new Array(8).fill('stop'));
    expect(d.queuedImmediate).toEqual(new Array(8).fill(true));
  });

  test('slots 9 to 16: the switch shows them, marks the side you cannot see, and row 1 is scene 9', async ({ page }) => {
    const pane = await openClipPlayer(page);
    const first = pane.getByTestId('clipplayer-bank-0');
    const second = pane.getByTestId('clipplayer-bank-1');
    await expect(first).toHaveAttribute('aria-pressed', 'true');
    await expect(second).not.toHaveAttribute('data-mark');
    await expect(pane.getByTestId('clipplayer-pad-8')).toHaveCount(0);

    // A clip a controller put in lane 1, slot 9, waiting and then playing.
    await writeClipData(page, { clips: { '8': NOTE_CLIP }, queued: [8] });
    await expect(second).toHaveAttribute('data-mark', 'queued');
    await writeClipData(page, { queued: [], playing: [8] });
    await expect(second).toHaveAttribute('data-mark', 'playing');

    await second.click();
    await expect(second, 'no mark on the side you are looking at').not.toHaveAttribute('data-mark');
    await expect(pane.getByTestId('clipplayer-pad-8')).toHaveAttribute('data-state', 'playing');
    await expect(pane.getByTestId('clipplayer-pad-0')).toHaveCount(0);

    await pane.getByTestId('clipplayer-scene-launch-8').click();
    expect((await clipData(page)).queued).toEqual([8, ...new Array(7).fill('stop')]);
  });

  test('the stop row is in sight however far the grid is scrolled, and only on this tab', async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const pane = await openClipPlayer(page);
    const stop = pane.getByTestId('clipplayer-stop-0');
    const scroller = pane.locator('.faceplate-scroll');
    // The premise: this screen is too short for the whole tab.
    expect(await scroller.evaluate((el) => el.scrollHeight - el.clientHeight)).toBeGreaterThan(0);
    const inSight = async () => {
      const [s, p] = await Promise.all([stop.boundingBox(), pane.boundingBox()]);
      if (!s || !p) throw new Error('not laid out');
      return s.y >= p.y && s.y + s.height <= Math.min(720, p.y + p.height);
    };
    for (const end of [false, true]) {
      await scroller.evaluate((el, end) => { el.scrollTop = end ? el.scrollHeight : 0; }, end);
      expect(await inSight(), end ? 'scrolled to the end' : 'at the top').toBe(true);
    }
    await selectTab(pane, 'edit');
    await expect(stop).toBeHidden();
    await selectTab(pane, 'play');
    await expect(stop).toBeVisible();
  });
});
