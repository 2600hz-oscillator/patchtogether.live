// VIRTUAL CRT preset recall: TUBESET's pattern (`tubeset-preset-actions.ts`).
//
// A preset is a full stamp over every user control (see `virtualcrt/params.ts`)
// except the MOD slots: routing is not part of a look, so a cable's destination
// and depth survive a recall. A recall is ONE undoable `mutateNode` that writes
// every value plus the `preset` index itself. The engine's `setParam` ignores
// `preset`; the reconciler replays each changed key as an ordinary param write.
// The faceplate cell reaches this through `SHELL_PARAM_WRITES`.

import { mutateNode } from '$lib/graph/mutate';
import { VC_PRESETS, vcPresetValues } from '$lib/video/virtualcrt/params';

/** The full stamp for a slot, `preset` included. `null` for a slot outside the bank. Pure. */
export function virtualcrtPresetStamp(slot: number): Record<string, number> | null {
  const idx = Math.round(slot);
  if (!Number.isFinite(idx) || idx < 0 || idx >= VC_PRESETS.length) return null;
  const values = vcPresetValues(idx);
  if (!values) return null;
  return { ...values, preset: idx };
}

/** Recall a preset into the graph: ONE undoable transaction. Unknown slots are ignored. */
export function applyVirtualcrtPreset(nodeId: string, slot: number): void {
  const stamp = virtualcrtPresetStamp(slot);
  if (!stamp) return;
  mutateNode(nodeId, (live) => {
    for (const [paramId, v] of Object.entries(stamp)) {
      live.params[paramId] = v; // guard:allow-raw-write
    }
  });
}
