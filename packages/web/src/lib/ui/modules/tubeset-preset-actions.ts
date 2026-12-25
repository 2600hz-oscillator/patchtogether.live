// TUBESET preset recall — the graph-macro preset pattern (cloudseed precedent).
//
// A preset is a FULL stamp over every user param (see `tubeset/presets.ts`) —
// except the mod-slot params (`tubeset/mod-slots.ts`): routing is not part of a
// look, so a cable's destination and depth survive a recall. A
// recall is ONE undoable `mutateNode` that writes every value plus the `preset`
// index itself: one undo step, one collab update. The engine's `setParam`
// ignores `preset`; the reconciler replays each changed key as an ordinary
// param write. The faceplate cell reaches this through `SHELL_PARAM_WRITES`.

import { mutateNode } from '$lib/graph/mutate';
import { TUBESET_PRESETS, tubesetPresetValues } from '$lib/video/tubeset/presets';

/**
 * The full param stamp for a slot — every value the recall writes, `preset`
 * included, keyed by param id. `null` for a slot outside the bank. Pure.
 */
export function tubesetPresetStamp(slot: number): Record<string, number> | null {
  const idx = Math.round(slot);
  if (!Number.isFinite(idx) || idx < 0 || idx >= TUBESET_PRESETS.length) return null;
  const values = tubesetPresetValues(idx);
  if (!values) return null;
  return { ...values, preset: idx };
}

/** Recall a preset into the graph — ONE undoable transaction. Unknown slots are ignored. */
export function applyTubesetPreset(nodeId: string, slot: number): void {
  const stamp = tubesetPresetStamp(slot);
  if (!stamp) return;
  mutateNode(nodeId, (live) => {
    // In-place on the LIVE node inside mutateNode's origin-tagged transact — the
    // sanctioned multi-field seam. One transaction ⇒ one undo step.
    for (const [paramId, v] of Object.entries(stamp)) {
      live.params[paramId] = v; // guard:allow-raw-write
    }
  });
}
