// The MetaModule bridge's two buttons, as the face's cells call them. The press
// is recorded so a test can tell a live button from a dead one; what happens to
// the hardware is on the link's own state.

import { mmLinkFor } from '$lib/metamodule/link';
import { recordAudition } from '$lib/ui/modules/audition-ledger';

/** No await before `connect()`: the browser only asks about MIDI in a press. */
export function mmbridgeConnect(nodeId: string): void {
  const link = mmLinkFor(nodeId);
  recordAudition({ nodeId, seam: 'engine-message', delivered: !!link });
  void link?.connect();
}

export function mmbridgePushAll(nodeId: string): void {
  const link = mmLinkFor(nodeId);
  recordAudition({ nodeId, seam: 'engine-message', delivered: !!link });
  link?.pushAll();
}
