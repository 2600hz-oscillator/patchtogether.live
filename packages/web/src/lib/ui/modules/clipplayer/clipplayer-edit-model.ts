// Pure helpers behind the clip player's EDIT tab. No store, no DOM: each is a
// plain function of plain values, unit-tested in `clipplayer-edit-model.test.ts`.

/** Step a slot `by` places through a lane's slots, wrapping at both ends.
 *
 *  `slots` is EVERY slot the lane has, not the eight the Play grid shows. The
 *  face this replaced had a SLOT picker over all of them, and it was the only
 *  way to get at a slot past the grid without hardware; ‹ › is that picker
 *  now, so it has to reach as far. */
export function stepLaneSlot(slot: number, by: number, slots: number): number {
  if (!Number.isInteger(slots) || slots <= 0) return 0;
  const cur = Number.isInteger(slot) ? slot : 0;
  const d = Number.isInteger(by) ? by : 0;
  return (((cur + d) % slots) + slots) % slots;
}

/** The pitch a freshly opened clip should have on screen: its lowest note, or
 *  its root when it has no notes yet. */
export function editFocusMidi(clip: {
  root: number;
  steps?: readonly { midi: number }[] | null;
}): number {
  let low: number | null = null;
  for (const n of clip.steps ?? []) {
    if (typeof n?.midi !== 'number' || !Number.isFinite(n.midi)) continue;
    if (low === null || n.midi < low) low = n.midi;
  }
  return low ?? clip.root;
}

/**
 * Which row of the piano roll holds that pitch.
 *
 * `rowMidis` is the roll's rows in display order (row 0 is the top). A pitch
 * with no row of its own (a custom scale hides it, or the range window leaves
 * it out) resolves to the nearest row; a tie goes to the lower pitch, so the
 * view never opens above the note it was asked for. -1 when there are no rows.
 */
export function editFocusRow(rowMidis: readonly number[], midi: number): number {
  let best = -1;
  let bestGap = Infinity;
  for (let i = 0; i < rowMidis.length; i++) {
    const m = rowMidis[i]!;
    const gap = Math.abs(m - midi);
    if (gap < bestGap || (gap === bestGap && best >= 0 && m < rowMidis[best]!)) {
      best = i;
      bestGap = gap;
    }
  }
  return best;
}

/**
 * The scroll offset that puts a row `at` of the way down the roll's viewport
 * (0 = top edge, 1 = bottom edge), clamped to what the roll can scroll.
 *
 * Two thirds down by default: a bass line or a melody mostly climbs from where
 * it starts, so the rows above the first note matter more than the rows below.
 */
export function scrollTopForRow(
  rowTop: number,
  rowHeight: number,
  viewport: number,
  content: number,
  at = 2 / 3,
): number {
  const max = Math.max(0, content - viewport);
  const want = rowTop + rowHeight / 2 - viewport * at;
  return Math.max(0, Math.min(max, Math.round(want)));
}
