// THE REAL-DOM BINDING for ./node-toybox-layer-video-registry — the pure core
// bound to the browser, the Y.Doc, the video file store and the engine.
//
// `.svelte.ts` for the one `$state` record: a version counter per node, bumped
// whenever a layer's local bytes change, so the console's "is this layer's file
// loaded here?" read re-renders when a restore lands with no click.
//
// Every browser global is named here and nowhere in the core; a branch added
// here belongs in the core where a test can reach it.

import type { ModuleNode } from '$lib/graph/types';
import type { PatchEngine } from '$lib/audio/engine';
import type { VideoEngine } from '$lib/video/engine';
import type { ToyboxHandleExtras } from '$lib/video/modules/toybox';
import { patch } from '$lib/graph/store';
import { clearLayerVideoHandle, setLayerVideoFile } from '$lib/graph/toybox-layers';
import { collectHandleIds } from '$lib/graph/video-looks';
import { mayDropReplacedVideoFile } from '$lib/graph/video-looks-store';
import {
  deleteVideoFileHandle,
  getVideoFileHandle,
  newVideoFileId,
  putVideoFileBlob,
  queryHandleReadPermission,
} from '$lib/video/video-file-store';
import { nodeMedia } from './node-media-registry';
import {
  createNodeToyboxLayerVideoRegistry,
  layerStoredFileId,
  layerVideoWants,
  toyboxLayerVideoSlot,
  type ToyboxLayerVideoEngine,
} from './node-toybox-layer-video-registry';

/** Bumped per node on every local-bytes change. Written ONLY by `onChange`. */
const versions = $state<Record<string, number>>({});

/**
 * The init stamp for layer `i`'s node-owned <video>. ONE definition, shared
 * with the console's camera path: `nodeMedia` runs `init` once, for whichever
 * caller creates the element first, so two different stamps would make the
 * element's flags depend on who got there first.
 *
 * muted + loop + playsinline is what lets it autoplay with no gesture after a
 * reload (a muted element may), and the testid is what e2e reads.
 */
export function initToyboxLayerVideoEl(nodeId: string, i: number): (raw: HTMLElement) => void {
  return (raw) => {
    const el = raw as HTMLVideoElement;
    el.muted = true;
    el.loop = true;
    el.playsInline = true;
    el.setAttribute('data-testid', `toybox-layer-video-${i}`);
    el.setAttribute('data-node-id', nodeId);
  };
}

function adaptEngine(engine: PatchEngine | null): ToyboxLayerVideoEngine | null {
  if (!engine) return null;
  return {
    extras(nodeId) {
      try {
        const ve = engine.getDomain<VideoEngine>('video');
        return (ve.read(nodeId, 'extras') as ToyboxHandleExtras | undefined) ?? null;
      } catch {
        return null;
      }
    },
  };
}

function liveLayer(nodeId: string, i: number): unknown {
  const layers = (patch.nodes[nodeId]?.data as { layers?: unknown } | undefined)?.layers;
  return Array.isArray(layers) ? layers[i] : undefined;
}

/** Does any module's data (the clip players' saved looks included) still name
 *  stored file `id`? A duplicated TOYBOX, or another layer of this one, can
 *  name the same file — dropping it would take that layer's file too. */
function namedByAnyModule(id: string): boolean {
  for (const nid of Object.keys(patch.nodes)) {
    const data = patch.nodes[nid]?.data;
    if (data && collectHandleIds(data).has(id)) return true;
  }
  return false;
}

const registry = createNodeToyboxLayerVideoRegistry<HTMLElement>({
  doc: {
    wants: (nodeId) => {
      const n = patch.nodes[nodeId];
      return n ? layerVideoWants(n.data) : null;
    },
    storedId: (nodeId, i) => layerStoredFileId(liveLayer(nodeId, i)),
    writeFile: (nodeId, i, name, handleId) => setLayerVideoFile(nodeId, i, name, handleId),
    clearHandle: (nodeId, i, handleId) => clearLayerVideoHandle(nodeId, i, handleId),
  },
  store: {
    newId: () => newVideoFileId(),
    async put(id, file, name) {
      // The BLOB record — see the core's header for why not a file handle.
      await putVideoFileBlob(id, file, name);
      // putVideoFileBlob swallows quota / clone failures, so read it back:
      // "stored" must mean a reload can find it.
      return (await getVideoFileHandle(id)) !== null;
    },
    async read(id) {
      const handle = await getVideoFileHandle(id);
      if (!handle) return null;
      if ((await queryHandleReadPermission(handle)) !== 'granted') return null;
      return handle.getFile();
    },
    dropReplaced(prevId, nextId) {
      // The guard every drop site asks (a saved look may want it back), plus:
      // no other module still names it.
      if (mayDropReplacedVideoFile(prevId, nextId) && !namedByAnyModule(prevId)) void deleteVideoFileHandle(prevId);
    },
  },
  media: {
    ensure: (nodeId, i) =>
      nodeMedia.ensure(nodeId, toyboxLayerVideoSlot(i), {
        kind: 'video',
        init: initToyboxLayerVideoEl(nodeId, i),
      }),
    peek: (nodeId, i) => nodeMedia.peek(nodeId, toyboxLayerVideoSlot(i)),
    objectUrl: (nodeId, i) => nodeMedia.objectUrl(nodeId, toyboxLayerVideoSlot(i)),
    hasStream: (nodeId, i) => nodeMedia.stream(nodeId, toyboxLayerVideoSlot(i)) !== null,
    setObjectUrl: (nodeId, i, url, name) => nodeMedia.setObjectUrl(nodeId, toyboxLayerVideoSlot(i), url, name),
    clearStream: (nodeId, i) => nodeMedia.setStream(nodeId, toyboxLayerVideoSlot(i), null),
  },
  play(raw, url) {
    const el = raw as HTMLVideoElement;
    try { el.srcObject = null; } catch { /* */ }
    el.src = url;
    void el.play().catch(() => { /* muted + looping; a refused play is retried by the next gesture */ });
  },
  createObjectUrl: (file) => URL.createObjectURL(file),
  clock: {
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  },
  onChange: (nodeId) => {
    versions[nodeId] = (versions[nodeId] ?? 0) + 1;
  },
});

/**
 * The process-wide TOYBOX layer-video registry. `sync` and `sweep` are called
 * from Canvas's graph effects, beside `nodeVideoSource` and `nodeMedia`, so an
 * entry's lifetime is the NODE's.
 */
export const nodeToyboxLayerVideo = {
  sync(nodes: readonly ModuleNode[], engine: PatchEngine | null): void {
    registry.sync(nodes, adaptEngine(engine));
  },
  /** Forward a user pick (or a preset import) — see the core's `load`. */
  load: registry.load,
  has: registry.has,
  holdsNamedFile: registry.holdsNamedFile,
  /** Reactive: read inside a `$derived` to re-run when a layer's bytes change. */
  version(nodeId: string): number {
    return versions[nodeId] ?? 0;
  },
  disposeNode(nodeId: string): void {
    registry.disposeNode(nodeId);
    delete versions[nodeId];
  },
  sweep(liveIds: Iterable<string>): void {
    const live = liveIds instanceof Set ? liveIds : new Set(liveIds);
    registry.sweep(live);
    for (const id of Object.keys(versions)) if (!live.has(id)) delete versions[id];
  },
  snapshot: registry.snapshot,
};
