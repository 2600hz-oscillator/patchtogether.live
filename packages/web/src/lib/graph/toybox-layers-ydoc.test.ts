// REAL-Y.Doc regression for the TOYBOX per-layer mutators (graph/toybox-layers).
// The card's LAYER-index selector routes every per-layer control through these,
// targeting node.data.layers[<activeLayer>]. We run against the SAME syncedStore
// + Y.Doc the live patch uses (mirrors toybox-presets-ydoc.test.ts +
// [[yjs-save-load-real-ydoc]]) so layers/params/material become real Y types
// after the first write — the only way to catch the "Type already integrated"
// trap when a SECOND write mutates an already-synced layer in place.
//
// The seeding mutators (setLayerKind / setLayerContent) read getContentMeta /
// getModelMeta, which need the static manifest. We mock global fetch with a
// minimal fixture (the real DEFAULT_CONTENT_ID + DEFAULT_MODEL_ID) and await
// ensureToyboxCatalog() so the seed picks up genuine param schemas.

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { patch } from '$lib/graph/store';
import {
  clampLayerIndex,
  ensureLayer,
  setLayerKind,
  setLayerContent,
  setLayerParam,
  setLayerModel,
  setLayerMatcap,
  setLayerSurfaceSource,
  setLayerSurfacePicture,
  setLayerSurfaceMode,
  setLayerMaterialField,
  setLayerImage,
  setLayerShaderSource,
  setLayerVideoFile,
  clearLayerVideoHandle,
  setLayerVideoSource,
  setLayerSceneInputSource,
} from './toybox-layers';
import { LAYER_INPUT_SOURCE } from '$lib/video/toybox-combine-graph';
import {
  DEFAULT_CONTENT_ID,
  DEFAULT_MODEL_ID,
  LAYER_COUNT,
  ensureToyboxCatalog,
  type ToyboxLayer,
} from '$lib/video/toybox-content';
import type { ModuleNode } from './types';
import type { ToyboxLayerVideoFileMeta } from './toybox-layers';

// Minimal manifest fixture: the real default content id (noise-fbm) + default
// model id (spot) so the seed branches in setLayerKind resolve to real schemas.
const MANIFEST = {
  version: 1,
  shaders: [
    {
      id: 'hsv-plasma',
      label: 'HSV PLASMA',
      family: 'FX',
      glsl: '/toybox/shaders/hsv-plasma.frag.glsl',
      params: [{ id: 'speed', label: 'SPEED', min: 0, max: 3, default: 1, curve: 'linear' }],
    },
  ],
  gen: [
    {
      id: DEFAULT_CONTENT_ID, // 'noise-fbm'
      label: 'NOISE FBM',
      family: 'GEN',
      glsl: `/toybox/shaders/${DEFAULT_CONTENT_ID}.frag.glsl`,
      params: [
        { id: 'scale', label: 'SCALE', min: 0.5, max: 6, default: 2, curve: 'linear' },
        { id: 'speed', label: 'SPEED', min: 0, max: 2, default: 0.4, curve: 'linear' },
      ],
    },
    {
      id: 'cos-gradient',
      label: 'COS GRADIENT',
      family: 'GEN',
      glsl: '/toybox/shaders/cos-gradient.frag.glsl',
      params: [{ id: 'phase', label: 'PHASE', min: 0, max: 6.28, default: 0, curve: 'linear' }],
    },
  ],
  models: [
    { id: DEFAULT_MODEL_ID, label: 'SPOT', obj: '/toybox/models/spot.obj', matcap: 1 },
    { id: 'sphere', label: 'SPHERE', builtin: 'sphere', matcap: 2 },
  ],
};

beforeAll(async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => MANIFEST,
    })) as unknown as typeof fetch,
  );
  await ensureToyboxCatalog();
});

const TID = 'toybox-layers-ydoc-test';

/** Spawn a TOYBOX node with the given data into the live patch. */
function makeToybox(data: Record<string, unknown> = {}): void {
  patch.nodes[TID] = {
    id: TID,
    type: 'toybox',
    domain: 'video',
    position: { x: 0, y: 0 },
    params: {},
    data,
  } as unknown as ModuleNode;
}

/** Read the live layers off the node. */
function layers(): ToyboxLayer[] {
  return (patch.nodes[TID]!.data as { layers: ToyboxLayer[] }).layers;
}

afterEach(() => {
  if (patch.nodes[TID]) delete patch.nodes[TID];
});

describe('clampLayerIndex', () => {
  it('clamps to [0, LAYER_COUNT-1] + floors / defaults non-finite to 0', () => {
    expect(clampLayerIndex(0)).toBe(0);
    expect(clampLayerIndex(LAYER_COUNT - 1)).toBe(LAYER_COUNT - 1);
    expect(clampLayerIndex(LAYER_COUNT + 5)).toBe(LAYER_COUNT - 1);
    expect(clampLayerIndex(-3)).toBe(0);
    expect(clampLayerIndex(2.9)).toBe(2);
    expect(clampLayerIndex(NaN)).toBe(0);
    expect(clampLayerIndex('x' as unknown)).toBe(0);
  });
});

describe('ensureLayer — seeds + pads node.data.layers in place', () => {
  it('seeds a full default array when layers are absent', () => {
    makeToybox();
    const l = ensureLayer(TID, 2);
    expect(l).not.toBeNull();
    expect(layers()).toHaveLength(LAYER_COUNT);
    // layer 0 is the default gen; the rest are off.
    expect(layers()[0]!.kind).toBe('gen');
    expect(layers()[2]!.kind).toBe('off');
  });

  it('returns null for an unknown node', () => {
    expect(ensureLayer('nope', 0)).toBeNull();
  });
});

describe('per-layer mutators retarget to layers[activeLayer]', () => {
  it('setLayerContent on layer 2 updates layers[2], leaves layer 0 untouched', () => {
    makeToybox();
    // Layer 0 starts as the default gen (noise-fbm).
    ensureLayer(TID, 0);
    const beforeL0 = { kind: layers()[0]!.kind, contentId: layers()[0]!.contentId };

    setLayerContent(TID, 2, 'hsv-plasma');

    // (a) layer 2 got the shader.
    expect(layers()[2]!.kind).toBe('shader');
    expect(layers()[2]!.contentId).toBe('hsv-plasma');
    // params reset to the content's manifest defaults.
    expect(layers()[2]!.params.speed).toBe(1);
    // (b) layer 0 is untouched.
    expect(layers()[0]!.kind).toBe(beforeL0.kind);
    expect(layers()[0]!.contentId).toBe(beforeL0.contentId);
  });

  it('setLayerKind on an OFF layer seeds default content for that layer only', () => {
    makeToybox();
    ensureLayer(TID, 0); // seed defaults; layer 3 is 'off'
    expect(layers()[3]!.kind).toBe('off');

    setLayerKind(TID, 3, 'gen');

    expect(layers()[3]!.kind).toBe('gen');
    expect(layers()[3]!.contentId).toBe(DEFAULT_CONTENT_ID);
    // its params were seeded from the manifest defaults.
    expect(layers()[3]!.params.scale).toBe(2);
    // other layers stay as they were.
    expect(layers()[1]!.kind).toBe('off');
    expect(layers()[2]!.kind).toBe('off');
  });

  it('setLayerKind → obj seeds a material (+ model preferred matcap) for that layer', () => {
    makeToybox();
    setLayerKind(TID, 1, 'obj');
    const mat = layers()[1]!.material!;
    expect(layers()[1]!.kind).toBe('obj');
    expect(mat.modelId).toBe(DEFAULT_MODEL_ID);
    // spot's preferred matcap from the fixture (1) is adopted.
    expect(mat.matcap).toBe(1);
    // layer 0 still the default gen (no material).
    expect(layers()[0]!.kind).toBe('gen');
    expect(layers()[0]!.material).toBeUndefined();
  });

  it('setLayerParam writes one param on the targeted layer only', () => {
    makeToybox();
    setLayerContent(TID, 1, DEFAULT_CONTENT_ID);
    setLayerParam(TID, 1, 'scale', 5.5);
    expect(layers()[1]!.params.scale).toBe(5.5);
    // layer 0's params are independent.
    expect(layers()[0]!.params.scale).not.toBe(5.5);
  });

  it('setLayerModel / setLayerMatcap / setLayerSurfaceSource / material field target the layer', () => {
    makeToybox();
    setLayerKind(TID, 2, 'obj');
    setLayerModel(TID, 2, 'sphere');
    expect(layers()[2]!.material!.modelId).toBe('sphere');
    // sphere's preferred matcap (2) adopted on model change.
    expect(layers()[2]!.material!.matcap).toBe(2);

    setLayerMatcap(TID, 2, 0);
    expect(layers()[2]!.material!.matcap).toBe(0);

    // surface source = layer 0 (texture this OBJ with layer 0's output).
    setLayerSurfaceSource(TID, 2, 0);
    expect(layers()[2]!.material!.surfaceSource).toBe(0);
    // MATCAP (-1) normalisation.
    setLayerSurfaceSource(TID, 2, -1);
    expect(layers()[2]!.material!.surfaceSource).toBe(-1);

    setLayerMaterialField(TID, 2, 'spin', 1.25);
    expect(layers()[2]!.material!.spin).toBe(1.25);
  });

  it('setLayerSurfaceSource PRESERVES the LAYER INPUT sentinel (-2); other negatives → -1', () => {
    makeToybox();
    setLayerKind(TID, 0, 'obj');
    // The sentinel survives (not floored to -1) — it's a real selection.
    setLayerSurfaceSource(TID, 0, LAYER_INPUT_SOURCE);
    expect(layers()[0]!.material!.surfaceSource).toBe(LAYER_INPUT_SOURCE);
    // A round-trip back to MATCAP still normalises.
    setLayerSurfaceSource(TID, 0, -1);
    expect(layers()[0]!.material!.surfaceSource).toBe(-1);
    // Any OTHER negative is still floored to -1 (only -2 is meaningful).
    setLayerSurfaceSource(TID, 0, -7);
    expect(layers()[0]!.material!.surfaceSource).toBe(-1);
    // Non-finite → -1.
    setLayerSurfaceSource(TID, 0, NaN);
    expect(layers()[0]!.material!.surfaceSource).toBe(-1);
    // Re-selecting the sentinel after MATCAP still preserves it (in-place, no throw).
    expect(() => setLayerSurfaceSource(TID, 0, LAYER_INPUT_SOURCE)).not.toThrow();
    expect(layers()[0]!.material!.surfaceSource).toBe(LAYER_INPUT_SOURCE);
  });

  it('setLayerSurfacePicture stores a picture and clears the layer source; picking a source clears the picture', () => {
    makeToybox();
    setLayerKind(TID, 1, 'obj');
    setLayerSurfaceSource(TID, 1, 0);
    setLayerSurfacePicture(TID, 1, 'brick');
    expect(layers()[1]!.material!.surfacePicture).toBe('brick');
    expect(layers()[1]!.material!.surfaceSource).toBe(-1);
    // A second write into the already-integrated material (in place, no throw).
    setLayerSurfacePicture(TID, 1, 'mossy-rock');
    expect(layers()[1]!.material!.surfacePicture).toBe('mossy-rock');
    // An unknown id clears the picture (plain look) instead of storing junk.
    setLayerSurfacePicture(TID, 1, 'not-a-picture');
    expect(layers()[1]!.material!.surfacePicture).toBeUndefined();
    // Any numeric SURFACE choice (layer, LAYER INPUT, MATCAP) clears the picture.
    for (const src of [2, LAYER_INPUT_SOURCE, -1]) {
      setLayerSurfacePicture(TID, 1, 'rust');
      setLayerSurfaceSource(TID, 1, src);
      expect(layers()[1]!.material!.surfacePicture, `source ${src}`).toBeUndefined();
      expect(layers()[1]!.material!.surfaceSource).toBe(src);
    }
    // Other layers are untouched.
    expect(layers()[0]!.material?.surfacePicture).toBeUndefined();
  });
});

describe('real-Y.Doc in-place trap (second write to a synced layer)', () => {
  it('switching a layer content twice never throws (params replaced in place)', () => {
    makeToybox();
    // First write integrates layers[1] + its params as live Y types.
    setLayerContent(TID, 1, DEFAULT_CONTENT_ID);
    expect(layers()[1]!.params.scale).toBe(2);
    // Touch the live params so it's materialised as a Y.Map.
    expect(Object.keys(layers()[1]!.params).length).toBeGreaterThan(0);
    // Second write must clear + repopulate params IN PLACE without reassigning
    // the already-integrated Y.Map.
    expect(() => setLayerContent(TID, 1, 'cos-gradient')).not.toThrow();
    expect(layers()[1]!.kind).toBe('gen');
    expect(layers()[1]!.contentId).toBe('cos-gradient');
    expect(layers()[1]!.params.phase).toBe(0);
    // the old content's 'scale' param is gone (cleared in place).
    expect(layers()[1]!.params.scale).toBeUndefined();
  });

  it('authoring multiple distinct layers builds a multi-layer patch', () => {
    makeToybox();
    setLayerContent(TID, 0, 'hsv-plasma'); // layer 0 = shader
    setLayerKind(TID, 1, 'obj'); // layer 1 = obj
    setLayerContent(TID, 2, 'cos-gradient'); // layer 2 = gen
    // layer 3 remains off.
    expect(layers().map((l) => l.kind)).toEqual(['shader', 'obj', 'gen', 'off']);
    expect(layers()[0]!.contentId).toBe('hsv-plasma');
    expect(layers()[1]!.material!.modelId).toBe(DEFAULT_MODEL_ID);
    expect(layers()[2]!.contentId).toBe('cos-gradient');
  });
});

describe('image / video input layer kinds (#39)', () => {
  it('setLayerKind → image / video just sets the kind (no content/material seed)', () => {
    makeToybox();
    setLayerKind(TID, 1, 'image');
    expect(layers()[1]!.kind).toBe('image');
    expect(layers()[1]!.material).toBeUndefined();
    expect(layers()[1]!.contentId).toBeNull();

    setLayerKind(TID, 2, 'video');
    expect(layers()[2]!.kind).toBe('video');
    expect(layers()[2]!.material).toBeUndefined();
  });

  it('setLayerImage writes bytes + name on the targeted layer (synced fields)', () => {
    makeToybox();
    setLayerKind(TID, 1, 'image');
    setLayerImage(TID, 1, 'BASE64BYTES==', 'cat.jpg');
    expect(layers()[1]!.imageBytes).toBe('BASE64BYTES==');
    expect(layers()[1]!.imageName).toBe('cat.jpg');
    // A second write (now a synced Y type) must not throw + must update.
    expect(() => setLayerImage(TID, 1, 'OTHER==', 'dog.jpg')).not.toThrow();
    expect(layers()[1]!.imageBytes).toBe('OTHER==');
    expect(layers()[1]!.imageName).toBe('dog.jpg');
    // Clearing.
    setLayerImage(TID, 1, null, null);
    expect(layers()[1]!.imageBytes).toBeNull();
    expect(layers()[1]!.imageName).toBeNull();
  });

  it('setLayerVideoFile writes the filename + stored-file id (no bytes) and selects the file source, in place', () => {
    makeToybox();
    setLayerKind(TID, 2, 'video');
    setLayerVideoSource(TID, 2, 'camera');
    setLayerVideoFile(TID, 2, 'clip.mp4', 'h-1');
    expect(layers()[2]!.videoMeta!.name).toBe('clip.mp4');
    expect((layers()[2]!.videoMeta as ToyboxLayerVideoFileMeta).handleId).toBe('h-1');
    expect(layers()[2]!.videoSource, 'a picked file selects the file source').toBe('file');
    // Second write mutates the now-synced videoMeta in place (no throw).
    expect(() => setLayerVideoFile(TID, 2, 'clip2.webm', 'h-2')).not.toThrow();
    expect(layers()[2]!.videoMeta!.name).toBe('clip2.webm');
    expect((layers()[2]!.videoMeta as ToyboxLayerVideoFileMeta).handleId).toBe('h-2');
    // A file whose bytes were not stored must not keep the PREVIOUS file's id.
    setLayerVideoFile(TID, 2, 'clip3.webm', null);
    expect(layers()[2]!.videoMeta!.name).toBe('clip3.webm');
    expect('handleId' in (layers()[2]!.videoMeta as object)).toBe(false);
    // No image bytes leaked onto a video layer.
    expect(layers()[2]!.imageBytes).toBeUndefined();
  });

  it('clearLayerVideoHandle drops the id only while the layer still names it', () => {
    makeToybox();
    setLayerKind(TID, 1, 'video');
    setLayerVideoFile(TID, 1, 'a.webm', 'h-a');
    // A late failure for an OLDER pick must not erase the newer file's id.
    clearLayerVideoHandle(TID, 1, 'h-old');
    expect((layers()[1]!.videoMeta as ToyboxLayerVideoFileMeta).handleId).toBe('h-a');
    clearLayerVideoHandle(TID, 1, 'h-a');
    expect('handleId' in (layers()[1]!.videoMeta as object)).toBe(false);
    expect(layers()[1]!.videoMeta!.name, 'the name stays').toBe('a.webm');
  });
});

describe('video source selector — setLayerVideoSource (patched feed vs file/camera)', () => {
  it('sets the layer videoSource across all 4 values; round-trips on a synced layer', () => {
    makeToybox();
    setLayerKind(TID, 1, 'video');
    // Default (unset) — the factory treats absent as 'file' (#603 behaviour).
    expect(layers()[1]!.videoSource).toBeUndefined();

    setLayerVideoSource(TID, 1, 'inA');
    expect(layers()[1]!.videoSource).toBe('inA');
    // Second write to the now-synced layer must not throw (scalar in-place set).
    expect(() => setLayerVideoSource(TID, 1, 'inB')).not.toThrow();
    expect(layers()[1]!.videoSource).toBe('inB');

    setLayerVideoSource(TID, 1, 'camera');
    expect(layers()[1]!.videoSource).toBe('camera');
    setLayerVideoSource(TID, 1, 'file');
    expect(layers()[1]!.videoSource).toBe('file');
    // LAYER INPUT (the prev-frame OUT feedback tap).
    setLayerVideoSource(TID, 1, 'layerIn');
    expect(layers()[1]!.videoSource).toBe('layerIn');
  });

  it('an unrecognised value falls back to file', () => {
    makeToybox();
    setLayerKind(TID, 0, 'video');
    setLayerVideoSource(TID, 0, 'bogus' as unknown as 'file');
    expect(layers()[0]!.videoSource).toBe('file');
  });

  it('targets only the active layer (leaves siblings untouched)', () => {
    makeToybox();
    setLayerKind(TID, 1, 'video');
    setLayerKind(TID, 2, 'video');
    setLayerVideoSource(TID, 1, 'inA');
    setLayerVideoSource(TID, 2, 'inB');
    expect(layers()[1]!.videoSource).toBe('inA');
    expect(layers()[2]!.videoSource).toBe('inB');
    expect(layers()[0]!.videoSource).toBeUndefined();
  });
});

describe('FRAG scene-input source selector — setLayerSceneInputSource (LAYER INPUT tap)', () => {
  it('flips the layer sceneInputSource between below + layer-input; round-trips on a synced layer', () => {
    makeToybox();
    setLayerKind(TID, 1, 'frag');
    // Default (unset) — the factory treats absent as 'below' (the layer below).
    expect(layers()[1]!.sceneInputSource).toBeUndefined();

    setLayerSceneInputSource(TID, 1, 'layer-input');
    expect(layers()[1]!.sceneInputSource).toBe('layer-input');
    // Second write to the now-synced layer must not throw (scalar in-place set).
    expect(() => setLayerSceneInputSource(TID, 1, 'below')).not.toThrow();
    expect(layers()[1]!.sceneInputSource).toBe('below');
  });

  it('an unrecognised value falls back to below', () => {
    makeToybox();
    setLayerKind(TID, 0, 'frag');
    setLayerSceneInputSource(TID, 0, 'bogus' as unknown as 'below');
    expect(layers()[0]!.sceneInputSource).toBe('below');
  });

  it('targets only the active layer', () => {
    makeToybox();
    setLayerKind(TID, 1, 'frag');
    setLayerKind(TID, 2, 'frag');
    setLayerSceneInputSource(TID, 1, 'layer-input');
    expect(layers()[1]!.sceneInputSource).toBe('layer-input');
    expect(layers()[2]!.sceneInputSource).toBeUndefined();
  });
});

describe('projective surface mode (#45)', () => {
  it('setLayerSurfaceMode flips between uv + projective on the OBJ material', () => {
    makeToybox();
    setLayerKind(TID, 0, 'obj');
    // default (unset) → engine treats as 'uv'; explicit set persists.
    setLayerSurfaceMode(TID, 0, 'projective');
    expect(layers()[0]!.material!.surfaceMode).toBe('projective');
    setLayerSurfaceMode(TID, 0, 'uv');
    expect(layers()[0]!.material!.surfaceMode).toBe('uv');
    // unrecognised falls back to 'uv'.
    setLayerSurfaceMode(TID, 0, 'bogus' as unknown as 'uv');
    expect(layers()[0]!.material!.surfaceMode).toBe('uv');
  });

  it('projector numeric fields (projUseCamera / projPos* / projFov) ride setLayerMaterialField', () => {
    makeToybox();
    setLayerKind(TID, 0, 'obj');
    setLayerMaterialField(TID, 0, 'projUseCamera', 1);
    setLayerMaterialField(TID, 0, 'projPosZ', 2.5);
    setLayerMaterialField(TID, 0, 'projFov', 1.1);
    const mat = layers()[0]!.material!;
    expect(mat.projUseCamera).toBe(1);
    expect(mat.projPosZ).toBe(2.5);
    expect(mat.projFov).toBe(1.1);
  });
});

// #1708 — a custom source now HAS params, so setting one must seed them.
//
// Against a REAL Y.Doc specifically because the second write mutates an
// already-integrated `layer.params`: seeding it by spread-and-reassign is the
// "Type already integrated" trap, so this is the tier that can catch it.
//
// ⚠ SCOPE: this covers what the MUTATOR writes. It says nothing about whether
// the FADERS appear (the card) or the UNIFORM moves (the engine).

describe('setLayerShaderSource seeds the custom source own param defaults', () => {
  const CUSTOM = `uniform float glow;  // @param(0, 4, 1.5, linear)
uniform float bias;  // @param(-1, 1, 0)
void main() { }
`;

  it('replaces the previous content params with the loaded source defaults', () => {
    makeToybox();
    setLayerContent(TID, 0, DEFAULT_CONTENT_ID); // scale/speed from the manifest
    expect(Object.keys(layers()[0]!.params).sort()).toEqual(['scale', 'speed']);

    setLayerShaderSource(TID, 0, CUSTOM, 'glowy.glsl');
    expect(layers()[0]!.shaderSrc).toBe(CUSTOM);
    expect(layers()[0]!.shaderName).toBe('glowy.glsl');
    // The stale bundled keys are GONE — a leftover `scale` under a source that
    // declares a different range is exactly the fader-outside-its-travel bug.
    expect(Object.keys(layers()[0]!.params).sort()).toEqual(['bias', 'glow']);
    expect(layers()[0]!.params.glow).toBe(1.5);
    expect(layers()[0]!.params.bias).toBe(0);
  });

  it('clearing back to the bundled content restores THAT content defaults', () => {
    makeToybox();
    setLayerContent(TID, 0, DEFAULT_CONTENT_ID);
    setLayerShaderSource(TID, 0, CUSTOM, 'glowy.glsl');
    setLayerShaderSource(TID, 0, null, null);
    expect(layers()[0]!.shaderSrc).toBeNull();
    expect(Object.keys(layers()[0]!.params).sort()).toEqual(['scale', 'speed']);
    expect(layers()[0]!.params.scale).toBe(2);
  });

  it('a SECOND custom source re-seeds in place on the already-integrated Y type', () => {
    // The regression this tier exists for: layers/params are real Y types after
    // the first write, so the re-seed must clear-and-set, never reassign.
    makeToybox();
    setLayerShaderSource(TID, 0, CUSTOM, 'a.glsl');
    setLayerShaderSource(TID, 0, 'uniform float only; // @param(0,10,4)\nvoid main(){}', 'b.glsl');
    expect(Object.keys(layers()[0]!.params)).toEqual(['only']);
    expect(layers()[0]!.params.only).toBe(4);
  });

  it('NEGATIVE CONTROL: a source declaring NOTHING seeds an empty params map', () => {
    // The seeding must follow the SOURCE. If it invented params, or kept the
    // previous content's, this would not read empty.
    makeToybox();
    setLayerContent(TID, 0, DEFAULT_CONTENT_ID);
    setLayerShaderSource(TID, 0, 'void main() { }', 'bare.glsl');
    expect(Object.keys(layers()[0]!.params)).toEqual([]);
  });
});
