// The local rackspace replica, tested against REAL Y.Docs + the REAL
// syncedStore bundle (createPatch) over fake-indexeddb — no mocked Yjs, no
// mocked y-indexeddb (house rule: yjs-save-load-real-ydoc). Covers the
// four edge cases the design names: replica-vs-server reconciliation,
// multi-tab, the corrupt-replica escape hatch, and the disabled path.

import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { IndexeddbPersistence, PREFERRED_TRIM_SIZE } from 'y-indexeddb';

import {
  COMPACT_MAX_WAIT_MS,
  REPLICA_DB_PREFIX,
  attachLocalReplica,
  clearLocalReplica,
  isReplicaSupported,
  replicaDbName,
} from './local-replica';
import { createPatch } from '../graph/store';
import { useFakeIndexedDB } from '../__fixtures__/fake-indexeddb';

useFakeIndexedDB();

let rackCounter = 0;
/** Unique rack id per test — fake-indexeddb state is process-global. */
function freshRackId(): string {
  rackCounter += 1;
  return `rack-replica-test-${rackCounter}`;
}

function edit(doc: Y.Doc, key: string, value: string): void {
  doc.transact(() => {
    doc.getMap('nodes').set(key, value);
  });
}

function nodesOf(doc: Y.Doc): Record<string, unknown> {
  return Object.fromEntries(doc.getMap('nodes').entries());
}

/** Let pending IndexedDB requests drain (fake-indexeddb completes them on
 *  timers/microtasks; a couple of macrotasks is plenty). */
async function settle(): Promise<void> {
  await new Promise((r) => setTimeout(r, 20));
}

/** Raw-IDB helper: inject a garbage row into a replica's updates store —
 *  the corruption class the escape hatch defends against. */
async function corruptReplica(rackId: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open(replicaDbName(rackId));
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('updates', 'readwrite');
      tx.objectStore('updates').add(new Uint8Array([0xde, 0xad, 0xbe, 0xef, 0x99]));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        reject(tx.error);
      };
    };
  });
}

describe('replicaDbName', () => {
  it('is versioned + rack-scoped', () => {
    expect(replicaDbName('abc')).toBe(`${REPLICA_DB_PREFIX}abc`);
    expect(isReplicaSupported()).toBe(true); // fake-indexeddb is installed
  });
});

describe('attachLocalReplica — seed across sessions', () => {
  it("first visit is 'fresh'; a reload seeds the new doc with the prior session's edits", async () => {
    const rackId = freshRackId();

    // Session 1: fresh attach, edits, unmount (destroy KEEPS data).
    const doc1 = new Y.Doc();
    const replica1 = attachLocalReplica(rackId, doc1);
    expect(await replica1.whenSeeded).toBe('fresh');
    edit(doc1, 'osc-1', 'sine');
    edit(doc1, 'vcf-1', 'lowpass');
    await settle();
    await replica1.destroy();
    doc1.destroy();

    // Session 2 (reload): bindRackspace hands out a FRESH doc; the replica
    // seeds it locally with no relay involved.
    const doc2 = new Y.Doc();
    const replica2 = attachLocalReplica(rackId, doc2);
    expect(await replica2.whenSeeded).toBe('seeded');
    await vi.waitFor(() => {
      expect(nodesOf(doc2)).toEqual({ 'osc-1': 'sine', 'vcf-1': 'lowpass' });
    });
    await replica2.destroy();
    doc2.destroy();
  });

  it("a 'local-scratch-*' id (the scratch canvas) round-trips fresh → seeded", async () => {
    // The scratch canvas keys its replica by a local-scratch-<mode>-<uuid> id
    // rather than a real rack id. local-replica is id-agnostic (the DB name is
    // just REPLICA_DB_PREFIX + id) — this guards against any accidental
    // id-shape assumption creeping into the validate → seed → persist path.
    const scratchId = `local-scratch-${freshRackId()}`;

    // Session 1: fresh attach on the scratch canvas, patch, unmount.
    const doc1 = new Y.Doc();
    const replica1 = attachLocalReplica(scratchId, doc1);
    expect(await replica1.whenSeeded).toBe('fresh');
    expect(replicaDbName(scratchId)).toBe(`${REPLICA_DB_PREFIX}${scratchId}`);
    edit(doc1, 'scratch-vco', 'analogVco');
    await settle();
    await replica1.destroy();
    doc1.destroy();

    // Session 2 (refresh): a fresh doc seeds from the same scratch replica.
    const doc2 = new Y.Doc();
    const replica2 = attachLocalReplica(scratchId, doc2);
    expect(await replica2.whenSeeded).toBe('seeded');
    await vi.waitFor(() => {
      expect(nodesOf(doc2)).toEqual({ 'scratch-vco': 'analogVco' });
    });
    await replica2.destroy();
    doc2.destroy();
  });

  it('replicas are isolated per rack id', async () => {
    const rackA = freshRackId();
    const rackB = freshRackId();
    const docA = new Y.Doc();
    const replicaA = attachLocalReplica(rackA, docA);
    await replicaA.whenSeeded;
    edit(docA, 'leak', 'nope');
    await settle();
    await replicaA.destroy();
    docA.destroy();

    const docB = new Y.Doc();
    const replicaB = attachLocalReplica(rackB, docB);
    expect(await replicaB.whenSeeded).toBe('fresh');
    expect(nodesOf(docB)).toEqual({});
    await replicaB.destroy();
    docB.destroy();
  });

  it('seeds through the REAL syncedStore bundle (createPatch) and the proxy sees it', async () => {
    const rackId = freshRackId();

    // Prior session wrote through a raw doc.
    const prior = new Y.Doc();
    const replicaPrior = attachLocalReplica(rackId, prior);
    await replicaPrior.whenSeeded;
    edit(prior, 'node-1', 'macroosc');
    await settle();
    await replicaPrior.destroy();
    prior.destroy();

    // This session uses the real store bundle the rack page binds.
    const { patch, ydoc } = createPatch();
    const replica = attachLocalReplica(rackId, ydoc);
    expect(await replica.whenSeeded).toBe('seeded');
    await vi.waitFor(() => {
      expect((patch.nodes as Record<string, unknown>)['node-1']).toBe('macroosc');
    });
    await replica.destroy();
    ydoc.destroy();
  });
});

describe('attachLocalReplica — a HUNG y-indexeddb seed must still release the gate', () => {
  // ⚠ THE BUG THIS PINS. `await persistence.whenSynced` was UNGUARDED, while the
  // pre-flight validate right above it had a timeout — for the reason this
  // module's own header gives: y-indexeddb's load chain can just hang. A stall
  // there meant `whenSeeded` never resolved, so the scratch page's `seeded` flag
  // stayed false, so the workflow ENSURES never ran, so the rack had no pinned
  // TIMELORDE / AUDIO OUT and made NO SOUND. Owner report: "audio sometimes not
  // wanting to start, needing to make a new rack and refresh".
  //
  // The instrument here is the promise itself: we make `whenSynced` a promise
  // that never settles, which is exactly the failure mode, and assert the seed
  // decision still arrives.

  it('resolves seed-timeout instead of hanging forever', async () => {
    const rackId = freshRackId();
    const doc = new Y.Doc();
    // Force the stall: replace whenSynced with a promise that never settles.
    const proto = IndexeddbPersistence.prototype as unknown as { whenSynced: Promise<unknown> };
    const original = Object.getOwnPropertyDescriptor(proto, 'whenSynced');
    // ⚠ A getter-ONLY override makes the y-indexeddb CONSTRUCTOR throw (it
    // assigns `this.whenSynced`, which is illegal against an accessor with no
    // setter) — that surfaces as 'disabled', i.e. the instrument would have
    // simulated the WRONG failure and quietly "passed" a different code path.
    // The no-op setter keeps construction working so we simulate a HANG.
    Object.defineProperty(proto, 'whenSynced', {
      configurable: true,
      get: () => new Promise(() => {}), // never settles — the hang
      set: () => {}, // swallow the constructor's own assignment
    });
    try {
      const replica = attachLocalReplica(rackId, doc, { seedTimeoutMs: 50, log: () => {} });
      // The whole point: this await must COMPLETE.
      const verdict = await replica.whenSeeded;
      expect(verdict, 'a hung seed must surface as seed-timeout, not hang').toBe('seed-timeout');
      await replica.destroy();
    } finally {
      if (original) Object.defineProperty(proto, 'whenSynced', original);
      else delete (proto as Record<string, unknown>).whenSynced;
    }
  });

  it('NEGATIVE CONTROL — an un-stalled seed does NOT report a timeout', async () => {
    // Without this, the test above would pass even if attachLocalReplica had
    // been changed to return 'seed-timeout' unconditionally.
    const rackId = freshRackId();
    const doc = new Y.Doc();
    const replica = attachLocalReplica(rackId, doc, { seedTimeoutMs: 50, log: () => {} });
    const verdict = await replica.whenSeeded;
    expect(verdict).not.toBe('seed-timeout');
    expect(['fresh', 'seeded']).toContain(verdict);
    await replica.destroy();
    await settle();
  });

  it('a timed-out seed KEEPS persisting — the doc is not abandoned', async () => {
    // On timeout we deliberately leave persistence attached, so a merely-SLOW
    // IndexedDB still ends up storing the rack. Pinned singletons use stable
    // node ids, so a late seed converges rather than duplicating.
    const rackId = freshRackId();
    const doc = new Y.Doc();
    const replica = attachLocalReplica(rackId, doc, { seedTimeoutMs: 50, log: () => {} });
    await replica.whenSeeded;
    edit(doc, 'after-timeout', 'kept');
    await settle();
    await replica.destroy();

    // Re-open: the edit made after the seed decision must have been stored.
    const doc2 = new Y.Doc();
    const replica2 = attachLocalReplica(rackId, doc2, { log: () => {} });
    await replica2.whenSeeded;
    await settle();
    expect(nodesOf(doc2)['after-timeout']).toBe('kept');
    await replica2.destroy();
  });
});

describe('attachLocalReplica — replica staleness vs server truth', () => {
  it('offline-ahead replica + server-ahead doc converge via the standard state-vector exchange', async () => {
    const rackId = freshRackId();

    // Yesterday: client synced up to {osc-1:sine}, then edited OFFLINE
    // (vcf-1) — the tab closed before any reconnect. Everything lives
    // only in the replica.
    const yesterday = new Y.Doc();
    const replicaY = attachLocalReplica(rackId, yesterday);
    await replicaY.whenSeeded;
    edit(yesterday, 'osc-1', 'sine');
    // Snapshot the SYNCED point BEFORE the offline edit — this is what the
    // server actually received.
    const serverStateYesterday = Y.encodeStateAsUpdate(yesterday);
    edit(yesterday, 'vcf-1', 'lowpass'); // offline — never reached the server
    await settle();
    await replicaY.destroy();
    yesterday.destroy();

    // Server truth: has the synced part, PLUS a collaborator's newer edit.
    const server = new Y.Doc();
    Y.applyUpdate(server, serverStateYesterday);
    edit(server, 'lfo-1', 'triangle'); // collaborator moved on

    // Today: reload → seed from replica (stale AND locally-ahead at once).
    const today = new Y.Doc();
    const replicaT = attachLocalReplica(rackId, today);
    expect(await replicaT.whenSeeded).toBe('seeded');
    await vi.waitFor(() => {
      expect(nodesOf(today)['vcf-1']).toBe('lowpass');
    });

    // Provider connects → y-sync state-vector exchange, both directions
    // (this is byte-for-byte what SyncStep1/SyncStep2 carry).
    const toServer = Y.encodeStateAsUpdate(today, Y.encodeStateVector(server));
    const toClient = Y.encodeStateAsUpdate(server, Y.encodeStateVector(today));
    Y.applyUpdate(server, toServer);
    Y.applyUpdate(today, toClient);

    // Convergence: offline edit REPLAYED to server, server edit pulled in.
    expect(nodesOf(server)).toEqual(nodesOf(today));
    expect(nodesOf(today)).toMatchObject({ 'osc-1': 'sine', 'lfo-1': 'triangle' });
    expect(nodesOf(today)['vcf-1']).toBe('lowpass');

    await replicaT.destroy();
    today.destroy();
    server.destroy();
  });

  it('a REAL collaborative delete stays deleted after re-seeding (tombstones persist)', async () => {
    const rackId = freshRackId();

    const doc1 = new Y.Doc();
    const replica1 = attachLocalReplica(rackId, doc1);
    await replica1.whenSeeded;
    edit(doc1, 'osc-1', 'sine');
    // The delete happens as a genuine CRDT op (what a collaborator's
    // delete looks like after sync) — replica persists the tombstone.
    doc1.transact(() => {
      doc1.getMap('nodes').delete('osc-1');
    });
    await settle();
    await replica1.destroy();
    doc1.destroy();

    const doc2 = new Y.Doc();
    const replica2 = attachLocalReplica(rackId, doc2);
    await replica2.whenSeeded;
    await settle();
    expect(nodesOf(doc2)).toEqual({}); // no resurrection
    await replica2.destroy();
    doc2.destroy();
  });
});

describe('attachLocalReplica — multi-tab', () => {
  it('two concurrent tabs write to one store; the next load sees both (no corruption)', async () => {
    const rackId = freshRackId();

    const tabA = new Y.Doc();
    const tabB = new Y.Doc();
    const replicaA = attachLocalReplica(rackId, tabA);
    const replicaB = attachLocalReplica(rackId, tabB);
    await replicaA.whenSeeded;
    await replicaB.whenSeeded;

    edit(tabA, 'from-tab-a', 'yes');
    edit(tabB, 'from-tab-b', 'also');
    await settle();

    // No live cross-tab bus (when online the relay is the bus) — but both
    // tabs' updates landed in the same store...
    await replicaA.destroy();
    await replicaB.destroy();
    tabA.destroy();
    tabB.destroy();

    // ...so the next session converges both.
    const merged = new Y.Doc();
    const replicaM = attachLocalReplica(rackId, merged);
    expect(await replicaM.whenSeeded).toBe('seeded');
    await vi.waitFor(() => {
      expect(nodesOf(merged)).toEqual({ 'from-tab-a': 'yes', 'from-tab-b': 'also' });
    });
    await replicaM.destroy();
    merged.destroy();
  });
});

describe('attachLocalReplica — corrupt-replica escape hatch', () => {
  it('a garbage row → clear + start fresh (relay refetch is the recovery)', async () => {
    const rackId = freshRackId();

    // Healthy session first.
    const doc1 = new Y.Doc();
    const replica1 = attachLocalReplica(rackId, doc1);
    await replica1.whenSeeded;
    edit(doc1, 'osc-1', 'sine');
    await settle();
    await replica1.destroy();
    doc1.destroy();

    // Disk rot / torn write.
    await corruptReplica(rackId);

    // Next mount detects it BEFORE y-indexeddb attaches (whose load path
    // would otherwise hang forever), wipes, and continues replica-less
    // until the relay refills the doc.
    const doc2 = new Y.Doc();
    const replica2 = attachLocalReplica(rackId, doc2, { log: () => {} });
    expect(await replica2.whenSeeded).toBe('cleared-corrupt');
    expect(nodesOf(doc2)).toEqual({}); // nothing from the corrupt store leaked

    // Persistence WORKS again post-clear: this session's edits survive.
    edit(doc2, 'rebuilt', 'yes');
    await settle();
    await replica2.destroy();
    doc2.destroy();

    const doc3 = new Y.Doc();
    const replica3 = attachLocalReplica(rackId, doc3);
    expect(await replica3.whenSeeded).toBe('seeded');
    await vi.waitFor(() => {
      expect(nodesOf(doc3)).toEqual({ rebuilt: 'yes' });
    });
    await replica3.destroy();
    doc3.destroy();
  });
});

describe('clearLocalReplica', () => {
  it('wipes a rack replica (the auth-rejection / support path)', async () => {
    const rackId = freshRackId();
    const doc1 = new Y.Doc();
    const replica1 = attachLocalReplica(rackId, doc1);
    await replica1.whenSeeded;
    edit(doc1, 'secret', 'patch');
    await settle();
    await replica1.destroy();
    doc1.destroy();

    await clearLocalReplica(rackId);

    const doc2 = new Y.Doc();
    const replica2 = attachLocalReplica(rackId, doc2);
    expect(await replica2.whenSeeded).toBe('fresh');
    expect(nodesOf(doc2)).toEqual({});
    await replica2.destroy();
    doc2.destroy();
  });

  it('is safe when no replica exists', async () => {
    await expect(clearLocalReplica(freshRackId())).resolves.toBeUndefined();
  });
});

describe('attachLocalReplica — disabled/edge paths', () => {
  it("no indexedDB global → 'disabled' no-op handle (SSR / hardened modes)", async () => {
    const original = globalThis.indexedDB;
    // @ts-expect-error — simulating an environment without IndexedDB
    delete globalThis.indexedDB;
    try {
      const doc = new Y.Doc();
      const replica = attachLocalReplica(freshRackId(), doc);
      expect(await replica.whenSeeded).toBe('disabled');
      await replica.destroy();
      doc.destroy();
    } finally {
      globalThis.indexedDB = original;
    }
  });

  it('destroy() is idempotent and safe before seeding finishes', async () => {
    const doc = new Y.Doc();
    const replica = attachLocalReplica(freshRackId(), doc);
    await replica.destroy(); // possibly before whenSeeded settled
    await replica.destroy();
    doc.destroy();
  });
});

describe('attachLocalReplica — compaction while writes never pause', () => {
  // y-indexeddb compacts only after a 1 s pause in updates, so a rack that
  // writes 8 times a second (a clocked FOURPLEXER) used to keep every row
  // forever. The replica now forces the same compaction after
  // COMPACT_MAX_WAIT_MS. Time is simulated: only setTimeout is faked, so the
  // trim timers run on demand while fake-indexeddb still completes its
  // requests on real setImmediate turns.
  const WRITES_PER_SECOND = 8;
  const SECONDS = 180;
  const WRITES = WRITES_PER_SECOND * SECONDS;
  /** Trim size, plus the writes that can land while the max wait runs, plus
   *  the two rows a fresh replica starts with. */
  const ROW_BOUND = PREFERRED_TRIM_SIZE + (WRITES_PER_SECOND * COMPACT_MAX_WAIT_MS) / 1000 + 2;

  async function drainIdb(turns = 6): Promise<void> {
    for (let i = 0; i < turns; i++) await new Promise((r) => setImmediate(r));
  }

  function countRows(rackId: string): Promise<number> {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(replicaDbName(rackId));
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const count = db.transaction('updates', 'readonly').objectStore('updates').count();
        count.onsuccess = () => {
          db.close();
          resolve(count.result);
        };
        count.onerror = () => {
          db.close();
          reject(count.error);
        };
      };
    });
  }

  /** Write WRITES updates, one every 125 simulated ms, and report the most
   *  rows the replica ever held (checked once a simulated second). */
  async function steadyWrites(
    rackId: string,
    attach: (doc: Y.Doc) => { ready: Promise<unknown>; destroy: () => Promise<void> },
  ): Promise<{ peakRows: number; lastValue: string }> {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const doc = new Y.Doc();
    try {
      const handle = attach(doc);
      let ready = false;
      void handle.ready.then(() => { ready = true; });
      while (!ready) await drainIdb(1);
      let peakRows = 0;
      let lastValue = '';
      for (let i = 0; i < WRITES; i++) {
        lastValue = `tick-${i}`;
        edit(doc, 'clock', lastValue);
        vi.advanceTimersByTime(1000 / WRITES_PER_SECOND);
        await drainIdb();
        if (i % WRITES_PER_SECOND === 0) peakRows = Math.max(peakRows, await countRows(rackId));
      }
      await drainIdb(50);
      peakRows = Math.max(peakRows, await countRows(rackId));
      // The tab closes while the clock is still running: no pause, so
      // y-indexeddb's own 1 s trim never gets its turn.
      await handle.destroy();
      return { peakRows, lastValue };
    } finally {
      doc.destroy();
      vi.useRealTimers();
    }
  }

  it('keeps the replica near the trim size, and the compacted replica still loads the latest state', async () => {
    const rackId = freshRackId();
    const { peakRows, lastValue } = await steadyWrites(rackId, (doc) => {
      const h = attachLocalReplica(rackId, doc, { log: () => {} });
      return { ready: h.whenSeeded, destroy: h.destroy };
    });
    expect(peakRows).toBeGreaterThan(PREFERRED_TRIM_SIZE); // it did get over the trim size
    expect(peakRows).toBeLessThanOrEqual(ROW_BOUND);

    const reloaded = new Y.Doc();
    const replica = attachLocalReplica(rackId, reloaded, { log: () => {} });
    expect(await replica.whenSeeded).toBe('seeded');
    expect(nodesOf(reloaded)).toEqual({ clock: lastValue });
    await replica.destroy();
    reloaded.destroy();
  });

  it('NEGATIVE CONTROL — y-indexeddb alone keeps every row under the same writes', async () => {
    // Without this, a bound that always holds would prove nothing.
    const rackId = freshRackId();
    const { peakRows } = await steadyWrites(rackId, (doc) => {
      const p = new IndexeddbPersistence(replicaDbName(rackId), doc);
      return { ready: p.whenSynced, destroy: () => p.destroy() };
    });
    expect(peakRows).toBeGreaterThanOrEqual(WRITES);
    expect(peakRows).toBeGreaterThan(ROW_BOUND);
  });
});

describe('onSaveState — what the "Saved in this browser" chip is told', () => {
  const quiet = { log: () => {} };

  it("says 'saved' once the copy is loaded", async () => {
    const doc = new Y.Doc();
    const seen: string[] = [];
    const replica = attachLocalReplica(freshRackId(), doc, { ...quiet, onSaveState: (s) => seen.push(s) });
    await replica.whenSeeded;
    await settle();
    expect(seen).toEqual(['saved']);
    await replica.destroy();
    doc.destroy();
  });

  it("says 'blocked' when there is no IndexedDB", async () => {
    const original = globalThis.indexedDB;
    // @ts-expect-error — simulating an environment without IndexedDB
    delete globalThis.indexedDB;
    try {
      const doc = new Y.Doc();
      const seen: string[] = [];
      attachLocalReplica(freshRackId(), doc, { ...quiet, onSaveState: (s) => seen.push(s) });
      expect(seen).toEqual(['blocked']);
      doc.destroy();
    } finally {
      globalThis.indexedDB = original;
    }
  });

  it("says 'blocked' when the browser refuses to open the database", async () => {
    const open = indexedDB.open;
    indexedDB.open = () => { throw new DOMException('denied', 'SecurityError'); };
    try {
      const doc = new Y.Doc();
      const seen: string[] = [];
      const replica = attachLocalReplica(freshRackId(), doc, { ...quiet, onSaveState: (s) => seen.push(s) });
      expect(await replica.whenSeeded).toBe('disabled');
      await settle();
      expect(seen).toEqual(['blocked']);
      doc.destroy();
    } finally {
      indexedDB.open = open;
    }
  });

  it("goes from 'saved' to 'blocked' when a later write is refused", async () => {
    const rackId = freshRackId();
    const doc = new Y.Doc();
    const seen: string[] = [];
    const attached: IDBDatabase[] = [];
    const proto = Object.getPrototypeOf(await new Promise<IDBDatabase>((resolve) => {
      const req = indexedDB.open(`${rackId}-probe`);
      req.onsuccess = () => { req.result.close(); resolve(req.result); };
    })) as IDBDatabase;
    const transaction = proto.transaction;
    proto.transaction = function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
      attached.push(this);
      return transaction.apply(this, args);
    };
    try {
      const replica = attachLocalReplica(rackId, doc, { ...quiet, onSaveState: (s) => seen.push(s) });
      await replica.whenSeeded;
      await settle();
      expect(seen).toEqual(['saved']);
      // The disk fills up: the browser aborts the write's transaction.
      const db = attached.at(-1)!;
      db.transaction(['custom'], 'readwrite').abort();
      await settle();
      expect(seen).toEqual(['saved', 'blocked']);
      await replica.destroy();
    } finally {
      proto.transaction = transaction;
      doc.destroy();
    }
  });
});
