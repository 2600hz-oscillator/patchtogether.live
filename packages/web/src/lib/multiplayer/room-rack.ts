// Is there a rack in this copy of a shared room, or is it only a blank page?
//
// A room lives in the browsers of the people who have it. Someone who opens the
// link while none of them is there has an empty document, and that must never
// pass for the room's rack: the rack page would write its default modules into
// it, at the same fixed ids the real rack uses, and about half the time those
// replace the real ones when a holder comes back (rtc-provider.test.ts).

import * as Y from 'yjs';

const META = 'meta';
const ROOM = 'room';

/** Sharing a rack marks the copy that goes into the room. The mark travels with
 *  the rack, so a shared rack with no modules in it still counts as one. */
export function markRoomRack(doc: Y.Doc): void {
  doc.getMap(META).set(ROOM, true);
}

/** Rooms made before the mark existed are known by the modules in them. */
export function hasRoomRack(doc: Y.Doc): boolean {
  return doc.getMap(META).get(ROOM) === true || doc.getMap('nodes').size > 0;
}
