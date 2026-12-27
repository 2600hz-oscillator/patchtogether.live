// Design's edits on the real store with the real registry: what the screens say
// an edit does is what it does, each is one step in the app's own undo, another
// player gets it, and the edits the device must not make are refused.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import '$lib/audio/modules';
import '$lib/video/modules';
import '$lib/meta/modules';
import { getModuleDef, listModuleDefs } from '$lib/audio/module-registry';
import { getVideoModuleDef, listVideoModuleDefs } from '$lib/video/module-registry';
import { getMetaModuleDef, listMetaModuleDefs } from '$lib/meta/module-registry';
import { LOCAL_ORIGIN, patch, ydoc, undoManager } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import type { RackGraph } from '$lib/graph/rack-graph';
import { PINNED_CLIP_ID, PINNED_MIXER_ID, __resetColumnReconcileBudget, reconcileColumns } from '$lib/graph/column-reconcile';
import { columnPitch, videoAreaBand } from '$lib/graph/channel-columns';
import { OUTPUT_SLOTS } from '$lib/graph/device-slots';
import { MASCHINE_CONTROL_TYPE } from '$lib/graph/maschine-control';
import { laneOrder, planUnplug, applyRackEdit } from '$lib/graph/rack-edit';
import { setRackEditHost } from '$lib/graph/rack-edit-host';
import { latestEdit, redoLatestEdit, undoLatestEdit } from '$lib/control/edit-undo';
import { SHELL_TILE_H_SLOT, SHELL_TILE_W } from '$lib/ui/workflow/module-shell-model';
import { MASCHINE_OVERLAY_MAX } from '$lib/control/maschine/maschine-protocol';
import { MASCHINE_DESIGN_STARTS, type MaschineDesignEdit, type MaschineDesignPlan } from '$lib/control/maschine/maschine-design';
import { maschineAct } from './maschine-world';
import { NOT_ADDABLE, maschineDesignCatalogue, maschineDesignWorld } from './maschine-design-live';

const defs = (t: string) => (getModuleDef(t) ?? getVideoModuleDef(t) ?? getMetaModuleDef(t as never)) as never;
const rack = () => patch as unknown as RackGraph;
const LANE3 = { kind: 'columns', key: 3 } as const;
const OUTPUT1 = OUTPUT_SLOTS[0]!.id;
const settle = () => reconcileColumns(defs);
/** A document as plain data, keys in order: two peers may hold them differently. */
const sorted = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sorted) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, x]) => [k, sorted(x)])) : v;
const read = (d: Y.Doc) => JSON.stringify(sorted({ nodes: d.getMap('nodes').toJSON(), edges: d.getMap('edges').toJSON() }));
const doc = () => read(ydoc);
const edges = () => Object.keys(patch.edges).sort();
const order = () => [...laneOrder(rack(), LANE3)];

function node(id: string, type: string, domain: string, data: Record<string, unknown> = {}, position = { x: -4000, y: 0 }) {
  ydoc.transact(() => {
    patch.nodes[id] = { id, type, domain, position, params: {}, data } as unknown as ModuleNode;
  });
}
const plan = (e: MaschineDesignEdit): MaschineDesignPlan => maschineDesignWorld().plan!(e);
/** What the device's button does, and the lanes settling after it. */
function make(e: MaschineDesignEdit): MaschineDesignPlan {
  const p = plan(e);
  if (!p.edit) throw new Error(`refused: ${p.why}`);
  maschineAct({ kind: 'rackEdit', edit: p.edit });
  settle();
  return p;
}
const add = (type: string, gap?: number) => make({ kind: 'add', type, place: 'lane:3', ...(gap === undefined ? {} : { gap }) }).focus!.id;
const wipe = () => {
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
  for (const id of Object.keys(patch.edges)) delete patch.edges[id];
};

beforeEach(() => {
  wipe();
  __resetColumnReconcileBudget();
  node(PINNED_MIXER_ID, 'mixmstrs', 'audio', { pinned: true });
  node(PINNED_CLIP_ID, 'clipplayer', 'audio', { pinned: true });
  node('pinned-audioOut', 'audioOut', 'audio', { pinned: true });
  node(OUTPUT1, 'videoOut', 'video', { pinned: true });
  undoManager.clear();
});
afterEach(wipe);

describe('each edit', () => {
  const band = videoAreaBand(columnPitch());
  const cases: Array<[string, () => MaschineDesignEdit]> = [
    ['Add on top of a lane', () => ({ kind: 'add', type: 'filter', place: 'lane:3' })],
    ['Add in a gap', () => ({ kind: 'add', type: 'filter', place: 'lane:3', gap: 1 })],
    ['Add to an empty lane', () => ({ kind: 'add', type: 'tidyVco', place: 'lane:5' })],
    ['Add to a send', () => ({ kind: 'add', type: 'cloudseed', place: 'send:1' })],
    ['Add to the video area', () => ({ kind: 'add', type: 'acidwarp', place: 'video' })],
    ['Move', () => ({ kind: 'move', id: order()[2]!, to: 1 })],
    ['Remove', () => ({ kind: 'remove', id: order()[1]! })],
  ];
  for (const [name, ask] of cases) {
    it(`${name}: looking writes nothing; doing it is one undo step, from the screen or the device, and another player sees it`, () => {
      for (const t of ['tidyVco', 'delay', 'cloudseed']) add(t);
      undoManager.clear();
      const e = ask();
      const before = { doc: doc(), edges: edges(), order: order() };

      const p = plan(e);
      expect(p.why).toBeUndefined();
      expect(doc()).toBe(before.doc);

      const peer = new Y.Doc();
      Y.applyUpdate(peer, Y.encodeStateAsUpdate(ydoc));
      const send = (u: Uint8Array) => Y.applyUpdate(peer, u);
      ydoc.on('update', send);
      try {
        make(e);
        const after = { doc: doc(), edges: edges() };
        expect(after.doc).not.toBe(before.doc);
        expect(read(peer)).toBe(after.doc);
        expect(undoManager.undoStack).toHaveLength(1);

        // Cmd-Z on the screen …
        expect(undoLatestEdit()).toBe(true);
        settle();
        expect(edges()).toEqual(before.edges);
        expect(order()).toEqual(before.order);
        expect(latestEdit()).toBeNull();
        expect(redoLatestEdit()).toBe(true);
        settle();
        expect(edges()).toEqual(after.edges);
        // … and SHIFT + pad 1 on the device are the same undo.
        maschineAct({ kind: 'rackUndo' });
        settle();
        expect(edges()).toEqual(before.edges);
        expect(order()).toEqual(before.order);
        expect(read(peer)).toBe(doc());
      } finally {
        ydoc.off('update', send);
      }
    });
  }

  it('two quick adds take two undos', () => {
    const a = add('tidyVco');
    add('filter');
    undoLatestEdit();
    settle();
    expect(order()).toEqual([a]);
  });

  it('a voice in an empty lane is wired from the clip player to the mixer, and the preview says so first', () => {
    const p = make({ kind: 'add', type: 'tidyVco', place: 'lane:3' });
    const id = p.focus!.id;
    expect(p.nextPath).toBe('Tidy VCO → Mixer 3');
    expect(p.next.flatMap((l) => l.rows.map((r) => r.left))).toContain("Joins lane 3's automation");
    const wired = Object.values(patch.edges).map((e) => `${e!.source.nodeId}.${e!.source.portId}>${e!.target.nodeId}.${e!.target.portId}`);
    for (const port of ['pitch3', 'gate3', 'vel3']) expect(wired.some((w) => w.startsWith(`${PINNED_CLIP_ID}.${port}>${id}.`)), port).toBe(true);
    for (const port of ['ch3L', 'ch3R']) expect(wired.some((w) => w.startsWith(`${id}.`) && w.endsWith(`>${PINNED_MIXER_ID}.${port}`)), port).toBe(true);
    const at = maschineDesignWorld().places.find((x) => x.key === 'lane:3')!;
    expect(at.modules).toMatchObject([{ id, slot: 1, status: 'Reaches the Mixer' }]);
  });

  it('the first module in a send says which sends it opens, and opens them', () => {
    add('tidyVco');
    const e: MaschineDesignEdit = { kind: 'add', type: 'cloudseed', place: 'send:1' };
    expect(plan(e).next.at(-1)!.rows).toEqual([{ left: 'Opens send 1 on lane 3' }]);
    make(e);
    expect(patch.nodes[PINNED_MIXER_ID]!.params.ch3_send1).toBe(0.5);
  });

  it('a video module is placed in the area and connected to nothing', () => {
    const was = edges();
    const p = make({ kind: 'add', type: 'acidwarp', place: 'video' });
    const { x, y } = patch.nodes[p.focus!.id]!.position;
    expect(x).toBeGreaterThanOrEqual(band.x0);
    expect(x + SHELL_TILE_W).toBeLessThanOrEqual(band.x1);
    expect(y).toBeGreaterThanOrEqual(band.y0);
    expect(y + SHELL_TILE_H_SLOT).toBeLessThanOrEqual(band.y1);
    expect(edges()).toEqual(was);
    expect(p.done).toEqual(['Placed, not on air', 'Patch out to show it']);
    expect(maschineDesignWorld().places.find((k) => k.key === 'video')!.modules.find((m) => m.id === p.focus!.id)!.status).toBe('Placed, not on air');
  });

  it('a full video area says so, and nothing is added', () => {
    const ask: MaschineDesignEdit = { kind: 'add', type: 'shapes', place: 'video' };
    let n = 0;
    while (!plan(ask).why) {
      make(ask);
      if (++n > 500) throw new Error('never full');
    }
    expect(n).toBeGreaterThan(0);
    expect(plan(ask)).toMatchObject({ why: 'Video area full', edit: null });
  });
});

describe('what an edit asks first', () => {
  it('an ordinary add and move ask nothing; the plan’s cable count is what changed', () => {
    for (const t of ['tidyVco', 'filter', 'delay']) add(t);
    expect(plan({ kind: 'add', type: 'cloudseed', place: 'lane:3', gap: 1 }).review).toEqual([]);
    const p = plan({ kind: 'move', id: order()[2]!, to: 1 });
    expect(p.review).toEqual([]);
    expect(p.nowPath).toBe('Tidy VCO → Filter → Delay → Mixer 3');
    expect(p.nextPath).toBe('Tidy VCO → Delay → Filter → Mixer 3');
    expect(p.out).toBe(3);
    expect(p.in).toBe(3);
    expect(plan({ kind: 'move', id: order()[2]!, to: 2 })).toMatchObject({ why: 'No change', edit: null });
  });

  it('a lane cable the player pulled comes back with a lane edit, so that is asked', () => {
    for (const t of ['tidyVco', 'filter', 'delay']) add(t);
    const [vco] = order();
    const vel = Object.keys(patch.edges).find((id) => patch.edges[id]!.target.nodeId === vco && patch.edges[id]!.source.portId === 'vel3')!;
    const u = planUnplug(rack(), [vel], defs);
    if (!u.ok) throw new Error('no cable');
    applyRackEdit(u.edit, defs);
    settle();
    expect(patch.edges[vel]).toBeUndefined(); // it stays out
    expect(plan({ kind: 'move', id: order()[2]!, to: 1 }).review).toEqual(['Puts back a cable you took out']);
  });

  it('removing a module always asks, and says where it was heard or seen', () => {
    const vco = add('tidyVco');
    expect(plan({ kind: 'remove', id: vco }).review[0]).toBe('Takes out Tidy VCO: Reaches the Mixer');
    const src = make({ kind: 'add', type: 'acidwarp', place: 'video' }).focus!.id;
    ydoc.transact(() => {
      patch.edges['on-air'] = { id: 'on-air', source: { nodeId: src, portId: 'out' }, target: { nodeId: OUTPUT1, portId: 'in' }, sourceType: 'video', targetType: 'video' } as never;
    }, LOCAL_ORIGIN);
    const p = plan({ kind: 'remove', id: src });
    expect(p.review).toEqual(['Takes out Acidwarp: On Output 1', 'Takes out a cable made by hand', 'Changes Output 1']);
    expect(p.now.at(-1)!.rows).toHaveLength(1);
  });

  it('the pinned modules, the output, the Maschine itself and a running recording stay', () => {
    node('mc', MASCHINE_CONTROL_TYPE, 'meta');
    node('rec', 'recorderbox', 'video', { recording: true });
    const why = (id: string) => plan({ kind: 'remove', id }).why;
    expect([PINNED_MIXER_ID, PINNED_CLIP_ID, OUTPUT1].map(why)).toEqual(Array(3).fill("Can't be removed"));
    expect(why('mc')).toBe('It runs the Maschine');
    expect(why('rec')).toBe('Stop recording first');
    ydoc.transact(() => { patch.nodes.rec!.data!.recording = false; });
    expect(why('rec')).toBeUndefined();
  });

  it('every message fits the device’s screen', () => {
    const asks: MaschineDesignEdit[] = [
      { kind: 'remove', id: PINNED_MIXER_ID }, { kind: 'remove', id: 'nobody' }, { kind: 'move', id: PINNED_MIXER_ID, to: 0 }, { kind: 'add', type: 'filter', place: 'loose' },
      { kind: 'add', type: 'acidwarp', place: 'video' }, { kind: 'add', type: 'filter', place: 'lane:1' },
    ];
    const said = asks.flatMap((a) => plan(a).done).filter((t): t is string => t !== null);
    const whys = maschineDesignCatalogue(rack()).flatMap((t) => t.groups.flatMap((g) => g.items.map((i) => i.why))).filter((t): t is string => !!t);
    for (const t of [...said, ...whys]) {
      expect(t).toMatch(/^[\x20-\x7e]+$/);
      expect(t.length, t).toBeLessThanOrEqual(MASCHINE_OVERLAY_MAX);
    }
  });
});

describe('the catalogue', () => {
  const types = () => maschineDesignCatalogue(rack()).flatMap((t) => t.groups.flatMap((g) => g.items.map((i) => i.type)));

  it('is every registered module but the ones left out by name, and DOOM is one of those', () => {
    const all = [...listModuleDefs(), ...listVideoModuleDefs(), ...listMetaModuleDefs()].map((d) => d.type);
    expect(NOT_ADDABLE.has('doom')).toBe(true);
    expect(all).toContain('doom'); // it is there to be left out
    expect(types()).not.toContain('doom');
    expect([...types()].sort()).toEqual(all.filter((t) => !NOT_ADDABLE.has(t)).sort());
    for (const place of ['lane:1', 'video', 'send:1'] as const) {
      expect(plan({ kind: 'add', type: 'doom', place })).toMatchObject({ why: 'Not available here', edit: null });
    }
  });

  it('has the groups the browser starts in', () => {
    const c = maschineDesignCatalogue(rack());
    for (const [family, group] of Object.values(MASCHINE_DESIGN_STARTS)) {
      expect(c.find((t) => t.name === family)?.groups.find((g) => g.name === group)?.items.length, `${family} / ${group}`).toBeGreaterThan(0);
    }
  });
});

describe('the canvas', () => {
  it('is told what came and went, and its place for each tile counts', () => {
    const added = vi.fn();
    const removed = vi.fn();
    const leave = setRackEditHost({ who: () => ({ isRackOwner: true, userId: 'u' }), positionOf: (id) => patch.nodes[id]?.position ?? null, added, removed });
    try {
      const id = add('tidyVco');
      expect(added).toHaveBeenCalledWith(id);
      make({ kind: 'remove', id });
      expect(removed).toHaveBeenCalledWith(id);
    } finally {
      leave();
    }
  });
});
