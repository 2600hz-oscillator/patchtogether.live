// @auth tests: the share link's KEY is what admits a tab to a room.
//
// There are no accounts and no tokens (owner direction 2026-12-18). A room is
// /r/<room>#<key>; the rendezvous service stores a hash derived from the key
// of whoever is in the room, and turns away a newcomer whose hash differs.
// It never sees the key itself. What a wrong-key tab can and cannot learn is
// covered on the real route in rack-share.spec.ts; these pin the handshake.
//
// Run only @auth:  flox activate -- task e2e -- --grep @auth

import { test, expect } from '@playwright/test';

async function attempt(
  page: import('@playwright/test').Page,
  rackspaceId: string,
  key: string | undefined,
): Promise<{ ok: boolean; reason?: string }> {
  return await page.evaluate(
    async ({ id, t }) => {
      const w = window as unknown as {
        __attachProvider: (id: string, key?: string) => Promise<unknown>;
      };
      try {
        await w.__attachProvider(id, t);
        return { ok: true };
      } catch (e) {
        return { ok: false, reason: e instanceof Error ? e.message : String(e) };
      }
    },
    { id: rackspaceId, t: key },
  );
}

const ready = async (page: import('@playwright/test').Page) => {
  await page.goto('/rack?seed=none');
  await page.waitForFunction(
    () => typeof (window as unknown as { __attachProvider?: unknown }).__attachProvider === 'function',
  );
};

test.describe('@auth', () => {
  test('a tab holding the same key as the room is admitted', async ({ browser }) => {
    const id = `auth-${Date.now()}-same`;
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    try {
      await ready(a);
      await ready(b);
      expect((await attempt(a, id, undefined)).ok).toBe(true);
      const r = await attempt(b, id, undefined);
      expect(r.ok, `attach: ${r.reason ?? 'ok'}`).toBe(true);
    } finally {
      await a.context().close();
      await b.context().close();
    }
  });

  test('a tab holding a different key is turned away as unauthorized', async ({ browser }) => {
    const id = `auth-${Date.now()}-diff`;
    const a = await (await browser.newContext()).newPage();
    const b = await (await browser.newContext()).newPage();
    try {
      await ready(a);
      await ready(b);
      expect((await attempt(a, id, 'the-right-key-for-this-room-0001')).ok).toBe(true);
      const r = await attempt(b, id, 'some-other-key-entirely-00000002');
      expect(r.ok).toBe(false);
      expect(r.reason).toBe('unauthorized');
      // The rejected tab took no seat: the first tab is still alone.
      const roster = await a.evaluate(
        () => (window as unknown as { __provider: { roster: unknown[] } }).__provider.roster.length,
      );
      expect(roster).toBe(1);
    } finally {
      await a.context().close();
      await b.context().close();
    }
  });

  test('an empty room has no key yet: whoever arrives first sets it', async ({ page }) => {
    // A room with nobody in it has no record at all (the rack lives only in
    // the browsers of people present), so there is nothing to check a key
    // against. This is by design, not a hole: a stranger who invents a key for
    // an empty room gets an empty room.
    await ready(page);
    const r = await attempt(page, `auth-${Date.now()}-first`, 'any-key-at-all-because-first-0003');
    expect(r.ok, `attach: ${r.reason ?? 'ok'}`).toBe(true);
  });
});
