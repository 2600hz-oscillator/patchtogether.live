// MASCHINE+ MATRIX and the rack: a module's jacks, what is at a crossing of two
// of them, and the cables a module has. It only reads.
//
// THE RULES ARE THE APP'S. A crossing is judged by MATRIXMIX's own
// `classifyCell`, the sides a cable takes by the planner every hand-made cable
// goes through, the question about unequal widths by the canvas's chooser, and a
// refusal is worded by `patch-refusal`. What is added here is only the pair: a
// stereo jack is one jack on the pads, so a crossing can be two cables.
//
// PURE. maschine-design-live.ts reads the live rack through it.

import { effectiveOutputType, makeAdoptionGraph } from '$lib/graph/adopted-type';
import { canonicalClipPlayerId } from '$lib/graph/lane-colors';
import { PINNED_MIXER_ID, WCOL_EDGE_PREFIX } from '$lib/graph/column-reconcile';
import { OUTPUT_SLOTS } from '$lib/graph/device-slots';
import { patchRefusalText } from '$lib/graph/patch-refusal';
import { cableChoice, laneOfNode, laneOrder, planCableLegs, planConnect, type CableRequest, type ConnectEdit, type RackEditDefs } from '$lib/graph/rack-edit';
import type { RackGraph } from '$lib/graph/rack-graph';
import { isVideoCableType, type CableType, type Edge, type ModuleNode } from '$lib/graph/types';
import type {
  MaschineConnectAsk,
  MaschineCrossing,
  MaschineDesignCable,
  MaschineDesignJack,
  MaschineMatrixSide,
  MaschineMatrixWorld,
} from '$lib/control/maschine/maschine-matrix';
import { MASCHINE_OVERLAY_MAX } from '$lib/control/maschine/maschine-protocol';
import { classifyCell, jacksForDef, resolvePatchRoles, type CellClassification, type Jack } from '$lib/ui/matrixmix-grid';
import { resolveVerboseLabel } from '$lib/ui/patch-panel-labels';
import { collapseStereoPorts, collapsedPortIds } from '$lib/ui/stereo-jack-collapse';
import { rearFieldPlan, rearSectionHoles } from '$lib/ui/workflow/rear-card-model';
import { NOT_LISTED, linksOf, moduleNames, words, type Def, type Defs } from './maschine-design-world';

/** The cable colours of the app (lib/styles/tokens.css; a test holds the two
 *  together). */
export const MASCHINE_CABLE_HEX: Readonly<Record<string, string>> = {
  audio: '#38d3c8',
  pitch: '#9be08a',
  gate: '#f2c14e',
  cv: '#7bd66a',
  polyPitchGate: '#ff7bc2',
  keys: '#ff9dd4',
  image: '#c99bff',
  'mono-video': '#a56bf0',
  video: '#b57bff',
};
const hexOf = (type: string) => MASCHINE_CABLE_HEX[type] ?? '#c4c4cc';

const KINDS: Readonly<Record<string, string>> = { audio: 'Audio', cv: 'CV', pitch: 'Pitch', gate: 'Gate', polyPitchGate: 'Poly', modsignal: 'Mod' };

const kindOfPort = (type: string, edge: string | undefined) =>
  isVideoCableType(type as CableType) ? 'Video' : edge === 'trigger' ? 'Trigger' : (KINDS[type] ?? 'Other');

/** As much of a section's heading as the device has room for: "3 · click — the
 *  edge" is "Click". */
function sectionWords(label: string): string {
  const [first, ...rest] = label.split(' — ')[0]!.split(' · ').filter((p, i, all) => i > 0 || all.length === 1 || !/^\d+$/.test(p));
  let out = first!;
  for (const p of rest) {
    if (`${out}, ${p}`.length > MASCHINE_OVERLAY_MAX) break;
    out += `, ${p}`;
  }
  return words(/^\d+$/.test(out) ? `part ${out}` : out);
}

/** The named sections of one side of a module, by port, as its back panel has
 *  them. One that has every jack, or the same ones as a kind of its name, says
 *  nothing the group list does not have already. */
export function maschineSections(def: Def, side: MaschineMatrixSide): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  const [rail, plan] = side === 'from' ? [def.outputs, rearFieldPlan(def as never).outputs] : [def.inputs, rearFieldPlan(def as never).inputs];
  if (plan.length < 2) return out;
  const kind = new Map(rail.map((p) => [p.id, kindOfPort(p.type, p.edge)]));
  const used = new Set(['Connected', 'Other', 'Video', 'Trigger', ...Object.values(KINDS)]);
  for (const s of plan) {
    const ids = rearSectionHoles([s]).flatMap((h) => [h.portId, ...(h.stereoSiblingPortId ? [h.stereoSiblingPortId] : [])]);
    // A long list of outputs is parted by kind: "cv out".
    const name = sectionWords(side === 'from' ? s.label.replace(/ out$/, '') : s.label);
    const same = [...kind].filter(([, k]) => k === name).map(([id]) => id);
    if (same.length === ids.length && same.every((id) => ids.includes(id))) continue;
    let one = used.has(name) ? `Other ${name}` : name;
    for (let i = 2; used.has(one); i++) one = `${name} (${i})`;
    used.add(one);
    for (const id of ids) out.set(id, one);
  }
  return out;
}

type Leg = { from: string; to: string };
const SIDE_WORDS = { left: 'Left', right: 'Right', both: 'Both' } as const;

/** The two jacks of an ask, as ports, and every way they can be joined. */
function read(rack: RackGraph, defs: RackEditDefs, ask: MaschineConnectAsk) {
  const nodeOf = (id: string) => (rack.nodes[id] && !NOT_LISTED.has(rack.nodes[id]!.type) ? rack.nodes[id]! : null);
  const [src, dst] = [nodeOf(ask.from.id), nodeOf(ask.to.id)];
  const [srcDef, dstDef] = [src && defs(src.type), dst && defs(dst.type)];
  const out = srcDef?.outputs.find((p) => p.id === ask.from.jack);
  const into = dstDef?.inputs.find((p) => p.id === ask.to.jack);
  if (!srcDef || !dstDef || !out || !into) return null;
  const request: CableRequest = {
    from: { nodeId: ask.from.id, portId: out.id },
    to: { nodeId: ask.to.id, portId: into.id },
    sourceType: out.type,
    targetType: into.type,
  };
  const legsOf = (r: CableRequest): Leg[] => planCableLegs(rack, r, defs).legs.map((l) => ({ from: l.fromPortId, to: l.toPortId }));
  if (ask.legs) {
    // One side to one side: the leg the two jacks name, and not its sibling.
    const channel = planCableLegs(rack, request, defs).legs.find((l) => l.clicked)?.channel;
    const one: CableRequest = { ...request, channelMode: channel === 'left' || channel === 'right' ? channel : undefined };
    return { request: one, choice: null, legs: [{ from: out.id, to: into.id }], legsOf };
  }
  const choice = cableChoice(rack, request, defs);
  const legs = choice ? choice.options.flatMap((o) => legsOf({ ...request, channelMode: o.mode })) : legsOf(request);
  const seen = new Set<string>();
  return { request, choice, legs: legs.filter((l) => !seen.has(`${l.from} ${l.to}`) && seen.add(`${l.from} ${l.to}`)), legsOf };
}

const joins = (e: Edge | undefined, ask: MaschineConnectAsk, l: Leg) =>
  !!e && e.source.nodeId === ask.from.id && e.target.nodeId === ask.to.id && e.source.portId === l.from && e.target.portId === l.to;

/** The edit that joins two jacks, or why there is none (at most 20 plain
 *  characters: the device prints it). */
export function maschineConnectEdit(rack: RackGraph, ask: MaschineConnectAsk, defs: RackEditDefs): { edit: ConnectEdit } | { why: string } {
  const r = read(rack, defs, ask);
  if (!r) return { why: 'It has gone' };
  // A side that is there already stays, whoever made it.
  const edges = Object.values(rack.edges);
  const there = (l: Leg) => edges.some((e) => joins(e, ask, l));
  if (r.legs.length && r.legs.every(there)) return { why: 'Already connected' };
  if (r.choice && !r.choice.options.some((o) => o.mode === ask.mode)) {
    // No side is worth asking about when none of them fits.
    const any = r.choice.options.some((o) => 'edit' in maschineConnectEdit(rack, { ...ask, mode: o.mode }, defs));
    return { why: any ? 'Pick a side' : "Can't connect these" };
  }
  const channelMode = r.choice ? ask.mode : r.request.channelMode;
  const legs = ask.legs ? r.legs : r.legsOf({ ...r.request, channelMode });
  const leg = legs.find((l) => !there(l));
  if (!leg) return { why: legs.length ? 'Already connected' : "Can't connect these" };
  const planned = planConnect(
    rack,
    { from: { nodeId: ask.from.id, portId: leg.from }, to: { nodeId: ask.to.id, portId: leg.to }, ...(channelMode ? { channelMode } : {}) },
    defs,
  );
  if (planned.ok) return { edit: planned.edit };
  const { reason } = planned.refusal;
  return { why: reason === 'missing' ? 'It has gone' : reason === 'exists' ? 'Already connected' : "Can't connect these" };
}

/** Would this cable close a loop? Follows cables of the same sort (sound, or
 *  picture) from the input's module back to the output's. */
export function closesLoop(rack: RackGraph, edit: ConnectEdit): boolean {
  const { from, to, sourceType } = edit.cable;
  const sort = (t: CableType) => (isVideoCableType(t) ? 'video' : t === 'audio' ? 'audio' : null);
  if (!sort(sourceType)) return false;
  if (from.nodeId === to.nodeId) return true;
  const seen = new Set([to.nodeId]);
  const next = [to.nodeId];
  while (next.length) {
    const at = next.pop()!;
    for (const e of Object.values(rack.edges)) {
      if (!e || e.source.nodeId !== at || sort(e.sourceType) !== sort(sourceType) || seen.has(e.target.nodeId)) continue;
      if (e.target.nodeId === from.nodeId) return true;
      seen.add(e.target.nodeId);
      next.push(e.target.nodeId);
    }
  }
  return false;
}

/** A module type's sections never change, and the rack does all the time. */
const sectionCache = new WeakMap<Def, Partial<Record<MaschineMatrixSide, ReadonlyMap<string, string>>>>();
function sectionsOf(def: Def, side: MaschineMatrixSide): ReadonlyMap<string, string> {
  const got = sectionCache.get(def) ?? {};
  sectionCache.set(def, got);
  return (got[side] ??= maschineSections(def, side));
}

export function maschineMatrixWorldOf(rack: RackGraph, defs: Defs): MaschineMatrixWorld {
  const editDefs = defs as unknown as RackEditDefs;
  const nodes = Object.fromEntries(Object.entries(rack.nodes).filter((e): e is [string, ModuleNode] => !!e[1]));
  const names = moduleNames({ nodes, edges: {} }, defs, canonicalClipPlayerId(nodes));
  const name = (id: string) => names.get(id) ?? id;
  const all = Object.values(rack.edges).filter((e): e is Edge => !!e);
  const adoption = makeAdoptionGraph(Object.values(nodes), all, defs as never);
  const at = new Map<string, Edge[]>();
  for (const e of all) for (const id of new Set([e.source.nodeId, e.target.nodeId])) at.set(id, [...(at.get(id) ?? []), e]);
  const near = (id: string) => at.get(id) ?? [];
  const defOf = (id: string): Def | undefined => (nodes[id] && !NOT_LISTED.has(nodes[id]!.type) ? defs(nodes[id]!.type) : undefined);
  const links = linksOf({ nodes, edges: rack.edges }, defs);

  const listJacks = (id: string, side: MaschineMatrixSide, legs: boolean): MaschineDesignJack[] => {
    const def = defOf(id);
    if (!def) return [];
    const [direction, rail, end] = side === 'from' ? (['output', def.outputs, 'source'] as const) : (['input', def.inputs, 'target'] as const);
    const ports = rail.map((p) => ({ id: p.id, label: p.label, cable: p.type as string }));
    const sections = sectionsOf(def, side);
    const rows = legs ? ports : collapseStereoPorts(ports, def as never, direction);
    return rows.map((r) => {
      const ids = collapsedPortIds(r);
      const pair = new Set(ids);
      const port = rail.find((p) => p.id === r.id)!;
      const type = side === 'from' ? effectiveOutputType(id, port, adoption) : port.type;
      // A pair's id is its left port, whichever the module lists first.
      const left = 'side' in r && r.side === 'right' && ids[1] ? ids[1] : ids[0]!;
      const section = sections.get(left);
      return {
        id: left, ports: ids, label: words(resolveVerboseLabel(r)),
        kind: kindOfPort(type, port.edge),
        ...(section ? { section } : {}),
        hex: hexOf(type),
        // A stereo cable counts once.
        links: new Set(near(id).filter((e) => e[end].nodeId === id && pair.has(e[end].portId)).map((e) => {
          const l = links.find((x) => x.edges.includes(e.id));
          return l ? links.indexOf(l) : e.id;
        })).size,
      };
    });
  };

  // One look at the panel asks for these a hundred times, and the mixer has over
  // a hundred inputs.
  const listed = new Map<string, MaschineDesignJack[]>();
  const jacks = (id: string, side: MaschineMatrixSide, legs: boolean): MaschineDesignJack[] => {
    const key = `${id}\u0000${side}\u0000${legs}`;
    const got = listed.get(key) ?? listJacks(id, side, legs);
    listed.set(key, got);
    return got;
  };

  const jackOf = (id: string, side: MaschineMatrixSide, portId: string): Jack | undefined =>
    jacksForDef(defOf(id)).find((j) => j.portId === portId && j.direction === (side === 'from' ? 'output' : 'input'));

  const crossed = new Map<string, MaschineCrossing>();
  const crossing = (ask: MaschineConnectAsk): MaschineCrossing => {
    const none: MaschineCrossing = { state: 'no', words: patchRefusalText({ direction: 'output' }, { direction: 'input' }), hex: hexOf(''), edges: [] };
    const [out, into] = [jackOf(ask.from.id, 'from', ask.from.jack), jackOf(ask.to.id, 'to', ask.to.jack)];
    const r = read(rack, editDefs, ask);
    if (!r || !out || !into) return none;
    const edges = [...new Set([...near(ask.from.id), ...near(ask.to.id)])];
    const cell = (l: Leg): CellClassification =>
      classifyCell(jackOf(ask.from.id, 'from', l.from)!, jackOf(ask.to.id, 'to', l.to)!, edges, ask.to.id, ask.from.id, name, adoption);
    const emitted = effectiveOutputType(ask.from.id, { id: out.portId, type: out.type, adoptsUpstreamFrom: out.adoptsUpstreamFrom }, adoption);
    const hex = hexOf(emitted);

    // Any cable between the two jacks counts as being there, a crossed one too.
    const ports = (id: string, side: MaschineMatrixSide, jack: string) => jacks(id, side, ask.legs).find((j) => j.ports.includes(jack))?.ports ?? [jack];
    const [outs, ins] = [ports(ask.from.id, 'from', out.portId), ports(ask.to.id, 'to', into.portId)];
    const here = edges.filter((e) => e.source.nodeId === ask.from.id && e.target.nodeId === ask.to.id && outs.includes(e.source.portId) && ins.includes(e.target.portId));
    const cells = r.legs.map(cell);
    const choices = r.choice?.options.map((o) => ({
      mode: o.mode, label: SIDE_WORDS[o.mode],
      ports: `${o.fromPortIds.join(' + ')} → ${o.toPortIds.join(' + ')}`,
    }));
    const base = { hex, edges: here.map((e) => e.id) };
    if (here.length) {
      const auto = here.every((e) => e.id.startsWith(WCOL_EDGE_PREFIX)) ? ' by the lane' : '';
      if (cells.length && cells.every((c) => c.kind === 'direct')) return { ...base, state: 'on', words: `Connected${auto}` };
      // Which side of the pair is there.
      const [side, pair] = ins.length > 1 ? [here.map((e) => ins.indexOf(e.target.portId)), ins] : [here.map((e) => outs.indexOf(e.source.portId)), outs];
      const straight = pair.length > 1 && here.length === 1 && (ins.length === 1 || outs.length === 1 || ins.indexOf(here[0]!.target.portId) === outs.indexOf(here[0]!.source.portId));
      const which = straight ? (side[0] === 0 ? 'L' : 'R') : 'X';
      return { ...base, state: 'part', side: which, words: which === 'X' ? 'Sides crossed' : `${which === 'L' ? 'Left' : 'Right'} side only`, ...(choices ? { choices } : {}) };
    }
    if (!cells.length || cells.some((c) => c.kind === 'illegal')) {
      return { ...base, state: 'no', words: patchRefusalText({ direction: 'output', type: emitted }, { direction: 'input', type: into.type }) };
    }
    const more = choices ? { choices } : {};
    const taken = cells.find((c) => c.kind === 'inputTaken');
    if (taken) return { ...base, state: 'taken', words: `Taken by ${taken.remote!.name}`, ...more };
    if (cells.some((c) => c.kind === 'outputFanout')) {
      const n = jacks(ask.from.id, 'from', ask.legs).find((j) => j.ports.includes(out.portId))?.links ?? 1;
      return { ...base, state: 'branch', words: `Free · keeps the other ${n === 1 ? 'cable' : `${n} cables`}`, ...more };
    }
    return { ...base, state: 'free', words: 'Free', ...more };
  };
  const cross = (ask: MaschineConnectAsk): MaschineCrossing => {
    const key = [ask.from.id, ask.from.jack, ask.to.id, ask.to.jack, ask.legs].join('\u0000');
    const got = crossed.get(key) ?? crossing(ask);
    crossed.set(key, got);
    return got;
  };

  const cables = (id: string, side: MaschineMatrixSide): MaschineDesignCable[] =>
    links.filter((l) => l[side] === id).map((l) => ({
      edges: l.edges,
      from: { id: l.from, jack: l.fromPort }, to: { id: l.to, jack: l.toPort },
      fromWords: `${name(l.from)} · ${l.fromLabel}`, toWords: `${name(l.to)} · ${l.toLabel}`,
      fromLabel: l.fromLabel, toLabel: l.toLabel,
      stereo: l.legs > 1, auto: l.edges.every((e) => e.startsWith(WCOL_EDGE_PREFIX)),
      ...(defOf(l.from) && defOf(l.to) ? {} : { why: 'Not available here' }),
    }));

  /** The first two jacks that fit, the lane's own channel first on the mixer. */
  const firstFit = (fromId: string, toId: string): { from: string; to: string } | null => {
    const lane = laneOfNode(nodes[fromId]);
    const mine = toId === PINNED_MIXER_ID && lane?.kind === 'columns' ? `ch${lane.key}` : null;
    const ins = jacksForDef(defOf(toId)).filter((j) => j.direction === 'input');
    const order = mine ? [...ins.filter((j) => j.portId.startsWith(mine)), ...ins] : ins;
    for (const o of jacksForDef(defOf(fromId)).filter((j) => j.direction === 'output')) {
      const type = effectiveOutputType(fromId, { id: o.portId, type: o.type, adoptsUpstreamFrom: o.adoptsUpstreamFrom }, adoption);
      const i = order.find((j) => resolvePatchRoles(o, j, type));
      if (i) return { from: o.portId, to: i.portId };
    }
    return null;
  };
  const jackWith = (id: string, side: MaschineMatrixSide, port: string) => jacks(id, side, false).find((j) => j.ports.includes(port))?.id ?? port;

  return {
    jacks,
    cross,
    cables,
    start(fromId, toId) {
      const l = links.find((x) => x.from === fromId && x.to === toId);
      const pair = l ? { from: l.fromPort, to: l.toPort } : firstFit(fromId, toId);
      return pair && { from: jackWith(fromId, 'from', pair.from), to: jackWith(toId, 'to', pair.to) };
    },
    suggest(id, want) {
      const def = defOf(id);
      if (!def) return null;
      const fits = (peer: string) => peer !== id && (want === 'to' ? firstFit(id, peer) : firstFit(peer, id)) !== null;
      const mine = links.filter((l) => l[want === 'to' ? 'from' : 'to'] === id);
      const out1 = OUTPUT_SLOTS[0]!.id;
      // A picture nobody sees goes to the main output.
      if (want === 'to' && !mine.length && nodes[out1] && id !== out1 && def.outputs.some((p) => isVideoCableType(p.type))) return out1;
      const neighbour = mine.map((l) => l[want]).find((peer) => defOf(peer));
      if (neighbour) return neighbour;
      const lane = laneOfNode(nodes[id]);
      if (!lane) return null;
      const order = laneOrder(rack, lane);
      const i = order.indexOf(id);
      const [above, below] = [order.slice(i + 1), order.slice(0, Math.max(0, i)).reverse()];
      const next = (want === 'to' ? [...above, ...below] : [...below, ...above]).find(fits);
      return next ?? (want === 'to' && fits(PINNED_MIXER_ID) ? PINNED_MIXER_ID : null);
    },
  };
}
