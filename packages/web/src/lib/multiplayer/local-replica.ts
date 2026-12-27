// LOCAL REPLICA of the rackspace Y.Doc (y-indexeddb), so a relay outage is
// a SYNC outage, not a product outage.
//
// Before this module the client had zero local persistence (grep-confirmed
// in the stack study): if the relay was down the rack page had nothing to
// show, and edits made in the moments before a tab closed rode on nothing
// but the relay's 2-5s snapshot debounce. Now every rack doc is mirrored
// into IndexedDB on the client:
//
//   - LOAD: bindRackspace() hands us the fresh per-rack Y.Doc; we seed it
//     from IndexedDB immediately (milliseconds, no network), then the
//     CollabProvider attaches and the standard y-sync state-vector
//     handshake reconciles BOTH directions — local-ahead (offline edits
//     from a previous session replay to the relay; see the R2 PR's
//     reconnect-replay proof) and server-ahead (stale replica catches up).
//     No custom merge code: CRDT convergence IS the reconciliation.
//   - LIVE: y-indexeddb persists every subsequent update (local + remote
//     origin alike) and self-compacts past PREFERRED_TRIM_SIZE, except when
//     writes never pause for a second (see COMPACT_MAX_WAIT_MS).
//
// Design notes / edge cases handled here:
//
//   STALENESS vs SERVER TRUTH — handled by the sync protocol, with one
//   caveat: if a rack's server-side doc is ever REBUILT from scratch (no
//   shared history), merging an old replica UNIONS old content back in.
//   That doesn't happen in normal operation (deletes are CRDT ops with
//   tombstones; relay compaction preserves history identity). The escape
//   hatch (clearLocalReplica) covers the pathological case.
//
//   CORRUPT REPLICA — y-indexeddb has NO error path for a corrupt stored
//   update: Y.applyUpdate throws inside its internal load chain,
//   `whenSynced` never resolves, and the rejection is unreachable from
//   the outside (verified against y-indexeddb's source). So we PRE-FLIGHT:
//   read the stored rows ourselves and decode-check each against a
//   throwaway Y.Doc. Any bad row → wipe the replica DB (clear + refetch
//   from relay — losing a corrupt cache is the correct trade) and attach
//   fresh. A wedged/blocked IndexedDB (privacy modes, quota) times out
//   into 'disabled': the rack simply runs replica-less, exactly like
//   before this module existed.
//
//   MULTI-TAB — y-indexeddb writes are per-update rows under autoIncrement
//   keys, safe under concurrent tabs; each tab's instance compacts
//   independently. Two OFFLINE tabs don't see each other live (no
//   BroadcastChannel here — when online the relay is the bus), but both
//   tabs' updates land in the same store and merge on the next load.
//
//   ANONYMOUS GUESTS — replicas attach for them too (a guest mid-jam
//   deserves the same outage immunity), keyed by rack id like everyone
//   else. The page clears the rack's replica on an auth REJECTION
//   (revoked membership / dead invite), so a machine that lost access
//   doesn't keep a browsable copy in IndexedDB.
//
//   Y.Doc LIFECYCLE — bindRackspace() creates a fresh doc per mount and
//   destroys it on unbind; we only ever APPLY UPDATES into the live doc
//   (never rebuild-and-reassign Y containers — the #566 lesson), and
//   y-indexeddb auto-destroys with the doc via doc.on('destroy').

import { IndexeddbPersistence, PREFERRED_TRIM_SIZE, storeState } from 'y-indexeddb';
import * as Y from 'yjs';
import { keepUnsavedEdits } from '../storage/unsaved-edits';

/** Versioned DB-name prefix: bump to orphan every existing replica if the
 *  storage layout ever changes incompatibly. */
export const REPLICA_DB_PREFIX = 'pt-rack-v1-';

export function replicaDbName(rackspaceId: string): string {
  return `${REPLICA_DB_PREFIX}${rackspaceId}`;
}

/** IndexedDB is unavailable during SSR and in some hardened/private
 *  browser modes — the replica is strictly additive, so it just sits out. */
export function isReplicaSupported(): boolean {
  return typeof indexedDB !== 'undefined' && indexedDB !== null;
}

export type ReplicaSeedResult =
  /** Replica existed and its state was applied into the doc. */
  | 'seeded'
  /** No prior replica (first visit) — persisting from now on. */
  | 'fresh'
  /** Stored rows failed decode validation; DB wiped; persisting fresh.
   *  The relay refetch (provider sync) is the recovery path. */
  | 'cleared-corrupt'
  /** y-indexeddb accepted the attach but never finished syncing within the
   *  budget. The doc may still seed LATER (persistence stays attached); we stop
   *  WAITING so the caller's seed gate releases. See the SEED_TIMEOUT_MS note
   *  in attachLocalReplica for why never releasing is the worse failure. */
  | 'seed-timeout'
  /** No IndexedDB / it never answered — running replica-less. */
  | 'disabled';

/** Is this browser keeping a copy of the rack? The top bar's chip says so.
 *    'saved'    the database opened, loaded, and is taking writes
 *    'blocked'  it never opened, never answered, or has refused a write
 *  'saved' is about the browser, not about each edit: the newest edits may still
 *  be on their way to the database. Those are kept if the page goes first
 *  (`keepUnsaved`). */
export type LocalSaveState = 'saved' | 'blocked';

export interface LocalReplicaHandle {
  /** Resolves once the seed decision is made (see ReplicaSeedResult).
   *  Never rejects. */
  whenSeeded: Promise<ReplicaSeedResult>;
  /** The room's rack is in the document and this person may edit: edits an
   *  earlier page could not save go back in now, or once the seed is done, when
   *  `onRecordingKept` may be called (see AttachOptions). */
  roomReady(): void;
  /** Stop persisting for this handle. KEEPS the stored data (normal
   *  unmount path — the replica must survive navigation/reload). */
  destroy(): Promise<void>;
}

/** How long the pre-flight validation read may take before we give up on
 *  IndexedDB for this mount ('disabled'). Generous: a local read of even
 *  a ceiling-sized rack is far under this. */
const VALIDATE_TIMEOUT_MS = 5_000;
/**
 * Budget for y-indexeddb's OWN load after we have already validated the rows.
 *
 * ⚠ THIS AWAIT USED TO BE UNGUARDED, and it is the one place in the file that
 * could hang forever — which this module's header already warns about ("its
 * load chain just hangs"). The pre-flight validate was given a timeout for
 * exactly that reason; `whenSynced` was not, so a stall there never surfaced.
 *
 * WHY IT MATTERS FAR BEYOND THE CACHE: `whenSeeded` gates the scratch page's
 * `seeded` flag, which gates the workflow ENSURES (pinned TIMELORDE / MIXMSTRS
 * / AUDIO OUT). A hung `whenSynced` therefore means the rack never spawns its
 * audio spine — the owner-reported "audio sometimes doesn't want to start,
 * needing a new rack + refresh". A second TAB holding the same IndexedDB is the
 * everyday way to trigger it.
 *
 * Longer than the validate budget because this one does real work (decoding and
 * applying every stored update), and we would rather seed slowly than release
 * the gate on a rack that was about to load fine.
 */
const SEED_TIMEOUT_MS = 15_000;

/**
 * Longest the replica waits to compact once it holds more than
 * PREFERRED_TRIM_SIZE rows.
 *
 * y-indexeddb writes one row per update and folds the rows into one snapshot
 * only after a 1 s pause: every update past PREFERRED_TRIM_SIZE restarts that
 * 1 s timer. A rack that writes more often than once a second for as long as it
 * is open (a clocked FOURPLEXER or 4PLEXVID writes about 8 times a second) never
 * pauses, so it never compacts. The rows pile up (about 115,000 after four
 * hours at 8 writes a second) and the next page load decodes every one of them
 * twice, once in the pre-flight check below and once in y-indexeddb's own load.
 *
 * So the first update past PREFERRED_TRIM_SIZE also starts this timer, and the
 * timer is NOT restarted by later updates. When it fires and the replica is
 * still over the trim size, we run y-indexeddb's own compaction (`storeState`,
 * the same function its debounce calls). That caps the replica at about
 * PREFERRED_TRIM_SIZE + 10 s of writes. Compacting is one snapshot write plus
 * one range delete, so doing it every few tens of seconds under steady writes
 * costs little.
 */
export const COMPACT_MAX_WAIT_MS = 10_000;

interface AttachOptions {
  /** Test seam: shrink the pre-flight timeout. */
  validateTimeoutMs?: number;
  /** Test seam: shrink the y-indexeddb seed timeout (SEED_TIMEOUT_MS). */
  seedTimeoutMs?: number;
  /** Called whenever the answer to "is this browser keeping a copy?" changes.
   *  Never called after destroy(). */
  onSaveState?: (state: LocalSaveState) => void;
  log?: (msg: string) => void;
  /** Edits not yet saved when the page goes are kept for the next one (see
   *  storage/unsaved-edits). In a room, call `roomReady` to get them back. */
  keepUnsaved?: 'private' | 'room';
  /** One of those edits would have removed a module someone is recording on, so
   *  it was left out. */
  onRecordingKept?: () => void;
}

/**
 * Attach a local IndexedDB replica to the CURRENT rack doc.
 *
 * Call order on the rack page: bindRackspace() → attachLocalReplica() →
 * attachProvider(). The seed happens asynchronously; the UI simply sees
 * updates arrive on the doc (same shape as provider sync), so there is no
 * loading gate to coordinate — local bytes win the race against the WS by
 * orders of magnitude, which IS the "seed from local immediately" story.
 */
export function attachLocalReplica(
  rackspaceId: string,
  ydoc: Y.Doc,
  options: AttachOptions = {},
): LocalReplicaHandle {
  // eslint-disable-next-line no-console
  const log = options.log ?? ((msg: string) => console.warn(msg));

  let destroyed = false;
  let writeRefused = false;
  let lastSaveState: LocalSaveState | null = null;
  const reportSave = (state: LocalSaveState): void => {
    if (destroyed || state === lastSaveState) return;
    lastSaveState = state;
    options.onSaveState?.(state);
  };

  if (!isReplicaSupported()) {
    reportSave('blocked');
    return { whenSeeded: Promise.resolve('disabled'), roomReady: () => {}, destroy: async () => {} };
  }

  const dbName = replicaDbName(rackspaceId);
  let persistence: IndexeddbPersistence | null = null;
  let stopCompaction: (() => void) | null = null;
  const unsaved = options.keepUnsaved
    ? keepUnsavedEdits(rackspaceId, ydoc, (origin) => origin !== null && origin === persistence, options.keepUnsaved === 'room')
    : null;

  const whenSeeded: Promise<ReplicaSeedResult> = (async () => {
    // 1. Pre-flight: read + decode-validate the stored rows OURSELVES.
    //    y-indexeddb cannot surface a corrupt row (its load chain just
    //    hangs), so the validation has to happen before it attaches.
    let verdict: 'valid' | 'empty' | 'corrupt' | 'unavailable';
    try {
      verdict = await withTimeout(
        validateReplicaDb(dbName),
        options.validateTimeoutMs ?? VALIDATE_TIMEOUT_MS,
      );
    } catch {
      verdict = 'unavailable';
    }

    if (verdict === 'unavailable') {
      log(`[replica] IndexedDB unavailable — running replica-less: rack=${rackspaceId}`);
      return 'disabled';
    }

    if (verdict === 'corrupt') {
      // Escape hatch: clear + refetch. Losing a corrupt CACHE is correct —
      // the relay (or the other members' replicas) hold the real state.
      log(`[replica] corrupt replica cleared (will refetch from relay): rack=${rackspaceId}`);
      try {
        await deleteDb(dbName);
      } catch {
        // Even the delete failing must not take the rack page down; the
        // pre-flight will just flag it corrupt again next mount.
        return 'disabled';
      }
    }

    // The handle can be torn down while we were validating (fast unmount,
    // strict-mode double-effect) — don't attach a zombie.
    if (destroyed || ydoc.isDestroyed) return 'disabled';

    // 2. Attach y-indexeddb for the seed + ongoing persistence.
    persistence = new IndexeddbPersistence(dbName, ydoc);
    stopCompaction = compactOnMaxWait(persistence, ydoc, COMPACT_MAX_WAIT_MS);
    // y-indexeddb drops write errors on the floor. A refused write (disk full,
    // quota) aborts its transaction, and that event reaches the database; so
    // does the browser closing the database under us (site data cleared).
    // Either one leaves a hole in the stored copy, so it stays 'blocked' until
    // the next load.
    const refused = (): void => {
      writeRefused = true;
      reportSave('blocked');
    };
    persistence._db.then(
      (db) => {
        db.addEventListener('abort', refused);
        db.addEventListener('close', refused);
      },
      refused,
    );
    // Not tied to the budget below: a load that finishes late is still a load.
    void persistence.whenSynced.then(() => {
      if (!writeRefused) reportSave('saved');
    });
    try {
      await withTimeout(persistence.whenSynced, options.seedTimeoutMs ?? SEED_TIMEOUT_MS);
    } catch {
      // Persistence stays ATTACHED on purpose: if it is merely slow the doc
      // still seeds (and keeps persisting) once it catches up. What we refuse
      // to do is keep the caller's gate closed while that happens, because a
      // closed gate means no pinned modules and therefore no audio at all.
      // Re-seeding late is safe: the pinned singletons use STABLE node ids
      // (`pinned-mixmstrs` …), so a late seed converges onto the same map keys
      // rather than duplicating them.
      log(`[replica] seed timed out after ${options.seedTimeoutMs ?? SEED_TIMEOUT_MS}ms — releasing the gate: rack=${rackspaceId}`);
      reportSave('blocked');
      const late = persistence;
      void late.whenSynced.then(() => {
        if (!destroyed && late.db) unsaved?.saved(late.db);
      });
      return 'seed-timeout';
    }
    const db = persistence.db;
    const putBack = !destroyed && db != null && unsaved?.saved(db) === true;
    if (verdict === 'corrupt') return 'cleared-corrupt';
    if (putBack) return 'seeded';
    return verdict === 'valid' ? 'seeded' : 'fresh';
  })().catch(() => 'disabled' as const);
  void whenSeeded.then((result) => {
    if (result !== 'disabled') return;
    reportSave('blocked');
    // Nothing is being saved, so nothing would ever be confirmed.
    unsaved?.stop();
  });

  return {
    whenSeeded,
    roomReady: () => {
      // The seed may still be running; its result is what can be put back into.
      void whenSeeded.then(() => {
        if (!destroyed && unsaved?.roomReady()) options.onRecordingKept?.();
      });
    },
    async destroy() {
      destroyed = true;
      await whenSeeded; // never rejects; guarantees no half-built attach
      stopCompaction?.();
      stopCompaction = null;
      unsaved?.stop();
      if (persistence) {
        const p = persistence;
        persistence = null;
        try {
          await p.destroy(); // keeps data — destroy() only detaches
        } catch {
          /* teardown is best-effort */
        }
      }
    },
  };
}

/**
 * Wipe a rack's local replica entirely. Used by:
 *  - the auth-rejection path (membership revoked / invite dead → this
 *    machine should not keep a browsable copy);
 *  - the corrupt-replica escape hatch (internally);
 *  - support/debugging ("clear local copy" affordances later).
 * Safe to call when no replica exists. Never rejects.
 */
export async function clearLocalReplica(rackspaceId: string): Promise<void> {
  if (!isReplicaSupported()) return;
  try {
    await deleteDb(replicaDbName(rackspaceId));
  } catch {
    /* best-effort — a failed delete surfaces as 'corrupt' next mount */
  }
}

/**
 * Write a document state into the local replica of a rack that is not open.
 * Sharing a rack uses this: the new room's first (and at that moment only)
 * copy of the rack is the sharer's own browser, so the state is put where the
 * shared route will look for it before anyone navigates.
 * Resolves false when IndexedDB is unavailable or the write did not land.
 */
export async function seedLocalReplica(rackspaceId: string, state: Uint8Array): Promise<boolean> {
  if (!isReplicaSupported()) return false;
  const doc = new Y.Doc();
  try {
    const persistence = new IndexeddbPersistence(replicaDbName(rackspaceId), doc);
    await withTimeout(persistence.whenSynced, SEED_TIMEOUT_MS);
    // y-indexeddb opens its write transaction synchronously inside the update
    // handler, and closing a database waits for open transactions, so the
    // state is durable once destroy() resolves.
    Y.applyUpdate(doc, state);
    await persistence.destroy();
    return true;
  } catch {
    return false;
  } finally {
    doc.destroy();
  }
}

// ── internals ───────────────────────────────────────────────────────────────

/**
 * Make sure y-indexeddb compacts at least once every `maxWaitMs` while the
 * replica is over PREFERRED_TRIM_SIZE (see COMPACT_MAX_WAIT_MS for why its own
 * debounce is not enough). Registered after y-indexeddb's update handler, so
 * `_dbsize` already counts the row for this update. Returns a stop function;
 * it also stops when the doc is destroyed.
 */
function compactOnMaxWait(
  persistence: IndexeddbPersistence,
  doc: Y.Doc,
  maxWaitMs: number,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onUpdate = (_update: Uint8Array, origin: unknown): void => {
    // Rows y-indexeddb applies from storage are not new rows.
    if (origin === persistence || timer !== null) return;
    if (persistence._dbsize < PREFERRED_TRIM_SIZE) return;
    timer = setTimeout(() => {
      timer = null;
      // y-indexeddb's own trim may have run in a pause meanwhile.
      if (persistence._destroyed || persistence._dbsize < PREFERRED_TRIM_SIZE) return;
      try {
        storeState(persistence, false).catch(() => {
          /* best-effort, like y-indexeddb's own trim: try again next time */
        });
      } catch {
        /* the database closed under us; the next attach starts over */
      }
    }, maxWaitMs);
  };
  const stop = (): void => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    doc.off('update', onUpdate);
    doc.off('destroy', stop);
  };
  doc.on('update', onUpdate);
  doc.on('destroy', stop);
  return stop;
}

/** Read every stored update row and decode-check it against a THROWAWAY
 *  Y.Doc (structurally-valid updates never touch the real doc here;
 *  garbage throws on decode — the exact corruption class we defend
 *  against). Distinguishes:
 *    'empty'   — DB absent or no rows (first visit)
 *    'valid'   — at least one row, all decode
 *    'corrupt' — any row fails to decode
 */
async function validateReplicaDb(dbName: string): Promise<'valid' | 'empty' | 'corrupt'> {
  // Open WITHOUT creating stores when the DB doesn't exist yet: an
  // upgradeneeded fires only for a brand-new DB — treat that as empty and
  // abort the creation so y-indexeddb owns the schema when it attaches.
  const rows = await new Promise<Uint8Array[] | 'no-db'>((resolve, reject) => {
    const req = indexedDB.open(dbName);
    let isNew = false;
    req.onupgradeneeded = () => {
      isNew = true;
    };
    req.onerror = () => reject(req.error ?? new Error('indexedDB open failed'));
    req.onblocked = () => reject(new Error('indexedDB open blocked'));
    req.onsuccess = () => {
      const db = req.result;
      const finish = (value: Uint8Array[] | 'no-db'): void => {
        db.close();
        if (isNew) {
          // We created an empty shell — remove it so the real attach
          // starts from a clean y-indexeddb-owned schema.
          const del = indexedDB.deleteDatabase(dbName);
          del.onsuccess = del.onerror = del.onblocked = () => resolve(value);
        } else {
          resolve(value);
        }
      };
      if (isNew || !db.objectStoreNames.contains('updates')) {
        finish('no-db');
        return;
      }
      try {
        const tx = db.transaction('updates', 'readonly');
        const getAll = tx.objectStore('updates').getAll();
        getAll.onsuccess = () => finish((getAll.result as Uint8Array[]) ?? []);
        getAll.onerror = () => {
          db.close();
          reject(getAll.error ?? new Error('replica read failed'));
        };
      } catch (err) {
        db.close();
        reject(err as Error);
      }
    };
  });

  if (rows === 'no-db' || rows.length === 0) return 'empty';

  const throwaway = new Y.Doc();
  try {
    for (const row of rows) {
      // Decode errors throw; structurally-valid-but-pending updates are
      // queued internally by Yjs without throwing — both are fine to run
      // against a throwaway doc.
      Y.applyUpdate(throwaway, row instanceof Uint8Array ? row : new Uint8Array(row));
    }
    return 'valid';
  } catch {
    return 'corrupt';
  } finally {
    throwaway.destroy();
  }
}

function deleteDb(dbName: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.deleteDatabase(dbName);
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error ?? new Error('deleteDatabase failed'));
    // 'blocked' means another tab holds the DB open; the delete completes
    // once it lets go. Resolve optimistically — the delete is queued.
    req.onblocked = () => resolve();
  });
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timed out after ${ms}ms`)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}
