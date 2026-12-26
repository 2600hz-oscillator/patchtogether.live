// Does the private rack saved in this browser have anything in it?
//
// Starting a new rack replaces it, and two places can do that without having it
// open: the NEW RACK tile on the front page, and New rack inside a shared room.
// Both read the saved copy here, read-only, and ask first if it matters.
//
// Import this lazily: it brings in Yjs, which the static front page does not
// otherwise need.

import * as Y from 'yjs';
import { rackHasContent } from '$lib/ui/canvas/replace-rack';
import { peekLocalScratchId, scratchReplicaDbName } from './local-scratch';
import { readUnsavedEdits } from './unsaved-edits';

function readRows(dbName: string): Promise<Uint8Array[]> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(dbName);
    // Only a database that does not exist needs an upgrade. Abort, so looking
    // never leaves an empty one behind.
    let absent = false;
    req.onupgradeneeded = () => {
      absent = true;
      req.transaction?.abort();
    };
    req.onerror = () => (absent ? resolve([]) : reject(req.error ?? new Error('open failed')));
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('updates')) {
        db.close();
        resolve([]);
        return;
      }
      const all = db.transaction('updates', 'readonly').objectStore('updates').getAll();
      all.onsuccess = () => {
        db.close();
        resolve(all.result as Uint8Array[]);
      };
      all.onerror = () => {
        db.close();
        reject(all.error ?? new Error('read failed'));
      };
    };
  });
}

/** True when the saved private rack holds anything a person made. A copy that
 *  cannot be read counts as "yes": asking once too often costs a click. */
export async function scratchRackHasContent(): Promise<boolean> {
  const id = peekLocalScratchId();
  if (!id || typeof indexedDB === 'undefined') return false;
  const doc = new Y.Doc();
  try {
    for (const row of await readRows(scratchReplicaDbName(id))) Y.applyUpdate(doc, new Uint8Array(row));
    const unsaved = readUnsavedEdits(id);
    if (unsaved) Y.applyUpdate(doc, unsaved);
    const list = (name: string) => Object.values(doc.getMap(name).toJSON()) as never[];
    return rackHasContent(list('nodes'), list('edges'));
  } catch {
    return true;
  } finally {
    doc.destroy();
  }
}
