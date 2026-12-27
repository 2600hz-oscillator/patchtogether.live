// Sharing a rack: mint a room, put the rack in it, hand back the link.
//
// The link is /r/<room>#<key>. Both halves are random and minted in this
// browser; there is no account and no server-side record. The key sits in the
// URL fragment, which browsers do not send to any server.

import * as Y from 'yjs';
import { seedLocalReplica } from './local-replica';
import { markRoomRack } from './room-rack';
import { randomToken } from './rtc-wire';

export interface ShareLink {
  roomId: string;
  key: string;
  /** Path + fragment, for goto(). */
  path: string;
}

export function mintShareLink(): ShareLink {
  const roomId = randomToken(22);
  const key = randomToken(43);
  return { roomId, key, path: `/r/${roomId}#${key}` };
}

/** A rack on its way to its room in a browser that stores nothing. The room is
 *  another page in the same tab, so memory gets it there. */
let handed: { roomId: string; state: Uint8Array } | null = null;

/** The rack `shareRack` could not store, once, for the room it was shared to. */
export function takeHandedRack(roomId: string): Uint8Array | null {
  if (handed?.roomId !== roomId) return null;
  const { state } = handed;
  handed = null;
  return state;
}

/** Mint a link and copy `ydoc`'s current state into the new room's replica. */
export async function shareRack(ydoc: Y.Doc): Promise<ShareLink> {
  const link = mintShareLink();
  const room = new Y.Doc();
  Y.applyUpdate(room, Y.encodeStateAsUpdate(ydoc));
  markRoomRack(room);
  const state = Y.encodeStateAsUpdate(room);
  room.destroy();
  if (!(await seedLocalReplica(link.roomId, state))) handed = { roomId: link.roomId, state };
  return link;
}
