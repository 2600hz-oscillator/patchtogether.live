// MUTE, SOLO and the SIGNAL LAMPS on the mixer's channels, from the button to
// the sound: two real oscillators into channels 1 and 2, the switches clicked
// on the open mixer, and the engine's own post-fader levels read back.
//
// What mute and solo do to the sends, and that the switch is a ramp, is
// measured on the DSP in art/scenarios/mixmstrs/mute-solo.test.ts.

import { test, expect, type Page } from './_fixtures';
import { spawnPatch } from './_helpers';

const MIX = 'mx1';
const HEARD = 0.02;

/** Which of channels 1 to 3 reach the mix, read after the fader. */
async function heard(page: Page): Promise<boolean[]> {
  return page.evaluate(
    ([id, floor]) => {
      const w = window as unknown as {
        __engine?: () => { read(node: unknown, key: string): unknown } | null;
        __patch: { nodes: Record<string, unknown> };
      };
      const levels = w.__engine?.()?.read(w.__patch.nodes[id as string], 'levels') as number[] | undefined;
      return (levels ?? []).slice(0, 3).map((v) => v > (floor as number));
    },
    [MIX, HEARD] as const,
  );
}

const savedParam = (page: Page, param: string) =>
  page.evaluate(
    ([id, p]) =>
      (window as unknown as { __patch: { nodes: Record<string, { params?: Record<string, number> }> } })
        .__patch.nodes[id!]?.params?.[p!],
    [MIX, param] as const,
  );

test('mute and solo silence channels, and the lamps still show what is coming in', async ({
  page,
  errorWatch,
}) => {
  void errorWatch;
  await page.goto('/rack?seed=none');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: 30_000 });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await spawnPatch(
    page,
    [
      { id: 'osc1', type: 'analogVco', position: { x: 0, y: 200 } },
      { id: 'osc2', type: 'analogVco', position: { x: 0, y: 500 } },
      { id: MIX, type: 'mixmstrs', position: { x: 400, y: 0 } },
    ],
    [1, 2].flatMap((ch) =>
      (['L', 'R'] as const).map((leg) => ({
        id: `e${ch}${leg}`,
        from: { nodeId: `osc${ch}`, portId: 'sine' },
        to: { nodeId: MIX, portId: `ch${ch}${leg}` },
      })),
    ),
  );
  const expectHeard = (want: boolean[], why: string) =>
    expect.poll(() => heard(page), { message: why, timeout: 20_000 }).toEqual(want);
  await expectHeard([true, true, false], 'both oscillators are heard to begin with');

  await page.evaluate((id) => {
    (globalThis as unknown as { __openDockFullView: (id: string) => void }).__openDockFullView(id);
  }, MIX);
  const mixer = page.getByTestId('dock-full-view');
  const button = (id: string) => mixer.getByTestId(`control-${id}`);
  const lamp = (ch: number) => mixer.getByTestId(`signal-lamp-${ch}`);

  // Every channel has all three.
  for (let ch = 1; ch <= 8; ch++) {
    await expect(button(`ch${ch}_mute`)).toHaveCount(1);
    await expect(button(`ch${ch}_solo`)).toHaveCount(1);
    await expect(lamp(ch)).toHaveCount(1);
  }
  await expect(lamp(1)).toHaveAttribute('data-lit', 'true');
  await expect(lamp(2)).toHaveAttribute('data-lit', 'true');
  await expect(lamp(3), 'nothing is patched into channel 3').toHaveAttribute('data-lit', 'false');

  // MUTE.
  await button('ch1_mute').click();
  await expect(button('ch1_mute')).toHaveAttribute('aria-checked', 'true');
  await expectHeard([false, true, false], 'mute silences channel 1 only');
  await expect(lamp(1), 'a muted channel still shows its sound').toHaveAttribute('data-lit', 'true');
  expect(await savedParam(page, 'ch1_mute'), 'saved with the rack').toBe(1);
  await button('ch1_mute').click();
  await expectHeard([true, true, false], 'and it comes back');

  // SOLO.
  await button('ch2_solo').click();
  await expectHeard([false, true, false], 'only the soloed channel is heard');
  await expect(lamp(1)).toHaveAttribute('data-lit', 'true');
  await button('ch1_solo').click();
  await expectHeard([true, true, false], 'two channels can be soloed at once');
  await button('ch2_solo').click();
  await expectHeard([true, false, false], 'the one still soloed is heard');
  await button('ch1_mute').click();
  await expectHeard([false, false, false], 'a muted channel stays silent when soloed');
  await button('ch1_solo').click();
  await expectHeard([false, true, false], 'solo off: only the mute is left');
});

test('a rack that was saved muted opens muted', async ({ page, errorWatch }) => {
  void errorWatch;
  await page.goto('/rack?seed=none');
  await expect(page.getByTestId('workflow-topbar')).toBeVisible({ timeout: 30_000 });
  await page.locator('.svelte-flow__pane:visible').first().waitFor({ state: 'visible' });
  await spawnPatch(
    page,
    [
      { id: 'osc1', type: 'analogVco', position: { x: 0, y: 200 } },
      { id: MIX, type: 'mixmstrs', position: { x: 400, y: 0 }, params: { ch1_mute: 1 } },
    ],
    [
      { id: 'a', from: { nodeId: 'osc1', portId: 'sine' }, to: { nodeId: MIX, portId: 'ch1L' } },
      { id: 'b', from: { nodeId: 'osc1', portId: 'sine' }, to: { nodeId: MIX, portId: 'ch2L' } },
    ],
  );
  // Channel 2 carries the same oscillator, so the silence on channel 1 is the mute.
  await expect.poll(() => heard(page), { timeout: 20_000 }).toEqual([false, true, false]);
});
