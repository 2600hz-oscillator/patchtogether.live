// e2e/tests/clipplayer-tab-recorder.spec.ts
//
// THE CLIP PLAYER'S AUDIO RECORDER TAB, driven on the real face.
//
// The tab holds what a player arms per lane: the audio recorder (which clip
// the take lands in, the arm, one loop or endless) and, in a card underneath,
// the automation recorder (the arm, three lamps, RESUME).
//
// Every test here presses a control on the open dock faceplate and reads the
// EFFECT off `node.data`. A control that is painted and wired to nothing fails
// these; so does one that writes when it should have asked first.
//
// The pure half (which slot a lane targets, when arming must ask, what the
// status line says) is unit-tested in
// packages/web/src/lib/ui/modules/clipplayer/clipplayer-recorder-model.test.ts.
// Only a browser can show that the tab is on the face, that its presses reach
// the graph, and that the lamps follow the header's reading of the engine.
//
// Every locator is scoped to this node's dock pane: a lane tile and an open
// dock pane are two views of one node.

import { test, expect, type Locator, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { waitForSoundingStep } from './_scheduler-control';
import { BOOT_MS } from '../_helpers/boot-budget';

test.describe.configure({ mode: 'parallel' });

const CP = 'rec-cp';
/** `clipIndex(slot, lane) = lane * 64 + slot`. Mirrored: an e2e may not import
 *  from `packages/web`. */
const key = (lane: number, slot: number): number => lane * 64 + slot;

const NOTE_CLIP = {
  kind: 'note',
  lengthSteps: 4,
  root: 48,
  loop: true,
  steps: [{ step: 0, midi: 60, velocity: 127, lengthSteps: 1 }],
};
const take = (mediaId: string) => ({
  kind: 'audio',
  mediaId,
  lengthSteps: 4,
  frames: 14_400,
  sampleRate: 48_000,
  channels: 2,
  format: 'pcm-f32',
  takeAt: 1,
});

interface CpData {
  recArm?: Record<string, boolean>;
  recRequest?: Record<string, { slot: number; recorderId: number; replaceMediaId?: string } | null>;
  recMode?: string[];
  /** Keyed by lane index: arming writes one key, so two peers arming two
   *  lanes merge. */
  automation?: { lanes?: Record<string, { arm?: boolean } | null> };
  playing?: (number | null)[];
}

async function readData(page: Page): Promise<CpData> {
  return await page.evaluate((id) => {
    const w = window as unknown as { __patch: { nodes: Record<string, { data?: unknown }> } };
    return JSON.parse(JSON.stringify(w.__patch.nodes[id]?.data ?? {})) as CpData;
  }, CP);
}

/** The lanes whose AUTOMATION arm is on, ascending. */
function autoArmed(d: CpData): number[] {
  return Object.entries(d.automation?.lanes ?? {})
    .filter(([, l]) => l?.arm === true)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);
}

/** Write keys of the clip player's `data` in one transaction. */
async function seed(page: Page, patch: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    ({ id, patch }) => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, { data?: Record<string, unknown> }> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => {
        const n = w.__patch.nodes[id]!;
        if (!n.data) n.data = {};
        for (const [k, v] of Object.entries(patch)) n.data[k] = v;
      });
    },
    { id: CP, patch },
  );
}

/** Boot a rack holding a stopped clock, a mixer and one clip player, then open
 *  the clip player's dock faceplate. Returns the node's dock PANE (the tab rail
 *  lives on the pane, outside the module shell). */
async function openRecorderRack(
  page: Page,
  opts: { running?: number; extra?: Parameters<typeof spawnPatch>[1] } = {},
): Promise<Locator> {
  await page.goto('/rack?seed=none');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: BOOT_MS });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await spawnPatch(page, [
    { id: 'rec-tl', type: 'timelorde', position: { x: 0, y: 0 }, domain: 'audio', params: { running: opts.running ?? 0, bpm: 200 } },
    { id: 'rec-mx', type: 'mixmstrs', position: { x: 360, y: 0 }, domain: 'audio' },
    { id: CP, type: 'clipplayer', position: { x: 60, y: 320 }, domain: 'audio' },
    ...(opts.extra ?? []),
  ]);
  const shell = page.locator(`.svelte-flow__node[data-id="${CP}"] [data-testid="module-shell"]`);
  await expect(shell).toBeVisible();
  await shell.getByTestId('shell-open-dock').click();
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CP}"]`);
  await expect(pane).toBeVisible();
  return pane;
}

/** Open one tab of the face. The `aria-selected` wait is the state the band
 *  swap commits; an inactive band is `display:none`. */
async function showTab(pane: Locator, id: 'play' | 'rec'): Promise<void> {
  const tab = pane.getByTestId(`faceplate-tab-${id}`);
  await tab.click();
  await expect(tab, `the ${id} tab opens`).toHaveAttribute('aria-selected', 'true');
}

test.describe('clip player — the audio recorder tab', () => {
  test('eight lanes of target, arm and length, and the automation card under them', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    const pane = await openRecorderRack(page);
    await seed(page, { clips: { [key(0, 0)]: NOTE_CLIP } });
    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');
    await expect(tab).toBeVisible();

    // Eight wide, every row. A row that painted one member would satisfy a
    // probe that only drives lane 1.
    for (const family of ['clipplayer-rec-target-', 'clipplayer-rec-arm-', 'clipplayer-rec-mode-', 'clipplayer-auto-arm-']) {
      const row = tab.locator(`[data-testid^="${family}"]`);
      await expect(row, `${family} is eight wide`).toHaveCount(8);
      for (let lane = 0; lane < 8; lane++) await expect(tab.getByTestId(`${family}${lane}`)).toBeVisible();
    }

    // The row lines up under the lane chips: each lane's four controls share
    // one left edge.
    for (const lane of [0, 7]) {
      const xs = await Promise.all(
        ['clipplayer-rec-target-', 'clipplayer-rec-arm-', 'clipplayer-rec-mode-'].map(async (f) =>
          Math.round((await tab.getByTestId(`${f}${lane}`).boundingBox())!.x),
        ),
      );
      expect(new Set(xs).size, `lane ${lane + 1}'s audio controls are one column`).toBe(1);
    }

    // The CLIP row says where the take lands: lane 1 has a clip, lane 2 has not.
    await expect(tab.getByTestId('clipplayer-rec-target-0')).toHaveAttribute('data-has-clip', '1');
    await expect(tab.getByTestId('clipplayer-rec-target-0')).toHaveText('S1');
    await expect(tab.getByTestId('clipplayer-rec-target-1')).toHaveAttribute('data-has-clip', '0');
    await expect(tab.getByTestId('clipplayer-rec-target-1')).toHaveText('–');

    // At rest: nothing armed, nothing written, the line says how to begin.
    await expect(tab.getByTestId('clipplayer-record-status')).toHaveAttribute('data-tone', 'idle');
    await expect(tab.getByTestId('clipplayer-record-status')).toContainText('Arm a lane');
    await expect(tab.getByTestId(`clipplayer-auto-override-${CP}`)).toBeDisabled();
    await expect(tab.getByTestId(`clipplayer-auto-writing-${CP}`)).toHaveAttribute('data-lit', '0');
    await expect(tab.getByTestId(`clipplayer-auto-cap-${CP}`)).toHaveAttribute('data-lit', '0');
    const d = await readData(page);
    expect(d.recArm ?? {}).toEqual({});
    expect(autoArmed(d)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test('arming writes the lane’s arm into the clip the lane is aimed at, and disarming clears it', async ({ page }) => {
    const pane = await openRecorderRack(page);
    await seed(page, { clips: { [key(0, 0)]: NOTE_CLIP, [key(0, 2)]: NOTE_CLIP } });

    // Aim lane 1 at slot 3 the way a player does: click that pad on Play.
    await showTab(pane, 'play');
    await pane.getByTestId(`clipplayer-pad-${key(0, 2)}`).click();
    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');
    const target = tab.getByTestId('clipplayer-rec-target-0');
    await expect(target, 'the CLIP row follows the aim').toHaveAttribute('data-slot', '2');
    await expect(target).toHaveText('S3');

    const arm = tab.getByTestId('clipplayer-rec-arm-0');
    const length = tab.getByTestId('clipplayer-rec-mode-0');
    await expect(arm).toHaveAttribute('aria-pressed', 'false');
    await expect(length).toBeEnabled();

    await arm.click();
    await expect(arm).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => (await readData(page)).recArm?.['0']).toBe(true);
    expect((await readData(page)).recRequest?.['0']?.slot, 'the take lands where the row said').toBe(2);
    // Only lane 1 was armed.
    expect(Object.entries((await readData(page)).recArm ?? {}).filter(([, v]) => v)).toEqual([['0', true]]);
    await expect(length, 'the length cannot change under an armed lane').toBeDisabled();
    await expect(tab.getByTestId('clipplayer-record-status')).toHaveAttribute('data-tone', 'live');
    await expect(tab.getByTestId('clipplayer-record-status')).toContainText('Lane 1 armed');

    // The armed target is frozen: re-aiming the lane on Play is refused and
    // the row still names the slot that was armed.
    await showTab(pane, 'play');
    await pane.getByTestId(`clipplayer-pad-${key(0, 0)}`).click();
    await showTab(pane, 'rec');
    await expect(target).toHaveAttribute('data-slot', '2');
    expect((await readData(page)).recRequest?.['0']?.slot).toBe(2);

    await arm.click();
    await expect(arm).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => (await readData(page)).recArm?.['0']).toBe(false);
    await expect(length).toBeEnabled();
  });

  test('a lane with no clip to record into writes nothing and says why', async ({ page }) => {
    const pane = await openRecorderRack(page);
    await seed(page, { clips: { [key(0, 0)]: NOTE_CLIP } });
    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');
    const emptyArm = tab.getByTestId('clipplayer-rec-arm-1');

    await emptyArm.click();
    const status = tab.getByTestId('clipplayer-record-status');
    await expect(status).toHaveAttribute('data-tone', 'warn');
    await expect(status).toContainText('Choose an existing clip');
    await expect(emptyArm).toHaveAttribute('aria-pressed', 'false');
    const d = await readData(page);
    expect(d.recArm?.['1'] ?? false, 'no arm was written').toBe(false);
    expect(d.recRequest?.['1'] ?? null, 'no recording request was written').toBeNull();

    // CONTROL: the same press on the lane that HAS a clip does write, and
    // clears the refusal — so the leg above is not green because presses do
    // nothing on this tab.
    await tab.getByTestId('clipplayer-rec-arm-0').click();
    await expect.poll(async () => (await readData(page)).recArm?.['0']).toBe(true);
    await expect(status).not.toContainText('Choose an existing clip');
  });

  test('LENGTH flips the lane between one loop and endless', async ({ page }) => {
    const pane = await openRecorderRack(page);
    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');
    const length = tab.getByTestId('clipplayer-rec-mode-3');
    await expect(length).toHaveAttribute('data-rec-mode', 'single');
    await expect(length).toHaveText('1');

    await length.click();
    await expect(length).toHaveAttribute('data-rec-mode', 'endless');
    await expect(length).toHaveText('∞');
    const modes = (await readData(page)).recMode ?? [];
    expect(modes[3]).toBe('endless');
    expect(modes.filter((m) => m === 'endless'), 'only lane 4 changed').toHaveLength(1);

    await length.click();
    await expect(length).toHaveAttribute('data-rec-mode', 'single');
    expect((await readData(page)).recMode?.[3]).toBe('single');
  });

  test('arming over an existing take asks first: cancel writes nothing, confirm arms and names the take', async ({ page }) => {
    const pane = await openRecorderRack(page);
    await seed(page, { clips: { [key(0, 0)]: NOTE_CLIP }, audio: { [key(0, 0)]: take('take-a') } });
    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');
    const arm = tab.getByTestId('clipplayer-rec-arm-0');
    const confirm = tab.getByTestId('clipplayer-confirm-replace');
    await expect(tab.getByTestId('clipplayer-rec-target-0'), 'the row marks the take').toHaveAttribute('data-has-take', '1');

    // The press asks. It does not arm.
    await arm.click();
    await expect(confirm).toBeVisible();
    await expect(arm).toHaveAttribute('aria-pressed', 'false');
    expect((await readData(page)).recArm?.['0'] ?? false).toBe(false);
    expect((await readData(page)).recRequest?.['0'] ?? null).toBeNull();

    // CANCEL leaves the graph untouched.
    await tab.getByRole('button', { name: 'CANCEL', exact: true }).click();
    await expect(confirm).toHaveCount(0);
    expect((await readData(page)).recArm?.['0'] ?? false).toBe(false);

    // The question is about ONE take. If that take changes before the answer,
    // the question closes by itself and nothing can be confirmed.
    await arm.click();
    await expect(confirm).toBeVisible();
    await seed(page, { audio: { [key(0, 0)]: take('take-b') } });
    await expect(confirm, 'a question about a take that changed is withdrawn').toHaveCount(0);
    expect((await readData(page)).recArm?.['0'] ?? false).toBe(false);

    // Ask again about the take that is there now, and confirm.
    await arm.click();
    await expect(confirm).toBeVisible();
    await confirm.click();
    await expect(confirm).toHaveCount(0);
    await expect.poll(async () => (await readData(page)).recArm?.['0']).toBe(true);
    const request = (await readData(page)).recRequest?.['0'];
    expect(request?.slot).toBe(0);
    expect(request?.replaceMediaId, 'the arm names the take the player agreed to replace').toBe('take-b');
    await expect(arm).toHaveAttribute('aria-pressed', 'true');
  });

  test('the automation arm writes its lane, and ASSIGNED counts live modules', async ({ page }) => {
    const pane = await openRecorderRack(page, {
      extra: [{ id: 'rec-vca', type: 'vca', position: { x: 520, y: 320 }, domain: 'audio' }],
    });
    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');

    const auto = tab.getByTestId('clipplayer-auto-arm-3');
    await auto.click();
    await expect(auto).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(async () => autoArmed(await readData(page)), { message: 'only lane 4 is armed' }).toEqual([3]);
    // The automation arm is not the audio arm: no audio arm was written.
    expect((await readData(page)).recArm ?? {}).toEqual({});
    await auto.click();
    await expect(auto).toHaveAttribute('aria-pressed', 'false');
    await expect.poll(async () => autoArmed(await readData(page))).toEqual([]);

    // ASSIGNED paints the count, lights when it is above zero, and stops
    // counting a module the moment it is deleted.
    const assigned = tab.getByTestId(`clipplayer-auto-assigned-${CP}`);
    await expect(assigned).toHaveAttribute('data-lit', '0');
    await expect(assigned).toHaveText('0 assigned', { ignoreCase: true });
    await seed(page, { autoAssign: { 'rec-vca': 0 } });
    await expect(assigned).toHaveAttribute('data-lit', '1');
    await expect(assigned).toHaveText('1 assigned', { ignoreCase: true });
    await expect(assigned).toHaveAttribute('aria-label', /1 module assigned.*lane 1: 1/);
    await page.evaluate(() => {
      const w = globalThis as unknown as {
        __patch: { nodes: Record<string, unknown> };
        __ydoc: { transact: (fn: () => void) => void };
      };
      w.__ydoc.transact(() => { delete w.__patch.nodes['rec-vca']; });
    });
    await expect(assigned, 'a deleted module is not counted').toHaveAttribute('data-lit', '0');
    await expect(assigned).toHaveText('0 assigned', { ignoreCase: true });
  });

  test('WRITING is lit for as long as a lane writes automation, not only near the loop end', async ({ page }) => {
    // A lane writes only when a module is assigned to it: with nothing to
    // record, the engine reports no writing lane however long it is armed.
    const pane = await openRecorderRack(page, {
      running: 1,
      extra: [{ id: 'rec-vca', type: 'vca', position: { x: 520, y: 320 }, domain: 'audio' }],
    });
    await seed(page, { clips: { [key(0, 0)]: NOTE_CLIP }, autoAssign: { 'rec-vca': 0 } });
    await showTab(pane, 'play');
    await pane.getByTestId(`clipplayer-pad-${key(0, 0)}`).click();
    await expect.poll(async () => (await readData(page)).playing?.[0] ?? null).toBe(0);
    await waitForSoundingStep(page, CP, 1, { key: 'currentStep:0' });

    await showTab(pane, 'rec');
    const tab = pane.getByTestId('clipplayer-face-recorder');
    const writing = tab.getByTestId(`clipplayer-auto-writing-${CP}`);
    await expect(writing).toHaveAttribute('data-lit', '0');

    // Record every change of the lamp from here on, in the page, so a lamp
    // that only pulsed near the loop end cannot slip between two polls.
    await page.evaluate((id) => {
      const lamp = document.querySelector(`[data-testid="clipplayer-auto-writing-${id}"]`)!;
      const seen: string[] = [];
      (globalThis as unknown as { __writingSeen: string[] }).__writingSeen = seen;
      new MutationObserver(() => seen.push(lamp.getAttribute('data-lit') ?? '?')).observe(lamp, {
        attributes: true,
        attributeFilter: ['data-lit'],
      });
    }, CP);

    await tab.getByTestId('clipplayer-auto-arm-0').click();
    await expect.poll(async () => autoArmed(await readData(page))).toEqual([0]);
    await expect(writing, 'the lamp lights once the lane punches in').toHaveAttribute('data-lit', '1');

    // Let the 4-step clip wrap at least twice while armed: step 3, then step
    // 1, then step 3 again. Across those wraps the lamp never went dark.
    await waitForSoundingStep(page, CP, 3, { key: 'currentStep:0' });
    await waitForSoundingStep(page, CP, 1, { key: 'currentStep:0' });
    await waitForSoundingStep(page, CP, 3, { key: 'currentStep:0' });
    expect(
      await page.evaluate(() => (globalThis as unknown as { __writingSeen: string[] }).__writingSeen),
      'lit once and steady across loop wraps',
    ).toEqual(['1']);

    // Disarm: the lane stops writing and the lamp goes dark.
    await tab.getByTestId('clipplayer-auto-arm-0').click();
    await expect(writing).toHaveAttribute('data-lit', '0');
  });
});
