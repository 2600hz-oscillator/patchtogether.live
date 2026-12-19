// Sharing a rack: mint a room, put the rack in it, hand back the link.
//
// The link is /r/<room>#<key>. Both halves are random and minted in this
// browser; there is no account and no server-side record. The key sits in the
// URL fragment, which browsers do not send to any server.

import * as Y from 'yjs';
import { seedLocalReplica } from './local-replica';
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

/** Mint a link and copy `ydoc`'s current state into the new room's replica. */
export async function shareRack(ydoc: Y.Doc): Promise<ShareLink & { seeded: boolean }> {
  const link = mintShareLink();
  const seeded = await seedLocalReplica(link.roomId, Y.encodeStateAsUpdate(ydoc));
  return { ...link, seeded };
}
