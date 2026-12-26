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
