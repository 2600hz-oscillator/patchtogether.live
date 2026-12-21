// A knob drag, an undo and a non-local write still reach the ENGINE and the
// rendered control when the snapshot bus patches its arrays in place and the
// reconciler skips the entries it already diffed (2026-12-19 performance
// review, findings 2/3).
//
// Why a browser test: the unit lane compiles `.svelte.ts` against Svelte's
// SERVER runtime, so it cannot see a reactivity defect (a derived that stops
// updating because an array or entry it keys on is reused), and it never runs
// the real engine. Here the whole chain runs: Y.Doc → snapshot bus → Canvas +
// reconciler → AudioEngine.
//
// The rack has SEVERAL modules on purpose. With one module there is nothing to
// reuse, and a skip that wrongly stuck on an untouched node could not show.
//
// Writes go through the dev `__ydoc` / `__patch` globals, the in-place nested
// write a Knob/Fader performs (see slider-drag.spec.ts). Waits are observable
// state (`expect.poll`) or animation frames, never a fixed delay.

import { test, expect, type Page, type Locator } from '@playwright/test';
import { spawnPatch } from './_helpers';

type W = {
  __patch: { nodes: Record<string, { id: string; type: string; domain: string; params?: Record<string, number> } | undefined> };
  __ydoc: { transact: (fn: () => void, origin?: unknown) => void };
  __undoManager: { undo: () => void; stopCapturing: () => void; trackedOrigins: Set<unknown> };
  __engine?: () => { readParam: (n: { id: string; type: string; domain: string }, p: string) => number | undefined } | null;
};

async function engineParam(page: Page, id: string, param: string): Promise<number | undefined> {
  return page.evaluate(
    ({ id, param }) => {
      const w = globalThis as unknown as W;
      const eng = w.__engine?.();
      const node = w.__patch.nodes[id];
      if (!eng || !node) return undefined;
      return eng.readParam(node, param) ?? undefined;
    },
    { id, param },
  );
}

/** A knob drag's shape: one transaction per animation frame, ending on `to`.
 *  `origin` 'local' tags the writes the way setNodeParam does (undo-tracked);
 *  'remote' uses an origin the UndoManager does not track, like a peer's. */
async function dragParam(
  page: Page,
  id: string,
  param: string,
  from: number,
  to: number,
  frames: number,
  origin: 'local' | 'remote',
): Promise<void> {
  await page.evaluate(
    async ({ id, param, from, to, frames, origin }) => {
      const w = globalThis as unknown as W;
      const local = [...w.__undoManager.trackedOrigins].find((o) => typeof o === 'symbol');
      const tag = origin === 'local' ? local : 'e2e-remote-peer';
      for (let i = 1; i <= frames; i++) {
        await new Promise<void>((r) => requestAnimationFrame(() => r()));
        const v = from + ((to - from) * i) / frames;
        w.__ydoc.transact(() => {
          const n = w.__patch.nodes[id];
          if (n?.params) n.params[param] = v;
        }, tag);
      }
    },
    { id, param, from, to, frames, origin },
  );
}

async function ariaValueNow(control: Locator): Promise<number> {
  const raw = await control.getAttribute('aria-valuenow');
  return raw === null ? NaN : Number(raw);
}

const control = (page: Page, id: string, param: string): Locator =>
  page.locator(`.svelte-flow__node[data-id="${id}"] [data-testid="control-${param}"][role="slider"]`).first();

test('knob drag, undo and a non-local write reach the engine and the control on a multi-module rack', async ({ page }) => {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(page, [
    { id: 'env', type: 'adsr', params: { attack: 0.5 } },
    { id: 'amp', type: 'vca', params: { base: 0.25 } },
    { id: 'amp2', type: 'vca', params: { base: 0.4 } },
    { id: 'amp3', type: 'vca', params: { base: 0.6 } },
    { id: 'env2', type: 'adsr', params: { attack: 1 } },
  ]);
  const attack = control(page, 'env', 'attack');
  const base = control(page, 'amp', 'base');
  await attack.waitFor({ state: 'visible', timeout: 10_000 });
  await base.waitFor({ state: 'visible', timeout: 10_000 });
  await expect.poll(() => engineParam(page, 'env', 'attack'), { timeout: 10_000 }).toBeCloseTo(0.5, 2);
  await expect.poll(() => engineParam(page, 'amp', 'base'), { timeout: 10_000 }).toBeCloseTo(0.25, 2);

  // 1. A local drag on ONE module: thirty commits, one per frame.
  await page.evaluate(() => (globalThis as unknown as W).__undoManager.stopCapturing());
  await dragParam(page, 'env', 'attack', 0.5, 4, 30, 'local');
  await expect.poll(() => engineParam(page, 'env', 'attack'), { timeout: 5_000 }).toBeCloseTo(4, 1);
  await expect.poll(() => ariaValueNow(attack), { timeout: 5_000 }).toBeCloseTo(4, 1);
  // The modules nobody touched kept their values in the engine.
  expect(await engineParam(page, 'amp', 'base')).toBeCloseTo(0.25, 2);
  expect(await engineParam(page, 'env2', 'attack')).toBeCloseTo(1, 2);

  // 2. Now a DIFFERENT module, after a long run of passes that skipped it.
  await dragParam(page, 'amp', 'base', 0.25, 0.8, 20, 'remote');
  await expect.poll(() => engineParam(page, 'amp', 'base'), { timeout: 5_000 }).toBeCloseTo(0.8, 2);
  await expect.poll(() => ariaValueNow(base), { timeout: 5_000 }).toBeCloseTo(0.8, 2);
  // …and it did not disturb the first one.
  expect(await engineParam(page, 'env', 'attack')).toBeCloseTo(4, 1);

  // 3. Undo the local drag: the UndoManager's reverse transaction must reach
  //    the engine and the control too. The non-local write is not undone.
  await page.evaluate(() => (globalThis as unknown as W).__undoManager.undo());
  await expect.poll(() => engineParam(page, 'env', 'attack'), { timeout: 5_000 }).toBeCloseTo(0.5, 2);
  await expect.poll(() => ariaValueNow(attack), { timeout: 5_000 }).toBeCloseTo(0.5, 2);
  expect(await engineParam(page, 'amp', 'base')).toBeCloseTo(0.8, 2);
});
