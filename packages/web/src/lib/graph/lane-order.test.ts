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
import { assignAutomationLane, pruneAllAutoAssignDangling } from './automation-assign';
import { removeAllPatchNodes, removePatchNode, removePatchNodeBridging } from './mutate';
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
const settle = () => {
  pruneAllAutoAssignDangling();
  reconcileColumns(def);
};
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

describe('an automation lane given to a module outside the lanes', () => {
  const given = () =>
    Object.fromEntries(
      ['pinned-clipplayer', 'clips-2'].map((id) => [
        id,
        { ...((patch.nodes[id]?.data as { autoAssign?: Record<string, number> } | undefined)?.autoAssign ?? {}) },
      ]),
    );
  beforeEach(() => {
    ydoc.transact(() => {
      add('pinned-clipplayer', 'clipplayer', { pinned: true });
      add('clips-2', 'clipplayer', {});
      add('free', 'filter', {});
      add('free-2', 'filter', {});
    });
    assignAutomationLane('pinned-clipplayer', 'free', 4);
    assignAutomationLane('clips-2', 'free-2', 6);
    settle();
    undoManager.clear();
  });

  it('comes back with the module, again after redo and undo', () => {
    const before = given();
    expect(before['pinned-clipplayer']).toHaveProperty('free', 4);
    removePatchNode('free');
    settle();
    expect(given()['pinned-clipplayer']).not.toHaveProperty('free');
    for (let round = 0; round < 2; round++) {
      undo();
      expect(given()).toEqual(before);
      redo();
      expect(given()['pinned-clipplayer']).not.toHaveProperty('free');
    }
  });

  it('comes back after Clear rack, also on a clip player that was cleared with it', () => {
    const before = given();
    removeAllPatchNodes();
    settle();
    expect(patch.nodes['clips-2']).toBeUndefined();
    undo();
    expect(given()).toEqual(before);
  });
});

describe('two people in a room', () => {
  /** The other person: their own copy of the rack and their own undo. */
  function join() {
    const doc = new Y.Doc();
    const pull = () => Y.applyUpdate(doc, Y.encodeStateAsUpdate(ydoc, Y.encodeStateVector(doc)));
    const push = () => Y.applyUpdate(ydoc, Y.encodeStateAsUpdate(doc, Y.encodeStateVector(ydoc)));
    pull();
    const undoer = new Y.UndoManager([doc.getMap('nodes'), doc.getMap('edges')], {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
    });
    const list = () =>
      ((doc.getMap('nodes').get(PINNED_MIXER_ID) as Y.Map<unknown>).get('data') as Y.Map<Y.Map<Y.Array<string>>>)
        .get('columns')!.get('1')!;
    return { doc, pull, push, undoer, list, has: (id: string) => doc.getMap('nodes').has(id) };
  }

  it('undoing Clear rack brings back the order of every lane for the second person too', () => {
    ydoc.transact(() => {
      add('y2', 'filter', { channel: 5 });
      add('x2', 'filter', { channel: 5 });
      (patch.nodes[PINNED_MIXER_ID]!.data as unknown as Orders).columns['5'] = ['y2', 'x2'];
    });
    settle();
    undoManager.clear();
    const second = join();
    const before = ordersOf(ydoc);
    removeAllPatchNodes();
    settle();
    second.pull();
    expect(lane(1, second.doc)).toEqual([]);
    expect(lane(5, second.doc)).toEqual([]);
    undo();
    second.pull();
    expect(ordersOf(second.doc)).toEqual(before);
    expect(lane(1, second.doc)).toEqual(['z-synth', 'a-fx', 'm-fx']);
    expect(lane(5, second.doc)).toEqual(['y2', 'x2']);
  });

  it('the second person cannot undo a delete or a clear the first one made', () => {
    const first = join();
    first.doc.transact(() => {
      first.list().delete(1);
      first.doc.getMap('nodes').delete('a-fx');
    }, LOCAL_ORIGIN);
    first.push();
    settle();
    expect(undoLatestEdit(), 'the app has nothing to undo here').toBe(false);
    expect(patch.nodes['a-fx']).toBeUndefined();
    expect(lane()).toEqual(['z-synth', 'm-fx']);

    const second = join();
    removeAllPatchNodes();
    second.pull();
    expect(second.undoer.undo()).toBeNull();
    expect(second.has('z-synth')).toBe(false);
  });

  it('their undo of an earlier move of that module does not bring it back, and the first person still can', () => {
    const second = join();
    second.doc.transact(() => {
      second.list().delete(1);
      second.list().insert(2, ['a-fx']);
    }, LOCAL_ORIGIN);
    second.push();
    settle();
    expect(lane()).toEqual(['z-synth', 'm-fx', 'a-fx']);
    removePatchNode('a-fx');
    settle();
    second.pull();
    second.undoer.undo();
    second.push();
    settle();
    second.pull();
    expect(second.has('a-fx')).toBe(false);
    expect(lane()).toEqual(['z-synth', 'm-fx']);
    expect(lane(1, second.doc)).toEqual(['z-synth', 'm-fx']);
    undo();
    second.pull();
    expect(second.has('a-fx')).toBe(true);
    expect([...lane()!].sort()).toEqual(['a-fx', 'm-fx', 'z-synth']);
    expect(lane(1, second.doc)).toEqual(lane());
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
