// What only the open canvas knows about a rack edit made somewhere else (the
// Maschine's Design mode): who the player is, where the tiles are on this
// screen, and what the screen does afterwards. With no canvas open, as in a
// test, there is one player who owns the rack and tiles sit where they are saved.

import { patch } from './store';

export interface RackEditHost {
  who(): { isRackOwner: boolean | undefined; userId: string | null };
  /** This person only watches the room: what they edit reaches nobody. */
  watching(): boolean;
  positionOf(nodeId: string): { x: number; y: number } | null;
  added(nodeId: string): void;
  removed(nodeId: string): void;
}

const NO_CANVAS: RackEditHost = {
  who: () => ({ isRackOwner: undefined, userId: null }),
  watching: () => false,
  positionOf: (id) => patch.nodes[id]?.position ?? null,
  added: () => {},
  removed: () => {},
};

let host: RackEditHost = NO_CANVAS;

/** Returns the way out, which leaves a newer canvas alone. */
export function setRackEditHost(h: RackEditHost): () => void {
  host = h;
  return () => {
    if (host === h) host = NO_CANVAS;
  };
}

export const rackEditHost = (): RackEditHost => host;
