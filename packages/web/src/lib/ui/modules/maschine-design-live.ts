// MASCHINE+ DESIGN and the live rack: the rack as Design's screens read it, the
// modules that can be added, what an edit would do, and doing it.
//
// WHAT AN EDIT WOULD DO is worked out by making it on a copy and letting the
// lanes settle there (previewRackEdit), then reading the copy the same way the
// screens read the real rack. So the screens show the cables the edit makes, not
// a guess. Two things an add does are not cables, so they are listed in words:
// the lane's automation takes the new module in, and the first module in a send
// opens that send on the lanes in use.
//
// Everything here is kept until the rack changes: the screens ask on every
// refresh.

import * as store from '$lib/graph/store';
import { copyRack, type RackGraph } from '$lib/graph/rack-graph';
import type { Edge, ModuleNode } from '$lib/graph/types';
import { canonicalLaneColors, canonicalClipPlayerId } from '$lib/graph/lane-colors';
import { defaultLaneColorHex } from '$lib/audio/modules/clip-types';
import { columnPitch, shellStackAnchorY } from '$lib/graph/channel-columns';
import { PINNED_MIXER_ID, WCOL_EDGE_PREFIX } from '$lib/graph/column-reconcile';
import { MASCHINE_CONTROL_TYPE } from '$lib/graph/maschine-control';
import {
  addRefusal,
  applyRackEdit,
  laneOrder,
  planAddToLane,
  planAddToVideo,
  planMoveInLane,
  planUnplug,
  planRemove,
  previewRackEdit,
  rackEditCheck,
  recordingRefusal,
  sendsToRaise,
  type LaneRef,
  type RackEdit,
  type RackEditDefs,
  type RackEditPreview,
  type RackGeometry,
} from '$lib/graph/rack-edit';
import { rackEditHost } from '$lib/graph/rack-edit-host';
import { editStep, latestEdit, latestRedo, nameLatestEdit } from '$lib/control/edit-undo';
import { groupDefs, type DefLike } from '$lib/ui/module-categories';
import { SHELL_TILE_H_SLOT, SHELL_TILE_W } from '$lib/ui/workflow/module-shell-model';
import { getModuleDef, listModuleDefs } from '$lib/audio/module-registry';
import { getVideoModuleDef, listVideoModuleDefs } from '$lib/video/module-registry';
import { getMetaModuleDef, listMetaModuleDefs } from '$lib/meta/module-registry';
import { MASCHINE_LANES } from '$lib/control/maschine/maschine-modes';
import {
  maschineLaneOf,
  type MaschineDesignEdit,
  type MaschineDesignFamily,
  type MaschineDesignList,
  type MaschineDesignModule,
  type MaschineDesignPlace,
  type MaschineDesignPlaceKey,
  type MaschineDesignPlan,
  type MaschineDesignRow,
  type MaschineDesignWorld,
  type MaschineEditResult,
  type MaschineHistoryStep,
} from '$lib/control/maschine/maschine-design';
import type { MaschineMatrixWorld } from '$lib/control/maschine/maschine-matrix';
import { closesLoop, maschineConnectEdit, maschineMatrixWorldOf } from './maschine-matrix-world';
import { MASCHINE_SETUP_IN_APP } from './maschine-design-setup';
import { NOT_LISTED, kindOf, linksOf, maschineDesignWorldOf, moduleNames, words, type Def, type Defs, type Link } from './maschine-design-world';

/** Modules the device does not offer, by name.
 *  - doom: the owner's ruling, 2026-12-27: "no to doom".
 *  - cadillac: a car that drives across the canvas. It has no place in a lane or
 *    in the video area to be put in. */
export const NOT_ADDABLE: ReadonlySet<string> = new Set(['doom', 'cadillac']);

const def: Defs = (type) =>
  (getModuleDef(type as never) ?? getVideoModuleDef(type as never) ?? getMetaModuleDef(type as never)) as Def | undefined;
const editDefs = def as unknown as RackEditDefs;

const nodesOf = (rack: RackGraph) =>
  Object.fromEntries(Object.entries(rack.nodes).filter((e): e is [string, ModuleNode] => !!e[1]));

// ──────────────────────────── what can be added ────────────────────────────

/** The app's own Add menu, less what the device does not offer. One at its limit
 *  stays in the list and says so. */
export function maschineDesignCatalogue(rack: RackGraph): MaschineDesignFamily[] {
  type Entry = DefLike & Def & { type: string; maxInstances?: number; docs?: { blurb?: string } };
  const all = [...listModuleDefs(), ...listVideoModuleDefs(), ...listMetaModuleDefs()] as unknown as Entry[];
  const who = rackEditHost().who();
  return groupDefs(all.filter((d) => !NOT_ADDABLE.has(d.type))).map((top) => ({
    name: top.top,
    groups: top.subs.map((g) => ({
      name: g.name,
      items: g.defs.map((d) => {
        const setup = MASCHINE_SETUP_IN_APP[d.type];
        const no = addRefusal(rack, d.type, d, who);
        const why = !no ? undefined : no.reason === 'cap' && d.maxInstances === 1 ? 'Already in the rack' : no.reason === 'owner-only' ? 'Not available here' : 'Limit reached';
        return { type: d.type, name: words(d.label ?? d.type), tag: kindOf(d), about: d.docs?.blurb, ...(why ? { why } : {}), ...(setup ? { setup } : {}) };
      }),
    })),
  }));
}

// ──────────────────────────── what an edit would do ────────────────────────

const REFUSED: Record<string, string> = {
  'no-mixer': 'No mixer in the rack',
  'video-full': 'Video area full',
  cap: 'Limit reached',
  picturebox: 'Limit reached',
  samsloop: 'Limit reached',
  same: 'No change',
  missing: 'It has gone',
  'no-lane': 'Not in a lane',
  pinned: "Can't be removed",
  undeletable: "Can't be removed",
  recording: 'Stop recording first',
  'recording-elsewhere': 'Someone is recording',
};

const no = (why: string): MaschineDesignPlan => ({
  why, nowPath: '', nextPath: '', now: [], next: [], out: 0, in: 0, review: [], sig: `no:${why}`, focus: null, done: [why, null], edit: null,
});

function laneRef(key: MaschineDesignPlaceKey): LaneRef | null {
  const lane = maschineLaneOf(key);
  if (lane !== null) return { kind: 'columns', key: lane + 1 };
  return key.startsWith('send:') ? { kind: 'sends', key: Number(key.slice(5)) } : null;
}

/** Why the device does not take this one out, on top of the app's own rules. */
function keepWhy(n: ModuleNode | undefined): string | null {
  if (n?.type === MASCHINE_CONTROL_TYPE) return 'It runs the Maschine';
  return null;
}

/** "Tidy VCO → Filter → Mixer 3", from the lines of a signal path. */
function pathWords(rows: readonly MaschineDesignRow[]): string {
  const runs: string[][] = [];
  for (const r of rows) {
    if (r.left === 'Master' || r.right?.endsWith('· notes')) continue;
    if (!r.right?.startsWith('→ ')) {
      runs.push([r.left, 'nowhere']);
      continue;
    }
    const to = r.right.slice(2).replace(/ L\+R$/, '');
    const last = runs.at(-1);
    if (last?.at(-1) === r.left) last.push(to);
    else runs.push([r.left, to]);
  }
  return runs.map((r) => r.join(' → ')).join(', ');
}

const reaching = (m: MaschineDesignModule) => /^(Reaches |On )/.test(m.status);

/** Try an edit on a copy of `rack` and say what it does. PURE but for the ids a
 *  new module gets. */
export function maschineDesignPlanOf(
  rack: RackGraph,
  ask: MaschineDesignEdit,
  geometry: RackGeometry,
  who: { isRackOwner: boolean | undefined; userId: string | null },
  laneHexes: readonly string[],
): MaschineDesignPlan {
  // Asked for by name or not: the lists never offer these.
  if (ask.kind === 'add' && NOT_ADDABLE.has(ask.type)) return no('Not available here');
  const patching = ask.kind === 'connect' || ask.kind === 'unplug';
  const touches =
    ask.kind === 'add' ? [] : ask.kind === 'connect' ? [ask.from.id, ask.to.id]
      : ask.kind === 'unplug' ? ask.edges.flatMap((e) => [rack.edges[e]?.source.nodeId, rack.edges[e]?.target.nodeId]) : [ask.id];
  if (touches.some((n) => NOT_LISTED.has(rack.nodes[n ?? '']?.type ?? ''))) return no('Not available here');
  if (ask.kind === 'remove') {
    const why = keepWhy(rack.nodes[ask.id]);
    if (why) return no(why);
  }
  const lane = ask.kind === 'add' ? laneRef(ask.place) : null;
  const cable = ask.kind === 'connect' ? maschineConnectEdit(rack, ask, editDefs) : null;
  if (cable && 'why' in cable) return no(cable.why);
  const planned =
    ask.kind === 'connect'
      ? { ok: true as const, edit: (cable as { edit: RackEdit }).edit }
      : ask.kind === 'unplug'
        ? planUnplug(rack, ask.edges, editDefs)
        : ask.kind === 'move'
      ? planMoveInLane(rack, ask.id, ask.to)
      : ask.kind === 'remove'
        ? planRemove(rack, ask.id, editDefs)
        : lane
          ? planAddToLane(rack, { type: ask.type, lane, gap: ask.gap, who, geometry }, editDefs)
          : ask.place === 'video'
            ? planAddToVideo(rack, { type: ask.type, who, geometry }, editDefs)
            : null;
  if (!planned) return no('Not added here');
  const id = ask.kind === 'add' ? (planned.ok ? (planned.edit as { node: ModuleNode }).node.id : '') : patching ? '' : ask.id;

  // A move to where it is already: its path, and nothing to do.
  const same = !planned.ok && planned.refusal.reason === 'same';
  if (!planned.ok && !same) return no(REFUSED[planned.refusal.reason] ?? 'Not available here');
  const edit = planned.ok ? planned.edit : null;
  const p: RackEditPreview = edit ? previewRackEdit(rack, edit, editDefs) : { before: rack, after: rack, added: [], removed: [] };

  const nodes = { ...nodesOf(p.before), ...nodesOf(p.after) };
  const names = moduleNames({ nodes, edges: {} }, def, canonicalClipPlayerId(nodes));
  const name = (n: string) => names.get(n) ?? n;
  const read = (r: RackGraph) => maschineDesignWorldOf(r, { defs: def, laneHexes, names });
  const [before, after] = [read(p.before), read(p.after)];
  const holds = (w: MaschineDesignWorld, m: string) =>
    w.places.find((x) => x.key !== 'builtins' && x.modules.some((y) => y.id === m)) ?? w.places.find((x) => x.modules.some((y) => y.id === m));
  const key = (ask.kind === 'add' ? ask.place : holds(before, id)?.key) ?? 'loose';
  const at = (w: MaschineDesignWorld) => w.places.find((x) => x.key === key)!;
  const [was, will] = [at(before), at(after)];
  // The cable's input end, for the words about it.
  const end = ask.kind === 'connect' ? ask.to.id : ask.kind === 'unplug' ? (rack.edges[ask.edges[0] ?? '']?.target.nodeId ?? '') : '';
  if (same) return { ...no('No change'), nowPath: pathWords(was.route), nextPath: pathWords(was.route) };

  // The cables, a stereo pair as one.
  const cables = (r: RackGraph) => new Map(linksOf({ nodes: nodesOf(r), edges: r.edges }, def).map((l) => [[l.from, l.fromLabel, l.to, l.toLabel, l.legs].join('\u0000'), l]));
  const [old, neu] = [cables(p.before), cables(p.after)];
  const row = (l: Link): MaschineDesignRow => ({ left: `${name(l.from)} · ${l.fromLabel}`, right: `→ ${name(l.to)} · ${l.toLabel}${l.legs > 1 ? ' L+R' : ''}` });
  const out = [...old].filter(([k]) => !neu.has(k)).map(([, l]) => l);
  const into = [...neu].filter(([k]) => !old.has(k)).map(([, l]) => l);

  // What an edit does besides cables.
  const also: MaschineDesignRow[] = [];
  if (ask.kind === 'add' && lane?.kind === 'columns' && canonicalClipPlayerId(rack.nodes as never)) also.push({ left: `Joins lane ${lane.key}'s automation` });
  if (ask.kind === 'add' && lane?.kind === 'sends' && laneOrder(rack, lane).length === 0) {
    const opens = sendsToRaise(rack, lane.key);
    if (opens.length) also.push({ left: `Opens send ${lane.key} on lane${opens.length > 1 ? 's' : ''} ${opens.join(', ')}` });
  }
  if (ask.kind === 'move' && !out.length && !into.length) also.push({ left: 'Only the order: the same cables' });

  // What the player should be asked about.
  const review: string[] = [];
  const byHand = (e: Edge) => !e.id.startsWith(WCOL_EDGE_PREFIX);
  const pulled = new Set(Object.values((rack.nodes[PINNED_MIXER_ID]?.data as { wcolDetached?: Record<string, string[]> } | undefined)?.wcolDetached ?? {}).flat());
  const back = p.added.filter((e) => pulled.has(e.id)).length;
  if (back) review.push(`Puts back ${back === 1 ? 'a cable' : `${back} cables`} you took out`);
  const mine = p.removed.filter(byHand).length;
  if (mine && ask.kind !== 'unplug') review.push(`Takes out ${mine === 1 ? 'a cable' : `${mine} cables`} made by hand`);
  const all = (w: MaschineDesignWorld) => new Map(w.places.flatMap((x) => x.modules).map((m) => [m.id, m]));
  const [oldMods, newMods] = [all(before), all(after)];
  for (const [m, v] of oldMods) {
    const next = newMods.get(m);
    if (next && reaching(v) && !reaching(next)) review.push(`${v.name} goes quiet: ${next.status}`);
  }
  const fed = (r: RackGraph, n: string) => Object.values(r.edges).filter((e) => e?.target.nodeId === n).map((e) => e!.id).sort().join();
  for (const [n, x] of Object.entries(nodesOf(p.after))) {
    // A first cable into an empty one is what the player asked for.
    if (ask.kind === 'connect' && !fed(p.before, n)) continue;
    if ((x.type === 'videoOut' || x.type === 'recorderbox' || x.type === 'audioOut') && fed(p.before, n) !== fed(p.after, n)) {
      review.push(x.type === 'recorderbox' ? `Changes what ${name(n)} records` : `Changes ${name(n)}`);
    }
  }
  const gone = oldMods.get(id);
  if (ask.kind === 'connect') {
    const lost = p.removed.filter((e) => !byHand(e)).length;
    if (out.length && lost) review.push(`Takes out ${lost === 1 ? 'a cable' : 'cables'} the lane made`);
    if (closesLoop(rack, edit as Extract<RackEdit, { kind: 'connect' }>)) review.push('It may feed back: this makes a loop');
  }
  if (ask.kind === 'unplug') {
    const [a] = out;
    if (p.removed.some((e) => !byHand(e))) review.unshift('The lane puts it back if you change the lane');
    review.unshift(a ? `Unplugs ${name(a.from)} from ${name(a.to)}` : 'Unplugs this cable');
  }
  // Taking a module out always asks, and says first where it was heard or seen.
  if (ask.kind === 'remove') review.unshift(gone && reaching(gone) ? `Takes out ${name(id)}: ${gone.status}` : `Takes out ${name(id)}`);

  const list = (heading: string, rows: MaschineDesignRow[]): MaschineDesignList[] => (rows.length ? [{ heading, rows }] : []);
  if (patching) {
    const m = newMods.get(end);
    const state: MaschineDesignRow[] = m ? [{ left: m.name, right: m.status }] : [];
    return {
      nowPath: '', nextPath: '',
      now: out.length ? list('Cables that go', out.map(row)) : [{ heading: 'Cables that go', rows: [{ left: 'None' }] }],
      next: [...list('Cables that come', into.map(row)), ...list('After it', state)],
      out: out.length, in: into.length, review,
      sig: JSON.stringify([p.removed.map((e) => e.id).sort(), p.added.map((e) => e.id).sort(), review]),
      verb: ask.kind === 'unplug' ? 'Unplug' : out.length ? 'Replace' : 'Connect',
      focus: null, done: ask.kind === 'unplug' ? ['Unplugged', 'SHIFT+pad 1: undo'] : ['Connected', null], edit,
    };
  }

  const path = (x: MaschineDesignPlace, fallback: MaschineDesignRow[]): MaschineDesignList => ({ heading: 'Signal path', rows: x.stack ? (x.route.length ? x.route : [{ left: 'Empty' }]) : fallback });
  const placed = newMods.get(id);
  const seen = ask.kind === 'add' && !lane && placed?.status === 'Placed, not on air';
  const beside = ask.kind === 'remove' ? was.modules[Math.max(0, was.modules.findIndex((m) => m.id === id) - 1)] : null;
  const stayed = beside && beside.id !== id ? beside : was.modules.find((m) => m.id !== id && !m.missing);
  return {
    nowPath: pathWords(was.route),
    nextPath: pathWords(will.route),
    now: [path(was, gone ? [{ left: gone.name, right: gone.status }] : [{ left: 'Not there yet' }]), ...list('Cables that go', out.map(row))],
    next: [path(will, placed ? [{ left: placed.name, right: placed.status }] : [{ left: name(id), right: 'Taken out' }]), ...list('Cables that come', into.map(row)), ...list('It also', also)],
    out: out.length,
    in: into.length,
    review,
    // A new module gets a fresh id each time it is planned: it is not a change.
    // The order of its lane is: slot 3 means nothing in another order.
    sig: JSON.stringify([
      p.removed.map((e) => e.id).sort(), p.added.map((e) => e.id).sort(), review, also,
      edit && (edit.kind === 'add' || edit.kind === 'move') && edit.lane ? laneOrder(p.after, edit.lane) : null,
    ]).replaceAll(id, '*'),
    focus: ask.kind === 'remove' ? (stayed ? { place: key, id: stayed.id } : null) : { place: key, id },
    done: ask.kind === 'move' ? ['Moved', null] : ask.kind === 'remove' ? ['Removed', 'SHIFT+pad 1: undo'] : seen ? ['Placed, not on air', 'Patch out to show it'] : ['Added', null],
    edit,
  };
}

// ──────────────────────────── the live rack ────────────────────────────

let watched: typeof store.ydoc | null = null;
let kept: MaschineDesignWorld | null = null;
let keptBlocked: string | null = null;
const forget = () => {
  kept = null;
};

/** Every name a module has had while Design was looking: one that has been taken
 *  out can still be called by it. */
const known = new Map<string, string>();

/** What a step of the app's undo did, to read after "Undo". */
function historyStep(rack: RackGraph, step: object | null): MaschineHistoryStep | null {
  if (!step) return null;
  const made = editStep(step);
  if (made?.name) return { step, words: made.name, here: true };
  const f = made?.facts;
  const one = (verb: string, ids: ReadonlySet<string>): string => {
    const [id] = ids;
    return ids.size === 1 ? `${verb} ${known.get(id!) ?? 'a module'}` : `${verb} ${ids.size} modules`;
  };
  const say = (): string => {
    if (!f) return 'last edit';
    if (f.added.size) return one('add', f.added);
    if (f.removed.size) return one('remove', f.removed);
    if (f.cablesIn && f.cablesOut) return 'change of cables';
    if (f.cablesIn) return 'connect';
    if (f.cablesOut) return 'unplug';
    if (f.lanes) return 'move in a lane';
    if (f.moved.size) return one('move', f.moved);
    if (f.turned.size) return one('turn', f.turned);
    if (f.edited.size) return [...f.edited].every((id) => rack.nodes[id]?.type === 'clipplayer') ? 'clip edit' : one('edit', f.edited);
    return 'last edit';
  };
  return { step, words: say(), here: false };
}

/** What Design calls an edit it has made. */
function editName(plan: MaschineDesignPlan): string {
  const ask = plan.ask!;
  if (ask.kind === 'connect') return plan.out ? 'replace a cable' : `connect ${known.get(ask.from.id) ?? ''}`.trim();
  if (ask.kind === 'unplug') return 'unplug';
  if (ask.kind === 'add') return `add ${words(def(ask.type)?.label ?? ask.type)}`;
  return `${ask.kind} ${known.get(ask.id) ?? 'a module'}`;
}

/** The live rack as Design reads it. */
export function maschineDesignWorld(): MaschineDesignWorld {
  if (watched !== store.ydoc) {
    // Another rack is open.
    watched?.off('update', forget);
    watched = store.ydoc;
    watched.on('update', forget);
    kept = null;
    known.clear();
  }
  const blocked = maschineEditBlocked();
  if (blocked !== keptBlocked) {
    keptBlocked = blocked;
    kept = null;
  }
  const [undo, redo] = [latestEdit(), latestRedo()];
  if (!kept || (kept.undo?.step ?? null) !== undo || (kept.redo?.step ?? null) !== redo) {
    const colors = canonicalLaneColors(store.patch.nodes as never);
    const laneHexes = Array.from({ length: MASCHINE_LANES }, (_, i) => colors[i] ?? defaultLaneColorHex(i));
    const rack = copyRack(store.patch as unknown as RackGraph);
    for (const [id, name] of moduleNames(rack, def, canonicalClipPlayerId(rack.nodes as never))) known.set(id, name);
    let catalogue: MaschineDesignFamily[] | null = null;
    const plans = new Map<string, MaschineDesignPlan>();
    let matrix: MaschineMatrixWorld | null = null;
    const jacks = () => (matrix ??= maschineMatrixWorldOf(rack, def));
    kept = {
      ...maschineDesignWorldOf(rack, { defs: def, laneHexes, undo: historyStep(rack, undo), redo: historyStep(rack, redo) }),
      matrix: {
        jacks: (...a) => jacks().jacks(...a),
        cross: (...a) => jacks().cross(...a),
        cables: (...a) => jacks().cables(...a),
        suggest: (...a) => jacks().suggest(...a),
        start: (...a) => jacks().start(...a),
      },
      catalogue: () => (catalogue ??= maschineDesignCatalogue(rack)),
      plan: (ask) => {
        if (blocked) return no(blocked);
        // Recording starts and stops without a change to the rack, so this one is
        // asked every time and never kept.
        const take = ask.kind === 'remove' ? recordingRefusal(ask.id) : null;
        if (take) return no(REFUSED[take]!);
        const k = JSON.stringify(ask);
        let plan = plans.get(k);
        if (!plan) {
          const host = rackEditHost();
          const geometry: RackGeometry = {
            sizeOf: () => ({ w: SHELL_TILE_W, h: SHELL_TILE_H_SLOT }),
            pitch: columnPitch(),
            anchorY: shellStackAnchorY(),
            positionOf: (n) => host.positionOf(n),
          };
          plan = { ...maschineDesignPlanOf(rack, ask, geometry, host.who(), laneHexes), ask };
          plans.set(k, plan);
        }
        return plan;
      },
    };
  }
  return kept;
}

/** Why this person may not edit the rack, or null. On screen a watcher's whole
 *  canvas is out of reach; the device has no canvas, so it has to ask. */
export const maschineEditBlocked = (): string | null => (rackEditHost().watching() ? 'You are watching' : null);

/** Make an edit Design has shown, as one undo step. It is planned again from the
 *  rack as it is at this moment, and refused if it would now do anything other
 *  than what was shown. True only once the rack has been read back. */
export function maschineDesignApply(shown: MaschineDesignPlan): MaschineEditResult {
  if (!shown.edit || !shown.ask) return { ok: false, why: 'Not possible now' };
  const plan = maschineDesignWorld().plan!(shown.ask);
  if (plan.why || !plan.edit) return { ok: false, why: plan.why ?? 'Not possible now' };
  const changed = { ok: false, why: 'The rack changed', then: 'Look, press again' } as const;
  if (plan.sig !== shown.sig) return changed;
  const { edit } = plan;
  const last = latestEdit();
  const took = rackEditCheck(store.patch as unknown as RackGraph, edit, editDefs);
  if (!applyRackEdit(edit, editDefs)) return changed;
  if (edit.kind === 'add') rackEditHost().added(edit.node.id);
  if (edit.kind === 'remove') rackEditHost().removed(edit.nodeId);
  const done = took();
  // Not a name for whatever was there before, if nothing went in.
  if (latestEdit() !== last) nameLatestEdit(editName(plan));
  forget();
  return done ? { ok: true, plan } : { ok: false, why: 'Check the rack', then: 'It may have changed' };
}
