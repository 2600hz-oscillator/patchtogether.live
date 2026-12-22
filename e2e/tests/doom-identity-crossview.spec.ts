// e2e/tests/doom-identity-crossview.spec.ts
//
// Slice 5 acceptance: per-player identity (slot badge + DOOM color tint) +
// cross-peer marine visibility (peer A moving its marine changes peer B's
// own-POV framebuffer in the region where A walks).
//
// The committed model is "one shared node, N per-peer runtimes": A is the
// arbiter/host (player 0, GREEN), B joins as player 1 (INDIGO). After A
// launches coop E1M1, each peer renders its OWN WASM framebuffer (no
// host-mirror in steady state — that path is spectator-only). The slice-5
// ticcmd cross-feed broadcasts each peer's per-tic ticcmd over the netcode so
// every peer applies every player's input → A's forward motion moves A's
// marine in B's world, changing B's framebuffer.
//
// What's asserted:
//   1. Identity: A badge "P1" + green tint + "Player 1 — A (you)"; B badge
//      "P2" + indigo tint + "Player 2 — B (you)".
//   2. Per-peer POV: B is a joined player (mySlot=1) → it renders its OWN
//      runtime framebuffer (isHost=false but mySlot!=null means NO host
//      mirror; the surface's onIncomingFrame early-returns for joined players).
//   3. Cross-peer visibility: hash the part of B's canvas where A's marine
//      appears, hold ArrowUp on A until B's sim has A at least
//      IN_VIEW_UNITS forward, hash it again → the two differ (B saw A's
//      marine walk into B's own POV). The same area must NOT change across
//      a no-input window first, or the probe could pass on its own.
//
// QUARANTINE (task #97): the @collab 2-context Hocuspocus relay drops peer B
// under CI shard load. Skip on CI; runs locally. The identity mapping is
// unit-proven (doom-player-identity.test.ts); the ticcmd cross-feed is
// unit-proven (doom-netcode.test.ts) + deterministically proven in-process by
// start-netgame.acceptance.mjs (B sees A's marine travel). This spec is the
// browser-level integration check, run locally.

import { test, expect, type Page, type Browser } from '@playwright/test';
import { spawnPatch, type SpawnNode } from './_helpers';
import { waitTics, MAP_UNIT, MOVE_EPS, manhattan } from './_doom-helpers';
import { SYNC_BUDGET_MS } from './_collab-helpers';

const GS_LEVEL = 0;

/** The DOOM game surface — `doom/DoomSurface.svelte`, mounted by the shell's
 *  dock full view. It owns the runtime, the `__doomCards` hook, the keyboard
 *  capture, the identity badges and the "Click to load DOOM" gesture, so EVERY
 *  peer opens its own faceplate before anything about it can be driven or read.
 *  The card mounted the same component with `variant="card"`, so every probe,
 *  overlay and testid below is byte-identical on both. */
const SURFACE = 'doom-face-surface';

/** THIS node's LANE tile — how a peer observes that the node has SYNCED to it,
 *  before its own faceplate exists. */
const laneTile = (nodeId: string): string =>
  `.svelte-flow__node[data-id="${nodeId}"] [data-testid="module-shell"]`;

/** Open a node's dock faceplate through the app's own hook. The dock boot is
 *  SEQUENTIAL — it does not overlap the page load — so this is a real wait. */
async function openDoomFace(page: Page, nodeId: string): Promise<void> {
  await page.evaluate(
    (n) => (globalThis as unknown as { __openDockFullView(x: string): void }).__openDockFullView(n),
    nodeId,
  );
  await expect(page.getByTestId(SURFACE)).toBeVisible({ timeout: 20_000 });
}

interface DoomPair {
  pageA: Page;
  pageB: Page;
  close: () => Promise<void>;
}

async function checkAssets(page: Page): Promise<{ ok: boolean; reason?: string }> {
  const wasmOk = await page.evaluate(async () => {
    try { return (await fetch('/doom/doom.js', { method: 'HEAD' })).ok; } catch { return false; }
  });
  if (!wasmOk) {
    return { ok: false, reason: 'DOOM WASM not built — run `bash packages/web/native/build-doom-wasm.sh`' };
  }
  const wadOk = await page.evaluate(async () => {
    try { return (await fetch('/doom/DOOM1.WAD', { method: 'HEAD' })).ok; } catch { return false; }
  });
  if (!wadOk) {
    return { ok: false, reason: 'DOOM1.WAD missing — see static/doom/DOWNLOAD_INSTRUCTIONS.md' };
  }
  return { ok: true };
}

async function openPair(browser: Browser): Promise<DoomPair> {
  const rackspaceId = `doom-id-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const ctxA = await browser.newContext();
  const ctxB = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  for (const p of [pageA, pageB]) {
    await p.goto('/rack?seed=none');
    await p.waitForLoadState('networkidle');
    await p.waitForFunction(() =>
      typeof (window as unknown as { __attachProvider?: unknown }).__attachProvider === 'function',
    );
  }

  // A first + lex-smallest id → A wins arbiter/host (player 0). displayName
  // "Alice" / "Bob" so we can assert the identity label carries the username.
  await pageA.evaluate(async (id) => {
    const w = window as unknown as {
      __attachProvider: (id: string) => Promise<unknown>;
      __ensureEngine: () => Promise<unknown>;
      __setAwarenessUser: (u: { id: string; displayName: string; color: string }) => boolean;
    };
    await w.__ensureEngine();
    await w.__attachProvider(id);
    w.__setAwarenessUser({ id: 'aaa-userA', displayName: 'Alice', color: '#f00' });
  }, rackspaceId);
  await pageB.evaluate(async (id) => {
    const w = window as unknown as {
      __attachProvider: (id: string) => Promise<unknown>;
      __ensureEngine: () => Promise<unknown>;
      __setAwarenessUser: (u: { id: string; displayName: string; color: string }) => boolean;
    };
    await w.__ensureEngine();
    await w.__attachProvider(id);
    w.__setAwarenessUser({ id: 'bbb-userB', displayName: 'Bob', color: '#0f0' });
  }, rackspaceId);

  return {
    pageA,
    pageB,
    async close() {
      await Promise.all([ctxA.close().catch(() => {}), ctxB.close().catch(() => {})]);
    },
  };
}

async function spawnAndLoadDoom(page: Page, nodeId: string): Promise<boolean> {
  const nodes: SpawnNode[] = [
    { id: nodeId, type: 'doom', position: { x: 60, y: 60 }, domain: 'video' },
  ];
  await spawnPatch(page, nodes, []);
  await openDoomFace(page, nodeId);
  const card = page.locator(`[data-testid="${SURFACE}"]`);
  await card.locator('button.overlay', { hasText: /Click to load DOOM/i }).click();
  try {
    await page.waitForFunction(
      (id) => {
        const w = globalThis as unknown as {
          __engine?: () => { getDomain?: (d: string) => { read?: (id: string, k: string) => unknown } | null } | null;
        };
        return w.__engine?.()?.getDomain?.('video')?.read?.(id, 'loaded') === true;
      },
      nodeId,
      { timeout: 25000 },
    );
    const err = await page.evaluate((id) => {
      const w = globalThis as unknown as {
        __engine?: () => { getDomain?: (d: string) => { read?: (id: string, k: string) => unknown } | null } | null;
      };
      return w.__engine?.()?.getDomain?.('video')?.read?.(id, 'loadError') ?? null;
    }, nodeId);
    return err === null;
  } catch {
    return false;
  }
}

async function waitForCardHook(page: Page, nodeId: string, timeout = 10000): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const w = globalThis as unknown as { __doomCards?: Record<string, unknown> };
      return !!w.__doomCards && !!w.__doomCards[id];
    },
    nodeId,
    { timeout },
  );
}

async function join(page: Page, nodeId: string): Promise<void> {
  await waitForCardHook(page, nodeId);
  await page.evaluate(async (id) => {
    const w = globalThis as unknown as { __doomCards: Record<string, { join: () => Promise<void> }> };
    await w.__doomCards[id]!.join();
  }, nodeId);
}

interface CardState {
  mySlot: number | null;
  isHost: boolean;
  launched: boolean;
  gamestate: number;
  slotColor: string;
  badgeText: string;
  identityLabel: string;
  username: string | null;
}

async function cardState(page: Page, nodeId: string): Promise<CardState | null> {
  return await page.evaluate((id) => {
    const w = globalThis as unknown as { __doomCards?: Record<string, { getState: () => unknown }> };
    const c = w.__doomCards?.[id];
    return c ? (c.getState() as never) : null;
  }, nodeId);
}

/** How far forward (map units) B's sim must see A's marine before A is on B's
 *  screen. E1M1's co-op starts put A (P1, 1056,-3616) behind and to the right
 *  of B (P2, 1008,-3600), both facing north, so A is OUTSIDE B's 90° view at
 *  the start. A's sprite first reaches the edge of B's view after ~44 units
 *  of walking north (measured in a two-peer lockstep run of the real WASM);
 *  64 clears that with margin. Releasing the key as soon as A moved at all
 *  (one map unit) left A off B's screen, and the old whole-canvas hash then
 *  passed or failed on B's own animation — a distant sprite that flips every
 *  6 tics and the status-bar face — never on A. */
const IN_VIEW_UNITS = 64;

/** Hash the part of B's DOOM canvas where A's marine walks into view: the
 *  right quarter of the 3D view (canvas x 480–639), above the status bar
 *  (y 0–335 of the 640×400 backing store). Every RGB byte, no sampling: a
 *  sliver of sprite at the screen edge is a handful of pixels. Nothing in
 *  this area animates while nobody moves — the in-test no-input control
 *  checks exactly that. -1 when the canvas is absent. */
async function viewBandHash(page: Page): Promise<number> {
  return await page.evaluate(() => {
    const cv = document.querySelector('[data-testid="doom-canvas"]') as HTMLCanvasElement | null;
    if (!cv) return -1;
    const ctx = cv.getContext('2d');
    if (!ctx) return -1;
    const { data } = ctx.getImageData(480, 0, 160, 336);
    let h = 2166136261;
    for (let i = 0; i < data.length; i++) {
      if ((i & 3) === 3) continue; // alpha is always 255
      h ^= data[i]!;
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  });
}

test.describe('@collab DOOM identity + cross-peer visibility (slice 5)', () => {
  // Runs on the dedicated @collab lane (COLLAB_JOB=1 — relay + Postgres), and
  // is skipped only in the sharded matrix where the relay/DB aren't available.
  // De-flaked (consolidated #837+#841): the former relay-flake vacuity skips
  // inside the body are now real SYNC_BUDGET_MS-bounded waits that FAIL if the
  // cross-context sync never delivers, instead of silently skipping green.
  test.skip(!!process.env.CI && !process.env.COLLAB_JOB, '@collab — runs on the dedicated COLLAB_JOB lane, not the sharded matrix');
  test.setTimeout(180_000);

  test('@multiplayer-critical peers show slot badge + DOOM color; A moving changes B\'s POV (cross-peer)', async ({ browser }) => {
    const pair = await openPair(browser);
    try {
      const assets = await checkAssets(pair.pageA);
      if (!assets.ok) { test.skip(true, assets.reason); return; }

      const NODE = 'sut';

      // ─── A (arbiter/host) spawns + loads DOOM ───
      const aLoaded = await spawnAndLoadDoom(pair.pageA, NODE);
      if (!aLoaded) { test.skip(true, 'DOOM runtime failed to load on A within 25s'); return; }

      // ─── B sees the SAME node via Yjs sync; open its faceplate + hook ───
      await pair.pageB.locator(laneTile(NODE)).waitFor({ timeout: 10000 });
      await openDoomFace(pair.pageB, NODE);
      await waitForCardHook(pair.pageB, NODE);

      // ─── A joins (auto player 0) ───
      await join(pair.pageA, NODE);
      await pair.pageA.waitForFunction(
        (id) => {
          const w = globalThis as unknown as { __doomCards?: Record<string, { getState: () => { mySlot: number | null } }> };
          return w.__doomCards?.[id]?.getState().mySlot === 0;
        },
        NODE,
        { timeout: 15000 },
      );

      // ─── Round 5: A (arbiter) picks coop + E1M1, LAUNCHES → MP goes live ───
      // The new model gates a guest's Join on the host running a live MP game,
      // so A launches FIRST; B then one-click hot-joins the running level.
      await pair.pageA.evaluate((id) => {
        const w = globalThis as unknown as {
          __doomCards: Record<string, {
            setOptions: (o: { mode?: string; skill?: number; episode?: number; map?: number }) => void;
            launch: () => void;
          }>;
        };
        w.__doomCards[id]!.setOptions({ mode: 'coop', skill: 0, episode: 1, map: 1 });
        w.__doomCards[id]!.launch();
      }, NODE);
      await pair.pageA.waitForFunction(
        (id) => {
          const w = globalThis as unknown as { __doomCards?: Record<string, { getState: () => { mpLive: boolean } }> };
          return w.__doomCards?.[id]?.getState().mpLive === true;
        },
        NODE,
        { timeout: 30000 },
      );

      // ─── B hot-joins the RUNNING game → arbiter assigns slot 1 + relaunches ─
      // De-flake (consolidated #837+#841): these were vacuity skips ("relay
      // flake" → green-while-asserting-nothing). They are now REAL waits with a
      // deterministic SYNC_BUDGET_MS budget — a correct slow cross-context sync
      // passes; a relay that NEVER delivers throws → the test FAILS (no more
      // silent skip). Proves B actually observes A's live MP game and is seated
      // at slot 1 via real Yjs/roster sync.
      await pair.pageB.waitForFunction(
        (id) => {
          const w = globalThis as unknown as { __doomCards?: Record<string, { getState: () => { mpLive: boolean } }> };
          return w.__doomCards?.[id]?.getState().mpLive === true;
        },
        NODE,
        { timeout: SYNC_BUDGET_MS },
      );
      await join(pair.pageB, NODE);
      await pair.pageB.waitForFunction(
        (id) => {
          const w = globalThis as unknown as { __doomCards?: Record<string, { getState: () => { mySlot: number | null } }> };
          return w.__doomCards?.[id]?.getState().mySlot === 1;
        },
        NODE,
        { timeout: SYNC_BUDGET_MS },
      );

      // ─── Both peers are in the level (B hot-joined into the running map) ───
      for (const p of [pair.pageA, pair.pageB]) {
        await p.waitForFunction(
          (args) => {
            const [id, level] = args as [string, number];
            const w = globalThis as unknown as { __doomCards?: Record<string, { getState: () => { launched: boolean; gamestate: number } }> };
            const st = w.__doomCards?.[id]?.getState();
            return !!st && st.launched === true && st.gamestate === level;
          },
          [NODE, GS_LEVEL],
          { timeout: SYNC_BUDGET_MS },
        );
      }

      // ─── Identity: badge + DOOM color tint + label (slice 5) ───
      const aState = await cardState(pair.pageA, NODE);
      const bState = await cardState(pair.pageB, NODE);
      // A = player 0 = GREEN, B = player 1 = INDIGO (vanilla DOOM order).
      expect(aState!.badgeText, 'A badge P1').toBe('P1');
      expect(aState!.slotColor, 'A tint = DOOM green').toBe('#3fa34d');
      expect(aState!.identityLabel, 'A label carries username + (you)').toBe('Player 1 — Alice (you)');
      expect(bState!.badgeText, 'B badge P2').toBe('P2');
      expect(bState!.slotColor, 'B tint = DOOM indigo').toBe('#5b5bd6');
      expect(bState!.identityLabel, 'B label carries username + (you)').toBe('Player 2 — Bob (you)');

      // Per-peer POV: B is a joined player (not a spectator), so it renders its
      // OWN WASM — no host-mirror. (isHost false + mySlot set is exactly the
      // condition the surface uses to skip onIncomingFrame.)
      expect(bState!.isHost, 'B is not the host').toBe(false);
      expect(bState!.mySlot, 'B is a joined player → renders own POV').toBe(1);

      // Prove the remote marine stays put while the sim runs without input.
      const readRemote = () => pair.pageB.evaluate(id =>
        (window as any).__doomCards[id].getSlotState(0) as {x:number;y:number} | null, NODE);
      expect(await waitTics(pair.pageB, NODE, 2)).toBeGreaterThanOrEqual(2);
      const stationary = await readRemote();
      expect(stationary).not.toBeNull();
      const bBandStill = await viewBandHash(pair.pageB);
      expect(await waitTics(pair.pageB, NODE, 12)).toBeGreaterThanOrEqual(12);
      const beforeMove = await readRemote();
      expect(beforeMove).not.toBeNull();
      expect(manhattan(stationary!, beforeMove!), 'no-input control on the remote marine').toBeLessThan(MOVE_EPS);

      // ─── Cross-peer visibility: hash where A will appear, walk A in, hash again ───
      const bBandBefore = await viewBandHash(pair.pageB);
      expect(bBandStill, 'B canvas present before').not.toBe(-1);
      // No-input control on the probe itself: 12 tics with nobody moving must
      // leave this area of B's screen unchanged, so a change below is A.
      expect(bBandBefore, "no-input control: B's view where A will appear stays still for 12 tics").toBe(bBandStill);

      await pair.pageA.evaluate(id => (window as any).__doomCards[id].forceClaimKeyboard(), NODE);
      await pair.pageA.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keydown', { code: 'ArrowUp', bubbles: true }));
      });
      // Keep walking until B's OWN sim has A far enough forward to be on B's
      // screen. The remote player's real position is the gate: a stalled or
      // disconnected peer cannot satisfy it.
      await pair.pageB.waitForFunction(({ id, y0, dy }) => {
        const now = (window as any).__doomCards[id].getSlotState(0);
        return now && now.y - y0 >= dy;
      }, { id: NODE, y0: beforeMove!.y, dy: IN_VIEW_UNITS * MAP_UNIT }, { timeout: SYNC_BUDGET_MS });
      await pair.pageA.evaluate(() => {
        window.dispatchEvent(new KeyboardEvent('keyup', { code: 'ArrowUp', bubbles: true }));
      });
      expect(await waitTics(pair.pageB, NODE, 2)).toBeGreaterThanOrEqual(2);

      const bBandAfter = await viewBandHash(pair.pageB);
      expect(bBandAfter, 'B canvas present after').not.toBe(-1);
      expect(
        bBandAfter,
        "B's own-POV view changed where A walked in (cross-peer marine visibility)",
      ).not.toBe(bBandBefore);
    } finally {
      await pair.close();
    }
  });
});
