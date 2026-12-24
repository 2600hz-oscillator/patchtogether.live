// MASCHINE+ MODES — what every button, pad and knob on the panel does, and
// what every light and screen shows, in the three modes the owner set out on
// 2026-12-23 (docs/maschine-modes.md has the design and the rulings).
//
//   PLAY   (the start)  the eight buttons above the screens pick a clip lane;
//                       the screens show the lane's bottom two modules, four
//                       knobs each. The pads are one of four views: PAD (launch
//                       the lane's clips), KEYBOARD, CHORDS or STEP.
//   VIDEO  (CHANNEL)    the pads launch video looks; the left screen shows the
//                       main output or one video module, the right screen its
//                       eight controls.
//   SCENE  (CHANNEL)    the pads launch scenes; the screens and knobs stay on
//                       the play-mode lane.
//   CHANNEL again goes back to PLAY. PLAY and STOP run the transport anywhere.
//
// SCENES ON A-H (owner, 2026-12-23): the eight group buttons, lower left,
// launch scenes 1-8 in every mode, the scene's video look with it, as the
// scene pads do. A row is a scene by the app's own rule (`sceneLaunchPlan`):
// a clip in any lane, or a video look.
//
// RECORD (owner, 2026-12-23; REC alone since 2026-12-24): REC records a new
// clip once through, SHIFT+REC records it as an overdub. From KEYBOARD or
// CHORDS it records the lane on the screens; from anywhere else the left screen
// says "Select a lane" and one of the eight buttons picks it. The right screen
// then shows Division, Length, Key and x2 on knobs 5-8. A SHIFT tap during a
// take switches overdub on and off; REC again ends the take.
//
// STEP EDIT: hold a step pad and knobs 5 and 6 set that note's chance and how
// often it plays (every loop, every 2nd …), as SHIFT+tap does on a Launchpad.
//
// CLIPS (owner, 2026-12-24): in PAD view SHIFT+pad opens that clip in STEP, or
// makes a new clip on a dark pad. In STEP, SHIFT+STOP asks "Delete clip?" and a
// second SHIFT+STOP deletes the clip's notes. Anywhere in play mode, SCENE+pad
// copies a clip to the app's clipboard and PATTERN+pad pastes it; while either
// is held the pads show the lane's clips.
//
// HELP (owner, 2026-12-24): hold IDEAS and both screens say what every control
// does right now (maschine-help.ts); turning the encoder pages.
//
// PURE. The caller builds a MaschineWorld from the rack, passes each panel
// input to `handle` and carries out the actions it returns, and paints the
// device from `view`. Nothing here reads the store, sends MIDI or keeps time:
// `now` is passed in.

import { MAX_CLIP_STEPS, type ClipPadState } from '$lib/audio/modules/clip-types';
import { maschineHelp, type MaschineHelpContext, type MaschineHelpPage, type MaschineHelpScreen } from './maschine-help';
import {
  MASCHINE_LED_COUNT,
  MASCHINE_LED_PAD,
  MASCHINE_PADS,
  MASCHINE_PALETTE,
  MASCHINE_PALETTE_WHITE,
  MASCHINE_SCREEN_BUTTONS,
  MaschineButton,
  MaschineLed,
  MaschineLedState,
  MaschineScreenMode,
  type MaschineLedStateValue,
  type MaschineRxEvent,
  type MaschineScreenModeValue,
  maschineLedByte,
  nearestMaschineColour,
} from './maschine-protocol';

/** How long a mode name, a range or a note stays over the screens. */
export const MASCHINE_OVERLAY_MS = 2000;
/** A second hit on the same pad within this launches now, not at the loop end. */
export const MASCHINE_DOUBLE_TAP_MS = 300;
/** How long "Delete clip?" waits for the second SHIFT+STOP. */
export const MASCHINE_CONFIRM_MS = 5000;
/** The bottom-left pad's note when the keyboard opens: C4. */
export const MASCHINE_KEYBOARD_START = 60;
/** The keyboard's lowest and highest bottom-left note (16 pads must fit). */
export const MASCHINE_KEYBOARD_LOW = 0;
export const MASCHINE_KEYBOARD_HIGH = 127 - (MASCHINE_PADS - 1);
export const MASCHINE_LANES = 8;
/** Knobs per screen in PLAY and SCENE; the page size of the 4-D encoder. */
export const MASCHINE_KNOBS_PER_SCREEN = 4;
/** Knobs on the panel; the page size in VIDEO. */
export const MASCHINE_KNOBS = 8;
/** Steps on the pads in STEP view. */
export const MASCHINE_STEPS_PER_PAGE = MASCHINE_PADS;
/** The group buttons A-H, lower left: scenes 1-8 in every mode. */
export const MASCHINE_SCENE_BUTTONS: readonly number[] = [
  MaschineButton.A, MaschineButton.B, MaschineButton.C, MaschineButton.D,
  MaschineButton.E, MaschineButton.F, MaschineButton.G, MaschineButton.H,
];
const SCENE_BUTTON_LEDS: readonly number[] = [
  MaschineLed.A, MaschineLed.B, MaschineLed.C, MaschineLed.D,
  MaschineLed.E, MaschineLed.F, MaschineLed.G, MaschineLed.H,
];

const MAJOR: readonly number[] = [0, 2, 4, 5, 7, 9, 11];

/** NI palette numbers the modes use. */
export const MaschineColour = {
  Red: 1,
  DeepOrange: 2,
  Orange: 3,
  Amber: 4,
  Yellow: 5,
  Green: 7,
  Violet: 12,
  Purple: 13,
  Lilac: 14,
  Magenta: 15,
  Pink: 16,
  Grey: 30,
  White: MASCHINE_PALETTE_WHITE,
} as const;

/** The names the help gives the step marks' colours. */
const COLOUR_NAMES: Record<number, string> = {
  [MaschineColour.Red]: 'Red',
  [MaschineColour.DeepOrange]: 'Deep orange',
  [MaschineColour.Orange]: 'Orange',
  [MaschineColour.Purple]: 'Purple',
  [MaschineColour.Magenta]: 'Magenta',
  [MaschineColour.Pink]: 'Pink',
};

export type MaschineMode = 'play' | 'video' | 'scene';
export type MaschinePlayView = 'pad' | 'keyboard' | 'chord' | 'step';

// ──────────────────────────── the world ────────────────────────────

/** One control the knobs can reach: a param of a module, in face order. */
export interface MaschineControlRef {
  paramId: string;
}

export interface MaschineModuleView {
  id: string;
  /** Upper case, as the screen title shows it. */
  title: string;
  /** Every turnable control in face order; the 4-D encoder pages through them. */
  controls: readonly MaschineControlRef[];
  /** True for a video module with a picture: the screen shows the picture. */
  picture: boolean;
}

export interface MaschineStepNote {
  step: number;
  midi: number;
  /** The chance the note plays, 0..1 (absent = 1). */
  chance?: number;
  /** True when the chance is the note's own, not the clip's default. */
  ownChance?: boolean;
  /** It plays every Nth loop (absent = 1, every loop). */
  every?: number;
}

export interface MaschineStepClip {
  /** The clip's slot in the lane. */
  slot: number;
  length: number;
  notes: ReadonlyArray<MaschineStepNote>;
  /** The step playing now, or null. */
  playhead: number | null;
}

export interface MaschineLaneWorld {
  colorHex: string;
  /** Bottom tile first. */
  modules: readonly MaschineModuleView[];
  /** The lane's first 16 clip slots, pad 0 (top left) first. */
  clips: readonly ClipPadState[];
  playing: number | null;
  queued: number | 'stop' | null;
  mono: boolean;
  /** The lane's key: pitch class 0..11 of the root, and the scale's semitones
   *  (empty = no scale set: the colours and chords use major). */
  keyRoot: number;
  keyScale: readonly number[];
  /** The clip STEP edits: the playing one, else the lane's first note clip. */
  step: MaschineStepClip | null;
}

export interface MaschineWorld {
  /** Always MASCHINE_LANES long; a rack with no clip player has empty lanes. */
  lanes: readonly MaschineLaneWorld[];
  /** 16 flags: that scene can be launched, by the app's own rule
   *  (`sceneLaunchPlan`): a clip in any lane, or a video look. */
  scenes: readonly boolean[];
  scenePlaying: number | null;
  sceneQueued: number | null;
  /** 16 flags: the video look on that pad is saved. */
  looks: readonly boolean[];
  lookPlaying: number | null;
  lookQueued: number | null;
  /** The main output first (when the rack has one), then the video modules by
   *  position. */
  videoModules: readonly MaschineModuleView[];
  running: boolean;
  /** The take this Maschine is recording, or null/absent. */
  record?: MaschineRecordWorld | null;
  /** The app's clipboard holds a clip that PATTERN+pad can paste. */
  canPaste?: boolean;
}

/** The take being recorded, as the screens show it. */
export interface MaschineRecordWorld {
  lane: number;
  slot: number;
  phase: 'armed' | 'recording' | 'overdubbing';
  overdub: boolean;
  /** The step playing now, or null. */
  step: number | null;
  length: number;
  /** Index into the clip player's rates, with its label and how many there are. */
  div: number;
  divLabel: string;
  divCount: number;
  root: number;
  /** "C maj". */
  keyLabel: string;
  /** The notes the clip sounds at the step playing now. */
  sounding: readonly number[];
}

export type MaschineRecordSetting = 'div' | 'length' | 'key' | 'double' | 'halve';
export type MaschineStepSetting = 'chance' | 'every';

// ──────────────────────────── what comes out ────────────────────────────

export type MaschineAction =
  | { kind: 'queueLane'; lane: number; slot: number | 'stop'; immediate: boolean }
  | { kind: 'launchScene'; slot: number; immediate: boolean }
  | { kind: 'stopAll' }
  | { kind: 'launchLook'; slot: number; immediate: boolean }
  | { kind: 'note'; lane: number; midi: number; velocity: number; on: boolean }
  | { kind: 'transport'; running: boolean }
  | { kind: 'turn'; moduleId: string; paramId: string; delta: number }
  | { kind: 'toggleStep'; lane: number; slot: number; step: number; midi: number }
  | { kind: 'recStart'; lane: number; slot: number; overdub: boolean }
  | { kind: 'recStop' }
  | { kind: 'recOverdub' }
  | { kind: 'recSetting'; setting: MaschineRecordSetting; delta: number }
  | { kind: 'stepSetting'; lane: number; slot: number; steps: number[]; midi: number; setting: MaschineStepSetting; delta: number }
  /** A new, empty clip in that slot (SHIFT+pad on a dark pad). */
  | { kind: 'newClip'; lane: number; slot: number }
  /** Delete the notes in that clip and keep the clip (SHIFT+STOP twice). */
  | { kind: 'emptyClip'; lane: number; slot: number }
  /** Put that clip on the app's clipboard (SCENE+pad). */
  | { kind: 'copyClip'; lane: number; slot: number }
  /** Paste the clipboard's clip into that slot (PATTERN+pad). */
  | { kind: 'pasteClip'; lane: number; slot: number };

export interface MaschineKnobTarget {
  moduleId: string;
  paramId: string;
}

export interface MaschineScreenSpec {
  mode: MaschineScreenModeValue;
  title: string;
  accentHex: string;
  /** The video module this screen streams, or null. */
  sourceId: string | null;
  overlay: { text: string; colorHex: string } | null;
  /** IDEAS is held: the help page this screen shows, drawn by the app as a
   *  picture (mode Picture). */
  help?: MaschineHelpScreen | null;
}

/** A knob the modes label themselves (record settings, the step editor),
 *  instead of a module's param. */
export interface MaschineFixedSlot {
  label: string;
  text: string;
  /** Where the value sits, 0..1. */
  frac: number;
  colorHex: string;
}

export interface MaschineDeviceView {
  screens: [MaschineScreenSpec, MaschineScreenSpec];
  /** What each of the eight knobs turns, or null. */
  knobs: Array<MaschineKnobTarget | null>;
  /** Knobs the modes label themselves; wins over `knobs` where set. */
  fixed?: Array<MaschineFixedSlot | null>;
  leds: Uint8Array;
  /** One line for the module face, e.g. "Play · Keyboard · Lane 2". */
  line: string;
}

// ──────────────────────────── helpers ────────────────────────────

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

/** "C4" for 60. */
export function maschineNoteName(midi: number): string {
  const m = Math.round(midi);
  return `${NOTE_NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
}

/** Counting from the bottom-left pad, left to right, then up: 0..15. */
export function risingIndex(pad: number): number {
  return (3 - (pad >> 2)) * 4 + (pad & 3);
}

/** The keyboard's note on `pad` with the bottom-left pad at `base`. */
export function keyboardNote(base: number, pad: number): number {
  return base + risingIndex(pad);
}

function mod12(n: number): number {
  return ((n % 12) + 12) % 12;
}

function scaleOf(lane: MaschineLaneWorld): readonly number[] {
  return lane.keyScale.length ? lane.keyScale : MAJOR;
}

/**
 * The chord on `pad`, rooted in the lane's key around `base`. The lower eight
 * pads are the key's triads from I up to the octave I, the upper eight the
 * same degrees as sevenths. A scale without seven notes builds on major.
 */
export function chordNotes(lane: MaschineLaneWorld, base: number, pad: number): number[] {
  const r = risingIndex(pad);
  const seventh = r >= 8;
  const degree = seventh ? r - 8 : r;
  const scale = scaleOf(lane).length === 7 ? scaleOf(lane) : MAJOR;
  const root = 12 * Math.floor(base / 12) + mod12(lane.keyRoot);
  const out: number[] = [];
  for (const k of seventh ? [0, 2, 4, 6] : [0, 2, 4]) {
    const i = degree + k;
    out.push(root + scale[i % 7] + 12 * Math.floor(i / 7));
  }
  return out.filter((n) => n >= 0 && n <= 127);
}

/** "I", "ii", … for a chord pad's label on the face. */
export function chordDegree(pad: number): number {
  const r = risingIndex(pad);
  return r >= 8 ? r - 8 : r;
}

function clamp(n: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, n));
}

const VIEW_NAMES: Record<MaschinePlayView, string> = {
  pad: 'Pad',
  keyboard: 'Keyboard',
  chord: 'Chords',
  step: 'Step',
};

const EMPTY_LANE: MaschineLaneWorld = {
  colorHex: '#808080',
  modules: [],
  clips: [],
  playing: null,
  queued: null,
  mono: false,
  keyRoot: 0,
  keyScale: [],
  step: null,
};

interface Overlay {
  /** Per screen: the text, or null for none. */
  text: [string | null, string | null];
  colorHex: string;
  until: number;
}

interface HeldPad {
  lane: number;
  midis: number[];
}

interface HeldStep {
  step: number;
  /** The step already had the note: let go without an edit, it comes off. */
  hadNote: boolean;
  /** A knob was turned while it was held. */
  edited: boolean;
}

/** The colour of a take: the screens' accent and the overlays. */
export const MASCHINE_RECORD_HEX = '#ff2020';
/** A chance knob detent: 5%. */
export const MASCHINE_CHANCE_STEP = 0.05;
/** "every loop", "every 2nd" … for a play-every of 1..8. */
export function everyText(n: number): string {
  if (n <= 1) return 'every loop';
  const suffix = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `every ${n}${suffix}`;
}

// ──────────────────────────── the engine ────────────────────────────

export class MaschineModes {
  mode: MaschineMode = 'play';
  padView: MaschinePlayView = 'pad';
  lane = 0;
  /** Index of the module on the left screen within the lane. */
  stack = 0;
  /** Knob page in PLAY and SCENE (four controls per screen per page). */
  page = 0;
  keyBase = MASCHINE_KEYBOARD_START;
  /** The note STEP writes. */
  stepNote = MASCHINE_KEYBOARD_START;
  stepPage = 0;
  /** Index into world.videoModules. */
  video = 0;
  videoPage = 0;
  /** REC from a view without a keyboard: waiting for a lane button. */
  picking = false;
  /** The take waiting for a lane is an overdub (SHIFT+REC). */
  private pickOverdub = false;
  /** The clip STEP edits on each lane, picked with SHIFT+pad; null = the
   *  playing clip, else the lane's first note clip. */
  private readonly editSlots: Array<number | null> = new Array(MASCHINE_LANES).fill(null);
  /** SHIFT+STOP once in STEP: the clip, until the second press must come. */
  private confirmDelete: { lane: number; slot: number; until: number } | null = null;
  private sceneDown = false;
  private patternDown = false;
  /** IDEAS is held: the screens show help. */
  private ideasDown = false;
  /** The help page, counted from the first; wraps. */
  helpPage = 0;
  private overlay: Overlay | null = null;
  private lastTap: { pad: number; at: number; mode: MaschineMode } | null = null;
  private lastSceneTap: { scene: number; at: number } | null = null;
  private readonly held = new Map<number, HeldPad>();
  private readonly heldSteps = new Map<number, HeldStep>();
  private shiftDown = false;
  /** Something else was pressed or turned while SHIFT was down: not a tap. */
  private shiftUsed = false;

  /** One panel input; returns what to do. Inputs the modes do not use (a
   *  button release, an unknown button) return nothing. */
  handle(ev: MaschineRxEvent, world: MaschineWorld, now: number): MaschineAction[] {
    if (this.shiftDown && !(ev.kind === 'button' && ev.id === MaschineButton.SHIFT)) this.shiftUsed = true;
    const press = ev.kind === 'encoder' || ev.kind === 'nav' || ((ev.kind === 'button' || ev.kind === 'pad') && ev.down);
    if (this.ideasDown) {
      // Help is up: the encoder turns its pages and nothing else acts. Let-gos
      // still count, so a note held from before ends and SHIFT comes up.
      if (ev.kind === 'nav') {
        if (ev.delta) {
          const n = this.help(world).length;
          this.helpPage = (((this.helpPage + Math.sign(ev.delta)) % n) + n) % n;
        }
        return [];
      }
      if (press) return [];
    }
    // "Delete clip?" waits for SHIFT+STOP; any other press means no.
    const yes = ev.kind === 'button' && (ev.id === MaschineButton.SHIFT || (ev.id === MaschineButton.STOP && this.shiftDown));
    if (this.confirmDelete && press && !yes) {
      this.confirmDelete = null;
    }
    switch (ev.kind) {
      case 'encoder':
        return this.knob(ev.slot, ev.delta, world);
      case 'nav':
        return this.nav(ev.delta, world, now);
      case 'button':
        return ev.down ? this.button(ev.id, world, now) : this.buttonUp(ev.id, world, now);
      case 'pad':
        return ev.down ? this.padDown(ev.pad, ev.velocity, world, now) : this.padUp(ev.pad, world);
      default:
        return [];
    }
  }

  /** Note offs for every pad still held: call before the session ends. */
  releaseAll(): MaschineAction[] {
    const out: MaschineAction[] = [];
    for (const h of this.held.values()) {
      for (const midi of h.midis) out.push({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false });
    }
    this.held.clear();
    return out;
  }

  /** The pads held right now, for tests and the face. */
  heldPads(): number[] {
    return [...this.held.keys(), ...this.heldSteps.keys()];
  }

  /** The clip STEP edits on each lane (null = the playing clip, else the
   *  first), for the world to read that clip's steps. */
  stepSlots(): ReadonlyArray<number | null> {
    return this.editSlots;
  }

  // ── inputs ──

  private knob(slot: number, delta: number, world: MaschineWorld): MaschineAction[] {
    if (!delta) return [];
    const edit = this.stepEdit(world);
    if (edit && slot >= MASCHINE_KNOBS_PER_SCREEN) {
      const setting: MaschineStepSetting | null = slot === 4 ? 'chance' : slot === 5 ? 'every' : null;
      if (!setting) return [];
      for (const h of this.heldSteps.values()) h.edited = true;
      return [{ kind: 'stepSetting', lane: this.lane, slot: edit.clip.slot, steps: edit.steps, midi: this.stepNote, setting, delta }];
    }
    if (this.recordScreen(world) && slot >= MASCHINE_KNOBS_PER_SCREEN) {
      // x2 (owner, 2026-12-23): right doubles the clip, left halves it.
      const setting: MaschineRecordSetting = (['div', 'length', 'key', delta > 0 ? 'double' : 'halve'] as const)[slot - 4]!;
      return [{ kind: 'recSetting', setting, delta }];
    }
    const t = this.knobTargets(world)[slot];
    return t && delta ? [{ kind: 'turn', moduleId: t.moduleId, paramId: t.paramId, delta }] : [];
  }

  private nav(delta: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (!delta) return [];
    if (this.mode === 'video') {
      this.setVideo(this.video + Math.sign(delta), world);
      return [];
    }
    if (this.mode !== 'play') return [];
    const lane = this.laneWorld(world);
    if (this.padView === 'keyboard' || (this.padView === 'chord' && lane.mono)) {
      this.keyBase = clamp(this.keyBase + delta, MASCHINE_KEYBOARD_LOW, MASCHINE_KEYBOARD_HIGH);
      this.flashRange(lane, now);
    } else if (this.padView === 'chord') {
      const next = this.keyBase + 12 * Math.sign(delta);
      if (next >= MASCHINE_KEYBOARD_LOW && next <= MASCHINE_KEYBOARD_HIGH) this.keyBase = next;
      this.show([null, `Chords ${maschineNoteName(12 * Math.floor(this.keyBase / 12) + mod12(lane.keyRoot))}`], lane.colorHex, now);
    } else if (this.padView === 'step') {
      this.stepNote = clamp(this.stepNote + delta, 0, 127);
      this.show([null, `Note ${maschineNoteName(this.stepNote)}`], lane.colorHex, now);
    }
    return [];
  }

  private buttonUp(id: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (id === MaschineButton.IDEAS) this.ideasDown = false;
    if (id === MaschineButton.SCENE) this.sceneDown = false;
    if (id === MaschineButton.PATTERN) this.patternDown = false;
    if (id !== MaschineButton.SHIFT) return [];
    const tap = this.shiftDown && !this.shiftUsed;
    this.shiftDown = false;
    this.shiftUsed = false;
    if (!tap || !world.record) return [];
    this.show([null, world.record.overdub ? 'Overdub off' : 'Overdub on'], MASCHINE_RECORD_HEX, now);
    return [{ kind: 'recOverdub' }];
  }

  /** REC (owner, 2026-12-24): start a take once through, or with SHIFT as an
   *  overdub; during a take, end it; while choosing a lane, give up. */
  private recButton(world: MaschineWorld, now: number, overdub: boolean): MaschineAction[] {
    if (world.record) {
      this.picking = false;
      this.show([null, 'Recording off'], MASCHINE_RECORD_HEX, now);
      return [{ kind: 'recStop' }];
    }
    if (this.picking) {
      this.picking = false;
      return [];
    }
    if (this.mode === 'play' && (this.padView === 'keyboard' || this.padView === 'chord')) {
      return this.startTake(this.lane, world, now, overdub);
    }
    this.picking = true;
    this.pickOverdub = overdub;
    return [];
  }

  /** Start a take on `lane`, in its first empty clip slot, with the pads a
   *  keyboard (CHORDS stays CHORDS). */
  private startTake(lane: number, world: MaschineWorld, now: number, overdub: boolean): MaschineAction[] {
    this.picking = false;
    const clips = world.lanes[lane]?.clips ?? [];
    let slot = -1;
    for (let i = 0; i < MASCHINE_PADS; i++) {
      if ((clips[i] ?? 'empty') === 'empty') {
        slot = i;
        break;
      }
    }
    if (slot < 0) {
      this.show(['Lane is full', null], MASCHINE_RECORD_HEX, now);
      return [];
    }
    if (lane !== this.lane) {
      this.lane = lane;
      this.stack = 0;
      this.page = 0;
      this.stepPage = 0;
    }
    this.mode = 'play';
    if (this.padView !== 'keyboard' && this.padView !== 'chord') this.padView = 'keyboard';
    this.show([overdub ? 'Overdub: play a note' : 'Play a note', null], MASCHINE_RECORD_HEX, now);
    return [{ kind: 'recStart', lane, slot, overdub }];
  }

  private button(id: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (id === MaschineButton.SHIFT) {
      this.shiftDown = true;
      this.shiftUsed = false;
      return [];
    }
    if (id === MaschineButton.IDEAS) {
      this.ideasDown = true;
      this.helpPage = 0;
      return [];
    }
    if (id === MaschineButton.SCENE) {
      this.sceneDown = true;
      return [];
    }
    if (id === MaschineButton.PATTERN) {
      this.patternDown = true;
      return [];
    }
    if (id === MaschineButton.REC) return this.recButton(world, now, this.shiftDown);
    const sceneButton = MASCHINE_SCENE_BUTTONS.indexOf(id);
    if (sceneButton >= 0) {
      const t = this.lastSceneTap;
      const double = t !== null && t.scene === sceneButton && now - t.at <= MASCHINE_DOUBLE_TAP_MS;
      this.lastSceneTap = double ? null : { scene: sceneButton, at: now };
      return this.launchScene(sceneButton, double, world);
    }
    if (id === MaschineButton.PLAY) return world.running ? [] : [{ kind: 'transport', running: true }];
    if (id === MaschineButton.STOP) {
      if (this.shiftDown && this.editing(world)) return this.deleteButton(world, now);
      return world.running ? [{ kind: 'transport', running: false }] : [];
    }
    if (id === MaschineButton.CHANNEL) {
      this.picking = false;
      this.mode = this.mode === 'play' ? 'video' : this.mode === 'video' ? 'scene' : 'play';
      this.lastTap = null;
      if (this.mode === 'video') this.setVideo(this.video, world);
      const name = this.mode === 'play' ? `Play · ${VIEW_NAMES[this.padView]}` : this.mode === 'video' ? 'Video' : 'Scenes';
      this.show([name, name], this.modeColour(world), now);
      return [];
    }
    const viewOf: Record<number, MaschinePlayView> = {
      [MaschineButton.PAD_MODE]: 'pad',
      [MaschineButton.KEYBOARD]: 'keyboard',
      [MaschineButton.CHORDS]: 'chord',
      [MaschineButton.STEP]: 'step',
    };
    if (viewOf[id]) {
      this.picking = false;
      this.heldSteps.clear();
      this.mode = 'play';
      this.padView = viewOf[id];
      this.stepPage = 0;
      const name = VIEW_NAMES[this.padView];
      this.show([name, name], this.laneWorld(world).colorHex, now);
      return [];
    }
    const laneButton = MASCHINE_SCREEN_BUTTONS.indexOf(id);
    if (laneButton >= 0) {
      if (this.picking) return this.startTake(laneButton, world, now, this.pickOverdub);
      if (this.mode === 'video' || laneButton === this.lane) return [];
      this.heldSteps.clear();
      this.lane = laneButton;
      this.stack = 0;
      this.page = 0;
      this.stepPage = 0;
      return [];
    }
    if (this.mode === 'video') return this.videoButton(id, world);
    const lane = this.laneWorld(world);
    switch (id) {
      case MaschineButton.ENCODER_RIGHT:
        this.stack = clamp(this.stack + 1, 0, Math.max(0, lane.modules.length - 2));
        this.page = clamp(this.page, 0, this.maxPage(world));
        return [];
      case MaschineButton.ENCODER_LEFT:
        this.stack = clamp(this.stack - 1, 0, Math.max(0, lane.modules.length - 2));
        this.page = clamp(this.page, 0, this.maxPage(world));
        return [];
      case MaschineButton.ENCODER_DOWN:
        this.page = clamp(this.page + 1, 0, this.maxPage(world));
        return [];
      case MaschineButton.ENCODER_UP:
        this.page = clamp(this.page - 1, 0, this.maxPage(world));
        return [];
      case MaschineButton.PUSH_ENCODER:
        if (this.mode === 'play' && this.padView === 'keyboard') {
          this.keyBase = MASCHINE_KEYBOARD_START;
          this.flashRange(lane, now);
        }
        return [];
      case MaschineButton.RIGHT:
        if (this.mode === 'play' && this.padView === 'step') this.stepPage = clamp(this.stepPage + 1, 0, this.maxStepPage(lane));
        return [];
      case MaschineButton.LEFT:
        if (this.mode === 'play' && this.padView === 'step') this.stepPage = clamp(this.stepPage - 1, 0, this.maxStepPage(lane));
        return [];
      default:
        return [];
    }
  }

  private videoButton(id: number, world: MaschineWorld): MaschineAction[] {
    switch (id) {
      case MaschineButton.ENCODER_RIGHT:
        this.setVideo(this.video + 1, world);
        return [];
      case MaschineButton.ENCODER_LEFT:
        this.setVideo(this.video - 1, world);
        return [];
      case MaschineButton.PUSH_ENCODER:
        this.setVideo(0, world);
        return [];
      case MaschineButton.ENCODER_DOWN:
        this.videoPage = clamp(this.videoPage + 1, 0, this.maxVideoPage(world));
        return [];
      case MaschineButton.ENCODER_UP:
        this.videoPage = clamp(this.videoPage - 1, 0, this.maxVideoPage(world));
        return [];
      default:
        return [];
    }
  }

  /** SHIFT+STOP in STEP: the first asks, the second deletes the clip's notes. */
  private deleteButton(world: MaschineWorld, now: number): MaschineAction[] {
    const clip = this.laneWorld(world).step!;
    const c = this.confirmDelete;
    if (c && c.lane === this.lane && c.slot === clip.slot && now <= c.until) {
      this.confirmDelete = null;
      this.show(['Notes deleted', null], MASCHINE_RECORD_HEX, now);
      return [{ kind: 'emptyClip', lane: this.lane, slot: clip.slot }];
    }
    this.confirmDelete = { lane: this.lane, slot: clip.slot, until: now + MASCHINE_CONFIRM_MS };
    return [];
  }

  /** SHIFT+pad in PAD view: open the clip in STEP, or make one on a dark pad. */
  private shiftPad(pad: number, world: MaschineWorld, now: number): MaschineAction[] {
    const lane = this.laneWorld(world);
    if ((lane.clips[pad] ?? 'empty') === 'empty') {
      this.show([null, `New clip ${pad + 1}`], lane.colorHex, now);
      return [{ kind: 'newClip', lane: this.lane, slot: pad }];
    }
    this.editSlots[this.lane] = pad;
    this.heldSteps.clear();
    this.padView = 'step';
    this.stepPage = 0;
    this.show([`Edit clip ${pad + 1}`, `Edit clip ${pad + 1}`], lane.colorHex, now);
    return [];
  }

  /** SCENE+pad copies the clip, PATTERN+pad pastes into the pad. */
  private clipboardPad(pad: number, world: MaschineWorld, now: number): MaschineAction[] {
    const lane = this.laneWorld(world);
    const n = pad + 1;
    if (this.sceneDown) {
      if ((lane.clips[pad] ?? 'empty') === 'empty') {
        this.show([null, 'No clip to copy'], lane.colorHex, now);
        return [];
      }
      this.show([null, `Copied clip ${n}`], lane.colorHex, now);
      return [{ kind: 'copyClip', lane: this.lane, slot: pad }];
    }
    if (!world.canPaste) {
      this.show([null, 'Nothing to paste'], lane.colorHex, now);
      return [];
    }
    this.show([null, `Pasted into ${n}`], lane.colorHex, now);
    return [{ kind: 'pasteClip', lane: this.lane, slot: pad }];
  }

  private padDown(pad: number, velocity: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (pad < 0 || pad >= MASCHINE_PADS) return [];
    if (this.mode === 'play') {
      if (this.sceneDown || this.patternDown) return this.clipboardPad(pad, world, now);
      if (this.shiftDown && this.padView === 'pad') return this.shiftPad(pad, world, now);
    }
    const double =
      this.lastTap !== null && this.lastTap.pad === pad && this.lastTap.mode === this.mode && now - this.lastTap.at <= MASCHINE_DOUBLE_TAP_MS;
    this.lastTap = double ? null : { pad, at: now, mode: this.mode };

    if (this.mode === 'scene') return this.launchScene(pad, double, world);
    if (this.mode === 'video') {
      return world.looks[pad] ? [{ kind: 'launchLook', slot: pad, immediate: double }] : [];
    }
    const lane = this.laneWorld(world);
    switch (this.padView) {
      case 'pad': {
        const state = lane.clips[pad] ?? 'empty';
        if (state === 'empty') return lane.playing === null && lane.queued === null ? [] : [{ kind: 'queueLane', lane: this.lane, slot: 'stop', immediate: false }];
        if (lane.playing === pad && lane.queued === null) return [];
        return [{ kind: 'queueLane', lane: this.lane, slot: pad, immediate: double }];
      }
      case 'keyboard':
      case 'chord': {
        const midis = this.padView === 'chord' && !lane.mono ? chordNotes(lane, this.keyBase, pad) : [keyboardNote(this.keyBase, pad)];
        const out = this.padUp(pad); // a pad cannot be held twice; finish the old one
        const v = clamp(Math.round(velocity), 1, 127);
        this.held.set(pad, { lane: this.lane, midis });
        for (const midi of midis) out.push({ kind: 'note', lane: this.lane, midi, velocity: v, on: true });
        return out;
      }
      case 'step': {
        // Hold to edit (the Launchpad's SHIFT+tap): an empty step takes the
        // note now, so it can be edited while held; a step that has it gives
        // it up when let go, unless a knob was turned in between.
        const clip = lane.step;
        const step = this.stepPage * MASCHINE_STEPS_PER_PAGE + pad;
        if (!clip || step >= clip.length || this.heldSteps.has(pad)) return [];
        const hadNote = clip.notes.some((n) => n.step === step && n.midi === this.stepNote);
        this.heldSteps.set(pad, { step, hadNote, edited: false });
        return hadNote ? [] : [{ kind: 'toggleStep', lane: this.lane, slot: clip.slot, step, midi: this.stepNote }];
      }
    }
  }

  /** A scene pad or A-H: launch the scene; an empty one stops every lane at
   *  the end of its clip. */
  private launchScene(slot: number, immediate: boolean, world: MaschineWorld): MaschineAction[] {
    if (!world.scenes[slot]) return [{ kind: 'stopAll' }];
    return [{ kind: 'launchScene', slot, immediate }];
  }

  private padUp(pad: number, world?: MaschineWorld): MaschineAction[] {
    const s = this.heldSteps.get(pad);
    if (s) {
      this.heldSteps.delete(pad);
      const clip = world ? this.laneWorld(world).step : null;
      if (!s.hadNote || s.edited || !clip) return [];
      return [{ kind: 'toggleStep', lane: this.lane, slot: clip.slot, step: s.step, midi: this.stepNote }];
    }
    const h = this.held.get(pad);
    if (!h) return [];
    this.held.delete(pad);
    return h.midis.map((midi) => ({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false }) as MaschineAction);
  }

  // ── state helpers ──

  private laneWorld(world: MaschineWorld): MaschineLaneWorld {
    return world.lanes[this.lane] ?? EMPTY_LANE;
  }

  /** In STEP with a clip to edit: SHIFT+STOP deletes its notes. */
  private editing(world: MaschineWorld): boolean {
    return this.mode === 'play' && this.padView === 'step' && this.laneWorld(world).step !== null;
  }

  /** "Delete clip?" is waiting, and for this clip. */
  private confirming(world: MaschineWorld, now: number): boolean {
    const c = this.confirmDelete;
    if (!c) return false;
    if (now > c.until || !this.editing(world) || c.lane !== this.lane || c.slot !== this.laneWorld(world).step?.slot) {
      this.confirmDelete = null;
      return false;
    }
    return true;
  }

  /** The right screen shows the take's settings. */
  private recordScreen(world: MaschineWorld): boolean {
    return !!world.record && this.mode !== 'video';
  }

  /** Step pads held in STEP view, with the clip they edit, or null. */
  private stepEdit(world: MaschineWorld): { clip: MaschineStepClip; steps: number[] } | null {
    if (this.mode !== 'play' || this.padView !== 'step' || this.heldSteps.size === 0) return null;
    const clip = this.laneWorld(world).step;
    if (!clip) return null;
    return { clip, steps: [...this.heldSteps.values()].map((h) => h.step).sort((a, b) => a - b) };
  }

  private setVideo(i: number, world: MaschineWorld): void {
    const next = clamp(i, 0, Math.max(0, world.videoModules.length - 1));
    if (next !== this.video) this.videoPage = 0;
    this.video = next;
    this.videoPage = clamp(this.videoPage, 0, this.maxVideoPage(world));
  }

  private screenModules(world: MaschineWorld): [MaschineModuleView | null, MaschineModuleView | null] {
    const mods = this.laneWorld(world).modules;
    const s = clamp(this.stack, 0, Math.max(0, mods.length - 2));
    return [mods[s] ?? null, mods[s + 1] ?? null];
  }

  private maxPage(world: MaschineWorld): number {
    const n = Math.max(0, ...this.screenModules(world).map((m) => m?.controls.length ?? 0));
    return Math.max(0, Math.ceil(n / MASCHINE_KNOBS_PER_SCREEN) - 1);
  }

  private maxVideoPage(world: MaschineWorld): number {
    const n = world.videoModules[this.video]?.controls.length ?? 0;
    return Math.max(0, Math.ceil(n / MASCHINE_KNOBS) - 1);
  }

  private maxStepPage(lane: MaschineLaneWorld): number {
    return lane.step ? Math.max(0, Math.ceil(lane.step.length / MASCHINE_STEPS_PER_PAGE) - 1) : 0;
  }

  private show(text: [string | null, string | null], colorHex: string, now: number): void {
    this.overlay = { text, colorHex, until: now + MASCHINE_OVERLAY_MS };
  }

  private flashRange(lane: MaschineLaneWorld, now: number): void {
    const range = `${maschineNoteName(this.keyBase)} - ${maschineNoteName(this.keyBase + MASCHINE_PADS - 1)}`;
    this.show([null, range], lane.colorHex, now);
  }

  private modeColour(world: MaschineWorld): string {
    if (this.mode === 'video') return '#a040ff';
    if (this.mode === 'scene') return '#20ff40';
    return this.laneWorld(world).colorHex;
  }

  /** What each knob turns now. */
  knobTargets(world: MaschineWorld): Array<MaschineKnobTarget | null> {
    const out = this.moduleKnobs(world);
    // Knobs 5-8 belong to the take's settings or the step editor.
    if (this.stepEdit(world) || this.recordScreen(world)) out.fill(null, MASCHINE_KNOBS_PER_SCREEN);
    return out;
  }

  private moduleKnobs(world: MaschineWorld): Array<MaschineKnobTarget | null> {
    const out: Array<MaschineKnobTarget | null> = new Array(MASCHINE_KNOBS).fill(null);
    if (this.mode === 'video') {
      const m = world.videoModules[this.video];
      if (!m) return out;
      for (let k = 0; k < MASCHINE_KNOBS; k++) {
        const c = m.controls[this.videoPage * MASCHINE_KNOBS + k];
        if (c) out[k] = { moduleId: m.id, paramId: c.paramId };
      }
      return out;
    }
    const page = clamp(this.page, 0, this.maxPage(world));
    this.screenModules(world).forEach((m, screen) => {
      if (!m) return;
      for (let k = 0; k < MASCHINE_KNOBS_PER_SCREEN; k++) {
        const c = m.controls[page * MASCHINE_KNOBS_PER_SCREEN + k];
        if (c) out[screen * MASCHINE_KNOBS_PER_SCREEN + k] = { moduleId: m.id, paramId: c.paramId };
      }
    });
    return out;
  }

  // ── the picture ──

  view(world: MaschineWorld, now: number): MaschineDeviceView {
    const lane = this.laneWorld(world);
    if (this.ideasDown) return this.helpView(world, lane);
    const screens = this.mode === 'video' ? this.videoScreens(world) : this.laneScreens(world, lane);
    const o = this.overlay && now < this.overlay.until ? this.overlay : null;
    if (!o) this.overlay = null;
    if (o) {
      o.text.forEach((text, i) => {
        if (text) screens[i].overlay = { text, colorHex: o.colorHex };
      });
    }
    const fixed: Array<MaschineFixedSlot | null> = new Array(MASCHINE_KNOBS).fill(null);
    const edit = this.stepEdit(world);
    if (edit) {
      this.stepEditScreen(edit, lane, screens[1], fixed);
    } else if (this.recordScreen(world)) {
      this.recordScreenSpec(world.record!, screens[1], fixed);
    }
    if (this.picking) {
      screens[0].overlay = { text: 'Select a lane', colorHex: MASCHINE_RECORD_HEX };
      // SHIFT+REC: say the take will be an overdub before the lane is picked.
      if (this.pickOverdub) screens[1].overlay = { text: 'Overdub', colorHex: MASCHINE_RECORD_HEX };
    }
    if (this.confirming(world, now)) {
      // The owner's warning on the left; how to say yes on the right (my choice).
      screens[0].overlay = { text: 'Delete clip?', colorHex: MASCHINE_RECORD_HEX };
      screens[1].overlay = { text: 'SHIFT+STOP to delete', colorHex: MASCHINE_RECORD_HEX };
    }
    return { screens, knobs: this.knobTargets(world), fixed, leds: this.leds(world, lane), line: this.line(world) };
  }

  /** Every help page for where the modes are now (maschine-help.ts). */
  help(world: MaschineWorld): MaschineHelpPage[] {
    const lane = this.laneWorld(world);
    const [left, right] = this.mode === 'video' ? [null, null] : this.screenModules(world);
    const laneColour = nearestMaschineColour(lane.colorHex);
    const hex = (c: number) => `#${(MASCHINE_PALETTE[c] ?? 0xffffff).toString(16).padStart(6, '0')}`;
    const mark = (c: number) => ({ hex: hex(c), name: COLOUR_NAMES[c] ?? 'Colour' });
    const rec = world.record;
    const ctx: MaschineHelpContext = {
      mode: this.mode,
      padView: this.padView,
      lane: this.lane,
      laneHex: lane.colorHex,
      lanesWithModules: Array.from({ length: MASCHINE_LANES }, (_, i) => (world.lanes[i]?.modules.length ?? 0) > 0),
      modules: [left?.title ?? null, right?.title ?? null],
      mono: lane.mono,
      keyRange: `${maschineNoteName(this.keyBase)} - ${maschineNoteName(this.keyBase + MASCHINE_PADS - 1)}`,
      chordRoot: maschineNoteName(12 * Math.floor(this.keyBase / 12) + mod12(lane.keyRoot)),
      stepNote: maschineNoteName(this.stepNote),
      stepClip: lane.step ? lane.step.slot + 1 : null,
      stepPages: !!lane.step && lane.step.length > MASCHINE_STEPS_PER_PAGE,
      stepHeld: this.stepEdit(world) !== null,
      confirmDelete: this.confirmDelete !== null,
      record: rec ? { phase: rec.phase, overdub: rec.overdub } : null,
      picking: this.picking,
      video: this.mode === 'video' ? (world.videoModules[this.video]?.title ?? null) : null,
      stepColours: {
        always: hex(laneColour),
        every: mark(everyColour(laneColour)),
        own: mark(ownChanceColour(laneColour)),
        clip: mark(clipChanceColour(laneColour)),
      },
    };
    return maschineHelp(ctx);
  }

  /** IDEAS held: both screens show the help page, as pictures the app draws. */
  private helpView(world: MaschineWorld, lane: MaschineLaneWorld): MaschineDeviceView {
    const pages = this.help(world);
    const at = clamp(this.helpPage, 0, pages.length - 1);
    const page = pages[at]!;
    const screen = (h: MaschineHelpScreen): MaschineScreenSpec => ({
      mode: MaschineScreenMode.Picture,
      title: h.title,
      accentHex: h.accentHex,
      sourceId: null,
      overlay: null,
      help: h,
    });
    return {
      screens: [screen(page.screens[0]), screen(page.screens[1])],
      knobs: this.knobTargets(world),
      fixed: new Array(MASCHINE_KNOBS).fill(null),
      leds: this.leds(world, lane),
      line: `Help ${at + 1}/${pages.length} · ${this.line(world)}`,
    };
  }

  /** The right screen during a take: where it is, and knobs 5-8. */
  private recordScreenSpec(rec: MaschineRecordWorld, screen: MaschineScreenSpec, fixed: Array<MaschineFixedSlot | null>): void {
    const where = rec.step === null ? '' : ` ${rec.step + 1}/${rec.length}`;
    screen.mode = MaschineScreenMode.Legends;
    screen.sourceId = null;
    screen.accentHex = MASCHINE_RECORD_HEX;
    // An overdub take (SHIFT+REC) says so from the start.
    const armed = where ? `ARMED${rec.overdub ? ' OVERDUB' : ''}${where}` : `${rec.overdub ? 'OVERDUB' : 'ARMED'} - PLAY A NOTE`;
    screen.title = rec.phase === 'armed' ? armed : `${rec.phase === 'overdubbing' ? 'OVERDUB' : 'REC'}${where}`;
    const red = MASCHINE_RECORD_HEX;
    fixed[4] = { label: 'Division', text: rec.divLabel, frac: rec.div / Math.max(1, rec.divCount - 1), colorHex: red };
    fixed[5] = { label: 'Length', text: `${rec.length} steps`, frac: rec.length / MAX_CLIP_STEPS, colorHex: red };
    fixed[6] = { label: 'Key', text: rec.keyLabel, frac: mod12(rec.root) / 11, colorHex: red };
    fixed[7] = { label: 'x2', text: '/2 <  > x2', frac: 0.5, colorHex: red };
  }

  /** The right screen while step pads are held: the note's chance and how
   *  often it plays, on knobs 5 and 6. */
  private stepEditScreen(
    edit: { clip: MaschineStepClip; steps: number[] },
    lane: MaschineLaneWorld,
    screen: MaschineScreenSpec,
    fixed: Array<MaschineFixedSlot | null>,
  ): void {
    const first = edit.steps[0]!;
    const note = edit.clip.notes.find((n) => n.step === first && n.midi === this.stepNote);
    const chance = note?.chance ?? 1;
    const every = note?.every ?? 1;
    screen.mode = MaschineScreenMode.Legends;
    screen.sourceId = null;
    screen.title =
      edit.steps.length === 1
        ? `STEP ${first + 1} ${maschineNoteName(this.stepNote)}`
        : `${edit.steps.length} STEPS ${maschineNoteName(this.stepNote)}`;
    fixed[4] = { label: 'Chance', text: `${Math.round(chance * 100)}%`, frac: chance, colorHex: lane.colorHex };
    fixed[5] = { label: 'Every', text: everyText(every), frac: (every - 1) / 7, colorHex: lane.colorHex };
  }

  private laneScreens(world: MaschineWorld, lane: MaschineLaneWorld): [MaschineScreenSpec, MaschineScreenSpec] {
    const laneName = `LANE ${this.lane + 1}`;
    const spec = (m: MaschineModuleView | null): MaschineScreenSpec =>
      m
        ? {
            mode: m.picture ? MaschineScreenMode.Video : MaschineScreenMode.Legends,
            title: m.title,
            accentHex: lane.colorHex,
            sourceId: m.picture ? m.id : null,
            overlay: null,
          }
        : { mode: MaschineScreenMode.Legends, title: laneName, accentHex: lane.colorHex, sourceId: null, overlay: null };
    const [l, r] = this.screenModules(world);
    return [spec(l), spec(r)];
  }

  private videoScreens(world: MaschineWorld): [MaschineScreenSpec, MaschineScreenSpec] {
    const purple = '#a040ff';
    const m = world.videoModules[this.video];
    if (!m) {
      return [
        { mode: MaschineScreenMode.Legends, title: 'NO VIDEO', accentHex: purple, sourceId: null, overlay: null },
        { mode: MaschineScreenMode.Legends8, title: 'NO VIDEO', accentHex: purple, sourceId: null, overlay: null },
      ];
    }
    const pages = this.maxVideoPage(world) + 1;
    const title = pages > 1 ? `${m.title} ${this.videoPage + 1}/${pages}` : m.title;
    return [
      { mode: MaschineScreenMode.Picture, title: m.title, accentHex: purple, sourceId: m.id, overlay: null },
      { mode: MaschineScreenMode.Legends8, title, accentHex: purple, sourceId: null, overlay: null },
    ];
  }

  private line(world: MaschineWorld): string {
    if (this.picking) return `${this.pickOverdub ? 'Overdub' : 'Record'} · Select a lane`;
    const rec = world.record
      ? ` · ${world.record.phase === 'armed' ? 'Armed' : world.record.phase === 'overdubbing' ? 'Overdub' : 'Rec'}`
      : '';
    if (this.mode === 'video') return `Video · ${titleCase(world.videoModules[this.video]?.title ?? 'no video')}${rec}`;
    if (this.mode === 'scene') return `Scenes · Lane ${this.lane + 1}${rec}`;
    const step = this.laneWorld(world).step;
    const clip = this.padView === 'step' && step ? ` · Clip ${step.slot + 1}` : '';
    return `Play · ${VIEW_NAMES[this.padView]} · Lane ${this.lane + 1}${clip}${rec}`;
  }

  private leds(world: MaschineWorld, lane: MaschineLaneWorld): Uint8Array {
    const leds = new Uint8Array(MASCHINE_LED_COUNT);
    const white = (led: number, state: MaschineLedStateValue | null) => {
      leds[led] = state === null ? 0 : maschineLedByte(MaschineColour.White, state);
    };
    const { Dim, Bright, DimFlash, BrightFlash } = MaschineLedState;

    white(MaschineLed.CHANNEL, Bright);
    white(MaschineLed.SHIFT, this.shiftDown ? Bright : Dim);
    white(MaschineLed.IDEAS, this.ideasDown ? Bright : Dim);
    if (this.mode === 'play') {
      white(MaschineLed.SCENE, this.sceneDown ? Bright : Dim);
      white(MaschineLed.PATTERN, this.patternDown ? Bright : Dim);
    }
    const rec = world.record?.phase;
    white(MaschineLed.REC, rec === 'recording' ? Bright : rec === 'overdubbing' ? BrightFlash : rec === 'armed' || this.picking ? DimFlash : Dim);
    white(MaschineLed.PLAY, world.running ? Bright : Dim);
    white(MaschineLed.STOP, this.confirmDelete ? BrightFlash : Dim);
    const views: Array<[number, MaschinePlayView]> = [
      [MaschineLed.PAD_MODE, 'pad'],
      [MaschineLed.KEYBOARD, 'keyboard'],
      [MaschineLed.CHORDS, 'chord'],
      [MaschineLed.STEP, 'step'],
    ];
    for (const [led, v] of views) white(led, this.mode === 'play' && this.padView === v ? Bright : Dim);
    if (this.picking) {
      // Choosing the lane to record: every lane button flashes.
      for (let i = 0; i < MASCHINE_LANES; i++) white(MaschineLed.BUTTON_1 + i, i === this.lane ? BrightFlash : DimFlash);
    } else if (this.mode !== 'video') {
      for (let i = 0; i < MASCHINE_LANES; i++) {
        const has = (world.lanes[i]?.modules.length ?? 0) > 0;
        white(MaschineLed.BUTTON_1 + i, i === this.lane ? Bright : has ? Dim : null);
      }
    }

    // the 4-D encoder's arrows: lit where a move would do something
    const canStack = this.mode !== 'video' && lane.modules.length > 2;
    const s = clamp(this.stack, 0, Math.max(0, lane.modules.length - 2));
    const page = this.mode === 'video' ? this.videoPage : clamp(this.page, 0, this.maxPage(world));
    const maxPage = this.mode === 'video' ? this.maxVideoPage(world) : this.maxPage(world);
    const left = this.mode === 'video' ? this.video > 0 : canStack && s > 0;
    const right = this.mode === 'video' ? this.video < world.videoModules.length - 1 : canStack && s < lane.modules.length - 2;
    white(MaschineLed.ENCODER_LEFT, left ? Dim : null);
    white(MaschineLed.ENCODER_RIGHT, right ? Dim : null);
    white(MaschineLed.ENCODER_UP, page > 0 ? Dim : null);
    white(MaschineLed.ENCODER_DOWN, page < maxPage ? Dim : null);
    if (this.mode === 'play' && this.padView === 'step') {
      white(MaschineLed.LEFT, this.stepPage > 0 ? Dim : null);
      white(MaschineLed.RIGHT, this.stepPage < this.maxStepPage(lane) ? Dim : null);
    }

    for (let i = 0; i < SCENE_BUTTON_LEDS.length; i++) leds[SCENE_BUTTON_LEDS[i]!] = sceneLed(i, world);
    for (let pad = 0; pad < MASCHINE_PADS; pad++) leds[MASCHINE_LED_PAD + pad] = this.padLed(pad, world, lane);
    return leds;
  }

  private padLed(pad: number, world: MaschineWorld, lane: MaschineLaneWorld): number {
    const { Dim, Bright, BrightFlash } = MaschineLedState;
    if (this.mode === 'scene') return sceneLed(pad, world);
    if (this.mode === 'video') {
      return played(MaschineColour.Purple, !!world.looks[pad], world.lookPlaying === pad, world.lookQueued === pad);
    }
    const laneColour = nearestMaschineColour(lane.colorHex);
    // SCENE or PATTERN held: the pads show the lane's clips, whatever the view.
    const view = this.sceneDown || this.patternDown ? 'pad' : this.padView;
    switch (view) {
      case 'pad': {
        const state = lane.clips[pad] ?? 'empty';
        if (state === 'rec-active') return maschineLedByte(MaschineColour.Red, BrightFlash);
        if (state === 'rec-armed') return maschineLedByte(MaschineColour.Red, Dim);
        return played(laneColour, state !== 'empty', state === 'playing', state === 'queued');
      }
      case 'keyboard':
      case 'chord': {
        if (this.held.has(pad)) return maschineLedByte(MaschineColour.White, Bright);
        // During a take, the notes the clip plays right now light white.
        const rec = world.record;
        if (rec && rec.lane === this.lane && rec.sounding.length) {
          const notes = this.padView === 'chord' && !lane.mono ? chordNotes(lane, this.keyBase, pad) : [keyboardNote(this.keyBase, pad)];
          if (notes.some((n) => rec.sounding.includes(n))) return maschineLedByte(MaschineColour.White, Bright);
        }
        if (this.padView === 'chord' && !lane.mono) {
          const degree = chordDegree(pad);
          if (degree === 0 || degree === 7) return maschineLedByte(MaschineColour.Red, Bright);
          return maschineLedByte(risingIndex(pad) >= 8 ? MaschineColour.Orange : MaschineColour.Yellow, Bright);
        }
        const pc = mod12(keyboardNote(this.keyBase, pad) - lane.keyRoot);
        if (pc === 0) return maschineLedByte(MaschineColour.Red, Bright);
        return maschineLedByte(MaschineColour.Yellow, scaleOf(lane).includes(pc) ? Bright : Dim);
      }
      case 'step': {
        const clip = lane.step;
        const step = this.stepPage * MASCHINE_STEPS_PER_PAGE + pad;
        if (!clip || step >= clip.length) return 0;
        if (this.heldSteps.has(pad)) return maschineLedByte(MaschineColour.White, BrightFlash);
        if (clip.playhead === step) return maschineLedByte(MaschineColour.White, Bright);
        const notes = clip.notes.filter((n) => n.step === step);
        const mine = notes.find((n) => n.midi === this.stepNote);
        const shown = mine ?? notes[0];
        if (!shown) return maschineLedByte(MaschineColour.Grey, Dim);
        return maschineLedByte(stepNoteColour(shown, laneColour), mine ? Bright : Dim);
      }
    }
  }
}

/** A launch light: off when there is nothing, dim when there is, flashing
 *  bright while it plays and dim while it waits to start. */
function played(colour: number, defined: boolean, playing: boolean, queued: boolean): number {
  if (!defined) return 0;
  const { Dim, DimFlash, BrightFlash } = MaschineLedState;
  return maschineLedByte(colour, playing ? BrightFlash : queued ? DimFlash : Dim);
}

/** Scene `slot`'s light, the same on a scene pad and on A-H. */
function sceneLed(slot: number, world: MaschineWorld): number {
  return played(MaschineColour.Green, !!world.scenes[slot], world.scenePlaying === slot, world.sceneQueued === slot);
}

/** A step note's colour, the Launchpad's language: red plays only some loops,
 *  purple has its own chance, orange follows the clip's chance; a note that
 *  always plays keeps the lane colour. Each mark takes another shade where the
 *  lane is that colour itself (owner, 2026-12-23 for orange, 2026-12-24 for red
 *  and purple). */
export function stepNoteColour(n: MaschineStepNote, laneColour: number): number {
  if ((n.every ?? 1) > 1) return everyColour(laneColour);
  if ((n.chance ?? 1) < 1) return n.ownChance ? ownChanceColour(laneColour) : clipChanceColour(laneColour);
  return laneColour;
}

/** The plays-some-loops red, or pink on a red lane (default lane 1). */
export function everyColour(laneColour: number): number {
  return laneColour === MaschineColour.Red ? MaschineColour.Pink : MaschineColour.Red;
}

/** The own-chance purple, or magenta on a purple lane (default lane 7) or
 *  the two palette shades either side of it. */
export function ownChanceColour(laneColour: number): number {
  return laneColour === MaschineColour.Violet || laneColour === MaschineColour.Purple || laneColour === MaschineColour.Lilac
    ? MaschineColour.Magenta
    : MaschineColour.Purple;
}

/** The clip-chance orange, in a shade the lane is not (owner, 2026-12-23: "a
 *  different shade of orange"): light orange, or deep orange on a lane that is
 *  itself light orange or amber. */
export function clipChanceColour(laneColour: number): number {
  return laneColour === MaschineColour.Orange || laneColour === MaschineColour.Amber ? MaschineColour.DeepOrange : MaschineColour.Orange;
}

function titleCase(s: string): string {
  return s.length ? s[0] + s.slice(1).toLowerCase() : s;
}
