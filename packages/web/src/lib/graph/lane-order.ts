// Writes to the lane and send box order lists (`data.columns` / `data.sends` on
// the pinned mixer). Every write to them goes through here.
//
// The lists are edited in place, one entry at a time, never replaced: undo can
// only put an entry back where it was while the list it was taken from is still
// the live one, and two people editing one lane both keep their edit.

import { listClipPlayers } from './automation-assign';
import { patch } from './store';
import type { RackGraph } from './rack-graph';

interface LaneOrders {
  columns?: Record<string, string[]>;
  sends?: Record<string, string[]>;
}

/** The always-present mixer whose data holds the lists. */
export const PINNED_MIXER_ID = 'pinned-mixmstrs';

/** Make `lists[key]` read `next`, touching as little of it as possible. The
 *  caller holds the transaction. */
export function writeOrder(lists: Record<string, string[]>, key: string, next: readonly string[]): void {
  const live = lists[key];
  if (!live) {
    lists[key] = [...next];
    return;
  }
  for (let i = live.length - 1; i >= 0; i--) {
    const id = live[i]!;
    if (!next.includes(id) || live.indexOf(id) < i) live.splice(i, 1);
  }
  // What is left differs by a move or an insert: rewrite only that stretch.
  const now = [...live];
  let from = 0;
  while (from < now.length && now[from] === next[from]) from++;
  let tail = 0;
  while (tail < now.length - from && tail < next.length - from && now.at(-1 - tail) === next.at(-1 - tail)) tail++;
  const drop = now.length - tail - from;
  const put = next.slice(from, next.length - tail);
  if (drop > 0) live.splice(from, drop);
  if (put.length > 0) live.splice(from, 0, ...put);
}

/** Take modules that are being deleted out of the lane they are in, and off the
 *  automation lane they were given. Call it in the SAME transaction as the
 *  delete, so that one undo brings back the module and both of those. Left to
 *  the reconcilers, which undo does not track, the module comes back at the end
 *  of its lane, and without its automation lane. `rack` may be a plain copy, for a preview. */
export function leaveLanes(nodeIds: readonly string[], rack: RackGraph = patch as unknown as RackGraph): void {
  const data = rack.nodes[PINNED_MIXER_ID]?.data as LaneOrders | undefined;
  const gone = new Set(nodeIds);
  for (const lists of [data?.columns, data?.sends]) {
    if (!lists) continue;
    for (const [key, order] of Object.entries(lists)) {
      if (order?.some((id) => gone.has(id))) writeOrder(lists, key, order.filter((id) => !gone.has(id)));
    }
  }
  for (const player of listClipPlayers(rack.nodes)) {
    const given = (rack.nodes[player]?.data as { autoAssign?: Record<string, number> } | undefined)?.autoAssign;
    if (!given) continue;
    for (const id of gone) if (id in given) delete given[id];
  }
}
