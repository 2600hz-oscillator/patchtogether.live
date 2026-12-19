// e2e/tests/clipplayer-tab-setup.spec.ts
//
// The clip player's SETUP tab, after the owner-accepted redesign (2026-12-19):
// the things you set once per song. A lane grid (numbered colour chips, then
// COLOUR, VOICES and RATE rows on the same lane columns) and a DEVICES card
// with MONOME GRID and RESET, both of which used to sit in the header.
//
// Driven on the shipping surface: the default rack, the pinned clip player,
// opened with the `c` key. Every test asserts an EFFECT on the node's stored
// data, not that a control exists.
//
// ⚠ RESET IS ASSERTED AS ITS WRITE, NOT AS A PLAYHEAD JUMP. What the button
// does is bump `data.resetNonce`; the engine sends every playing lane back to
// step 1 when it sees the number change. The playhead half is the subject of
// `clipplayer-rate-reset.spec.ts` and `launchpad-perf-controls.spec.ts`, where
// it is parked as a known flake (#1847). This file does not copy a parked
// assertion into a new test; it proves the half the move could break: that the
// button, and a MIDI pad saved against it, still reach the node from here.
//
// The other four tabs have their own specs (clipplayer-tab-*.spec.ts).

import { test, expect, type Locator, type Page } from '@playwright/test';
import { BOOT_MS } from '../_helpers/boot-budget';

const CLIP = 'pinned-clipplayer';
/** `RATE_LABELS` in clip-clock.ts. Mirrored: an e2e may not import from
 *  `packages/web`. The default is index 3, "1". */
const RATE_LABELS = ['1/8', '1/4', '1/2', '1', '2x', '4x'];

interface Data {
  laneColor?: (string | null)[];
  mono?: boolean[];
  rate?: number[];
  resetNonce?: number;
}

async function waitForRack(page: Page): Promise<void> {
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
}

/** Open the pinned clip player and its Setup tab. */
async function openSetup(page: Page): Promise<Locator> {
  await page.keyboard.press('c');
  const pane = page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${CLIP}"]`);
  await expect(pane.getByTestId('clipplayer-face-deck')).toBeVisible({ timeout: BOOT_MS });
  await selectTab(pane, 'setup');
  return pane;
}

async function selectTab(pane: Locator, id: string): Promise<void> {
  const tab = pane.getByTestId(`faceplate-tab-${id}`);
  await tab.click();
  await expect(tab).toHaveAttribute('aria-selected', 'true');
}

const clipData = (page: Page) =>
  page.evaluate((id) => {
    const w = globalThis as unknown as { __patch: { nodes: Record<string, { data?: unknown }> } };
    return JSON.parse(JSON.stringify(w.__patch.nodes[id]?.data ?? {})) as Data;
  }, CLIP);

const left = async (l: Locator): Promise<number> => {
  const box = await l.boundingBox();
  if (!box) throw new Error('not laid out');
  return Math.round(box.x);
};

test.describe('clip player: the Setup tab', () => {
  test('COLOUR writes the lane colour, and the lane chip takes it', async ({ page }) => {
    await page.goto('/rack');
    await waitForRack(page);
    const pane = await openSetup(page);

    const picker = pane.getByTestId('clipplayer-color-2');
    await picker.fill('#12ab56');
    await expect.poll(async () => (await clipData(page)).laneColor?.[2]).toBe('#12ab56');
    // Only lane 3 was written.
    const stored = (await clipData(page)).laneColor ?? [];
    expect(stored.filter((c, i) => i !== 2 && c != null)).toEqual([]);
    // The numbered chip over the column is that colour now.
    const chip = pane.getByTestId('clipplayer-face-mono-row').locator('.cpf-chip').nth(2);
    await expect(chip).toHaveText('3');
    await expect(chip).toHaveCSS('background-color', 'rgb(18, 171, 86)');
  });

  test('VOICES switches a lane between POLY and MONO', async ({ page }) => {
    await page.goto('/rack');
    await waitForRack(page);
    const pane = await openSetup(page);

    const voices = pane.getByTestId('clipplayer-mono-3');
    await expect(voices).toHaveText('POLY');
    await voices.click();
    await expect.poll(async () => (await clipData(page)).mono?.[3]).toBe(true);
    await expect(voices).toHaveText('MONO');
    await expect(voices).toHaveAttribute('aria-pressed', 'true');
    // The other lanes did not move.
    await expect(pane.getByTestId('clipplayer-mono-2')).toHaveText('POLY');

    await voices.click();
    await expect.poll(async () => (await clipData(page)).mono?.[3]).toBe(false);
    await expect(voices).toHaveText('POLY');
  });

  test('RATE steps a lane up on a click and down on a shift-click or right-click', async ({ page }) => {
    await page.goto('/rack');
    await waitForRack(page);
    const pane = await openSetup(page);

    const rate = pane.getByTestId('clipplayer-rate-1');
    const stored = async () => (await clipData(page)).rate?.[1] ?? 3;
    await expect(rate).toHaveText(RATE_LABELS[3]!);

    await rate.click();
    await expect.poll(stored).toBe(4);
    await expect(rate).toHaveText(RATE_LABELS[4]!);

    await rate.click({ modifiers: ['Shift'] });
    await expect.poll(stored).toBe(3);

    await rate.click({ button: 'right' });
    await expect.poll(stored).toBe(2);
    await expect(rate).toHaveText(RATE_LABELS[2]!);
    // A right-click here steps the rate; it does not open a menu.
    await expect(page.getByTestId('control-context-menu')).toHaveCount(0);
    // The other lanes did not move.
    await expect(pane.getByTestId('clipplayer-rate-0')).toHaveText(RATE_LABELS[3]!);
  });

  test('the lane rows share their columns', async ({ page }) => {
    await page.goto('/rack');
    await waitForRack(page);
    const pane = await openSetup(page);

    const chips = pane.getByTestId('clipplayer-face-mono-row').locator('.cpf-chip');
    await expect(chips).toHaveCount(8);
    const rateOrigin = (await left(pane.getByTestId('clipplayer-rate-0'))) - (await left(pane.getByTestId('clipplayer-face-rate-row')));
    const monoOrigin = (await left(pane.getByTestId('clipplayer-mono-0'))) - (await left(pane.getByTestId('clipplayer-face-mono-row')));
    for (const lane of [0, 3, 7]) {
      const x = await left(chips.nth(lane));
      expect(await left(pane.getByTestId(`clipplayer-color-${lane}`)), `colour ${lane + 1}`).toBe(x);
      expect(await left(pane.getByTestId(`clipplayer-mono-${lane}`)), `voices ${lane + 1}`).toBe(x);
      // RATE is drawn by its own panel: same label column, same lane tracks.
      expect(
        (await left(pane.getByTestId(`clipplayer-rate-${lane}`))) - (await left(pane.getByTestId('clipplayer-rate-0'))),
        `rate ${lane + 1}`,
      ).toBe(x - (await left(chips.nth(0))));
    }
    expect(rateOrigin, 'RATE starts at the same offset as VOICES').toBe(monoOrigin);
  });

  test('DEVICES: RESET and MONOME GRID are here, and RESET re-anchors the lanes', async ({ page }) => {
    await page.goto('/rack');
    await waitForRack(page);
    const pane = await openSetup(page);
    const devices = pane.getByTestId('clipplayer-face-devices');

    const reset = devices.getByTestId('clipplayer-reset');
    await expect(reset).toHaveText('RESET');
    const nonce = async () => (await clipData(page)).resetNonce ?? 0;
    const start = await nonce();
    await reset.click();
    await expect.poll(nonce).toBe(start + 1);
    await reset.click();
    await expect.poll(nonce).toBe(start + 2);

    // The grid button needs WebSerial and says so when it is missing. It is
    // not clicked: that opens the browser's port chooser.
    const grid = devices.getByTestId(`clipplayer-grid-${CLIP}`);
    await expect(grid).toHaveText('MONOME GRID');
    const serial = await page.evaluate(() => 'serial' in navigator);
    if (serial) await expect(grid).toBeEnabled();
    else await expect(grid).toBeDisabled();

    // One of each on the face: neither is still in the header.
    await expect(pane.locator('[data-testid="clipplayer-reset"]')).toHaveCount(1);
    await expect(pane.locator(`[data-testid="clipplayer-grid-${CLIP}"]`)).toHaveCount(1);
  });

  test('a MIDI pad saved against RESET still fires it, on any tab', async ({ page }) => {
    // A returning player: the binding was saved while RESET lived in the
    // header. Its key is `<node>:reset`, and the button has to keep that key.
    await page.goto('/rack');
    await waitForRack(page);
    await page.evaluate(
      (key) =>
        window.localStorage.setItem(
          'pt.midi-bindings.v1',
          JSON.stringify([{ kind: 'note', key, channel: 0, note: 60, learnedAt: 1 }]),
        ),
      `${CLIP}:reset`,
    );
    await page.reload();
    await waitForRack(page);
    await page.waitForFunction(
      () => typeof (globalThis as unknown as { __midiTestInstall?: unknown }).__midiTestInstall === 'function',
    );
    await page.evaluate(() => {
      (globalThis as unknown as { __midiTestInstall: () => boolean }).__midiTestInstall();
    });
    const pane = await openSetup(page);
    await expect(pane.getByTestId('clipplayer-reset')).toBeVisible();

    const press = () =>
      page.evaluate(() => {
        const w = globalThis as unknown as { __midiTestInjectNote: (c: number, n: number, v: number) => boolean };
        w.__midiTestInjectNote(0, 60, 110);
        w.__midiTestInjectNote(0, 60, 0);
      });
    const nonce = async () => (await clipData(page)).resetNonce ?? 0;
    const start = await nonce();
    await press();
    await expect.poll(nonce, { message: 'the saved pad resets from the Setup tab' }).toBe(start + 1);

    // RESET is something you hit while playing, and you play on the Play tab.
    await selectTab(pane, 'play');
    await expect(pane.getByTestId('clipplayer-reset')).toBeHidden();
    await press();
    await expect.poll(nonce, { message: 'the saved pad resets from the Play tab' }).toBe(start + 2);
  });
});
