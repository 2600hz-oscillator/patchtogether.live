// clipplayer-arrange-edit.ts — store-aware edit helpers for the CLIP PLAYER
// arrangement, shared by the in-card timeline AND the full-window pop-out
// editor so the Yjs in-place mutation discipline lives in ONE place. (Mirrors
// mappy-edit.ts.)
//
// Yjs RULE (repo memory yjs-save-load-real-ydoc + cv-modulation-live-store-
// write-storm): the arrangement is a synced Y.Doc field at node.data.arrangement.
// ALL edits go through ONE transactional write (writeArrange → ydoc.transact).
// During a DRAG we keep LOCAL render state for the live preview and commit ONE
// moveBlock write on DROP — never a write per pointermove.

import { patch, ydoc } from '$lib/graph/store';
import {
  arrangeBlocks,
  arrangeLengthBeats,
  coerceArrangeData,
  moveBlock,
  setBlockSlot,
  deleteBlock,
  setArrangeLength,
  snapBeat,
  type ArrangeData,
} from '$lib/audio/modules/clip-arrange';
import { SCREEN_CLIP_SLOTS, type ClipPlayerData } from '$lib/audio/modules/clip-types';

/** ONE transactional ydoc write that maps the live arrangement through `mut`.
 *  Seeds node.data + coerces the (possibly absent/garbage) arrangement, then
 *  assigns the mutated plain result back as a single field write. */
export function writeArrange(id: string, mut: (a: ArrangeData) => ArrangeData): void {
  const t = patch.nodes[id];
  if (!t) return;
  ydoc.transact(() => {
    if (!t.data) t.data = {};
    const d = t.data as ClipPlayerData;
    d.arrangement = mut(coerceArrangeData(d.arrangement));
  });
}

/** px-x within the timeline → song-beat (clamped to [0, lengthBeats]). */
export function xToBeat(x: number, widthPx: number, lengthBeats: number): number {
  if (widthPx <= 0 || lengthBeats <= 0) return 0;
  return Math.min(lengthBeats, Math.max(0, (x / widthPx) * lengthBeats));
}

/** Commit a drag: retime lane's block from `fromBeat` to a snapped `toBeat`.
 *  Skips the write entirely when the snapped target equals the source beat (a
 *  pure click / no-move drop), so a tap never burns a ydoc transaction. */
export function commitMove(
  id: string,
  lane: number,
  fromBeat: number,
  toBeat: number,
  snapTo: number,
): void {
  const snapped = snapBeat(toBeat, snapTo);
  if (Math.abs(snapped - fromBeat) < 1e-6) return; // no-op, skip the write
  writeArrange(id, (a) => moveBlock(a, lane, fromBeat, snapped));
}

// ── The three block/length edits BOTH timelines make ───────────────────────
//
// The full-window editor and the Arrange tab's inline timeline offer the same
// gestures on the same arrangement. Each gesture is written once, here, so the
// two surfaces cannot come to disagree about what "next slot" or "one bar
// shorter" means.

/** Beats in one bar. The arranger has always counted in 4/4. */
export const ARRANGE_BEATS_PER_BAR = 4;

/** The slot after (dir 1) or before (dir -1) `slot`, wrapping at both ends. */
export function nextBlockSlot(slot: number, dir: 1 | -1): number {
  return (((slot + dir) % SCREEN_CLIP_SLOTS) + SCREEN_CLIP_SLOTS) % SCREEN_CLIP_SLOTS;
}

/** Step the clip a block launches to the next / previous slot. No write when
 *  the lane has no block starting at `startBeat`. */
export function stepBlockSlot(id: string, lane: number, startBeat: number, dir: 1 | -1): void {
  const d = patch.nodes[id]?.data as ClipPlayerData | undefined;
  const cur = coerceArrangeData(d?.arrangement);
  const block = arrangeBlocks(cur, arrangeLengthBeats(cur, ARRANGE_BEATS_PER_BAR)).find(
    (b) => b.lane === lane && Math.abs(b.startBeat - startBeat) < 1e-6,
  );
  if (!block) return;
  writeArrange(id, (a) => setBlockSlot(a, lane, startBeat, nextBlockSlot(block.slot, dir)));
}

/** Delete the block a lane starts at `startBeat` (the clip before it runs on). */
export function removeBlock(id: string, lane: number, startBeat: number): void {
  writeArrange(id, (a) => deleteBlock(a, lane, startBeat));
}

/** The loop length after adding `barsDelta` bars: never shorter than one bar. */
export function nudgedLengthBeats(lengthBeats: number, barsDelta: number): number {
  return Math.max(ARRANGE_BEATS_PER_BAR, lengthBeats + barsDelta * ARRANGE_BEATS_PER_BAR);
}

/** Lengthen (or shorten) the loop by whole bars. An open-length arrangement
 *  becomes an explicit one, starting from the length it plays at now. */
export function nudgeArrangeLength(id: string, barsDelta: number): void {
  writeArrange(id, (a) =>
    setArrangeLength(a, nudgedLengthBeats(arrangeLengthBeats(a, ARRANGE_BEATS_PER_BAR), barsDelta)),
  );
}

/**
 * Where a dragged block would land, in beats, before it is dropped.
 *
 * The block moves by as far as the pointer has moved since it was grabbed, so
 * it does not jump to put its left edge under the pointer. The result is
 * snapped to `snapTo` and kept inside the loop: it cannot start before beat 0
 * or on/after the loop's end.
 */
export function dragPreviewBeat(o: {
  startBeat: number;
  grabBeat: number;
  pointerBeat: number;
  snapTo: number;
  lengthBeats: number;
}): number {
  const snapped = snapBeat(o.startBeat + (o.pointerBeat - o.grabBeat), o.snapTo);
  const step = o.snapTo > 0 ? o.snapTo : 0;
  const last = step > 0 ? Math.ceil((o.lengthBeats - 1e-6) / step) * step - step : o.lengthBeats;
  return Math.min(Math.max(0, last), snapped);
}

// re-export the existing pure ops so card + editor import from one place.
export { moveBlock, setBlockSlot, deleteBlock, setArrangeLength, snapBeat };
