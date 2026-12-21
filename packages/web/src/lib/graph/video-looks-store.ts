// VIDEO LOOKS — the store-aware half.
//
// `video-looks.ts` is the pure model (what a look is, how one is captured and
// applied). This file is where that meets the live patch: which modules are in
// the purple video area right now, the transactions, the undo scope, and the
// one function the clip engine calls to bring a look back.
//
// ── WHO WRITES WHAT, AND UNDER WHICH ORIGIN ────────────────────────────────
//
//  save / paste / clear → the clip player's own undo scope (`clipUndoTransact`,
//      the same stack the card's ↶ button and a clip paste use). They change
//      CONTENT, so they can be undone.
//  recall               → `VIDEO_LOOK_RECALL_ORIGIN`, which NO undo manager
//      tracks. Launching a look is a performance gesture, like launching a
//      clip: ↶ must not silently un-launch the picture, and Cmd-Z must not
//      replay forty knob moves it never made.
//
// ── "IN THE VIDEO AREA" IS DECIDED ONCE, AT SAVE TIME ──────────────────────
//
// The purple area has no membership list: a module is in it because of where
// it sits. So a save asks "whose top-left corner is inside the band right
// now?", and the look then remembers those modules BY ID. A recall never looks
// at positions — it goes by the ids in the look — so it does the same thing on
// every browser in a room, whatever each one's layout.

import { patch, ydoc } from '$lib/graph/store';
import { getModuleDef } from '$lib/audio/module-registry';
import { getVideoModuleDef } from '$lib/video/module-registry';
import { clipUndoTransact } from '$lib/control/clip-undo';
import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
import {
  clearVideoQueued,
  markVideoApplied,
  rawVideoLook,
  readVideoPlaying,
  readVideoQueued,
  videoCellState,
  videoLookKey,
  type VideoCellState,
} from '$lib/audio/modules/clip-video';
import { columnPitch, videoAreaBand } from './channel-columns';
import { isCanvasHiddenNode } from './hidden-card';
import { applyLookMaps, captureLookMaps, isLookController } from './video-looks-maps';
import {
  applyLook,
  captureLook,
  coerceVideoLook,
  collectHandleIds,
  collectLookFileRefs,
  isVideoLookShape,
  lookCapturesType,
  lookStatus,
  plainClone,
  poolSubsetFor,
  unreferencedPoolKeys,
  type LookFileRef,
  type LookNodeLike,
  type VideoLook,
  type VideoLookPool,
} from './video-looks';
import type { ModuleType } from './types';

/** The transaction origin of a look recall. Deliberately tracked by NO undo
 *  manager (see the header). Exported so a test can tell a recall apart. */
export const VIDEO_LOOK_RECALL_ORIGIN = Symbol('video-look-recall');

// ───────────────────────────── which modules ─────────────────────────────

type PositionSource = (nodeId: string) => { x: number; y: number } | null;
let positionSource: PositionSource | null = null;

/**
 * Let the canvas say where a module is ON THIS SCREEN. In a room, a module's
 * position can be a per-person override, and "in the video area" has to mean
 * what the person pressing save can see. With no source registered (tests, a
 * headless rack) the shared `node.position` is used.
 */
export function setVideoLookPositionSource(source: PositionSource | null): void {
  positionSource = source;
}

function positionOf(nodeId: string): { x: number; y: number } | null {
  const viaCanvas = positionSource?.(nodeId);
  if (viaCanvas) return viaCanvas;
  const p = patch.nodes[nodeId]?.position;
  return p && Number.isFinite(p.x) && Number.isFinite(p.y) ? { x: p.x, y: p.y } : null;
}

/** The ids of the modules a save would capture right now: every module whose
 *  top-left corner is inside the purple band, minus the types a look never
 *  holds and minus the clip player itself. In a stable (id-sorted) order.
 *
 *  ⚠ A MODULE WITH NO CARD ON THE CANVAS IS NEVER "IN THE AREA". The pinned
 *  always-on modules (the mixer, the clock, the built-in clip player) and the
 *  headless ones still carry a stored position, and nothing guarantees it is
 *  outside the band. You cannot see them there, so a look must not take them. */
export function videoAreaModuleIds(clipNodeId?: string): string[] {
  const b = videoAreaBand(columnPitch());
  const out: string[] = [];
  for (const id of Object.keys(patch.nodes)) {
    if (id === clipNodeId) continue;
    const n = patch.nodes[id];
    if (!n || !lookCapturesType(String(n.type), n.domain)) continue;
    if (isCanvasHiddenNode(n as never)) continue;
    const p = positionOf(id);
    if (!p) continue;
    if (p.x >= b.x0 && p.x < b.x1 && p.y >= b.y0 && p.y < b.y1) out.push(id);
  }
  return out.sort();
}

/** A module type's declared knob defaults (audio or video registry). Built
 *  once per def: the launcher asks for them on every repaint of the purple
 *  column, for every module of the look that is on. */
const defaultsByDef = new WeakMap<object, Record<string, number>>();
function paramDefaultsFor(type: string): Record<string, number> | undefined {
  const def = getVideoModuleDef(type as ModuleType) ?? getModuleDef(type as ModuleType);
  if (!def) return undefined;
  let out = defaultsByDef.get(def);
  if (!out) {
    out = {};
    for (const p of def.params) {
      if (typeof p.defaultValue === 'number' && Number.isFinite(p.defaultValue)) out[p.id] = p.defaultValue;
    }
    defaultsByDef.set(def, out);
  }
  return out;
}

function newLookId(): string {
  try {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  } catch {
    return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  }
}

function clipData(clipNodeId: string): ClipPlayerData | undefined {
  return patch.nodes[clipNodeId]?.data as ClipPlayerData | undefined;
}

function liveNode(id: string): LookNodeLike | undefined {
  return patch.nodes[id] as unknown as LookNodeLike | undefined;
}

/** The ids of the controllers whose mappings a look records (the Electra
 *  Control and every Control Surface). */
export function videoLookControllerIds(): string[] {
  const out: string[] = [];
  for (const id of Object.keys(patch.nodes)) {
    const n = patch.nodes[id];
    if (n && isLookController(String(n.type))) out.push(id);
  }
  return out.sort();
}

function liveControllers(): LookNodeLike[] {
  return videoLookControllerIds()
    .map((id) => liveNode(id))
    .filter((n): n is LookNodeLike => !!n);
}

const hasLiveNode = (id: string): boolean => !!patch.nodes[id];

/** The containers are made at the clip engine's load seam. This is the
 *  fallback for a save that lands before the engine ever ran. */
function ensureContainers(d: ClipPlayerData): void {
  if (!d.videoLooks || typeof d.videoLooks !== 'object') d.videoLooks = {};
  if (!d.videoMedia || typeof d.videoMedia !== 'object') d.videoMedia = {};
}

function prunePool(d: ClipPlayerData): void {
  for (const k of unreferencedPoolKeys(d.videoLooks, d.videoMedia)) delete d.videoMedia![k];
}

// ───────────────────────────── save / copy / paste / clear ─────────────────────────────

/**
 * SAVE VIDEO STATE: capture every module in the video area into the look on
 * `slot`, replacing what the cell held. Because what is on screen now IS what
 * was just saved, the cell becomes the look that is on.
 *
 * Returns how many modules the look holds, or null when nothing was written
 * (no such clip player, or not a scene slot).
 */
export function saveVideoLook(clipNodeId: string, slot: number): { modules: number } | null {
  const key = videoLookKey(slot);
  const target = patch.nodes[clipNodeId];
  if (key === null || !target) return null;
  const ids = videoAreaModuleIds(clipNodeId);
  let count = 0;
  clipUndoTransact(clipNodeId, () => {
    if (!target.data) target.data = {};
    const d = target.data as ClipPlayerData;
    ensureContainers(d);
    const nodes = ids.map((id) => liveNode(id)).filter((n): n is LookNodeLike => !!n);
    const { look, poolAdds } = captureLook(nodes, {
      id: newLookId(),
      paramDefaults: paramDefaultsFor,
      pool: d.videoMedia,
    });
    // CONTROLLER MAPPINGS that point at the look's modules ride along (see
    // video-looks-maps.ts). Always recorded, even when there are none: that is
    // what lets a recall remove a mapping made later, in another scene.
    look.maps = captureLookMaps(liveControllers(), new Set(Object.keys(look.modules)));
    for (const k of Object.keys(poolAdds)) d.videoMedia![k] = poolAdds[k]!;
    d.videoLooks![key] = look;
    prunePool(d);
    d.videoPlaying = Math.trunc(slot);
    clearVideoQueued(d);
    count = Object.keys(look.modules).length;
  });
  return { modules: count };
}

/** What a COPY puts on the clipboard: the look plus the pool entries it points
 *  at, so a paste still works after the source cell was cleared. */
export interface CopiedVideoLook {
  look: VideoLook;
  media: VideoLookPool;
}

/** Read the look on `slot` for the clipboard, or null when the cell is empty. */
export function copyVideoLook(clipNodeId: string, slot: number): CopiedVideoLook | null {
  const d = clipData(clipNodeId);
  const look = coerceVideoLook(rawVideoLook(d, slot));
  if (!look) return null;
  return { look, media: poolSubsetFor(look, d?.videoMedia) };
}

/**
 * PASTE a copied look into the cell on `slot`. The modules are NOT touched: a
 * paste changes what the cell holds, and launching the cell is what puts a
 * look on screen. The pasted look gets its own id.
 */
export function pasteVideoLook(clipNodeId: string, slot: number, copied: CopiedVideoLook): boolean {
  const key = videoLookKey(slot);
  const target = patch.nodes[clipNodeId];
  if (key === null || !target) return false;
  clipUndoTransact(clipNodeId, () => {
    if (!target.data) target.data = {};
    const d = target.data as ClipPlayerData;
    ensureContainers(d);
    for (const k of Object.keys(copied.media)) {
      if (d.videoMedia![k] === undefined) d.videoMedia![k] = copied.media[k]!;
    }
    d.videoLooks![key] = { ...plainClone(copied.look), id: newLookId() };
    prunePool(d);
  });
  return true;
}

/** CLEAR the cell on `slot`. The modules are not touched. */
export function clearVideoLook(clipNodeId: string, slot: number): boolean {
  const key = videoLookKey(slot);
  const target = patch.nodes[clipNodeId];
  const d = target?.data as ClipPlayerData | undefined;
  if (key === null || !target || !d?.videoLooks || !(key in d.videoLooks)) return false;
  clipUndoTransact(clipNodeId, () => {
    delete d.videoLooks![key];
    if (readVideoPlaying(d) === Math.trunc(slot)) d.videoPlaying = null;
    if (readVideoQueued(d) === Math.trunc(slot)) clearVideoQueued(d);
    prunePool(d);
  });
  return true;
}

// ───────────────────────────── recall ─────────────────────────────

/**
 * BRING THE LOOK ON `slot` BACK: write its saved state into the live modules,
 * mark it as the look that is on, and drop it from the queue — all in ONE
 * transaction, so no browser ever sees half a look.
 *
 * Safe to call from two browsers at once: every write is a key set on an
 * object (see rule 2 in video-looks.ts), and both write the same values.
 *
 * Returns false when the slot holds no look (the queue is cleared anyway, so a
 * stale entry cannot sit there forever).
 */
export function recallVideoLook(clipNodeId: string, slot: number): boolean {
  const target = patch.nodes[clipNodeId];
  if (!target) return false;
  let applied = false;
  ydoc.transact(() => {
    if (!target.data) target.data = {};
    const d = target.data as ClipPlayerData;
    const look = coerceVideoLook(rawVideoLook(d, slot));
    if (!look) {
      clearVideoQueued(d);
      return;
    }
    applyLook(look, liveNode, d.videoMedia, { paramDefaults: paramDefaultsFor });
    applyLookMaps(look.maps, liveControllers(), new Set(Object.keys(look.modules)), hasLiveNode);
    markVideoApplied(d, slot);
    applied = true;
  }, VIDEO_LOOK_RECALL_ORIGIN);
  return applied;
}

/**
 * Bring on whichever look is waiting in the queue, right now. For the one case
 * where nothing else will: the clip engine consumes the queue, and before
 * sound is switched on there is no engine. Returns true when a look came on.
 */
export function recallQueuedVideoLook(clipNodeId: string): boolean {
  const slot = readVideoQueued(clipData(clipNodeId));
  if (slot === null) return false;
  return recallVideoLook(clipNodeId, slot);
}

// ───────────────────────────── media a look still needs ─────────────────────────────

/** Every clip player's saved looks. A rack normally has one; a second player
 *  dropped on the canvas keeps its own looks, and they count too. */
function allSavedLooks(): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const id of Object.keys(patch.nodes)) {
    const n = patch.nodes[id];
    if (!n || n.type !== 'clipplayer') continue;
    const looks = (n.data as ClipPlayerData | undefined)?.videoLooks;
    if (looks && typeof looks === 'object') out.push(looks);
  }
  return out;
}

/**
 * Does any saved look still name the local video file `handleId`?
 *
 * ⚠ THIS IS WHAT STANDS BETWEEN A LOOK AND ITS FILE BEING DELETED. Picking a
 * new file into a video module drops the old file's bytes from this browser's
 * store so they do not pile up. With looks, "old" is not "unused": scene 1's
 * look may want exactly that file back. Every place that drops a replaced
 * file asks this first.
 */
export function videoFileHeldByLook(handleId: string): boolean {
  if (!handleId) return false;
  for (const looks of allSavedLooks()) {
    if (collectHandleIds(looks).has(handleId)) return true;
  }
  return false;
}

/**
 * May the bytes of a video file that was just REPLACED in a module be dropped
 * from this browser's store? Only when the id really changed and no saved look
 * still names the old one. The one question every drop site asks
 * (node-varispeed.svelte.ts, node-video-source.svelte.ts,
 * node-toybox-layer-video.svelte.ts) — video-looks-media.test.ts lists them.
 */
export function mayDropReplacedVideoFile(
  prevId: string | null | undefined,
  nextId: string | null | undefined,
): prevId is string {
  if (!prevId || prevId === nextId) return false;
  return !videoFileHeldByLook(prevId);
}

/** Every local video file the saved looks name, once each. What a rack export
 *  walks to carry a file that only a look still uses. */
export function videoLookFileRefs(): LookFileRef[] {
  const seen = new Set<string>();
  const out: LookFileRef[] = [];
  for (const looks of allSavedLooks()) {
    for (const ref of collectLookFileRefs(looks)) {
      if (seen.has(ref.handleId)) continue;
      seen.add(ref.handleId);
      out.push(ref);
    }
  }
  return out;
}

// ───────────────────────────── what a cell shows ─────────────────────────────

/** Everything the purple cell on one scene row paints. */
export interface VideoCellView {
  slot: number;
  state: VideoCellState;
  /** Modules in the look (0 for an empty cell). */
  modules: number;
  /** Modules in the look that no longer exist. */
  missing: number;
  /** The look is on AND something in the video area was changed since. */
  changed: boolean;
}

/** Project the purple cell on `slot`. READS the live modules the look names,
 *  so a reactive caller must depend on those modules' versions (see
 *  `videoLookModuleIds`). */
export function videoCellView(clipNodeId: string, slot: number): VideoCellView {
  const d = clipData(clipNodeId);
  const state = videoCellState(d, slot);
  if (state === 'empty') return { slot, state, modules: 0, missing: 0, changed: false };
  // ⚠ THE STORED LOOK IS READ IN PLACE, NOT CLONED. This runs for every cell
  // on every change to a module in the video area — a knob drag is sixty of
  // those a second — and a look can be tens of kilobytes. `lookStatus` only
  // reads, so the live proxy is as good as a copy and costs no allocation.
  // The deep compare is also skipped unless this is the look that is ON: the
  // "changed" dot is the only thing that needs it.
  const raw = rawVideoLook(d, slot);
  if (!isVideoLookShape(raw)) return { slot, state: 'empty', modules: 0, missing: 0, changed: false };
  const st = lookStatus(raw, liveNode, d?.videoMedia, {
    compare: state === 'active',
    paramDefaults: paramDefaultsFor,
  });
  // A remapped controller knob is a change to the look too.
  const mapsDiffer =
    state === 'active' &&
    !st.differs &&
    applyLookMaps(raw.maps, liveControllers(), new Set(Object.keys(raw.modules)), hasLiveNode, { dryRun: true }) > 0;
  return {
    slot,
    state,
    modules: st.total,
    missing: st.missing,
    changed: state === 'active' && (st.differs || mapsDiffer),
  };
}

/** The module ids the look on `slot` names. */
export function videoLookModuleIds(clipNodeId: string, slot: number): string[] {
  const raw = rawVideoLook(clipData(clipNodeId), slot) as { modules?: Record<string, unknown> } | undefined;
  return raw?.modules ? Object.keys(raw.modules) : [];
}

/** The ids a reactive view has to watch to know when the "changed" dot of the
 *  look on `slot` moves: the modules the look names, plus the controllers
 *  whose mappings it records. */
export function videoLookWatchIds(clipNodeId: string, slot: number): string[] {
  const ids = videoLookModuleIds(clipNodeId, slot);
  return ids.length > 0 ? [...ids, ...videoLookControllerIds()] : ids;
}
