// The pure look model: capture, the media pool, apply and compare.
//
// Everything here runs on plain objects. The same functions run on the live
// SyncedStore proxies in the app; `video-looks-convergence.test.ts` covers
// that side with real Y.Docs.

import { describe, it, expect } from 'vitest';
import {
  VIDEO_LOOK_EXCLUDED_DATA_KEYS,
  VIDEO_LOOK_EXCLUDED_TYPES,
  VIDEO_LOOK_POOL_MIN_CHARS,
  applyLook,
  applyLookModule,
  captureLook,
  captureLookModule,
  coerceVideoLook,
  collectHandleIds,
  internString,
  isPoolRef,
  lookCapturesType,
  lookStatus,
  plainClone,
  poolKeyFor,
  poolSubsetFor,
  resolvePoolRefs,
  unreferencedPoolKeys,
  type LookNodeLike,
  type VideoLookPool,
} from './video-looks';

const BIG_A = 'A'.repeat(VIDEO_LOOK_POOL_MIN_CHARS + 10);
const BIG_B = 'B'.repeat(VIDEO_LOOK_POOL_MIN_CHARS + 10);

/** A toybox-shaped node: nested objects, an array of objects, a long string. */
function toybox(): LookNodeLike {
  return {
    id: 'tb',
    type: 'toybox',
    domain: 'video',
    params: {},
    data: {
      name: 'my toybox',
      previewCollapsed: true,
      layers: [
        { kind: 'gen', contentId: 'noise-fbm', params: { speed: 0.5, scale: 2 } },
        { kind: 'image', contentId: null, params: {}, imageBytes: BIG_A, imageName: 'a.jpg' },
      ],
      combine: { nodes: [{ id: 'out', kind: 'output', x: 1, y: 2 }], edges: [] },
      cvInputs: { cv1: { scale: 0.25, offset: 0.1 } },
    },
  };
}

function backdraft(): LookNodeLike {
  return { id: 'bd', type: 'backdraft', domain: 'video', params: { feedback: 0.7, zoom: 1.1 }, data: { fullFrame: false } };
}

const noDefaults = (): undefined => undefined;

describe('capture', () => {
  it('captures every knob, filling in declared defaults the store never wrote', () => {
    const adds: VideoLookPool = {};
    const m = captureLookModule(backdraft(), { feedback: 0.5, zoom: 1, mix: 0.3 }, undefined, adds);
    // feedback/zoom are the live values; mix was never written, so its default
    // is what the look records — a recall can put it back there.
    expect(m.params).toEqual({ feedback: 0.7, zoom: 1.1, mix: 0.3 });
  });

  it('drops non-finite and non-number params', () => {
    const n: LookNodeLike = { id: 'x', type: 'lines', params: { amp: 1, bad: Number.NaN, s: 'no' } };
    expect(captureLookModule(n, undefined, undefined, {}).params).toEqual({ amp: 1 });
  });

  it('leaves the view, layout and identity keys out', () => {
    const m = captureLookModule(toybox(), undefined, undefined, {});
    expect(m.data).toBeDefined();
    for (const k of VIDEO_LOOK_EXCLUDED_DATA_KEYS) expect(m.data).not.toHaveProperty(k);
    expect(Object.keys(m.data!).sort()).toEqual(['combine', 'cvInputs', 'layers']);
  });

  it('omits data entirely when only excluded keys were there', () => {
    expect(captureLookModule(backdraft(), undefined, undefined, {}).data).toBeUndefined();
  });

  it('moves a long string to the pool and keeps a reference', () => {
    const adds: VideoLookPool = {};
    const m = captureLookModule(toybox(), undefined, undefined, adds);
    const layer = (m.data!.layers as Record<string, unknown>[])[1]!;
    expect(isPoolRef(layer.imageBytes)).toBe(true);
    expect(Object.values(adds)).toEqual([BIG_A]);
    // short strings stay where they are
    expect(layer.imageName).toBe('a.jpg');
  });

  it('is a copy: changing the node afterwards does not change the look', () => {
    const n = toybox();
    const m = captureLookModule(n, undefined, undefined, {});
    ((n.data!.cvInputs as Record<string, { scale: number }>).cv1!).scale = -1;
    expect((m.data!.cvInputs as Record<string, { scale: number }>).cv1!.scale).toBe(0.25);
  });

  it('captureLook skips the types a look never holds', () => {
    const nodes: LookNodeLike[] = [
      toybox(),
      { id: 'out', type: 'videoOut', domain: 'video', params: {}, data: { detached: true } },
      { id: 'rec', type: 'recorderbox', domain: 'video', params: {} },
      { id: 'cp', type: 'clipplayer', domain: 'audio', params: {}, data: { clips: {} } },
      { id: 'dm', type: 'doom', domain: 'video', params: {}, data: { anything: 1 } },
      { id: 'cs', type: 'controlSurface', domain: 'meta', params: {}, data: { bindings: [] } },
      { id: 'lfo', type: 'lfo', domain: 'audio', params: { rate: 2 } },
    ];
    const { look } = captureLook(nodes, { id: 'L1', paramDefaults: noDefaults, pool: undefined });
    expect(Object.keys(look.modules).sort()).toEqual(['lfo', 'tb']);
    expect(look.id).toBe('L1');
    expect(look.v).toBe(1);
  });

  it('DOOM is excluded by name', () => {
    // AGENTS.md boundary 1: nothing here may become a writer of DOOM state.
    expect(VIDEO_LOOK_EXCLUDED_TYPES).toContain('doom');
    expect(lookCapturesType('doom', 'video')).toBe(false);
    expect(lookCapturesType('backdraft', 'video')).toBe(true);
    expect(lookCapturesType('lfo', 'audio')).toBe(true);
    expect(lookCapturesType('controlSurface', 'meta')).toBe(false);
  });
});

describe('the media pool', () => {
  it('the same string gets the same key, a different one a different key', () => {
    expect(poolKeyFor(BIG_A)).toBe(poolKeyFor('A'.repeat(BIG_A.length)));
    expect(poolKeyFor(BIG_A)).not.toBe(poolKeyFor(BIG_B));
  });

  it('interning twice stores once', () => {
    const adds: VideoLookPool = {};
    const k1 = internString(BIG_A, undefined, adds);
    const k2 = internString(BIG_A, undefined, adds);
    expect(k1).toBe(k2);
    expect(Object.keys(adds)).toHaveLength(1);
  });

  it('a string already in the stored pool is not added again', () => {
    const key = poolKeyFor(BIG_A);
    const adds: VideoLookPool = {};
    expect(internString(BIG_A, { [key]: BIG_A }, adds)).toBe(key);
    expect(adds).toEqual({});
  });

  it('two different strings that land on one key do not overwrite each other', () => {
    // Force the collision: the stored pool already holds OTHER content under
    // the key BIG_A hashes to.
    const key = poolKeyFor(BIG_A);
    const adds: VideoLookPool = {};
    const got = internString(BIG_A, { [key]: BIG_B }, adds);
    expect(got).not.toBe(key);
    expect(adds[got]).toBe(BIG_A);
  });

  it('eight scenes holding the same picture store it once', () => {
    let pool: VideoLookPool = {};
    const looks: Record<string, unknown> = {};
    for (let slot = 0; slot < 8; slot++) {
      const { look, poolAdds } = captureLook([toybox()], { id: `L${slot}`, paramDefaults: noDefaults, pool });
      pool = { ...pool, ...poolAdds };
      looks[String(slot)] = look;
    }
    expect(Object.keys(pool)).toHaveLength(1);
    // …and the looks themselves stay small: none of them holds the picture.
    expect(JSON.stringify(looks)).not.toContain(BIG_A);
    expect(JSON.stringify(looks).length).toBeLessThan(8 * 800);
  });

  it('resolve puts the strings back, and reports a reference whose entry is gone', () => {
    const adds: VideoLookPool = {};
    const m = captureLookModule(toybox(), undefined, undefined, adds);
    const back = resolvePoolRefs(m.data, adds) as { layers: { imageBytes: string }[] };
    expect(back.layers[1]!.imageBytes).toBe(BIG_A);
    const missing = new Set<string>();
    const holed = resolvePoolRefs(m.data, {}, missing) as { layers: { imageBytes: unknown }[] };
    expect(holed.layers[1]!.imageBytes).toBeNull();
    expect(missing.size).toBe(1);
  });

  it('finds the pool entries no look points at any more', () => {
    const adds: VideoLookPool = {};
    const { look } = captureLook([toybox()], { id: 'L', paramDefaults: noDefaults, pool: undefined });
    captureLookModule(toybox(), undefined, undefined, adds);
    const pool = { ...adds, orphan: BIG_B };
    expect(unreferencedPoolKeys({ '0': look }, pool)).toEqual(['orphan']);
    expect(unreferencedPoolKeys({}, pool).sort()).toEqual(Object.keys(pool).sort());
    expect(Object.keys(poolSubsetFor(look, pool))).toEqual(Object.keys(adds));
  });
});

describe('apply', () => {
  function saved() {
    const adds: VideoLookPool = {};
    const m = captureLookModule(toybox(), undefined, undefined, adds);
    return { m, pool: adds };
  }

  it('writes nothing when the module already matches', () => {
    const { m, pool } = saved();
    const live = toybox();
    expect(applyLookModule(live, m, pool)).toBe(0);
    expect(applyLookModule(live, m, pool, { dryRun: true })).toBe(0);
  });

  it('puts a changed knob, a nested value and a long string back', () => {
    const b = backdraft();
    const mb = captureLookModule(b, undefined, undefined, {});
    b.params!.feedback = 0.1;
    expect(applyLookModule(b, mb, undefined)).toBe(1);
    expect(b.params!.feedback).toBe(0.7);

    const { m, pool } = saved();
    const live = toybox();
    const layers = live.data!.layers as Record<string, unknown>[];
    (layers[0]!.params as Record<string, number>).speed = 9;
    layers[1]!.imageBytes = BIG_B;
    (live.data!.cvInputs as Record<string, { scale: number }>).cv1!.scale = -1;
    expect(applyLookModule(live, m, pool)).toBe(3);
    expect(live).toEqual(toybox());
  });

  it('goes INTO a same-length array of objects instead of replacing it', () => {
    const { m, pool } = saved();
    const live = toybox();
    const layers = live.data!.layers as Record<string, unknown>[];
    const layer0 = layers[0];
    (layer0!.params as Record<string, number>).speed = 9;
    applyLookModule(live, m, pool);
    // Same array, same element object: the write landed on a key inside it.
    expect(live.data!.layers).toBe(layers);
    expect((live.data!.layers as unknown[])[0]).toBe(layer0);
  });

  it('replaces an array of primitives whole, at the key that holds it', () => {
    const n: LookNodeLike = { id: 'p', type: 'picturebox', params: {}, data: { assets: ['a', null, 'c'], corners: [[0, 0], [1, 1]] } };
    const m = captureLookModule(n, undefined, undefined, {});
    const before = n.data!.assets;
    (n.data!.assets as unknown[])[1] = 'x';
    (n.data!.corners as number[][])[1]![0] = 5;
    expect(applyLookModule(n, m, undefined)).toBe(2);
    expect(n.data).toEqual({ assets: ['a', null, 'c'], corners: [[0, 0], [1, 1]] });
    expect(n.data!.assets).not.toBe(before); // a fresh array, set at the `assets` key
  });

  it('replaces an array whose length changed', () => {
    const n: LookNodeLike = { id: 'm', type: 'mappy', params: {}, data: { surfaces: [{ a: 1 }, { a: 2 }] } };
    const m = captureLookModule(n, undefined, undefined, {});
    (n.data!.surfaces as unknown[]).push({ a: 3 });
    applyLookModule(n, m, undefined);
    expect(n.data!.surfaces).toEqual([{ a: 1 }, { a: 2 }]);
  });

  it('removes a key that was added since the save', () => {
    const { m, pool } = saved();
    const live = toybox();
    live.data!.cvRoutes = { cv1: { target: 'layer0', param: 'speed' } };
    (live.data!.cvInputs as Record<string, unknown>).cv2 = { scale: 1, offset: 0 };
    expect(applyLookModule(live, m, pool)).toBe(2);
    expect(live).toEqual(toybox());
  });

  it('never writes or deletes an excluded key', () => {
    const { m, pool } = saved();
    const live = toybox();
    live.data!.name = 'renamed since';
    live.data!.previewCollapsed = false;
    live.data!.channel = 3;
    live.data!.rackLocked = true;
    expect(applyLookModule(live, m, pool, { dryRun: true })).toBe(0);
    expect(applyLookModule(live, m, pool)).toBe(0);
    expect(live.data!.name).toBe('renamed since');
    expect(live.data!.channel).toBe(3);
    expect(live.data!.rackLocked).toBe(true);
  });

  it('leaves a knob alone that did not exist when the look was saved', () => {
    const b = backdraft();
    const m = captureLookModule(b, undefined, undefined, {});
    b.params!.newKnob = 0.9;
    expect(applyLookModule(b, m, undefined)).toBe(0);
    expect(b.params!.newKnob).toBe(0.9);
  });

  it('a knob the live module never stored sits at its default: no difference, no write', () => {
    // The look saved EVERY knob, the untouched one at its declared default.
    const defaults = { amount: 0.5, untouched: 0.25 };
    const node: LookNodeLike = { id: 'fx', type: 'fx', params: { amount: 0.9 } };
    const saved = captureLookModule(node, defaults, undefined, {});
    expect(saved.params).toEqual({ amount: 0.9, untouched: 0.25 });
    // Right after the save nothing differs…
    expect(applyLookModule(node, saved, undefined, { dryRun: true, paramDefaults: defaults })).toBe(0);
    // …and a recall writes nothing (no `untouched` key appears).
    expect(applyLookModule(node, saved, undefined, { paramDefaults: defaults })).toBe(0);
    expect(node.params).toEqual({ amount: 0.9 });
    // NEGATIVE CONTROL: without the defaults the same module reads as changed
    // (this is the bug the defaults are passed in to prevent).
    expect(applyLookModule(node, saved, undefined, { dryRun: true })).toBe(1);
    // The knob is turned afterwards → it IS a difference, and the recall puts
    // the default back.
    node.params!.untouched = 0.8;
    expect(applyLookModule(node, saved, undefined, { dryRun: true, paramDefaults: defaults })).toBe(1);
    expect(applyLookModule(node, saved, undefined, { paramDefaults: defaults })).toBe(1);
    expect(node.params).toEqual({ amount: 0.9, untouched: 0.25 });
    // A knob saved OFF its default, missing live, is written.
    const bare: LookNodeLike = { id: 'fx', type: 'fx', params: {} };
    expect(applyLookModule(bare, saved, undefined, { paramDefaults: defaults })).toBe(1);
    expect(bare.params).toEqual({ amount: 0.9 });
  });

  it('creates the data object on a module that has none', () => {
    const { m, pool } = saved();
    const live: LookNodeLike = { id: 'tb', type: 'toybox', params: {} };
    expect(applyLookModule(live, m, pool)).toBeGreaterThan(0);
    const want = toybox().data!;
    delete want.name;
    delete want.previewCollapsed;
    expect(live.data).toEqual(want);
  });

  it('does not write a hole over a value whose pool entry is gone', () => {
    const { m } = saved();
    const live = toybox();
    (live.data!.layers as Record<string, unknown>[])[1]!.imageBytes = BIG_B;
    // The pool lost the entry: the live picture stays, and it is not reported
    // as a difference (no recall could ever clear it).
    expect(applyLookModule(live, m, {})).toBe(0);
    expect((live.data!.layers as Record<string, unknown>[])[1]!.imageBytes).toBe(BIG_B);
  });

  it('skips a module whose type changed since the save', () => {
    const { m, pool } = saved();
    const live = { ...toybox(), type: 'lines' };
    live.params = { amp: 1 };
    expect(applyLookModule(live, m, pool)).toBe(0);
  });

  it('applyLook reports what it wrote and what it had to skip', () => {
    const nodes: Record<string, LookNodeLike> = { tb: toybox(), bd: backdraft() };
    const { look, poolAdds } = captureLook(Object.values(nodes), { id: 'L', paramDefaults: noDefaults, pool: undefined });
    nodes.bd!.params!.zoom = 3;
    delete nodes.tb;
    const r = applyLook(look, (id) => nodes[id], poolAdds);
    expect(r).toEqual({ written: ['bd'], skipped: ['tb'] });
    expect(nodes.bd!.params!.zoom).toBe(1.1);
  });
});

describe('lookStatus — what the cell shows', () => {
  it('counts modules, missing ones, and whether anything differs', () => {
    const nodes: Record<string, LookNodeLike> = { tb: toybox(), bd: backdraft() };
    const { look, poolAdds } = captureLook(Object.values(nodes), { id: 'L', paramDefaults: noDefaults, pool: undefined });
    const get = (id: string) => nodes[id];
    expect(lookStatus(look, get, poolAdds)).toEqual({ total: 2, missing: 0, differs: false });
    nodes.bd!.params!.zoom = 3;
    expect(lookStatus(look, get, poolAdds)).toEqual({ total: 2, missing: 0, differs: true });
    // compare:false is the cheap read a cell that is NOT on uses
    expect(lookStatus(look, get, poolAdds, { compare: false }).differs).toBe(false);
    delete nodes.tb;
    expect(lookStatus(look, get, poolAdds).missing).toBe(1);
    expect(lookStatus(undefined, get, poolAdds)).toEqual({ total: 0, missing: 0, differs: false });
  });

  it('a change to an excluded key is not a difference', () => {
    const nodes: Record<string, LookNodeLike> = { tb: toybox() };
    const { look, poolAdds } = captureLook(Object.values(nodes), { id: 'L', paramDefaults: noDefaults, pool: undefined });
    nodes.tb!.data!.previewCollapsed = false;
    nodes.tb!.data!.name = 'x';
    expect(lookStatus(look, (id) => nodes[id], poolAdds).differs).toBe(false);
  });
});

describe('reading a stored look', () => {
  it('accepts a look and returns a plain copy', () => {
    const { look } = captureLook([backdraft()], { id: 'L', paramDefaults: noDefaults, pool: undefined });
    const got = coerceVideoLook(look);
    expect(got).toEqual(look);
    expect(got).not.toBe(look);
  });

  it('rejects anything that is not a look', () => {
    expect(coerceVideoLook(null)).toBeNull();
    expect(coerceVideoLook({})).toBeNull();
    expect(coerceVideoLook({ v: 2, id: 'x', modules: {} })).toBeNull();
    expect(coerceVideoLook({ v: 1, id: '', modules: {} })).toBeNull();
    expect(coerceVideoLook({ v: 1, id: 'x', modules: { a: { type: 't' } } })).toBeNull();
  });

  it('finds every local video file a look names', () => {
    const n: LookNodeLike = {
      id: 'vv',
      type: 'videovarispeed',
      params: {},
      data: {
        fileMeta: { name: 'a.mp4', handleId: 'h-a' },
        slotMeta: [{ name: 'a.mp4', handleId: 'h-a' }, null, { name: 'b.mp4', handleId: 'h-b' }],
      },
    };
    const { look } = captureLook([n], { id: 'L', paramDefaults: noDefaults, pool: undefined });
    expect([...collectHandleIds({ '0': look })].sort()).toEqual(['h-a', 'h-b']);
    expect(collectHandleIds(plainClone({ handleId: '' })).size).toBe(0);
  });
});
