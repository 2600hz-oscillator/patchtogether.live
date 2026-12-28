// One undo for the screen, against the live store's real Y.Doc: the canvas
// manager and the per-clip-player managers in one order.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import * as store from '$lib/graph/store';
import { removePatchNode } from '$lib/graph/mutate';
import { getNodePosition, setNodePosition } from '$lib/multiplayer/layouts';
import type { ModuleNode } from '$lib/graph/types';
import { __test_resetClipUndo, clipCanRedo, clipUndo, clipUndoTransact } from './clip-undo';
import { announceDeleted, editStep, latestEdit, latestRedo, nameLatestEdit, onDeleted, onEditUndoChange, redoLatestEdit, undoLatestEdit } from './edit-undo';

const CP = 'cp-one-undo';
const node = (id: string, type = 'clipplayer') =>
  ({ id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {}, data: {} }) as unknown as ModuleNode;

const clip = (v: number, id = CP) =>
  clipUndoTransact(id, () => {
    (store.patch.nodes[id]!.data as { v?: number }).v = v;
  });
const readClipV = (id = CP) => (store.patch.nodes[id]?.data as { v?: number } | undefined)?.v;
const canvas = (x: number) =>
  store.ydoc.transact(() => {
    store.patch.nodes[CP]!.params.x = x;
  }, store.LOCAL_ORIGIN);
const readCanvasX = () => store.patch.nodes[CP]?.params.x;

let rack = 0;
beforeEach(() => {
  __test_resetClipUndo();
  store.bindRackspace(`edit-undo-${rack++}`);
  store.patch.nodes[CP] = node(CP);
});
afterEach(() => vi.useRealTimers());

describe('what a step did', () => {
  const facts = (step = latestEdit()) => editStep(step!)!.facts;
  const local = (fn: () => void) => {
    store.undoManager.stopCapturing();
    store.ydoc.transact(fn, store.LOCAL_ORIGIN);
  };
  const cable = (id: string) => ({ id, source: { nodeId: CP, portId: 'a' }, target: { nodeId: 'n', portId: 'b' }, sourceType: 'audio', targetType: 'audio' }) as never;

  it('says which modules were added, turned, moved, edited and taken out, and what happened to the cables', () => {
    local(() => void (store.patch.nodes.n = node('n', 'filter')));
    expect([...facts().added]).toEqual(['n']);
    local(() => void (store.patch.nodes.n!.params.cutoff = 3));
    expect([[...facts().turned], [...facts().added]]).toEqual([['n'], []]);
    local(() => void (store.patch.nodes.n!.position.x = 9));
    expect([...facts().moved]).toEqual(['n']);
    local(() => void ((store.patch.nodes.n!.data as Record<string, unknown>).columns = { 1: ['n'] }));
    expect(facts()).toMatchObject({ lanes: true, edited: new Set() });
    local(() => void (store.patch.edges.e = cable('e')));
    expect(facts()).toMatchObject({ cablesIn: 1, cablesOut: 0 });
    local(() => {
      delete store.patch.edges.e;
    });
    expect(facts()).toMatchObject({ cablesIn: 0, cablesOut: 1 });
    local(() => removePatchNode('n'));
    expect([...facts().removed]).toEqual(['n']);
    clip(1);
    expect([...facts().edited]).toEqual([CP]);
  });

  it('a name follows its step through undo and redo, and goes when the step grows', () => {
    canvas(1);
    nameLatestEdit('turn it up');
    undoLatestEdit();
    expect(editStep(latestRedo()!)!.name).toBe('turn it up');
    redoLatestEdit();
    expect(editStep(latestEdit()!)!.name).toBe('turn it up');
    canvas(2);
    canvas(3);
    expect(editStep(latestEdit()!)!.name).toBeUndefined();
    expect([...facts().turned]).toEqual([CP]);
  });

  it('undoing one step by itself never goes on to the one below', () => {
    canvas(1);
    store.undoManager.stopCapturing();
    const below = latestEdit()!;
    local(() => void (store.patch.nodes.n = node('n', 'filter')));
    const top = latestEdit()!;
    expect(undoLatestEdit(below), 'not the next one').toBe(false);
    // Somebody else takes that module out: nothing is left for its undo to do.
    store.ydoc.transact(() => {
      delete store.patch.nodes.n;
    }, 'peer');
    expect(undoLatestEdit(top)).toBe(false);
    expect(readCanvasX()).toBe(1);
    expect(latestEdit()).toBe(below);
    expect(undoLatestEdit(below)).toBe(true);
    expect(readCanvasX()).toBeUndefined();
  });
});

describe('one undo for the screen', () => {
  it('undoes the most recent edit, clip or canvas, and redoes in the same order', () => {
    canvas(1);
    clip(1);
    expect(undoLatestEdit()).toBe(true);
    expect([readCanvasX(), readClipV()], 'the clip edit was last').toEqual([1, undefined]);
    expect(undoLatestEdit()).toBe(true);
    expect([readCanvasX(), readClipV()]).toEqual([undefined, undefined]);
    expect(undoLatestEdit(), 'nothing left').toBe(false);

    expect(redoLatestEdit()).toBe(true);
    expect([readCanvasX(), readClipV()]).toEqual([1, undefined]);
    expect(redoLatestEdit()).toBe(true);
    expect([readCanvasX(), readClipV()]).toEqual([1, 1]);
    expect(redoLatestEdit()).toBe(false);
  });

  it('canvas, clip, canvas made in one burst are three steps, not two', () => {
    canvas(1);
    clip(1);
    canvas(2);
    undoLatestEdit();
    expect([readCanvasX(), readClipV()]).toEqual([1, 1]);
    undoLatestEdit();
    expect([readCanvasX(), readClipV()]).toEqual([1, undefined]);
  });

  it('a new edit anywhere ends redo, and leaves a clip player its own redo', () => {
    clip(1);
    undoLatestEdit();
    canvas(5);
    expect(redoLatestEdit(), 'the clip edit was undone before the new edit').toBe(false);
    expect(readClipV()).toBeUndefined();
    expect(clipCanRedo(CP), 'its own redo button still has it').toBe(true);
  });

  it('a step the clip player undid with its own button is not undone twice', () => {
    canvas(1);
    clip(1);
    clipUndo(CP);
    undoLatestEdit();
    expect(readCanvasX()).toBeUndefined();
    redoLatestEdit();
    redoLatestEdit();
    expect([readCanvasX(), readClipV()]).toEqual([1, 1]);
  });

  it('comes back through a deleted clip player: the module, then its clip edit', () => {
    clip(7);
    removePatchNode(CP);
    expect(store.patch.nodes[CP]).toBeUndefined();
    undoLatestEdit();
    expect(readClipV(), 'the module is back with its clip').toBe(7);
    undoLatestEdit();
    expect(readClipV(), 'and the clip edit undoes on the restored module').toBeUndefined();
    redoLatestEdit();
    expect(readClipV()).toBe(7);
  });

  it('forgets the rack that was left', () => {
    clip(1);
    canvas(1);
    store.bindRackspace(`edit-undo-${rack++}`);
    expect(undoLatestEdit()).toBe(false);
    store.patch.nodes[CP] = node(CP);
    canvas(3);
    expect(undoLatestEdit(), 'the new rack has its own').toBe(true);
    expect(readCanvasX()).toBeUndefined();
  });

  it('a move into a signed-in user’s layout undoes when it is tagged as an edit, and only then', () => {
    const at = () => getNodePosition(store.ydoc, 'me', CP, { x: 0, y: 0 });
    setNodePosition(store.ydoc, 'me', CP, { x: 10, y: 10 }); // an ordinary drag
    expect(undoLatestEdit()).toBe(false);
    store.ydoc.transact(() => setNodePosition(store.ydoc, 'me', CP, { x: 99, y: 99 }), store.LOCAL_ORIGIN);
    expect(at()).toEqual({ x: 99, y: 99 });
    undoLatestEdit();
    expect(at()).toEqual({ x: 10, y: 10 });
  });

  it('clearing the rack or swapping a cable undoes to exactly what was there, layouts included', () => {
    const { ydoc, patch, LOCAL_ORIGIN } = store;
    const cable = (id: string, from: string) =>
      ({ id, source: { nodeId: from, portId: 'out' }, target: { nodeId: CP, portId: 'in' }, sourceType: 'cv', targetType: 'cv' }) as never;
    ydoc.transact(() => {
      patch.nodes['cp-other'] = node('cp-other');
      patch.edges['old'] = cable('old', 'cp-other');
    });
    setNodePosition(ydoc, 'me', CP, { x: 10, y: 20 });
    setNodePosition(ydoc, 'you', CP, { x: 30, y: 40 });
    const all = () => ['nodes', 'edges', 'layouts'].map((m) => ydoc.getMap(m).toJSON());
    const before = all();

    ydoc.transact(() => {
      delete patch.edges['old'];
      patch.edges['new'] = cable('new', CP);
    }, LOCAL_ORIGIN);
    expect(all()).not.toEqual(before);
    undoLatestEdit();
    expect(all()).toEqual(before);

    store.undoManager.stopCapturing();
    ydoc.transact(() => {
      for (const id of Object.keys(patch.edges)) delete patch.edges[id];
      for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
    }, LOCAL_ORIGIN);
    // Dragged by a rack-mate after the clear: theirs, so undo leaves it.
    setNodePosition(ydoc, 'you', CP, { x: 50, y: 60 });
    undoLatestEdit();
    const [nodes, edges] = all();
    expect([nodes, edges]).toEqual(before.slice(0, 2));
    expect(getNodePosition(ydoc, 'me', CP, { x: 0, y: 0 })).toEqual({ x: 10, y: 20 });
    expect(getNodePosition(ydoc, 'you', CP, { x: 0, y: 0 })).toEqual({ x: 50, y: 60 });
  });

  it('latestEdit names the step the message’s Undo button is for, until something else is edited', () => {
    const seen: unknown[] = [];
    const off = onDeleted(() => seen.push(latestEdit()));
    clip(1);
    announceDeleted();
    off();
    expect(seen).toEqual([latestEdit()]);
    let changes = 0;
    const stop = onEditUndoChange(() => changes++);
    canvas(1);
    stop();
    expect(changes).toBeGreaterThan(0);
    expect(latestEdit()).not.toBe(seen[0]);
  });

  it('in a room, undo takes back your own edit and leaves a later one by somebody else', () => {
    const { ydoc, patch, LOCAL_ORIGIN } = store;
    patch.nodes['mine'] = node('mine');
    patch.nodes['theirs'] = node('theirs');
    // The other browser: its own document, linked both ways.
    const them = new Y.Doc();
    const link = {};
    const send = (from: Y.Doc, to: Y.Doc) => Y.applyUpdate(to, Y.encodeStateAsUpdate(from, Y.encodeStateVector(to)), link);
    send(ydoc, them);

    ydoc.transact(() => { delete patch.nodes['mine']; }, LOCAL_ORIGIN);
    send(ydoc, them);
    them.getMap('nodes').delete('theirs');
    const layout = new Y.Map();
    layout.set(CP, { x: 7, y: 7 });
    them.getMap('layouts').set('them', layout);
    send(them, ydoc);

    const has = (doc: Y.Doc) => ['mine', 'theirs'].map((id) => doc.getMap('nodes').has(id));
    expect(has(ydoc)).toEqual([false, false]);
    expect(undoLatestEdit()).toBe(true);
    send(ydoc, them);
    for (const doc of [ydoc, them]) {
      expect(has(doc)).toEqual([true, false]);
      expect(getNodePosition(doc, 'them', CP, { x: 0, y: 0 })).toEqual({ x: 7, y: 7 });
    }
    expect(undoLatestEdit(), 'their edits were never yours to undo').toBe(false);
    them.destroy();
  });
});
