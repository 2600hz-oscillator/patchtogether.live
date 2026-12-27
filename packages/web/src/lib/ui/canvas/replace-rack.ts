// Asking before a rack is replaced: when to ask, and what to say.
//
// New rack, Clear rack, Load performance, Quickload and Import JSON all throw
// away the rack on screen. Each one asks first when that rack has something in
// it, through RackDialog.svelte. This file is the pure half: "is there
// anything in it" and the words. No DOM, no Svelte, no Yjs, so the landing page
// can load it too.

import { WORKFLOW_DEFAULT_WIRES, isPinnedNode } from '$lib/graph/workflow-pins';
import {
  DEFAULT_VIDEO_OUT_ID,
  VIDEO_ZONE_DEFAULTS,
  videoZoneWiresFor,
} from '$lib/graph/channel-columns';
import { isDeviceSlotId } from '$lib/graph/device-slots';
import { FIRST_CABLES, FIRST_CLIP_KEY, FIRST_VOICE, firstRackUntouched } from '$lib/graph/first-rack';

interface NodeLike {
  id: string;
  type: string;
  params?: unknown;
  data?: unknown;
}
interface EdgeLike {
  source: { nodeId: string; portId: string };
  target: { nodeId: string; portId: string };
}

const cableKey = (e: EdgeLike): string =>
  `${e.source.nodeId}.${e.source.portId}>${e.target.nodeId}.${e.target.portId}`;

const DEFAULT_MODULE_IDS: ReadonlySet<string> = new Set(VIDEO_ZONE_DEFAULTS.map((s) => s.id));

const DEFAULT_CABLES: ReadonlySet<string> = new Set(
  [
    ...WORKFLOW_DEFAULT_WIRES,
    ...videoZoneWiresFor('recorderbox', DEFAULT_VIDEO_OUT_ID),
    ...videoZoneWiresFor('synesthesia', DEFAULT_VIDEO_OUT_ID),
  ].map(cableKey),
);

/** Any clip, or any recorded take, in a clip player's data. `except` is the
 *  key of one clip to look past. */
function holdsClips(data: unknown, except?: string): boolean {
  const d = data as { clips?: unknown; audio?: unknown } | null | undefined;
  const any = (map: unknown, skip?: string) =>
    !!map && typeof map === 'object' && Object.entries(map).some(([k, v]) => v != null && k !== skip);
  return any(d?.clips, except) || any(d?.audio);
}

/**
 * Has a person put anything in this rack? True for a module they added, a cable
 * they patched, or a clip. Everything a new rack is born with (the pinned
 * modules, the device slots, the three video defaults and the default cables)
 * does not count, so a rack nobody has touched never asks. Neither does the
 * synth and loop a browser's first rack comes with, until something about them
 * is changed; then all of it counts.
 */
export function rackHasContent(
  nodes: Iterable<NodeLike | null | undefined>,
  edges: Iterable<EdgeLike | null | undefined>,
): boolean {
  const all = [...nodes];
  const cables = [...edges].flatMap((e) => (e ? [cableKey(e)] : []));
  const first = firstRackUntouched(all, cables);
  for (const n of all) {
    if (!n || (first && n.id === FIRST_VOICE.id)) continue;
    if (n.type === 'clipplayer') {
      const theFirst = first && n.id === 'pinned-clipplayer';
      if (holdsClips(n.data, theFirst ? FIRST_CLIP_KEY : undefined)) return true;
    }
    const born = isPinnedNode(n as never) || isDeviceSlotId(n.id) || DEFAULT_MODULE_IDS.has(n.id);
    if (!born) return true;
  }
  return cables.some((c) => !DEFAULT_CABLES.has(c) && !(first && FIRST_CABLES.has(c)));
}

// ---------------- who may ----------------
//
// In a shared room these replace everyone's rack, so only the first person in
// may use them (owner rulings 2026-12-26: Clear rack, then load and import).
// The room page knows who that is (isFirstIn, multiplayer/rtc-wire.ts).

/** Why this person may not replace the room's rack now. */
export type ReplaceLock = 'joining' | 'notFirst';
export type ReplaceAction = 'clear' | 'load' | 'quickload' | 'import';

const FIRST_ONLY: Record<ReplaceAction, string> = {
  clear: 'Only the first person here can clear the rack',
  load: 'Only the first person here can load a performance',
  quickload: 'Only the first person here can quickload',
  import: 'Only the first person here can import a rack',
};

/** What to tell them, or null when they may. */
export const replaceBlocked = (lock: ReplaceLock | null, action: ReplaceAction): string | null =>
  lock === null ? null : lock === 'joining' ? 'You can use this once you are connected to the rack' : FIRST_ONLY[action];

// ---------------- the words ----------------

export interface RackQuestion {
  title: string;
  lines: string[];
  /** The button that goes ahead. */
  confirm: string;
  /** A second way out, when there is one worth offering. */
  extra?: string;
}

const GONE = 'The rack you have open will be gone. There is no list of racks, so you will not be able to get back to it.';

/** File, New rack on your own rack. `extra` exports it. */
export const newRackQuestion = (): RackQuestion => ({
  title: 'Start a new rack?',
  lines: [GONE, 'If you want to keep it, export it first.'],
  confirm: 'New rack',
  extra: 'Export it first',
});

/** The NEW RACK tile on the front page. `extra` opens the last rack. */
export const newRackFromLandingQuestion = (): RackQuestion => ({
  title: 'Start a new rack?',
  lines: [
    'Your last rack will be gone. There is no list of racks, so you will not be able to get back to it.',
    'If you want to keep it, open it and export it first.',
  ],
  confirm: 'New rack',
  extra: 'Open last rack',
});

/** File, New rack inside a shared room. It leaves the room alone and starts
 *  your OWN rack over, so what can be lost is the private rack, not this one. */
export const newRackFromRoomQuestion = (ownRackHasContent: boolean): RackQuestion => ({
  title: 'Leave and start a new rack?',
  lines: [
    'You will leave this shared rack. It stays open for everyone else here, and you can come back with its link.',
    ...(ownRackHasContent
      ? ['Your own private rack will be gone, and you will not be able to get back to it.']
      : []),
  ],
  confirm: 'New rack',
  ...(ownRackHasContent ? { extra: 'Open my own rack' } : {}),
});

/** Clear rack. `lost` names what Undo cannot bring back, or is empty. */
export const clearRackQuestion = (shared: boolean, lost: string): RackQuestion => ({
  title: 'Clear the rack?',
  lines: [
    shared
      ? 'This removes the modules and cables for everyone in this rack.'
      : 'This removes the modules and cables in this rack.',
    ...(lost ? [`Undo cannot bring back the ${lost}.`] : []),
  ],
  confirm: 'Clear rack',
});

/** Load performance, Quickload and Import JSON. */
export const loadRackQuestion = (title: string, shared: boolean): RackQuestion => ({
  title,
  lines: [
    shared
      ? 'This replaces the rack for everyone here. Anything that has not been saved will be gone.'
      : 'This replaces the rack you have open. Anything you have not saved will be gone.',
  ],
  confirm: 'Replace rack',
});

/** Load set. It leaves the rack alone, and everyone else's slots too. */
export const loadSetQuestion = (): RackQuestion => ({
  title: 'Load this set?',
  lines: [
    'This replaces everything in your five slots, and your MIDI mappings. You will not be able to get them back.',
    'The rack you have open does not change.',
  ],
  confirm: 'Load set',
});
