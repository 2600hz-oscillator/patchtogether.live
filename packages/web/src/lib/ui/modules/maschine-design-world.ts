// MASCHINE+ DESIGN — the rack as Design's screens read it (maschine-design.ts):
// what is in each lane, the video area, the sends and the built-in devices, and
// where each module's signal really goes. It only reads.
//
// WHERE A SIGNAL GOES IS READ OFF THE CABLES. Being in a lane does not mean a
// module is heard, so the words on the screens ("On Output 1", "No route to
// Mixer") come from following the cables that are there, never from the place.
//
// `maschineDesignWorldOf` is pure. `maschineDesignWorld` is the live rack's, kept
// until the rack changes: the screens ask on every refresh.

import * as store from '$lib/graph/store';
import { copyRack, type RackGraph } from '$lib/graph/rack-graph';
import type { Edge, ModuleNode, PortDef } from '$lib/graph/types';
import { isVideoCableType } from '$lib/graph/types';
import { canonicalLaneColors, canonicalClipPlayerId } from '$lib/graph/lane-colors';
import { defaultLaneColorHex } from '$lib/audio/modules/clip-types';
import {
  DEFAULT_RECORDERBOX_ID,
  SEND_BOX_COUNT,
  columnPitch,
  reconcileSendOrder,
  resolveSynesthesiaHotkeyTarget,
  videoAreaBand,
} from '$lib/graph/channel-columns';
import { PINNED_CLIP_ID, PINNED_MIXER_ID } from '$lib/graph/column-reconcile';
import { CAMERA_SLOTS, OUTPUT_SLOTS, deviceSlotForId } from '$lib/graph/device-slots';
import { isCanvasHiddenNode } from '$lib/graph/hidden-card';
import { chainRole, isClipEligible, type ConvenienceDef } from '$lib/graph/patch-convenience';
import { derivedStereoPairs, type PortDirection } from '$lib/graph/stereo-pairs';
import { ALL_WORKFLOW_PINNED } from '$lib/graph/workflow-pins';
import { isReservedDefaultName, readName } from '$lib/multiplayer/module-naming';
import { laneMembers } from '$lib/control/push2/push-lane';
import { latestEdit, latestRedo } from '$lib/control/edit-undo';
import { resolveVerboseLabel } from '$lib/ui/patch-panel-labels';
import { collapsedPairLabel } from '$lib/ui/stereo-jack-collapse';
import { getModuleDef } from '$lib/audio/module-registry';
import { getVideoModuleDef } from '$lib/video/module-registry';
import { getMetaModuleDef } from '$lib/meta/module-registry';
import { MASCHINE_LANES } from '$lib/control/maschine/maschine-modes';
import {
  emptyMaschineDesignWorld,
  maschineLaneKey,
  type MaschineDesignModule,
  type MaschineDesignPlaceKey,
  type MaschineDesignRow,
  type MaschineDesignWorld,
} from '$lib/control/maschine/maschine-design';

type Def = ConvenienceDef & { label?: string; domain?: string };
type Defs = (type: string) => Def | undefined;

/** DOOM is left out of Design's lists by name: it needs the owner's own
 *  approval before the device may build with it. A lane's other modules keep
 *  their real slot numbers. */
const NOT_LISTED: ReadonlySet<string> = new Set(['doom']);

/** Two of the devices are ordinary modules that can be deleted. */
const SEEDS = [
  { device: 'synesthesia', type: 'synesthesia', name: 'Synesthesia' },
  { device: 'recorderbox', type: 'recorderbox', name: 'Recorderbox' },
] as const;

const SHORT_WORDS = /^(vco|vca|vcf|lfo|eq|fm|am|cv|adsr|midi|lr|dx7|tv|crt|l|r|hp|lp|bp|pwm|io)$/i;

/** "tidy vco" → "Tidy VCO". */
function words(s: string): string {
  return s
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => (SHORT_WORDS.test(w) ? w.toUpperCase() : w[0]!.toUpperCase() + w.slice(1)))
    .join(' ');
}

/** Every module's name: the player's own, else its type's, numbered where the
 *  app numbered it. Two that would read the same get a number each. */
function moduleNames(rack: RackGraph, defs: Defs, clips: string | null): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const id of Object.keys(rack.nodes).sort()) {
    const n = rack.nodes[id]!;
    const slot = deviceSlotForId(id);
    let name: string;
    const stored = readName(n);
    if (stored && !isReservedDefaultName(stored, n.type)) name = stored;
    else if (id === PINNED_MIXER_ID) name = 'Mixer';
    else if (id === clips) name = 'Clip Player';
    else if (slot) name = `${slot.kind === 'camera' ? 'Camera' : 'Output'} ${slot.index + 1}`;
    else {
      const number = stored?.slice(n.type.length) ?? '';
      name = words(`${defs(n.type)?.label ?? n.type}${number ? ` ${number}` : ''}`);
    }
    let one = name;
    for (let i = 2; used.has(one.toLowerCase()); i++) one = `${name} (${i})`;
    used.add(one.toLowerCase());
    out.set(id, one);
  }
  return out;
}

/** One end of a cable as a player reads it: a stereo jack is one jack. */
function jack(def: Def | undefined, portId: string, direction: PortDirection): { key: string; label: string; stereo: boolean } {
  const pair = def ? derivedStereoPairs(def).find((p) => p.direction === direction && (p.left === portId || p.right === portId)) : undefined;
  if (pair) return { key: pair.left, label: words(collapsedPairLabel(pair)), stereo: true };
  const ports: readonly PortDef[] = (direction === 'input' ? def?.inputs : def?.outputs) ?? [];
  return { key: portId, label: words(resolveVerboseLabel(ports.find((p) => p.id === portId) ?? { id: portId })), stereo: false };
}

/** The cables between two jacks: one line, however many legs. */
interface Link {
  from: string;
  to: string;
  fromPort: string;
  toPort: string;
  fromLabel: string;
  toLabel: string;
  type: string;
  legs: number;
}

function linksOf(rack: RackGraph, defs: Defs): Link[] {
  const out = new Map<string, Link>();
  const edges = Object.entries(rack.edges)
    .filter((e): e is [string, Edge] => !!e[1] && !!rack.nodes[e[1].source.nodeId] && !!rack.nodes[e[1].target.nodeId])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [, e] of edges) {
    const { source, target } = e;
    const a = jack(defs(rack.nodes[source.nodeId]!.type), source.portId, 'output');
    const b = jack(defs(rack.nodes[target.nodeId]!.type), target.portId, 'input');
    // A mono jack into each side of a stereo one is one line too; so is each
    // side of a stereo pair into the same place.
    const key = [source.nodeId, a.key, target.nodeId, b.key].join('\u0000');
    const l = out.get(key);
    if (l) l.legs++;
    else {
      out.set(key, {
        from: source.nodeId, to: target.nodeId, fromPort: source.portId, toPort: target.portId,
        fromLabel: a.label, toLabel: b.label, type: e.sourceType, legs: 1,
      });
    }
  }
  return [...out.values()];
}

const lr = (l: Link) => (l.legs > 1 ? ' L+R' : '');
const isNotes = (l: Link) => l.type === 'polyPitchGate' || l.type === 'pitch' || l.type === 'gate';

/** Everything `id` reaches along cables of one sort. */
function reaches(id: string, from: ReadonlyMap<string, Link[]>, along: (l: Link) => boolean): Set<string> {
  const seen = new Set<string>();
  const next = [id];
  while (next.length) {
    for (const l of from.get(next.pop()!) ?? []) {
      if (!along(l) || seen.has(l.to)) continue;
      seen.add(l.to);
      next.push(l.to);
    }
  }
  return seen;
}

function group(links: readonly Link[], by: 'from' | 'to'): Map<string, Link[]> {
  const m = new Map<string, Link[]>();
  for (const l of links) m.set(l[by], [...(m.get(l[by]) ?? []), l]);
  return m;
}

export interface MaschineDesignSource {
  defs: Defs;
  laneHexes: readonly string[];
  canUndo: boolean;
  canRedo: boolean;
}

/** The rack as Design reads it. PURE. */
export function maschineDesignWorldOf(rack: RackGraph, src: MaschineDesignSource): MaschineDesignWorld {
  const { defs } = src;
  const nodes = Object.fromEntries(Object.entries(rack.nodes).filter((e): e is [string, ModuleNode] => !!e[1]));
  const clips = canonicalClipPlayerId(nodes);
  const names = moduleNames({ nodes, edges: rack.edges }, defs, clips);
  const name = (id: string) => names.get(id) ?? id;
  const links = linksOf({ nodes, edges: rack.edges }, defs);
  const out = group(links, 'from');
  const into = group(links, 'to');
  const audio = (l: Link) => l.type === 'audio';
  const video = (l: Link) => isVideoCableType(l.type as never);
  const outputs = Object.keys(nodes).filter((id) => nodes[id]!.type === 'videoOut').sort((a, b) => (name(a) < name(b) ? -1 : 1));
  const audioOuts = Object.keys(nodes).filter((id) => nodes[id]!.type === 'audioOut');
  const devices = new Set<string>([
    PINNED_MIXER_ID, PINNED_CLIP_ID, ...OUTPUT_SLOTS.map((s) => s.id), ...CAMERA_SLOTS.map((s) => s.id),
    ...ALL_WORKFLOW_PINNED.map((s) => s.id),
  ]);

  const status = (id: string, def: Def): string => {
    const n = nodes[id]!;
    if (!def.inputs.length && !def.outputs.length) return 'No patch points';
    const mine = into.get(id) ?? [];
    if (n.type === 'videoOut') return mine.length ? `Fed by ${name(mine[0]!.from)}` : 'Nothing patched in';
    if (def.outputs.some((p) => isVideoCableType(p.type))) {
      const seen = reaches(id, out, video);
      const on = outputs.find((o) => seen.has(o));
      return on ? `On ${name(on)}` : 'Placed, not on air';
    }
    const role = chainRole(def);
    if (role !== null && def.outputs.some((p) => p.type === 'audio')) {
      if (id !== PINNED_MIXER_ID && role !== 'source' && !mine.some(audio)) return 'Needs a source';
      const seen = reaches(id, out, audio);
      if (id !== PINNED_MIXER_ID && seen.has(PINNED_MIXER_ID)) return 'Reaches the Mixer';
      if (audioOuts.some((o) => seen.has(o))) return 'Reaches Audio Out';
      return mine.some(isNotes) && !(out.get(id) ?? []).some(audio) ? 'Notes only · Patch out' : 'No route to Mixer';
    }
    const n2 = mine.length + (out.get(id)?.length ?? 0);
    return n2 === 0 ? 'Nothing patched' : n2 === 1 ? '1 cable' : `${n2} cables`;
  };

  const tag = (id: string, def: Def): string => {
    if (devices.has(id) || def.domain === 'meta') return 'Device';
    if (def.outputs.some((p) => isVideoCableType(p.type)) || (def.domain === 'video' && !def.outputs.length)) return 'Video';
    const role = chainRole(def);
    if (role === 'both' || role === 'dsp') return 'FX';
    if (role === 'source' || isClipEligible(def)) return 'Voice';
    return 'CV';
  };

  const cables = (id: string): MaschineDesignRow[] => [
    ...(out.get(id) ?? []).map((l) => ({ left: `${l.fromLabel}${lr(l)}`, right: `→ ${name(l.to)} · ${l.toLabel}` })),
    ...(into.get(id) ?? []).map((l) => ({ left: `${l.toLabel}${lr(l)}`, right: `← ${name(l.from)} · ${l.fromLabel}` })),
  ];

  const view = (id: string, slot?: number): MaschineDesignModule | null => {
    const n = nodes[id];
    const def = n && defs(n.type);
    if (!n || !def || NOT_LISTED.has(n.type)) return null;
    return {
      id, name: name(id), tag: tag(id, def), ...(slot === undefined ? {} : { slot }),
      hasInputs: def.inputs.length > 0, hasOutputs: def.outputs.length > 0,
      status: status(id, def), cables: cables(id),
    };
  };
  const views = (ids: readonly string[], numbered = false) =>
    ids.map((id, i) => view(id, numbered ? i + 1 : undefined)).filter((m): m is MaschineDesignModule => m !== null);

  /** From the notes to the output, one line a hop, for a lane or a send. */
  const route = (ids: readonly string[]): MaschineDesignRow[] => {
    const rows: MaschineDesignRow[] = [];
    if (!ids.length) return rows;
    const listed = ids.filter((id) => nodes[id] && !NOT_LISTED.has(nodes[id]!.type));
    for (const id of listed) {
      const notes = (into.get(id) ?? []).find((l) => isNotes(l) && !ids.includes(l.from));
      if (!notes) continue;
      const lane = nodes[notes.from]!.type === 'clipplayer' ? /(\d+)$/.exec(notes.fromPort)?.[1] : undefined;
      rows.push({ left: lane ? `Clip ${lane}` : name(notes.from), right: `→ ${name(id)} · notes` });
    }
    let mixer = false;
    for (const id of listed) {
      const def = defs(nodes[id]!.type);
      const hops = (out.get(id) ?? []).filter((l) => audio(l) || video(l));
      if (hops.some((l) => l.to === PINNED_MIXER_ID)) mixer = true;
      for (const l of hops) {
        const channel = l.to === PINNED_MIXER_ID ? /^ch(\d+)/.exec(l.toPort)?.[1] : undefined;
        const where = channel ? `Mixer ${channel}` : name(l.to);
        rows.push({ left: name(id), right: `→ ${where}${lr(l)}` });
      }
      if (!hops.length && def?.outputs.some((p) => p.type === 'audio' || isVideoCableType(p.type))) {
        rows.push({ left: name(id), right: 'Goes nowhere yet' });
      }
    }
    if (mixer) {
      const master = (out.get(PINNED_MIXER_ID) ?? []).filter((l) => audio(l) && audioOuts.includes(l.to));
      for (const l of master) rows.push({ left: 'Master', right: `→ ${name(l.to)}${lr(l)}` });
      if (!master.length) rows.push({ left: 'Master', right: 'No route to Audio Out' });
    }
    return rows;
  };

  const mixerData = nodes[PINNED_MIXER_ID]?.data as { columns?: Record<string, string[]>; sends?: Record<string, string[]> } | undefined;
  const lanes = Array.from({ length: MASCHINE_LANES }, (_, i) => laneMembers(nodes, mixerData, i + 1));
  const sendViews = new Map(Object.entries(nodes).map(([id, n]) => {
    const d = n.data as { channel?: number; sendSlot?: number } | undefined;
    return [id, { id, channel: d?.channel, sendSlot: d?.sendSlot }];
  }));
  const sends = Array.from({ length: SEND_BOX_COUNT }, (_, i) => reconcileSendOrder(mixerData?.sends?.[String(i + 1)] ?? [], i + 1, sendViews));

  const placed = new Set([...lanes.flat(), ...sends.flat()]);
  const byPosition = (a: string, b: string) => {
    const [p, q] = [nodes[a]!.position, nodes[b]!.position];
    return p.y - q.y || p.x - q.x || (a < b ? -1 : 1);
  };
  const band = videoAreaBand(columnPitch());
  const inVideoArea = ({ x, y }: { x: number; y: number }) => x >= band.x0 && x < band.x1 && y >= band.y0 && y < band.y1;
  const free = Object.keys(nodes).filter((id) => !placed.has(id) && !isCanvasHiddenNode(nodes[id])).sort(byPosition);
  const videoIds = free.filter((id) => inVideoArea(nodes[id]!.position));

  // The built-ins: each device once, then any other of the two that can be
  // added by hand.
  const all = Object.values(nodes);
  const recorders = all.filter((n) => n.type === 'recorderbox').map((n) => n.id).sort();
  const seed = {
    synesthesia: resolveSynesthesiaHotkeyTarget(all),
    recorderbox: recorders.includes(DEFAULT_RECORDERBOX_ID) ? DEFAULT_RECORDERBOX_ID : (recorders[0] ?? null),
  };
  const mixer = nodes[PINNED_MIXER_ID] ? PINNED_MIXER_ID : null;
  const output1 = nodes[OUTPUT_SLOTS[0]!.id] ? OUTPUT_SLOTS[0]!.id : null;
  const builtinIds = new Set<string>([mixer, clips].filter((id): id is string => id !== null));
  const builtins = views([...builtinIds]);
  for (const s of SEEDS) {
    const id = seed[s.device];
    if (id) builtins.push(...views([id]));
    else {
      builtins.push({
        id: `missing:${s.device}`, name: s.name, tag: 'Device', missing: true, hasInputs: false, hasOutputs: false,
        status: 'Missing · Add to Video', cables: [],
      });
    }
  }
  const rest = [
    ...OUTPUT_SLOTS.map((s) => s.id), ...CAMERA_SLOTS.map((s) => s.id), ...recorders.filter((id) => id !== seed.recorderbox),
    ...ALL_WORKFLOW_PINNED.flatMap((s) => all.filter((n) => n.type === s.type && isCanvasHiddenNode(n)).map((n) => n.id).sort()),
  ].filter((id) => nodes[id] && !builtinIds.has(id));
  builtins.push(...views([...new Set(rest)]));
  const isBuiltin = new Set(builtins.map((m) => m.id));

  const modules: Record<MaschineDesignPlaceKey, MaschineDesignModule[]> = {
    video: views(videoIds),
    builtins,
    'send:1': views(sends[0] ?? [], true),
    'send:2': views(sends[1] ?? [], true),
    loose: views(free.filter((id) => !videoIds.includes(id) && !isBuiltin.has(id))),
  };
  const routes: Partial<Record<MaschineDesignPlaceKey, MaschineDesignRow[]>> = {
    'send:1': route(sends[0] ?? []),
    'send:2': route(sends[1] ?? []),
  };
  lanes.forEach((ids, i) => {
    modules[maschineLaneKey(i)] = views(ids, true);
    routes[maschineLaneKey(i)] = route(ids);
  });

  const empty = emptyMaschineDesignWorld(src.laneHexes);
  return {
    places: empty.places.map((p) => ({ ...p, modules: modules[p.key] ?? [], route: routes[p.key] ?? [] })),
    devices: {
      mixer,
      clips,
      output1,
      synesthesia: seed.synesthesia ?? 'missing:synesthesia',
      recorderbox: seed.recorderbox ?? 'missing:recorderbox',
    },
    canUndo: src.canUndo,
    canRedo: src.canRedo,
  };
}

// ──────────────────────────── the live rack ────────────────────────────

const liveDef: Defs = (type) =>
  (getModuleDef(type as never) ?? getVideoModuleDef(type as never) ?? getMetaModuleDef(type as never)) as Def | undefined;

let watched: typeof store.ydoc | null = null;
let kept: MaschineDesignWorld | null = null;
const forget = () => {
  kept = null;
};

/** The live rack as Design reads it. */
export function maschineDesignWorld(): MaschineDesignWorld {
  if (watched !== store.ydoc) {
    // Another rack is open.
    watched?.off('update', forget);
    watched = store.ydoc;
    watched.on('update', forget);
    kept = null;
  }
  const canUndo = latestEdit() !== null;
  const canRedo = latestRedo() !== null;
  if (!kept || kept.canUndo !== canUndo || kept.canRedo !== canRedo) {
    const colors = canonicalLaneColors(store.patch.nodes as never);
    kept = maschineDesignWorldOf(copyRack(store.patch as unknown as RackGraph), {
      defs: liveDef,
      laneHexes: Array.from({ length: MASCHINE_LANES }, (_, i) => colors[i] ?? defaultLaneColorHex(i)),
      canUndo,
      canRedo,
    });
  }
  return kept;
}
