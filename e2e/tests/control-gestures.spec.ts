// THE GESTURES OF A VALUE CONTROL, in a real browser: who gets the wheel, what
// the value tag says, and the keys and typed values that need focus.
//
// The rules themselves are unit-tested (control-gestures.test.ts,
// typed-value.test.ts). What only a browser can show is that a click really
// gives focus, that the pane really scrolls, and that the field really opens.

import { test, expect } from './_fixtures';
import type { Locator, Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { waitFrames } from '../_helpers/frames';

test.describe.configure({ mode: 'parallel' });

async function openPane(page: Page, id: string): Promise<Locator> {
  await page.waitForFunction(
    () => typeof (globalThis as unknown as { __openDockFullView?: unknown }).__openDockFullView === 'function',
  );
  await page.evaluate(
    (nodeId) => (globalThis as unknown as { __openDockFullView: (i: string) => void }).__openDockFullView(nodeId),
    id,
  );
  const pane = page.locator(`[data-pane-node="${id}"]`);
  await expect(pane).toBeVisible();
  return pane;
}

const param = (page: Page, id: string, key: string): Promise<number | undefined> =>
  page.evaluate(
    ({ id, key }) =>
      (globalThis as unknown as { __patch: { nodes: Record<string, { params?: Record<string, number> }> } })
        .__patch.nodes[id]?.params?.[key],
    { id, key },
  );

/** How far everything around `el` has been scrolled. */
const scrolled = (el: Locator): Promise<number> =>
  el.evaluate((node) => {
    let sum = 0;
    for (let p = node.parentElement; p; p = p.parentElement) sum += p.scrollTop;
    return sum;
  });

/** The value tag of the control `el` belongs to. */
const tagOf = (el: Locator): Locator =>
  el.locator('xpath=ancestor::*[contains(@class,"knob-wrap") or contains(@class,"fader-wrap")][1]')
    .locator('.value, .value-tag');

test('the wheel scrolls the pane until the knob is clicked, then it turns the knob', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'kd', type: 'kickdrum', position: { x: 80, y: 80 }, domain: 'audio', params: { tune: 50 } },
  ]);
  const pane = await openPane(page, 'kd');
  const knob = pane.getByTestId('control-tune');
  await knob.scrollIntoViewIfNeeded();

  // Off the knob, a wheel arrives as an ordinary scroll.
  await knob.hover();
  const top = await scrolled(knob);
  await page.mouse.wheel(0, 60);
  await expect.poll(() => scrolled(knob), { message: 'the pane scrolls' }).toBeGreaterThan(top);
  expect(await param(page, 'kd', 'tune'), 'and the knob does not turn').toBe(50);

  // Clicked, the same wheel is the knob's and the pane stays put.
  await knob.click();
  await expect(knob).toBeFocused();
  await knob.hover();
  const held = await scrolled(knob);
  await page.mouse.wheel(0, -60);
  await expect.poll(() => param(page, 'kd', 'tune')).toBeGreaterThan(50);
  expect(await scrolled(knob), 'the pane does not scroll under a focused knob').toBe(held);
});

test('a dropdown takes the wheel only with focus, and has it after a pick', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'tl', type: 'timelorde', position: { x: 80, y: 80 }, domain: 'audio', params: { swingSource: 3 } },
  ]);
  const pane = await openPane(page, 'tl');
  const chip = pane.getByTestId('control-swingSource');
  await chip.scrollIntoViewIfNeeded();
  await chip.hover();
  await page.mouse.wheel(0, -60);
  await waitFrames(page, 4);
  expect(await param(page, 'tl', 'swingSource')).toBe(3);

  await chip.click();
  await page.locator('[data-selector-menu] [data-value="5"]').click();
  await expect.poll(() => param(page, 'tl', 'swingSource')).toBe(5);
  await expect(chip).toBeFocused();
  await chip.hover();
  await page.mouse.wheel(0, -60);
  await expect.poll(() => param(page, 'tl', 'swingSource')).not.toBe(5);
});

test('the value tag says what the module says, on hover and from the keyboard', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'dl', type: 'delay', position: { x: 80, y: 80 }, domain: 'audio', params: { feedback: 0.4 } },
  ]);
  const pane = await openPane(page, 'dl');
  const knob = pane.getByTestId('control-feedback');
  await knob.scrollIntoViewIfNeeded();
  await expect(tagOf(knob), 'nothing rests under a dial').toHaveCount(0);
  await knob.hover();
  await expect(tagOf(knob)).toHaveText('8 REP');
  await page.mouse.move(2, 2);
  await expect(tagOf(knob)).toHaveCount(0);

  await knob.focus();
  await knob.press('ArrowUp');
  await expect.poll(() => param(page, 'dl', 'feedback')).toBeGreaterThan(0.4);
  await expect(tagOf(knob)).toBeVisible();
  expect(await tagOf(knob).textContent()).toBe(await knob.getAttribute('aria-valuetext'));
  await knob.press('Home');
  await expect.poll(() => param(page, 'dl', 'feedback')).toBe(0);
  await knob.blur();
  await expect(tagOf(knob)).toHaveCount(0);

  // A click leaves the knob focused, but the number goes with the pointer.
  await knob.click();
  await page.mouse.move(2, 2);
  await expect(knob).toBeFocused();
  await expect(tagOf(knob)).toHaveCount(0);
});

test('a tempo can be typed: Enter opens the field, Enter commits, Esc cancels, too much clamps', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'kr', type: 'kria', position: { x: 80, y: 80 }, domain: 'audio', params: { bpm: 120 } },
  ]);
  const pane = await openPane(page, 'kr');
  const knob = pane.getByTestId('control-bpm');
  await knob.scrollIntoViewIfNeeded();
  const input = page.getByTestId('value-entry-input');

  await knob.focus();
  await knob.press('Enter');
  await expect(input).toBeFocused();
  await expect(input).toHaveValue('120');
  await input.fill('97.5');
  await input.press('Enter');
  await expect(input).toHaveCount(0);
  await expect.poll(() => param(page, 'kr', 'bpm')).toBe(97.5);
  await expect(knob, 'focus comes back, so the next key works').toBeFocused();

  await knob.press('Enter');
  await input.fill('200');
  await input.press('Escape');
  await expect(input).toHaveCount(0);
  await expect(pane, 'Esc closes the field, not the pane').toBeVisible();
  expect(await param(page, 'kr', 'bpm')).toBe(97.5);

  await knob.press('Enter');
  await input.fill('fast');
  await input.press('Enter');
  await expect(page.getByTestId('value-entry-hint')).toHaveText('Try 30 to 300');
  expect(await param(page, 'kr', 'bpm')).toBe(97.5);
  await input.fill('9000');
  await input.press('Enter');
  await expect.poll(() => param(page, 'kr', 'bpm')).toBe(300);
});

test('the right-click menu names the module and takes a value in the units shown', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'dl-3fa9c2d1', type: 'delay', position: { x: 80, y: 80 }, domain: 'audio', params: { feedback: 0.4 } },
  ]);
  const pane = await openPane(page, 'dl-3fa9c2d1');
  const knob = pane.getByTestId('control-feedback');
  await knob.scrollIntoViewIfNeeded();
  await knob.click({ button: 'right' });
  const menu = page.getByTestId('control-context-menu');
  await expect(menu.locator('.ctx-header')).toHaveText('DELAY · Feedback');
  await menu.getByTestId('ctx-set-value').click();
  const input = page.getByTestId('value-entry-input');
  await expect(input).toHaveValue('8 REP');
  await input.fill('12');
  await input.press('Enter');
  await expect(knob).toHaveAttribute('aria-valuetext', '12 REP');
});

test('a knob clicked on a lane tile does not switch the lane keys off', async ({ page, rack }) => {
  // The lane keys stand down in a rack without its mixer.
  await spawnPatch(page, [
    { id: 'dl', type: 'delay', position: { x: 80, y: 80 }, domain: 'audio' },
    { id: 'pinned-mixmstrs', type: 'mixmstrs', position: { x: 700, y: 80 }, domain: 'audio' },
  ]);
  const knob = page.locator('.svelte-flow__node[data-id="dl"] [role="slider"]').first();
  const viewport = (): Promise<string> =>
    page.locator('.svelte-flow__viewport').evaluate((el) => (el as HTMLElement).style.transform);
  await knob.click();
  await expect(knob).toBeFocused();
  const before = await viewport();
  await page.keyboard.press('5');
  await expect.poll(viewport, { message: '5 centres lane 5' }).not.toBe(before);
});

const running = (page: Page): Promise<number> =>
  page.evaluate(
    () =>
      (globalThis as unknown as { __patch: { nodes: Record<string, { params?: Record<string, number> } | undefined> } })
        .__patch.nodes['pinned-timelorde']?.params?.running ?? 1,
  );
const undo = (page: Page): Promise<void> =>
  page.evaluate(() => (globalThis as unknown as { __undoManager: { undo: () => void } }).__undoManager.undo());
/** Whatever comes next is not merged into the step before it. */
const closeStep = (page: Page): Promise<void> =>
  page.evaluate(() =>
    (globalThis as unknown as { __undoManager: { stopCapturing: () => void } }).__undoManager.stopCapturing(),
  );

test('a focused knob keeps Space, and typing a value sets off no shortcut', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'pinned-timelorde', type: 'timelorde', position: { x: 700, y: 80 }, domain: 'audio', params: { running: 1 } },
    { id: 'pinned-mixmstrs', type: 'mixmstrs', position: { x: 700, y: 400 }, domain: 'audio' },
    { id: 'kr', type: 'kria', position: { x: 80, y: 80 }, domain: 'audio', params: { bpm: 120 } },
  ]);
  const knob = (await openPane(page, 'kr')).getByTestId('control-bpm');
  await knob.scrollIntoViewIfNeeded();
  const panes = page.locator('[data-pane-node]');

  await knob.click();
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowUp');
  await expect.poll(() => param(page, 'kr', 'bpm')).toBeGreaterThan(120);
  await waitFrames(page, 4);
  expect(await running(page), 'the clock is left alone').toBe(1);
  await expect(knob).toBeFocused();

  // Every key here is a shortcut outside a text field: a adds a module, m opens
  // the mixer, Space plays and stops.
  await knob.press('Enter');
  const input = page.getByTestId('value-entry-input');
  await input.pressSequentially('am 3');
  await expect(input).toHaveValue('am 3');
  await expect(panes).toHaveCount(1);
  await expect(page.getByRole('dialog', { name: 'Add module' })).toHaveCount(0);
  expect(await running(page)).toBe(1);
  await input.press('Escape');

  // With nothing focused, Space is still play and stop.
  await knob.blur();
  await page.keyboard.press('Space');
  await expect.poll(() => running(page)).toBe(0);
});

test('a run of wheel or arrows, and a typed value, are one undo step each', async ({ page, rack }) => {
  await spawnPatch(page, [
    { id: 'kr', type: 'kria', position: { x: 80, y: 80 }, domain: 'audio', params: { bpm: 120 } },
  ]);
  const knob = (await openPane(page, 'kr')).getByTestId('control-bpm');
  await knob.scrollIntoViewIfNeeded();
  await knob.click();
  await knob.hover();
  const bpm = (): Promise<number | undefined> => param(page, 'kr', 'bpm');

  await closeStep(page);
  // Dispatched in one task, so a slow runner cannot stretch the run into two.
  await knob.evaluate((el) => {
    for (let i = 0; i < 4; i++) el.dispatchEvent(new WheelEvent('wheel', { deltaY: -60, bubbles: true, cancelable: true }));
  });
  await expect.poll(bpm).toBeGreaterThan(120);
  const wheeled = (await bpm())!;

  await closeStep(page);
  await knob.evaluate((el) => {
    for (let i = 0; i < 4; i++) el.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
  });
  await expect.poll(bpm).toBeGreaterThan(wheeled);
  const arrowed = (await bpm())!;

  // No closeStep: a typed value starts its own step, however soon it follows.
  await knob.press('Enter');
  await page.getByTestId('value-entry-input').fill('200');
  await page.getByTestId('value-entry-input').press('Enter');
  await expect.poll(bpm).toBe(200);

  await undo(page);
  await expect.poll(bpm, { message: 'typed value' }).toBe(arrowed);
  await undo(page);
  await expect.poll(bpm, { message: 'arrows' }).toBe(wheeled);
  await undo(page);
  await expect.poll(bpm, { message: 'wheel' }).toBe(120);
});

test('on the mixer, a fader in use covers and moves none of the mute and solo buttons or lamps', async ({ page, rack }) => {
  await spawnPatch(page, [{ id: 'mx', type: 'mixmstrs', position: { x: 80, y: 80 }, domain: 'audio' }]);
  const pane = await openPane(page, 'mx');
  const fixed = [1, 2, 3, 4, 5, 6, 7, 8].flatMap((ch) => [`control-ch${ch}_mute`, `control-ch${ch}_solo`, `signal-lamp-${ch}`]);
  // All 24 in one call. One call each, twice for every control, ran the test out
  // of its time on CI (main, run 52074908640).
  const boxes = (): Promise<{ x: number; y: number; width: number; height: number }[]> =>
    pane.evaluate((root, ids) => ids.map((id) => {
      const found = root.querySelectorAll(`[data-testid="${id}"]`);
      if (found.length !== 1) throw new Error(`${found.length} of ${id}`);
      const { x, y, width, height } = found[0]!.getBoundingClientRect();
      if (!width || !height) throw new Error(`${id} is not on screen`);
      return { x, y, width, height };
    }), fixed);

  // The first and last channel: the ones between repeat the same column.
  const controls = await pane
    .locator('[role="slider"]:is([data-testid^="control-ch1_"], [data-testid^="control-ch8_"])')
    .evaluateAll((els) => els.map((el) => el.getAttribute('data-testid')!));
  expect(controls.length, 'both columns have controls').toBeGreaterThan(8);
  const covered: string[] = [];
  for (const id of controls) {
    const el = pane.getByTestId(id);
    await el.scrollIntoViewIfNeeded();
    const before = await boxes();
    await el.focus();
    await el.press('ArrowUp');
    await expect(tagOf(el)).toBeVisible();
    const after = await boxes();
    expect(after, `${id} in use moves nothing`).toEqual(before);
    const tag = (await tagOf(el).boundingBox())!;
    after.forEach((b, i) => {
      const apart = b.x + b.width <= tag.x || tag.x + tag.width <= b.x || b.y + b.height <= tag.y || tag.y + tag.height <= b.y;
      if (!apart) covered.push(`${id} over #${i}`);
    });
    await el.blur();
  }
  expect(covered).toEqual([]);
});
