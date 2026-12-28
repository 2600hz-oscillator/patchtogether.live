// RACK EDITS — add, move, remove, patch and unpatch, as one shared set of rules.
//
// The canvas gestures and the Maschine's Design mode change a rack the same
// way, so the rules live here and both call them. Each edit has two halves:
//
//   * a PLAN: pure. It reads a `RackGraph` and says what would be written, or
//     why it will not be;
//   * a WRITE: puts a plan into a `RackGraph` in place. On the live store it
//     must run inside a transact; on a plain copy it is a preview.
//
// `applyRackEdit` runs a plan against the live rack as ONE undo step, after
// checking that what the plan was made from is still true. `previewRackEdit`
// runs the same writes over a copy and lets the column reconciler settle it, so
// the cables a preview shows are the ones the edit makes.

import { patch, ydoc, undoManager, LOCAL_ORIGIN } from './store';
import type { CableType, Edge, ModuleNode } from './types';
import { copyRack, type RackGraph } from './rack-graph';
import {
  COLUMN_COUNT,
  columnFlushPositions,
  insertBottom,
  reorder,
  sendFlushPositions,
  videoAreaBand,
} from './channel-columns';
import { writeOrder } from './lane-order';
import { PINNED_MIXER_ID, WCOL_EDGE_PREFIX, settleColumns, type ColumnDefResolver } from './column-reconcile';
import { assignAutomationLane } from './automation-assign';
import { canonicalClipPlayerId } from './lane-colors';
import { wouldExceedCap, type CapDef } from './cap';
import { isDeviceSlotId } from './device-slots';
import { isCanvasHiddenNode } from './hidden-card';
import { removeNodeBridgingFrom, setNodeParam, type BridgeResolveDef } from './mutate';
import {
  audioEdgeId,
  cablesOnInput,
  expandLegGroups,
  planAudioCommit,
  type AudioCommitPlan,
  type ChannelMode,
  type StereoDef,
} from './stereo-autowire';
import { planDropChoice, type DropChoice } from './stereo-drop-choice';
import { makeAdoptionGraph, validateEdge } from './validate-edge';
import { findRackSlotInArea, type RackRect } from '$lib/ui/rack-grid';
import { RECORDING_ELSEWHERE, recordingBlocksRemoval } from '$lib/graph/recording-lock';
import { canAddModule } from '$lib/doom/doom-gating';
import {
  PICTUREBOX_TYPE,
  pictureboxSpawnDecision,
  type PictureboxSpawnDecision,
} from '$lib/multiplayer/picturebox-limits';
import { SAMSLOOP_TYPE, samsloopSpawnDecision, type SamsloopSpawnDecision } from '$lib/multiplayer/samsloop-limits';
import { nextDefaultName } from '$lib/multiplayer/module-naming';

/** What an edit needs to know about a module type. The three-registry lookup
 *  (audio, video, meta) every caller already has satisfies it. */
export type RackEditDef = StereoDef & Partial<CapDef> & { undeletable?: boolean; domain?: ModuleNode['domain'] };
export type RackEditDefs = (type: string) => RackEditDef | undefined;

const live = (): RackGraph => patch as unknown as RackGraph;
const nodesOf = (rack: RackGraph): ModuleNode[] => Object.values(rack.nodes).filter((n): n is ModuleNode => !!n);
const edgesOf = (rack: RackGraph): Edge[] => Object.values(rack.edges).filter((e): e is Edge => !!e);
const stereoDefs =
  (rack: RackGraph, defs: RackEditDefs) =>
  (nodeId: string): StereoDef | undefined => {
    const n = rack.nodes[nodeId];
    return n ? defs(n.type) : undefined;
  };

// ──────────────────────────── lanes and sends ────────────────────────────

/** One mixer lane (`columns` 1..8) or send box (`sends` 1..2). */
export interface LaneRef {
  kind: 'columns' | 'sends';
  key: number;
}

interface LaneData {
  columns?: Record<string, string[]>;
  sends?: Record<string, string[]>;
  wcolDetached?: Record<string, string[]>;
}

/** The lane's key in the detached-cable sets: '1'..'8', or 's1'/'s2'. */
export const laneDetachKey = (lane: LaneRef): string => (lane.kind === 'columns' ? String(lane.key) : `s${lane.key}`);

/** The lane or send a module belongs to, or null. */
export function laneOfNode(node: ModuleNode | undefined): LaneRef | null {
  const d = node?.data as { channel?: unknown; sendSlot?: unknown } | undefined;
  if (typeof d?.channel === 'number') return { kind: 'columns', key: d.channel };
  if (typeof d?.sendSlot === 'number') return { kind: 'sends', key: d.sendSlot };
  return null;
}

/** The lane's modules, bottom first: the order the signal runs. The arrays live
 *  on the pinned mixer. */
export function laneOrder(rack: RackGraph, lane: LaneRef): string[] {
  const map = (rack.nodes[PINNED_MIXER_ID]?.data as LaneData | undefined)?.[lane.kind];
  return map?.[String(lane.key)] ?? [];
}

/** Write ONE lane's order, in place (lane-order.ts). */
export function setLaneOrder(rack: RackGraph, lane: LaneRef, ids: string[]): void {
  const mixer = rack.nodes[PINNED_MIXER_ID];
  if (!mixer) return;
  if (!mixer.data) mixer.data = {};
  const d = mixer.data as LaneData;
  if (!d[lane.kind]) d[lane.kind] = {};
  writeOrder(d[lane.kind]!, String(lane.key), ids);
}

/** Set or clear a module's lane, the membership truth the order arrays follow. */
export function setLaneMembership(rack: RackGraph, nodeId: string, lane: LaneRef | null): void {
  const node = rack.nodes[nodeId];
  if (!node) return;
  if (!node.data) node.data = {};
  const d = node.data as { channel?: number; sendSlot?: number };
  // Guard every delete with an existence check — a SyncedStore proxy THROWS on
  // `delete` of a missing key (deleteProperty trap returns false), which would
  // abort the whole drag transact (the drag-into-column "drop" was dead
  // because a free node has no sendSlot to delete).
  if (lane?.kind === 'columns') d.channel = lane.key;
  else if ('channel' in d) delete d.channel;
  if (lane?.kind === 'sends') d.sendSlot = lane.key;
  else if ('sendSlot' in d) delete d.sendSlot;
}

// A managed (`wcol-`) cable the player takes out must stay out. Its id goes in a
// per-lane set on the pinned mixer, which the reconciler respects, and a
// deliberate edit of that lane clears the set and hands the lane back.

/** The lane a managed cable belongs to, from whichever end is in one. */
export function managedEdgeDetachKey(rack: RackGraph, edge: Edge): string | null {
  for (const id of [edge.source.nodeId, edge.target.nodeId]) {
    const lane = laneOfNode(rack.nodes[id]);
    if (lane) return laneDetachKey(lane);
  }
  return null;
}

/** Record a managed cable as taken out by hand. */
export function markDetached(rack: RackGraph, edgeId: string, key: string): void {
  const mixer = rack.nodes[PINNED_MIXER_ID];
  if (!mixer) return;
  if (!mixer.data) mixer.data = {};
  const d = mixer.data as LaneData;
  if (!d.wcolDetached) d.wcolDetached = {};
  const cur = d.wcolDetached[key] ?? [];
  if (!cur.includes(edgeId)) d.wcolDetached[key] = [...cur, edgeId];
}

/** Hand a lane's cables back to the reconciler. */
export function clearDetached(rack: RackGraph, key: string): void {
  const d = rack.nodes[PINNED_MIXER_ID]?.data as LaneData | undefined;
  if (d?.wcolDetached && (d.wcolDetached[key]?.length ?? 0) > 0) d.wcolDetached[key] = [];
}

/** Write a lane's new order, and hand its cables back. */
export function writeLaneOrder(rack: RackGraph, lane: LaneRef, ids: string[]): void {
  setLaneOrder(rack, lane, ids);
  clearDetached(rack, laneDetachKey(lane));
}

/** Owner north-star "it just works": when the FIRST FX lands in a send box, a
 *  correctly-patched send loop is still SILENT (every ch{i}_send{n} defaults to
 *  0). Raise the send to a modest 0.5 on each channel that has a module, so the
 *  loop is audible. Only channels still at 0: never over a player's own setting.
 *  Writes the live rack. */
export function raiseSendsForFirstFx(slot: number): void {
  for (const ch of sendsToRaise(live(), slot)) setNodeParam(PINNED_MIXER_ID, `ch${ch}_send${slot}`, 0.5);
}

/** The channels (from 1) whose send that opens. */
export function sendsToRaise(rack: RackGraph, slot: number): number[] {
  const mixer = rack.nodes[PINNED_MIXER_ID];
  if (!mixer) return [];
  return Array.from({ length: COLUMN_COUNT }, (_, i) => i + 1).filter(
    (ch) => laneOrder(rack, { kind: 'columns', key: ch }).length > 0 && (mixer.params?.[`ch${ch}_send${slot}`] ?? 0) <= 0,
  );
}

// ──────────────────────────── add ────────────────────────────

/** Tile sizes and positions as this screen draws them. */
export interface RackGeometry {
  sizeOf(type: string): { w: number; h: number };
  /** Lane pitch and the y the stacks stand on. */
  pitch: number;
  anchorY: number;
  /** Where a module is on this screen: a layout can be one player's own. */
  positionOf(nodeId: string): { x: number; y: number } | null;
}

export type AddRefusal =
  | { reason: 'unknown' | 'owner-only' | 'cap' }
  | { reason: 'picturebox'; decision: Extract<PictureboxSpawnDecision, { ok: false }> }
  | { reason: 'samsloop'; decision: Extract<SamsloopSpawnDecision, { ok: false }> };

/** Why one more `type` may not be added, or null when it may. */
export function addRefusal(
  rack: RackGraph,
  type: string,
  def: { type?: string; maxInstances?: number } | undefined,
  who: { isRackOwner: boolean | undefined; userId: string | null },
): AddRefusal | null {
  if (!canAddModule(type, who.isRackOwner)) return { reason: 'owner-only' };
  if (def?.maxInstances !== undefined && wouldExceedCap(rack.nodes, { type, maxInstances: def.maxInstances })) {
    return { reason: 'cap' };
  }
  if (type === PICTUREBOX_TYPE) {
    const decision = pictureboxSpawnDecision(rack.nodes as never, who.userId);
    if (!decision.ok) return { reason: 'picturebox', decision };
  }
  if (type === SAMSLOOP_TYPE) {
    const decision = samsloopSpawnDecision(rack.nodes as never, who.userId);
    if (!decision.ok) return { reason: 'samsloop', decision };
  }
  return null;
}

/** The data every new module starts with: its own name, and who added it where
 *  a per-player limit counts that. */
export function newModuleData(rack: RackGraph, type: string, userId: string | null): Record<string, unknown> {
  const data: Record<string, unknown> = { name: nextDefaultName(rack.nodes as never, type) };
  if ((type === PICTUREBOX_TYPE || type === SAMSLOOP_TYPE) && userId) data.creatorId = userId;
  return data;
}

export const newModuleId = (type: string): string => `${type}-${crypto.randomUUID().slice(0, 8)}`;

/** Where a new `type` sits in a lane, flush on the modules below it. */
export function laneSlotPosition(
  rack: RackGraph,
  lane: LaneRef,
  type: string,
  geometry: Pick<RackGeometry, 'sizeOf' | 'pitch' | 'anchorY'>,
  gap?: number,
): { x: number; y: number } {
  const types = laneOrder(rack, lane).map((id) => rack.nodes[id]?.type ?? '');
  const at = gap === undefined ? types.length : gap;
  types.splice(at, 0, type);
  const sizes = types.map((t) => geometry.sizeOf(t));
  const flush = lane.kind === 'columns' ? columnFlushPositions : sendFlushPositions;
  return flush(lane.key, sizes.map((s) => s.h), sizes.map((s) => s.w), geometry.pitch, geometry.anchorY)[at]!;
}

/** Write a new module, and its place in a lane. `gap` counts from the bottom:
 *  0 is under everything; leave it out for the end of the lane. */
export function writeAdd(rack: RackGraph, node: ModuleNode, lane: LaneRef | null, gap?: number): void {
  rack.nodes[node.id] = node;
  if (!lane) return;
  const appended = insertBottom(laneOrder(rack, lane), node.id);
  // A structural edit of the lane re-manages its links → clear its detached set.
  writeLaneOrder(rack, lane, gap === undefined ? appended : reorder(appended, node.id, gap));
}

export interface AddEdit {
  kind: 'add';
  node: ModuleNode;
  lane: LaneRef | null;
  gap?: number;
  /** The lane as it was when this was planned. */
  seen: string[];
}

export interface AddRequest {
  type: string;
  who: { isRackOwner: boolean | undefined; userId: string | null };
  geometry: RackGeometry;
}

export type Planned<T, R> = { ok: true; edit: T } | { ok: false; refusal: R };

function newNode(rack: RackGraph, req: AddRequest, def: RackEditDef, position: { x: number; y: number }): ModuleNode {
  return {
    id: newModuleId(req.type),
    type: req.type,
    domain: def.domain ?? 'audio',
    position,
    params: {},
    data: newModuleData(rack, req.type, req.who.userId),
  };
}

/** Plan a new module in a lane or send, at its end or in a gap. */
export function planAddToLane(
  rack: RackGraph,
  req: AddRequest & { lane: LaneRef; gap?: number },
  defs: RackEditDefs,
): Planned<AddEdit, AddRefusal | { reason: 'no-mixer' }> {
  const def = defs(req.type);
  if (!def) return { ok: false, refusal: { reason: 'unknown' } };
  if (!rack.nodes[PINNED_MIXER_ID]) return { ok: false, refusal: { reason: 'no-mixer' } };
  const refusal = addRefusal(rack, req.type, def, req.who);
  if (refusal) return { ok: false, refusal };
  const seen = [...laneOrder(rack, req.lane)];
  const gap = req.gap === undefined ? undefined : Math.max(0, Math.min(seen.length, Math.trunc(req.gap)));
  const node = newNode(rack, req, def, laneSlotPosition(rack, req.lane, req.type, req.geometry, gap));
  node.data![req.lane.kind === 'columns' ? 'channel' : 'sendSlot'] = req.lane.key;
  return { ok: true, edit: { kind: 'add', node, lane: req.lane, ...(gap === undefined ? {} : { gap }), seen } };
}

/** The tiles a new one must not cover. A lane member is drawn in its lane
 *  whatever position it carries, so it is no obstacle outside it. */
function freeTiles(rack: RackGraph, geometry: RackGeometry): RackRect[] {
  const lanes = !!rack.nodes[PINNED_MIXER_ID];
  return nodesOf(rack)
    .filter((n) => n.type !== 'cadillac' && !isCanvasHiddenNode(n) && !(lanes && laneOfNode(n)))
    .map((n) => {
      const p = geometry.positionOf(n.id) ?? n.position;
      return { x: p.x, y: p.y, ...geometry.sizeOf(n.type) };
    });
}

/** Plan a new module in the video area: the first free slot, in reading order.
 *  A full area REFUSES. It never overlaps a module and never spills outside. */
export function planAddToVideo(
  rack: RackGraph,
  req: AddRequest,
  defs: RackEditDefs,
): Planned<AddEdit, AddRefusal | { reason: 'video-full' }> {
  const def = defs(req.type);
  if (!def) return { ok: false, refusal: { reason: 'unknown' } };
  const refusal = addRefusal(rack, req.type, def, req.who);
  if (refusal) return { ok: false, refusal };
  const at = findRackSlotInArea(req.geometry.sizeOf(req.type), freeTiles(rack, req.geometry), videoAreaBand(req.geometry.pitch));
  if (!at) return { ok: false, refusal: { reason: 'video-full' } };
  return { ok: true, edit: { kind: 'add', node: newNode(rack, req, def, at), lane: null, seen: [] } };
}

// ──────────────────────────── move ────────────────────────────

export interface MoveEdit {
  kind: 'move';
  nodeId: string;
  lane: LaneRef;
  order: string[];
  seen: string[];
}

/** Plan a move inside the module's own lane. `to` is its new place, counted
 *  from the bottom. A move that changes nothing is refused, so it can never
 *  clear a lane's detached cables or make an empty undo step. */
export function planMoveInLane(
  rack: RackGraph,
  nodeId: string,
  to: number,
): Planned<MoveEdit, { reason: 'missing' | 'no-lane' | 'same' }> {
  const node = rack.nodes[nodeId];
  if (!node) return { ok: false, refusal: { reason: 'missing' } };
  const lane = laneOfNode(node);
  if (!lane) return { ok: false, refusal: { reason: 'no-lane' } };
  const seen = [...laneOrder(rack, lane)];
  if (!seen.includes(nodeId)) return { ok: false, refusal: { reason: 'no-lane' } };
  const order = reorder(seen, nodeId, to);
  if (sameIds(order, seen)) return { ok: false, refusal: { reason: 'same' } };
  return { ok: true, edit: { kind: 'move', nodeId, lane, order, seen } };
}

const sameIds = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((id, i) => id === b[i]);

// ──────────────────────────── remove ────────────────────────────

export interface RemoveEdit {
  kind: 'remove';
  nodeId: string;
}

/** Somebody is recording a take on it: this person, or another one in the room. */
export type RecordingRefusal = 'recording' | 'recording-elsewhere';
export type RemoveRefusal = 'missing' | 'undeletable' | 'pinned' | RecordingRefusal;

/** The app's rule for a module that is recording (graph/recording-lock.ts). */
export function recordingRefusal(nodeId: string): RecordingRefusal | null {
  const why = recordingBlocksRemoval([nodeId]);
  return why === null ? null : why === RECORDING_ELSEWHERE ? 'recording-elsewhere' : 'recording';
}

/** Why a module may not be removed, or null when it may. */
export function removeRefusal(rack: RackGraph, nodeId: string, defs: RackEditDefs): RemoveRefusal | null {
  const node = rack.nodes[nodeId];
  if (!node) return 'missing';
  if (defs(node.type)?.undeletable) return 'undeletable';
  if (node.data?.pinned === true || isDeviceSlotId(nodeId)) return 'pinned';
  return recordingRefusal(nodeId);
}

export function planRemove(
  rack: RackGraph,
  nodeId: string,
  defs: RackEditDefs,
): Planned<RemoveEdit, { reason: RemoveRefusal }> {
  const reason = removeRefusal(rack, nodeId, defs);
  return reason ? { ok: false, refusal: { reason } } : { ok: true, edit: { kind: 'remove', nodeId } };
}

// ──────────────────────────── cables ────────────────────────────

export interface CableEnd {
  nodeId: string;
  portId: string;
}

export interface CableRequest {
  from: CableEnd;
  to: CableEnd;
  sourceType: CableType;
  targetType: CableType;
  /** Leave out to be asked when the two ends differ in width. */
  channelMode?: ChannelMode;
  /** The gesture started on the input, so the cable already there is the one
   *  being moved, and leaves as a whole. */
  rewire?: boolean;
}

const cableArgs = (rack: RackGraph, req: CableRequest, defs: RackEditDefs) => {
  const stereo = stereoDefs(rack, defs);
  return {
    fromNodeId: req.from.nodeId,
    fromPortId: req.from.portId,
    fromDef: stereo(req.from.nodeId),
    toNodeId: req.to.nodeId,
    toPortId: req.to.portId,
    toDef: stereo(req.to.nodeId),
    edges: rack.edges as Record<string, Edge>,
    sourceType: req.sourceType,
    targetType: req.targetType,
    liftedEdgeIds: req.rewire
      ? cablesOnInput(req.to.nodeId, req.to.portId, rack.edges as Record<string, Edge>, stereo)
      : undefined,
  };
};

/** The question to ask before patching, when one end is stereo and the other is
 *  not (owner, 2026-08-12), or null when there is nothing to ask. */
export function cableChoice(rack: RackGraph, req: CableRequest, defs: RackEditDefs): DropChoice | null {
  return req.channelMode === undefined ? planDropChoice(cableArgs(rack, req, defs)) : null;
}

/** The legs a patch writes and the cables it replaces. */
export function planCableLegs(rack: RackGraph, req: CableRequest, defs: RackEditDefs): AudioCommitPlan {
  return planAudioCommit({ ...cableArgs(rack, req, defs), channelMode: req.channelMode ?? 'both' });
}

/** Write a cable: the whole leg group at once, over whatever it replaces.
 *  Returns the legs that were new, for a trace. */
export function writeCable(rack: RackGraph, req: CableRequest, defs: RackEditDefs): string[] {
  const plan = planCableLegs(rack, req, defs);
  for (const id of plan.replaceEdgeIds) {
    if (rack.edges[id]) delete rack.edges[id];
  }
  const wrote: string[] = [];
  for (const leg of plan.legs) {
    if (rack.edges[leg.id]) continue;
    rack.edges[leg.id] = {
      id: leg.id,
      source: { nodeId: req.from.nodeId, portId: leg.fromPortId },
      target: { nodeId: req.to.nodeId, portId: leg.toPortId },
      sourceType: leg.sourceType,
      targetType: leg.targetType,
    };
    wrote.push(`${leg.channel[0]}:${leg.fromPortId}→${leg.toPortId}`);
  }
  return wrote;
}

export interface ConnectEdit {
  kind: 'connect';
  cable: CableRequest;
}

export type ConnectRefusal =
  | { reason: 'missing' }
  | { reason: 'exists'; edgeId: string }
  | { reason: 'refused'; why: string }
  | { reason: 'choose'; choice: DropChoice };

/** Plan one cable between two ports, by the same checks a hand-made one gets. */
export function planConnect(
  rack: RackGraph,
  req: Pick<CableRequest, 'from' | 'to' | 'channelMode' | 'rewire'>,
  defs: RackEditDefs,
): Planned<ConnectEdit, ConnectRefusal> {
  const srcNode = rack.nodes[req.from.nodeId];
  const dstNode = rack.nodes[req.to.nodeId];
  const srcDef = srcNode && defs(srcNode.type);
  const dstDef = dstNode && defs(dstNode.type);
  if (!srcDef || !dstDef) return { ok: false, refusal: { reason: 'missing' } };
  const sourceType: CableType = srcDef.outputs.find((p) => p.id === req.from.portId)?.type ?? 'audio';
  const targetType: CableType = dstDef.inputs.find((p) => p.id === req.to.portId)?.type ?? sourceType;
  const id = audioEdgeId(req.from.nodeId, req.from.portId, req.to.nodeId, req.to.portId);
  if (rack.edges[id]) return { ok: false, refusal: { reason: 'exists', edgeId: id } };
  const nodes = nodesOf(rack);
  const verdict = validateEdge(
    { id, source: req.from, target: req.to, sourceType, targetType },
    nodes,
    defs,
    makeAdoptionGraph(nodes, edgesOf(rack), defs),
  );
  if (!verdict.ok) return { ok: false, refusal: { reason: 'refused', why: verdict.reason ?? '' } };
  const cable: CableRequest = { ...req, sourceType, targetType };
  const choice = cableChoice(rack, cable, defs);
  if (choice) return { ok: false, refusal: { reason: 'choose', choice } };
  return { ok: true, edit: { kind: 'connect', cable } };
}

/** Take one leg out. A managed cable is marked so it stays out. */
export function unplugLeg(rack: RackGraph, edgeId: string): boolean {
  const edge = rack.edges[edgeId];
  if (!edge) return false;
  if (edgeId.startsWith(WCOL_EDGE_PREFIX)) {
    const key = managedEdgeDetachKey(rack, edge);
    if (key) markDetached(rack, edgeId, key);
  }
  delete rack.edges[edgeId];
  return true;
}

export interface UnplugEdit {
  kind: 'unplug';
  edgeIds: string[];
}

/** Plan unplugging cables. Each id is widened to its whole leg group: the pair
 *  is one cable to the eye, and half of one cannot be seen or grabbed. */
export function planUnplug(
  rack: RackGraph,
  edgeIds: readonly string[],
  defs: RackEditDefs,
): Planned<UnplugEdit, { reason: 'missing' }> {
  const present = edgeIds.filter((id) => rack.edges[id]);
  if (present.length === 0) return { ok: false, refusal: { reason: 'missing' } };
  return {
    ok: true,
    edit: { kind: 'unplug', edgeIds: expandLegGroups(present, rack.edges as Record<string, Edge>, stereoDefs(rack, defs)) },
  };
}

// ──────────────────────────── preview and apply ────────────────────────────

export type RackEdit = AddEdit | MoveEdit | RemoveEdit | ConnectEdit | UnplugEdit;

/** Put an edit into a rack. On the live store, inside a transact only. */
function writeRackEdit(rack: RackGraph, edit: RackEdit, defs: RackEditDefs): void {
  switch (edit.kind) {
    case 'add':
      writeAdd(rack, edit.node, edit.lane, edit.gap);
      return;
    case 'move':
      writeLaneOrder(rack, edit.lane, edit.order);
      return;
    case 'remove':
      removeNodeBridgingFrom(rack, edit.nodeId, defs as unknown as BridgeResolveDef);
      return;
    case 'connect':
      writeCable(rack, edit.cable, defs);
      return;
    case 'unplug':
      for (const id of edit.edgeIds) unplugLeg(rack, id);
      return;
  }
}

/** Is what the edit was planned from still true? */
function stillTrue(rack: RackGraph, edit: RackEdit, defs: RackEditDefs): boolean {
  switch (edit.kind) {
    case 'add': {
      const def = defs(edit.node.type);
      if (!def || rack.nodes[edit.node.id]) return false;
      if (def.maxInstances !== undefined && wouldExceedCap(rack.nodes, { type: edit.node.type, maxInstances: def.maxInstances })) return false;
      return !edit.lane || (!!rack.nodes[PINNED_MIXER_ID] && sameIds(laneOrder(rack, edit.lane), edit.seen));
    }
    case 'move':
      return !!rack.nodes[edit.nodeId] && sameIds(laneOrder(rack, edit.lane), edit.seen);
    case 'remove':
      return removeRefusal(rack, edit.nodeId, defs) === null;
    case 'connect':
      return planConnect(rack, { ...edit.cable, channelMode: edit.cable.channelMode ?? 'both' }, defs).ok;
    case 'unplug':
      return edit.edgeIds.every((id) => !!rack.edges[id]);
  }
}

/** Run `write` as one undo step of its own: not joined to whatever came just
 *  before it, nor to what comes next. */
export function asOneUndoStep(write: () => void): void {
  undoManager.stopCapturing();
  ydoc.transact(write, LOCAL_ORIGIN);
  undoManager.stopCapturing();
}

/** Call it before an edit; what it returns, called after, reads the rack back and
 *  says whether the edit is there. */
export function rackEditCheck(rack: RackGraph, edit: RackEdit, defs: RackEditDefs): () => boolean {
  const cable = edit.kind === 'connect' ? planCableLegs(rack, edit.cable, defs) : null;
  return () => {
    switch (edit.kind) {
      case 'add':
        return !!rack.nodes[edit.node.id] && (!edit.lane || laneOrder(rack, edit.lane).includes(edit.node.id));
      case 'move':
        return sameIds(laneOrder(rack, edit.lane), edit.order);
      case 'remove':
        return !rack.nodes[edit.nodeId];
      case 'connect': {
        const kept = new Set(cable!.legs.map((l) => l.id));
        return cable!.legs.every((l) => !!rack.edges[l.id]) && cable!.replaceEdgeIds.every((id) => kept.has(id) || !rack.edges[id]);
      }
      case 'unplug':
        return edit.edgeIds.every((id) => !rack.edges[id]);
    }
  };
}

/**
 * Do a planned edit to the live rack, as one undo step. False when the rack has
 * changed under the plan (another player, or an undo): nothing is written, and
 * the caller plans again.
 */
export function applyRackEdit(edit: RackEdit, defs: RackEditDefs): boolean {
  if (!stillTrue(live(), edit, defs)) return false;
  asOneUndoStep(() => {
    const firstFx = edit.kind === 'add' && edit.lane?.kind === 'sends' && laneOrder(live(), edit.lane).length === 0;
    writeRackEdit(live(), edit, defs);
    if (edit.kind !== 'add' || !edit.lane) return;
    if (edit.lane.kind === 'columns') joinLaneAutomation(edit.node.id, edit.lane.key);
    else if (firstFx) raiseSendsForFirstFx(edit.lane.key);
  });
  return true;
}

/** A lane's module also answers to that lane's automation. Writes the live rack. */
export function joinLaneAutomation(nodeId: string, channel: number): void {
  const clip = canonicalClipPlayerId(live().nodes as never);
  if (clip) assignAutomationLane(clip, nodeId, channel - 1);
}

export interface RackEditPreview {
  /** The rack as it is, and as it would be: plain copies, cables settled. */
  before: RackGraph;
  after: RackGraph;
  added: Edge[];
  removed: Edge[];
}

/** The rack before and after an edit, without making it. Nothing is written to
 *  the live rack, and nothing in the result points into it. */
export function previewRackEdit(rack: RackGraph, edit: RackEdit, defs: RackEditDefs): RackEditPreview {
  const resolve = defs as unknown as ColumnDefResolver;
  const before = copyRack(rack);
  settleColumns(before, resolve);
  const after = copyRack(before);
  writeRackEdit(after, edit.kind === 'add' ? { ...edit, node: structuredClone(edit.node) } : edit, defs);
  settleColumns(after, resolve);
  return {
    before,
    after,
    added: edgesOf(after).filter((e) => !before.edges[e.id]),
    removed: edgesOf(before).filter((e) => !after.edges[e.id]),
  };
}
