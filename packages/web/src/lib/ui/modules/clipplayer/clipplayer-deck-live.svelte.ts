// What the clip player's header reads from the engine each frame, shared with
// the panels that paint it.
//
// The header (`ClipplayerDeckBody`) runs the face's ONE per-frame poll. It is
// mounted for as long as the dock view is open, on every tab. Lamps that used
// to sit in the header now sit on the Audio Recorder tab, and a panel must not
// start a second poll (two of the reads CONSUME a flag, so a second reader
// would steal it). So the header publishes here and the panels read.
//
// Stored per node, in a reactive map, pruned when the node is gone: the same
// shape as `clipplayer-face-selection.svelte.ts`.

import { SvelteMap } from 'svelte/reactivity';
import { patch } from '$lib/graph/store';

export interface ClipplayerDeckLive {
  /** The rack clock is running. */
  transportRunning: boolean;
  /** Lanes writing automation into their clip right now, ascending. */
  writingLanes: readonly number[];
  /** The clip's automation track limit was hit in the last few seconds. */
  capFull: boolean;
  /** A control the player grabbed is overriding recorded automation. */
  overridden: boolean;
}

const NOTHING: ClipplayerDeckLive = Object.freeze({
  transportRunning: false,
  writingLanes: Object.freeze([]) as readonly number[],
  capFull: false,
  overridden: false,
});

const live = new SvelteMap<string, ClipplayerDeckLive>();

/** The header's latest reading for one clip player. Reactive. With no header
 *  mounted (the dock view is closed) it reads as nothing happening. */
export function clipplayerDeckLive(nodeId: string): ClipplayerDeckLive {
  return live.get(nodeId) ?? NOTHING;
}

function sameLanes(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

/** Called by the header's poll, once per frame. Writes only on a change, so a
 *  steady state costs readers nothing. */
export function publishClipplayerDeckLive(nodeId: string, next: ClipplayerDeckLive): void {
  const cur = live.get(nodeId);
  if (
    cur &&
    cur.transportRunning === next.transportRunning &&
    cur.capFull === next.capFull &&
    cur.overridden === next.overridden &&
    sameLanes(cur.writingLanes, next.writingLanes)
  ) {
    return;
  }
  live.set(nodeId, { ...next, writingLanes: [...next.writingLanes] });
  for (const id of live.keys()) {
    if (!patch.nodes[id]) live.delete(id);
  }
}

/** Called when the header unmounts: nothing is being read any more. */
export function clearClipplayerDeckLive(nodeId: string): void {
  live.delete(nodeId);
}
