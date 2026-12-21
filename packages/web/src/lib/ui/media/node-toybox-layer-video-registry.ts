// NODE-OWNED TOYBOX LAYER VIDEOS — the controller that makes a TOYBOX video
// layer's local file come back after a reload, and lets a saved video look
// swap which file a layer plays.
//
// ── WHAT WAS MISSING ────────────────────────────────────────────────────────
//
// A file picked into a TOYBOX video layer became an object URL on a node-owned
// <video> (`./node-media-registry`, #1589) and nothing else. Only the FILENAME
// rode the Y.Doc. So:
//
//   * a reload brought the name back with no bytes — the layer went dark and
//     the console said "not loaded in this session";
//   * a video look (#2460) captured the name only, so bringing a scene back
//     could not change which file a layer played.
//
// Owner ruling 2026-12-20 (video scene clips design, question 8): "Store Toybox
// layer video files the way other video modules store theirs, so they survive a
// reload and looks can swap them."
//
// ── THE MECHANISM IS THE ONE VIDEOBOX AND VIDEOVARISPEED ALREADY USE ────────
//
// The bytes go into this browser's video file store
// (`$lib/video/video-file-store`, IndexedDB) under a fresh id, and that id is
// written beside the name on the layer: `layers[i].videoMeta.handleId`. It is
// the same store and the same `handleId` key VIDEOBOX's and VIDEOVARISPEED's
// `fileMeta` carry, so everything #2460 built around that key works for TOYBOX
// with no change: a look captures the id with the rest of the layer, the
// delete guard (`mayDropReplacedVideoFile`) keeps a file a look still names,
// and the rack .zip carries a file only a look uses.
//
// ⚠ THE RECORD IS THE BLOB RECORD (`putVideoFileBlob`), NOT A FILE SYSTEM
// HANDLE. That is the record the asset picker writes for VIDEOVARISPEED and the
// rack .zip loader writes for both modules. A `FileSystemFileHandle` (what
// VIDEOBOX's own picker stores on Chromium) needs a click to re-grant read
// permission after a reload, and TOYBOX has no such control — so with a handle
// the file would not come back on its own and a look could not swap it in until
// someone clicked. The console's picker is a plain `<input type=file>`, which
// cannot produce a handle anyway. The cost is a copy of the bytes in this
// browser's storage, dropped again when the file is replaced and no saved look
// (and no other module) still names it.
//
// ── OWNERSHIP ───────────────────────────────────────────────────────────────
//
// One entry per TOYBOX node, created by `sync(nodes, engine)` from Canvas's
// graph effect and dropped by the same `sweep(liveIds)` row that retires
// `nodeMedia`. It owns, on GRAPH lifetime with no console mounted anywhere:
//
//   * the RESTORE: every layer whose doc names a stored file this element does
//     not hold is loaded from the store — on reload, on a look recall, on a
//     peer's write, on a rack load;
//   * the USER PICK (`load`), which the console (and its preset import) only
//     forwards — one seam, so a second surface is a call rather than a copy;
//   * the engine ATTACH for what it loads, and the re-attach when the engine
//     node is rebuilt.
//
// The console keeps the CAMERA and the patched-feed release, both of which are
// gestures on a layer the user is looking at.
//
// ⚠ A FILE THIS BROWSER DOES NOT HAVE IS NOT AN ERROR. A rack-mate who never
// picked it, a browser with no IndexedDB, a rack from another machine: the read
// comes back empty, the id is latched so it is not re-read on every graph tick,
// and the layer keeps whatever it already had — exactly VIDEOBOX's behaviour
// for a handle its browser never held. The console already says "not loaded in
// this session" for that state.
//
// ⚠ NOTHING HERE REVOKES, DETACHES OR STOPS. The element, its object URL and
// any camera stream belong to `nodeMedia` and are freed by ITS graph-keyed
// sweep. Disposing an entry only cancels a pending attach retry.
//
// HASH TRANSPARENCY: `lib/ui/**`, not `lib/video/**` (hashed wholesale for the
// WebGL attest). It reaches the engine only through the module's existing
// `attachLayerVideo` extras.
//
// TESTABILITY: the web package's vitest runs in `environment: 'node'`, so the
// doc, the store, the media registry, the element, the engine and the clock are
// all injected. `nodeToyboxLayerVideo` (./node-toybox-layer-video.svelte.ts) is
// the real binding.

import type { ModuleNode } from '$lib/graph/types';
import { LAYER_COUNT } from '$lib/video/toybox-content';

/** The module type this registry owns an entry for. */
export const TOYBOX_LAYER_VIDEO_TYPE = 'toybox';

/** The `nodeMedia` slot for layer `i`'s element. The console uses the SAME key
 *  for its camera path — two spellings would give a layer two elements. */
export function toyboxLayerVideoSlot(i: number): string {
  return `layer-video-${i}`;
}

/** Attach retry while the engine has not materialized the node. Mirrors the
 *  console's own retry (100 ms × 50). */
export const ATTACH_RETRY_MS = 100;
export const ATTACH_RETRY_ATTEMPTS = 50;

/** What one layer asks for. */
export interface LayerVideoWant {
  /** The stored-file id the layer should be playing, or null when the layer is
   *  not a file-backed video layer or names no stored file. */
  handleId: string | null;
}

const NO_WANT: LayerVideoWant = { handleId: null };

/** The stored-file id a layer's `videoMeta` names, whatever its kind/source. */
export function layerStoredFileId(layer: unknown): string | null {
  if (!layer || typeof layer !== 'object') return null;
  const meta = (layer as { videoMeta?: unknown }).videoMeta;
  if (!meta || typeof meta !== 'object') return null;
  const id = (meta as { handleId?: unknown }).handleId;
  return typeof id === 'string' && id.length > 0 ? id : null;
}

/**
 * Which stored file each layer of a TOYBOX node's data wants played. PURE.
 *
 * Only a VIDEO layer on the FILE source (absent = 'file', the #603 default)
 * wants one: a patched feed, the camera and every other kind play no local
 * file, so the registry leaves their element alone.
 *
 * ⚠ INDEX LOOPS ONLY. `data` is the live SyncedStore proxy in the app, and a
 * live array's iterator hands out raw Yjs children (see video-looks.ts rule 2).
 */
export function layerVideoWants(data: unknown): LayerVideoWant[] {
  const layers = data && typeof data === 'object' ? (data as { layers?: unknown }).layers : undefined;
  const out: LayerVideoWant[] = [];
  for (let i = 0; i < LAYER_COUNT; i++) {
    const layer = Array.isArray(layers) ? (layers[i] as Record<string, unknown> | undefined) : undefined;
    if (!layer || typeof layer !== 'object' || layer.kind !== 'video') {
      out.push(NO_WANT);
      continue;
    }
    const source = typeof layer.videoSource === 'string' ? layer.videoSource : 'file';
    out.push(source === 'file' ? { handleId: layerStoredFileId(layer) } : NO_WANT);
  }
  return out;
}

// Injected seams

/** The module's own extras surface — `ToyboxHandleExtras.attachLayerVideo`. */
export interface ToyboxLayerVideoExtras {
  attachLayerVideo(i: number, el: unknown): void;
}

export interface ToyboxLayerVideoEngine {
  /** `videoEngine.read(nodeId, 'extras')`, or null before the node exists. */
  extras(nodeId: string): ToyboxLayerVideoExtras | null;
}

export interface ToyboxLayerVideoDoc {
  /** Per-layer wants, or null when the node is gone. */
  wants(nodeId: string): LayerVideoWant[] | null;
  /** The stored-file id layer `i` names right now, whatever its source. */
  storedId(nodeId: string, layer: number): string | null;
  /** A pick landed: record the name + stored id and select the 'file' source,
   *  in ONE write (`setLayerVideoFile`). */
  writeFile(nodeId: string, layer: number, name: string, handleId: string | null): void;
  /** Storing failed: drop the id, but only while the layer still names it. */
  clearHandle(nodeId: string, layer: number, handleId: string): void;
}

export interface ToyboxLayerVideoStore {
  newId(): string;
  /** Store the bytes. Resolves true only when they can be read back. */
  put(id: string, file: File, name: string): Promise<boolean>;
  /** The stored file, or null when this browser does not have it (or may not
   *  read it without a click). Never a reason to show an error. */
  read(id: string): Promise<File | null>;
  /** `prevId` was replaced by `nextId` in a layer: drop its bytes when nothing
   *  (no saved look, no other module) still names it. */
  dropReplaced(prevId: string, nextId: string): void;
}

export interface ToyboxLayerVideoMedia<E> {
  /** Create-or-get layer `i`'s PARKED element (the console's init stamp). */
  ensure(nodeId: string, layer: number): E;
  peek(nodeId: string, layer: number): E | null;
  objectUrl(nodeId: string, layer: number): string | null;
  hasStream(nodeId: string, layer: number): boolean;
  /** Hand a new URL to the registry, which revokes the previous one. */
  setObjectUrl(nodeId: string, layer: number, url: string, name: string): void;
  /** Stop and drop a camera stream on the slot (a file replaces it). */
  clearStream(nodeId: string, layer: number): void;
}

export interface ToyboxLayerVideoClock {
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
}

export interface ToyboxLayerVideoDeps<E> {
  doc: ToyboxLayerVideoDoc;
  store: ToyboxLayerVideoStore;
  media: ToyboxLayerVideoMedia<E>;
  /** Point the element at `url` and start it (clears any srcObject; a refused
   *  play() is not an error — the element is muted and looping). */
  play(el: E, url: string): void;
  createObjectUrl(file: File): string;
  clock: ToyboxLayerVideoClock;
  /** A layer's local bytes changed — the console's "is it loaded?" read. */
  onChange?(nodeId: string): void;
}

/** Inspection row for unit tests and the e2e probe. */
export interface ToyboxLayerVideoRow {
  nodeId: string;
  layer: number;
  /** The stored-file id whose bytes the element holds (null: none, or a pick
   *  whose bytes were not stored). */
  heldId: string | null;
  /** A restore read in flight. */
  readingId: string | null;
  /** The last id this browser could not read (latched until the doc moves). */
  missingId: string | null;
}

export interface NodeToyboxLayerVideoRegistry {
  /** Reconcile against the graph: create an entry per TOYBOX node, restore
   *  what each layer names, re-attach after an engine rebuild, drop entries
   *  whose node left. Cheap when nothing moved — runs on every graph change. */
  sync(nodes: readonly Pick<ModuleNode, 'id' | 'type'>[], engine: ToyboxLayerVideoEngine | null): void;
  /** A user picked `file` into `layer` (or a preset import brought one). Plays
   *  it at once, records it on the layer and stores its bytes. */
  load(nodeId: string, layer: number, file: File): { delivered: boolean };
  has(nodeId: string): boolean;
  /**
   * Does layer `i`'s element play the stored file its doc names?
   *   * `null` — the layer names no stored file (not a file video layer, an
   *     older rack, a pick whose bytes were not stored): this registry has no
   *     opinion, and the caller's own "is anything loaded?" read stands;
   *   * `true` — it plays exactly that file;
   *   * `false` — it plays something else or nothing: a read still in flight,
   *     or a file this browser does not have (a rack-mate's look). The console
   *     then says "not loaded in this session" and its export refuses, rather
   *     than claim — or export under the new name — the file it had before.
   */
  holdsNamedFile(nodeId: string, layer: number): boolean | null;
  disposeNode(nodeId: string): void;
  sweep(liveIds: Iterable<string>): void;
  snapshot(): ToyboxLayerVideoRow[];
}

interface LayerState {
  heldId: string | null;
  /** The object URL this registry gave the element — compared against the
   *  media registry so a camera or a release in the console is noticed. */
  heldUrl: string | null;
  readingId: string | null;
  missingId: string | null;
  /** The id the doc named on the last pass. A change clears `missingId`, so a
   *  missing file is tried again once per change, never once per tick. */
  lastWant: string | null;
}

interface NodeState {
  nodeId: string;
  layers: LayerState[];
  /** The extras object the layers were last attached to. A different one
   *  means the engine rebuilt the node, so every local layer re-attaches. */
  attachedTo: ToyboxLayerVideoExtras | null;
  retry: unknown | null;
  retries: number;
  disposed: boolean;
}

function clampLayer(i: number): number {
  const n = Number.isFinite(i) ? Math.trunc(i) : 0;
  return Math.min(LAYER_COUNT - 1, Math.max(0, n));
}

export function createNodeToyboxLayerVideoRegistry<E>(
  deps: ToyboxLayerVideoDeps<E>,
): NodeToyboxLayerVideoRegistry {
  const states = new Map<string, NodeState>();
  let liveEngine: ToyboxLayerVideoEngine | null = null;

  function createState(nodeId: string): NodeState {
    const ns: NodeState = {
      nodeId,
      layers: Array.from({ length: LAYER_COUNT }, () => ({
        heldId: null,
        heldUrl: null,
        readingId: null,
        missingId: null,
        lastWant: null,
      })),
      attachedTo: null,
      retry: null,
      retries: 0,
      disposed: false,
    };
    states.set(nodeId, ns);
    return ns;
  }

  function dispose(ns: NodeState): void {
    ns.disposed = true;
    if (ns.retry !== null) {
      try { deps.clock.clearTimeout(ns.retry); } catch { /* */ }
      ns.retry = null;
    }
    // ⚠ DELIBERATELY ABSENT: no detach, no revoke, no stream stop. Those
    // belong to nodeMedia's graph-keyed sweep (see the header).
  }

  function extrasOf(nodeId: string): ToyboxLayerVideoExtras | null {
    try { return liveEngine?.extras(nodeId) ?? null; } catch { return null; }
  }

  /** Does layer `i`'s element hold the bytes of stored file `id` right now? */
  function holds(ns: NodeState, i: number, id: string): boolean {
    const st = ns.layers[i]!;
    return st.heldId === id && st.heldUrl !== null && deps.media.objectUrl(ns.nodeId, i) === st.heldUrl;
  }

  /** Attach every layer that has local media to `extras`. */
  function attachAll(ns: NodeState, extras: ToyboxLayerVideoExtras): void {
    for (let i = 0; i < LAYER_COUNT; i++) {
      const el = deps.media.peek(ns.nodeId, i);
      if (!el) continue;
      if (!deps.media.objectUrl(ns.nodeId, i) && !deps.media.hasStream(ns.nodeId, i)) continue;
      try { extras.attachLayerVideo(i, el); } catch { /* engine mid-rebuild */ }
    }
    ns.attachedTo = extras;
  }

  function scheduleAttachRetry(ns: NodeState): void {
    if (ns.retry !== null) return;
    ns.retries = 0;
    const tick = (): void => {
      ns.retry = null;
      if (ns.disposed) return;
      const extras = extrasOf(ns.nodeId);
      if (extras) { attachAll(ns, extras); return; }
      if (++ns.retries >= ATTACH_RETRY_ATTEMPTS) return;
      ns.retry = deps.clock.setTimeout(tick, ATTACH_RETRY_MS);
    };
    ns.retry = deps.clock.setTimeout(tick, ATTACH_RETRY_MS);
  }

  /** Put `file` on layer `i`'s element and attach it. `id` is the stored-file
   *  id it came from (or is being stored under). */
  function show(ns: NodeState, i: number, file: File, id: string): void {
    const st = ns.layers[i]!;
    const el = deps.media.ensure(ns.nodeId, i);
    // A file replaces a camera capture on this layer: the media registry stops
    // the tracks, never this file.
    deps.media.clearStream(ns.nodeId, i);
    const url = deps.createObjectUrl(file);
    deps.media.setObjectUrl(ns.nodeId, i, url, file.name);
    deps.play(el, url);
    st.heldId = id;
    st.heldUrl = url;
    st.missingId = null;
    const extras = extrasOf(ns.nodeId);
    if (extras) {
      // Re-attach even on the same element: the uploader resets its frame
      // tracking for the new source, which is what a swap needs.
      try { extras.attachLayerVideo(i, el); } catch { /* */ }
      ns.attachedTo = extras;
    } else {
      scheduleAttachRetry(ns);
    }
    try { deps.onChange?.(ns.nodeId); } catch { /* a surface must never break the lifecycle */ }
  }

  async function restore(ns: NodeState, i: number, id: string): Promise<void> {
    const st = ns.layers[i]!;
    st.readingId = id;
    let file: File | null = null;
    try { file = await deps.store.read(id); } catch { file = null; }
    if (st.readingId === id) st.readingId = null;
    if (ns.disposed) return;
    if (!file) {
      st.missingId = id;
      // Nothing new plays, but the answer to "is the named file loaded?" is
      // now settled — let the console re-read it.
      try { deps.onChange?.(ns.nodeId); } catch { /* */ }
      return;
    }
    // ⚠ THE DOC MAY HAVE MOVED WHILE THE READ WAS IN FLIGHT — a newer pick, the
    // next scene's look, a peer's write. Showing this file now would put the
    // OLD one back over the new one, so re-ask instead.
    const now = deps.doc.wants(ns.nodeId)?.[i]?.handleId ?? null;
    if (now !== id) {
      reconcile(ns);
      return;
    }
    if (holds(ns, i, id)) return;
    show(ns, i, file, id);
  }

  function reconcile(ns: NodeState): void {
    if (ns.disposed) return;
    const wants = deps.doc.wants(ns.nodeId);
    if (!wants) return;
    for (let i = 0; i < LAYER_COUNT; i++) {
      const want = wants[i]?.handleId ?? null;
      const st = ns.layers[i]!;
      if (want !== st.lastWant) {
        st.lastWant = want;
        st.missingId = null;
      }
      if (want === null) continue;
      if (holds(ns, i, want)) continue;
      if (st.readingId === want || st.missingId === want) continue;
      void restore(ns, i, want);
    }
  }

  async function persist(ns: NodeState, i: number, file: File, id: string, prevId: string | null): Promise<void> {
    let ok = false;
    try { ok = await deps.store.put(id, file, file.name); } catch { ok = false; }
    if (!ok) {
      // The bytes are not in the store (no IndexedDB, quota, a refused clone).
      // The layer keeps playing them this session; the doc stops promising a
      // reload what this browser never kept.
      try { deps.doc.clearHandle(ns.nodeId, i, id); } catch { /* */ }
      return;
    }
    // Only now is the previous file truly replaced in this browser's store.
    if (prevId && prevId !== id) {
      try { deps.store.dropReplaced(prevId, id); } catch { /* best-effort */ }
    }
  }

  return {
    sync(nodes, engine) {
      liveEngine = engine;
      const live = new Set<string>();
      for (const n of nodes) {
        if (n.type !== TOYBOX_LAYER_VIDEO_TYPE) continue;
        live.add(n.id);
        const ns = states.get(n.id) ?? createState(n.id);
        const extras = extrasOf(n.id);
        if (extras && extras !== ns.attachedTo) attachAll(ns, extras);
        reconcile(ns);
      }
      for (const [id, ns] of [...states]) {
        if (!live.has(id)) { dispose(ns); states.delete(id); }
      }
    },

    load(nodeId, layer, file) {
      let ns = states.get(nodeId);
      if (!ns) {
        // A pick can only come from a mounted console, so the node exists; the
        // graph effect simply has not run since it arrived. Create the entry
        // rather than drop the user's file.
        if (deps.doc.wants(nodeId) === null) return { delivered: false };
        ns = createState(nodeId);
      }
      const i = clampLayer(layer);
      const prevId = deps.doc.storedId(nodeId, i);
      const id = deps.store.newId();
      // Play it NOW (the pick is the user waiting to see it), and record what
      // the element holds BEFORE the doc write, so the graph tick that write
      // provokes finds the layer already holding it and does not re-read it.
      show(ns, i, file, id);
      ns.layers[i]!.readingId = null;
      deps.doc.writeFile(nodeId, i, file.name, id);
      void persist(ns, i, file, id, prevId);
      return { delivered: true };
    },

    has(nodeId) {
      return states.has(nodeId);
    },

    holdsNamedFile(nodeId, layer) {
      const i = clampLayer(layer);
      const want = deps.doc.wants(nodeId)?.[i]?.handleId ?? null;
      if (want === null) return null;
      const ns = states.get(nodeId);
      return !!ns && holds(ns, i, want);
    },

    disposeNode(nodeId) {
      const ns = states.get(nodeId);
      if (!ns) return;
      dispose(ns);
      states.delete(nodeId);
    },

    sweep(liveIds) {
      const live = liveIds instanceof Set ? liveIds : new Set(liveIds);
      for (const [id, ns] of [...states]) {
        if (!live.has(id)) { dispose(ns); states.delete(id); }
      }
    },

    snapshot() {
      const out: ToyboxLayerVideoRow[] = [];
      for (const [nodeId, ns] of states) {
        ns.layers.forEach((st, layer) => {
          out.push({ nodeId, layer, heldId: st.heldId, readingId: st.readingId, missingId: st.missingId });
        });
      }
      return out;
    },
  };
}
