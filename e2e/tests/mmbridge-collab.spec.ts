// Two players in one room, one MetaModule: only the computer whose player pressed
// Connect sends, and the jack settings are shared.

import { test, expect, type Browser, type Page } from '@playwright/test';
import { spawnPatch } from './_helpers';
import { SYNC_BUDGET_MS, SYNC_POLL_INTERVALS } from './_collab-helpers';
import { setNodeParams } from './_module-coverage-helpers';
import {
  installFakeMetaModule,
  metaModuleHistory,
  midiAccessCallCount,
  readMidiOutCaptured,
} from '../_helpers/midi';

const MM = 'mm';
const SYNC = { timeout: SYNC_BUDGET_MS, intervals: SYNC_POLL_INTERVALS };

/** A player with a MetaModule of their own plugged in, in the shared room. */
async function join(browser: Browser, room: string, name: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage();
  await installFakeMetaModule(page);
  await page.goto('/rack?seed=none');
  await page.waitForFunction(() => {
    const w = window as unknown as { __attachProvider?: unknown; __ensureEngine?: unknown };
    return typeof w.__attachProvider === 'function' && typeof w.__ensureEngine === 'function';
  });
  await page.evaluate(
    async ({ room, name }) => {
      const w = window as unknown as {
        __attachProvider(id: string): Promise<unknown>;
        __ensureEngine(): Promise<unknown>;
        __setAwarenessUser(u: { id: string; displayName: string; color: string }): boolean;
      };
      await w.__attachProvider(room);
      await w.__ensureEngine();
      w.__setAwarenessUser({ id: name, displayName: name, color: '#3b82f6' });
    },
    { room, name },
  );
  return page;
}

test.describe('@collab metamodule bridge', () => {
  test.setTimeout(120_000);

  test('only the player who pressed Connect sends; a class change reaches the other', async ({
    browser,
  }) => {
    const room = `mmbridge-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const a = await join(browser, room, 'mm-a');
    const b = await join(browser, room, 'mm-b');
    try {
      await spawnPatch(
        a,
        [
          { id: 'lfo', type: 'lfo', position: { x: 40, y: 60 }, params: { rate: 4 } },
          { id: MM, type: 'mmbridge', position: { x: 420, y: 60 } },
        ],
        [{
          id: 'e', from: { nodeId: 'lfo', portId: 'phase0' }, to: { nodeId: MM, portId: 'out1' },
          sourceType: 'cv', targetType: 'cv',
        }],
      );
      const plate = (page: Page) =>
        page.locator(`[data-testid="dock-fullview-pane"][data-pane-node="${MM}"]`);
      for (const page of [a, b]) {
        await expect(
          page.locator(`.svelte-flow__node[data-id="${MM}"]`).first(),
        ).toBeAttached({ timeout: SYNC_BUDGET_MS });
        await page.evaluate(
          (id) =>
            (globalThis as unknown as { __openDockFullView(id: string): void }).__openDockFullView(id),
          MM,
        );
      }
      await plate(a).getByTestId('shell-cell-mmbridge-connect').click();
      await expect(plate(a).getByTestId(`mmbridge-body-${MM}`)).toHaveAttribute('data-state', 'connected');
      const wave = async (): Promise<number> => new Set((await metaModuleHistory(a))[0]!).size;
      await expect.poll(wave, SYNC).toBeGreaterThan(50);

      // A gate jack has two levels. B changes the class; A's MetaModule follows.
      await setNodeParams(b, MM, { out1_class: 2 });
      const classOnA = () =>
        a.evaluate(
          (id) =>
            (globalThis as unknown as { __patch: { nodes: Record<string, { params: Record<string, number> }> } })
              .__patch.nodes[id]!.params.out1_class,
          MM,
        );
      await expect.poll(classOnA, SYNC).toBe(2);
      // The last ten places the jack has been are all one of the two.
      await expect
        .poll(
          async () =>
            (await metaModuleHistory(a))[0]!.slice(-10).filter((v) => v !== 0 && v < 0.99).length,
          SYNC,
        )
        .toBe(0);

      await expect(plate(b).getByTestId(`mmbridge-body-${MM}`)).toHaveAttribute('data-state', 'off');
      expect(await midiAccessCallCount(b)).toBe(0);
      expect(await readMidiOutCaptured(b)).toEqual([]);
    } finally {
      await a.context().close();
      await b.context().close();
    }
  });
});
