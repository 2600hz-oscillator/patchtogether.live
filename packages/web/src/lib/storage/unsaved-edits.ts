// The last edits to the private rack, kept when the page goes before they are saved.
//
// Every edit is written to IndexedDB, one transaction each, and a browser throws
// away the transactions still queued when the page goes. After a quick run of
// edits (a knob drag, say) that lost the newest ones: the rack came back without
// them, and the front page took a rack with something in it for an empty one.
//
// localStorage is written on the spot, so as the page goes the edits IndexedDB
// has not confirmed are put there, and the next page that opens or looks at the
// rack reads them too. One key, for the one private rack, holding "<id>\n<base64>".

import * as Y from 'yjs';
import { peekLocalScratchId } from './local-scratch';

const KEY = 'pt:local-scratch-unsaved';

/** The edits left behind for this rack, or null. */
export function readUnsavedEdits(id: string): Uint8Array | null {
  try {
    const [owner, body] = (localStorage.getItem(KEY) ?? '').split('\n');
    if (owner !== id || !body) return null;
    return Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

function writeUnsavedEdits(id: string, edits: Uint8Array[]): boolean {
  // A new rack has taken this one's place: nobody can open it again.
  if (peekLocalScratchId() !== id) return false;
  try {
    const earlier = readUnsavedEdits(id); // from another tab on the same rack
    let body = '';
    for (const b of Y.mergeUpdates(earlier ? [earlier, ...edits] : edits)) body += String.fromCharCode(b);
    localStorage.setItem(KEY, `${id}\n${btoa(body)}`);
    return true;
  } catch {
    return false; // full or blocked: no worse off than without it
  }
}

export interface UnsavedEdits {
  /** The saved rack is in `doc`, and `db` now takes every edit. Puts back what
   *  an earlier page left behind; true when there was something. */
  saved(db: IDBDatabase): boolean;
  stop(): void;
}

/** Follow `doc` and keep whatever IndexedDB has not confirmed when the page goes.
 *  `isLoad` picks out updates that come from the saved copy itself. */
export function keepUnsavedEdits(id: string, doc: Y.Doc, isLoad: (origin: unknown) => boolean): UnsavedEdits {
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
        if (pending.length === 0 && ours) {
          ours = false;
          try {
            localStorage.removeItem(KEY);
          } catch {
            /* harmless: putting the same edits back twice changes nothing */
          }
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
  const onUpdate = (update: Uint8Array, origin: unknown): void => {
    if (isLoad(origin)) return;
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
    if (pending.length > 0 && writeUnsavedEdits(id, pending)) ours = true;
  };
  doc.on('update', onUpdate);
  globalThis.addEventListener?.('pagehide', onPageHide);

  return {
    saved(open) {
      db = open;
      db.addEventListener('abort', onAbort);
      const left = readUnsavedEdits(id);
      if (left) {
        ours = true;
        pending.push(left); // kept until confirmed, even if nothing in it was new
        try {
          Y.applyUpdate(doc, left, KEY);
        } catch {
          /* unreadable: it goes once the rest is confirmed */
        }
      }
      confirm();
      return left !== null;
    },
    stop() {
      doc.off('update', onUpdate);
      globalThis.removeEventListener?.('pagehide', onPageHide);
      db?.removeEventListener('abort', onAbort);
      db = null;
    },
  };
}
