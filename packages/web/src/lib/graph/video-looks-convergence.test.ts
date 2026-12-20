// RULE 2 of video-looks.ts, proved with two real docs: a recall is safe to do
// twice.
//
// Every browser in a room runs the clip engine, so two of them can apply the
// same look in the same instant — each to its own copy of the doc, before
// either has heard from the other. When their updates then cross, both docs
// must end up equal to the saved look, with no array doubled.
//
// Real `syncedStore` + `Y.Doc`, never a mock: the failure this guards against
// lives in how Yjs merges two concurrent ARRAY edits, which no plain-object
// test can show. The negative control at the bottom applies the same look the
// naive way and shows the doubled array, so the instrument is known to see it.

import { describe, it, expect } from 'vitest';
import * as Y from 'yjs';
import { syncedStore, getYjsDoc } from '@syncedstore/core';
import {
  VIDEO_LOOK_POOL_MIN_CHARS,
  applyLook,
  captureLook,
  collectHandleIds,
  collectLookFileRefs,
  isVideoLookShape,
  lookStatus,
  plainClone,
  poolSubsetFor,
  resolvePoolRefs,
  unreferencedPoolKeys,
  type LookNodeLike,
  type VideoLook,
  type VideoLookPool,
} from './video-looks';
import type { ModuleNode } from './types';

type Store = { nodes: Record<string, ModuleNode> };

/** The two data shapes the fixtures use, so the tests can reach into them. */
interface TbData {
  layers: { kind: string; params: Record<string, number>; imageBytes?: string }[];
  combine: { nodes: unknown[]; edges: unknown[] };
  cvInputs: Record<string, { scale: number; offset: number }>;
}
interface PbData {
  assets: (string | null)[];
  assetNames: (string | null)[];
}

function peer() {
  const store = syncedStore<Store>({ nodes: {} });
  return { store, doc: getYjsDoc(store) };
}

/** Send everything `from` has to `to`. */
function sync(from: Y.Doc, to: Y.Doc): void {
  Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)));
}

const PICTURE_1 = 'P1'.repeat(VIDEO_LOOK_POOL_MIN_CHARS);
const PICTURE_2 = 'P2'.repeat(VIDEO_LOOK_POOL_MIN_CHARS);

function tbData(p: ReturnType<typeof peer>): TbData {
  return p.store.nodes['tb']!.data as unknown as TbData;
}
function pbData(p: ReturnType<typeof peer>): PbData {
  return p.store.nodes['pb']!.data as unknown as PbData;
}

function seed(p: ReturnType<typeof peer>): void {
  p.doc.transact(() => {
    p.store.nodes['tb'] = {
      id: 'tb',
      type: 'toybox',
      domain: 'video',
      position: { x: 0, y: 4500 },
      params: {},
      data: {
        layers: [
          { kind: 'gen', contentId: 'noise-fbm', params: { speed: 0.5 } },
          { kind: 'image', contentId: null, params: {}, imageBytes: PICTURE_1 },
        ],
        combine: { nodes: [{ id: 'out', kind: 'output', x: 1, y: 2 }], edges: [{ id: 'e1', from: 'src0', to: 'out', toPort: 'in0' }] },
        cvInputs: { cv1: { scale: 0.25, offset: 0 } },
      },
    } as unknown as ModuleNode;
    p.store.nodes['pb'] = {
      id: 'pb',
      type: 'picturebox',
      domain: 'video',
      position: { x: 300, y: 4500 },
      params: { gain: 1 },
      data: { assets: [PICTURE_1, null, null], assetNames: ['one.jpg', null, null] },
    } as unknown as ModuleNode;
    p.store.nodes['bd'] = {
      id: 'bd',
      type: 'backdraft',
      domain: 'video',
      position: { x: 600, y: 4500 },
      params: { feedback: 0.7, zoom: 1.1 },
    } as unknown as ModuleNode;
  });
}

/** Change everything a look holds: knobs, nested values, array lengths, media. */
function perturb(p: ReturnType<typeof peer>): void {
  p.doc.transact(() => {
    const tb = tbData(p);
    tb.layers[0]!.params.speed = 4;
    tb.layers[1]!.imageBytes = PICTURE_2;
    tb.combine.edges = []; // an array whose LENGTH changes
    tb.combine.nodes = [{ id: 'out', kind: 'output', x: 9, y: 9 }, { id: 'op', kind: 'mix', x: 5, y: 5 }];
    tb.cvInputs.cv2 = { scale: -1, offset: 0.5 }; // a key added since the save
    const pb = pbData(p);
    pb.assets = [PICTURE_2, PICTURE_1, null];
    pb.assetNames = ['two.jpg', 'one.jpg', null];
    p.store.nodes['pb']!.params.gain = 2;
    p.store.nodes['bd']!.params.feedback = 0.1;
  });
}

function nodesJson(p: ReturnType<typeof peer>): unknown {
  return plainClone(p.store.nodes);
}

function setup() {
  const a = peer();
  const b = peer();
  seed(a);
  sync(a.doc, b.doc);
  // Save the look from the seeded state.
  const nodes = Object.values(a.store.nodes) as unknown as LookNodeLike[];
  const { look, poolAdds } = captureLook(nodes, { id: 'L', paramDefaults: () => undefined, pool: undefined });
  const savedState = nodesJson(a);
  // Both peers then drift to the SAME different state.
  perturb(a);
  sync(a.doc, b.doc);
  expect(nodesJson(b)).toEqual(nodesJson(a));
  expect(nodesJson(a)).not.toEqual(savedState);
  return { a, b, look: plainClone(look), pool: poolAdds, savedState };
}

function recall(p: ReturnType<typeof peer>, look: VideoLook, pool: VideoLookPool): void {
  p.doc.transact(() => {
    applyLook(look, (id) => p.store.nodes[id] as unknown as LookNodeLike | undefined, pool);
  });
}

describe('a look recall converges when two browsers apply it at once', () => {
  it('one browser applies: the other receives the saved state', () => {
    const { a, b, look, pool, savedState } = setup();
    recall(a, look, pool);
    expect(nodesJson(a)).toEqual(savedState);
    sync(a.doc, b.doc);
    expect(nodesJson(b)).toEqual(savedState);
  });

  it('both apply before hearing from each other: both end on the saved state, no array doubled', () => {
    const { a, b, look, pool, savedState } = setup();
    recall(a, look, pool);
    recall(b, look, pool); // concurrent: b has not seen a's recall
    sync(a.doc, b.doc);
    sync(b.doc, a.doc);
    expect(nodesJson(a)).toEqual(nodesJson(b));
    expect(nodesJson(a)).toEqual(savedState);
    const tb = tbData(a);
    expect(tb.layers).toHaveLength(2);
    expect(tb.combine.nodes).toHaveLength(1);
    expect(tb.combine.edges).toHaveLength(1);
    expect(pbData(a).assets).toHaveLength(3);
  });

  it('a second recall on top of the first writes nothing', () => {
    const { a, look, pool } = setup();
    recall(a, look, pool);
    let updates = 0;
    a.doc.on('update', () => updates++);
    recall(a, look, pool);
    expect(updates).toBe(0);
  });

  it('a late browser that applies after the first one landed changes nothing', () => {
    const { a, b, look, pool, savedState } = setup();
    recall(a, look, pool);
    sync(a.doc, b.doc);
    let updates = 0;
    b.doc.on('update', () => updates++);
    recall(b, look, pool);
    expect(updates).toBe(0);
    expect(nodesJson(b)).toEqual(savedState);
  });

  it('three browsers, updates crossing in a different order, still agree', () => {
    const { a, b, look, pool, savedState } = setup();
    const c = peer();
    sync(a.doc, c.doc);
    recall(c, look, pool);
    recall(a, look, pool);
    recall(b, look, pool);
    sync(c.doc, a.doc);
    sync(b.doc, c.doc);
    sync(a.doc, b.doc);
    sync(b.doc, a.doc);
    sync(a.doc, c.doc);
    expect(nodesJson(a)).toEqual(savedState);
    expect(nodesJson(b)).toEqual(savedState);
    expect(nodesJson(c)).toEqual(savedState);
  });

  it('the readers work on a look that is itself LIVE in the doc (arrays included)', () => {
    // The app stores looks in the Y.Doc and reads them in place: the cell
    // view, the pool sweep and the file guard all walk a live look. A live
    // array must be walked by index — its iterator yields raw Yjs children.
    const { a, look, pool } = setup();
    const withFile = plainClone(look);
    withFile.modules['vv'] = {
      type: 'videovarispeed',
      params: {},
      data: { fileMeta: { name: 'a.mp4', handleId: 'hA' }, slotMeta: [{ name: 'a.mp4', handleId: 'hA' }, null, { name: 'b.mp4', handleId: 'hB' }] },
    };
    a.doc.transact(() => {
      // Park the look inside a clip player's data, the way the app holds it.
      a.store.nodes['clip'] = {
        id: 'clip', type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
        data: { videoLooks: { '0': withFile } },
      } as unknown as ModuleNode;
    });
    const liveLooks = (a.store.nodes['clip']!.data as unknown as { videoLooks: Record<string, VideoLook> }).videoLooks;
    const live = liveLooks['0']!;
    expect(isVideoLookShape(live)).toBe(true);
    expect(unreferencedPoolKeys(liveLooks, { ...pool, orphan: 'x' })).toEqual(['orphan']);
    expect([...collectHandleIds(liveLooks)].sort()).toEqual(['hA', 'hB']);
    expect(collectLookFileRefs(liveLooks).map((r) => r.handleId).sort()).toEqual(['hA', 'hB']);
    expect(Object.keys(poolSubsetFor(live, pool)).sort()).toEqual(Object.keys(pool).sort());
    // …and comparing a LIVE saved look against the live modules reads right:
    // setup() left the modules changed, so it differs; after a recall of the
    // look the three modules that exist match it again. (The recall applies a
    // plain COPY, as the app does: a live value cannot be written into a
    // second place in the doc.)
    const get = (id: string) => a.store.nodes[id] as unknown as LookNodeLike | undefined;
    expect(lookStatus(live, get, pool).differs).toBe(true);
    a.doc.transact(() => {
      applyLook(plainClone(live), get, pool);
    });
    const st = lookStatus(live, get, pool);
    expect(st.total).toBe(4);
    expect(st.missing, "'vv' is named by this look and is not in the doc").toBe(1);
    expect(st.differs).toBe(false);
    expect(plainClone(tbData(a))).toEqual(resolvePoolRefs(look.modules['tb']!.data, pool));
  });

  it('NEGATIVE CONTROL: applying the same look by editing arrays in place doubles them', () => {
    // The naive recall: empty each array and push the saved elements back.
    // Each browser's push is a separate insert, and Yjs keeps both.
    const { a, b, look, pool } = setup();
    const naive = (p: ReturnType<typeof peer>): void => {
      p.doc.transact(() => {
        const live = tbData(p).combine.nodes;
        const want = resolvePoolRefs((look.modules['tb']!.data!.combine as Record<string, unknown>).nodes, pool) as unknown[];
        live.splice(0, live.length);
        for (const el of want) live.push(el);
      });
    };
    naive(a);
    naive(b);
    sync(a.doc, b.doc);
    sync(b.doc, a.doc);
    const merged = tbData(a).combine.nodes;
    expect(merged.length).toBe(2); // one saved element, twice — the bug the real apply cannot produce
  });
});
