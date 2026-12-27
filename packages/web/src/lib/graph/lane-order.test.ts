// Undoing a delete puts a module back where it was in its lane, on the real
// store, undo stack and reconciler. The order also decides the audio chain.

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import '$lib/audio/modules';
import { getModuleDef } from '$lib/audio/module-registry';
import { redoLatestEdit, undoLatestEdit } from '$lib/control/edit-undo';
import { LOCAL_ORIGIN, patch, undoManager, ydoc } from './store';
import type { ModuleNode } from './types';
import { leaveLanes, writeOrder } from './lane-order';
import { removePatchNode, removePatchNodeBridging } from './mutate';
import {
  PINNED_MIXER_ID,
  __resetColumnReconcileBudget,
  reconcileColumns,
  type ColumnDefResolver,
} from './column-reconcile';

type Orders = { columns: Record<string, string[]>; sends: Record<string, string[]> };
const def: ColumnDefResolver = (t) => getModuleDef(t) as never;
const ordersOf = (d: Y.Doc) =>
  (d.getMap('nodes').toJSON() as Record<string, { data: Orders }>)[PINNED_MIXER_ID]!.data;
const lane = (n = 1, d = ydoc) => ordersOf(d).columns[String(n)];
const cables = () => Object.keys(patch.edges).filter((id) => id.startsWith('wcol-e-')).sort();

function add(id: string, type: string, data: Record<string, unknown>): void {
  patch.nodes[id] = { id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {}, data } as ModuleNode;
}
/** What the canvas does after any change to the graph, this person's or a peer's. */
const settle = () => reconcileColumns(def);
const undo = () => { undoLatestEdit(); settle(); };
const redo = () => { redoLatestEdit(); settle(); };

beforeEach(() => {
  __resetColumnReconcileBudget();
  // Ids that do not sort in lane order, so a list rebuilt from scratch shows.
  ydoc.transact(() => {
    add(PINNED_MIXER_ID, 'mixmstrs', { pinned: true, columns: { '1': ['z-synth', 'a-fx', 'm-fx'] }, sends: { '1': ['s2', 's1'] } });
    add('z-synth', 'tidyVco', { channel: 1 });
    add('a-fx', 'filter', { channel: 1 });
    add('m-fx', 'filter', { channel: 1 });
    add('s2', 'filter', { sendSlot: 1 });
    add('s1', 'filter', { sendSlot: 1 });
  });
  settle();
  undoManager.clear();
});
afterEach(() => {
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
  for (const id of Object.keys(patch.edges)) delete patch.edges[id];
  undoManager.clear();
});

describe('undoing a delete', () => {
  it.each([['z-synth'], ['a-fx'], ['m-fx']])('%s comes back in its place, again after redo and undo, with the same cables', (id) => {
    const order = [...lane()!];
    const before = cables();
    removePatchNodeBridging(id, def as never);
    settle();
    const without = order.filter((x) => x !== id);
    expect(lane()).toEqual(without);
    for (let round = 0; round < 3; round++) {
      undo();
      expect(lane(), `undo ${round + 1}`).toEqual(order);
      expect(cables()).toEqual(before);
      redo();
      expect(lane(), `redo ${round + 1}`).toEqual(without);
    }
  });

  it('is one step', () => {
    removePatchNode('a-fx');
    settle();
    expect(undoManager.undoStack).toHaveLength(1);
    undo();
    expect(undoManager.undoStack).toHaveLength(0);
  });

  it('two modules deleted one after the other come back one at a time, each in its place', () => {
    removePatchNode('a-fx');
    settle();
    undoManager.stopCapturing();
    removePatchNode('z-synth');
    settle();
    undo();
    expect(lane()).toEqual(['z-synth', 'm-fx']);
    undo();
    expect(lane()).toEqual(['z-synth', 'a-fx', 'm-fx']);
  });

  it('several modules deleted at once come back in one undo, each in its place', () => {
    ydoc.transact(() => {
      for (const id of ['z-synth', 'm-fx', 's2']) {
        leaveLanes([id]);
        delete patch.nodes[id];
      }
    }, LOCAL_ORIGIN);
    settle();
    expect(lane()).toEqual(['a-fx']);
    undo();
    expect(lane()).toEqual(['z-synth', 'a-fx', 'm-fx']);
    expect(ordersOf(ydoc).sends['1']).toEqual(['s2', 's1']);
  });

  it('works for the send boxes', () => {
    removePatchNode('s2');
    settle();
    expect(ordersOf(ydoc).sends['1']).toEqual(['s1']);
    undo();
    expect(ordersOf(ydoc).sends['1']).toEqual(['s2', 's1']);
  });

  it('a second person in the room ends with the same order, with their own reconciler having run', () => {
    const peer = new Y.Doc();
    const sync = () => {
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc, Y.encodeStateVector(peer)));
      Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(peer, Y.encodeStateVector(ydoc)));
    };
    sync();
    removePatchNode('a-fx');
    sync(); // the delete reaches them as it was made, before anybody tidies up
    expect(lane(1, peer), 'nothing left for their reconciler to write').toEqual(['z-synth', 'm-fx']);
    undo();
    sync();
    expect(lane(1, peer)).toEqual(['z-synth', 'a-fx', 'm-fx']);
    expect(lane()).toEqual(lane(1, peer));
  });

  it('a module somebody else put in the lane meanwhile stays, and the deleted one still goes back to its place', () => {
    const peer = new Y.Doc();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
    removePatchNode('a-fx');
    settle();
    Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
    peer.transact(() => {
      const mixer = (peer.getMap('nodes').get(PINNED_MIXER_ID) as Y.Map<unknown>).get('data') as Y.Map<Y.Map<Y.Array<string>>>;
      mixer.get('columns')!.get('1')!.push(['b-new']);
      const node = new Y.Map<unknown>();
      const data = new Y.Map<unknown>();
      data.set('channel', 1);
      for (const [k, v] of Object.entries({ id: 'b-new', type: 'filter', domain: 'audio', position: new Y.Map(), params: new Y.Map(), data })) node.set(k, v);
      peer.getMap('nodes').set('b-new', node);
    });
    Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(peer));
    settle();
    undo();
    expect(lane()).toEqual(['z-synth', 'a-fx', 'm-fx', 'b-new']);
  });
});

describe('writeOrder', () => {
  const columns = () => (patch.nodes[PINNED_MIXER_ID]!.data as unknown as Orders).columns;
  it.each([
    [['z-synth', 'a-fx', 'm-fx']],
    [['m-fx', 'z-synth', 'a-fx']],
    [['a-fx', 'm-fx', 'z-synth']],
    [['m-fx', 'a-fx', 'z-synth']],
    [['new', 'z-synth', 'm-fx']],
    [['z-synth', 'new', 'a-fx', 'm-fx', 'newer']],
    [[]],
  ])('makes the list read %j, and undo takes it back', (next) => {
    ydoc.transact(() => writeOrder(columns(), '1', next), LOCAL_ORIGIN);
    expect(lane()).toEqual(next);
    undoManager.undo();
    expect(lane()).toEqual(['z-synth', 'a-fx', 'm-fx']);
  });

  it('drops an id that is listed twice, and starts a list that is not there yet', () => {
    ydoc.transact(() => columns()['1']!.push('z-synth'));
    ydoc.transact(() => {
      writeOrder(columns(), '1', ['z-synth', 'a-fx', 'm-fx']);
      writeOrder(columns(), '7', ['x']);
    });
    expect(lane()).toEqual(['z-synth', 'a-fx', 'm-fx']);
    expect(lane(7)).toEqual(['x']);
  });
});
