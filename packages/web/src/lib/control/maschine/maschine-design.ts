// MASCHINE+ DESIGN — building the rack from the panel. PLUG-IN opens it over
// whichever performance mode you are in and closes it again. The design is
// evidence/active/2026-12-26-maschine-design-mode/ (design-mode-build-spec.md
// wins where the two files there differ).
//
// WHAT IS BUILT. The Rack screen (a place on the left, its signal path on the
// right), the pad map, Detail; adding, moving and removing a module; the Matrix,
// where cables are made and taken out (maschine-matrix.ts); and the picker for
// either end of a cable.
//
// ⚠ NO PAD, KNOB OR TURN EVER CHANGES THE RACK. Add, Move and Remove are DRAFTS:
// they show what would happen, worked out on a copy of the rack, and only a
// labelled button makes it happen (or pushing the encoder, for an edit with
// nothing to warn about). An edit that would cost the player something goes
// through Review, which is confirmed with button 6, never with the key that
// opened it.
//
//   place     lanes 1-8, the video area, the built-in devices, sends 1 and 2,
//             and everything else (Loose). K1 goes through them, the pads jump.
//   module    one instance in the place. K2, the 4-D turn or its tilts.
//   matrix    Patch out opens it with the module as the FROM end on the left;
//             Patch in with it as the TO end on the right.
//   picker    one screen finds a module for its end, the other holds still.
//
// Each place remembers its module by id, so a change made on the screen never
// moves the selection to a neighbour. A module that goes away leaves nothing
// selected until the player picks again.
//
// PURE. The rack comes in as a `MaschineDesignWorld` (maschine-design-world.ts
// reads the live one); the performance modes (maschine-modes.ts) own the panel
// and call this while `active`.

import {
  MASCHINE_PADS,
  MASCHINE_SCREEN_BUTTONS,
  MASCHINE_TITLE_MAX,
  MaschineButton,
  MaschineLedState,
  maschineLedByte,
  nearestMaschineColour,
} from './maschine-protocol';
import { FULL_VOICES } from '$lib/ui/module-categories';
import type { RackEdit } from '$lib/graph/rack-edit';
import {
  commits,
  placeHolding,
  MaschineMatrix,
  maschineFits,
  maschineShortPlace,
  type MaschineConnectAsk,
  type MaschineDesignGrid,
  type MaschineMatrixReply,
  type MaschineMatrixSide,
  type MaschineMatrixWorld,
} from './maschine-matrix';

// ──────────────────────────── the rack, as Design reads it ────────────────

export type MaschineDesignPlaceKey = `lane:${number}` | 'video' | 'builtins' | 'send:1' | 'send:2' | 'loose';

/** One line on a screen: what it is about, and what it says. */
export interface MaschineDesignRow {
  left: string;
  right?: string;
}

export interface MaschineDesignModule {
  id: string;
  /** The rack's own name for it. */
  name: string;
  /** "Voice", "FX", "CV", "Video", "Device". */
  tag: string;
  /** Its number in a lane or a send, from 1 at the bottom. */
  slot?: number;
  /** A device every new rack has that this one has lost. */
  missing?: boolean;
  /** The type that puts a missing one back. */
  type?: string;
  hasInputs: boolean;
  hasOutputs: boolean;
  /** Where its signal goes, from the cables that are there. */
  status: string;
  /** Its cables, outputs first. */
  cables: readonly MaschineDesignRow[];
}

export interface MaschineDesignPlace {
  key: MaschineDesignPlaceKey;
  /** "Lane 3". */
  name: string;
  colorHex: string;
  /** Lanes and sends: slot 01 is at the bottom of the screen, as in the rack. */
  stack: boolean;
  /** Slot 01 first in a stack; otherwise in the order they are listed. */
  modules: readonly MaschineDesignModule[];
  /** Every id in a stack, slot 01 first, with the modules Design does not list:
   *  a slot counts them. */
  order?: readonly string[];
  /** The signal path from the notes to the output; empty where there is none. */
  route: readonly MaschineDesignRow[];
}

/** The devices with a pad of their own: the id of each in the Built-ins list. */
export interface MaschineDesignDevices {
  mixer: string | null;
  synesthesia: string | null;
  recorderbox: string | null;
  clips: string | null;
  output1: string | null;
}

/** One module that can be added. */
export interface MaschineDesignItem {
  type: string;
  name: string;
  /** "Voice", "FX", "Video". */
  tag: string;
  /** One line about it. */
  about?: string;
  /** Why it cannot be added now. At most 20 plain characters. */
  why?: string;
  /** What it needs from the computer before it does anything: a file to pick, a
   *  permission to give. Read after the word "Needs". */
  setup?: string;
}

/** The app's own Add menu: families, and the groups in each. */
export interface MaschineDesignFamily {
  name: string;
  groups: ReadonlyArray<{ name: string; items: readonly MaschineDesignItem[] }>;
}

/** What a draft asks for. */
export type MaschineDesignEdit =
  | { kind: 'add'; type: string; place: MaschineDesignPlaceKey; gap?: number }
  | { kind: 'move'; id: string; to: number }
  | { kind: 'remove'; id: string }
  | MaschineConnectAsk
  | { kind: 'unplug'; edges: string[] };

/** A screenful with a heading; a long list is cut into fours when drawn. */
export interface MaschineDesignList {
  heading: string;
  rows: readonly MaschineDesignRow[];
}

/** What an edit would do, tried on a copy of the rack. */
export interface MaschineDesignPlan {
  /** Why it cannot be done, at most 20 plain characters; nothing else is set. */
  why?: string;
  /** The signal path in one line, as it is and as it would be. */
  nowPath: string;
  nextPath: string;
  /** The rack as it is, and as it would be. */
  now: readonly MaschineDesignList[];
  next: readonly MaschineDesignList[];
  /** How many cables would go and come. */
  out: number;
  in: number;
  /** What the player should be asked about first. Empty: nothing. */
  review: readonly string[];
  /** The same as long as the edit would do the same. */
  sig: string;
  /** The module to pick afterwards. */
  focus: { place: MaschineDesignPlaceKey; id: string } | null;
  /** Said afterwards, over the left and right screens. */
  done: [string, string | null];
  /** The word on the button that does it, where the kind of edit does not say. */
  verb?: string;
  /** What was asked for, to ask again at the moment it is done. */
  ask?: MaschineDesignEdit;
  /** The edit itself, for the rack. */
  edit: RackEdit | null;
}

/** What came of an edit, once it has been tried on the rack itself. `why` is at
 *  most 20 plain characters, and so is `then`, for the other screen. */
export type MaschineEditResult =
  /** Done, and read back from the rack. `plan` is what was done. */
  | { ok: true; plan?: MaschineDesignPlan }
  | { ok: false; why: string; then?: string };

export interface MaschineDesignWorld {
  /** What can be added. */
  catalogue?: () => readonly MaschineDesignFamily[];
  /** Try an edit on a copy. It never touches the rack. */
  plan?: (edit: MaschineDesignEdit) => MaschineDesignPlan;
  /** Jacks and cables, for the Matrix. */
  matrix?: MaschineMatrixWorld;
  /** In the order K1 goes through them. */
  places: readonly MaschineDesignPlace[];
  devices: MaschineDesignDevices;
  /** What the app's own undo (Cmd-Z) would undo next, and redo. */
  undo: MaschineHistoryStep | null;
  redo: MaschineHistoryStep | null;
}

/** One step of the app's undo. */
export interface MaschineHistoryStep {
  /** Which one: undo refuses if it is not the next one any more. */
  step: object;
  /** What it did, to read after "Undo": "add Filter", "clip edit". */
  words: string;
  /** It was made in Design. Any other is asked about before it is undone. */
  here: boolean;
}

export const MASCHINE_DESIGN_VIDEO_HEX = '#8040ff';
export const MASCHINE_DESIGN_DEVICE_HEX = '#c0c0c8';

export function maschineLaneKey(lane: number): MaschineDesignPlaceKey {
  return `lane:${lane + 1}`;
}

/** The lane (from 0) a place is, or null. */
export function maschineLaneOf(key: MaschineDesignPlaceKey): number | null {
  return key.startsWith('lane:') ? Number(key.slice(5)) - 1 : null;
}

/** Every place, with nothing in any of them. */
export function emptyMaschineDesignWorld(laneHexes: readonly string[]): MaschineDesignWorld {
  const place = (key: MaschineDesignPlaceKey, name: string, colorHex: string, stack = false): MaschineDesignPlace => ({
    key,
    name,
    colorHex,
    stack,
    modules: [],
    route: [],
  });
  return {
    places: [
      ...laneHexes.map((hex, i) => place(maschineLaneKey(i), `Lane ${i + 1}`, hex, true)),
      place('video', 'Video area', MASCHINE_DESIGN_VIDEO_HEX),
      place('builtins', 'Built-ins', MASCHINE_DESIGN_DEVICE_HEX),
      place('send:1', 'Send 1', MASCHINE_DESIGN_DEVICE_HEX, true),
      place('send:2', 'Send 2', MASCHINE_DESIGN_DEVICE_HEX, true),
      place('loose', 'Loose', MASCHINE_DESIGN_DEVICE_HEX),
    ],
    devices: { mixer: null, synesthesia: null, recorderbox: null, clips: null, output1: null },
    undo: null,
    redo: null,
  };
}

// ──────────────────────────── the pad map ────────────────────────────

/** What a pad stands for, by its printed number (index 0 = pad 1). */
export type MaschineDesignPad =
  | { place: MaschineDesignPlaceKey; name: string }
  | { device: keyof MaschineDesignDevices; name: string };

export const MASCHINE_DESIGN_PADS: readonly MaschineDesignPad[] = [
  ...Array.from({ length: 8 }, (_, i) => ({ place: maschineLaneKey(i), name: `Lane ${i + 1}` })),
  { place: 'video', name: 'Video area' },
  { device: 'mixer', name: 'Mixer' },
  { device: 'synesthesia', name: 'Synesthesia' },
  { device: 'recorderbox', name: 'Recorderbox' },
  { place: 'send:1', name: 'Send 1' },
  { place: 'send:2', name: 'Send 2' },
  { device: 'clips', name: 'Clip Player' },
  { device: 'output1', name: 'Output 1' },
];

/** The printed number's index (0..15) of a protocol pad: pad 1 is bottom left. */
function printed(pad: number): number {
  return (3 - (pad >> 2)) * 4 + (pad & 3);
}

// ──────────────────────────── what a screen shows ────────────────────────

/** The label under one of the four buttons above a screen. */
export interface MaschineDesignKey {
  label: string;
  /** It does something now. A dim one says why not when it is pressed. */
  on: boolean;
  /** The place on the screen is behind this button. */
  picked?: boolean;
  /** What a dim one says. At most 20 plain characters: the device prints it. */
  why?: string;
  /** It changes the rack, so it waits until the device shows this very screen. */
  commits?: true;
}

/** One Design screen, painted by maschine-design-paint.ts. */
export interface MaschineDesignScreen {
  /** The device prints this one itself, top left. */
  title: string;
  /** Top right: "02 / 03", "LIVE". */
  page: string;
  accentHex: string;
  keys: Array<MaschineDesignKey | null>;
  heading: string;
  /** At most four. */
  rows: Array<MaschineDesignRow & { picked?: boolean; dim?: boolean }>;
  /** The Matrix's sixteen crossings, in place of rows. */
  grid?: MaschineDesignGrid;
  /** Said where there are no rows. */
  empty?: string;
  detail: MaschineDesignRow;
  /** The four knobs below. */
  knobs: Array<string | null>;
  /** The plan's `sig`. Not drawn: an edit that would now do something else is a
   *  new picture, even where the words on it are the same. */
  sig?: string;
}

export const MASCHINE_DESIGN_ROWS = 4;
const NOT_POSSIBLE = 'Not possible now';

/** Which ways there is more to see: the encoder's tilts, and LEFT and RIGHT
 *  (`back`, `on`). */
export interface MaschineDesignWays {
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  back: boolean;
  on: boolean;
}
const NO_WAYS: MaschineDesignWays = { up: false, down: false, left: false, right: false, back: false, on: false };

const two = (n: number) => String(n).padStart(2, '0');

/** The device prints titles in plain ASCII, 24 characters at most. */
function printable(t: string): string {
  return t.replace(/[^\x20-\x7e]/g, '?').toUpperCase().slice(0, MASCHINE_TITLE_MAX).trimEnd();
}
const title = (what: string, name: string): string => printable(`${what} / ${name}`);

// ──────────────────────────── the state ────────────────────────────

/** Where one side is: a place, and each place's module, by id. */
interface Cursor {
  place: MaschineDesignPlaceKey;
  focus: Map<MaschineDesignPlaceKey, { id: string; index: number }>;
}

interface Selection {
  place: MaschineDesignPlace;
  /** -1 with nothing selected. */
  index: number;
  module: MaschineDesignModule | null;
  /** The module that was selected here has gone from the rack. */
  gone: boolean;
}

/** What a press came to. */
export interface MaschineDesignReply {
  /** Over the left and right screens for a moment. */
  say?: [string | null, string | null];
  /** Make this edit, and say so to `answered`. */
  edit?: MaschineDesignPlan;
}

const NOTHING: MaschineDesignReply = {};
const say = (left: string | null, right: string | null = null): MaschineDesignReply => ({ say: [left, right] });

/** What is being browsed: a family, a group in it, or what was added lately. */
interface Filter {
  family: string | null;
  group: string | null;
  recent: boolean;
  type: string | null;
}

interface AddDraft {
  kind: 'add';
  place: MaschineDesignPlaceKey;
  filter: Filter;
  /** Counted from the bottom; null is the end of the lane. */
  gap: number | null;
  /** The lane as it was when the gap was chosen. */
  seen: string;
}
interface MoveDraft {
  kind: 'move';
  place: MaschineDesignPlaceKey;
  id: string;
  to: number;
  seen: string;
}
interface RemoveDraft {
  kind: 'remove';
  place: MaschineDesignPlaceKey;
  id: string;
}
interface ConnectDraft {
  kind: 'connect';
  place: MaschineDesignPlaceKey;
  ask: MaschineConnectAsk;
}
interface UnplugDraft {
  kind: 'unplug';
  place: MaschineDesignPlaceKey;
  edges: string[];
}
/** An edit being looked at. `look`: what it would do is on both screens, to read
 *  (details) or to answer (review). */
export type MaschineDesignDraft = (AddDraft | MoveDraft | RemoveDraft | ConnectDraft | UnplugDraft) & {
  look: null | { kind: 'details' | 'review'; page: number; sig: string };
};

const AUDIO = 'Audio modules';
const VIDEO = 'Video modules';
export const MASCHINE_DESIGN_STARTS = {
  voice: [AUDIO, FULL_VOICES],
  effect: [AUDIO, 'Effects'],
  video: [VIDEO, 'Sources'],
} as const;
const RECENT_MAX = 12;
/** This one needs something done at the computer first. */
const SETUP_IN_APP = 'Setup in app';
const CONFIRM: Record<MaschineDesignDraft['kind'], string> = { add: 'Add', move: 'Place', remove: 'Remove', connect: 'Connect', unplug: 'Unplug' };

const clampTo = (n: number, max: number) => Math.max(0, Math.min(max, n));
const orderOf = (p: MaschineDesignPlace): readonly string[] => p.order ?? p.modules.map((m) => m.id);

/** Lists cut into screenfuls, headings kept. */
function pagesOf(lists: readonly MaschineDesignList[]): MaschineDesignList[] {
  return lists.flatMap((l) => {
    const n = Math.max(1, Math.ceil(l.rows.length / MASCHINE_DESIGN_ROWS));
    return Array.from({ length: n }, (_, i) => ({ heading: l.heading, rows: l.rows.slice(i * MASCHINE_DESIGN_ROWS, (i + 1) * MASCHINE_DESIGN_ROWS) }));
  });
}

const OTHERS: readonly MaschineDesignPlaceKey[] = ['send:1', 'send:2', 'loose'];

export class MaschineDesign {
  /** Design is on the screens. The performance mode underneath stands still. */
  active = false;
  /** The two ends of a cable, over Rack, or null. */
  matrix: MaschineMatrix | null = null;
  /** The other end each module was last patched to, by module and side. */
  private readonly peers = new Map<string, string>();
  /** The end being picked, with the other end held, or null. */
  picker: { side: MaschineMatrixSide; pinned: { place: MaschineDesignPlaceKey; id: string }; cursor: Cursor } | null = null;
  /** The edit being looked at, or null. */
  draft: MaschineDesignDraft | null = null;
  /** What was being browsed for each place, once the player has chosen. */
  private readonly filters = new Map<MaschineDesignPlaceKey, Filter>();
  /** The types added from here, the last one first. */
  private recent: string[] = [];
  /** The page of Detail on the right screen. */
  detail = 0;
  private readonly rack: Cursor = { place: 'lane:1', focus: new Map() };
  private lastLane: MaschineDesignPlaceKey = 'lane:1';
  private lastOther: MaschineDesignPlaceKey = 'send:1';
  /** Where Design was last opened: opening it there again keeps the module
   *  picked since. */
  private openedAt: { place: MaschineDesignPlaceKey; id: string | null } | null = null;
  private heldPads = new Set<number>();

  // ── in and out ──

  /** Open on the performance lane, or on the video module on the screens. */
  open(at: { lane: number; moduleId: string | null } | { videoId: string | null }, w: MaschineDesignWorld): void {
    const video = 'videoId' in at;
    const id = video ? at.videoId : at.moduleId;
    let place: MaschineDesignPlaceKey = video ? 'video' : maschineLaneKey(at.lane);
    if (video && id) {
      // A video module can be in a lane: open where it is.
      const holds = (p: MaschineDesignPlace) => p.modules.some((m) => m.id === id);
      const video = w.places.find((p) => p.key === 'video');
      if (!video || !holds(video)) place = w.places.find(holds)?.key ?? 'video';
    }
    const same = this.openedAt?.place === place && this.openedAt.id === id;
    if (!same && id) this.remember(this.rack, place, id, w);
    this.openedAt = { place, id };
    this.active = true;
    this.picker = null;
    this.matrix = null;
    this.draft = null;
    this.heldPads.clear();
    this.go(this.rack, place);
  }

  close(): void {
    this.active = false;
    this.picker = null;
    this.matrix = null;
    this.draft = null;
    this.heldPads.clear();
  }

  /** Another rack is open: nothing remembered means anything in it. */
  forget(): void {
    this.close();
    this.rack.focus.clear();
    this.peers.clear();
    this.openedAt = null;
  }

  /** Where the Rack screen is, for going back to a performance mode there. */
  at(w: MaschineDesignWorld): { lane: number | null; moduleId: string | null } {
    const s = this.select(this.rack, w);
    return { lane: maschineLaneOf(this.rack.place), moduleId: s.module?.id ?? null };
  }

  // ── reading ──

  private get cursor(): Cursor {
    return this.picker?.cursor ?? this.rack;
  }

  private select(c: Cursor, w: MaschineDesignWorld): Selection {
    const place = w.places.find((p) => p.key === c.place) ?? w.places[0]!;
    const f = c.focus.get(place.key);
    const n = place.modules.length;
    if (f) {
      const index = place.modules.findIndex((m) => m.id === f.id);
      return index < 0 ? { place, index: -1, module: null, gone: true } : { place, index, module: place.modules[index]!, gone: false };
    }
    // Never been here: a stack opens on its newest module, a list on its first.
    const index = n === 0 ? -1 : place.stack ? n - 1 : 0;
    return { place, index, module: place.modules[index] ?? null, gone: false };
  }

  private pinned(w: MaschineDesignWorld): { place: MaschineDesignPlace; module: MaschineDesignModule | null } | null {
    if (!this.picker) return null;
    const { place: key, id } = this.picker.pinned;
    const place = placeHolding(key, id, w);
    return { place, module: place.modules.find((m) => m.id === id) ?? null };
  }

  /** The Detail pages: the place's path, four lines each, then the module's own
   *  cables. Always at least one. */
  private detailPages(s: Selection): Array<{ heading: string; rows: readonly MaschineDesignRow[]; empty?: string }> {
    const pages: Array<{ heading: string; rows: readonly MaschineDesignRow[]; empty?: string }> = [];
    const add = (heading: string, rows: readonly MaschineDesignRow[]) => {
      for (let i = 0; i < rows.length; i += MASCHINE_DESIGN_ROWS) pages.push({ heading, rows: rows.slice(i, i + MASCHINE_DESIGN_ROWS) });
    };
    if (s.place.stack) add('Signal path', s.place.route);
    if (s.module) {
      add(`Cables · ${s.module.name}`, s.module.cables);
      if (!s.module.cables.length) pages.push({ heading: `Cables · ${s.module.name}`, rows: [], empty: 'Nothing patched' });
    }
    return pages.length ? pages : [{ heading: s.place.name, rows: [], empty: s.gone ? 'That module has gone' : 'Nothing here yet' }];
  }

  // ── moving about ──

  private remember(c: Cursor, place: MaschineDesignPlaceKey, id: string, w: MaschineDesignWorld): void {
    const index = w.places.find((p) => p.key === place)?.modules.findIndex((m) => m.id === id) ?? -1;
    c.focus.set(place, { id, index: Math.max(0, index) });
  }

  private go(c: Cursor, place: MaschineDesignPlaceKey): void {
    c.place = place;
    if (c !== this.rack) return;
    this.detail = 0;
    if (maschineLaneOf(place) !== null) this.lastLane = place;
    if (OTHERS.includes(place)) this.lastOther = place;
  }

  /** The place `by` further on; the ends stop. */
  private stepPlace(by: number, w: MaschineDesignWorld): void {
    const c = this.cursor;
    const i = w.places.findIndex((p) => p.key === c.place);
    const next = w.places[Math.max(0, Math.min(w.places.length - 1, i + by))];
    if (next && next.key !== c.place) this.go(c, next.key);
  }

  /** The module `by` further on: up in a stack, down a list. The ends stop. */
  private stepModule(by: number, w: MaschineDesignWorld): void {
    const c = this.cursor;
    const s = this.select(c, w);
    const n = s.place.modules.length;
    if (!n) return;
    // From a module that has gone, the first move lands where it was.
    const from = s.gone ? Math.min(c.focus.get(s.place.key)!.index, n - 1) : s.index + by;
    const next = s.place.modules[Math.max(0, Math.min(n - 1, from))]!;
    if (next.id === s.module?.id) return;
    this.remember(c, s.place.key, next.id, w);
    if (c === this.rack) this.detail = 0;
  }

  /** What a pad stands for: a place with the module last picked there, or one
   *  device among the built-ins. */
  private jump(index: number, w: MaschineDesignWorld): void {
    const p = MASCHINE_DESIGN_PADS[index];
    if (!p) return;
    const c = this.cursor;
    if ('place' in p) return this.go(c, p.place);
    const id = w.devices[p.device];
    if (id) this.remember(c, 'builtins', id, w);
    this.go(c, 'builtins');
  }

  // ── the panel ──

  /** The eight buttons above the screens, as they are now. */
  keys(w: MaschineDesignWorld): Array<MaschineDesignKey | null> {
    if (this.draft) return this.draftKeys(this.draft, w);
    if (this.picker) {
      const m = this.select(this.picker.cursor, w).module;
      const why = m ? maschineFits(m, this.picker.side) : 'No module picked';
      return [{ label: 'Cancel', on: true }, null, null, null, null, null, null, why ? { label: 'Use', on: false, why } : { label: 'Use', on: true }];
    }
    if (this.matrix) return this.matrix.keys(w);
    const s = this.select(this.rack, w);
    const at = this.rack.place;
    const tab = (label: string, picked: boolean): MaschineDesignKey => ({ label, on: true, picked });
    const dimmed = (label: string, why: string | null): MaschineDesignKey => (why ? { label, on: false, why } : { label, on: true });
    const patch = (label: string, way: 'hasInputs' | 'hasOutputs'): MaschineDesignKey => {
      const m = s.module;
      const why = !m
        ? 'No module picked'
        : m.missing
          ? 'Not in the rack'
          : m[way]
            ? null
            : m.hasInputs || m.hasOutputs
              ? way === 'hasInputs' ? 'It has no inputs' : 'It has no outputs'
              : 'No patch points';
      return why ? { label, on: false, why } : { label, on: true };
    };
    return [
      tab('Lanes', maschineLaneOf(at) !== null),
      tab('Video', at === 'video'),
      tab('Built-ins', at === 'builtins'),
      tab('Other', OTHERS.includes(at)),
      dimmed('Add', this.addWhy(s)),
      dimmed('Move', this.moveWhy(s)),
      patch('Patch in', 'hasInputs'),
      patch('Patch out', 'hasOutputs'),
    ];
  }

  /** Patch out (`to` is wanted) or Patch in: the Matrix with a useful module on
   *  the other side, or the picker when there is none. */
  private openMatrix(want: MaschineMatrixSide, w: MaschineDesignWorld): void {
    const s = this.select(this.rack, w);
    if (!s.module) return;
    const id = s.module.id;
    const usable = (peer: string | null | undefined) =>
      w.places.flatMap((p) => p.modules.map((m) => ({ place: p.key, m }))).find((x) => x.m.id === peer && !maschineFits(x.m, want));
    const peer = usable(this.peers.get(`${id} ${want}`)) ?? usable(w.matrix?.suggest(id, want));
    const mine = { place: s.place.key, id };
    if (peer) this.setMatrix(want, mine, { place: peer.place, id: peer.m.id }, w);
    else this.picker = { side: want, pinned: mine, cursor: { place: this.rack.place, focus: new Map(this.rack.focus) } };
  }

  private setMatrix(side: MaschineMatrixSide, held: { place: MaschineDesignPlaceKey; id: string }, found: { place: MaschineDesignPlaceKey; id: string }, w: MaschineDesignWorld): void {
    this.matrix = side === 'to' ? new MaschineMatrix(held, found, w) : new MaschineMatrix(found, held, w);
  }

  /** Find another module for one side of the Matrix. */
  private pickEnd(side: MaschineMatrixSide, w: MaschineDesignWorld): void {
    const m = this.matrix;
    if (!m) return;
    const held = side === 'to' ? m.from : m.to;
    const cursor: Cursor = { place: m[side].place, focus: new Map(this.rack.focus) };
    this.remember(cursor, m[side].place, m[side].id, w);
    this.picker = { side, pinned: { place: held.place, id: held.id }, cursor };
  }

  /** Use: the picked module is that end now. */
  private useEnd(w: MaschineDesignWorld): void {
    const p = this.picker;
    const s = p && this.select(p.cursor, w);
    if (!p || !s?.module) return;
    const found = { place: s.place.key, id: s.module.id };
    this.picker = null;
    this.setMatrix(p.side, p.pinned, found, w);
  }

  private matrixReply(r: MaschineMatrixReply, w: MaschineDesignWorld): MaschineDesignReply {
    const m = this.matrix!;
    if (r.pick) this.pickEnd(r.pick, w);
    if (r.leave) this.matrix = null;
    if (r.open) {
      const { edit, plan } = r.open;
      const look = plan ? { kind: 'review' as const, page: 0, sig: plan.sig } : null;
      this.draft = edit.kind === 'connect'
        ? { kind: 'connect', place: m.to.place, ask: edit, look }
        : { kind: 'unplug', place: m.to.place, edges: edit.edges, look };
    }
    if (r.commit) return this.commit(r.commit);
    return r.say ? { say: r.say } : NOTHING;
  }

  button(id: number, w: MaschineDesignWorld, shift = false): MaschineDesignReply {
    const key = MASCHINE_SCREEN_BUTTONS.indexOf(id);
    if (key >= 0) {
      const k = this.keys(w)[key];
      if (!k) return NOTHING;
      if (!k.on) return say(k.why ?? NOT_POSSIBLE);
      if (this.draft) return this.draftButton(this.draft, key, w);
      if (this.picker) {
        if (key === 7) this.useEnd(w);
        else this.picker = null;
        return NOTHING;
      }
      if (this.matrix) return this.matrixReply(this.matrix.button(key, w), w);
      switch (key) {
        case 0:
          this.go(this.rack, this.lastLane);
          return NOTHING;
        case 1:
          this.go(this.rack, 'video');
          return NOTHING;
        case 2:
          this.go(this.rack, 'builtins');
          return NOTHING;
        case 3: {
          // Again on one of them: the next of the three.
          const i = OTHERS.indexOf(this.rack.place);
          this.go(this.rack, i < 0 ? this.lastOther : OTHERS[(i + 1) % OTHERS.length]!);
          return NOTHING;
        }
        case 4:
          this.openAdd(w);
          return NOTHING;
        case 5:
          this.openMove(w);
          return NOTHING;
        case 6:
          this.openMatrix('from', w);
          return NOTHING;
        case 7:
          this.openMatrix('to', w);
          return NOTHING;
        default:
          return NOTHING;
      }
    }
    if (this.draft) {
      if (id === MaschineButton.ENCODER_UP) this.draftStep(this.draft, 1, true, w);
      if (id === MaschineButton.ENCODER_DOWN) this.draftStep(this.draft, -1, true, w);
      if (id !== MaschineButton.PUSH_ENCODER) return NOTHING;
      if (this.draft.look?.kind === 'review') return say('Button 6 confirms');
      // Pushing the encoder is button 8.
      const k = this.draftKeys(this.draft, w)[7]!;
      return k.on ? this.draftButton(this.draft, 7, w) : say(k.why ?? NOT_POSSIBLE);
    }
    if (this.matrix && !this.picker) {
      const ways = { [MaschineButton.ENCODER_UP]: 'up', [MaschineButton.ENCODER_DOWN]: 'down', [MaschineButton.ENCODER_LEFT]: 'left', [MaschineButton.ENCODER_RIGHT]: 'right' } as const;
      const way = ways[id as keyof typeof ways];
      if (way) this.matrix.tilt(way, w);
      else if (id === MaschineButton.LEFT || id === MaschineButton.RIGHT) this.matrix.arrow(id === MaschineButton.LEFT ? -1 : 1, shift, w);
      else if (id === MaschineButton.PUSH_ENCODER) {
        // Pushing the encoder is button 8.
        const k = this.matrix.keys(w)[7]!;
        return k.on ? this.matrixReply(this.matrix.button(7, w), w) : say(k.why ?? 'Pick a crossing');
      }
      return NOTHING;
    }
    switch (id) {
      case MaschineButton.MIXER:
        this.jump(MASCHINE_DESIGN_PADS.findIndex((p) => 'device' in p && p.device === 'mixer'), w);
        return NOTHING;
      case MaschineButton.ENCODER_UP:
      case MaschineButton.ENCODER_DOWN: {
        // Up is up on the screen, whichever way the list runs.
        const up = id === MaschineButton.ENCODER_UP;
        this.stepModule(up === this.select(this.cursor, w).place.stack ? 1 : -1, w);
        return NOTHING;
      }
      case MaschineButton.PUSH_ENCODER: {
        if (this.picker) {
          const k = this.keys(w)[7]!;
          if (!k.on) return say(k.why!);
          this.useEnd(w);
          return NOTHING;
        }
        const s = this.select(this.rack, w);
        const m = s.module;
        if (!m && !this.addWhy(s)) {
          this.openAdd(w);
          return NOTHING;
        }
        if (m?.missing) return say('Not in the rack');
        if (m?.hasOutputs) this.openMatrix('to', w);
        else if (m?.hasInputs) this.openMatrix('from', w);
        else return say(m ? 'No patch points' : 'No module picked');
        return NOTHING;
      }
      case MaschineButton.BROWSER: {
        // In a picker too: what is added is the one picked when it is done.
        const why = this.addWhy(this.select(this.cursor, w));
        if (why) return say(why);
        this.openAdd(w);
        return NOTHING;
      }
      case MaschineButton.ERASE:
        return this.picker ? NOTHING : this.openRemove(w);
      default:
        return NOTHING;
    }
  }

  /** What a pad is for now, by its printed number from 0. */
  padMeans(n: number): string {
    if (this.draft) return 'nothing now';
    return this.matrix && !this.picker ? 'pick that crossing' : MASCHINE_DESIGN_PADS[n]!.name;
  }

  /** A pad picks; it never edits. */
  padDown(pad: number, w: MaschineDesignWorld): void {
    // With an edit open the pads are dark and do nothing: a pad must not be able
    // to move it somewhere else.
    if (pad < 0 || pad >= MASCHINE_PADS || this.draft) return;
    this.heldPads.add(pad);
    if (this.matrix && !this.picker) return this.matrix.pad(pad, w);
    this.jump(printed(pad), w);
  }

  padUp(pad: number): void {
    this.heldPads.delete(pad);
  }

  turn(delta: number, w: MaschineDesignWorld): void {
    if (this.draft) this.draftStep(this.draft, delta, false, w);
    else if (this.matrix && !this.picker) this.matrix.turn(delta, w);
    else this.stepModule(delta, w);
  }

  knob(slot: number, delta: number, w: MaschineDesignWorld, shift = false): void {
    if (this.draft) return this.draftKnob(this.draft, slot, delta, w, shift);
    if (this.matrix && !this.picker) return this.matrix.knob(slot, delta, w, shift);
    const first = this.picker?.side === 'to' ? 4 : 0;
    if (slot === first) this.stepPlace(delta, w);
    else if (slot === first + 1) this.stepModule(delta, w);
    else if (slot === 7 && !this.picker) {
      const n = this.detailPages(this.select(this.rack, w)).length;
      this.detail = Math.max(0, Math.min(n - 1, Math.min(this.detail, n - 1) + delta));
    }
  }

  /** A touched knob in full, for the overlay. */
  touched(slot: number, w: MaschineDesignWorld): string | null {
    const d = this.draft;
    if (d) {
      if (d.kind !== 'add' || d.look) return null;
      if (slot === 0) return d.filter.recent ? 'Recent' : (d.filter.family ?? 'All');
      if (slot === 1) return d.filter.recent ? null : (d.filter.group ?? 'All');
      if (slot === 2 || slot === 7) return this.item(d, w).item?.name ?? null;
      return slot === 3 ? this.gapWords(d, w) : null;
    }
    if (this.matrix && !this.picker) return this.matrix.touched(slot, w);
    const s = this.select(this.cursor, w);
    const first = this.picker?.side === 'to' ? 4 : 0;
    if (slot === first) return s.place.name;
    if (slot === first + 1) return s.module?.name ?? null;
    if (slot === 7 && !this.picker) return `Detail ${this.detailAt(s) + 1} of ${this.detailPages(s).length}`;
    return null;
  }

  private detailAt(s: Selection): number {
    return Math.min(this.detail, this.detailPages(s).length - 1);
  }

  // ── add, move and remove: drafts ──

  /** Why nothing can be added where the player is, or null. */
  private addWhy(s: Selection): string | null {
    if (s.place.stack || s.place.key === 'video' || (s.module?.missing && s.module.type)) return null;
    return 'Not added here';
  }

  private moveWhy(s: Selection): string | null {
    if (!s.place.stack) return 'Only in a lane';
    if (!s.module) return 'No module picked';
    return orderOf(s.place).length < 2 ? 'It is the only one' : null;
  }

  private seen(place: MaschineDesignPlaceKey, w: MaschineDesignWorld): string {
    const p = w.places.find((x) => x.key === place);
    return p ? orderOf(p).join('\n') : '';
  }

  private openAdd(w: MaschineDesignWorld): void {
    const s = this.select(this.cursor, w);
    // A device that has gone from the rack goes back in the video area.
    const back = s.module?.missing ? (s.module.type ?? null) : null;
    const place: MaschineDesignPlaceKey = back ? 'video' : s.place.key;
    const start = place === 'video' ? 'video' : maschineLaneOf(place) !== null && !s.place.modules.some((m) => m.tag === 'Voice') ? 'voice' : 'effect';
    const [family, group] = MASCHINE_DESIGN_STARTS[start];
    const filter: Filter = back
      ? { family: null, group: null, recent: false, type: back }
      : (this.filters.get(place) ?? { family, group, recent: false, type: null });
    this.draft = { kind: 'add', place, filter: { ...filter }, gap: null, seen: this.seen(place, w), look: null };
  }

  private openMove(w: MaschineDesignWorld): void {
    const s = this.select(this.rack, w);
    if (!s.module) return;
    this.draft = {
      kind: 'move', place: s.place.key, id: s.module.id, to: orderOf(s.place).indexOf(s.module.id), seen: this.seen(s.place.key, w), look: null,
    };
  }

  /** ERASE: straight to the question, or why there is none. */
  private openRemove(w: MaschineDesignWorld): MaschineDesignReply {
    const s = this.select(this.rack, w);
    if (!s.module) return say('No module picked');
    if (s.module.missing) return say('Not in the rack');
    const draft: MaschineDesignDraft = { kind: 'remove', place: s.place.key, id: s.module.id, look: null };
    const plan = this.plan(draft, w);
    if (!plan || plan.why) return say(plan?.why ?? NOT_POSSIBLE);
    this.draft = { ...draft, look: { kind: 'review', page: 0, sig: plan.sig } };
    return NOTHING;
  }

  /** Drop the edit being looked at. True when there was one. */
  cancelDraft(): boolean {
    const was = this.draft !== null;
    this.draft = null;
    return was;
  }

  /** What the filter leaves, by name. */
  private items(f: Filter, w: MaschineDesignWorld): readonly MaschineDesignItem[] {
    const all = (w.catalogue?.() ?? []).filter((t) => f.recent || f.family === null || t.name === f.family);
    const items = all.flatMap((t) => t.groups.filter((g) => f.recent || f.group === null || g.name === f.group).flatMap((g) => g.items));
    if (f.recent) return this.recent.map((t) => items.find((i) => i.type === t)).filter((i): i is MaschineDesignItem => !!i);
    return [...items].sort((a, b) => (a.name.toLowerCase() < b.name.toLowerCase() ? -1 : 1));
  }

  private item(d: AddDraft, w: MaschineDesignWorld): { items: readonly MaschineDesignItem[]; index: number; item: MaschineDesignItem | null } {
    const items = this.items(d.filter, w);
    const index = Math.max(0, items.findIndex((i) => i.type === d.filter.type));
    return { items, index, item: items[index] ?? null };
  }

  /** Has the lane changed under a place chosen in it? */
  private stale(d: MaschineDesignDraft, w: MaschineDesignWorld): boolean {
    if (d.kind === 'move' || (d.kind === 'add' && d.gap !== null)) return d.seen !== this.seen(d.place, w);
    return false;
  }

  private plan(d: MaschineDesignDraft, w: MaschineDesignWorld): MaschineDesignPlan | null {
    if (d.kind === 'move') return w.plan?.({ kind: 'move', id: d.id, to: d.to }) ?? null;
    if (d.kind === 'remove') return w.plan?.({ kind: 'remove', id: d.id }) ?? null;
    if (d.kind === 'unplug') return w.plan?.({ kind: 'unplug', edges: d.edges }) ?? null;
    if (d.kind === 'connect') return this.sideWhy(d, w) ? null : (w.plan?.(d.ask) ?? null);
    const { item } = this.item(d, w);
    if (!item || item.why) return null;
    return w.plan?.({ kind: 'add', type: item.type, place: d.place, ...(d.gap === null ? {} : { gap: d.gap }) }) ?? null;
  }

  /** The sides a cable between a stereo jack and a mono one can take. */
  private sides(d: ConnectDraft, w: MaschineDesignWorld) {
    return w.matrix?.cross(d.ask).choices ?? [];
  }

  /** Is there still a side to pick? */
  private sideWhy(d: ConnectDraft, w: MaschineDesignWorld): string | null {
    const sides = this.sides(d, w);
    return sides.length && !sides.some((c) => c.mode === d.ask.mode) ? 'Pick a side' : null;
  }

  /** Why the draft cannot be done now, or null. */
  private draftWhy(d: MaschineDesignDraft, plan: MaschineDesignPlan | null, w: MaschineDesignWorld): string | null {
    if (d.kind === 'move' && !w.places.some((p) => p.modules.some((m) => m.id === d.id))) return 'It has gone';
    if (this.stale(d, w)) return 'The lane changed';
    if (d.kind === 'add') {
      const { item } = this.item(d, w);
      if (!item) return 'Nothing to add';
      if (item.why) return item.why;
    }
    if (d.kind === 'connect' && this.sideWhy(d, w)) return 'Pick a side';
    return plan ? (plan.why ?? null) : NOT_POSSIBLE;
  }

  private draftKeys(d: MaschineDesignDraft, w: MaschineDesignWorld): Array<MaschineDesignKey | null> {
    const plan = this.plan(d, w);
    const why = this.draftWhy(d, plan, w);
    const key = (label: string): MaschineDesignKey => (why ? { label, on: false, why } : { label, on: true });
    if (d.look?.kind === 'review') return [{ label: 'Cancel', on: true }, null, null, null, null, commits(key(plan?.verb ?? CONFIRM[d.kind])), null, null];
    const go = !why && plan!.review.length ? key('Review') : commits(key(plan?.verb ?? CONFIRM[d.kind]));
    if (d.kind === 'connect') {
      const sides = this.sides(d, w);
      const side = (mode: 'left' | 'right' | 'both'): MaschineDesignKey | null => {
        const c = sides.find((x) => x.mode === mode);
        return c ? { label: c.label, on: true, picked: d.ask.mode === mode } : null;
      };
      return [{ label: 'Cancel', on: true }, side('left'), side('right'), side('both'), null, null, null, go];
    }
    if (d.look) return [{ label: 'Back', on: true }, null, null, null, null, null, null, go];
    if (d.kind !== 'add') return [{ label: 'Cancel', on: true }, null, null, null, null, key('Details'), null, go];
    const f = d.filter;
    return [
      { label: 'Back', on: true },
      { label: 'All', on: true, picked: !f.recent && f.family === null },
      { label: 'Recent', on: true, picked: f.recent },
      null,
      null,
      key('Details'),
      null,
      go,
    ];
  }

  private draftButton(d: MaschineDesignDraft, key: number, w: MaschineDesignWorld): MaschineDesignReply {
    if (key === 0) {
      // Back from a question to what led to it, where that was a choice.
      const choice = d.kind === 'connect' ? this.sides(d, w).length > 0 : d.kind === 'add' || d.kind === 'move';
      if (d.look && choice) d.look = null;
      else this.draft = null;
      return NOTHING;
    }
    if (d.kind === 'add' && !d.look && (key === 1 || key === 2)) {
      this.choose(d, { family: null, group: null, recent: key === 2, type: d.filter.type });
      return NOTHING;
    }
    if (d.kind === 'connect' && !d.look && key >= 1 && key <= 3) {
      d.ask = { ...d.ask, mode: (['left', 'right', 'both'] as const)[key - 1] };
      return NOTHING;
    }
    const plan = this.plan(d, w);
    if (!plan) return NOTHING;
    if (key === 5 && !d.look && d.kind !== 'connect') {
      d.look = { kind: 'details', page: 0, sig: plan.sig };
      return NOTHING;
    }
    if (d.look?.kind === 'review') {
      if (key !== 5) return NOTHING;
      if (d.look.sig !== plan.sig) {
        // Somebody else changed the rack since the question was read.
        d.look = { kind: 'review', page: 0, sig: plan.sig };
        return say('It changed: look', 'then button 6');
      }
      return this.commit(plan);
    }
    if (key !== 7) return NOTHING;
    if (plan.review.length) {
      d.look = { kind: 'review', page: 0, sig: plan.sig };
      return NOTHING;
    }
    return this.commit(plan);
  }

  /** The only way an edit leaves here. Nothing is said and nothing moves until
   *  the rack has answered. */
  private commit(plan: MaschineDesignPlan): MaschineDesignReply {
    return plan.edit ? { edit: plan } : NOTHING;
  }

  /** What came of the edit `commit` sent. A refused one leaves its screen open,
   *  read again from the rack as it is now. */
  answered(asked: MaschineDesignPlan, r: MaschineEditResult, w: MaschineDesignWorld): MaschineDesignReply {
    if (!r.ok) return say(r.why, r.then ?? null);
    const plan = r.plan ?? asked;
    const d = this.draft;
    if (!d || d.kind === 'connect' || d.kind === 'unplug') {
      // A cable went in or out: the Matrix stays where it is.
      this.draft = null;
      if (this.matrix) {
        this.peers.set(`${this.matrix.from.id} to`, this.matrix.to.id);
        this.peers.set(`${this.matrix.to.id} from`, this.matrix.from.id);
      }
      return { say: plan.done };
    }
    let setup = false;
    if (d.kind === 'add') {
      const type = plan.ask?.kind === 'add' ? plan.ask.type : this.item(d, w).item?.type;
      if (type) this.recent = [type, ...this.recent.filter((t) => t !== type)].slice(0, RECENT_MAX);
      setup = this.item(d, w).items.some((i) => i.type === type && i.setup);
    }
    this.draft = null;
    this.detail = 0;
    if (this.picker && plan.focus) {
      // Added from a picker: back in it, with the new one picked.
      this.go(this.picker.cursor, plan.focus.place);
      this.picker.cursor.focus.set(plan.focus.place, { id: plan.focus.id, index: 0 });
    } else if (plan.focus) {
      this.go(this.rack, plan.focus.place);
      this.rack.focus.set(plan.focus.place, { id: plan.focus.id, index: 0 });
    } else this.rack.focus.delete(d.place);
    return { say: setup ? [plan.done[0], SETUP_IN_APP] : plan.done };
  }

  /** Browse something else. The chosen module stays chosen if it is still there. */
  private choose(d: AddDraft, f: Filter): void {
    d.filter = f;
    this.filters.set(d.place, { ...f });
  }

  /** The encoder, or its tilt (`tilt`: up is up on the screen). */
  private draftStep(d: MaschineDesignDraft, by: number, tilt: boolean, w: MaschineDesignWorld): void {
    if (d.look) {
      const n = Math.max(...this.lookPages(d, w).map((p) => p.length));
      d.look.page = clampTo(d.look.page + (tilt ? -by : by), n - 1);
    } else if (d.kind === 'add') this.stepItem(d, tilt ? -by : by, w);
    else if (d.kind === 'move' && !this.stale(d, w)) {
      const n = orderOf(w.places.find((p) => p.key === d.place)!).length;
      d.to = clampTo(d.to + by, n - 1);
    }
  }

  private stepItem(d: AddDraft, by: number, w: MaschineDesignWorld): void {
    const { items, index } = this.item(d, w);
    const next = items[clampTo(index + by, items.length - 1)];
    if (next) this.choose(d, { ...d.filter, type: next.type });
  }

  private draftKnob(d: MaschineDesignDraft, slot: number, delta: number, w: MaschineDesignWorld, shift: boolean): void {
    if (d.look || d.kind !== 'add') return;
    const f = d.filter;
    const families = w.catalogue?.() ?? [];
    const step = (names: ReadonlyArray<string | null>, now: string | null) =>
      names[clampTo(Math.max(0, names.indexOf(now)) + delta, names.length - 1)] ?? null;
    if (slot === 0) {
      const family = step([null, ...families.map((t) => t.name)], f.recent ? null : f.family);
      if (f.recent || family !== f.family) this.choose(d, { ...f, family, group: null, recent: false });
    } else if (slot === 1 && !f.recent) {
      const group = step([null, ...(families.find((t) => t.name === f.family)?.groups.map((g) => g.name) ?? [])], f.group);
      if (group !== f.group) this.choose(d, { ...f, group });
    } else if (slot === 2) {
      // The next first letter, or the one before.
      const { items, index } = this.item(d, w);
      const letter = (i: number) => items[i]?.name[0]?.toLowerCase();
      let at = index;
      for (let k = 0; k < Math.abs(delta); k++) {
        const way = Math.sign(delta);
        let i = at + way;
        while (i >= 0 && i < items.length && letter(i) === letter(at)) i += way;
        if (i < 0 || i >= items.length) break;
        // Backwards lands on the first one with that letter.
        while (way < 0 && i > 0 && letter(i - 1) === letter(i)) i--;
        at = i;
      }
      if (at !== index) this.choose(d, { ...f, type: items[at]!.type });
    } else if (slot === 3) {
      const p = w.places.find((x) => x.key === d.place);
      if (!p?.stack) return;
      const n = orderOf(p).length;
      const fresh = this.stale(d, w) ? n : (d.gap ?? n);
      const gap = clampTo(fresh + delta, n);
      d.gap = gap === n ? null : gap;
      d.seen = this.seen(d.place, w);
    } else if (slot === 7) this.stepItem(d, shift ? delta * 10 : delta, w);
  }

  /** Where the new module goes, by its neighbours. */
  private gapWords(d: AddDraft, w: MaschineDesignWorld): string {
    const p = w.places.find((x) => x.key === d.place);
    if (!p?.stack) return 'First free place';
    const order = orderOf(p);
    const name = (i: number) => p.modules.find((m) => m.id === order[i])?.name ?? `slot ${two(i + 1)}`;
    if (!order.length) return 'First in the lane';
    if (d.gap === null || d.gap >= order.length) return `On top, after ${name(order.length - 1)}`;
    return d.gap === 0 ? `At the bottom, under ${name(0)}` : `Between ${name(d.gap - 1)} and ${name(d.gap)}`;
  }

  /** Both screens' pages of what the edit would do. */
  /** The place a draft is about: where its module is now, for a Remove. */
  private draftPlace(d: MaschineDesignDraft, w: MaschineDesignWorld): MaschineDesignPlace {
    return d.kind === 'remove' ? placeHolding(d.place, d.id, w) : (w.places.find((p) => p.key === d.place) ?? w.places[0]!);
  }

  private lookPages(d: MaschineDesignDraft, w: MaschineDesignWorld): [MaschineDesignList[], MaschineDesignList[]] {
    const plan = this.plan(d, w);
    if (!plan || plan.why) return [[{ heading: plan?.why ?? 'Nothing to show', rows: [] }], [{ heading: '', rows: [] }]];
    const ask = d.look?.kind === 'review' && plan.review.length ? [{ heading: 'Before you do it', rows: plan.review.map((left) => ({ left })) }] : [];
    return [pagesOf(plan.now), pagesOf([...ask, ...plan.next])];
  }

  private draftScreens(d: MaschineDesignDraft, w: MaschineDesignWorld): [MaschineDesignScreen, MaschineDesignScreen] {
    const [left, right] = this.draftPages(d, w);
    const sig = this.plan(d, w)?.sig;
    return [left, sig === undefined ? right : { ...right, sig }];
  }

  private draftPages(d: MaschineDesignDraft, w: MaschineDesignWorld): [MaschineDesignScreen, MaschineDesignScreen] {
    const place = this.draftPlace(d, w);
    const keys = this.draftKeys(d, w);
    const plan = this.plan(d, w);
    const why = this.draftWhy(d, plan, w);
    const base = { accentHex: place.colorHex, knobs: [null, null, null, null] };
    const [k0, k1] = [keys.slice(0, 4), keys.slice(4)];
    if (d.look) {
      const asks = d.look.kind === 'review';
      const pages = this.lookPages(d, w);
      const n = Math.max(pages[0].length, pages[1].length);
      const at = Math.min(d.look.page, n - 1);
      const screen = (i: 0 | 1, what: string, detail: MaschineDesignRow): MaschineDesignScreen => {
        const p = pages[i][Math.min(at, pages[i].length - 1)]!;
        return {
          ...base, title: title(what, place.name), page: n > 1 ? `${at + 1} / ${n}` : '', keys: i ? k1 : k0,
          heading: p.heading, rows: p.rows.map((r) => ({ ...r })), empty: 'Nothing', detail,
        };
      };
      return [
        screen(0, 'NOW', { left: asks ? 'Button 1 keeps it as it is' : 'What is there now', right: n > 1 ? 'Turn for more' : undefined }),
        screen(1, 'NEXT', { left: why ?? (asks ? `Button 6: ${(plan?.verb ?? CONFIRM[d.kind]).toLowerCase()}` : 'Nothing has changed yet') }),
      ];
    }
    if (d.kind === 'move') {
      const lane = orderOf(place);
      const order = lane.filter((id) => id !== d.id);
      // Another person may have taken it out of the lane.
      if (lane.includes(d.id)) order.splice(d.to, 0, d.id);
      const first = Math.max(0, Math.min(order.length - MASCHINE_DESIGN_ROWS, d.to - 1));
      const rows = order.slice(first, first + MASCHINE_DESIGN_ROWS).map((id, i) => {
        const m = place.modules.find((x) => x.id === id);
        const mine = id === d.id;
        return { left: `${two(first + i + 1)} ${m?.name ?? '-'}`, right: mine ? 'Moving' : (m?.tag ?? ''), picked: mine, dim: !m };
      });
      rows.reverse();
      const from = lane.indexOf(d.id);
      const changes = plan && !plan.why ? (plan.out + plan.in ? `${plan.out} out, ${plan.in} in` : 'The same ones') : 'The same ones';
      return [
        {
          ...base, title: title('MOVE', place.name), page: from < 0 ? '' : `${two(from + 1)} → ${two(d.to + 1)}`, keys: k0,
          heading: `${place.name} · bottom up`, rows, detail: { left: 'Turn to move it' },
        },
        {
          ...base, title: title('NEXT', place.name), page: 'PREVIEW', keys: k1, heading: 'Signal path',
          rows: [
            { left: 'Now', right: plan?.nowPath ?? '' },
            { left: 'Next', right: plan && !plan.why ? plan.nextPath : (plan?.nowPath ?? '') },
            { left: 'Cables', right: changes },
          ],
          detail: { left: why ?? (plan!.review.length ? 'Something to check: Review' : 'Nothing moves until Place') },
        },
      ];
    }
    if (d.kind === 'connect') {
      const sides = this.sides(d, w);
      const [out, into] = plan && !plan.why ? [plan.now, plan.next] : [[], []];
      const rows = [...out, ...into].flatMap((l) => [{ left: l.heading }, ...l.rows]).slice(0, MASCHINE_DESIGN_ROWS);
      return [
        {
          ...base, title: title('WHICH SIDE', place.name), page: '', keys: k0, heading: 'One end is stereo, the other is not',
          rows: sides.map((c) => ({ left: `${c.mode === 'left' ? 2 : c.mode === 'right' ? 3 : 4}  ${c.label}`, right: c.ports, picked: c.mode === d.ask.mode })),
          detail: { left: 'Press the button over the side' },
        },
        {
          ...base, title: title('NEXT', place.name), page: 'PREVIEW', keys: k1, heading: d.ask.mode ? 'What it would do' : 'Nothing picked yet',
          rows, empty: '', detail: { left: why ?? (plan!.review.length ? 'Something to check: Review' : 'Nothing changes until Connect') },
        },
      ];
    }
    if (d.kind !== 'add') return this.draftPages({ ...d, look: { kind: 'review', page: 0, sig: '' } }, w);
    const { items, index, item } = this.item(d, w);
    const f = d.filter;
    const n = orderOf(place).length;
    const first = Math.max(0, Math.min(items.length - MASCHINE_DESIGN_ROWS, index - 1));
    return [
      {
        ...base, title: title('ADD', place.name), page: place.stack ? `SLOT ${two((d.gap ?? n) + 1)}` : '', keys: k0,
        heading: `To ${place.name}`,
        rows: [
          { left: 'Family', right: f.recent ? 'Added lately' : (f.family ?? 'All') },
          { left: 'Group', right: f.recent ? '' : (f.group ?? 'All') },
          { left: 'Where', right: this.gapWords(d, w) },
          place.stack ? { left: 'Path', right: plan && !plan.why ? plan.nextPath : '' } : { left: 'Outputs', right: 'Stay as they are' },
        ],
        detail: { left: why ?? (plan!.review.length ? 'Something to check: Review' : item?.setup ? `Needs ${item.setup}` : place.stack ? 'Nothing is added until Add' : 'Placed, not connected') },
        knobs: ['Family', f.recent ? null : 'Group', 'A-Z', place.stack && n > 0 ? 'Gap' : null],
      },
      {
        ...base, title: title('RESULTS', f.recent ? 'RECENT' : (f.group ?? f.family ?? 'ALL')), page: items.length ? `${two(index + 1)} / ${two(items.length)}` : '',
        keys: k1, heading: item?.name ?? 'Nothing here',
        rows: items.slice(first, first + MASCHINE_DESIGN_ROWS).map((i) => ({ left: i.name, right: i.why ?? (i.setup ? SETUP_IN_APP : i.tag), picked: i.type === item?.type, dim: !!i.why })),
        empty: f.recent ? 'Nothing added yet' : 'Press All', detail: { left: item?.about ?? '' }, knobs: [null, null, null, items.length > 1 ? 'Result' : null],
      },
    ];
  }

  // ── the screens ──

  screens(w: MaschineDesignWorld): [MaschineDesignScreen, MaschineDesignScreen] {
    if (this.draft) return this.draftScreens(this.draft, w);
    const keys = this.keys(w);
    const [k0, k1] = [keys.slice(0, 4), keys.slice(4)];
    if (this.picker) {
      const list = this.listScreen(this.select(this.cursor, w), this.picker.side === 'to' ? 'PICK TO' : 'PICK FROM');
      const held = this.pinnedScreen(w);
      return this.picker.side === 'to'
        ? [{ ...held, keys: k0 }, { ...list, keys: k1 }]
        : [{ ...list, keys: k0 }, { ...held, keys: k1 }];
    }
    if (this.matrix) return this.matrix.screens(w, printable);
    const s = this.select(this.rack, w);
    const list = { ...this.listScreen(s, 'DESIGN'), keys: k0 };
    const pages = this.detailPages(s);
    const at = this.detailAt(s);
    const page = pages[at]!;
    const right: MaschineDesignScreen = {
      title: title('ROUTE', s.place.stack || !s.module ? s.place.name : s.module.name),
      page: pages.length > 1 ? `LIVE  ${at + 1} / ${pages.length}` : 'LIVE',
      accentHex: s.place.colorHex,
      keys: k1,
      heading: page.heading,
      rows: page.rows.map((r) => ({ ...r })),
      empty: page.empty,
      detail: { left: s.module?.status ?? '' },
      knobs: [null, null, null, pages.length > 1 ? 'Detail' : null],
    };
    return [list, right];
  }

  /** The modules of one place, the picked one lit, four at a time. */
  private listScreen(s: Selection, what: string): MaschineDesignScreen {
    const n = s.place.modules.length;
    const first = Math.max(0, Math.min(n - MASCHINE_DESIGN_ROWS, s.index - 1));
    const side = this.picker?.side;
    const rows = s.place.modules.slice(first, first + MASCHINE_DESIGN_ROWS).map((m) => {
      // In a picker, a module with no jack at that end cannot be one.
      const no = m.missing ? 'Missing' : side && maschineFits(m, side) ? (side === 'to' ? 'No inputs' : 'No outputs') : null;
      return {
        left: m.slot === undefined ? m.name : `${two(m.slot)} ${m.name}`,
        right: no ?? m.tag,
        picked: m.id === s.module?.id,
        dim: no !== null,
      };
    });
    if (s.place.stack) rows.reverse();
    const pad = MASCHINE_DESIGN_PADS.findIndex((p) => 'place' in p && p.place === s.place.key);
    return {
      title: title(what, s.place.name),
      page: n ? `${s.index < 0 ? '--' : two(s.module?.slot ?? s.index + 1)} / ${two(n)}` : '',
      accentHex: s.place.colorHex,
      keys: [],
      heading: s.place.stack ? `${s.place.name} · bottom up` : s.place.name,
      rows,
      empty: this.addWhy(s) ? 'Empty' : 'Empty · BROWSER to add',
      detail: {
        left: pad >= 0 ? `Pad ${pad + 1}` : '',
        right: s.gone ? 'It has gone: turn to pick' : (s.module?.name ?? (n ? 'Turn to pick' : 'Nothing here yet')),
      },
      knobs: ['Place', 'Module', null, null],
    };
  }

  /** The end already chosen, while the other is picked. */
  private pinnedScreen(w: MaschineDesignWorld): MaschineDesignScreen {
    const p = this.pinned(w)!;
    const m = p.module;
    return {
      title: title(this.picker!.side === 'to' ? 'FROM' : 'TO', p.place.name),
      page: m?.slot === undefined ? '' : two(m.slot),
      accentHex: p.place.colorHex,
      keys: [],
      heading: m?.name ?? 'That module has gone',
      rows: (m?.cables ?? []).slice(0, MASCHINE_DESIGN_ROWS).map((r) => ({ ...r })),
      empty: m ? 'Nothing patched' : 'Cancel and pick again',
      detail: { left: m?.status ?? '', right: 'Use, or push, to pick it' },
      knobs: [null, null, null, null],
    };
  }

  // ── the lights and the words ──

  /** One pad's light: the picked place bright, one with something in it dim,
   *  the held one white. */
  padLed(pad: number, w: MaschineDesignWorld): number {
    const { Dim, Bright } = MaschineLedState;
    if (this.draft) {
      // Only where the edit is.
      const at = MASCHINE_DESIGN_PADS[printed(pad)]!;
      const place = 'place' in at && at.place === this.draft.place ? w.places.find((p) => p.key === at.place) : null;
      return place ? maschineLedByte(nearestMaschineColour(place.colorHex), Dim) : 0;
    }
    if (this.matrix && !this.picker) return this.matrix.padLed(pad, this.heldPads.has(pad), w);
    if (this.heldPads.has(pad)) return maschineLedByte(nearestMaschineColour('#ffffff'), Bright);
    const p = MASCHINE_DESIGN_PADS[printed(pad)]!;
    const s = this.select(this.cursor, w);
    if ('place' in p) {
      const place = w.places.find((x) => x.key === p.place);
      if (!place) return 0;
      const picked = s.place.key === p.place;
      return picked || place.modules.length ? maschineLedByte(nearestMaschineColour(place.colorHex), picked ? Bright : Dim) : 0;
    }
    const id = w.devices[p.device];
    const m = w.places.find((x) => x.key === 'builtins')?.modules.find((x) => x.id === id);
    const picked = s.place.key === 'builtins' && !!id && s.module?.id === id;
    return picked || (m && !m.missing) ? maschineLedByte(nearestMaschineColour(MASCHINE_DESIGN_DEVICE_HEX), picked ? Bright : Dim) : 0;
  }

  /** Which ways the encoder and the two arrow buttons lead, as the screen shows
   *  them. */
  tilts(w: MaschineDesignWorld, shift = false): MaschineDesignWays {
    const span = (at: number, n: number): MaschineDesignWays => ({ ...NO_WAYS, up: at > 0, down: at < n - 1 });
    const d = this.draft;
    if (d) {
      if (d.look) return span(d.look.page, Math.max(...this.lookPages(d, w).map((p) => p.length)));
      if (d.kind === 'move') {
        const n = orderOf(w.places.find((p) => p.key === d.place)!).length;
        return this.stale(d, w) ? NO_WAYS : { ...NO_WAYS, up: d.to < n - 1, down: d.to > 0 };
      }
      if (d.kind !== 'add') return NO_WAYS;
      const { items, index } = this.item(d, w);
      return span(index, items.length);
    }
    if (this.matrix && !this.picker) return this.matrix.ways(w, shift);
    const s = this.select(this.cursor, w);
    const n = s.place.modules.length;
    if (s.gone) return { ...NO_WAYS, up: n > 0, down: n > 0 };
    const more = s.index < n - 1;
    const less = s.index > 0;
    return { ...NO_WAYS, up: s.place.stack ? more : less, down: s.place.stack ? less : more };
  }

  /** "Rack · Lane 3", for the module face and the help. */
  where(w: MaschineDesignWorld): string {
    const d = this.draft;
    if (d) {
      const place = this.draftPlace(d, w);
      const what = d.look?.kind === 'review' ? 'Review' : d.kind === 'add' ? 'Add' : d.kind === 'move' ? 'Move' : d.kind === 'connect' ? 'Pick a side' : 'Remove';
      if (d.kind === 'connect' || d.kind === 'unplug') return `${what} · ${this.matrix?.where(w).split(' · ')[1] ?? ''}`;
      const name = d.kind === 'add' ? this.item(d, w).item?.name : place.modules.find((m) => m.id === d.id)?.name;
      return [what, place.name, name].filter(Boolean).join(' · ');
    }
    if (this.matrix && !this.picker) return this.matrix.where(w);
    const s = this.select(this.cursor, w);
    return `${this.picker ? (this.picker.side === 'to' ? 'Pick to' : 'Pick from') : 'Rack'} · ${s.place.name}`;
  }

  /** What the help has to know. */
  helpFacts(w: MaschineDesignWorld): MaschineDesignHelpFacts {
    const s = this.select(this.cursor, w);
    const keys = this.keys(w);
    const d = this.draft;
    const tilts = this.tilts(w);
    const [k0, k1] = this.screens(w).map((x) => x.knobs);
    return {
      picker: this.picker?.side ?? null,
      matrix: d || this.picker || !this.matrix ? null : this.matrix.trace ? 'cables' : 'grid',
      draft: d ? (d.look?.kind ?? d.kind) : null,
      knobs: [...k0!, ...k1!],
      add: !d && (!this.matrix || !!this.picker) && !this.addWhy(s),
      remove: !d && !this.picker && !this.matrix && !!s.module && !s.module.missing,
      keys: keys.map((k) => (k ? (k.on ? k.label : `${k.label}: ${k.why ?? NOT_POSSIBLE}`) : null)),
      picked: keys.findIndex((k) => k?.picked),
      place: s.place.name,
      placeHex: s.place.colorHex,
      several: d ? tilts.up || tilts.down : s.place.modules.length > 1 || (s.gone && s.place.modules.length > 0),
      push: d
        ? d.look?.kind === 'review'
          ? 'Nothing: button 6 confirms'
          : `The same as button 8: ${keys[7]!.label}`
        : this.picker || this.matrix
        ? `The same as button 8: ${keys[7]!.label}`
        : s.module?.missing
          ? 'Not in the rack'
          : s.module?.hasOutputs
            ? 'Patch out: pick where it goes'
            : s.module?.hasInputs
              ? 'Patch in: pick where it comes from'
              : s.module
                ? 'No patch points on this one'
                : this.addWhy(s) ? 'Nothing here to patch' : 'Add a module',
      details: !d && !this.picker && !this.matrix && this.detailPages(s).length > 1,
    };
  }
}

/** Where Design is, as the help pages need it (maschine-help.ts). */
export interface MaschineDesignHelpFacts {
  picker: 'to' | 'from' | null;
  /** The edit being looked at, and how. */
  draft: 'add' | 'move' | 'remove' | 'connect' | 'unplug' | 'details' | 'review' | null;
  /** The sixteen crossings, or the list of cables over them. */
  matrix: 'grid' | 'cables' | null;
  /** The names under the eight knobs. */
  knobs: Array<string | null>;
  /** BROWSER and ERASE do something here. */
  add: boolean;
  remove: boolean;
  /** The eight buttons above the screens; null does nothing. */
  keys: Array<string | null>;
  /** The lit one, or -1. */
  picked: number;
  place: string;
  placeHex: string;
  /** There is another module to turn to. */
  several: boolean;
  /** What pushing the encoder does. */
  push: string;
  /** The right screen has more than one page. */
  details: boolean;
}
