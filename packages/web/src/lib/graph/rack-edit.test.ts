// The shared rack edits, against the live store and the real module registry:
// a plan and a preview write nothing, an apply is one undo step, and a managed
// cable that is taken out stays out.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import '$lib/audio/modules';
import '$lib/video/modules';
import { getModuleDef } from '$lib/audio/module-registry';
import { getVideoModuleDef } from '$lib/video/module-registry';
import { patch, ydoc, undoManager, LOCAL_ORIGIN } from './store';
import type { ModuleNode } from './types';
import { removePatchNodeBridging } from './mutate';
import { copyRack, type RackGraph } from './rack-graph';
import { columnPitch, shellStackAnchorY, videoAreaBand } from './channel-columns';
import { PINNED_CLIP_ID, PINNED_MIXER_ID, __resetColumnReconcileBudget, reconcileColumns, settleColumns, type ColumnDefResolver } from './column-reconcile';
import { OUTPUT_SLOTS } from './device-slots';
import { assignAutomationLane, automationAssignmentFor } from './automation-assign';
import {
  addRefusal,
  applyRackEdit,
  laneOrder,
  planAddToLane,
  planAddToVideo,
  planConnect,
  planMoveInLane,
  planRemove,
  planUnplug,
  previewRackEdit,
  type LaneRef,
  type Planned,
  type RackEdit,
  type RackEditDefs,
  type RackGeometry,
} from './rack-edit';
import { findRackSlotInArea, rectsOverlap } from '$lib/ui/rack-grid';

const defs: RackEditDefs = (t) => (getModuleDef(t) ?? getVideoModuleDef(t)) as never;
const resolve = defs as unknown as ColumnDefResolver;
const rack = () => patch as unknown as RackGraph;
const OUTPUT1 = OUTPUT_SLOTS[0]!.id;
const LANE3: LaneRef = { kind: 'columns', key: 3 };
const SEND1: LaneRef = { kind: 'sends', key: 1 };
const TILE = { w: 180, h: 180 };
const geometry: RackGeometry = {
  sizeOf: () => TILE,
  pitch: columnPitch(),
  anchorY: shellStackAnchorY(),
  positionOf: (id) => patch.nodes[id]?.position ?? null,
};
const who = { isRackOwner: undefined, userId: null };

/** The whole document, for "did anything change". */
const doc = () => JSON.stringify({ nodes: ydoc.getMap('nodes').toJSON(), edges: ydoc.getMap('edges').toJSON() });
const settle = () => reconcileColumns(resolve);
const edges = (r: RackGraph = rack()) => Object.keys(r.edges).sort();
const mixer = () => patch.nodes[PINNED_MIXER_ID] as ModuleNode;

function node(id: string, type: string, data: Record<string, unknown> = {}, position = { x: -4000, y: 0 }, domain: 'audio' | 'video' = 'audio') {
  ydoc.transact(() => {
    patch.nodes[id] = { id, type, domain, position, params: {}, data } as ModuleNode;
  }, LOCAL_ORIGIN);
}

/** Take the edit a plan made, or fail with why it did not. */
function edit<T extends RackEdit>(p: Planned<T, unknown>): T {
  if (!p.ok) throw new Error(`refused: ${JSON.stringify(p.refusal)}`);
  return p.edit;
}
const refusal = (p: Planned<unknown, { reason: string }>) => (p.ok ? 'planned' : p.refusal.reason);

function add(type: string, lane: LaneRef, gap?: number): string {
  const e = edit(planAddToLane(rack(), { type, lane, gap, who, geometry }, defs));
  expect(applyRackEdit(e, defs)).toBe(true);
  settle();
  return e.node.id;
}

beforeEach(() => {
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
  for (const id of Object.keys(patch.edges)) delete patch.edges[id];
  __resetColumnReconcileBudget();
  node(PINNED_MIXER_ID, 'mixmstrs', { pinned: true });
  node(PINNED_CLIP_ID, 'clipplayer', { pinned: true });
  undoManager.clear();
});
afterEach(() => {
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
  for (const id of Object.keys(patch.edges)) delete patch.edges[id];
});

describe('add to a lane', () => {
  it('adds at the end, joins the lane and its automation, in one undo step', () => {
    const vco = add('tidyVco', LANE3);
    expect(laneOrder(rack(), LANE3)).toEqual([vco]);
    expect(patch.nodes[vco]!.data!.channel).toBe(3);
    expect(automationAssignmentFor(patch.nodes as never, vco)).toEqual({ nodeId: PINNED_CLIP_ID, lane: 2 });
    expect(undoManager.undoStack).toHaveLength(1);
    undoManager.undo();
    settle();
    expect(patch.nodes[vco]).toBeUndefined();
    expect(laneOrder(rack(), LANE3)).toEqual([]);
    expect(edges()).toEqual([]);
    expect(undoManager.undoStack).toHaveLength(0);
  });

  it('adds in a gap, counted from the bottom, at the position the lane draws', () => {
    const a = add('tidyVco', LANE3);
    const b = add('cloudseed', LANE3);
    const e = edit(planAddToLane(rack(), { type: 'filter', lane: LANE3, gap: 1, who, geometry }, defs));
    expect(applyRackEdit(e, defs)).toBe(true);
    expect(laneOrder(rack(), LANE3)).toEqual([a, e.node.id, b]);
    // one tile above the bottom of the stack
    expect(e.node.position.y).toBe(shellStackAnchorY() - 2 * TILE.h);
    const under = edit(planAddToLane(rack(), { type: 'filter', lane: LANE3, gap: 0, who, geometry }, defs));
    applyRackEdit(under, defs);
    expect(laneOrder(rack(), LANE3)[0]).toBe(under.node.id);
  });

  it('the first effect in a send opens the send of each channel in use, in the same step', () => {
    add('tidyVco', LANE3);
    const steps = undoManager.undoStack.length;
    add('cloudseed', SEND1);
    expect(mixer().params.ch3_send1).toBe(0.5);
    expect(mixer().params.ch1_send1).toBeUndefined();
    expect(undoManager.undoStack).toHaveLength(steps + 1);
    // a second one leaves the levels alone
    ydoc.transact(() => { mixer().params.ch3_send1 = 0; }, LOCAL_ORIGIN);
    add('cloudseed', SEND1);
    expect(mixer().params.ch3_send1).toBe(0);
  });

  it('refuses with no mixer, an unknown module, and a module at its limit', () => {
    const plan = (type: string) => planAddToLane(rack(), { type, lane: LANE3, who, geometry }, defs);
    expect(refusal(plan('not-a-module'))).toBe('unknown');
    node('samsloop-a', 'samsloop');
    const def = { maxInstances: 1 };
    expect(addRefusal(rack(), 'samsloop', def, who)).toEqual({ reason: 'cap' });
    expect(addRefusal(rack(), 'tidyVco', def, who)).toBeNull();
    delete patch.nodes[PINNED_MIXER_ID];
    expect(refusal(plan('tidyVco'))).toBe('no-mixer');
  });

  it('is not written when the lane has changed since it was planned', () => {
    const e = edit(planAddToLane(rack(), { type: 'filter', lane: LANE3, gap: 0, who, geometry }, defs));
    add('tidyVco', LANE3);
    const was = doc();
    expect(applyRackEdit(e, defs)).toBe(false);
    expect(doc()).toBe(was);
  });
});

describe('add to the video area', () => {
  const band = videoAreaBand(columnPitch());
  const plan = () => planAddToVideo(rack(), { type: 'inwards', who, geometry }, defs);

  it('takes free slots in reading order, inside the area, and never overlaps; a full area refuses', () => {
    const placed: Array<{ x: number; y: number; w: number; h: number }> = [];
    for (;;) {
      const p = plan();
      if (!p.ok) {
        expect(p.refusal.reason).toBe('video-full');
        break;
      }
      const at = { ...p.edit.node.position, ...TILE };
      expect(at.x).toBeGreaterThanOrEqual(band.x0);
      expect(at.x + at.w).toBeLessThanOrEqual(band.x1);
      expect(at.y).toBeGreaterThanOrEqual(band.y0);
      expect(at.y + at.h).toBeLessThanOrEqual(band.y1);
      expect(placed.some((o) => rectsOverlap(at, o))).toBe(false);
      const prev = placed[placed.length - 1];
      if (prev) expect(at.y > prev.y || (at.y === prev.y && at.x > prev.x)).toBe(true);
      placed.push(at);
      ydoc.transact(() => { patch.nodes[p.edit.node.id] = p.edit.node; }, LOCAL_ORIGIN);
    }
    expect(placed.length).toBe(Math.floor((band.x1 - band.x0) / TILE.w) * Math.floor((band.y1 - band.y0) / TILE.h));
    const was = doc();
    expect(refusal(plan())).toBe('video-full');
    expect(doc()).toBe(was);
    // room again when one goes
    const [first] = Object.keys(patch.nodes).filter((id) => id.startsWith('inwards-'));
    const gone = patch.nodes[first!]!.position;
    const spot = { x: gone.x, y: gone.y };
    delete patch.nodes[first!];
    expect(edit(plan()).node.position).toEqual(spot);
  });

  it('a lane module is no obstacle, whatever position it still carries', () => {
    const at = edit(plan()).node.position;
    node('v', 'inwards', { channel: 2 }, { ...at }, 'video');
    expect(edit(plan()).node.position).toEqual(at);
    node('w', 'inwards', {}, { ...at }, 'video');
    expect(edit(plan()).node.position).not.toEqual(at);
  });

  it('findRackSlotInArea says null for a tile bigger than the area', () => {
    expect(findRackSlotInArea({ w: 200, h: 180 }, [], { x0: 0, x1: 180, y0: 0, y1: 180 })).toBeNull();
    expect(findRackSlotInArea({ w: 180, h: 180 }, [], { x0: 0, x1: 180, y0: 0, y1: 180 })).toEqual({ x: 0, y: 0 });
  });
});

describe('move in a lane', () => {
  it('reorders, rewires, and is one undo step', () => {
    const vco = add('tidyVco', LANE3);
    const a = add('cloudseed', LANE3);
    const b = add('filter', LANE3);
    const steps = undoManager.undoStack.length;
    expect(applyRackEdit(edit(planMoveInLane(rack(), b, 1)), defs)).toBe(true);
    settle();
    expect(laneOrder(rack(), LANE3)).toEqual([vco, b, a]);
    expect(undoManager.undoStack).toHaveLength(steps + 1);
    undoManager.undo();
    settle();
    expect(laneOrder(rack(), LANE3)).toEqual([vco, a, b]);
  });

  it('a move that changes nothing is refused, and so is a module in no lane', () => {
    const vco = add('tidyVco', LANE3);
    node('free', 'filter');
    expect(refusal(planMoveInLane(rack(), vco, 0))).toBe('same');
    expect(refusal(planMoveInLane(rack(), vco, 9))).toBe('same');
    expect(refusal(planMoveInLane(rack(), 'free', 0))).toBe('no-lane');
    expect(refusal(planMoveInLane(rack(), 'gone', 0))).toBe('missing');
  });
});

describe('remove', () => {
  it('takes the module and its cables, joins its neighbours, and undo puts it back where it was', () => {
    const vco = add('tidyVco', LANE3);
    const mid = add('cloudseed', LANE3);
    const top = add('filter', LANE3);
    const wired = edges();
    expect(applyRackEdit(edit(planRemove(rack(), mid, defs)), defs)).toBe(true);
    settle();
    expect(laneOrder(rack(), LANE3)).toEqual([vco, top]);
    expect(edges().some((id) => id.includes(mid))).toBe(false);
    undoManager.undo();
    settle();
    expect(laneOrder(rack(), LANE3)).toEqual([vco, mid, top]);
    expect(edges()).toEqual(wired);
  });

  it('undoing a delete made on the canvas puts the module back in its slot too', () => {
    const ids = [add('tidyVco', LANE3), add('filter', LANE3), add('cloudseed', LANE3)];
    undoManager.stopCapturing();
    removePatchNodeBridging(ids[1]!, defs as never);
    settle();
    undoManager.undo();
    settle();
    expect(patch.nodes[ids[1]!]).toBeDefined();
    expect(laneOrder(rack(), LANE3)).toEqual(ids);
  });

  it('undo gives a module outside the lanes its automation lane back as well', () => {
    node('free', 'filter');
    assignAutomationLane(PINNED_CLIP_ID, 'free', 5);
    const given = () => automationAssignmentFor(patch.nodes as never, 'free');
    expect(applyRackEdit(edit(planRemove(rack(), 'free', defs)), defs)).toBe(true);
    settle();
    expect(given()).toBeNull();
    undoManager.undo();
    settle();
    expect(given()).toEqual({ nodeId: PINNED_CLIP_ID, lane: 5 });
  });

  it('refuses the pinned modules, the reserved outputs and the clock', () => {
    node(OUTPUT1, 'videoOut', {}, { x: 0, y: 0 }, 'video');
    node('t', 'timelorde');
    expect(refusal(planRemove(rack(), PINNED_MIXER_ID, defs))).toBe('pinned');
    expect(refusal(planRemove(rack(), OUTPUT1, defs))).toBe('pinned');
    expect(refusal(planRemove(rack(), 't', defs))).toBe('undeletable');
    expect(refusal(planRemove(rack(), 'gone', defs))).toBe('missing');
  });
});

describe('cables', () => {
  beforeEach(() => {
    node('a', 'cloudseed');
    node('b', 'cloudseed');
    node('m', 'filter');
    undoManager.clear();
  });
  const port = (type: string, dir: 'inputs' | 'outputs', i = 0) => defs(type)![dir].filter((p) => p.type === 'audio')[i]!.id;
  const from = () => ({ nodeId: 'a', portId: port('cloudseed', 'outputs') });
  const to = () => ({ nodeId: 'b', portId: port('cloudseed', 'inputs') });

  it('connects both legs of a stereo pair, unplugs both, each one undo step', () => {
    expect(applyRackEdit(edit(planConnect(rack(), { from: from(), to: to() }, defs)), defs)).toBe(true);
    expect(edges()).toHaveLength(2);
    expect(undoManager.undoStack).toHaveLength(1);
    expect(refusal(planConnect(rack(), { from: from(), to: to() }, defs))).toBe('exists');
    expect(applyRackEdit(edit(planUnplug(rack(), [edges()[0]!], defs)), defs)).toBe(true);
    expect(edges()).toEqual([]);
    expect(undoManager.undoStack).toHaveLength(2);
    undoManager.undo();
    expect(edges()).toHaveLength(2);
    expect(refusal(planUnplug(rack(), ['nothing'], defs))).toBe('missing');
  });

  it('asks when the ends differ in width, and does as it is told', () => {
    const mono = { nodeId: 'm', portId: port('filter', 'inputs') };
    const p = planConnect(rack(), { from: from(), to: mono }, defs);
    expect(refusal(p)).toBe('choose');
    const left = edit(planConnect(rack(), { from: from(), to: mono, channelMode: 'left' }, defs));
    applyRackEdit(left, defs);
    expect(edges()).toHaveLength(1);
  });

  it('refuses ports that do not go together, and says why', () => {
    const p = planConnect(rack(), { from: from(), to: { nodeId: 'b', portId: 'no-such-port' } }, defs);
    expect(p.ok ? null : p.refusal).toMatchObject({ reason: 'refused', why: expect.stringMatching(/./) });
    expect(refusal(planConnect(rack(), { from: from(), to: { nodeId: 'gone', portId: 'x' } }, defs))).toBe('missing');
  });

  it('a managed cable stays out once unplugged, until its lane is edited', () => {
    add('tidyVco', LANE3);
    const fx = add('cloudseed', LANE3);
    const link = edges().filter((id) => id.startsWith('wcol-e-') && id.includes(fx) && id.includes(PINNED_MIXER_ID));
    expect(link.length).toBeGreaterThan(0);
    applyRackEdit(edit(planUnplug(rack(), [link[0]!], defs)), defs);
    settle();
    expect(edges().filter((id) => link.includes(id))).toEqual([]);
    applyRackEdit(edit(planMoveInLane(rack(), fx, 0)), defs);
    settle();
    applyRackEdit(edit(planMoveInLane(rack(), fx, 1)), defs);
    settle();
    expect(edges().filter((id) => link.includes(id))).toEqual(link);
  });
});

describe('preview', () => {
  /** Every kind of edit, on a lane with something in it. */
  function edits(): Array<[string, RackEdit]> {
    const vco = add('tidyVco', LANE3);
    const fx = add('cloudseed', LANE3);
    node('free', 'cloudseed');
    const out = defs('cloudseed')!.outputs.find((p) => p.type === 'audio')!.id;
    const inp = defs('filter')!.inputs.find((p) => p.type === 'audio')!.id;
    const f = add('filter', LANE3);
    return [
      ['add at the end', edit(planAddToLane(rack(), { type: 'filter', lane: LANE3, who, geometry }, defs))],
      ['add in a gap', edit(planAddToLane(rack(), { type: 'filter', lane: LANE3, gap: 1, who, geometry }, defs))],
      ['add to a send', edit(planAddToLane(rack(), { type: 'cloudseed', lane: SEND1, who, geometry }, defs))],
      ['add a video module', edit(planAddToVideo(rack(), { type: 'inwards', who, geometry }, defs))],
      ['move', edit(planMoveInLane(rack(), f, 1))],
      ['remove', edit(planRemove(rack(), fx, defs))],
      ['remove the source', edit(planRemove(rack(), vco, defs))],
      ['connect', edit(planConnect(rack(), { from: { nodeId: 'free', portId: out }, to: { nodeId: f, portId: inp }, channelMode: 'both' }, defs))],
      ['unplug', edit(planUnplug(rack(), [edges().find((id) => id.includes(PINNED_MIXER_ID))!], defs))],
    ];
  }
  const KINDS = 9;

  it('writes nothing to the rack', () => {
    const all = edits();
    let transactions = 0;
    const count = () => { transactions++; };
    const was = doc();
    ydoc.on('afterTransaction', count);
    for (const [, e] of all) previewRackEdit(rack(), e, defs);
    ydoc.off('afterTransaction', count);
    expect(all).toHaveLength(KINDS);
    expect(transactions).toBe(0);
    expect(doc()).toBe(was);
  });

  for (let i = 0; i < KINDS; i++) {
    it(`edit ${i + 1}: shows the very cables the edit then makes`, () => {
      const [name, e] = edits()[i]!;
      const before = edges();
      const p = previewRackEdit(rack(), e, defs);
      expect(edges(p.before), name).toEqual(before);
      expect(applyRackEdit(e, defs), name).toBe(true);
      settle();
      expect(edges(), name).toEqual(edges(p.after));
      expect(p.added.map((x) => x.id).sort()).toEqual(edges().filter((id) => !before.includes(id)));
      expect(p.removed.map((x) => x.id).sort()).toEqual(before.filter((id) => !edges().includes(id)));
      if (name !== 'add a video module') expect(p.added.length + p.removed.length, name).toBeGreaterThan(0);
    });
  }

  it('a copy shares nothing an edit writes', () => {
    add('tidyVco', LANE3);
    const was = doc();
    const copy = copyRack(rack());
    laneOrder(copy, LANE3).push('x');
    copy.nodes[PINNED_MIXER_ID]!.params.ch1_volume = 9;
    (copy.nodes[PINNED_CLIP_ID]!.data as { autoAssign: Record<string, number> }).autoAssign.x = 1;
    settleColumns(copy, resolve);
    expect(doc()).toBe(was);
  });
});
