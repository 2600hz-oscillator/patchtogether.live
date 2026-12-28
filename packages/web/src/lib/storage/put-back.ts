// Put a person's own late edits back into a shared room.
//
// They are applied as edits, and Yjs merges them with whatever the others have
// done since. One thing it does not do is know which edit is newer: when two
// people set the same control without having seen each other's change, the one
// with the higher random client id wins. For an edit that sat in this browser
// for a day, that would undo a newer one about half the time. So where a kept
// edit wins over a value it never saw, the room's value is set again.
//
// This needs the room's rack in the document first. Applied earlier, the kept
// edit would meet the newer one inside the network merge, where nobody can tell.

import * as Y from 'yjs';
import { recordingBlocksRemoval } from '../graph/recording-lock';

interface Place { path: (string | number)[]; key: string }

/** Follow a path down from the document; undefined when it leads nowhere. */
function mapAt(doc: Y.Doc, [top, ...rest]: (string | number)[]): Y.Map<unknown> | undefined {
  let at: unknown = doc.getMap(String(top));
  for (const step of rest) {
    if (at instanceof Y.Map) at = at.get(String(step));
    else if (at instanceof Y.Array) at = at.get(Number(step));
    else return undefined;
  }
  return at instanceof Y.Map ? at : undefined;
}

/** Where `edits` would replace a value that whoever made them had not seen. */
function unseenValues(doc: Y.Doc, edits: Uint8Array): Place[] {
  const trial = new Y.Doc();
  const found: Place[] = [];
  Y.applyUpdate(trial, Y.encodeStateAsUpdate(doc));
  for (const [name, type] of doc.share) {
    // Not `instanceof Y.Map`: a map nobody has asked for yet has no class.
    if (type._map.size === 0) continue;
    trial.getMap(name).observeDeep((events, tr) => {
      const isNew = (item: Y.Item) => item.id.clock >= (tr.beforeState.get(item.id.client) ?? 0);
      for (const event of events) {
        if (!(event.target instanceof Y.Map)) continue;
        for (const [key, change] of event.changes.keys) {
          if (change.action !== 'update') continue;
          // Back to the first of the new values for this key. It names the value
          // it was written over; anything else in that place was not seen.
          let first = event.target._map.get(key);
          while (first?.left && isNew(first.left)) first = first.left;
          const replaced = first?.left;
          if (first && replaced && !Y.compareIDs(first.origin, replaced.lastId)) {
            found.push({ path: [name, ...event.path], key });
          }
        }
      }
    });
  }
  Y.applyUpdate(trial, edits);
  trial.destroy();
  return found;
}

export function putBackEdits(doc: Y.Doc, edits: Uint8Array, origin: unknown): void {
  const keep = unseenValues(doc, edits).flatMap(({ path, key }) => {
    const map = mapAt(doc, path);
    if (!map?.has(key)) return [];
    const value = map.get(key);
    return [{ map, key, value: value instanceof Y.AbstractType ? value.clone() : value }];
  });
  doc.transact(() => {
    Y.applyUpdate(doc, edits);
    for (const { map, key, value } of keep) if (!map._item?.deleted) map.set(key, value);
  }, origin);
}

/**
 * `edits`, one per transaction and in order, without any that would remove a
 * module someone is recording on now. The app refuses that removal whole
 * (graph/recording-lock.ts), and so does this: the module keeps its cables and
 * its place in the lane.
 *
 * A delete only marks things as gone and nothing later builds on it, so it can be
 * left out alone. An edit that also adds something cannot: Yjs would hold back
 * everything after it. Then the rest is left out too.
 */
export function withoutRecordedRemovals(doc: Y.Doc, edits: Uint8Array[]): Uint8Array[] {
  const recorded = [...doc.getMap('nodes').keys()].filter((id) => recordingBlocksRemoval([id]));
  if (recorded.length === 0) return edits;
  const start = Y.encodeStateAsUpdate(doc);
  const kept: Uint8Array[] = [];
  const replay = (): Y.Doc => {
    const trial = new Y.Doc();
    for (const edit of [start, ...kept]) Y.applyUpdate(trial, edit);
    return trial;
  };
  let trial = replay();
  for (const edit of edits) {
    Y.applyUpdate(trial, edit);
    if (recorded.every((id) => trial.getMap('nodes').has(id))) {
      kept.push(edit);
      continue;
    }
    if (Y.decodeUpdate(edit).structs.length > 0) break;
    trial = replay();
  }
  return kept;
}
