// TOYBOX per-layer editing — Yjs mutators for node.data.layers[<index>].
//
// The card edits ANY of the LAYER_COUNT layers (the layer-INDEX selector picks
// which). Each layer's kind / contentId / params / material live in
// node.data.layers[i]; the video factory reads them live per-frame, and the
// writes ride the Y.Doc out to rack-mates.
//
// CRITICAL (the in-place trap — same as toybox-combine.ts / toybox-presets.ts /
// [[yjs-save-load-real-ydoc]]): once node.data.layers has synced, its entries
// are live Y.Maps and `layers[i].params` / `.material` are live Y types. We must
// NEVER spread-and-reassign a live Y type into a fresh array/object (Yjs throws
// "Type already integrated"). So every mutator here:
//   - assigns SCALAR fields directly (layer.kind = x, material.matcap = n), and
//   - REPLACES a sub-object's contents by clearing-in-place then re-setting keys
//     (params), pushing only plain objects when a fresh layer/material is seeded.
//
// All writes go through the patch proxy inside ONE LOCAL_ORIGIN transaction.
// The pure-ish ensureLayer* helpers below are also driveable without a txn for
// unit tests (the patch proxy still routes them through the Y.Doc).

import { patch, ydoc, LOCAL_ORIGIN } from '$lib/graph/store';
import {
  DEFAULT_CONTENT_ID,
  DEFAULT_FRAG_CONTENT_ID,
  DEFAULT_MODEL_ID,
  LAYER_COUNT,
  getContentMeta,
  getModelMeta,
  makeDefaultLayers,
  makeDefaultObjMaterial,
  type ToyboxLayer,
  type ToyboxLayerKind,
  type ToyboxObjMaterial,
  type ToyboxSceneInputSource,
  type ToyboxSurfaceMode,
  type ToyboxVideoMeta,
  type ToyboxVideoSource,
} from '$lib/video/toybox-content';
import { resolveLayerContent } from '$lib/video/toybox-custom-assets';
import { LAYER_INPUT_SOURCE } from '$lib/video/toybox-combine-graph';
import { getPicture } from '$lib/video/toybox-pictures';

/** The valid VIDEO-source values (kept in sync with ToyboxVideoSource). */
const VIDEO_SOURCES: readonly ToyboxVideoSource[] = ['inA', 'inB', 'file', 'camera', 'layerIn'];

/** Map a content family tag to the layer kind it materialises as. */
function kindForFamily(family: string | undefined): ToyboxLayerKind {
  if (family === 'GEN') return 'gen';
  if (family === 'FRAG') return 'frag';
  return 'shader'; // FX (and any legacy family) → 'shader'
}

/** Clamp an arbitrary value to a valid layer index (0..LAYER_COUNT-1). */
export function clampLayerIndex(i: unknown): number {
  const n = typeof i === 'number' && Number.isFinite(i) ? Math.floor(i) : 0;
  return Math.min(LAYER_COUNT - 1, Math.max(0, n));
}

/**
 * Ensure node.data.layers exists (seed a fully-defaulted array in place if
 * absent/empty), then ensure the entry at `index` exists, and return it. The
 * returned layer is the LIVE, store-backed object (mutate its fields directly).
 * Returns null if the node doesn't exist.
 */
export function ensureLayer(nodeId: string, index: number): ToyboxLayer | null {
  const idx = clampLayerIndex(index);
  const target = patch.nodes[nodeId];
  if (!target) return null;
  if (!target.data) (target as { data: Record<string, unknown> }).data = {};
  const d = target.data as { layers?: ToyboxLayer[] };
  if (!Array.isArray(d.layers) || d.layers.length === 0) d.layers = makeDefaultLayers();
  // Pad to LAYER_COUNT in place (push plain 'off' layers) so any index resolves.
  while (d.layers.length < LAYER_COUNT) {
    d.layers.push({ kind: 'off', contentId: null, params: {} });
  }
  return d.layers[idx]!;
}

/** Ensure layer `index` has a material object + return it (live, mutable). */
export function ensureMaterial(nodeId: string, index: number): ToyboxObjMaterial | null {
  const layer = ensureLayer(nodeId, index);
  if (!layer) return null;
  if (!layer.material) layer.material = makeDefaultObjMaterial();
  return layer.material;
}

/**
 * Set a layer's KIND. Seeds the kind's default content in place when switching
 * an empty/uninitialised layer INTO a renderable kind (mirrors the card's
 * original layer-0 init):
 *   - 'obj' → seed a material (+ default model + its preferred matcap) if absent.
 *   - 'gen' | 'shader' → seed a generative contentId + param defaults if absent.
 *   - 'frag' → seed a FRAG contentId (a Shadertoy shader that receives the
 *     composited layers below as iChannel0) + its param defaults if absent.
 *   - 'image' / 'video' → just set the kind (the card drives the file picker;
 *     image bytes / video metadata land on the layer when a file is chosen).
 *   - 'off' → just set the kind.
 */
export function setLayerKind(nodeId: string, index: number, kind: ToyboxLayerKind): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.kind = kind;
    if (kind === 'obj') {
      if (!layer.material) {
        const mat = makeDefaultObjMaterial(DEFAULT_MODEL_ID);
        const mm = getModelMeta(DEFAULT_MODEL_ID);
        if (mm && typeof mm.matcap === 'number') mat.matcap = mm.matcap;
        layer.material = mat;
      }
    } else if (kind === 'frag') {
      // Switching INTO frag: if there's no FRAG/Shadertoy content selected yet,
      // seed the default FRAG shader. A layer that already had gen/shader content
      // keeps it (a FX shader can run as a scene-input FRAG too).
      if (!layer.contentId) {
        const meta = getContentMeta(DEFAULT_FRAG_CONTENT_ID);
        layer.contentId = DEFAULT_FRAG_CONTENT_ID;
        setParamsInPlace(layer, meta ? Object.fromEntries(meta.params.map((p) => [p.id, p.default])) : {});
      }
    } else if (kind === 'gen' || kind === 'shader') {
      if (!layer.contentId) {
        const meta = getContentMeta(DEFAULT_CONTENT_ID);
        layer.contentId = DEFAULT_CONTENT_ID;
        layer.kind = kindForFamily(meta?.family);
        setParamsInPlace(layer, meta ? Object.fromEntries(meta.params.map((p) => [p.id, p.default])) : {});
      }
    }
  }, LOCAL_ORIGIN);
}

/**
 * Select a fragment-shader/gen content for a layer. Resolves the kind from the
 * content family + resets params to the content's manifest defaults (so faders
 * start sensibly), all IN PLACE on the live layer.
 */
export function setLayerContent(nodeId: string, index: number, contentId: string): void {
  const meta = getContentMeta(contentId);
  if (!meta) return;
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.kind = kindForFamily(meta.family);
    layer.contentId = contentId;
    setParamsInPlace(layer, Object.fromEntries(meta.params.map((p) => [p.id, p.default])));
  }, LOCAL_ORIGIN);
}

/** LOCK/UNLOCK a layer against RANDOMIZE (#1576 ws3). The flag rides the
 *  layer object (syncs + round-trips presets/zip); the dice byte-copy locked
 *  layers and REVERT keeps them. `false` DELETES the key (no `locked: false`
 *  noise on every layer forever after). */
export function setLayerLocked(nodeId: string, index: number, locked: boolean): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    if (locked) layer.locked = true;
    else delete layer.locked;
  }, LOCAL_ORIGIN);
}

/** Set one float param on a layer (the content faders). In place on .params. */
export function setLayerParam(nodeId: string, index: number, pid: string, value: number): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    if (!layer.params) layer.params = {};
    layer.params[pid] = value; // guard:allow-raw-write — NESTED layer params (node.data.layers), already in a LOCAL_ORIGIN transact; not a top-level node.params write
  }, LOCAL_ORIGIN);
}

/** Pick the OBJ model for a layer; also adopt the model's preferred matcap. */
export function setLayerModel(nodeId: string, index: number, modelId: string): void {
  ydoc.transact(() => {
    const mat = ensureMaterial(nodeId, index);
    if (!mat) return;
    mat.modelId = modelId;
    const mm = getModelMeta(modelId);
    if (mm && typeof mm.matcap === 'number') mat.matcap = mm.matcap;
  }, LOCAL_ORIGIN);
}

/** Set the OBJ matcap style index for a layer. */
export function setLayerMatcap(nodeId: string, index: number, matcap: number): void {
  ydoc.transact(() => {
    const mat = ensureMaterial(nodeId, index);
    if (!mat) return;
    mat.matcap = Number.isFinite(matcap) ? matcap : 0;
  }, LOCAL_ORIGIN);
}

/**
 * Pick the OBJ SURFACE source: -1 (MATCAP), the LAYER_INPUT_SOURCE sentinel (-2,
 * "sample the node output wired into this layer's combine in0 — prev-frame OUT"),
 * or a layer INDEX (0..LAYER_COUNT-1) whose rendered output UV-maps onto the
 * mesh. Scalar in-place set. We PRESERVE the -2 sentinel (don't floor negatives
 * to -1): -2 is a real, meaningful selection, and the engine resolves it via
 * layerInputWanted; any OTHER negative / non-finite value still normalises to -1
 * (MATCAP). Any picture surface is cleared: the SURFACE select holds one choice.
 */
export function setLayerSurfaceSource(nodeId: string, index: number, source: number): void {
  ydoc.transact(() => {
    const mat = ensureMaterial(nodeId, index);
    if (!mat) return;
    if (mat.surfacePicture !== undefined) delete mat.surfacePicture;
    if (!Number.isFinite(source)) {
      mat.surfaceSource = -1;
    } else if (source === LAYER_INPUT_SOURCE) {
      mat.surfaceSource = LAYER_INPUT_SOURCE; // preserve the named sentinel (-2)
    } else {
      mat.surfaceSource = source >= 0 ? source : -1;
    }
  }, LOCAL_ORIGIN);
}

/**
 * Pick a PICTURE surface (toybox-pictures.ts) for an OBJ layer: stores the
 * picture id and sets surfaceSource back to -1, since the SURFACE select holds
 * one choice. An unknown id clears the picture instead (plain MATCAP look).
 */
export function setLayerSurfacePicture(nodeId: string, index: number, pictureId: string): void {
  ydoc.transact(() => {
    const mat = ensureMaterial(nodeId, index);
    if (!mat) return;
    mat.surfaceSource = -1;
    if (getPicture(pictureId)) mat.surfacePicture = pictureId;
    else if (mat.surfacePicture !== undefined) delete mat.surfacePicture;
  }, LOCAL_ORIGIN);
}

/**
 * Set a FRAG (scene-input) layer's iChannel0 SOURCE: 'below' (the composited
 * layer below — the #603 default) or 'layer-input' (the LAYER INPUT feedback tap;
 * Phase 1 resolves it to the prev-frame OUT). Scalar in-place set; an
 * unrecognised value falls back to 'below'.
 */
export function setLayerSceneInputSource(
  nodeId: string,
  index: number,
  source: ToyboxSceneInputSource,
): void {
  const next: ToyboxSceneInputSource = source === 'layer-input' ? 'layer-input' : 'below';
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.sceneInputSource = next;
  }, LOCAL_ORIGIN);
}

/** Set one numeric OBJ-material field (transform/spin/tint/surfaceMix). */
export function setLayerMaterialField(
  nodeId: string,
  index: number,
  key: keyof ToyboxObjMaterial,
  value: number,
): void {
  ydoc.transact(() => {
    const mat = ensureMaterial(nodeId, index);
    if (!mat) return;
    (mat as unknown as Record<string, number>)[key as string] = value;
  }, LOCAL_ORIGIN);
}

/**
 * Set the OBJ SURFACE-mapping mode (Phase 7): 'uv' (sample the source by mesh
 * UVs — the default) or 'projective' (project the source from a viewpoint).
 * Scalar string field, in place.
 */
export function setLayerSurfaceMode(
  nodeId: string,
  index: number,
  mode: ToyboxSurfaceMode,
): void {
  ydoc.transact(() => {
    const mat = ensureMaterial(nodeId, index);
    if (!mat) return;
    mat.surfaceMode = mode === 'projective' ? 'projective' : 'uv';
  }, LOCAL_ORIGIN);
}

/**
 * Set an IMAGE layer's encoded bytes + filename (PICTUREBOX-style; both ride the
 * Y.Doc so rack-mates see the same picture). Pass bytes=null to clear back to the
 * idle pattern. Writes both fields in ONE transact so peers see one update.
 */
export function setLayerImage(
  nodeId: string,
  index: number,
  bytes: string | null,
  name: string | null,
): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.imageBytes = bytes;
    layer.imageName = name;
  }, LOCAL_ORIGIN);
}

/**
 * Set a SHADER (shader/gen/frag) layer's CUSTOM disk-loaded GLSL source +
 * filename. Both ride the Y.Doc so the custom shader survives reload + exports
 * cleanly + rack-mates compile the same source. The engine prefers shaderSrc
 * over the bundled contentId when present (Shadertoy-vs-GEN is auto-detected).
 * Pass src=null to clear back to the selected bundled content. Writes every
 * field in ONE transact so peers see one update.
 *
 * #1708: params are RESET to the incoming content's defaults, exactly as
 * `setLayerContent` does when the dropdown changes — because a custom source now
 * HAS params. Without it a value left over from the previous content sits under
 * a key the new source also declares but with a different range, and the fader
 * shows a value outside its own travel. Clearing back to the bundled id restores
 * that content's defaults for the same reason.
 */
export function setLayerShaderSource(
  nodeId: string,
  index: number,
  src: string | null,
  name: string | null,
): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.shaderSrc = src;
    layer.shaderName = name;
    // Resolve the content this layer now renders — the inline source when one
    // was just set, otherwise the bundled id we fell back to — through the same
    // seam the engine and the card use, so the seeded defaults are the ones the
    // faders will show.
    const meta = resolveLayerContent({
      shaderSrc: src,
      shaderName: name,
      contentId: layer.contentId ?? null,
    }).meta;
    setParamsInPlace(layer, meta ? Object.fromEntries(meta.params.map((p) => [p.id, p.default])) : {});
  }, LOCAL_ORIGIN);
}

/**
 * Set an OBJ layer's CUSTOM disk-loaded Wavefront OBJ text + filename. Both ride
 * the Y.Doc (survives reload + exports + rack-mates parse the same mesh). The
 * engine prefers objSrc over the bundled material.modelId when present. Pass
 * src=null to clear back to the selected bundled model. Both fields in ONE
 * transact.
 */
export function setLayerObjSource(
  nodeId: string,
  index: number,
  src: string | null,
  name: string | null,
): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.objSrc = src;
    layer.objName = name;
  }, LOCAL_ORIGIN);
}

/**
 * A VIDEO layer's `videoMeta` as the UI writes it: the engine's
 * `ToyboxVideoMeta` (the filename) plus `handleId`, the id the file's bytes are
 * stored under in THIS browser's video file store — the same key VIDEOBOX's and
 * VIDEOVARISPEED's `fileMeta` carry, so a video look captures it and the rack
 * .zip and the delete guard find it. Absent when the bytes were never stored.
 *
 * ⚠ DECLARED HERE, NOT IN `$lib/video/toybox-content.ts`. The engine never
 * reads the id (only `$lib/ui/media/node-toybox-layer-video-registry` does), and
 * that file is in the WebGL attest basis: widening the type there would cost a
 * GPU re-attest for a field that cannot move a pixel — the reasoning
 * `toybox-export-guard.ts` records for its own placement. That file's
 * `ToyboxVideoMeta` comment names this field and points back here.
 */
export interface ToyboxLayerVideoFileMeta extends ToyboxVideoMeta {
  handleId?: string;
}

/** A layer's `videoMeta`, typed with the stored-file id. */
function videoFileMeta(layer: ToyboxLayer | undefined): ToyboxLayerVideoFileMeta | undefined {
  const meta = layer?.videoMeta as ToyboxLayerVideoFileMeta | undefined;
  return meta && typeof meta === 'object' ? meta : undefined;
}

/**
 * A local file was picked into VIDEO layer `index`: record its name and the id
 * its bytes are stored under in this browser's video file store, and select
 * the 'file' source — ONE transaction, so a rack-mate (or a look saved in the
 * same instant) never sees the new name beside the old file's id.
 *
 * The bytes never ride the Y.Doc (VIDEOBOX-style). `handleId: null` records a
 * file whose bytes were not stored (the key is removed, never left pointing at
 * the previous file). videoMeta is replaced IN PLACE (or seeded): it is a live
 * Y.Map once synced.
 */
export function setLayerVideoFile(
  nodeId: string,
  index: number,
  name: string | null,
  handleId: string | null,
): void {
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    const meta = videoFileMeta(layer);
    if (!meta) {
      const fresh: ToyboxLayerVideoFileMeta = handleId ? { name, handleId } : { name };
      layer.videoMeta = fresh;
    } else {
      meta.name = name;
      if (handleId) meta.handleId = handleId;
      else delete meta.handleId;
    }
    layer.videoSource = 'file';
  }, LOCAL_ORIGIN);
}

/**
 * Remove the stored-file id from VIDEO layer `index`, but ONLY while the layer
 * still names `handleId`. Used when storing a picked file's bytes failed: the
 * doc must not keep promising bytes this browser never kept. A later pick (a
 * different id) is left alone, so a slow failure cannot erase a newer file.
 */
export function clearLayerVideoHandle(nodeId: string, index: number, handleId: string): void {
  ydoc.transact(() => {
    const layers = (patch.nodes[nodeId]?.data as { layers?: ToyboxLayer[] } | undefined)?.layers;
    const meta = Array.isArray(layers) ? videoFileMeta(layers[clampLayerIndex(index)]) : undefined;
    if (meta && meta.handleId === handleId) delete meta.handleId;
  }, LOCAL_ORIGIN);
}

/**
 * Set a VIDEO layer's SOURCE: 'inA'/'inB' (a patched feed off the TOYBOX video
 * input port), 'file' (a local-file <video>), or 'camera' (the webcam). Scalar
 * in-place set (no Y-type reassign). An unrecognised value falls back to 'file'
 * (the #603 default). The factory reads layer.videoSource live each frame to
 * pick where renderVideoLayer pulls the texture.
 */
export function setLayerVideoSource(
  nodeId: string,
  index: number,
  source: ToyboxVideoSource,
): void {
  const next: ToyboxVideoSource = VIDEO_SOURCES.includes(source) ? source : 'file';
  ydoc.transact(() => {
    const layer = ensureLayer(nodeId, index);
    if (!layer) return;
    layer.videoSource = next;
  }, LOCAL_ORIGIN);
}

/** Replace a layer's params map contents IN PLACE (clear keys, then set fresh).
 *  Never reassigns the .params object if it already exists (a live Y.Map). */
function setParamsInPlace(layer: ToyboxLayer, params: Record<string, number>): void {
  if (!layer.params || typeof layer.params !== 'object') {
    layer.params = { ...params };
    return;
  }
  const cur = layer.params;
  for (const k of Object.keys(cur)) delete cur[k];
  for (const [k, v] of Object.entries(params)) cur[k] = v;
}
