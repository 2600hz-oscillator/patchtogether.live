import type { Page } from '@playwright/test';

/**
 * The rack is up: its canvas has mounted, on the document it will keep.
 *
 * The canvas sets `__ensureEngine` when it mounts, and `/rack` chooses its
 * document before the canvas exists. `__attachProvider` is not enough to wait
 * for: the layout sets it, before there is a canvas.
 *
 * `spawnPatch` waits for this itself, so a spec that calls it next needs nothing.
 */
export async function waitForRackUp(page: Page): Promise<void> {
  await page.waitForFunction(
    () => typeof (globalThis as unknown as { __ensureEngine?: unknown }).__ensureEngine === 'function',
  );
}
