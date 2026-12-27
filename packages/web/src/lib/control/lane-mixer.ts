// LANE MUTE AND SOLO, for hardware: a lane's MUTE and SOLO are its channel's on
// the rack's own mixer (owner, 2026-12-27). Lane n is the pinned mixer's channel
// n. One seam for every surface, so a Maschine+, a Launchpad and a Push can
// never disagree about what a lane's mute is.
//
// The clip player keeps lane mutes of its own (`node.data.muted`, the M buttons
// on its Play tab). Nothing here reads or writes them.

import { patch } from '$lib/graph/store';
import { setNodeParam } from '$lib/graph/mutate';
import { PINNED_MIXER_ID } from '$lib/graph/column-reconcile';

export const LANE_CHANNELS = 8;

export interface LaneMixer {
  muted: readonly boolean[];
  soloed: readonly boolean[];
}

const isOn = (params: Record<string, number> | undefined, id: string) => (params?.[id] ?? 0) >= 0.5;

/** Every lane's mute and solo, or null in a rack with no mixer. */
export function laneMixer(): LaneMixer | null {
  const mixer = patch.nodes[PINNED_MIXER_ID];
  if (!mixer) return null;
  const read = (what: 'mute' | 'solo') =>
    Array.from({ length: LANE_CHANNELS }, (_, i) => isOn(mixer.params, `ch${i + 1}_${what}`));
  return { muted: read('mute'), soloed: read('solo') };
}

export function toggleLaneMute(lane: number): void {
  const m = laneMixer();
  if (m) setNodeParam(PINNED_MIXER_ID, `ch${lane + 1}_mute`, m.muted[lane] ? 0 : 1);
}

/** Solo this lane alone, or no lane at all (null). Writes only what changes. */
export function soloLaneOnly(lane: number | null): void {
  const m = laneMixer();
  if (!m) return;
  // On before off: with nothing soloed for a moment, every lane would be heard.
  const order = Array.from({ length: LANE_CHANNELS }, (_, i) => i).sort((a, b) => Number(b === lane) - Number(a === lane));
  for (const i of order) {
    if (m.soloed[i] !== (i === lane)) setNodeParam(PINNED_MIXER_ID, `ch${i + 1}_solo`, i === lane ? 1 : 0);
  }
}
