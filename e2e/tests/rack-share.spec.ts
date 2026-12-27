// Sharing a rack over WebRTC — the whole owner use case, on the real route.
//
//   "i made a rack and then i get a URL and i can share it, up to 3 people can
//    join as collaborators and then subsequent people join in view only mode,
//    queued, if a collaborator quits then the next-up observer becomes a
//    collaborator"                                   — owner, 2026-12-18
//
// Every context here is a separate browser context (own storage, own
// IndexedDB, own Y.Doc) on the real /r/<room>#<key> page. The transport is the
// real one: the rendezvous Worker (packages/signal, run by wrangler) and real
// RTCPeerConnections between the contexts. Nothing is mocked.
//
// What these tests cannot see: a peer on another network. Everything runs on
// one machine over host candidates, so NAT traversal (STUN, and the absence of
// TURN) is not exercised here.

import { test, expect, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { SYNC_BUDGET_MS, SYNC_POLL_INTERVALS } from './_collab-helpers';

const POLL = { timeout: SYNC_BUDGET_MS, intervals: SYNC_POLL_INTERVALS };

interface Peer {
  ctx: BrowserContext;
  page: Page;
}

/** Arms the provider's test seam for every page this context loads: the first
 *  greeting that tab's provider would send is lost. */
async function loseFirstGreeting(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    (window as unknown as { __rtcLoseFirstGreeting: boolean }).__rtcLoseFirstGreeting = true;
  });
}

/** The seam's state and each link's re-greeting count, as this tab sees them. */
const greetingState = (p: Peer): Promise<{ seamArmed: boolean; regreets: number }> =>
  p.page.evaluate(() => {
    const pr = (window as unknown as {
      __provider: { loseNextGreeting: boolean; debugSnapshot(): { links: Array<{ regreets: number }> } };
    }).__provider;
    return {
      seamArmed: pr.loseNextGreeting,
      regreets: pr.debugSnapshot().links.reduce((n, l) => n + l.regreets, 0),
    };
  });

/** The largest Yjs client id: this tab's writes win every same-key tie. */
const HIGHEST_CLIENT_ID = 0xffffffff;

/** Give the room document this context opens a chosen Yjs client id, and
 *  note in the page the moment this tab first writes anything into it. The
 *  store hands each new document to `window.__ydoc` when that name exists,
 *  before anything is written into it; this catches the hand-off. */
async function useClientId(ctx: BrowserContext, clientId: number): Promise<void> {
  await ctx.addInitScript((id) => {
    interface Doc {
      clientID: number;
      store: { clients: Map<number, unknown> };
      on(event: 'update', fn: () => void): void;
      off(event: 'update', fn: () => void): void;
    }
    const w = window as unknown as {
      __provider?: { holdsRack?: boolean };
      __firstOwnWrite?: { holdsRack: boolean } | null;
    };
    w.__firstOwnWrite = null;
    let doc: Doc | undefined;
    Object.defineProperty(window, '__ydoc', {
      configurable: true,
      get: () => doc,
      set: (next: Doc | undefined) => {
        if (next && next !== doc && location.pathname.startsWith('/r/')) {
          next.clientID = id;
          // Every update, local or arriving, lands here; the first one after
          // which the document holds an item of this tab's own is its first write.
          const onUpdate = () => {
            if (!next.store.clients.has(next.clientID)) return;
            w.__firstOwnWrite = { holdsRack: w.__provider?.holdsRack === true };
            next.off('update', onUpdate);
          };
          next.on('update', onUpdate);
        }
        doc = next;
      },
    });
  }, clientId);
}

/** In this tab's copy, the root maps ('nodes', 'edges', …) that hold an item
 *  written by `clientId`. Yjs keeps every item under the id of its writer. */
const rootsWrittenBy = (p: Peer, clientId: number): Promise<string[]> =>
  p.page.evaluate((id) => {
    interface Item { parent?: { _item?: Item | null } | null }
    const doc = (window as unknown as {
      __ydoc: { share: Map<string, unknown>; store: { clients: Map<number, Item[]> } };
    }).__ydoc;
    const roots = new Set<string>();
    for (const item of doc.store.clients.get(id) ?? []) {
      let type = item.parent;
      while (type?._item) type = type._item.parent;
      for (const [name, root] of doc.share) if (root === type) roots.add(name);
    }
    return [...roots].sort();
  }, clientId);

/** Not told it is being tested, and never had a rack: the browser whose own
 *  first rack comes with a synth and a loop (first-rack-sound.spec.ts). */
async function asNewcomer(ctx: BrowserContext): Promise<void> {
  await ctx.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'webdriver', { get: () => false });
  });
}

/** That synth, its clip and every cable, and how many synths there are. */
const firstRackIn = (p: Peer) =>
  p.page.evaluate(() => {
    const doc = (window as unknown as { __ydoc?: { getMap(n: string): { toJSON(): Record<string, any> } } }).__ydoc;
    const nodes = doc?.getMap('nodes').toJSON() ?? {};
    return {
      synth: nodes['first-synth'] ?? null,
      clips: nodes['pinned-clipplayer']?.data?.clips ?? {},
      cables: Object.keys(doc?.getMap('edges').toJSON() ?? {}).sort(),
      synths: Object.values(nodes).filter((n) => n.type === 'treeohvox').length,
    };
  });

async function open(
  browser: Browser, url: string,
  opts: { loseFirstGreeting?: boolean; clientId?: number; newcomer?: boolean } = {},
): Promise<Peer> {
  // A person's browser lets a click copy; this one refuses unless told, and
  // then sharing opens a box to copy the link by hand, over the whole page.
  const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  if (opts.loseFirstGreeting) await loseFirstGreeting(ctx);
  if (opts.newcomer) await asNewcomer(ctx);
  if (opts.clientId !== undefined) await useClientId(ctx, opts.clientId);
  const page = await ctx.newPage();
  await page.goto(url);
  return { ctx, page };
}

const badge = (p: Peer) => p.page.getByTestId('role-badge');

/** The "click anywhere to enable audio" sheet may or may not be up, depending on
 *  what the browser allows; click it away whenever it is in the way, and start
 *  from a page where it is gone. The sheet can also go by itself, when audio
 *  starts without a click. A locator click then waits for it to come BACK, for
 *  the whole test; a click on the element that was there fails at once, and
 *  there is nothing left to do. (Same handler, with the longer story:
 *  rack-stale-rig-stays-in-browser.spec.ts.) */
async function clickThroughAudioGate({ page }: Peer): Promise<void> {
  const gate = page.getByTestId('audio-gate');
  await page.addLocatorHandler(gate, async () => {
    const sheet = await page.$('[data-testid="audio-gate"]');
    if (!sheet) return;
    try {
      await sheet.click({ position: { x: 12, y: 12 } });
    } catch (e) {
      if (!/not attached to the DOM/.test(String(e))) throw e;
    } finally {
      await sheet.dispose();
    }
  });
  await expect(gate).toHaveCount(0, { timeout: SYNC_BUDGET_MS });
}

/** Open the link and wait until the rendezvous service has given a seat. */
async function join(browser: Browser, url: string, role: 'collaborator' | 'observer'): Promise<Peer> {
  const peer = await open(browser, url);
  await expect(badge(peer)).toHaveAttribute('data-role', role, { timeout: SYNC_BUDGET_MS });
  return peer;
}

async function addNode(p: Peer, id: string, type = 'analogVco'): Promise<void> {
  // A room shows its canvas, and its test hooks, once this tab has the rack.
  await p.page.waitForFunction(() => !!(window as unknown as { __patch?: unknown }).__patch, undefined, { timeout: SYNC_BUDGET_MS });
  await p.page.evaluate(({ nodeId, type }) => {
    const w = window as unknown as {
      __patch: { nodes: Record<string, unknown> };
      __ydoc: { transact: (fn: () => void) => void };
    };
    w.__ydoc.transact(() => {
      w.__patch.nodes[nodeId] = {
        id: nodeId, type, domain: 'audio', position: { x: 120, y: 120 }, params: {},
      };
    });
  }, { nodeId: id, type });
}

const hasNode = (p: Peer, id: string): Promise<boolean> =>
  p.page.evaluate((nodeId) => {
    const w = window as unknown as { __patch?: { nodes: Record<string, unknown> } };
    return !!w.__patch && nodeId in w.__patch.nodes;
  }, id);

const expectNode = (p: Peer, id: string) => expect.poll(() => hasNode(p, id), POLL).toBe(true);

type TapeAction = 'rec' | 'play' | 'stop';
/** Press a button of the TWOTRACKS called 'tape'; false until its engine is up. */
const tapeTransport = (p: Peer, action: TapeAction): Promise<boolean> =>
  p.page.evaluate(async (what) => {
    const w = window as unknown as {
      __ensureEngine: () => Promise<{ read(node: unknown, key: string): unknown }>;
      __patch: { nodes: Record<string, unknown> };
    };
    const port = (await w.__ensureEngine()).read(w.__patch.nodes.tape, 'workletPort') as MessagePort | undefined;
    port?.postMessage({ type: 'transport', reel: 'a', action: what });
    return !!port;
  }, action);

/** How far its tape has run, and whether it is recording. */
const tapeState = (p: Peer): Promise<{ state: string; head: number }> =>
  p.page.evaluate(async () => {
    const w = window as unknown as {
      __ensureEngine: () => Promise<{ read(node: unknown, key: string): unknown }>;
      __patch: { nodes: Record<string, { data?: { transportState_a?: string } }> };
    };
    const node = w.__patch.nodes.tape;
    return { state: node?.data?.transportState_a ?? 'gone', head: Number((await w.__ensureEngine()).read(node, 'playheadA') ?? -1) };
  });

/** Start recording on it, for as long as the test needs: a plain recording stops
 *  where the tape ends, after 20 seconds, and an overdub goes round. */
async function recordOnTape(p: Peer): Promise<void> {
  await expect.poll(() => tapeTransport(p, 'rec'), POLL).toBe(true);
  await tapeTransport(p, 'play');
  await expect.poll(async () => (await tapeState(p)).state, POLL).toBe('rec');
  await p.page.evaluate(() => {
    const { nodes } = (window as unknown as { __patch: { nodes: Record<string, { params: Record<string, number> }> } }).__patch;
    nodes.tape!.params.overdub_flag_a = 1;
  });
  await expect.poll(async () => (await tapeState(p)).state, POLL).toBe('overdub');
}

/** Cut this tab off from the room and from its disk: from here on it is a page
 *  whose edits are neither sent nor saved when it goes. */
const cutOff = (p: Peer): Promise<void> =>
  p.page.evaluate(() => {
    (window as unknown as { __provider: { disconnect(): void } }).__provider.disconnect();
    const add = IDBObjectStore.prototype.add;
    IDBObjectStore.prototype.add = function (...args: Parameters<typeof add>) {
      const request = add.apply(this, args);
      this.transaction.abort();
      return request;
    };
  });

/** Peer links with an open data channel, as this tab sees them. */
const openLinks = (p: Peer): Promise<number> =>
  p.page.evaluate(() => (window as unknown as { __provider: { connectedPeers: string[] } }).__provider.connectedPeers.length);

interface LinkView { id: string; clientId: number | null; asked: boolean; synced: boolean; docBytes: number; hears: number[] | null; passedOn: number }
const transport = (p: Peer): Promise<{ askedEveryone: number; holdsRack: boolean; links: LinkView[] }> =>
  p.page.evaluate(() => (window as unknown as {
    __provider: { debugSnapshot(): { askedEveryone: number; holdsRack: boolean; links: LinkView[] } };
  }).__provider.debugSnapshot());

interface RoomNode { position: { x: number; y: number }; params: Record<string, number>; data?: Record<string, unknown> }

/** What a person sees of three default modules: the master level, whether
 *  RECORDERBOX is there, and where SYNESTHESIA sits. */
const roomView = (p: Peer) =>
  p.page.evaluate(() => {
    const nodes = (window as unknown as { __patch: { nodes: Record<string, RoomNode | undefined> } }).__patch.nodes;
    return {
      masterVolume: nodes['pinned-mixmstrs']?.params?.master_volume ?? null,
      recorderbox: 'workflow-recorderbox' in nodes,
      synesthesiaX: nodes['workflow-synesthesia']?.position?.x ?? null,
    };
  });

/** The default modules a new rack is given are all in, and in place. */
const defaultsIn = async (p: Peer): Promise<void> => {
  await p.page.waitForFunction(() => {
    const n = (window as unknown as { __patch?: { nodes: Record<string, { data?: { videoZonePlaced?: boolean } }> } }).__patch?.nodes;
    return !!n?.['pinned-mixmstrs'] && !!n['workflow-recorderbox']
      && n['workflow-synesthesia']?.data?.videoZonePlaced === true;
  }, undefined, { timeout: SYNC_BUDGET_MS });
};

/** Let the page draw `n` frames: effects queued by the last change have run. */
const frames = (p: Peer, n: number): Promise<void> =>
  p.page.evaluate((count) => new Promise<void>((resolve) => {
    let i = 0;
    const tick = () => (++i >= count ? resolve() : requestAnimationFrame(tick));
    requestAnimationFrame(tick);
  }), n);

const presenceClientId = (p: Peer): Promise<number> =>
  p.page.evaluate(() => (window as unknown as { __provider: { awareness: { clientID: number } } }).__provider.awareness.clientID);

/** The cursor this tab shows for one remote client, if any. */
const remoteCursor = (p: Peer, clientId: number): Promise<unknown> =>
  p.page.evaluate((id) => {
    const w = window as unknown as { __getRemoteCursors: () => Array<{ clientId: number; cursor?: unknown }> };
    return w.__getRemoteCursors().find((c) => c.clientId === id)?.cursor ?? null;
  }, clientId);

/** A fresh shared rack, created the way a person does it: File → Share rack… */
/** True once this browser's on-disk replica of the room holds a record naming
 *  `needle`. Reads IndexedDB directly — a read transaction sees only committed
 *  writes — and matches the id's bytes, which Yjs stores verbatim as a map key. */
async function replicaHolds(p: Peer, needle: string): Promise<boolean> {
  return p.page.evaluate(async (text) => {
    const room = location.pathname.split('/')[2];
    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const req = indexedDB.open(`pt-rack-v1-${room}`);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    });
    if (!db) return false;
    try {
      if (!db.objectStoreNames.contains('updates')) return false;
      const rows = await new Promise<unknown[]>((resolve, reject) => {
        const req = db.transaction('updates', 'readonly').objectStore('updates').getAll();
        req.onsuccess = () => resolve(req.result as unknown[]);
        req.onerror = () => reject(req.error);
      });
      const want = new TextEncoder().encode(text);
      return rows.some((row) => {
        if (!(row instanceof Uint8Array)) return false;
        outer: for (let i = 0; i + want.length <= row.length; i++) {
          for (let j = 0; j < want.length; j++) if (row[i + j] !== want[j]) continue outer;
          return true;
        }
        return false;
      });
    } finally {
      db.close();
    }
  }, needle);
}

async function shareFromScratch(
  browser: Browser, opts: { loseFirstGreeting?: boolean } = {},
): Promise<{ owner: Peer; url: string }> {
  const owner = await open(browser, '/rack?seed=none', opts);
  await owner.page.getByTestId('workflow-file-trigger').click();
  await owner.page.getByTestId('workflow-file-share').click();
  await owner.page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
  await expect(badge(owner)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
  return { owner, url: owner.page.url() };
}

/** Attach every tab's view of its seats and links before tearing down. On a
 *  green run it is a few hundred bytes nobody reads; on a red one it is the
 *  difference between "an edit did not arrive" and knowing which end dropped it. */
async function attachTransportState(peers: Array<Peer | undefined>): Promise<void> {
  const states = await Promise.all(peers.filter(Boolean).map((p, i) =>
    p!.page.evaluate(() => {
      const w = window as unknown as { __provider?: { debugSnapshot?: () => unknown } };
      return w.__provider?.debugSnapshot?.() ?? null;
    }).then((state) => ({ tab: i, url: p!.page.url().split('#')[0], state }), (e) => ({ tab: i, error: String(e) }))));
  await test.info().attach('transport-state.json', { body: JSON.stringify(states, null, 2), contentType: 'application/json' });
}

async function closeAll(peers: Array<Peer | undefined>): Promise<void> {
  await attachTransportState(peers).catch(() => {});
  await Promise.all(peers.filter(Boolean).map((p) => p!.ctx.close().catch(() => {})));
}

test.describe('@collab shared rack over WebRTC', () => {
  test.setTimeout(180_000);

  // @smoke: this is the one test that also runs against a DEPLOYED tier after
  // each deploy (`task ci:smoke:live`). There it proves the deployed pages and
  // the deployed rendezvous Worker agree — the two tabs still sit on one
  // runner, so it says nothing about crossing a real network.
  test('@smoke a rack made privately is shared by link, and both people edit it', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      // The rack exists BEFORE it is shared: this node must come along.
      const owner = await open(browser, '/rack?seed=none');
      peers.push(owner);
      await owner.page.waitForFunction(() => !!(window as unknown as { __patch?: unknown }).__patch);
      await addNode(owner, 'made-before-sharing');

      await owner.page.getByTestId('workflow-file-trigger').click();
      await owner.page.getByTestId('workflow-file-share').click();
      await owner.page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
      await expect(badge(owner)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      await expectNode(owner, 'made-before-sharing');

      const guest = await join(browser, owner.page.url(), 'collaborator');
      peers.push(guest);
      await expectNode(guest, 'made-before-sharing');
      await expect(guest.page.getByTestId('member-count')).toContainText('2/4 collaborators');

      await addNode(guest, 'from-guest');
      await expectNode(owner, 'from-guest');
      await addNode(owner, 'from-owner');
      await expectNode(guest, 'from-owner');
    } finally {
      await closeAll(peers);
    }
  });

  // Owner, 2026-12-21: "someone joining a shared room writes their default
  // modules before they've received the room's rack — fix and add test".
  //
  // Every rack page writes its default modules (the pinned mixer and friends,
  // the video-area trio) at fixed ids. A newcomer used to write them at once,
  // into an empty copy, before it had the room's rack: CI run 50812619105
  // logged "ensured pinned modules" before "[rtc] welcome" on all six tabs.
  // Two writes to one id that never saw each other are settled by Yjs client
  // id, and the higher one stays. Client ids are random, so about half the
  // time the newcomer's fresh defaults replaced the room's own. This test gives
  // the newcomer the highest client id there is, so it is always that half.
  test('a newcomer leaves the room\'s own default modules as the room has them', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      // The creator, alone, still gets the default rack, and not by waiting
      // out the "nobody answered" fallback.
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await defaultsIn(owner);
      expect((await transport(owner)).askedEveryone).toBe(0);
      // Its clock is the pinned one, not a second one dropped on the canvas.
      expect(await owner.page.evaluate(() =>
        Object.entries((window as unknown as { __patch: { nodes: Record<string, { type: string }> } }).__patch.nodes)
          .filter(([, n]) => n.type === 'timelorde').map(([id]) => id))).toEqual(['pinned-timelorde']);

      // The owner makes the defaults their own: turns the master down, moves
      // SYNESTHESIA, deletes RECORDERBOX.
      await owner.page.evaluate(() => {
        const w = window as unknown as {
          __patch: {
            nodes: Record<string, RoomNode>;
            edges: Record<string, { source: { nodeId: string }; target: { nodeId: string } }>;
          };
          __ydoc: { transact: (fn: () => void) => void };
        };
        w.__ydoc.transact(() => {
          w.__patch.nodes['pinned-mixmstrs'].params.master_volume = 0.42;
          const syn = w.__patch.nodes['workflow-synesthesia'];
          syn.position = { x: syn.position.x + 4_320, y: syn.position.y };
          for (const [id, e] of Object.entries(w.__patch.edges)) {
            if (e.source.nodeId === 'workflow-recorderbox' || e.target.nodeId === 'workflow-recorderbox') delete w.__patch.edges[id];
          }
          delete w.__patch.nodes['workflow-recorderbox'];
        });
      });
      await frames(owner, 3);
      const ownersVersion = await roomView(owner);
      expect(ownersVersion).toEqual({ masterVolume: 0.42, recorderbox: false, synesthesiaX: expect.any(Number) });

      const guest = await open(browser, url, { clientId: HIGHEST_CLIENT_ID });
      peers.push(guest);
      await expect(badge(guest)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      expect(await guest.page.evaluate(() => (window as unknown as { __ydoc: { clientID: number } }).__ydoc.clientID))
        .toBe(HIGHEST_CLIENT_ID);

      // Done joining: the guest holds the rack, the owner has the guest's
      // answer to its question (everything the guest had written by then),
      // and both pages have drawn since, so their seeding passes have run.
      await expect.poll(async () => (await transport(guest)).holdsRack, POLL).toBe(true);
      const guestPeerId = await guest.page.evaluate(() =>
        (window as unknown as { __provider: { localPeerId: string } }).__provider.localPeerId);
      await expect.poll(async () => (await transport(owner)).links.find((l) => l.id === guestPeerId)?.synced ?? false, POLL)
        .toBe(true);
      await frames(guest, 3);
      await frames(owner, 3);

      // The room still has the owner's version, on both pages. (Soft, so a
      // failure reports every one of these, not only the first.)
      expect.soft(await roomView(owner), 'the owner\'s page').toEqual(ownersVersion);
      expect.soft(await roomView(guest), 'the guest\'s page').toEqual(ownersVersion);

      // And directly. The guest wrote nothing until it held the rack (null:
      // it never wrote at all; the client id above shows the watch was on).
      // What it may write after, its own display list under 'settings', is
      // its own to write. Nothing it wrote reached the modules or the cables.
      const firstWrite = await guest.page.evaluate(() =>
        (window as unknown as { __firstOwnWrite: { holdsRack: boolean } | null }).__firstOwnWrite);
      expect.soft(firstWrite?.holdsRack ?? true, 'the guest wrote into the room before it held the rack').toBe(true);
      for (const p of [owner, guest]) {
        const roots = await rootsWrittenBy(p, HIGHEST_CLIENT_ID);
        expect.soft(roots.filter((r) => r === 'nodes' || r === 'edges'), `guest items in modules or cables, on the ${p === owner ? 'owner' : 'guest'}'s copy`).toEqual([]);
      }
    } finally {
      await closeAll(peers);
    }
  });

  /** Four people with seats and two watching, added to `peers` in that order. */
  const roomOfSix = async (browser: Browser, peers: Peer[]): Promise<{ owner: Peer; first: Peer; second: Peer }> => {
    const { owner, url } = await shareFromScratch(browser);
    peers.push(owner);
    // So that everything big in the rack is there before anyone joins.
    await defaultsIn(owner);
    for (let i = 0; i < 3; i++) peers.push(await join(browser, url, 'collaborator'));
    const first = await join(browser, url, 'observer');
    peers.push(first);
    const second = await join(browser, url, 'observer');
    peers.push(second);
    return { owner, first, second };
  };

  test('the fifth and sixth people watch, in a queue, and cannot change the rack', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, first, second } = await roomOfSix(browser, peers);

      await expect(badge(first)).toContainText('#1 in line');
      await expect(badge(second)).toContainText('#2 in line');
      await expect(owner.page.getByTestId('member-count')).toContainText('4/4 collaborators · 2 watching');
      await expect(first.page.getByTestId('canvas-host')).toHaveAttribute('data-view-only', 'true', { timeout: SYNC_BUDGET_MS });

      // Observers see the rack live.
      await addNode(peers[2], 'while-watched');
      await expectNode(first, 'while-watched');
      await expectNode(second, 'while-watched');

      // View-only is enforced by the RECEIVERS. Make the observer's own tab
      // believe it is a collaborator, so it really does transmit — the worst
      // case, an observer running modified code — then write.
      await first.page.evaluate(() => {
        const prov = (window as unknown as { __provider: { me: { role: string } } }).__provider;
        prov.me = { ...prov.me, role: 'collaborator' };
      });
      await addNode(first, 'rogue-write');
      expect(await hasNode(first, 'rogue-write')).toBe(true);
      // …and push its whole document, not just that edit. An edit alone can
      // depend on earlier observer-only writes, and Yjs parks such an update
      // instead of applying it — which hid a disabled check from this test
      // (negative control, 2026-12-18). The full state has no such gap.
      await first.page.evaluate(() =>
        (window as unknown as { __provider: { pushFullState(): void } }).__provider.pushFullState());

      // Barrier: a later honest edit reaches everyone, so the links are alive
      // and anything the rogue write was going to do has had its chance.
      await addNode(owner, 'after-rogue');
      for (const p of peers) await expectNode(p, 'after-rogue');
      for (const p of peers.slice(0, 4)) expect(await hasNode(p, 'rogue-write')).toBe(false);
      expect(await hasNode(second, 'rogue-write')).toBe(false);
    } finally {
      await closeAll(peers);
    }
  });

  test('people who watch are sent the rack once, and nobody passes on cursors or copies they need not', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, first, second } = await roomOfSix(browser, peers);
      // Topology: an observer links to the four collaborators and not to the
      // other observer; a collaborator links to everyone else.
      await expect.poll(() => openLinks(first), POLL).toBe(4);
      await expect.poll(() => openLinks(owner), POLL).toBe(5);

      // Each observer was sent the rack once, by one collaborator, and asked
      // the other three only after that, with the state vector it brought.
      // (Negative control, 2026-12-20: asking every link as it opens, as
      // before, gave two links with a full copy in a local run; every link
      // that opens before the first answer arrives sends one.)
      // If the one asked was itself still getting the rack, it says so, and
      // the observer waits on it instead of asking the next. Before that, CI
      // run 50812619105 failed here with two links (6477 and 8843 bytes); the
      // same order, every time, is in rtc-provider.test.ts.
      // It then gets the rack as a change passed on and not as an answer, so
      // both are counted. Counting answers alone compared four empty ones
      // whenever people arrived in that order (run 52124099568).
      const evidence: Record<string, unknown> = {};
      for (const [name, o] of [['first', first], ['second', second]] as const) {
        await expect.poll(async () => (await transport(o)).links.every((l) => l.asked && l.synced), POLL).toBe(true);
        const t = await transport(o);
        evidence[name] = { askedEveryone: t.askedEveryone, docBytes: t.links.map((l) => l.docBytes) };
        expect(t.askedEveryone, `${name} never fell back to asking everyone`).toBe(0);
        const sizes = t.links.map((l) => l.docBytes).sort((a, b) => b - a);
        expect(sizes[0], `${name}: the rack came over a link`).toBeGreaterThan(1_000);
        expect(sizes.filter((n) => n > sizes[0] / 2), `${name}: links that sent the whole rack, of ${sizes}`).toHaveLength(1);
        // And it was never sent back to the person it came from.
        const back = (await transport(owner)).links.map((l) => l.docBytes);
        expect(Math.max(...back), `sent back to the owner: ${back}`).toBeLessThan(sizes[0] / 2);
      }

      // Presence goes straight from its publisher. With every link up, no
      // collaborator passes anyone else's cursor on: 20 moves of the owner's
      // cursor reach both observers with nothing sent second-hand.
      // (Negative control, 2026-12-20: passing everything on, as before, sends
      // each of those moves on again from every other collaborator.)
      const collaborators = peers.slice(0, 4);
      const publishers = await Promise.all(collaborators.map(presenceClientId));
      await Promise.all(collaborators.map((p) =>
        expect.poll(async () => (await transport(p)).links.every((l) =>
          l.hears !== null && publishers.every((c) => c === l.clientId || l.hears!.includes(c))), POLL).toBe(true)));
      const passedOn = async (p: Peer) => (await transport(p)).links.reduce((n, l) => n + l.passedOn, 0);
      const before = await Promise.all(collaborators.map(passedOn));
      // Twenty changes, each its own message, from one trip to a slow page.
      await owner.page.evaluate(() => {
        const w = window as unknown as { __setLocalCursor: (x: number, y: number) => boolean };
        for (let i = 1; i <= 20; i++) w.__setLocalCursor(i, i);
      });
      for (const o of [first, second]) {
        await expect.poll(() => remoteCursor(o, publishers[0]), POLL).toEqual({ x: 20, y: 20 });
      }
      const after = await Promise.all(collaborators.map(passedOn));
      evidence.passedOn = { before, after };
      await test.info().attach('presence-and-sync.json', { body: JSON.stringify(evidence, null, 2), contentType: 'application/json' });
      expect(after).toEqual(before);
    } finally {
      await closeAll(peers);
    }
  });

  test('when a collaborator leaves, the next observer in line is promoted and can edit', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      for (let i = 0; i < 3; i++) peers.push(await join(browser, url, 'collaborator'));
      const first = await join(browser, url, 'observer');
      const second = await join(browser, url, 'observer');
      peers.push(first, second);
      await expect(badge(second)).toContainText('#2 in line');

      // The CREATOR leaves — their seat is an ordinary seat.
      await owner.ctx.close();

      await expect(badge(first)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      await expect(badge(second)).toHaveAttribute('data-role', 'observer');
      await expect(badge(second)).toContainText('#1 in line');
      await expect(first.page.getByTestId('canvas-host')).toHaveAttribute('data-view-only', 'false');
      await expect(first.page.getByTestId('member-count')).toContainText('4/4 collaborators · 1 watching');

      // The promoted person's edits now land everywhere, including on the
      // remaining observer (a link that did not exist while both watched).
      await addNode(first, 'from-promoted');
      for (const p of [peers[1], peers[2], peers[3], second]) await expectNode(p, 'from-promoted');

      // And the room still takes newcomers at the back of the queue.
      const late = await join(browser, url, 'observer');
      peers.push(late);
      await expect(badge(late)).toContainText('#2 in line');
      await expectNode(late, 'from-promoted');
    } finally {
      await closeAll(peers);
    }
  });

  // Owner, 2026-12-26: "clear rack should ony be for the first person in, if the
  // first person leaves then that falls to the next person", and "yes load and
  // import should follow first person rule".
  const REPLACE_ROWS = {
    load: { row: 'workflow-file-load-performance', why: 'Only the first person here can load a performance' },
    quickload: { row: 'workflow-file-quickload', why: 'Only the first person here can quickload' },
    import: { row: 'workflow-file-import-json', why: 'Only the first person here can import a rack' },
    clear: { row: 'workflow-file-clear', why: 'Only the first person here can clear the rack' },
  };
  const openFileMenu = async (p: Peer) => {
    await clickThroughAudioGate(p);
    await p.page.getByTestId('workflow-file-trigger').click();
    await p.page.getByTestId('workflow-file-rawjson').click();
  };
  const cannotReplace = async (p: Peer) => {
    for (const [action, { row, why }] of Object.entries(REPLACE_ROWS)) {
      await expect(p.page.getByTestId(row)).toBeDisabled();
      await expect(p.page.getByTestId(`workflow-file-${action}-reason`)).toHaveText(why);
    }
    // Its own five slots are its own business.
    await expect(p.page.getByTestId('workflow-file-load-set')).toBeEnabled();
    await expect(p.page.getByTestId('workflow-file-new-rack')).toBeEnabled();
  };
  /** Every row can be clicked, with no reason under it. Read in one go: one
   *  look at the page of the person who made the rack can take 5 seconds. */
  const canReplace = (p: Peer) =>
    expect.poll(() => p.page.evaluate((rows) => rows.map(([action, { row }]) => {
      const button = document.querySelector<HTMLButtonElement>(`[data-testid="${row}"]`);
      const reason = document.querySelector(`[data-testid="workflow-file-${action}-reason"]`);
      return `${action}: ${!button ? 'missing' : button.disabled ? 'off' : 'on'}${reason ? ', with a reason' : ''}`;
    }), Object.entries(REPLACE_ROWS)), POLL).toEqual(Object.keys(REPLACE_ROWS).map((action) => `${action}: on`));

  /** Two people in a room, neither of whom made the rack: the maker has left,
   *  so `first` is first in line and `second` is behind. On a slow CI machine
   *  one click on the maker's page takes about 20 seconds, and one on the page
   *  of someone who came by the link 0.2 (run 52133619625), so the tests that
   *  click through a whole question use this. `beforeLeaving` runs while the
   *  maker is still there. */
  const roomOfTwo = async (
    browser: Browser, peers: Peer[], beforeLeaving: (first: Peer) => Promise<void> = async () => {},
  ): Promise<{ first: Peer; second: Peer }> => {
    const { owner, url } = await shareFromScratch(browser);
    peers.push(owner);
    await addNode(owner, 'the-rack');
    const first = await join(browser, url, 'collaborator');
    peers.push(first);
    await expectNode(first, 'the-rack');
    await openFileMenu(first);
    await beforeLeaving(first);
    // Their menu stays open, and the rows come alive.
    await owner.ctx.close();
    peers.splice(peers.indexOf(owner), 1);
    await canReplace(first);
    const second = await join(browser, url, 'collaborator');
    peers.push(second);
    await expectNode(second, 'the-rack');
    return { first, second };
  };
  const performanceFile = async (p: Peer) => Buffer.from(await p.page.evaluate(async () => {
    const w = window as unknown as { __perfZip: { export(): Promise<Uint8Array> } };
    let bin = '';
    for (const b of await w.__perfZip.export()) bin += String.fromCharCode(b);
    return btoa(bin);
  }), 'base64');
  /** From an open File menu to the question. */
  const pickPerformance = async (p: Peer, buffer: Buffer) => {
    const chooser = p.page.waitForEvent('filechooser');
    await p.page.getByTestId(REPLACE_ROWS.load.row).click();
    await (await chooser).setFiles({ name: 'rack.zip', mimeType: 'application/zip', buffer });
    await expect(p.page.getByTestId('rack-dialog')).toContainText('for everyone here');
  };

  test('only the first person in can load, quickload, import or clear', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'the-rack');
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await expectNode(guest, 'the-rack');
      await openFileMenu(guest);
      await cannotReplace(guest);
      await openFileMenu(owner);
      await canReplace(owner);
    } finally {
      await closeAll(peers);
    }
  });

  // The tape is in the browser of whoever pressed REC, so the other person is
  // told over presence, and may not remove the module either.
  test('nobody can remove a TWOTRACKS that another person is recording on', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await clickThroughAudioGate(owner);
      await addNode(owner, 'tape', 'twotracks');
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await clickThroughAudioGate(guest);
      await expectNode(guest, 'tape');

      /** Does the guest's browser know that somebody is recording on it? */
      const guestIsTold = () =>
        guest.page.evaluate(() => {
          const { awareness } = (window as unknown as {
            __provider: { awareness: { getStates(): Map<number, { recordingNodeIds?: string[] }> } };
          }).__provider;
          return [...awareness.getStates().values()].some((s) => s.recordingNodeIds?.includes('tape') ?? false);
        });
      const guestDeletes = async () => {
        // By keyboard: the module may be off this person's screen.
        const node = guest.page.locator('.svelte-flow__node[data-id="tape"]');
        if (!(await node.evaluate((el) => el.classList.contains('selected')))) await node.press('Enter');
        await expect(node).toHaveClass(/selected/);
        await node.press('Backspace');
      };

      await recordOnTape(owner);
      await expect.poll(guestIsTold, POLL).toBe(true);
      await guestDeletes();
      await expect(guest.page.getByTestId('dock-toast')).toContainText('Someone else here is recording');
      for (const p of peers) expect(await hasNode(p, 'tape')).toBe(true);

      await tapeTransport(owner, 'stop');
      await expect.poll(guestIsTold, POLL).toBe(false);
      await guestDeletes();
      for (const p of peers) await expect.poll(() => hasNode(p, 'tape'), POLL).toBe(false);
    } finally {
      await closeAll(peers);
    }
  });

  test('clearing passes on when the first person leaves, asks first, and clears for both', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { first } = await roomOfTwo(browser, peers, cannotReplace);
      const dialog = first.page.getByTestId('rack-dialog');
      await first.page.getByTestId(REPLACE_ROWS.clear.row).click();
      await expect(dialog).toContainText('for everyone in this rack');
      await first.page.getByTestId('rack-dialog-cancel').click();
      await expect(dialog).toHaveCount(0);
      for (const p of peers) expect(await hasNode(p, 'the-rack')).toBe(true);

      await first.page.getByTestId('workflow-file-trigger').click();
      await first.page.getByTestId(REPLACE_ROWS.clear.row).click();
      await first.page.getByTestId('rack-dialog-confirm').click();
      for (const p of peers) await expect.poll(() => hasNode(p, 'the-rack'), POLL).toBe(false);
    } finally {
      await closeAll(peers);
    }
  });

  test('a load by the first person asks, then replaces the rack for both', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { first, second } = await roomOfTwo(browser, peers);
      const zip = await performanceFile(first);
      await addNode(second, 'after-the-file');
      await expectNode(first, 'after-the-file');
      await pickPerformance(first, zip);
      await first.page.getByTestId('rack-dialog-confirm').click();
      for (const p of peers) {
        await expect.poll(() => hasNode(p, 'after-the-file'), POLL).toBe(false);
        await expectNode(p, 'the-rack');
      }
    } finally {
      await closeAll(peers);
    }
  });

  // The question is up when the first person drops out and comes back at the end
  // of the line. Their "Replace rack" must not go through any more.
  test('an old question does not go through once someone else is first', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { first, second } = await roomOfTwo(browser, peers);
      const zip = await performanceFile(first);
      await addNode(second, 'must-stay');
      await expectNode(first, 'must-stay');
      await openFileMenu(second);
      await cannotReplace(second);
      await pickPerformance(first, zip);
      const provider = (what: 'disconnect' | 'connect') => first.page.evaluate((w) =>
        (window as unknown as { __provider: Record<string, () => void> }).__provider[w](), what);
      await provider('disconnect');
      await canReplace(second);
      await provider('connect');
      await expect.poll(() => first.page.evaluate(() =>
        (window as unknown as { __provider: { roster: unknown[] } }).__provider.roster.length), POLL).toBe(2);
      await first.page.getByTestId('rack-dialog-confirm').click();
      await expect(first.page.getByTestId('dock-toast')).toHaveText(REPLACE_ROWS.load.why);
      await frames(first, 3);
      for (const p of peers) expect(await hasNode(p, 'must-stay')).toBe(true);

      // And the one who is first now can.
      await pickPerformance(second, zip);
      await second.page.getByTestId('rack-dialog-confirm').click();
      for (const p of peers) await expect.poll(() => hasNode(p, 'must-stay'), POLL).toBe(false);
    } finally {
      await closeAll(peers);
    }
  });

  // Nothing is clicked on the owner's page here: with three racks drawing in
  // software on one CI machine it manages about a frame a second (run
  // 52058018796), and a click there takes 15 seconds.
  test('when the first person leaves, loading and clearing pass to the second and not the third', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'the-rack');
      const second = await join(browser, url, 'collaborator');
      peers.push(second);
      await expectNode(second, 'the-rack');
      const third = await join(browser, url, 'collaborator');
      peers.push(third);
      await expectNode(third, 'the-rack');
      for (const p of [second, third]) {
        await openFileMenu(p);
        await cannotReplace(p);
      }
      // The menus stay open while the first person goes.
      await owner.ctx.close();
      peers.splice(peers.indexOf(owner), 1);
      await canReplace(second);
      await expect(third.page.getByTestId('member-count')).toContainText('2/4 collaborators', { timeout: SYNC_BUDGET_MS });
      await cannotReplace(third);
    } finally {
      await closeAll(peers);
    }
  });

  // A browser's first rack of its own comes with a synth and a loop (#2524). A
  // room is not that rack, even for a browser that has never had one.
  test('a newcomer with nobody there waits, and none of the first rack goes into the room', async ({ browser }) => {
    const link = `/r/${'n'.repeat(22)}#${'k'.repeat(43)}`;
    const guest = await open(browser, link, { newcomer: true });
    try {
      await expect(guest.page.getByTestId('room-waiting')).toContainText('Nobody who has this rack is here', { timeout: SYNC_BUDGET_MS });
      await frames(guest, 5);
      await expect(guest.page.getByTestId('canvas-host')).toHaveCount(0);
      expect(await firstRackIn(guest)).toEqual({ synth: null, clips: {}, cables: [], synths: 0 });
      expect(await replicaHolds(guest, 'first-synth')).toBe(false);
      expect((await transport(guest)).holdsRack).toBe(false);

      // Not a browser that never gets one: its own first rack still has them.
      await guest.page.goto('/rack');
      await expect.poll(async () => (await firstRackIn(guest)).synths, POLL).toBe(1);
      // And coming back to the link does not bring it along.
      await guest.page.goto(link);
      await expect(guest.page.getByTestId('room-waiting')).toContainText('Nobody who has this rack is here', { timeout: SYNC_BUDGET_MS });
      await frames(guest, 5);
      expect((await firstRackIn(guest)).synth).toBeNull();
      expect(await replicaHolds(guest, 'first-synth')).toBe(false);
    } finally {
      await closeAll([guest]);
    }
  });

  test('a newcomer gets the room\'s rack, with none of the first rack in it', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'the-rooms-own');
      const guest = await open(browser, url, { newcomer: true, clientId: HIGHEST_CLIENT_ID });
      peers.push(guest);
      await expectNode(guest, 'the-rooms-own');
      // Its first edit has crossed, so anything written before it has too.
      await addNode(guest, 'from-the-newcomer');
      await expectNode(owner, 'from-the-newcomer');
      await frames(guest, 5);
      for (const p of peers) {
        const got = await firstRackIn(p);
        expect({ synth: got.synth, clips: got.clips, synths: got.synths }).toEqual({ synth: null, clips: {}, synths: 0 });
      }
    } finally {
      await closeAll(peers);
    }
  });

  test('a first rack that is shared arrives whole, once', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const owner = await open(browser, '/rack', { newcomer: true });
      peers.push(owner);
      await clickThroughAudioGate(owner);
      await expect.poll(() => hasNode(owner, 'workflow-recorderbox'), POLL).toBe(true);
      await expect.poll(async () => (await firstRackIn(owner)).synths, POLL).toBe(1);
      const made = await firstRackIn(owner);
      expect(Object.keys(made.clips)).toHaveLength(1);
      expect(made.cables.filter((c) => c.includes('first-synth'))).toHaveLength(5);

      await owner.page.getByTestId('workflow-file-trigger').click();
      await owner.page.getByTestId('workflow-file-share').click();
      await owner.page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
      await expect(badge(owner)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      await expectNode(owner, 'first-synth');
      await frames(owner, 5);
      expect(await firstRackIn(owner)).toEqual(made);

      const guest = await open(browser, owner.page.url(), { newcomer: true });
      peers.push(guest);
      await expectNode(guest, 'first-synth');
      await addNode(guest, 'from-the-newcomer');
      await expectNode(owner, 'from-the-newcomer');
      for (const p of peers) expect(await firstRackIn(p)).toEqual(made);
    } finally {
      await closeAll(peers);
    }
  });

  test('undo in one browser leaves what the other person did, even when theirs is newer', async ({ browser }) => {
    const peers: Peer[] = [];
    const toast = (p: Peer) => p.page.getByTestId('dock-toast');
    const deleteCard = async (p: Peer, id: string) => {
      await p.page.evaluate((nodeId) => {
        const w = window as unknown as {
          __patch: { nodes: Record<string, RoomNode> };
          __flow: { setViewport(v: { x: number; y: number; zoom: number }): void };
        };
        const at = w.__patch.nodes[nodeId].position;
        w.__flow.setViewport({ x: 300 - at.x, y: 150 - at.y, zoom: 1 });
      }, id);
      await p.page.locator(`.svelte-flow__node[data-id="${id}"] .tile-name`).click({ button: 'right' });
      await p.page.locator('[role="menu"][aria-label="Module actions"]').getByRole('menuitem', { name: /^delete/i }).click();
      await expect.poll(() => hasNode(p, id), POLL).toBe(false);
    };
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'owners');
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await expectNode(guest, 'owners');
      await clickThroughAudioGate(owner);
      await clickThroughAudioGate(guest);

      await deleteCard(owner, 'owners');
      await expect(toast(owner)).toContainText('Deleted');
      await expect.poll(() => hasNode(guest, 'owners'), POLL).toBe(false);
      await expect(toast(guest)).toHaveCount(0);
      await addNode(owner, 'guests');
      await expectNode(guest, 'guests');
      await deleteCard(guest, 'guests');
      await expect(toast(guest)).toContainText('Deleted');
      await expect.poll(() => hasNode(owner, 'guests'), POLL).toBe(false);

      // The guest's delete is the newest edit in the room. It is not the owner's.
      await owner.page.keyboard.press('ControlOrMeta+z');
      await expectNode(owner, 'owners');
      await expectNode(guest, 'owners');
      expect([await hasNode(owner, 'guests'), await hasNode(guest, 'guests')]).toEqual([false, false]);

      await guest.page.keyboard.press('ControlOrMeta+z');
      await expectNode(guest, 'guests');
      await expectNode(owner, 'guests');
      expect([await hasNode(owner, 'owners'), await hasNode(guest, 'owners')]).toEqual([true, true]);
    } finally {
      await closeAll(peers);
    }
  });

  test('sharing says the link was copied, or hands it over when the browser refuses', async ({ browser }) => {
    const peers: Peer[] = [];
    const stubClipboard = (ctx: BrowserContext, allow: boolean) =>
      ctx.addInitScript((ok) => {
        Object.defineProperty(navigator, 'clipboard', {
          configurable: true,
          value: {
            writeText: async (text: string) => {
              if (!ok) throw new DOMException('no', 'NotAllowedError');
              (window as unknown as { __copied?: string }).__copied = text;
            },
          },
        });
      }, allow);
    const share = async (allow: boolean): Promise<Peer> => {
      const ctx = await browser.newContext();
      await stubClipboard(ctx, allow);
      const page = await ctx.newPage();
      const peer = { ctx, page };
      peers.push(peer);
      await page.goto('/rack?seed=none');
      await page.getByTestId('workflow-file-trigger').click();
      await page.getByTestId('workflow-file-share').click();
      await page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
      return peer;
    };
    try {
      const ok = await share(true);
      await expect(ok.page.getByTestId('dock-toast')).toHaveText('Link copied');
      expect(await ok.page.evaluate(() => (window as unknown as { __copied?: string }).__copied)).toBe(ok.page.url());

      const refused = await share(false);
      const box = refused.page.getByTestId('share-link-text');
      await expect(box).toHaveValue(refused.page.url());
      await expect(box).toBeFocused();
      await refused.page.getByTestId('rack-dialog-cancel').click();
      // "Copy share link", in the room, says so too.
      await clickThroughAudioGate(refused);
      await refused.page.getByTestId('workflow-file-trigger').click();
      await refused.page.getByTestId('workflow-file-share').click();
      await expect(refused.page.getByTestId('rack-dialog')).toBeVisible();
      await refused.page.getByTestId('rack-dialog-cancel').click();
      // And so does the button in the room's own bar.
      await refused.page.getByTestId('copy-share-link').click();
      await expect(box).toHaveValue(refused.page.url());
      await clickThroughAudioGate(ok);
      await ok.page.getByTestId('copy-share-link').click();
      await expect(ok.page.getByTestId('copy-share-link')).toHaveText('Link copied');
    } finally {
      await closeAll(peers);
    }
  });

  test('the rack outlives its creator while anyone is still in it', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'creators-node');
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await expectNode(guest, 'creators-node');

      await owner.ctx.close();
      await expect(guest.page.getByTestId('member-count')).toContainText('1/4 collaborators', { timeout: SYNC_BUDGET_MS });

      const newcomer = await join(browser, url, 'collaborator');
      peers.push(newcomer);
      await expectNode(newcomer, 'creators-node');
    } finally {
      await closeAll(peers);
    }
  });

  test('a link with the wrong key, or no key, opens nothing', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'private-node');
      const base = url.split('#')[0];

      const wrong = await open(browser, `${base}#${'w'.repeat(43)}`);
      peers.push(wrong);
      await expect(wrong.page.getByTestId('share-link-problem')).toContainText('does not open this rack', { timeout: SYNC_BUDGET_MS });
      expect(await hasNode(wrong, 'private-node')).toBe(false);

      const bare = await open(browser, base);
      peers.push(bare);
      await expect(bare.page.getByTestId('share-link-problem')).toContainText('incomplete');

      // Neither took a seat.
      await expect(owner.page.getByTestId('member-count')).toContainText('1/4 collaborators');
      await expect(owner.page.getByTestId('member-count')).not.toContainText('watching');
    } finally {
      await closeAll(peers);
    }
  });

  test('a greeting lost on a new link does not leave that person without the rack', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'from-owner-early');

      // The guest's opening messages on its first link go missing — the loss a
      // CI runner produced for real on PR #2450, from the other end. The guest
      // therefore never asks the owner for the rack. The owner still asks the
      // guest what IT has, and the guest takes that as its cue to ask again.
      // (When a runner also loses the OWNER's greeting for real, which happened
      // on PR #2453, there is no cue; the next test pins that case on purpose.)
      const guest = await open(browser, url, { loseFirstGreeting: true });
      peers.push(guest);
      await expect(badge(guest)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });

      await expectNode(guest, 'from-owner-early');
      // The control that this run exercised the loss at all: the seam fired.
      expect((await greetingState(guest)).seamArmed).toBe(false);

      // And nothing is left parked in either direction.
      await addNode(guest, 'from-guest-after-loss');
      await expectNode(owner, 'from-guest-after-loss');
      await addNode(owner, 'from-owner-after-loss');
      await expectNode(guest, 'from-owner-after-loss');
      for (const p of [owner, guest]) {
        expect(await p.page.evaluate(() =>
          (window as unknown as { __provider: { debugSnapshot(): { parkedUpdates: boolean } } }).__provider.debugSnapshot().parkedUpdates)).toBe(false);
      }
    } finally {
      await closeAll(peers);
    }
  });

  test('greetings lost at BOTH ends of a new link still end with both people on one rack', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      // Both tabs lose their first greeting, so neither end has a question to
      // answer and neither holds the other's hello. Before the re-greeting
      // timer existed this state was permanent: the transport snapshot from
      // the PR #2453 run shows both links open, neither holding the other's
      // hello, and the guest without the rack after 20 s.
      const { owner, url } = await shareFromScratch(browser, { loseFirstGreeting: true });
      peers.push(owner);
      await addNode(owner, 'from-owner-before-silence');

      const guest = await open(browser, url, { loseFirstGreeting: true });
      peers.push(guest);
      await expect(badge(guest)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });

      await expectNode(guest, 'from-owner-before-silence');

      // Controls. The loss happened at both ends (each seam fired)...
      const [ownerState, guestState] = await Promise.all([greetingState(owner), greetingState(guest)]);
      expect(ownerState.seamArmed, 'owner lost its first greeting').toBe(false);
      expect(guestState.seamArmed, 'guest lost its first greeting').toBe(false);
      // ...and the way back was the timer, not luck: with both greetings gone
      // nothing else could have started the exchange.
      expect(ownerState.regreets + guestState.regreets, 'someone greeted again').toBeGreaterThan(0);

      // Nothing is left parked in either direction.
      await addNode(guest, 'from-guest-after-silence');
      await expectNode(owner, 'from-guest-after-silence');
      await addNode(owner, 'from-owner-after-silence');
      await expectNode(guest, 'from-owner-after-silence');
      for (const p of [owner, guest]) {
        expect(await p.page.evaluate(() =>
          (window as unknown as { __provider: { debugSnapshot(): { parkedUpdates: boolean } } }).__provider.debugSnapshot().parkedUpdates)).toBe(false);
      }
    } finally {
      await closeAll(peers);
    }
  });

  test('a room with no seat and no place in line says so, and its retry link is still a whole link', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      // Fill the room without sixteen tabs: raw sockets presenting the room's
      // real key hash, exactly as a tab's hello would.
      const room = `full-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const key = 'k'.repeat(43);
      const filler = await open(browser, '/favicon.ico');
      peers.push(filler);
      const seated = await filler.page.evaluate(async ([roomId, linkKey]) => {
        const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`patchtogether/auth/v1\n${roomId}\n${linkKey}`));
        const auth = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
        const sockets: WebSocket[] = [];
        (window as unknown as { __fillers: WebSocket[] }).__fillers = sockets;
        let welcomed = 0;
        for (let i = 0; i < 16; i++) {
          await new Promise<void>((resolve, reject) => {
            const ws = new WebSocket(`ws://localhost:1236/room/${roomId}`);
            sockets.push(ws);
            ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: 1, id: `filler-peer-${i}-000`, secret: `filler-secret-${i}-0`, auth }));
            ws.onmessage = (ev) => {
              const m = JSON.parse(ev.data as string);
              if (m.t === 'welcome') { welcomed++; resolve(); }
              if (m.t === 'reject') reject(new Error(m.reason));
            };
            ws.onerror = () => reject(new Error('socket error'));
          });
        }
        return welcomed;
      }, [room, key] as const);
      expect(seated).toBe(16);

      const late = await open(browser, `/r/${room}#${key}`);
      peers.push(late);
      await late.page.waitForURL(new RegExp(`/r/${room}/full#${key}$`), { timeout: SYNC_BUDGET_MS });
      await expect(late.page.getByRole('heading')).toContainText('full');
      await expect(late.page.getByTestId('full-try-again')).toHaveAttribute('href', `/r/${room}#${key}`);

      // A place opens; the retry link works as a link.
      await filler.page.evaluate(() => (window as unknown as { __fillers: WebSocket[] }).__fillers[15].close());
      await late.page.getByTestId('full-try-again').click();
      await expect(badge(late)).toHaveAttribute('data-role', 'observer', { timeout: SYNC_BUDGET_MS });
    } finally {
      await closeAll(peers);
    }
  });

  // The review: "say 'nobody who has this rack is here' instead of showing a
  // blank rack as saved". The guest has the highest client id there is, so a
  // default module it wrote while waiting would win over the owner's for certain.
  test('with nobody who has the rack there, the page says so, and the rack is untouched when they come back', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await owner.page.waitForFunction(() =>
        !!(window as unknown as { __patch?: { nodes: Record<string, unknown> } }).__patch?.nodes['pinned-mixmstrs'], undefined, { timeout: SYNC_BUDGET_MS });
      await owner.page.evaluate(() => {
        const w = window as unknown as { __patch: { nodes: Record<string, RoomNode> } };
        w.__patch.nodes['pinned-mixmstrs'].params.master_volume = 0.42;
      });
      await addNode(owner, 'owners-last-edit');
      await expect.poll(() => replicaHolds(owner, 'owners-last-edit'), POLL).toBe(true);
      // The owner closes the tab. Their browser keeps the rack.
      await owner.page.close();

      const guest = await open(browser, url, { clientId: HIGHEST_CLIENT_ID });
      peers.push(guest);
      const waiting = guest.page.getByTestId('room-waiting');
      const saysNobody = async () => {
        await expect(waiting).toHaveAttribute('data-waiting-for', 'nobody', { timeout: SYNC_BUDGET_MS });
        await expect(guest.page.getByRole('heading')).toHaveText('Nobody who has this rack is here');
        // No blank rack, and nothing that says saved.
        await expect(guest.page.getByTestId('canvas-host')).toHaveCount(0);
        await expect(guest.page.getByTestId('workflow-save-chip')).toHaveCount(0);
        await expect(guest.page.getByTestId('rack-save-indicator')).toHaveCount(0);
        await expect(guest.page.getByTestId('room-waiting-own-rack')).toHaveAttribute('href', '/rack');
        expect((await transport(guest)).holdsRack).toBe(false);
      };
      await saysNobody();
      // Coming back to the page does not turn what the browser stored, which is
      // a blank document, into the rack.
      await guest.page.reload();
      await saysNobody();

      // The owner opens the link again, and the waiting page fills in by itself.
      owner.page = await owner.ctx.newPage();
      await owner.page.goto(url);
      await expect(waiting).toHaveCount(0, { timeout: SYNC_BUDGET_MS });
      await expect(guest.page.getByTestId('canvas-host')).toBeVisible();
      await expectNode(guest, 'owners-last-edit');
      await expectNode(owner, 'owners-last-edit');
      await expect.poll(async () => (await transport(owner)).links.every((l) => l.synced), POLL).toBe(true);
      await frames(guest, 3);
      await frames(owner, 3);
      for (const p of [owner, guest]) {
        expect((await roomView(p)).masterVolume).toBe(0.42);
        const roots = await rootsWrittenBy(p, HIGHEST_CLIENT_ID);
        expect(roots.filter((r) => r === 'nodes' || r === 'edges')).toEqual([]);
      }
    } finally {
      await closeAll(peers);
    }
  });

  // One browser is enough for what the page says and does while it waits, so
  // this half also runs where two browsers cannot link.
  test('a link nobody is at offers your own rack, and keys do nothing to the blank room', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const guest = await open(browser, `/r/empty-${Date.now()}-${Math.random().toString(36).slice(2, 8)}#${'k'.repeat(43)}`, { clientId: HIGHEST_CLIENT_ID });
      peers.push(guest);
      await expect(guest.page.getByTestId('room-waiting')).toHaveAttribute('data-waiting-for', 'nobody', { timeout: SYNC_BUDGET_MS });
      await expect(guest.page.getByTestId('member-count')).toContainText('1/4 collaborators');
      await expect(guest.page.getByTestId('carl-spawn-button')).toHaveCount(0);
      for (const key of ['m', 'c', 'Tab', 'Space', 'Backspace', 'ControlOrMeta+v', 'ControlOrMeta+z', 'ControlOrMeta+Shift+z']) await guest.page.keyboard.press(key);
      await frames(guest, 3);
      expect(await guest.page.evaluate(() => (window as unknown as { __firstOwnWrite: unknown }).__firstOwnWrite)).toBeNull();
      await expect(guest.page.getByTestId('dock-toast')).toHaveCount(0);
      await guest.page.getByTestId('room-waiting-own-rack').click();
      await guest.page.waitForURL(/\/rack$/);
    } finally {
      await closeAll(peers);
    }
  });

  test('a rack shared from a browser that stores nothing still gets there, and is never called saved', async ({ browser }) => {
    const ctx = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
    await ctx.addInitScript(() => {
      Object.defineProperty(window, 'indexedDB', { configurable: true, value: undefined });
    });
    const owner: Peer = { ctx, page: await ctx.newPage() };
    try {
      await owner.page.goto('/rack?seed=none');
      await addNode(owner, 'made-before-sharing');
      await owner.page.getByTestId('workflow-file-trigger').click();
      await owner.page.getByTestId('workflow-file-share').click();
      await owner.page.waitForURL(/\/r\/[A-Za-z0-9_-]{8,}#[A-Za-z0-9_-]{16,}$/);
      await expect(badge(owner)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      await expectNode(owner, 'made-before-sharing');
      await expect(owner.page.getByTestId('workflow-save-chip')).toHaveAttribute('data-save', 'blocked');
      await expect.poll(async () => (await transport(owner)).holdsRack, POLL).toBe(true);
      await frames(owner, 3);
      await expect(owner.page.getByTestId('rack-save-indicator')).toHaveCount(0);
    } finally {
      await closeAll([owner]);
    }
  });

  test('another person\'s cursor sits on the same module whatever each person\'s pan and zoom', async ({ browser }) => {
    const peers: Peer[] = [];
    type View = { x: number; y: number; zoom: number };
    const ID = 'pointed-at';
    const setView = async (p: Peer, zoom: number, left: number, top: number) => {
      // Put the module's corner `left`,`top` px into this person's canvas.
      await p.page.evaluate(([id, z, l, t]) => {
        const w = window as unknown as {
          __patch: { nodes: Record<string, RoomNode> };
          __flow: { setViewport(v: View): void };
        };
        const at = w.__patch.nodes[id as string].position;
        const n = z as number;
        w.__flow.setViewport({ x: (l as number) - at.x * n, y: (t as number) - at.y * n, zoom: n });
      }, [ID, zoom, left, top] as const);
      await expect.poll(() => p.page.evaluate(() =>
        (window as unknown as { __flow: { getViewport(): View } }).__flow.getViewport().zoom), POLL).toBeCloseTo(zoom, 5);
    };
    const card = (p: Peer) => p.page.locator(`.svelte-flow__node[data-id="${ID}"]`);
    const cursor = (p: Peer) => p.page.getByTestId('remote-cursor');
    /** Where the cursor is, from the module's corner, in rack units. */
    const cursorOnModule = async (p: Peer, zoom: number) => {
      const [c, m] = [await cursor(p).boundingBox(), await card(p).boundingBox()];
      return c && m ? { x: Math.round((c.x - m.x) / zoom), y: Math.round((c.y - m.y) / zoom) } : null;
    };
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, ID);
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await expectNode(guest, ID);
      await clickThroughAudioGate(owner);
      await clickThroughAudioGate(guest);

      await setView(owner, 1, 300, 150);
      await setView(guest, 0.5, 700, 320);
      await card(owner).hover({ position: { x: 30, y: 12 } });
      await expect.poll(() => cursorOnModule(guest, 0.5), POLL).toEqual({ x: 30, y: 12 });
      // Control: on the two screens those are different places.
      const [a, b] = [await card(owner).boundingBox(), await card(guest).boundingBox()];
      expect(Math.abs(a!.x - b!.x)).toBeGreaterThan(100);

      // The guest moves their own view: the cursor stays on the module.
      await setView(guest, 1.5, 200, 100);
      await expect.poll(() => cursorOnModule(guest, 1.5), POLL).toEqual({ x: 30, y: 12 });

      // The owner's view moves under a still pointer, so it points elsewhere.
      await setView(owner, 1, 280, 150);
      await expect.poll(() => cursorOnModule(guest, 1.5), POLL).toEqual({ x: 50, y: 12 });
    } finally {
      await closeAll(peers);
    }
  });

  test('a cursor outside the view is shown at the nearest edge, and becomes the cursor again when the view moves', async ({ browser }) => {
    const peers: Peer[] = [];
    const setView = (p: Peer, x: number, y: number) => p.page.evaluate(([vx, vy]) => {
      (window as unknown as { __flow: { setViewport(v: { x: number; y: number; zoom: number }): void } })
        .__flow.setViewport({ x: vx, y: vy, zoom: 1 });
    }, [x, y] as const);
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await addNode(owner, 'pointed-at');
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await expectNode(guest, 'pointed-at');
      await clickThroughAudioGate(owner);
      await clickThroughAudioGate(guest);

      await setView(owner, 300, 150);
      await setView(guest, 300, 150);
      await owner.page.locator('.svelte-flow__node[data-id="pointed-at"]').hover({ position: { x: 30, y: 12 } });
      const cursor = guest.page.getByTestId('remote-cursor');
      const edge = guest.page.getByTestId('remote-cursor-edge');
      await expect(cursor).toHaveCount(1, POLL);
      await expect(edge).toHaveCount(0);
      const name = await cursor.innerText();

      const layer = (await guest.page.getByTestId('awareness-layer').boundingBox())!;
      for (const [x, side] of [[-5000, 'left'], [5000, 'right']] as const) {
        await setView(guest, x, 150);
        await expect(edge).toHaveCount(1, POLL);
        await expect(cursor).toHaveCount(0);
        await expect(edge).toHaveText(name);
        const at = (await edge.boundingBox())!;
        if (side === 'left') expect(at.x).toBeCloseTo(layer.x, 0);
        else expect(at.x + at.width).toBeCloseTo(layer.x + layer.width, 0);
      }

      await setView(guest, 300, 150);
      await expect(cursor).toHaveCount(1, POLL);
      await expect(edge).toHaveCount(0);
    } finally {
      await closeAll(peers);
    }
  });

  test('edits not yet saved or sent when someone leaves are there when they come back, and undo nothing newer', async ({ browser }) => {
    const peers: Peer[] = [];
    type W = {
      __patch: { nodes: Record<string, unknown> };
      __ydoc: { transact(fn: () => void): void };
    };
    const levels = (p: Peer) => p.page.evaluate(() => {
      const { params } = (window as unknown as { __patch: { nodes: Record<string, { params: Record<string, number> }> } })
        .__patch.nodes['pinned-mixmstrs'];
      return [params.ch1_volume, params.ch2_volume];
    });
    const setLevel = (p: Peer, channel: number, to: number) => p.page.evaluate(([c, v]) => {
      const w = window as unknown as W;
      w.__ydoc.transact(() => {
        (w.__patch.nodes['pinned-mixmstrs'] as { params: Record<string, number> }).params[`ch${c}_volume`] = v;
      });
    }, [channel, to] as const);
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await defaultsIn(owner);
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await expectNode(guest, 'pinned-mixmstrs');

      await cutOff(guest);
      await addNode(guest, 'last-moment');
      await setLevel(guest, 1, 0.11);
      await setLevel(guest, 2, 0.22);
      expect(await replicaHolds(guest, 'last-moment'), 'not saved').toBe(false);
      expect(await hasNode(owner, 'last-moment'), 'not sent').toBe(false);
      await guest.page.goto('/');
      await setLevel(owner, 1, 0.77); // newer than the guest's

      await guest.page.goto(url);
      await expect(badge(guest)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      for (const p of [guest, owner]) {
        await expectNode(p, 'last-moment');
        await expect.poll(() => levels(p), POLL).toEqual([0.77, 0.22]);
      }
    } finally {
      await closeAll(peers);
    }
  });

  test('a TWOTRACKS deleted on the way out stays if someone is recording on it by the time that person is back', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner, url } = await shareFromScratch(browser);
      peers.push(owner);
      await clickThroughAudioGate(owner);
      await addNode(owner, 'tape', 'twotracks');
      const guest = await join(browser, url, 'collaborator');
      peers.push(guest);
      await clickThroughAudioGate(guest);
      await expectNode(guest, 'tape');

      await cutOff(guest);
      const node = guest.page.locator('.svelte-flow__node[data-id="tape"]');
      await node.press('Enter');
      await expect(node).toHaveClass(/selected/);
      await node.press('Backspace');
      await expect.poll(() => hasNode(guest, 'tape')).toBe(false);
      await addNode(guest, 'last-moment');
      await guest.page.goto('/');
      expect(await hasNode(owner, 'tape'), 'the delete was not sent').toBe(true);

      await recordOnTape(owner);
      await guest.page.goto(url);
      await expect(guest.page.getByTestId('dock-toast')).toHaveText(
        'The TWOTRACKS you deleted is still here. Someone is recording on it.', { timeout: SYNC_BUDGET_MS });
      // The other edit from the way out has arrived, so the delete would have too.
      await expectNode(owner, 'last-moment');
      for (const p of peers) expect(await hasNode(p, 'tape')).toBe(true);
      const before = await tapeState(owner);
      expect(before.state).toBe('overdub');
      await expect.poll(async () => (await tapeState(owner)).head, POLL).not.toBe(before.head);
    } finally {
      await closeAll(peers);
    }
  });

  test('alone, a reload brings the rack back from this browser', async ({ browser }) => {
    const peers: Peer[] = [];
    try {
      const { owner } = await shareFromScratch(browser);
      peers.push(owner);
      // Control on the instrument: it must say no before there is anything to find.
      expect(await replicaHolds(owner, 'survives-reload')).toBe(false);
      await addNode(owner, 'survives-reload');
      // The local replica writes asynchronously, and a reload does not wait
      // for it. Reloading on "the node is in memory" lost the write on a CI
      // runner (PR #2450, first attempt of the collab job). Wait for the fact
      // itself: a committed IndexedDB record that carries this node's id.
      await expect.poll(() => replicaHolds(owner, 'survives-reload'), { timeout: SYNC_BUDGET_MS }).toBe(true);
      await owner.page.reload();
      await expect(badge(owner)).toHaveAttribute('data-role', 'collaborator', { timeout: SYNC_BUDGET_MS });
      await expectNode(owner, 'survives-reload');
    } finally {
      await closeAll(peers);
    }
  });
});
