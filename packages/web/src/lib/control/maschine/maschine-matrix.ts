// MASCHINE+ MATRIX — making one cable from the panel (Design's second pair of
// screens, maschine-design.ts). Outputs are always on the left screen, inputs on
// the right. Each screen owns one module, and the sixteen pads are a window of
// four outputs by four inputs over all of them.
//
// A PAD PICKS A CROSSING. It never patches: the button that says Connect does,
// and only on a crossing the player has picked since the modules, the group or
// the page last changed (`armed`). What a crossing is, and whether the app allows
// it, comes from the rack (`MaschineMatrixWorld`), which asks the same code
// MATRIXMIX and the canvas use.
//
// Each end is kept by module id and port id, so a rename, or a cable made on the
// screen, never moves what the player is aiming at.
//
// PURE. MaschineDesign owns it and does what it answers.

import type { ChannelMode } from '$lib/graph/stereo-autowire';
import { MaschineLedState, type MaschineLedStateValue, maschineLedByte, nearestMaschineColour } from './maschine-protocol';
import type {
  MaschineDesignEdit,
  MaschineDesignKey,
  MaschineDesignModule,
  MaschineDesignPlace,
  MaschineDesignPlaceKey,
  MaschineDesignPlan,
  MaschineDesignReply,
  MaschineDesignScreen,
  MaschineDesignWorld,
} from './maschine-design';

/** This button changes the rack, when it is on. */
export const commits = (k: MaschineDesignKey): MaschineDesignKey => (k.on ? { ...k, commits: true } : k);

/** The place `id` is in now: `key` while it is there, else wherever another
 *  person has moved it to. */
export function placeHolding(key: MaschineDesignPlaceKey, id: string, w: MaschineDesignWorld): MaschineDesignPlace {
  const holds = (p: MaschineDesignPlace) => p.modules.some((m) => m.id === id);
  const at = w.places.find((p) => p.key === key) ?? w.places[0]!;
  return holds(at) ? at : (w.places.find(holds) ?? at);
}

export type MaschineMatrixSide = 'from' | 'to';

/** One jack of a module. A stereo pair is one jack, unless Legs is on. */
export interface MaschineDesignJack {
  /** The port, or the left one of a pair. */
  id: string;
  ports: readonly string[];
  label: string;
  /** What it carries, in a word: "Audio", "Gate", "Video". */
  kind: string;
  /** The part of the module's back panel it is in, where that has a name of its
   *  own: "Envelopes", "Aux Sends". Never a word a kind uses. */
  section?: string;
  /** The cable's colour. */
  hex: string;
  /** How many cables are on it. */
  links: number;
}

/** One end of a cable: a module, and a jack of it. */
export interface MaschineJackRef {
  id: string;
  jack: string;
}

/** Two jacks to join. */
export interface MaschineConnectAsk {
  kind: 'connect';
  from: MaschineJackRef;
  to: MaschineJackRef;
  /** The jacks are single ports, the two sides of a pair apart. */
  legs: boolean;
  /** The side picked, where the two ends differ in width. */
  mode?: ChannelMode;
}

/** What is at a crossing.
 *    no      the app refuses this pair of jacks
 *    free    nothing there; branch: free, and the output already goes elsewhere
 *    on      connected; part: only one side of a stereo pair is
 *    taken   the input has another cable, which this would take out */
export type MaschineCrossingState = 'no' | 'free' | 'branch' | 'on' | 'part' | 'taken';

export interface MaschineCrossing {
  state: MaschineCrossingState;
  /** The same in words, for the screen. */
  words: string;
  hex: string;
  /** `part`: which side is connected. */
  side?: 'L' | 'R' | 'X';
  /** The cables that are there. */
  edges: readonly string[];
  /** One end is stereo and the other is not: the sides to choose from. */
  choices?: ReadonlyArray<{ mode: ChannelMode; label: string; ports: string }>;
}

/** One cable of a module, a stereo pair as one. */
export interface MaschineDesignCable {
  edges: readonly string[];
  from: MaschineJackRef;
  to: MaschineJackRef;
  /** "Tidy VCO · Out", "Mixer · CH3". */
  fromWords: string;
  toWords: string;
  fromLabel: string;
  toLabel: string;
  stereo: boolean;
  /** Made by the lane, not by hand. */
  auto: boolean;
  /** Why its two ends cannot be shown. */
  why?: string;
}

/** What the Matrix asks of the rack. None of it writes. */
export interface MaschineMatrixWorld {
  jacks(id: string, side: MaschineMatrixSide, legs: boolean): readonly MaschineDesignJack[];
  cross(ask: MaschineConnectAsk): MaschineCrossing;
  /** Out of the module (`from`) or into it (`to`). */
  cables(id: string, side: MaschineMatrixSide): readonly MaschineDesignCable[];
  /** A useful module for the other end, or null. */
  suggest(id: string, want: MaschineMatrixSide): string | null;
  /** Two jacks to start on: a cable that is there, else a pair that fits. */
  start(fromId: string, toId: string): { from: string; to: string } | null;
}

/** What a cell of the right screen's grid shows. */
export interface MaschineDesignCell {
  mark: string;
  state: MaschineCrossingState;
  hex: string;
  picked: boolean;
}

export interface MaschineDesignGrid {
  /** The four inputs, each over its column; null where there is none. */
  cols: Array<{ label: string; picked: boolean } | null>;
  /** Four rows of four, row by row like the pads. */
  cells: Array<MaschineDesignCell | null>;
}

interface Side {
  place: MaschineDesignPlaceKey;
  id: string;
  /** null is every jack; else "Connected", a kind or a named section. */
  group: string | null;
  jack: string | null;
}

/** What MaschineDesign does about a press. */
export interface MaschineMatrixReply extends MaschineDesignReply {
  /** Ask before (or about) this edit. `ask` false: a side has to be picked. */
  open?: { edit: Extract<MaschineDesignEdit, { kind: 'connect' | 'unplug' }>; plan: MaschineDesignPlan | null };
  commit?: MaschineDesignPlan;
  pick?: MaschineMatrixSide;
  leave?: true;
}

const WINDOW = 4;
const CONNECTED = 'Connected';
const NONE: MaschineMatrixReply = {};
/** Is this jack in that group, other than Connected? */
const within = (j: MaschineDesignJack, group: string) => j.kind === group || j.section === group;
const other = (s: MaschineMatrixSide): MaschineMatrixSide => (s === 'from' ? 'to' : 'from');
const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
const two = (n: number) => String(n).padStart(2, '0');

/** Can this module be that end of a cable? */
export function maschineFits(m: MaschineDesignModule, side: MaschineMatrixSide): string | null {
  if (m.missing) return 'Not in the rack';
  if (side === 'from' ? m.hasOutputs : m.hasInputs) return null;
  return side === 'from' ? 'It has no outputs' : 'It has no inputs';
}

/** "L3", "Send 1", "Video": the place, as short as it goes. */
export function maschineShortPlace(p: MaschineDesignPlace): string {
  return p.key.startsWith('lane:') ? `L${p.key.slice(5)}` : p.key === 'video' ? 'Video' : p.name;
}

export class MaschineMatrix {
  from: Side;
  to: Side;
  /** The player has picked this crossing. Until then nothing can be connected. */
  armed = false;
  legs = false;
  /** The list of cables, over the grid. */
  trace: { side: MaschineMatrixSide; index: number } | null = null;
  /** The pair a cable was looked at from: Back returns to it. */
  private saved: { from: Side; to: Side; armed: boolean; legs: boolean } | null = null;

  constructor(from: { place: MaschineDesignPlaceKey; id: string }, to: { place: MaschineDesignPlaceKey; id: string }, w: MaschineDesignWorld) {
    this.from = { ...from, group: null, jack: null };
    this.to = { ...to, group: null, jack: null };
    this.startCursor(w);
  }

  // ── reading ──

  private place(side: MaschineMatrixSide, w: MaschineDesignWorld): MaschineDesignPlace {
    return placeHolding(this[side].place, this[side].id, w);
  }

  module(side: MaschineMatrixSide, w: MaschineDesignWorld): MaschineDesignModule | null {
    return this.place(side, w).modules.find((m) => m.id === this[side].id) ?? null;
  }

  private jacks(side: MaschineMatrixSide, w: MaschineDesignWorld): readonly MaschineDesignJack[] {
    return this.module(side, w) ? (w.matrix?.jacks(this[side].id, side, this.legs) ?? []) : [];
  }

  /** The jacks the group leaves. The one the player is on stays, so a cable that
   *  goes does not move the aim. */
  private shown(side: MaschineMatrixSide, w: MaschineDesignWorld): readonly MaschineDesignJack[] {
    const all = this.jacks(side, w);
    const { group, jack } = this[side];
    if (group === null) return all;
    return all.filter((j) => (group === CONNECTED ? j.links > 0 || j.id === jack : within(j, group)));
  }

  private groups(side: MaschineMatrixSide, w: MaschineDesignWorld): Array<string | null> {
    const all = this.jacks(side, w);
    const sections = all.flatMap((j) => j.section ?? []);
    return [null, ...(all.some((j) => j.links) ? [CONNECTED] : []), ...new Set([...all.map((j) => j.kind), ...sections])];
  }

  private index(side: MaschineMatrixSide, w: MaschineDesignWorld): number {
    const { jack } = this[side];
    return Math.max(0, this.shown(side, w).findIndex((j) => jack !== null && j.ports.includes(jack)));
  }

  private jack(side: MaschineMatrixSide, w: MaschineDesignWorld): MaschineDesignJack | null {
    return this.shown(side, w)[this.index(side, w)] ?? null;
  }

  private window(side: MaschineMatrixSide, w: MaschineDesignWorld): { jacks: readonly MaschineDesignJack[]; first: number; page: string } {
    const all = this.shown(side, w);
    const page = Math.floor(this.index(side, w) / WINDOW);
    const pages = Math.max(1, Math.ceil(all.length / WINDOW));
    return { jacks: all.slice(page * WINDOW, (page + 1) * WINDOW), first: page * WINDOW, page: pages > 1 ? `${page + 1} / ${pages}` : '' };
  }

  private askOf(from: MaschineDesignJack, to: MaschineDesignJack): MaschineConnectAsk {
    return { kind: 'connect', from: { id: this.from.id, jack: from.id }, to: { id: this.to.id, jack: to.id }, legs: this.legs };
  }

  /** The crossing the player is on, picked or not. */
  private here(w: MaschineDesignWorld): { ask: MaschineConnectAsk; x: MaschineCrossing; from: MaschineDesignJack; to: MaschineDesignJack } | null {
    const [from, to] = [this.jack('from', w), this.jack('to', w)];
    if (!from || !to || !w.matrix) return null;
    const ask = this.askOf(from, to);
    return { ask, x: w.matrix.cross(ask), from, to };
  }

  /** The module's cables: the picked jack's first. */
  private cables(side: MaschineMatrixSide, w: MaschineDesignWorld): readonly MaschineDesignCable[] {
    const all = this.module(side, w) ? (w.matrix?.cables(this[side].id, side) ?? []) : [];
    const ports = this.jack(side, w)?.ports ?? [];
    const first = (c: MaschineDesignCable) => ports.includes(c[side].jack);
    return [...all.filter(first), ...all.filter((c) => !first(c))];
  }

  private traced(w: MaschineDesignWorld): { all: readonly MaschineDesignCable[]; at: number; cable: MaschineDesignCable | null } {
    const all = this.trace ? this.cables(this.trace.side, w) : [];
    const at = clamp(this.trace?.index ?? 0, Math.max(0, all.length - 1));
    return { all, at, cable: all[at] ?? null };
  }

  // ── moving about: none of it changes the rack ──

  private startCursor(w: MaschineDesignWorld): void {
    const at = w.matrix?.start(this.from.id, this.to.id);
    this.from.jack = at?.from ?? this.jacks('from', w)[0]?.id ?? null;
    this.to.jack = at?.to ?? this.jacks('to', w)[0]?.id ?? null;
    this.armed = false;
  }

  /** Another module on one side; the other side stands still. */
  set(side: MaschineMatrixSide, place: MaschineDesignPlaceKey, id: string, w: MaschineDesignWorld): void {
    this[side] = { place, id, group: null, jack: null };
    this[side].jack = this.jacks(side, w)[0]?.id ?? null;
    this.armed = false;
    this.trace = null;
    this.saved = null;
  }

  /** The place `by` further on that has a module for this side. */
  private stepPlace(side: MaschineMatrixSide, by: number, w: MaschineDesignWorld): void {
    const at = this.place(side, w).key;
    const able = w.places.map((p) => ({ p, ms: p.modules.filter((m) => !maschineFits(m, side)) })).filter((x) => x.ms.length || x.p.key === at);
    const i = able.findIndex((x) => x.p.key === at);
    const next = able[clamp(i + by, able.length - 1)];
    if (!next || next.p.key === at) return;
    this.set(side, next.p.key, (next.p.stack ? next.ms.at(-1)! : next.ms[0]!).id, w);
  }

  private stepModule(side: MaschineMatrixSide, by: number, w: MaschineDesignWorld): void {
    const ms = this.place(side, w).modules.filter((m) => !maschineFits(m, side));
    if (!ms.length) return;
    const i = ms.findIndex((m) => m.id === this[side].id);
    const next = ms[i < 0 ? 0 : clamp(i + by, ms.length - 1)]!;
    if (next.id !== this[side].id) this.set(side, this.place(side, w).key, next.id, w);
  }

  private stepGroup(side: MaschineMatrixSide, by: number, w: MaschineDesignWorld): void {
    const gs = this.groups(side, w);
    const next = gs[clamp(Math.max(0, gs.indexOf(this[side].group)) + by, gs.length - 1)] ?? null;
    if (next === this[side].group) return;
    const was = this.jack(side, w);
    this[side].group = next;
    // The jack stays picked when the new group has it.
    const fits = was && (next === null || (next === CONNECTED ? was.links > 0 : within(was, next)));
    if (!fits) {
      this[side].jack = null;
      this[side].jack = this.shown(side, w)[0]?.id ?? null;
    }
    this.armed = false;
  }

  private stepJack(side: MaschineMatrixSide, by: number, w: MaschineDesignWorld): void {
    const all = this.shown(side, w);
    const next = all[clamp(this.index(side, w) + by, all.length - 1)];
    if (!next) return;
    this[side].jack = next.id;
    this.armed = this.shown(other(side), w).length > 0;
  }

  /** A page of jacks on or back, at the same place in it. */
  private turnPage(side: MaschineMatrixSide, by: number, w: MaschineDesignWorld): void {
    const all = this.shown(side, w);
    const i = this.index(side, w);
    const page = Math.floor(i / WINDOW) + by;
    if (page < 0 || page * WINDOW >= all.length) return;
    this[side].jack = all[Math.min(all.length - 1, page * WINDOW + (i % WINDOW))]!.id;
    this.armed = false;
  }

  /** A pad picks its crossing; one with nothing behind it unpicks. */
  pad(pad: number, w: MaschineDesignWorld): void {
    if (this.trace) return;
    const from = this.window('from', w).jacks[pad >> 2];
    const to = this.window('to', w).jacks[pad & 3];
    this.armed = !!from && !!to;
    if (!from || !to) return;
    this.from.jack = from.id;
    this.to.jack = to.id;
  }

  turn(delta: number, w: MaschineDesignWorld): void {
    if (this.trace) this.trace.index = clamp(this.traced(w).at + delta, Math.max(0, this.traced(w).all.length - 1));
    else this.stepJack('to', delta, w);
  }

  tilt(way: 'up' | 'down' | 'left' | 'right', w: MaschineDesignWorld): void {
    const by = way === 'down' || way === 'right' ? 1 : -1;
    if (way === 'left' || way === 'right') {
      if (!this.trace) this.stepJack('to', by, w);
    } else if (this.trace) this.turn(by, w);
    else this.stepJack('from', by, w);
  }

  /** The two arrow buttons: pages of inputs, or with SHIFT of outputs. */
  arrow(by: number, shift: boolean, w: MaschineDesignWorld): void {
    if (!this.trace) this.turnPage(shift ? 'from' : 'to', by, w);
  }

  knob(slot: number, delta: number, w: MaschineDesignWorld, shift: boolean): void {
    if (this.trace) return;
    const side = slot < 4 ? 'from' : 'to';
    const k = slot % 4;
    if (k === 0) this.stepPlace(side, delta, w);
    else if (k === 1) this.stepModule(side, delta, w);
    else if (k === 2) this.stepGroup(side, delta, w);
    else this.stepJack(side, shift ? delta * WINDOW : delta, w);
  }

  // ── the eight buttons ──

  private plan(edit: MaschineDesignEdit, w: MaschineDesignWorld): MaschineDesignPlan | null {
    return w.plan?.(edit) ?? null;
  }

  /** What button 8 does here, or why not. */
  private act(w: MaschineDesignWorld): MaschineDesignKey {
    const no = (why: string): MaschineDesignKey => ({ label: 'Connect', on: false, why });
    if (!this.module('from', w) || !this.module('to', w)) return no('It has gone');
    const h = this.here(w);
    if (!h) return no('No jacks here');
    if (!this.armed) return no('Pick a crossing');
    if (h.x.state === 'no') return no("Can't connect these");
    if (h.x.state === 'on') return no('Already connected');
    if (h.x.choices) return { label: 'Choose', on: true };
    const plan = this.plan(h.ask, w);
    if (!plan || plan.why) return no(plan?.why ?? "Can't connect these");
    return plan.review.length ? { label: 'Review', on: true } : commits({ label: 'Connect', on: true });
  }

  keys(w: MaschineDesignWorld): Array<MaschineDesignKey | null> {
    const on = (label: string, picked?: boolean): MaschineDesignKey => ({ label, on: true, ...(picked ? { picked } : {}) });
    const key = (label: string, why: string | null): MaschineDesignKey => (why ? { label, on: false, why } : { label, on: true });
    if (this.trace) {
      const { cable } = this.traced(w);
      const why = cable ? (cable.why ?? null) : 'No cable here';
      return [on('Back'), on('Outputs', this.trace.side === 'from'), null, null, on('Inputs', this.trace.side === 'to'), null, key('Unplug', why), key('Show pair', why)];
    }
    const [from, to] = [this.module('from', w), this.module('to', w)];
    const gone = !from || !to;
    const swap = gone ? 'It has gone' : maschineFits(to, 'from') ?? maschineFits(from, 'to');
    const pairs = (['from', 'to'] as const).some((s) => this.jacks(s, w).some((j) => j.ports.length > 1));
    const h = this.here(w);
    const cable = !this.armed ? 'Pick a crossing' : h?.x.edges.length ? null : 'No cable here';
    return [
      on('Back'),
      on('From'),
      key('Cables', gone ? 'It has gone' : null),
      key('Swap', swap),
      on('To'),
      this.legs ? on('Legs', true) : key('Legs', pairs ? null : 'No stereo jacks'),
      key('Unplug', cable),
      this.act(w),
    ];
  }

  /** A button that is on (the caller has said why for a dim one). */
  button(key: number, w: MaschineDesignWorld): MaschineMatrixReply {
    if (key === 0) return this.back();
    if (this.trace) {
      const { cable } = this.traced(w);
      if (key === 1 || key === 4) this.trace = { side: key === 1 ? 'from' : 'to', index: 0 };
      else if (cable && key === 6) return this.unplug(cable.edges, w);
      else if (cable && key === 7) this.show(cable, w);
      return NONE;
    }
    const h = this.here(w);
    switch (key) {
      case 1:
        return { pick: 'from' };
      case 2:
        this.trace = { side: 'from', index: 0 };
        // Nothing leaves it: start with what comes in.
        if (!this.cables('from', w).length && this.cables('to', w).length) this.trace.side = 'to';
        return NONE;
      case 3: {
        [this.from, this.to] = [{ ...this.to, group: null }, { ...this.from, group: null }];
        this.saved = null;
        this.startCursor(w);
        return NONE;
      }
      case 4:
        return { pick: 'to' };
      case 5: {
        this.legs = !this.legs;
        // A pair's one jack again: the one that has the side the player was on.
        for (const s of ['from', 'to'] as const) this[s].jack = this.jacks(s, w).find((j) => j.ports.includes(this[s].jack ?? ''))?.id ?? null;
        this.armed = false;
        return NONE;
      }
      case 6:
        return h ? this.unplug(h.x.edges, w) : NONE;
      case 7: {
        if (!h) return NONE;
        if (h.x.choices) return { open: { edit: h.ask, plan: null } };
        const plan = this.plan(h.ask, w);
        if (!plan || plan.why) return NONE;
        return plan.review.length ? { open: { edit: h.ask, plan } } : { commit: plan };
      }
      default:
        return NONE;
    }
  }

  private unplug(edges: readonly string[], w: MaschineDesignWorld): MaschineMatrixReply {
    const edit = { kind: 'unplug' as const, edges: [...edges] };
    const plan = this.plan(edit, w);
    if (!plan || plan.why) return { say: [plan?.why ?? 'No cable here', null] };
    return { open: { edit, plan } };
  }

  /** Put both ends of a cable on the screens. */
  private show(c: MaschineDesignCable, w: MaschineDesignWorld): void {
    this.saved ??= { from: { ...this.from }, to: { ...this.to }, armed: this.armed, legs: this.legs };
    this.legs = false;
    for (const s of ['from', 'to'] as const) {
      const at = w.places.find((p) => p.modules.some((m) => m.id === c[s].id));
      if (at) this[s] = { place: at.key, id: c[s].id, group: null, jack: c[s].jack };
    }
    this.trace = null;
    this.armed = true;
  }

  private back(): MaschineMatrixReply {
    if (this.trace) this.trace = null;
    else if (this.saved) {
      ({ from: this.from, to: this.to, armed: this.armed, legs: this.legs } = this.saved);
      this.saved = null;
    } else return { leave: true };
    return NONE;
  }

  // ── the screens ──

  private title(side: MaschineMatrixSide, w: MaschineDesignWorld): string {
    const p = this.place(side, w);
    const m = this.module(side, w);
    const short = p.key === 'builtins' || p.key === 'loose' || p.key === 'video' ? '' : `${maschineShortPlace(p)} `;
    const slot = m?.slot === undefined ? '' : `${two(m.slot)} `;
    return `${side === 'from' ? 'FROM' : 'TO'} / ${short}${slot}${m?.name ?? 'GONE'}`;
  }

  /** `title` is made to fit by the caller, which knows what the device prints. */
  screens(w: MaschineDesignWorld, fit: (t: string) => string): [MaschineDesignScreen, MaschineDesignScreen] {
    const keys = this.keys(w);
    if (this.trace) return this.traceScreens(w, fit, keys);
    const [pf, pt] = [this.place('from', w), this.place('to', w)];
    const [from, to] = [this.window('from', w), this.window('to', w)];
    const h = this.here(w);
    const [mf, mt] = [this.module('from', w), this.module('to', w)];
    const picked = (j: MaschineDesignJack | undefined, side: MaschineMatrixSide) => !!j && this.armed && j.ports.includes(this[side].jack ?? '');
    const off = (side: MaschineMatrixSide, seen: readonly MaschineDesignJack[]) => {
      const all = this.jacks(side, w);
      return all.reduce((n, j) => n + j.links, 0) - seen.reduce((n, j) => n + j.links, 0);
    };
    const more = off('from', from.jacks);
    const padNumber = () => 13 - 4 * (this.index('from', w) % WINDOW) + (this.index('to', w) % WINDOW);
    const cells = Array.from({ length: 16 }, (_, i): MaschineDesignCell | null => {
      const [f, t] = [from.jacks[i >> 2], to.jacks[i & 3]];
      if (!f || !t || !w.matrix) return null;
      const x = w.matrix.cross(this.askOf(f, t));
      const mark = { no: '×', free: x.choices ? 'L/R' : '+', branch: x.choices ? 'L/R' : '+', on: '●', part: x.side === 'X' ? '½' : `● ${x.side}`, taken: '!' }[x.state];
      return { mark, state: x.state, hex: x.hex, picked: picked(f, 'from') && picked(t, 'to') };
    });
    const groupWords = (side: MaschineMatrixSide) => {
      const g = this[side].group;
      const what = side === 'from' ? 'outputs' : 'inputs';
      if (g === null) return `All ${what}`;
      return this.jacks(side, w).some((j) => j.section === g) ? g : `${g} ${what}`;
    };
    return [
      {
        title: fit(this.title('from', w)), page: from.page, accentHex: pf.colorHex, keys: keys.slice(0, 4),
        heading: mf ? `${mf.name} · ${groupWords('from')}` : 'That module has gone',
        rows: from.jacks.map((j) => ({ left: j.label, right: j.links ? `${j.kind} · ${j.links} cable${j.links > 1 ? 's' : ''}` : j.kind, picked: picked(j, 'from') })),
        empty: mf ? 'No jacks here' : 'Press From',
        detail: {
          left: this.armed && h ? `Pad ${padNumber()} · ${h.from.id} →` : 'Press a pad to pick a crossing',
          right: more > 0 ? `${more} more cable${more > 1 ? 's' : ''} off screen` : undefined,
        },
        knobs: ['Place', 'Module', 'Group', 'Output'],
      },
      {
        title: fit(this.title('to', w)), page: to.page, accentHex: pt.colorHex, keys: keys.slice(4),
        heading: mt ? '' : 'That module has gone',
        rows: [],
        empty: mt ? undefined : 'Press To',
        ...(mt ? { grid: { cols: Array.from({ length: WINDOW }, (_, i) => (to.jacks[i] ? { label: to.jacks[i]!.label, picked: picked(to.jacks[i], 'to') } : null)), cells } } : {}),
        // A refusal says why, in the app's own words.
        detail: { left: this.armed && h ? (h.x.state === 'no' ? h.x.words : `${h.to.id} · ${h.x.words}`) : `${mt?.name ?? ''} · ${groupWords('to')}` },
        knobs: ['Place', 'Module', 'Group', 'Input'],
      },
    ];
  }

  private traceScreens(w: MaschineDesignWorld, fit: (t: string) => string, keys: Array<MaschineDesignKey | null>): [MaschineDesignScreen, MaschineDesignScreen] {
    const side = this.trace!.side;
    const { all, at, cable } = this.traced(w);
    const p = this.place(side, w);
    const m = this.module(side, w);
    const first = clamp(at - 1, Math.max(0, all.length - WINDOW));
    const base = { accentHex: p.colorHex, knobs: [null, null, null, null] };
    return [
      {
        ...base, title: fit(`CABLES / ${m?.name ?? 'GONE'}`), page: all.length ? `${two(at + 1)} / ${two(all.length)}` : '', keys: keys.slice(0, 4),
        heading: `${m?.name ?? 'It has gone'} · ${side === 'from' ? 'what leaves it' : 'what comes in'}`,
        rows: all.slice(first, first + WINDOW).map((c, i) => ({
          left: side === 'from' ? c.fromLabel : c.toLabel,
          right: `${side === 'from' ? `→ ${c.toWords}` : `← ${c.fromWords}`}${c.stereo ? ' L+R' : ''}`,
          picked: first + i === at,
          dim: !!c.why,
        })),
        empty: 'Nothing patched',
        detail: { left: all.length > 1 ? 'Turn to go through them' : '' },
      },
      {
        ...base, title: fit('CABLE'), page: '', keys: keys.slice(4),
        heading: cable ? (cable.auto ? 'Made by the lane' : 'Made by hand') : '',
        rows: cable ? [{ left: 'From', right: cable.fromWords }, { left: 'To', right: cable.toWords }, { left: 'Sides', right: cable.stereo ? 'Left and right' : 'One cable' }] : [],
        empty: '',
        detail: { left: cable ? (cable.why ?? 'Show pair puts both ends on the pads') : '' },
      },
    ];
  }

  // ── the lights and the words ──

  /** Bright: connected. Dim: free, in white, or in the cable's colour when that
   *  output goes elsewhere too. Amber: the input is taken. */
  padLed(pad: number, held: boolean, w: MaschineDesignWorld): number {
    const { Dim, Bright } = MaschineLedState;
    const light = (hex: string, state: MaschineLedStateValue) => maschineLedByte(nearestMaschineColour(hex), state);
    if (this.trace) return 0;
    if (held) return light('#ffffff', Bright);
    const [f, t] = [this.window('from', w).jacks[pad >> 2], this.window('to', w).jacks[pad & 3]];
    if (!f || !t || !w.matrix) return 0;
    const x = w.matrix.cross(this.askOf(f, t));
    switch (x.state) {
      case 'no':
        return 0;
      case 'free':
        return light('#ffffff', Dim);
      case 'branch':
        return light(x.hex, Dim);
      case 'taken':
        return light(MASCHINE_MATRIX_TAKEN_HEX, Bright);
      default:
        return light(x.hex, Bright);
    }
  }

  /** Which ways there is more, for the encoder's four lights and the arrows. */
  ways(w: MaschineDesignWorld, shift: boolean): { up: boolean; down: boolean; left: boolean; right: boolean; back: boolean; on: boolean } {
    if (this.trace) {
      const { all, at } = this.traced(w);
      return { up: at > 0, down: at < all.length - 1, left: false, right: false, back: false, on: false };
    }
    const of = (s: MaschineMatrixSide) => ({ i: this.index(s, w), n: this.shown(s, w).length });
    const [f, t] = [of('from'), of('to')];
    const p = shift ? f : t;
    return {
      up: f.i > 0, down: f.i < f.n - 1, left: t.i > 0, right: t.i < t.n - 1,
      back: p.i >= WINDOW, on: (Math.floor(p.i / WINDOW) + 1) * WINDOW < p.n,
    };
  }

  touched(slot: number, w: MaschineDesignWorld): string | null {
    if (this.trace) return null;
    const side = slot < 4 ? 'from' : 'to';
    const k = slot % 4;
    if (k === 0) return this.place(side, w).name;
    if (k === 1) return this.module(side, w)?.name ?? null;
    if (k === 2) return this[side].group ?? 'All';
    return this.jack(side, w)?.id ?? null;
  }

  where(w: MaschineDesignWorld): string {
    const pair = `${maschineShortPlace(this.place('from', w))} → ${maschineShortPlace(this.place('to', w))}`;
    return `${this.trace ? 'Cables' : 'Matrix'} · ${pair}`;
  }
}

/** Amber: this input has a cable, and a new one takes it out. */
export const MASCHINE_MATRIX_TAKEN_HEX = '#ff9a1f';
