// MASCHINE+ — the rack as the modes see it (maschine-modes.ts), and the rack
// actions they ask for. The live half of the modes: this file reads the store
// and writes through the same action seams the clip player's own face uses, so
// a launch from the Maschine is the launch the card makes.
//
//   lanes        the eight workflow lanes, their modules bottom tile first
//                (laneMembers, the order the Push uses), each module's controls
//                in face order (the Push card ranking, not cut at eight).
//   clips        the first 16 slots of each lane of the clip player the lanes are
//                wired to (canonicalClipPlayerId).
//   scenes/looks the first 16 scenes and video looks of that clip player.
//   video        the main output (output 1), then the video area's modules by position
//                (DOOM too: the owner said yes to it, 2026-12-23).
//   running      the first TIMELORDE's `running` (its default until it is set).
//   record       the take this Maschine is recording (maschine-record.ts).
//   step         per lane, the clip STEP edits: the one SELECT+pad opened, else
//                the playing clip, else the lane's first note clip.
//   canPaste     the app's clipboard holds a clip (the card menu's PASTE rule),
//                and clipboard says what it is and where it came from.
//   muted        each lane's channel MUTE on the pinned mixer (lane n is channel
//                n), soloed its SOLO, volume its volume; clipMuted, the clip
//                player's own lane mute.
//   bpm          the first TIMELORDE's tempo.
//   canUndo      the clip player's undo stack (the card's ↶ and ↷).

import { patch } from '$lib/graph/store';
import { setNodeParam } from '$lib/graph/mutate';
import type { ModuleNode } from '$lib/graph/types';
import { isVideoCableType } from '$lib/graph/types';
import { liveNodeKeysOfType } from '$lib/graph/live-graph-index';
import { PINNED_MIXER_ID } from '$lib/graph/column-reconcile';
import { getModuleDef } from '$lib/audio/module-registry';
import { getVideoModuleDef } from '$lib/video/module-registry';
import { getMetaModuleDef } from '$lib/meta/module-registry';
import {
  clipIndex,
  clipPadState,
  laneOf,
  slotOf,
  laneColorEff,
  laneMono,
  lanePlaying,
  laneQueued,
  noteEffProb,
  playEveryEff,
  readClip,
  scaleSteps,
  type ClipPadState,
  type ClipPlayerData,
  type NoteClipRecord,
} from '$lib/audio/modules/clip-types';
import { SCENE_STRIDE } from '$lib/audio/modules/clip-types';
import { clipboardClip, clipboardSourceIndex } from '$lib/audio/modules/clip-clipboard';
import { clipCanRedo, clipCanUndo, clipRedo, clipUndo, clipUndoBreak } from '$lib/control/clip-undo';
import { hasVideoLook, readVideoPlaying, readVideoQueued } from '$lib/audio/modules/clip-video';
import { sceneHasContent, sceneLaunchPlan } from '$lib/audio/modules/clip-scene-repeats';
import { getLanePlayhead } from '$lib/audio/modules/clip-playhead';
import { pushAudition } from '$lib/audio/modules/clip-audition';
import { laneMembers } from '$lib/control/push2/push-lane';
import { resolvePushCardControls, type PushCardDefLike } from '$lib/control/push2/push-card-schema';
import { columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { deviceSlotForName } from '$lib/graph/device-slots';
import { isCanvasHiddenNode } from '$lib/graph/hidden-card';
import { MASCHINE_CONTROL_TYPE } from '$lib/graph/maschine-control';
import { firstClipplayer } from '$lib/ui/modules/push2-cell-actions';
import {
  clearClipplayerClipAuto,
  clipplayerCanPasteClip,
  copyClipplayerClipToClipboard,
  deleteClipplayerClip,
  emptyClipplayerClip,
  ensureClipplayerClip,
  launchClipplayerScene,
  nudgeClipplayerClipNotes,
  nudgeClipplayerNoteLength,
  nudgeClipplayerNoteVelocity,
  pasteClipboardIntoClipplayer,
  queueClipplayerLane,
  resetClipplayerLanes,
  stopAllClipplayerLanes,
  toggleClipplayerNote,
} from '$lib/ui/modules/clipplayer/clipplayer-face-actions';
import { launchClipplayerVideoLook } from '$lib/ui/modules/clipplayer/clipplayer-video-actions';
import { nudgeClipplayerNoteChance, nudgeClipplayerNoteEvery } from '$lib/ui/modules/clipplayer/clipplayer-face-actions';
import type { MaschineEditResult } from '$lib/control/maschine/maschine-design';
import { maschineDesignApply, maschineDesignWorld, maschineEditBlocked } from '$lib/ui/modules/maschine-design-live';
import { latestEdit, latestRedo, redoLatestEdit, undoLatestEdit } from '$lib/control/edit-undo';
import { MaschineRecorder } from '$lib/ui/modules/maschine-record';
import { MASCHINE_PADS } from '$lib/control/maschine/maschine-protocol';
import {
  MASCHINE_LANES,
  type MaschineLaneWorld,
  type MaschineModuleView,
  type MaschineStepClip,
  type MaschineWorld,
} from '$lib/control/maschine/maschine-modes';
import { laneMixer, soloLaneOnly, toggleLaneMute, type LaneMixer } from '$lib/control/lane-mixer';
import type { MaschineRackAction } from '$lib/control/maschine/maschine-controller';

/** Enough to page through any module's whole ranking. */
const CONTROLS_LIMIT = 64;

function anyDef(type: string): PushCardDefLike | undefined {
  return (getModuleDef(type as never) ?? getVideoModuleDef(type as never) ?? getMetaModuleDef(type as never)) as
    | PushCardDefLike
    | undefined;
}

/** A module type's controls never change, so they are worked out once. */
const controlsByType = new Map<string, Array<{ paramId: string }>>();

/**
 * A module's controls in the order the knobs page through them: the Push
 * card's (the same choice of what matters most), then — where the Push card is
 * a hand-written list of eight — the rest of the face ranking, so paging down
 * reaches every control rather than stopping at the Push's eight.
 */
function controlsOf(type: string): Array<{ paramId: string }> {
  let c = controlsByType.get(type);
  if (c) return c;
  const def = anyDef(type);
  const ids = (spec: ReturnType<typeof resolvePushCardControls>) =>
    spec.slots.flatMap((s) => (s.kind === 'param' ? [s.paramId] : []));
  const out: string[] = [];
  if (def) {
    const first = resolvePushCardControls(def, undefined, CONTROLS_LIMIT);
    out.push(...ids(first));
    if (first.source === 'override') {
      for (const id of ids(resolvePushCardControls(def, {}, CONTROLS_LIMIT))) if (!out.includes(id)) out.push(id);
    }
  }
  c = out.map((paramId) => ({ paramId }));
  controlsByType.set(type, c);
  return c;
}

/** True for a video module with a picture to stream. */
function hasPicture(type: string): boolean {
  const def = getVideoModuleDef(type as never);
  return !!def && def.outputs.some((o) => isVideoCableType(o.type));
}

function moduleView(id: string): MaschineModuleView | null {
  const node = patch.nodes[id] as ModuleNode | undefined;
  if (!node || node.type === MASCHINE_CONTROL_TYPE) return null;
  const def = anyDef(node.type);
  if (!def) return null;
  return {
    id,
    title: (def.label ?? node.type).toUpperCase(),
    controls: controlsOf(node.type),
    picture: hasPicture(node.type),
  };
}

function mixerNode(): ModuleNode | undefined {
  return patch.nodes[PINNED_MIXER_ID] as ModuleNode | undefined;
}

function noteClip(data: ClipPlayerData | undefined, lane: number, slot: number): NoteClipRecord | null {
  if (!data?.clips?.[String(clipIndex(slot, lane))]) return null;
  const c = readClip(data, clipIndex(slot, lane));
  return c && c.kind === 'note' ? c : null;
}

/** The clip a lane's key and STEP come from: the playing one, else the first
 *  note clip in the lane. */
function laneClip(data: ClipPlayerData | undefined, lane: number): { slot: number; clip: NoteClipRecord } | null {
  const playing = lanePlaying(data, lane);
  if (playing !== null) {
    const clip = noteClip(data, lane, playing);
    if (clip) return { slot: playing, clip };
  }
  for (let slot = 0; slot < SCENE_STRIDE; slot++) {
    const clip = noteClip(data, lane, slot);
    if (clip) return { slot, clip };
  }
  return null;
}

function transportNode(): { id: string; node: ModuleNode } | null {
  const id = liveNodeKeysOfType('timelorde')[0];
  const node = id === undefined ? undefined : (patch.nodes[id] as ModuleNode | undefined);
  return node ? { id: id!, node } : null;
}

/** A clock param's value. A param nobody has moved is not in the node's stored
 *  params (a new rack's clock is spawned with none), and it then has its
 *  definition's default, which is what the clock itself runs on. Null with no
 *  clock in the rack. */
function transportParam(paramId: 'running' | 'bpm'): number | null {
  const t = transportNode();
  if (!t) return null;
  const stored = (t.node.params as Record<string, number> | undefined)?.[paramId];
  if (typeof stored === 'number' && Number.isFinite(stored)) return stored;
  return getModuleDef('timelorde')?.params.find((p) => p.id === paramId)?.defaultValue ?? null;
}

function transportRunning(): boolean {
  return (transportParam('running') ?? 0) >= 0.5;
}

function laneWorld(
  clipNodeId: string | null,
  data: ClipPlayerData | undefined,
  lane: number,
  running: boolean,
  stepSlot: number | null,
  channels: LaneMixer | null,
): MaschineLaneWorld {
  const nodes = patch.nodes as Record<string, ModuleNode | undefined>;
  const mixer = mixerNode();
  const modules = laneMembers(nodes, mixer?.data as { columns?: Record<string, string[] | undefined> } | undefined, lane + 1)
    .map(moduleView)
    .filter((m): m is MaschineModuleView => m !== null);
  const clips: ClipPadState[] = [];
  for (let slot = 0; slot < MASCHINE_PADS; slot++) clips.push(data ? clipPadState(data, clipIndex(slot, lane)) : 'empty');
  const playing = data ? lanePlaying(data, lane) : null;
  const keySource = data ? laneClip(data, lane) : null;
  // STEP edits the clip SHIFT+pad opened while it is a note clip; the key
  // stays the playing clip's, so the keyboard keeps its colours.
  const focus = stepSlot !== null ? noteClip(data, lane, stepSlot) : null;
  const source = focus && stepSlot !== null ? { slot: stepSlot, clip: focus } : keySource;
  let step: MaschineStepClip | null = null;
  if (source && clipNodeId) {
    const head = getLanePlayhead(clipNodeId, lane);
    step = {
      slot: source.slot,
      length: source.clip.lengthSteps,
      notes: source.clip.steps.map((n) => ({
        step: n.step,
        midi: n.midi,
        chance: noteEffProb(source.clip, n),
        ownChance: typeof n.prob === 'number' && Number.isFinite(n.prob),
        every: playEveryEff(n),
        velocity: n.velocity,
        length: n.lengthSteps,
      })),
      playhead: running && playing === source.slot && head >= 0 ? head : null,
    };
  }
  const scale = keySource?.clip.scale;
  return {
    colorHex: laneColorEff(data, lane),
    modules,
    clips,
    playing,
    queued: data ? laneQueued(data, lane) : null,
    mono: laneMono(data, lane),
    keyRoot: keySource ? ((keySource.clip.root % 12) + 12) % 12 : 0,
    keyScale: scale ? scaleSteps(scale) : [],
    step,
    muted: !!channels?.muted[lane],
    soloed: !!channels?.soloed[lane],
    clipMuted: !!data?.muted?.[lane],
    // Lane n is the pinned mixer's channel n (MIXMSTRS' own rule).
    volume: mixer ? { moduleId: PINNED_MIXER_ID, paramId: `ch${lane + 1}_volume` } : null,
  };
}

/** The slot every playing (or queued) lane is on, or null when they differ. */
function commonSlot(values: Array<number | 'stop' | null>): number | null {
  const set = new Set(values.filter((v): v is number => typeof v === 'number'));
  return set.size === 1 ? [...set][0] : null;
}

/** The main video output: output 1 by its slot, not by sorting ids. Every rack
 *  holds all four output slots, and output 1 keeps its historical id, which
 *  sorts AFTER the others'. A rack without the slots (the empty test rack)
 *  falls back to the video out it has. */
function mainVideoOutId(outputs: readonly string[]): string | undefined {
  const main = deviceSlotForName('output1')?.id;
  return main !== undefined && outputs.includes(main) ? main : outputs.slice().sort()[0];
}

/** The main output first, then every video module in the video area with a
 *  picture, top row first, left to right. */
function videoModules(): MaschineModuleView[] {
  const outputs = liveNodeKeysOfType('videoOut');
  const main = mainVideoOutId(outputs);
  const b = videoAreaBand(columnPitch());
  const area: Array<{ id: string; x: number; y: number }> = [];
  for (const [id, n] of Object.entries(patch.nodes)) {
    const node = n as ModuleNode | undefined;
    if (!node || outputs.includes(id)) continue;
    if (isCanvasHiddenNode(node as never)) continue;
    const p = node.position;
    if (!p || !(p.x >= b.x0 && p.x < b.x1 && p.y >= b.y0 && p.y < b.y1)) continue;
    area.push({ id, x: p.x, y: p.y });
  }
  area.sort((a, c) => a.y - c.y || a.x - c.x || (a.id < c.id ? -1 : 1));
  return [...(main === undefined ? [] : [main]), ...area.map((a) => a.id)]
    .map(moduleView)
    .filter((m): m is MaschineModuleView => m !== null && m.picture);
}

/** The take this tab's Maschine is recording (one tab drives it at a time). */
const recorder = new MaschineRecorder({
  clipNodeId: firstClipplayer,
  transportRunning,
  startTransport: () => {
    const t = transportNode();
    if (t) setNodeParam(t.id, 'running', 1, { origin: CONTROLLER_TRANSPORT_ORIGIN });
  },
  nowMs: () => performance.now(),
});

/** Count the take's steps and end it when it is done: once per refresh tick. */
export function maschineRecordService(): void {
  recorder.service();
}

/** End any take: the session is going away. */
export function maschineRecordStop(): void {
  recorder.stop();
}

/** The rack as the modes see it, read fresh. `stepSlots` is the clip STEP
 *  edits on each lane (the modes' `stepSlots()`; null = the default). */
export function maschineWorld(stepSlots: ReadonlyArray<number | null> = []): MaschineWorld {
  const clipNodeId = firstClipplayer();
  const data = clipNodeId ? ((patch.nodes[clipNodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined) : undefined;
  const running = transportRunning();
  const channels = laneMixer();
  const lanes = Array.from({ length: MASCHINE_LANES }, (_, lane) => laneWorld(clipNodeId, data, lane, running, stepSlots[lane] ?? null, channels));
  // A scene is what the app's scene launch accepts: a clip in any lane, or a
  // video look (owner: the Maschine's scene flags are the app's).
  const scenes = Array.from({ length: MASCHINE_PADS }, (_, slot) => sceneLaunchPlan(data, slot).anyContent);
  const lookPlaying = data ? readVideoPlaying(data) : null;
  const lookQueued = data ? readVideoQueued(data) : null;
  // A row with only a look has no lane to play it: its look stands for it.
  const lookOnly = (slot: number | null) => (slot !== null && !sceneHasContent(data, slot) ? slot : null);
  const nothingPlays = lanes.every((l) => l.playing === null);
  return {
    lanes,
    scenes,
    scenePlaying: commonSlot(lanes.map((l) => l.playing)) ?? (nothingPlays ? lookOnly(lookPlaying) : null),
    sceneQueued: commonSlot(lanes.map((l) => l.queued)) ?? lookOnly(lookQueued),
    stopping: !nothingPlays && lanes.every((l) => l.playing === null || l.queued === 'stop'),
    looks: Array.from({ length: MASCHINE_PADS }, (_, slot) => (data ? hasVideoLook(data, slot) : false)),
    lookPlaying,
    lookQueued,
    videoModules: videoModules(),
    running,
    record: recorder.world(),
    canPaste: clipplayerCanPasteClip(),
    clipboard: clipboardWorld(),
    bpm: transportParam('bpm'),
    canUndo: clipNodeId ? clipCanUndo(clipNodeId) : false,
    canRedo: clipNodeId ? clipCanRedo(clipNodeId) : false,
    design: maschineDesignWorld,
  };
}

/** What PATTERN would paste: the clipboard's clip and where it came from. */
function clipboardWorld(): MaschineWorld['clipboard'] {
  const clip = clipboardClip();
  if (!clip) return null;
  const src = clipboardSourceIndex();
  const note = clip.kind === 'note' ? clip : null;
  return {
    lane: src === null ? null : laneOf(src),
    slot: src === null ? null : slotOf(src),
    steps: note ? note.lengthSteps : ((clip as { lengthSteps?: number }).lengthSteps ?? 0),
    notes: note ? note.steps.length : 0,
    audio: !note,
  };
}

/** Play and stop from the Maschine are not edits, so they stay off the undo. */
const CONTROLLER_TRANSPORT_ORIGIN = Symbol('maschine-transport');

/** The actions that are one undo step each. */
const UNDO_STEPS = new Set<MaschineRackAction['kind']>(['toggleStep', 'emptyClip', 'deleteClip', 'pasteClip', 'nudgeNotes', 'clearAuto']);

/** Carry out one of the modes' rack actions. A rack with no clip player has
 *  nothing to launch or play, so those do nothing. */
export function maschineAct(action: MaschineRackAction): MaschineEditResult | void {
  if (action.kind === 'transport' || action.kind === 'tempo') {
    const t = transportNode();
    if (!t) return;
    if (action.kind === 'transport') setNodeParam(t.id, 'running', action.running ? 1 : 0, { origin: CONTROLLER_TRANSPORT_ORIGIN });
    else setNodeParam(t.id, 'bpm', action.bpm);
    return;
  }
  // The app's undo needs no clip player.
  if (action.kind === 'rackEdit') return maschineDesignApply(action.plan);
  if (action.kind === 'rackUndo' || action.kind === 'rackRedo') {
    const why = maschineEditBlocked();
    if (why) return { ok: false, why };
    const undo = action.kind === 'rackUndo';
    const { step } = action;
    if (step && step !== (undo ? latestEdit() : latestRedo())) return { ok: false, why: 'Look, press again' };
    if (undo ? undoLatestEdit(step) : redoLatestEdit(step)) return { ok: true };
    // Named, and it changed nothing: somebody else took out what it was about.
    return { ok: false, why: step ? 'It has gone' : `Nothing to ${undo ? 'undo' : 'redo'}` };
  }
  if (action.kind === 'muteLane') return toggleLaneMute(action.lane);
  if (action.kind === 'soloLane') return soloLaneOnly(action.lane);
  const clipNodeId = firstClipplayer();
  if (!clipNodeId) return;
  // Each press is its own undo step, as on Maschine; a knob turned in a burst
  // (stepSetting) stays one.
  if (UNDO_STEPS.has(action.kind)) clipUndoBreak(clipNodeId);
  switch (action.kind) {
    case 'queueLane':
      queueClipplayerLane(clipNodeId, action.lane, action.slot, action.immediate);
      return;
    case 'launchScene':
      launchClipplayerScene(clipNodeId, action.slot, action.immediate);
      return;
    case 'stopAll':
      stopAllClipplayerLanes(clipNodeId);
      return;
    case 'launchLook':
      launchClipplayerVideoLook(clipNodeId, action.slot, action.immediate);
      return;
    case 'note':
      pushAudition(clipNodeId, { lane: action.lane, midi: action.midi, velocity: action.velocity, on: action.on });
      recorder.note(action.lane, action.midi, action.velocity, action.on);
      return;
    case 'toggleStep':
      toggleClipplayerNote(clipNodeId, clipIndex(action.slot, action.lane), action.step, action.midi);
      return;
    case 'recStart': {
      // The new clip takes the key of the clip the lane is on, so the
      // keyboard's colours stay put.
      const data = (patch.nodes[clipNodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined;
      const key = laneClip(data, action.lane)?.clip ?? null;
      recorder.start(action.lane, action.slot, key ? { root: key.root, scale: key.scale } : null, action.overdub);
      return;
    }
    case 'newClip':
      ensureClipplayerClip(clipNodeId, clipIndex(action.slot, action.lane), true);
      return;
    case 'deleteClip':
      deleteClipplayerClip(clipNodeId, clipIndex(action.slot, action.lane));
      return;
    case 'emptyClip':
      emptyClipplayerClip(clipNodeId, clipIndex(action.slot, action.lane));
      return;
    case 'copyClip':
      copyClipplayerClipToClipboard(clipNodeId, clipIndex(action.slot, action.lane));
      return;
    case 'pasteClip':
      pasteClipboardIntoClipplayer(clipNodeId, clipIndex(action.slot, action.lane));
      return;
    case 'recStop':
      recorder.stop();
      return;
    case 'recOverdub':
      recorder.toggleOverdub();
      return;
    case 'recMove': {
      const data = (patch.nodes[clipNodeId] as ModuleNode | undefined)?.data as ClipPlayerData | undefined;
      const key = laneClip(data, action.lane)?.clip ?? null;
      recorder.move(action.lane, action.slot, key ? { root: key.root, scale: key.scale } : null);
      return;
    }
    case 'undo':
      clipUndo(clipNodeId);
      return;
    case 'redo':
      clipRedo(clipNodeId);
      return;
    case 'nudgeNotes':
      nudgeClipplayerClipNotes(clipNodeId, clipIndex(action.slot, action.lane), action.delta);
      return;
    case 'clearAuto':
      clearClipplayerClipAuto(clipNodeId, clipIndex(action.slot, action.lane));
      return;
    case 'restart':
      resetClipplayerLanes(clipNodeId);
      return;
    case 'recSetting':
      recorder.setting(action.setting, action.delta);
      return;
    case 'stepSetting': {
      const index = clipIndex(action.slot, action.lane);
      const nudge = {
        chance: nudgeClipplayerNoteChance,
        every: nudgeClipplayerNoteEvery,
        velocity: nudgeClipplayerNoteVelocity,
        length: nudgeClipplayerNoteLength,
      }[action.setting];
      nudge(clipNodeId, index, action.steps, action.midi, action.delta);
      return;
    }
  }
}
