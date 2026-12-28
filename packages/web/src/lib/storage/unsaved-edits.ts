// The last edits to a rack, kept when the page goes before they are saved.
//
// Every edit is written to IndexedDB, one transaction each, and a browser throws
// away the transactions still queued when the page goes. After a quick run of
// edits (a knob drag, say) that lost the newest ones: the rack came back without
// them, and the front page took a rack with something in it for an empty one.
//
// localStorage is written on the spot, so as the page goes the edits IndexedDB
// has not confirmed are put there, and the next page that opens the rack puts
// them back. Each edit is a line of base64 under a first line. The one private
// rack has one key, headed by its id. Each shared room has its own, headed by the
// time in ms, and differs in three ways:
//   - only this person's edits are kept; the others have their own
//   - they go back once the room's rack is here (put-back.ts says why)
//   - a room nobody opens again would keep its key for good, so old ones go

import * as Y from 'yjs';
import { peekLocalScratchId } from './local-scratch';
import { putBackEdits, withoutRecordedRemovals } from './put-back';

const KEY = 'pt:local-scratch-unsaved';
const ROOM_PREFIX = 'pt:room-unsaved:';
export const ROOM_EDITS_KEPT_MS = 30 * 24 * 60 * 60 * 1000;

const keyOf = (id: string, room: boolean): string => (room ? ROOM_PREFIX + id : KEY);

function readEdits(id: string, room: boolean): Uint8Array[] {
  try {
    const [head, ...lines] = (localStorage.getItem(keyOf(id, room)) ?? '').split('\n');
    if (!room && head !== id) return [];
    return lines.filter(Boolean).map((line) => Uint8Array.from(atob(line), (c) => c.charCodeAt(0)));
  } catch {
    return [];
  }
}

/** The edits left behind for this rack, as one, or null. */
export function readUnsavedEdits(id: string, room = false): Uint8Array | null {
  const edits = readEdits(id, room);
  return edits.length > 0 ? Y.mergeUpdates(edits) : null;
}

function writeUnsavedEdits(id: string, room: boolean, edits: Uint8Array[]): boolean {
  // A new rack has taken this one's place: nobody can open it again.
  if (!room && peekLocalScratchId() !== id) return false;
  try {
    const lines = [...readEdits(id, room), ...edits].map((edit) => { // the first from another tab on the same rack
      let body = '';
      for (const b of edit) body += String.fromCharCode(b);
      return btoa(body);
    });
    localStorage.setItem(keyOf(id, room), [room ? Date.now() : id, ...new Set(lines)].join('\n'));
    return true;
  } catch {
    return false; // full or blocked: no worse off than without it
  }
}

/** Remove what was kept for rooms that have not been opened for a long time. */
function dropOldRoomEdits(): void {
  try {
    const keys = Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i));
    for (const key of keys) {
      if (!key?.startsWith(ROOM_PREFIX)) continue;
      const when = Number.parseInt(localStorage.getItem(key) ?? '', 10);
      if (!(Date.now() - when < ROOM_EDITS_KEPT_MS)) localStorage.removeItem(key);
    }
  } catch {
    /* blocked: nothing was kept either */
  }
}

export interface UnsavedEdits {
  /** The saved rack is in `doc`, and `db` now takes every edit. On the private
   *  rack this puts back what an earlier page left behind; true when there was
   *  something. */
  saved(db: IDBDatabase): boolean;
  /** Rooms: the room's rack is in `doc` too and this person may edit it. Puts
   *  back what an earlier page left behind, once. `true` when a delete was left
   *  out because someone is recording on what it would remove. */
  roomReady(): boolean;
  stop(): void;
}

/** Follow `doc` and keep whatever IndexedDB has not confirmed when the page goes.
 *  `isLoad` picks out updates that come from the saved copy itself. */
export function keepUnsavedEdits(
  id: string,
  doc: Y.Doc,
  isLoad: (origin: unknown) => boolean,
  room = false,
): UnsavedEdits {
  dropOldRoomEdits();
  let ready = !room; // what an earlier page left may go back as soon as the saved copy is in
  let leftIsBack = false;
  let pending: Uint8Array[] = [];
  let db: IDBDatabase | null = null;
  let scheduled = false;
  let checking = false;
  let refused = false; // the browser threw a save out: nothing is let go after that
  let ours = false; // the stored edits are this page's to remove

  // Transactions on one store run in the order they were created, so once a read
  // is done, every write created BEFORE that read is over too. It says nothing
  // about a write created after it, nor whether a write was committed or thrown
  // out (a full disk): `onAbort` hears about those.
  //
  // y-indexeddb creates an edit's write in its own `update` handler, which may
  // run after ours. Handlers all run in one go, so a microtask comes after every
  // one of them, whichever subscribed first: by then each pending edit has its
  // write. Never call `check` directly from an edit.
  const confirm = (): void => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      check();
    });
  };
  const check = (): void => {
    if (!db || checking || refused || pending.length === 0) return;
    const count = pending.length;
    const again = (): void => {
      checking = false;
      confirm();
    };
    try {
      const tx = db.transaction('updates', 'readonly');
      checking = true;
      tx.objectStore('updates').count();
      tx.oncomplete = () => {
        if (refused) return;
        pending = pending.slice(count);
        if (pending.length === 0 && ours && leftIsBack) {
          letGo();
        }
        again();
      };
      tx.onabort = () => {
        checking = false; // the next edit tries again
      };
    } catch {
      checking = false; // the database is closing
    }
  };
  const onUpdate = (update: Uint8Array, origin: unknown, _doc: Y.Doc, tr: Y.Transaction): void => {
    if (isLoad(origin) || (room && !tr.local)) return;
    pending.push(update);
    confirm();
  };
  // A transaction's abort event reaches its database, before any later
  // transaction finishes. y-indexeddb does not save such an edit again, so keep
  // everything from here on; the next page puts it back and saves it.
  const onAbort = (e: Event): void => {
    if ((e.target as IDBTransaction).mode === 'readwrite') refused = true;
  };
  const onPageHide = (): void => {
    if (pending.length > 0 && writeUnsavedEdits(id, room, pending)) ours = true;
  };
  doc.on('update', onUpdate);
  globalThis.addEventListener?.('pagehide', onPageHide);

  let recordingKept = false;
  const letGo = (): void => {
    ours = false;
    try {
      localStorage.removeItem(keyOf(id, room));
    } catch {
      /* harmless: putting the same edits back twice changes nothing */
    }
  };
  const putLeftBack = (): boolean => {
    if (!db || !ready || leftIsBack) return false;
    leftIsBack = true;
    let left = readEdits(id, room);
    if (left.length === 0) return false;
    try {
      if (room) {
        const all = left.length;
        left = withoutRecordedRemovals(doc, left);
        recordingKept = left.length < all;
      }
      if (left.length === 0) {
        letGo();
        return false;
      }
      const edits = Y.mergeUpdates(left);
      ours = true;
      pending.push(...left); // kept until confirmed, even if nothing in it was new
      if (room) putBackEdits(doc, edits, KEY);
      else Y.applyUpdate(doc, edits, KEY);
    } catch {
      /* unreadable: it goes once the rest is confirmed */
      ours = true;
    }
    return true;
  };

  return {
    saved(open) {
      db = open;
      db.addEventListener('abort', onAbort);
      const wasBack = putLeftBack();
      confirm();
      return wasBack;
    },
    roomReady() {
      ready = true;
      if (putLeftBack()) confirm();
      return recordingKept;
    },
    stop() {
      doc.off('update', onUpdate);
      globalThis.removeEventListener?.('pagehide', onPageHide);
      db?.removeEventListener('abort', onAbort);
      db = null;
    },
  };
}
