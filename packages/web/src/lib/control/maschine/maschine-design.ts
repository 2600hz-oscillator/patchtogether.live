// MASCHINE+ DESIGN — building the rack from the panel. PLUG-IN opens it over
// whichever performance mode you are in and closes it again. The design is
// evidence/active/2026-12-26-maschine-design-mode/ (design-mode-build-spec.md
// wins where the two files there differ).
//
// WHAT IS BUILT. The read-only half: the Rack screen (a place on the left, its
// signal path on the right), the pad map, the two pickers that Patch out and
// Patch in open, and Detail. Nothing here can change the rack. Adding, moving,
// removing and patching are on their own buttons already, dimmed, and say
// "Not built yet".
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

export interface MaschineDesignWorld {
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
}

const NOTHING: MaschineDesignReply = {};
const say = (left: string | null, right: string | null = null): MaschineDesignReply => ({ say: [left, right] });

const OTHERS: readonly MaschineDesignPlaceKey[] = ['send:1', 'send:2', 'loose'];

export class MaschineDesign {
  /** Design is on the screens. The performance mode underneath stands still. */
  active = false;
  /** The end being picked, with the other end held, or null on Rack. */
  picker: { side: 'to' | 'from'; pinned: { place: MaschineDesignPlaceKey; id: string }; cursor: Cursor } | null = null;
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
    this.heldPads.clear();
    this.go(this.rack, place);
  }

  close(): void {
    this.active = false;
    this.picker = null;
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
    if (this.picker) {
      return [{ label: 'Cancel', on: true }, null, null, null, null, null, null, { label: 'Use', on: false, why: NOT_BUILT }];
    }
    const s = this.select(this.rack, w);
    const at = this.rack.place;
    const tab = (label: string, picked: boolean): MaschineDesignKey => ({ label, on: true, picked });
    const notYet = (label: string): MaschineDesignKey => ({ label, on: false, why: NOT_BUILT });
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
      notYet('Add'),
      notYet('Move'),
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
        const { module: m } = this.select(this.rack, w);
        if (m?.missing) return say('Not in the rack');
        if (m?.hasOutputs) this.openPicker('to', w);
        else if (m?.hasInputs) this.openPicker('from', w);
        else return say(m ? 'No patch points' : NOT_BUILT);
        return NOTHING;
      }
      case MaschineButton.BROWSER:
      case MaschineButton.ERASE:
        return this.picker ? NOTHING : say(NOT_BUILT);
      default:
        return NOTHING;
    }
  }

  /** A pad picks; it never edits. */
  padDown(pad: number, w: MaschineDesignWorld): void {
    if (pad < 0 || pad >= MASCHINE_PADS) return;
    this.heldPads.add(pad);
    this.jump(printed(pad), w);
  }

  padUp(pad: number): void {
    this.heldPads.delete(pad);
  }

  turn(delta: number, w: MaschineDesignWorld): void {
    this.stepModule(delta, w);
  }

  knob(slot: number, delta: number, w: MaschineDesignWorld): void {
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

  // ── the screens ──

  screens(w: MaschineDesignWorld): [MaschineDesignScreen, MaschineDesignScreen] {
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
      empty: 'Empty',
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
    const s = this.select(this.cursor, w);
    const n = s.place.modules.length;
    if (s.gone) return { up: n > 0, down: n > 0 };
    const more = s.index < n - 1;
    const less = s.index > 0;
    return s.place.stack ? { up: more, down: less } : { up: less, down: more };
  }

  /** "Rack · Lane 3", for the module face and the help. */
  where(w: MaschineDesignWorld): string {
    const s = this.select(this.cursor, w);
    return `${this.picker ? (this.picker.side === 'to' ? 'Pick to' : 'Pick from') : 'Rack'} · ${s.place.name}`;
  }

  /** What the help has to know. */
  helpFacts(w: MaschineDesignWorld): MaschineDesignHelpFacts {
    const s = this.select(this.cursor, w);
    const keys = this.keys(w);
    return {
      picker: this.picker?.side ?? null,
      keys: keys.map((k) => (k ? (k.on ? k.label : `${k.label}: ${k.why ?? NOT_BUILT}`) : null)),
      picked: keys.findIndex((k) => k?.picked),
      place: s.place.name,
      placeHex: s.place.colorHex,
      several: s.place.modules.length > 1 || (s.gone && s.place.modules.length > 0),
      push: this.picker
        ? NOT_BUILT
        : s.module?.missing
          ? 'Not in the rack'
          : s.module?.hasOutputs
            ? 'Patch out: pick where it goes'
            : s.module?.hasInputs
              ? 'Patch in: pick where it comes from'
              : s.module
                ? 'No patch points on this one'
                : `Add: ${NOT_BUILT.toLowerCase()}`,
      details: !this.picker && this.detailPages(s).length > 1,
      canUndo: w.canUndo,
      canRedo: w.canRedo,
    };
  }
}

/** Where Design is, as the help pages need it (maschine-help.ts). */
export interface MaschineDesignHelpFacts {
  picker: 'to' | 'from' | null;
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
