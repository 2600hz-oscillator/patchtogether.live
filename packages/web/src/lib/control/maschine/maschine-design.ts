// MASCHINE+ DESIGN — building the rack from the panel. PLUG-IN opens it over
// whichever performance mode you are in and closes it again. The design is
// evidence/active/2026-12-26-maschine-design-mode/ (design-mode-build-spec.md
// wins where the two files there differ).
//
// WHAT IS BUILT. The Rack screen (a place on the left, its signal path on the
// right), the pad map, Detail; adding, moving and removing a module; and the two
// pickers that Patch out and Patch in open. Making the cable itself is not built:
// its button is there, dimmed, and says "Not built yet".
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
//   picker    Patch out keeps the module as the FROM end on the left and picks
//             the TO end on the right; Patch in the other way round.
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
  | { kind: 'remove'; id: string };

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
  /** The edit itself, for the rack. */
  edit: RackEdit | null;
}

export interface MaschineDesignWorld {
  /** What can be added. */
  catalogue?: () => readonly MaschineDesignFamily[];
  /** Try an edit on a copy. It never touches the rack. */
  plan?: (edit: MaschineDesignEdit) => MaschineDesignPlan;
  /** In the order K1 goes through them. */
  places: readonly MaschineDesignPlace[];
  devices: MaschineDesignDevices;
  /** The app's own undo (Cmd-Z) has something to undo, or to redo. */
  canUndo: boolean;
  canRedo: boolean;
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
    canUndo: false,
    canRedo: false,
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
  /** Said where there are no rows. */
  empty?: string;
  detail: MaschineDesignRow;
  /** The four knobs below. */
  knobs: Array<string | null>;
}

export const MASCHINE_DESIGN_ROWS = 4;
const NOT_BUILT = 'Not built yet';

const two = (n: number) => String(n).padStart(2, '0');

/** The device prints titles in plain ASCII, 24 characters at most. */
function title(what: string, name: string): string {
  return `${what} / ${name.replace(/[^\x20-\x7e]/g, '?').toUpperCase()}`.slice(0, MASCHINE_TITLE_MAX).trimEnd();
}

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
  /** Make this edit. */
  edit?: RackEdit;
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
/** An edit being looked at. `look`: what it would do is on both screens, to read
 *  (details) or to answer (review). */
export type MaschineDesignDraft = (AddDraft | MoveDraft | RemoveDraft) & {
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
const CONFIRM: Record<MaschineDesignDraft['kind'], string> = { add: 'Add', move: 'Place', remove: 'Remove' };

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
  /** The end being picked, with the other end held, or null on Rack. */
  picker: { side: 'to' | 'from'; pinned: { place: MaschineDesignPlaceKey; id: string }; cursor: Cursor } | null = null;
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
    this.draft = null;
    this.heldPads.clear();
    this.go(this.rack, place);
  }

  close(): void {
    this.active = false;
    this.picker = null;
    this.draft = null;
    this.heldPads.clear();
  }

  /** Another rack is open: nothing remembered means anything in it. */
  forget(): void {
    this.close();
    this.rack.focus.clear();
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
    const place = w.places.find((p) => p.key === key) ?? w.places[0]!;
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
      return [{ label: 'Cancel', on: true }, null, null, null, null, null, null, { label: 'Use', on: false, why: NOT_BUILT }];
    }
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

  private openPicker(side: 'to' | 'from', w: MaschineDesignWorld): void {
    const s = this.select(this.rack, w);
    if (!s.module) return;
    this.picker = {
      side,
      pinned: { place: s.place.key, id: s.module.id },
      cursor: { place: this.rack.place, focus: new Map(this.rack.focus) },
    };
  }

  button(id: number, w: MaschineDesignWorld): MaschineDesignReply {
    const key = MASCHINE_SCREEN_BUTTONS.indexOf(id);
    if (key >= 0) {
      const k = this.keys(w)[key];
      if (!k) return NOTHING;
      if (!k.on) return say(k.why ?? NOT_BUILT);
      if (this.draft) return this.draftButton(this.draft, key, w);
      if (this.picker) {
        this.picker = null;
        return NOTHING;
      }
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
          this.openPicker('from', w);
          return NOTHING;
        case 7:
          this.openPicker('to', w);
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
      return k.on ? this.draftButton(this.draft, 7, w) : say(k.why ?? NOT_BUILT);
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
        if (this.picker) return say(NOT_BUILT);
        const s = this.select(this.rack, w);
        const m = s.module;
        if (!m && !this.addWhy(s)) {
          this.openAdd(w);
          return NOTHING;
        }
        if (m?.missing) return say('Not in the rack');
        if (m?.hasOutputs) this.openPicker('to', w);
        else if (m?.hasInputs) this.openPicker('from', w);
        else return say(m ? 'No patch points' : 'No module picked');
        return NOTHING;
      }
      case MaschineButton.BROWSER: {
        if (this.picker) return NOTHING;
        const why = this.addWhy(this.select(this.rack, w));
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

  /** A pad picks; it never edits. */
  padDown(pad: number, w: MaschineDesignWorld): void {
    // With an edit open the pads are dark and do nothing: a pad must not be able
    // to move it somewhere else.
    if (pad < 0 || pad >= MASCHINE_PADS || this.draft) return;
    this.heldPads.add(pad);
    this.jump(printed(pad), w);
  }

  padUp(pad: number): void {
    this.heldPads.delete(pad);
  }

  turn(delta: number, w: MaschineDesignWorld): void {
    if (this.draft) this.draftStep(this.draft, delta, false, w);
    else this.stepModule(delta, w);
  }

  knob(slot: number, delta: number, w: MaschineDesignWorld, shift = false): void {
    if (this.draft) return this.draftKnob(this.draft, slot, delta, w, shift);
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
    const s = this.select(this.rack, w);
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
    if (!plan || plan.why) return say(plan?.why ?? NOT_BUILT);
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
    if (d.kind === 'remove' || (d.kind === 'add' && d.gap === null)) return false;
    return d.seen !== this.seen(d.place, w);
  }

  private plan(d: MaschineDesignDraft, w: MaschineDesignWorld): MaschineDesignPlan | null {
    if (d.kind === 'move') return w.plan?.({ kind: 'move', id: d.id, to: d.to }) ?? null;
    if (d.kind === 'remove') return w.plan?.({ kind: 'remove', id: d.id }) ?? null;
    const { item } = this.item(d, w);
    if (!item || item.why) return null;
    return w.plan?.({ kind: 'add', type: item.type, place: d.place, ...(d.gap === null ? {} : { gap: d.gap }) }) ?? null;
  }

  /** Why the draft cannot be done now, or null. */
  private draftWhy(d: MaschineDesignDraft, plan: MaschineDesignPlan | null, w: MaschineDesignWorld): string | null {
    if (this.stale(d, w)) return 'The lane changed';
    if (d.kind === 'add') {
      const { item } = this.item(d, w);
      if (!item) return 'Nothing to add';
      if (item.why) return item.why;
    }
    return plan ? (plan.why ?? null) : NOT_BUILT;
  }

  private draftKeys(d: MaschineDesignDraft, w: MaschineDesignWorld): Array<MaschineDesignKey | null> {
    const plan = this.plan(d, w);
    const why = this.draftWhy(d, plan, w);
    const key = (label: string): MaschineDesignKey => (why ? { label, on: false, why } : { label, on: true });
    if (d.look?.kind === 'review') return [{ label: 'Cancel', on: true }, null, null, null, null, key(CONFIRM[d.kind]), null, null];
    const go = key(!why && plan!.review.length ? 'Review' : CONFIRM[d.kind]);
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
      if (d.look && d.kind !== 'remove') d.look = null;
      else this.draft = null;
      return NOTHING;
    }
    if (d.kind === 'add' && !d.look && (key === 1 || key === 2)) {
      this.choose(d, { family: null, group: null, recent: key === 2, type: d.filter.type });
      return NOTHING;
    }
    const plan = this.plan(d, w);
    if (!plan) return NOTHING;
    if (key === 5 && !d.look) {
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
      return this.commit(d, plan, w);
    }
    if (key !== 7) return NOTHING;
    if (plan.review.length) {
      d.look = { kind: 'review', page: 0, sig: plan.sig };
      return NOTHING;
    }
    return this.commit(d, plan, w);
  }

  /** The only way an edit leaves here. */
  private commit(d: MaschineDesignDraft, plan: MaschineDesignPlan, w: MaschineDesignWorld): MaschineDesignReply {
    if (!plan.edit) return NOTHING;
    if (d.kind === 'add') {
      const { item } = this.item(d, w);
      if (item) this.recent = [item.type, ...this.recent.filter((t) => t !== item.type)].slice(0, RECENT_MAX);
    }
    this.draft = null;
    this.detail = 0;
    if (plan.focus) {
      this.go(this.rack, plan.focus.place);
      this.rack.focus.set(plan.focus.place, { id: plan.focus.id, index: 0 });
    } else this.rack.focus.delete(d.place);
    return { say: plan.done, edit: plan.edit };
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
  private lookPages(d: MaschineDesignDraft, w: MaschineDesignWorld): [MaschineDesignList[], MaschineDesignList[]] {
    const plan = this.plan(d, w);
    if (!plan || plan.why) return [[{ heading: plan?.why ?? 'Nothing to show', rows: [] }], [{ heading: '', rows: [] }]];
    const ask = d.look?.kind === 'review' && plan.review.length ? [{ heading: 'Before you do it', rows: plan.review.map((left) => ({ left })) }] : [];
    return [pagesOf(plan.now), pagesOf([...ask, ...plan.next])];
  }

  private draftScreens(d: MaschineDesignDraft, w: MaschineDesignWorld): [MaschineDesignScreen, MaschineDesignScreen] {
    const place = w.places.find((p) => p.key === d.place) ?? w.places[0]!;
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
        screen(1, 'NEXT', { left: why ?? (asks ? `Button 6: ${CONFIRM[d.kind].toLowerCase()}` : 'Nothing has changed yet') }),
      ];
    }
    if (d.kind === 'move') {
      const order = [...orderOf(place)].filter((id) => id !== d.id);
      order.splice(d.to, 0, d.id);
      const first = Math.max(0, Math.min(order.length - MASCHINE_DESIGN_ROWS, d.to - 1));
      const rows = order.slice(first, first + MASCHINE_DESIGN_ROWS).map((id, i) => {
        const m = place.modules.find((x) => x.id === id);
        const mine = id === d.id;
        return { left: `${two(first + i + 1)} ${m?.name ?? '-'}`, right: mine ? 'Moving' : (m?.tag ?? ''), picked: mine, dim: !m };
      });
      rows.reverse();
      const from = orderOf(place).indexOf(d.id);
      const changes = plan && !plan.why ? (plan.out + plan.in ? `${plan.out} out, ${plan.in} in` : 'The same ones') : 'The same ones';
      return [
        {
          ...base, title: title('MOVE', place.name), page: `${two(from + 1)} → ${two(d.to + 1)}`, keys: k0,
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
    if (d.kind !== 'add') return this.draftScreens({ ...d, look: { kind: 'review', page: 0, sig: '' } }, w);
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
        detail: { left: why ?? (plan!.review.length ? 'Something to check: Review' : place.stack ? 'Nothing is added until Add' : 'Placed, not connected') },
        knobs: ['Family', f.recent ? null : 'Group', 'A-Z', place.stack && n > 0 ? 'Gap' : null],
      },
      {
        ...base, title: title('RESULTS', f.recent ? 'RECENT' : (f.group ?? f.family ?? 'ALL')), page: items.length ? `${two(index + 1)} / ${two(items.length)}` : '',
        keys: k1, heading: item?.name ?? 'Nothing here',
        rows: items.slice(first, first + MASCHINE_DESIGN_ROWS).map((i) => ({ left: i.name, right: i.why ?? i.tag, picked: i.type === item?.type, dim: !!i.why })),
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
      const no = m.missing ? 'Missing' : side === 'to' && !m.hasInputs ? 'No inputs' : side === 'from' && !m.hasOutputs ? 'No outputs' : null;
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
      empty: this.picker || this.addWhy(s) ? 'Empty' : 'Empty · BROWSER to add',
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
      detail: { left: m?.status ?? '', right: 'Patching is not built yet' },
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

  /** Is there a module above or below the picked one, as the screen shows them? */
  tilts(w: MaschineDesignWorld): { up: boolean; down: boolean } {
    const d = this.draft;
    if (d) {
      const span = (at: number, n: number) => ({ up: at > 0, down: at < n - 1 });
      if (d.look) return span(d.look.page, Math.max(...this.lookPages(d, w).map((p) => p.length)));
      if (d.kind === 'move') {
        const n = orderOf(w.places.find((p) => p.key === d.place)!).length;
        return this.stale(d, w) ? { up: false, down: false } : { up: d.to < n - 1, down: d.to > 0 };
      }
      if (d.kind === 'add') {
        const { items, index } = this.item(d, w);
        return span(index, items.length);
      }
    }
    const s = this.select(this.cursor, w);
    const n = s.place.modules.length;
    if (s.gone) return { up: n > 0, down: n > 0 };
    const more = s.index < n - 1;
    const less = s.index > 0;
    return s.place.stack ? { up: more, down: less } : { up: less, down: more };
  }

  /** "Rack · Lane 3", for the module face and the help. */
  where(w: MaschineDesignWorld): string {
    const d = this.draft;
    if (d) {
      const place = w.places.find((p) => p.key === d.place);
      const what = d.look?.kind === 'review' ? 'Review' : d.kind === 'add' ? 'Add' : d.kind === 'move' ? 'Move' : 'Remove';
      const name = d.kind === 'add' ? this.item(d, w).item?.name : place?.modules.find((m) => m.id === d.id)?.name;
      return [what, place?.name, name].filter(Boolean).join(' · ');
    }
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
      draft: d ? (d.look?.kind ?? d.kind) : null,
      knobs: [...k0!, ...k1!],
      add: !d && !this.picker && !this.addWhy(s),
      remove: !d && !this.picker && !!s.module && !s.module.missing,
      keys: keys.map((k) => (k ? (k.on ? k.label : `${k.label}: ${k.why ?? NOT_BUILT}`) : null)),
      picked: keys.findIndex((k) => k?.picked),
      place: s.place.name,
      placeHex: s.place.colorHex,
      several: d ? tilts.up || tilts.down : s.place.modules.length > 1 || (s.gone && s.place.modules.length > 0),
      push: d
        ? d.look?.kind === 'review'
          ? 'Nothing: button 6 confirms'
          : `The same as button 8: ${keys[7]!.label}`
        : this.picker
        ? NOT_BUILT
        : s.module?.missing
          ? 'Not in the rack'
          : s.module?.hasOutputs
            ? 'Patch out: pick where it goes'
            : s.module?.hasInputs
              ? 'Patch in: pick where it comes from'
              : s.module
                ? 'No patch points on this one'
                : this.addWhy(s) ? 'Nothing here to patch' : 'Add a module',
      details: !d && !this.picker && this.detailPages(s).length > 1,
      canUndo: w.canUndo,
      canRedo: w.canRedo,
    };
  }
}

/** Where Design is, as the help pages need it (maschine-help.ts). */
export interface MaschineDesignHelpFacts {
  picker: 'to' | 'from' | null;
  /** The edit being looked at, and how. */
  draft: 'add' | 'move' | 'remove' | 'details' | 'review' | null;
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
  canUndo: boolean;
  canRedo: boolean;
}
