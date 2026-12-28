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
import { setRecordingElsewhere, setRecordingHere } from '$lib/graph/recording-lock';
import { setRackEditHost } from '$lib/graph/rack-edit-host';
import { latestEdit, redoLatestEdit, undoLatestEdit } from '$lib/control/edit-undo';
import { SHELL_TILE_H_SLOT, SHELL_TILE_W } from '$lib/ui/workflow/module-shell-model';
import { MASCHINE_OVERLAY_MAX } from '$lib/control/maschine/maschine-protocol';
import { MASCHINE_DESIGN_STARTS, type MaschineDesignEdit, type MaschineDesignPlan } from '$lib/control/maschine/maschine-design';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { rearFieldPlan } from '$lib/ui/workflow/rear-card-model';
import { patchRefusalText } from '$lib/graph/patch-refusal';
import { isVideoCableType } from '$lib/graph/types';
import { MASCHINE_CABLE_HEX, maschineSections } from './maschine-matrix-world';
import { maschineAct } from './maschine-world';
import { shellCellKeys, shellCellKindsFor } from '$lib/ui/workflow/shell-cells';
import { MASCHINE_SETUP_IN_APP } from './maschine-design-setup';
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
  expect(maschineAct({ kind: 'rackEdit', plan: p })).toMatchObject({ ok: true });
  settle();
  return p;
}
const add = (type: string, gap?: number) => make({ kind: 'add', type, place: 'lane:3', ...(gap === undefined ? {} : { gap }) }).focus!.id;
const connect = (from: [string, string], to: [string, string], legs = false): MaschineDesignEdit =>
  ({ kind: 'connect', from: { id: from[0], jack: from[1] }, to: { id: to[0], jack: to[1] }, legs });
/** The module's cables into the mixer. */
const toMixer = (id: string) => edges().filter((e) => patch.edges[e]!.source.nodeId === id && patch.edges[e]!.target.nodeId === PINNED_MIXER_ID);
const matrix = () => maschineDesignWorld().matrix!;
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
    ['Connect', () => connect([order()[0]!, 'out_l'], [order()[2]!, matrix().start(order()[0]!, order()[2]!)!.to])],
    ['Unplug a cable the lane made', () => ({ kind: 'unplug', edges: toMixer(order()[2]!) })],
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

  it('names what undo would undo: Design’s own edits, and the ones made on the screen', () => {
    const next = () => [maschineDesignWorld().undo, maschineDesignWorld().redo].map((s) => s && [s.words, s.here]);
    expect(next()).toEqual([null, null]);
    const vco = add('tidyVco');
    expect(next()[0]).toEqual(['add Tidy VCO', true]);
    const filter = add('filter');
    make({ kind: 'move', id: filter, to: 0 });
    expect(next()[0]).toEqual(['move Filter', true]);
    make({ kind: 'remove', id: filter });
    expect(next()[0]).toEqual(['remove Filter', true]);
    maschineAct({ kind: 'rackUndo', step: maschineDesignWorld().undo!.step });
    settle();
    expect(next()).toEqual([['move Filter', true], ['remove Filter', true]]);
    // On the screen, by the same person.
    const local = (fn: () => void) => {
      undoManager.stopCapturing();
      ydoc.transact(fn, LOCAL_ORIGIN);
    };
    local(() => void (patch.nodes[vco]!.params.cutoff = 0.2));
    expect(next()).toEqual([['turn Tidy VCO', false], null]);
    const shown = maschineDesignWorld().undo!;
    local(() => {
      delete patch.nodes[filter];
    });
    expect(next()[0]).toEqual(['remove Filter', false]);
    // The step the screens named is not the next one any more.
    const before = doc();
    expect(maschineAct({ kind: 'rackUndo', step: shown.step })).toEqual({ ok: false, why: 'Look, press again' });
    expect(doc()).toBe(before);
    // Another person's edit is not in this list at all.
    ydoc.transact(() => void (patch.nodes[vco]!.params.cutoff = 0.9), 'peer');
    expect(next()[0]).toEqual(['remove Filter', false]);
  });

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

  it('the pinned modules, the output and the Maschine itself stay', () => {
    node('mc', MASCHINE_CONTROL_TYPE, 'meta');
    const why = (id: string) => plan({ kind: 'remove', id }).why;
    expect([PINNED_MIXER_ID, PINNED_CLIP_ID, OUTPUT1].map(why)).toEqual(Array(3).fill("Can't be removed"));
    expect(why('mc')).toBe('It runs the Maschine');
  });

  it('a TWOTRACKS stays while it is recording, here or for somebody else, by the app’s own rule', () => {
    node('tt', 'twotracks', 'audio');
    const ask: MaschineDesignEdit = { kind: 'remove', id: 'tt' };
    const before = doc();
    // The question was read before REC was pressed; no change to the rack says so.
    const asked = plan(ask);
    expect(asked.why).toBeUndefined();
    const theirs: string[] = [];
    const leave = setRecordingElsewhere(() => theirs);
    try {
      for (const [set, why] of [
        [(on: boolean) => setRecordingHere('tt', on), 'Stop recording first'],
        [(on: boolean) => void (on ? theirs.push('tt') : theirs.pop()), 'Someone is recording'],
      ] as const) {
        set(true);
        expect(plan(ask)).toMatchObject({ why, edit: null });
        expect(maschineAct({ kind: 'rackEdit', plan: asked })).toEqual({ ok: false, why });
        // The edit itself refuses too, with nobody having asked first.
        expect(applyRackEdit(asked.edit!, defs)).toBe(false);
        set(false);
        expect(plan(ask).why).toBeUndefined();
      }
      expect(doc()).toBe(before);
    } finally {
      setRecordingHere('tt', false);
      leave();
    }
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

  it('knows every module that needs a file or a permission', () => {
    const items = new Map(maschineDesignCatalogue(rack()).flatMap((t) => t.groups.flatMap((g) => g.items)).map((i) => [i.type, i]));
    expect(Object.keys(MASCHINE_SETUP_IN_APP).filter((t) => !items.get(t)?.setup)).toEqual([]);
    // These have a file or a Connect button too, and work without either.
    const worksWithout = new Set(['maschineControl', 'toybox', 'gamepad', 'frametable', 'videocube', 'dx7', 'milkdrop', 'samsloop', 'wavecel', 'wavesculpt', 'cube', 'mappy']);
    // A sign of it in the module's own buttons, or in the code of its own panel.
    const panel = (dir: string | undefined) => {
      const at = new URL(`./${dir}/`, import.meta.url);
      if (!dir || !existsSync(at)) return '';
      return readdirSync(at).filter((f) => f.endsWith('.svelte')).map((f) => readFileSync(new URL(f, at), 'utf8')).join('');
    };
    const signs = [...items.keys()].filter((type) => {
      const face = (defs(type) as { face?: { extension?: string } }).face;
      return shellCellKindsFor(type).includes('file') || shellCellKeys(type).some((k) => /connect|pair/.test(k))
        || /type="file"|getUserMedia|getDisplayMedia|onclick=\{[^}]*connect/i.test(panel(face?.extension));
    });
    expect(Object.keys(MASCHINE_SETUP_IN_APP).filter((t) => !signs.includes(t))).toEqual([]);
    expect(signs.filter((t) => !MASCHINE_SETUP_IN_APP[t] && !worksWithout.has(t))).toEqual([]);
    expect([...worksWithout].filter((t) => MASCHINE_SETUP_IN_APP[t] || !items.has(t))).toEqual([]);
    for (const needs of Object.values(MASCHINE_SETUP_IN_APP)) expect(`Needs ${needs}`).toMatch(/^[\x20-\x7e]{1,48}$/);
  });

  it('has the groups the browser starts in', () => {
    const c = maschineDesignCatalogue(rack());
    for (const [family, group] of Object.values(MASCHINE_DESIGN_STARTS)) {
      expect(c.find((t) => t.name === family)?.groups.find((g) => g.name === group)?.items.length, `${family} / ${group}`).toBeGreaterThan(0);
    }
  });
});

describe('an edit shown on the old rack', () => {
  // Each kind of edit, and what another person does before the button is pressed.
  const wire = (from: [string, string], to: [string, string]) => {
    const p = plan(connect(from, to));
    if (p.edit?.kind !== 'connect') throw new Error(p.why);
    applyRackEdit(p.edit, defs);
  };
  let a = '';
  let b = '';
  let c = '';
  let d = '';
  beforeEach(() => {
    [a, b, c, d] = ['tidyVco', 'filter', 'adsr', 'adsr'].map((t) => add(t)) as [string, string, string, string];
  });
  it.each<[string, () => MaschineDesignEdit, () => void]>([
    ['Add', () => ({ kind: 'add', type: 'cloudseed', place: 'lane:3', gap: 1 }), () => make({ kind: 'remove', id: a })],
    ['Move', () => ({ kind: 'move', id: a, to: 1 }), () => add('cloudseed')],
    ['Remove', () => ({ kind: 'remove', id: b }), () => wire([c, 'env'], [b, 'cutoff'])],
    ['Remove, of one that has gone', () => ({ kind: 'remove', id: b }), () => make({ kind: 'remove', id: b })],
    ['Connect', () => connect([c, 'env'], [b, 'cutoff']), () => wire([d, 'env'], [b, 'cutoff'])],
    ['Unplug', () => ({ kind: 'unplug', edges: toMixer(b) }), () => make({ kind: 'unplug', edges: toMixer(b) })],
  ])('%s: is refused, in words the device can print, and the rack is left alone', (_name, ask, meanwhile) => {
    const shown = plan(ask());
    expect(shown.edit, shown.why).not.toBeNull();
    meanwhile();
    settle();
    const before = doc();
    const steps = undoManager.undoStack.length;
    const r = maschineAct({ kind: 'rackEdit', plan: shown });
    expect(r).toMatchObject({ ok: false });
    if (!r || r.ok) return;
    for (const t of [r.why, r.then ?? '']) expect(t).toMatch(/^[\x20-\x7e]{0,20}$/);
    expect(doc()).toBe(before);
    expect(undoManager.undoStack.length).toBe(steps);
  });

  it('a knob turned meanwhile is not a change', () => {
    const shown = plan({ kind: 'remove', id: b });
    ydoc.transact(() => {
      patch.nodes[a]!.params.cutoff = 0.3;
    });
    expect(maschineAct({ kind: 'rackEdit', plan: shown })).toMatchObject({ ok: true });
  });

  it('done is said only of what can be read back from the rack', () => {
    // Somebody's code puts the module straight back, in the same breath.
    const put = () => {
      if (!patch.nodes[b]) node(b, 'filter', 'audio');
    };
    ydoc.on('afterTransaction', put);
    try {
      expect(maschineAct({ kind: 'rackEdit', plan: plan({ kind: 'remove', id: b }) })).toEqual({ ok: false, why: 'Check the rack', then: 'It may have changed' });
    } finally {
      ydoc.off('afterTransaction', put);
    }
  });
});

describe('the canvas', () => {
  it('is told what came and went, and its place for each tile counts', () => {
    const added = vi.fn();
    const removed = vi.fn();
    const leave = setRackEditHost({ who: () => ({ isRackOwner: true, userId: 'u' }), watching: () => false, positionOf: (id) => patch.nodes[id]?.position ?? null, added, removed });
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

describe('the Matrix', () => {
  const jacks = (id: string, side: 'from' | 'to') => matrix().jacks(id, side, false);

  it('has the app’s cable colours', () => {
    const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
    for (const [type, hex] of Object.entries(MASCHINE_CABLE_HEX)) {
      const name = type.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
      const found = new RegExp(`--cable-(?:${type}|${name}):\\s*(#[0-9a-f]{6})`, 'i').exec(css)?.[1];
      expect(found?.toLowerCase(), type).toBe(hex);
    }
  });

  it('Group has the named sections of a module’s back panel', () => {
    add('tidyVco');
    const sections = (id: string, side: 'from' | 'to', legs = false) => [...new Set(matrix().jacks(id, side, legs).flatMap((j) => j.section ?? []))];
    expect(sections(order()[0]!, 'to')).toEqual(expect.arrayContaining(['Oscillator', 'Wavefolder', 'Envelopes']));
    // One plain list of outputs has no sections to name.
    expect(sections(order()[0]!, 'from')).toEqual([]);
    const mixer = sections(PINNED_MIXER_ID, 'to');
    expect(mixer).toEqual(expect.arrayContaining(['Channels', 'Aux Sends', 'Returns']));
    expect(sections(PINNED_MIXER_ID, 'to', true).sort()).toEqual([...mixer].sort());
    // It is a shorter way to a jack than all of them.
    const all = matrix().jacks(PINNED_MIXER_ID, 'to', false);
    expect(all.filter((j) => j.section === 'Returns').length).toBeLessThan(all.length / 4);
  });

  it('a section is what the back panel has, for every module, in words the device can print', () => {
    // DOOM is left out by name: its own files and tests are the owner's to open.
    const all = [...listModuleDefs(), ...listVideoModuleDefs(), ...listMetaModuleDefs()].filter((d) => d.type !== 'doom');
    const kinds = ['Audio', 'CV', 'Pitch', 'Gate', 'Trigger', 'Poly', 'Mod', 'Video', 'Other', 'Connected'];
    let named = 0;
    for (const d of all) {
      for (const [side, rail, parts] of [['to', d.inputs, rearFieldPlan(d as never).inputs], ['from', d.outputs, rearFieldPlan(d as never).outputs]] as const) {
        const got = maschineSections(d as never, side);
        const names = new Set(got.values());
        named += names.size;
        expect(names.size, d.type).toBeLessThanOrEqual(parts.length);
        for (const id of got.keys()) expect(rail.some((p) => p.id === id), `${d.type} ${id}`).toBe(true);
        for (const n of names) {
          expect(n, d.type).toMatch(/^[\x20-\x7e]+$/);
          expect(kinds, d.type).not.toContain(n);
        }
        // A jack may be without one only where its section says what a kind says.
        const parted = parts.length > 1 ? rail.filter((p) => !got.has(p.id)) : [];
        expect(new Set(parted.map((p) => p.type)).size, d.type).toBeLessThanOrEqual(parts.length);
      }
    }
    expect(named).toBeGreaterThan(100);
  });

  it('every crossing says what connecting it would do, over a rack with sound, control and picture', () => {
    for (const t of ['tidyVco', 'filter', 'cloudseed']) add(t);
    make({ kind: 'add', type: 'cloudseed', place: 'send:1' });
    const src = make({ kind: 'add', type: 'acidwarp', place: 'video' }).focus!.id;
    const ids = [...order(), src, OUTPUT1, PINNED_MIXER_ID, PINNED_CLIP_ID];
    const before = doc();
    const met = new Set<string>();
    const name = (id: string) => maschineDesignWorld().places.flatMap((p) => p.modules).find((m) => m.id === id)!.name;
    for (const from of ids) {
      for (const to of ids) {
        for (const o of jacks(from, 'from').slice(0, 6)) {
          for (const i of jacks(to, 'to').slice(0, 12)) {
            const ask = { kind: 'connect' as const, from: { id: from, jack: o.id }, to: { id: to, jack: i.id }, legs: false };
            const x = matrix().cross(ask);
            const at = `${name(from)} ${o.id} > ${name(to)} ${i.id}: ${x.state}`;
            met.add(x.state);
            if (x.choices) {
              expect(plan(ask).why, at).toBe('Pick a side');
              for (const c of x.choices) expect(plan({ ...ask, mode: c.mode }).edit, at).not.toBeNull();
              continue;
            }
            const p = plan(ask);
            if (x.state === 'no') expect(p.why, at).toBe("Can't connect these");
            else if (x.state === 'on') expect(p.why, at).toBe('Already connected');
            else {
              expect(p.edit, at).not.toBeNull();
              if (x.state === 'taken') expect(p.out, at).toBeGreaterThan(0);
              else if (x.state !== 'part') expect(p.out, at).toBe(0);
              expect(p.verb, at).toBe(p.out ? 'Replace' : 'Connect');
              // Anything that goes is asked about.
              if (p.out) expect(p.review, at).not.toEqual([]);
            }
          }
        }
      }
    }
    expect([...met].sort()).toEqual(expect.arrayContaining(['branch', 'free', 'no', 'on', 'taken']));
    expect(doc()).toBe(before);
  });

  it('a refusal is the app’s own sentence', () => {
    const vco = add('tidyVco');
    const video = getVideoModuleDef('videoOut')!.inputs.find((p) => isVideoCableType(p.type))!;
    const x = matrix().cross({ kind: 'connect', from: { id: vco, jack: 'out_l' }, to: { id: OUTPUT1, jack: video.id }, legs: false });
    expect(x).toMatchObject({ state: 'no', words: patchRefusalText({ direction: 'output', type: 'audio' }, { direction: 'input', type: video.type }) });
  });

  it('connect then unplug: two steps in the app’s undo, taken back one at a time', () => {
    const [a, b] = [add('cloudseed'), add('cloudseed')];
    node('free', 'cloudseed', 'audio');
    undoManager.clear();
    const start = doc();
    const [o, i] = [jacks(b, 'from')[0]!, jacks('free', 'to')[0]!];
    expect(o.ports).toHaveLength(2);
    make(connect([b, o.id], ['free', i.id]));
    const joined = doc();
    const x = matrix().cross(connect([b, o.id], ['free', i.id]) as never);
    expect(x.state).toBe('on');
    expect(x.edges).toHaveLength(2);
    make({ kind: 'unplug', edges: [...x.edges] });
    expect(matrix().cross(connect([b, o.id], ['free', i.id]) as never).edges).toEqual([]);
    expect(undoManager.undoStack).toHaveLength(2);
    undoLatestEdit();
    settle();
    expect(doc()).toBe(joined);
    maschineAct({ kind: 'rackUndo' });
    settle();
    expect(doc()).toBe(start);
    expect(latestEdit()).toBeNull();
    expect(a).not.toBe(b);
  });

  it('a cable the lane made asks before it goes, stays out, and comes back with the lane', () => {
    const vco = add('tidyVco');
    const cables = toMixer(vco);
    const p = plan({ kind: 'unplug', edges: [cables[0]!] });
    expect(p.review).toEqual(['Unplugs Tidy VCO from Mixer', 'The lane puts it back if you change the lane', 'Tidy VCO goes quiet: Notes only · Patch out']);
    make({ kind: 'unplug', edges: [cables[0]!] });
    settle();
    expect(toMixer(vco)).toEqual([]);
    // Back by hand, on the same channel.
    const start = matrix().start(vco, PINNED_MIXER_ID)!;
    expect(start.to).toMatch(/^ch3/);
    make(connect([vco, start.from], [PINNED_MIXER_ID, start.to]));
    expect(toMixer(vco)).toHaveLength(cables.length);
    expect(matrix().cross(connect([vco, start.from], [PINNED_MIXER_ID, start.to]) as never).state).toBe('on');
    // Or by a change to the lane.
    make({ kind: 'unplug', edges: toMixer(vco) });
    expect(toMixer(vco)).toEqual([]);
    add('filter');
    expect(edges().some((e) => patch.edges[e]!.target.nodeId === PINNED_MIXER_ID)).toBe(true);
  });

  it('one side of a pair: Legs makes it, the pair shows half, and Connect adds the other', () => {
    node('a', 'cloudseed', 'audio');
    node('b', 'cloudseed', 'audio');
    const [o, i] = [jacks('a', 'from')[0]!, jacks('b', 'to')[0]!];
    make(connect(['a', o.ports[1]!], ['b', i.ports[1]!], true));
    expect(edges()).toHaveLength(1);
    const pair = connect(['a', o.id], ['b', i.id]);
    expect(matrix().cross(pair as never)).toMatchObject({ state: 'part', side: 'R', words: 'Right side only' });
    make(pair);
    expect(edges()).toHaveLength(2);
    expect(matrix().cross(pair as never).state).toBe('on');
  });

  it('asks about a loop, and about a screen that already shows something; not about a dark one', () => {
    node('a', 'filter', 'audio');
    node('b', 'filter', 'audio');
    const [out, into] = [jacks('a', 'from').find((j) => j.kind === 'Audio')!.id, jacks('a', 'to').find((j) => j.kind === 'Audio')!.id];
    make(connect(['a', out], ['b', into]));
    expect(plan(connect(['b', out], ['a', into])).review).toEqual(['It may feed back: this makes a loop']);
    // The ports of FILTER have one id on both sides: the way back is not there yet.
    expect(matrix().cross(connect(['b', out], ['a', into]) as never).state).toBe('free');

    const [one, two] = [0, 1].map(() => make({ kind: 'add', type: 'acidwarp', place: 'video' }).focus!.id);
    expect(matrix().suggest(one!, 'to')).toBe(OUTPUT1);
    const at = matrix().start(one!, OUTPUT1)!;
    expect(plan(connect([one!, at.from], [OUTPUT1, at.to])).review).toEqual([]);
    make(connect([one!, at.from], [OUTPUT1, at.to]));
    const p = plan(connect([two!, at.from], [OUTPUT1, at.to]));
    expect(p.verb).toBe('Replace');
    expect(p.review).toEqual(['Takes out a cable made by hand', 'Acidwarp goes quiet: Placed, not on air', 'Changes Output 1']);
    // The rack changes under the question: it is not the same question.
    make({ kind: 'unplug', edges: edges().filter((e) => patch.edges[e]!.target.nodeId === OUTPUT1) });
    expect(plan(connect([two!, at.from], [OUTPUT1, at.to])).sig).not.toBe(p.sig);
  });

  it('suggests the next module up the lane, then the mixer, and never writes', () => {
    const [vco, fx] = [add('tidyVco'), add('filter')];
    const before = doc();
    expect(matrix().suggest(vco!, 'to')).toBe(fx);
    expect(matrix().suggest(fx!, 'to')).toBe(PINNED_MIXER_ID);
    expect(matrix().suggest(fx!, 'from')).toBe(vco);
    expect(doc()).toBe(before);
  });

  it('DOOM has no jacks here and cannot be patched from the device', () => {
    node('d', 'doom', 'video');
    expect(matrix().jacks('d', 'from', false)).toEqual([]);
    const at = getVideoModuleDef('doom')!.outputs[0]!.id;
    expect(plan(connect(['d', at], [OUTPUT1, 'in'])).edit).toBeNull();
  });
});
