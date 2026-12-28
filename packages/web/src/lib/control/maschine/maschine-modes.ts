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
// scene pads do; one with no scene does nothing (owner, 2026-12-26). A row is a
// scene by the app's own rule (`sceneLaunchPlan`): a clip in any lane, or a
// video look.
//
// RECORD (owner, 2026-12-23; REC alone since 2026-12-24): REC records a new
// clip once through, SHIFT+REC records it as an overdub. It arms the lane on
// the screens straight away, with the pads a keyboard; until the first note a
// lane button moves the take to that lane. The right screen shows Division,
// Length, Key and x2 on knobs 5-8. A SHIFT tap during a take switches overdub
// on and off; REC again ends the take.
//
// STEP EDIT: hold a step pad and knobs 5-8 set that note's chance, how often it
// plays (every loop, every 2nd …), its velocity and its length, as SHIFT+tap
// does on a Launchpad and holding a step does on a Push.
//
// CLIPS (owner, 2026-12-24, moved to SELECT in the review the owner accepted
// the same day): in play mode SELECT+pad opens that clip in STEP; on a dark pad
// it makes a new clip and opens that (2026-12-26). In STEP, SHIFT+STOP asks
// "Delete clip?" and a second SHIFT+STOP takes the clip off its pad
// (2026-12-26). SCENE+pad copies a clip to the app's
// clipboard and PATTERN+pad pastes it; DUPLICATE+pad+pad does both at once.
// While any of them is held the pads show the lane's clips.
//
// SHIFT+PAD does what Maschine prints above each pad: undo, redo, nudge,
// clear, clear auto, copy, paste, semitone and octave (MASCHINE_SHIFT_PADS).
//
// THE PRINTED BUTTONS (review, 2026-12-24): MUTE and SOLO + a lane button,
// TEMPO + turn, TAP, VOLUME + turn (the knobs show all eight lane volumes),
// FIXED VEL, RESTART, NOTE REPEAT (hold it and the pads repeat), PLAY stops
// the clock when it runs, SHIFT+CHANNEL goes back a mode, SHIFT+knob turns
// finely, and touching a knob shows its value big.
//
// LOCK (owner, 2026-12-26): for a show. Locked, nothing here can stop the music
// or change a clip: REC, TAP, TEMPO, STOP, RESTART, clip edits and the pads that
// stop say "Locked". Launching, playing, knobs, MUTE, SOLO and moving between
// lanes and modes go on. LOCK locks; SHIFT+LOCK unlocks.
//
// DESIGN (owner's request, 2026-12-26): PLUG-IN opens the rack on both screens
// over whichever mode this is, and PLUG-IN again goes back to it
// (maschine-design.ts). The clock, the scenes, MUTE, SOLO, VOLUME, TEMPO and
// REC go on working there; the pads, the knobs and the encoder are Design's.
//
// HELP (owner, 2026-12-24): hold IDEAS and both screens say what every control
// does right now (maschine-help.ts); turning the encoder pages. A quick tap
// keeps the help up until IDEAS again; while it is up a press shows what that
// control does instead of doing it, except STOP, which always stops the clock.
//
// PURE. The caller builds a MaschineWorld from the rack, passes each panel
// input to `handle` and carries out the actions it returns, and paints the
// device from `view`. Nothing here reads the store, sends MIDI or keeps time:
// `now` is passed in.

import { MAX_CLIP_STEPS, VEL_DEFAULT, type ClipPadState } from '$lib/audio/modules/clip-types';
import { DOUBLE_TAP_MS } from '$lib/control/double-tap';
import {
  HELP_PAD,
  maschineHelp,
  maschineHelpPresses,
  type MaschineHelpContext,
  type MaschineHelpPage,
  type MaschineHelpScreen,
} from './maschine-help';
import {
  MaschineDesign,
  MASCHINE_DESIGN_PADS,
  emptyMaschineDesignWorld,
  type MaschineDesignPlan,
  type MaschineDesignReply,
  type MaschineDesignScreen,
  type MaschineDesignWorld,
  type MaschineHistoryStep,
  type MaschineEditResult,
} from './maschine-design';
import {
  MASCHINE_LED_COUNT,
  MASCHINE_LED_PAD,
  MASCHINE_OVERLAY_MAX,
  MASCHINE_PADS,
  MASCHINE_PALETTE,
  MASCHINE_PALETTE_WHITE,
  MASCHINE_SCREEN_BUTTONS,
  MASCHINE_TITLE_MAX,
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
/** A second hit on the same pad within this launches now, not at the loop end:
 *  the window every controller shares. */
export const MASCHINE_DOUBLE_TAP_MS = DOUBLE_TAP_MS;
/** How long "Delete clip?" waits for the second SHIFT+STOP. */
export const MASCHINE_CONFIRM_MS = 5000;
/** IDEAS let go within this, with nothing else done: the help stays up. */
export const MASCHINE_HELP_TAP_MS = 400;
/** TAP: how many taps it takes to set a tempo (owner, 2026-12-26): two stray
 *  ones do not. */
export const MASCHINE_TAPS = 3;
/** TAP: taps further apart than this start counting again. */
export const MASCHINE_TAP_RESET_MS = 2000;
/** The tempo's range, as TIMELORDE takes it. */
export const MASCHINE_BPM_MIN = 10;
export const MASCHINE_BPM_MAX = 300;
/** FIXED VEL: every pad plays at this (100 is the voices' level from before
 *  pads had velocity). */
export const MASCHINE_FIXED_VELOCITY = 100;
/** STEP: how long the note sounds when the encoder picks it. */
export const MASCHINE_AUDITION_MS = 250;
export const MASCHINE_AUDITION_VELOCITY = 100;
/** NOTE REPEAT's rates, in beats; the encoder picks one while it is held. */
export const MASCHINE_REPEAT_RATES: ReadonlyArray<{ label: string; beats: number }> = [
  { label: '1/4', beats: 1 },
  { label: '1/8', beats: 1 / 2 },
  { label: '1/8T', beats: 1 / 3 },
  { label: '1/16', beats: 1 / 4 },
  { label: '1/16T', beats: 1 / 6 },
  { label: '1/32', beats: 1 / 8 },
];
export const MASCHINE_REPEAT_DEFAULT = 3; // 1/16
/** What the stage lock keeps from acting, whatever is held. PLAY joins them
 *  while the clock runs. */
const LOCKED_BUTTONS: readonly number[] = [
  MaschineButton.REC, MaschineButton.TAP, MaschineButton.STOP, MaschineButton.RESTART,
  // Design cannot be opened during a show.
  MaschineButton.PLUGIN, MaschineButton.BROWSER,
];

/** One of the sixteen SHIFT + pad functions. */
export interface MaschineShiftPad {
  name: string;
  /** False: printed on the panel, but not used here (owner, 2026-12-26). */
  used: boolean;
  /** It works on a clip, so only in PAD MODE and STEP (owner, 2026-12-26). */
  clip?: boolean;
  /** It deletes or replaces something: its pad lights red while SHIFT is held. */
  destroys?: boolean;
}
/** What SHIFT + pad does, by the number Maschine prints above the pad (index
 *  0 = pad 1, bottom left). */
export const MASCHINE_SHIFT_PADS: readonly MaschineShiftPad[] = [
  { name: 'Undo', used: true },
  { name: 'Redo', used: true },
  { name: 'Step undo', used: false },
  { name: 'Step redo', used: false },
  { name: 'Quantize', used: false },
  { name: 'Quantize 50%', used: false },
  { name: 'Nudge <', used: true, clip: true },
  { name: 'Nudge >', used: true, clip: true },
  { name: 'Clear', used: true, clip: true, destroys: true },
  { name: 'Clear auto', used: true, clip: true, destroys: true },
  { name: 'Copy', used: true, clip: true },
  { name: 'Paste', used: true, clip: true, destroys: true },
  { name: 'Semitone -', used: true },
  { name: 'Semitone +', used: true },
  { name: 'Octave -', used: true },
  { name: 'Octave +', used: true },
];
/** Buttons that only change what the next press does while they are held. */
const HOLD_BUTTONS: readonly number[] = [
  MaschineButton.SHIFT, MaschineButton.SCENE, MaschineButton.PATTERN, MaschineButton.SELECT,
  MaschineButton.DUPLICATE, MaschineButton.MUTE, MaschineButton.SOLO, MaschineButton.TEMPO,
  MaschineButton.VOLUME, MaschineButton.NOTE_REPEAT,
];
/** The same list, for the guide page, which holds them down for you. */
export const MASCHINE_HOLD_BUTTONS = HOLD_BUTTONS;
/** The knob touches, knob 1 first. */
const TOUCH_KNOBS: readonly number[] = [
  MaschineButton.TOUCH_KNOB_1, MaschineButton.TOUCH_KNOB_2, MaschineButton.TOUCH_KNOB_3, MaschineButton.TOUCH_KNOB_4,
  MaschineButton.TOUCH_KNOB_5, MaschineButton.TOUCH_KNOB_6, MaschineButton.TOUCH_KNOB_7, MaschineButton.TOUCH_KNOB_8,
];
/** A button's LED, where it has one: they share names. */
const BUTTON_LED = new Map<number, number>(
  Object.entries(MaschineButton)
    .filter(([name]) => name in MaschineLed)
    .map(([name, id]) => [id, MaschineLed[name as keyof typeof MaschineLed]]),
);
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
  Lime: 6,
  Green: 7,
  Cyan: 9,
  LightBlue: 10,
  Violet: 12,
  Purple: 13,
  Lilac: 14,
  Magenta: 15,
  Pink: 16,
  Grey: 30,
  White: MASCHINE_PALETTE_WHITE,
} as const;

/** The names the help gives the marks' and the keys' colours. */
const COLOUR_NAMES: Record<number, string> = {
  [MaschineColour.Red]: 'Red',
  [MaschineColour.DeepOrange]: 'Deep orange',
  [MaschineColour.Orange]: 'Orange',
  [MaschineColour.Lime]: 'Lime',
  [MaschineColour.Green]: 'Green',
  [MaschineColour.Cyan]: 'Cyan',
  [MaschineColour.LightBlue]: 'Light blue',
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
  /** 1..127 (absent = the clip player's default). */
  velocity?: number;
  /** Steps it lasts (absent = 1). */
  length?: number;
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
  /** Its mixer channel's MUTE and SOLO. */
  muted?: boolean;
  soloed?: boolean;
  /** Muted in the clip player, which only the screen sets. */
  clipMuted?: boolean;
  /** The lane's volume on the mixer, for VOLUME, or null with no mixer. */
  volume?: MaschineKnobTarget | null;
}

export interface MaschineWorld {
  /** Always MASCHINE_LANES long; a rack with no clip player has empty lanes. */
  lanes: readonly MaschineLaneWorld[];
  /** 16 flags: that scene can be launched, by the app's own rule
   *  (`sceneLaunchPlan`): a clip in any lane, or a video look. */
  scenes: readonly boolean[];
  scenePlaying: number | null;
  sceneQueued: number | null;
  /** Every playing lane waits to stop (a stop-all): the playing scene flashes. */
  stopping?: boolean;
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
  /** What is on the clipboard, for PATTERN to say; lane and slot are where it
   *  was copied from (null when not known). */
  clipboard?: { lane: number | null; slot: number | null; steps: number; notes: number; audio: boolean } | null;
  /** The clock's tempo, or null with no transport. */
  bpm?: number | null;
  /** The clip player's undo has something to undo, or to redo. */
  canUndo?: boolean;
  canRedo?: boolean;
  /** The rack for Design's screens; only read while Design is open. */
  design?: () => MaschineDesignWorld;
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
export type MaschineStepSetting = 'chance' | 'every' | 'velocity' | 'length';

// ──────────────────────────── what comes out ────────────────────────────

export type MaschineAction =
  | { kind: 'queueLane'; lane: number; slot: number | 'stop'; immediate: boolean }
  | { kind: 'launchScene'; slot: number; immediate: boolean }
  | { kind: 'stopAll' }
  | { kind: 'launchLook'; slot: number; immediate: boolean }
  | { kind: 'note'; lane: number; midi: number; velocity: number; on: boolean }
  | { kind: 'transport'; running: boolean }
  /** `fine`: SHIFT is held, a smaller step. */
  | { kind: 'turn'; moduleId: string; paramId: string; delta: number; fine?: boolean }
  | { kind: 'toggleStep'; lane: number; slot: number; step: number; midi: number }
  | { kind: 'recStart'; lane: number; slot: number; overdub: boolean }
  | { kind: 'recStop' }
  | { kind: 'recOverdub' }
  | { kind: 'recSetting'; setting: MaschineRecordSetting; delta: number }
  | { kind: 'stepSetting'; lane: number; slot: number; steps: number[]; midi: number; setting: MaschineStepSetting; delta: number }
  /** A new, empty clip in that slot (SHIFT+pad on a dark pad). */
  | { kind: 'newClip'; lane: number; slot: number }
  /** Take that clip off its pad (SHIFT+STOP twice). */
  | { kind: 'deleteClip'; lane: number; slot: number }
  /** Delete the notes in that clip and keep the clip (SHIFT+pad 9). */
  | { kind: 'emptyClip'; lane: number; slot: number }
  /** Put that clip on the app's clipboard (SCENE+pad). */
  | { kind: 'copyClip'; lane: number; slot: number }
  /** Paste the clipboard's clip into that slot (PATTERN+pad). */
  | { kind: 'pasteClip'; lane: number; slot: number }
  /** The clip player's undo and redo (SHIFT+pad 1 and 2). */
  | { kind: 'undo' }
  | { kind: 'redo' }
  /** The app's own undo and redo, Cmd-Z's (Design's SHIFT+pad 1 and 2). */
  | ({ kind: 'rackUndo' } & Partial<Pick<MaschineHistoryStep, 'step' | 'words'>>)
  /** Make an edit Design has shown. The answer goes back to `answered`, and only
   *  then does the panel say it is done. */
  | { kind: 'rackEdit'; plan: MaschineDesignPlan }
  | ({ kind: 'rackRedo' } & Partial<Pick<MaschineHistoryStep, 'step' | 'words'>>)
  /** Move every note in the clip a step earlier or later (SHIFT+pad 7, 8). */
  | { kind: 'nudgeNotes'; lane: number; slot: number; delta: number }
  /** Delete the clip's automation, keep its notes (SHIFT+pad 10). */
  | { kind: 'clearAuto'; lane: number; slot: number }
  /** An armed take, before its first note, moves to another lane. */
  | { kind: 'recMove'; lane: number; slot: number }
  /** Turn the lane's mixer channel MUTE over. */
  | { kind: 'muteLane'; lane: number }
  /** SOLO that lane's mixer channel and no other, or none (null). */
  | { kind: 'soloLane'; lane: number | null }
  | { kind: 'tempo'; bpm: number }
  /** Every lane back to the start of its clip (RESTART). */
  | { kind: 'restart' };

export interface MaschineKnobTarget {
  moduleId: string;
  paramId: string;
  /** The legend's label, where the control's own would not say enough. */
  label?: string;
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
  /** Design is open: what this screen shows, drawn by the app as a picture. */
  design?: MaschineDesignScreen | null;
  /** A knob over this screen is touched: the overlay shows its label and
   *  value, which the surface fills in. */
  touched?: number | null;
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
  velocity: number;
  /** The notes are sounding now (NOTE REPEAT lets them go between hits). */
  sounding: boolean;
  /** NOTE REPEAT: when the next hit is due and when this one lets go. */
  nextAt: number | null;
  offAt: number | null;
}

interface HeldStep {
  step: number;
  /** The step already had the note: let go without an edit, it comes off. */
  hadNote: boolean;
  /** A knob was turned while it was held. */
  edited: boolean;
}

/** While the help is up: the line the last press is on, or what to say. */
interface HelpFocus {
  at?: { page: number; screen: 0 | 1; line?: number; above?: number };
  /** Said across the top. */
  note?: string;
}

/** The colour of a take: the screens' accent and the overlays. */
export const MASCHINE_RECORD_HEX = '#ff2020';
/** Scene mode: its name and the screens' titles. */
/** As much of a message as the device prints. */
const short = (t: string) => t.replace(/[^\x20-\x7e]/g, '?').slice(0, MASCHINE_OVERLAY_MAX).trimEnd();

const SCENE_HEX = '#20ff40';
/** A chance knob detent: 5%. */
export const MASCHINE_CHANCE_STEP = 0.05;
/** "every loop", "every 2nd" … for a play-every of 1..8. */
export function everyText(n: number): string {
  if (n <= 1) return 'every loop';
  const suffix = n === 2 ? 'nd' : n === 3 ? 'rd' : 'th';
  return `every ${n}${suffix}`;
}

/** "120" or "120.5". */
export function bpmText(bpm: number): string {
  const r = Math.round(bpm * 10) / 10;
  return Number.isInteger(r) ? String(r) : r.toFixed(1);
}

/** A press as the panel prints it, for "… does nothing here". */
function pressName(chord: readonly number[]): string {
  return chord
    .map((id) => {
      if (id === HELP_PAD) return 'That pad';
      const name = Object.entries(MaschineButton).find(([, v]) => v === id)?.[0] ?? 'That button';
      return name.replace(/_/g, ' ');
    })
    .join(' + ');
}

function firstEmpty(clips: readonly ClipPadState[] | undefined): number {
  for (let i = 0; i < MASCHINE_PADS; i++) if ((clips?.[i] ?? 'empty') === 'empty') return i;
  return -1;
}

// ──────────────────────────── the engine ────────────────────────────

/** The actions the rack answers. */
export type MaschineDesignAction = Extract<MaschineAction, { kind: 'rackEdit' | 'rackUndo' | 'rackRedo' }>;

/** Is the device showing exactly this on its screens? Null is not a Design screen. */
export type MaschineOnScreen = (screens: ReadonlyArray<MaschineDesignScreen | null>) => boolean;

/** Is the lane heard in the master? By its mixer channel's mute and the
 *  mixer's solos, and by the clip player's own lane mute. */
function heard(world: MaschineWorld, lane: number): boolean {
  const l = world.lanes[lane];
  return !l?.clipMuted && !l?.muted && (!!l?.soloed || !world.lanes.some((o) => o.soloed));
}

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
  /** FIXED VEL: every pad plays at MASCHINE_FIXED_VELOCITY. */
  fixedVelocity = false;
  /** NOTE REPEAT's rate: an index into MASCHINE_REPEAT_RATES. */
  repeatRate = MASCHINE_REPEAT_DEFAULT;
  /** The help page, counted from the first; wraps. */
  helpPage = 0;
  /** The clip STEP edits on each lane, picked with SELECT+pad; null = the
   *  playing clip, else the lane's first note clip. Forgotten on leaving STEP,
   *  so SHIFT+pad never works on a clip picked long ago. */
  private readonly editSlots: Array<number | null> = new Array(MASCHINE_LANES).fill(null);
  /** SHIFT+STOP once in STEP: the clip, until the second press must come. */
  /** The step of the app's undo that Design has asked about. */
  private undoAsked: { step: object; until: number } | null = null;
  private confirmDelete: { lane: number; slot: number; until: number } | null = null;
  /** The HOLD_BUTTONS held down now. */
  private readonly holding = new Set<number>();
  /** DUPLICATE is held and a clip was picked: it goes to the next pad. */
  private dupSource: { lane: number; slot: number } | null = null;
  /** IDEAS is held down. */
  private ideasDown = false;
  private ideasAt = 0;
  /** Something was pressed while IDEAS was held: letting go closes the help. */
  private ideasUsed = false;
  /** IDEAS was tapped: the help stays up until IDEAS again. */
  private helpLatched = false;
  private helpFocus: HelpFocus | null = null;
  /** TAP: when the taps came. */
  private taps: number[] = [];
  /** The stage lock is on. */
  private locked = false;
  /** The knob being touched (0..7), or null. */
  private touched: number | null = null;
  /** STEP: the note the encoder just played, until it lets go. */
  private audition: { lane: number; midi: number; offAt: number } | null = null;
  private overlay: Overlay | null = null;
  private lastTap: { pad: number; at: number; mode: MaschineMode } | null = null;
  private lastSceneTap: { scene: number; at: number } | null = null;
  private readonly held = new Map<number, HeldPad>();
  private readonly heldSteps = new Map<number, HeldStep>();
  /** Something else was pressed or turned while SHIFT was down: not a tap. */
  private shiftUsed = false;
  /** Design, over the mode; the fields above stand still while it is open. */
  readonly design = new MaschineDesign();
  private onScreen: MaschineOnScreen | null = null;
  /** The device showed the Design screens as they are, when last asked. */
  private drawn = true;

  private designWorld(world: MaschineWorld): MaschineDesignWorld {
    return world.design?.() ?? emptyMaschineDesignWorld(Array.from({ length: MASCHINE_LANES }, (_, i) => world.lanes[i]?.colorHex ?? EMPTY_LANE.colorHex));
  }

  private get shiftDown(): boolean {
    return this.holding.has(MaschineButton.SHIFT);
  }

  private get sceneDown(): boolean {
    return this.holding.has(MaschineButton.SCENE);
  }

  private get patternDown(): boolean {
    return this.holding.has(MaschineButton.PATTERN);
  }

  /** The help is on the screens. */
  get helpUp(): boolean {
    return this.ideasDown || this.helpLatched;
  }

  /** One panel input; returns what to do. Inputs the modes do not use (a
   *  button release, an unknown button) return nothing. */
  handle(ev: MaschineRxEvent, world: MaschineWorld, now: number): MaschineAction[] {
    if (ev.kind === 'button') {
      // Touching a knob shows it big; it is not a press. With SHIFT held it is
      // the start of a fine turn, so SHIFT is not a tap.
      const k = TOUCH_KNOBS.indexOf(ev.id);
      if (k >= 0 || ev.id === MaschineButton.TOUCH_ENCODER) {
        if (this.shiftDown) this.shiftUsed = true;
        if (k >= 0 && ev.down) this.touched = k;
        else if (k >= 0 && this.touched === k) this.touched = null;
        return [];
      }
      if (ev.id === MaschineButton.IDEAS) return this.ideasButton(ev.down, now);
    }
    if (this.shiftDown && !(ev.kind === 'button' && ev.id === MaschineButton.SHIFT)) this.shiftUsed = true;
    const press = ev.kind === 'encoder' || ev.kind === 'nav' || ((ev.kind === 'button' || ev.kind === 'pad') && ev.down);
    if (this.helpUp && press) {
      // Help is up: the encoder turns its pages, and a press shows what it
      // does instead of doing it. Let-gos still count below, so a note held
      // from before ends and SHIFT comes up.
      this.ideasUsed = true;
      const out = this.helpPress(ev, world);
      // STOP always acts, or a player reading the help could not stop the clock
      // (locked, it does not act anywhere).
      if (!this.locked && ev.kind === 'button' && ev.id === MaschineButton.STOP && world.running) out.push({ kind: 'transport', running: false });
      return out;
    }
    // "Delete clip?" waits for SHIFT+STOP; any other press means no.
    const yes = ev.kind === 'button' && (ev.id === MaschineButton.SHIFT || (ev.id === MaschineButton.STOP && this.shiftDown));
    if (this.confirmDelete && press && !yes) {
      this.confirmDelete = null;
    }
    if (ev.kind === 'button' && ev.id === MaschineButton.LOCK) return ev.down ? this.lockButton(now) : [];
    if (this.locked && press && this.lockStops(ev, world)) return this.sayLocked(now);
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

  /** Something is due on the clock: `tick` has work. */
  get timed(): boolean {
    return this.audition !== null || (this.repeating() && this.held.size > 0);
  }

  /** Once per refresh tick: NOTE REPEAT's hits, and the end of a STEP note
   *  the encoder played. */
  tick(world: MaschineWorld, now: number): MaschineAction[] {
    const out: MaschineAction[] = [];
    const a = this.audition;
    if (a && now >= a.offAt) {
      this.audition = null;
      out.push({ kind: 'note', lane: a.lane, midi: a.midi, velocity: 0, on: false });
    }
    if (!this.repeating()) return out;
    const every = this.repeatMs(world);
    for (const h of this.held.values()) {
      if (h.nextAt === null) continue;
      if (h.sounding && h.offAt !== null && now >= h.offAt) {
        for (const midi of h.midis) out.push({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false });
        h.sounding = false;
        h.offAt = null;
      }
      if (now >= h.nextAt) {
        if (h.sounding) for (const midi of h.midis) out.push({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false });
        for (const midi of h.midis) out.push({ kind: 'note', lane: h.lane, midi, velocity: h.velocity, on: true });
        h.sounding = true;
        const at = h.nextAt;
        h.nextAt = at + every > now ? at + every : now + every;
        h.offAt = at + every / 2 > now ? at + every / 2 : now + every / 2;
      }
    }
    return out;
  }

  /** Note offs for every pad still held: call before the session ends. */
  releaseAll(): MaschineAction[] {
    const out = this.releaseNotes();
    this.holding.clear();
    this.dupSource = null;
    this.touched = null;
    return out;
  }

  /** Let go of every note the pads and STEP are sounding. The pads' own let-gos,
   *  when they come, then do nothing. */
  private releaseNotes(): MaschineAction[] {
    const out: MaschineAction[] = [];
    for (const h of this.held.values()) {
      if (!h.sounding) continue;
      for (const midi of h.midis) out.push({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false });
    }
    if (this.audition) out.push({ kind: 'note', lane: this.audition.lane, midi: this.audition.midi, velocity: 0, on: false });
    this.audition = null;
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

  // ── Design ──

  /** PLUG-IN: open Design where the player is. A take keeps the pads until it
   *  ends, so Design waits for it and never stops it. */
  private openDesign(world: MaschineWorld, now: number): MaschineAction[] {
    if (world.record) {
      this.show(['Finish take first', null], MASCHINE_RECORD_HEX, now);
      return [];
    }
    const out = this.releaseNotes();
    this.heldSteps.clear();
    this.dupSource = null;
    this.confirmDelete = null;
    this.lastTap = null;
    this.overlay = null;
    this.design.open(
      this.mode === 'video'
        ? { videoId: world.videoModules[this.video]?.id ?? null }
        : { lane: this.lane, moduleId: this.screenModules(world)[0]?.id ?? null },
      this.designWorld(world),
    );
    return out;
  }

  /** Close Design. `carry`: a lane picked there becomes the lane played, and a
   *  video module picked there the one on the screens, in the modes that have
   *  one. */
  private closeDesign(world: MaschineWorld | null, carry: boolean): void {
    if (!this.design.active) return;
    if (carry && world) {
      const at = this.design.at(this.designWorld(world));
      if (this.mode !== 'video' && at.lane !== null) this.toLane(at.lane);
      const v = this.mode === 'video' ? world.videoModules.findIndex((m) => m.id === at.moduleId) : -1;
      if (v >= 0) this.setVideo(v, world);
    }
    this.design.close();
  }

  /** The device was lost, or another rack opened: Design goes, and the panel is
   *  back in the view Design was opened from. */
  dropDesign(): void {
    this.closeDesign(null, false);
  }

  private reply(r: MaschineDesignReply, now: number): MaschineAction[] {
    if (r.say) this.show(r.say, '#ffffff', now);
    return r.edit ? [{ kind: 'rackEdit', plan: r.edit }] : [];
  }

  /** What came of a `rackEdit`, a `rackUndo` or a `rackRedo`. */
  answered(a: MaschineDesignAction, r: MaschineEditResult, world: MaschineWorld, now: number): void {
    if (a.kind === 'rackEdit') {
      if (this.design.active) this.reply(this.design.answered(a.plan, r, this.designWorld(world)), now);
      return;
    }
    const [name, done] = a.kind === 'rackUndo' ? ['Undo', 'Undone'] : ['Redo', 'Redone'];
    if (!r.ok) this.show([name!, r.why], '#ffffff', now);
    else this.show([done!, a.words ? short(a.words[0]!.toUpperCase() + a.words.slice(1)) : null], '#ffffff', now);
  }

  /** SHIFT + pad in Design: 1 and 2 are the app's undo and redo, of the step the
   *  screens name. One that was not made in Design takes a second press. */
  private designShiftPad(pad: number, world: MaschineWorld, now: number): MaschineAction[] {
    const n = risingIndex(pad);
    const f = MASCHINE_SHIFT_PADS[n]!;
    const w = this.designWorld(world);
    if (n > 1) return this.reply({ say: [f.name, 'Not used here'] }, now);
    // An edit is open: this drops it, and the rack is left alone.
    if (this.design.cancelDraft()) return this.reply({ say: ['Preview cancelled', null] }, now);
    const next = n === 0 ? w.undo : w.redo;
    const verb = f.name.toLowerCase();
    if (!next) return this.reply({ say: [f.name, `Nothing to ${verb}`] }, now);
    const asked = this.undoAsked?.step === next.step && now < this.undoAsked.until;
    this.undoAsked = null;
    if (!next.here && !asked) {
      this.undoAsked = { step: next.step, until: now + MASCHINE_CONFIRM_MS };
      return this.reply({ say: [short(`${f.name} ${next.words}`), `Press again to ${verb}`] }, now);
    }
    return [{ kind: n === 0 ? 'rackUndo' : 'rackRedo', step: next.step, words: next.words }];
  }

  // ── the stage lock ──

  /** LOCK locks. Only SHIFT+LOCK unlocks, so a stray press cannot. */
  private lockButton(now: number): MaschineAction[] {
    if (this.locked && this.shiftDown) {
      this.locked = false;
      this.show(['Unlocked', null], '#ffffff', now);
      return [];
    }
    this.locked = true;
    // Nothing half done is left to finish.
    this.heldSteps.clear();
    this.confirmDelete = null;
    this.dupSource = null;
    this.dropDesign();
    return this.sayLocked(now);
  }

  private sayLocked(now: number): [] {
    this.show(['Locked', 'SHIFT+LOCK: unlock'], '#ffffff', now);
    return [];
  }

  /** Would this press stop the music, change the tempo or change a clip? The
   *  pads that stop a lane or everything are caught where they stop it, so a
   *  double tap on the playing pad still launches. */
  private lockStops(ev: MaschineRxEvent, world: MaschineWorld): boolean {
    switch (ev.kind) {
      case 'encoder':
        // The take's Division, Length, Key and x2.
        return ev.slot >= MASCHINE_KNOBS_PER_SCREEN && !this.holding.has(MaschineButton.VOLUME) && this.recordScreen(world);
      case 'nav':
        return this.holding.has(MaschineButton.TEMPO);
      case 'button':
        return LOCKED_BUTTONS.includes(ev.id) || (ev.id === MaschineButton.PLAY && world.running);
      case 'pad': {
        // Semitone and Octave move the keys; the other SHIFT pads edit clips.
        if (this.shiftDown) return risingIndex(ev.pad) < 12;
        if (this.mode !== 'play') return false;
        if (this.holding.has(MaschineButton.DUPLICATE)) return true;
        const lane = this.laneWorld(world);
        if (this.holding.has(MaschineButton.SELECT)) return (lane.clips[ev.pad] ?? 'empty') === 'empty';
        if (this.sceneDown || this.patternDown) return true;
        return this.padView === 'step' && !!lane.step && this.stepPage * MASCHINE_STEPS_PER_PAGE + ev.pad < lane.step.length;
      }
      default:
        return false;
    }
  }

  // ── inputs ──

  private ideasButton(down: boolean, now: number): MaschineAction[] {
    if (down) {
      if (this.helpLatched) {
        // The help was kept up: IDEAS again puts it away.
        this.helpLatched = false;
        this.helpFocus = null;
        return [];
      }
      this.ideasDown = true;
      this.ideasAt = now;
      this.ideasUsed = false;
      this.helpPage = 0;
      this.helpFocus = null;
      return [];
    }
    if (!this.ideasDown) return [];
    this.ideasDown = false;
    if (!this.ideasUsed && now - this.ideasAt < MASCHINE_HELP_TAP_MS) this.helpLatched = true;
    else this.helpFocus = null;
    return [];
  }

  /** A press while the help is up. */
  private helpPress(ev: MaschineRxEvent, world: MaschineWorld): MaschineAction[] {
    if (ev.kind === 'nav') {
      if (ev.delta) {
        const n = this.help(world).length;
        this.helpPage = (((this.helpPage + Math.sign(ev.delta)) % n) + n) % n;
        this.helpFocus = null;
      }
      return [];
    }
    if (ev.kind === 'button' && HOLD_BUTTONS.includes(ev.id)) {
      // Held for the next press, which the help then looks up with it.
      this.holding.add(ev.id);
      if (ev.id === MaschineButton.SHIFT) this.shiftUsed = true;
      return [];
    }
    if (ev.kind === 'pad') {
      this.lookUp(HELP_PAD, world);
      // SHIFT held: that pad's own function, not only the line for all sixteen.
      if (this.shiftDown) this.helpFocus = { ...this.helpFocus, note: this.shiftPadName(ev.pad, world) };
      else if (this.design.active) {
        const n = risingIndex(ev.pad);
        this.helpFocus = { ...this.helpFocus, note: `Pad ${n + 1}: ${this.design.padMeans(n)}` };
      }
    } else if (ev.kind === 'button') this.lookUp(ev.id, world);
    return [];
  }

  /** "SHIFT + pad 9: Clear", and whether it does anything here. */
  private shiftPadName(pad: number, world: MaschineWorld): string {
    const n = risingIndex(pad);
    const f = MASCHINE_SHIFT_PADS[n]!;
    if (this.design.active) return `SHIFT + pad ${n + 1}: ${n < 2 ? f.name : 'Not used here'}`;
    // Pads 13-16 move keys, chords or STEP's note; chords move by octaves only.
    const chords = this.padView === 'chord' && !this.laneWorld(world).mono;
    const moves = this.mode === 'play' && this.padView !== 'pad' && !(chords && n < 14);
    const here = f.used && (!f.clip || this.clipEditView()) && (n < 12 || moves);
    const no = this.locked && n < 12 ? ' (locked)' : here ? '' : ' (not used here)';
    return `SHIFT + pad ${n + 1}: ${f.name}${no}`;
  }

  /** Show the help line for `last`, pressed with what is held: its page, lit. */
  private lookUp(last: number, world: MaschineWorld): void {
    const pages = this.help(world);
    const mods = HOLD_BUTTONS.filter((b) => this.holding.has(b));
    const chords = [...mods.map((m) => [m, last]), [last]];
    const same = (a: readonly number[], b: readonly number[]) => a.length === b.length && a.every((id, i) => id === b[i]);
    for (const chord of chords) {
      for (let p = 0; p < pages.length; p++) {
        for (const screen of [0, 1] as const) {
          const s = pages[p]!.screens[screen];
          const line = s.lines.findIndex((l) => l.press?.some((c) => same(c, chord)));
          if (line >= 0) {
            this.helpPage = p;
            this.helpFocus = { at: { page: p, screen, line } };
            return;
          }
          const above = chord.length === 1 ? s.above.findIndex((a, k) => a !== null && MASCHINE_SCREEN_BUTTONS[screen * 4 + k] === last) : -1;
          if (above >= 0) {
            this.helpPage = p;
            this.helpFocus = { at: { page: p, screen, above } };
            return;
          }
        }
      }
    }
    this.helpFocus = { note: `${pressName(chords[0]!)} does nothing here` };
  }

  private knob(slot: number, delta: number, world: MaschineWorld): MaschineAction[] {
    if (!delta) return [];
    const volume = this.holding.has(MaschineButton.VOLUME);
    if (this.design.active && !volume) {
      this.design.knob(slot, delta, this.designWorld(world), this.shiftDown);
      return [];
    }
    const edit = volume ? null : this.stepEdit(world);
    if (edit && slot >= MASCHINE_KNOBS_PER_SCREEN) {
      const setting = (['chance', 'every', 'velocity', 'length'] as const)[slot - MASCHINE_KNOBS_PER_SCREEN]!;
      for (const h of this.heldSteps.values()) h.edited = true;
      return [{ kind: 'stepSetting', lane: this.lane, slot: edit.clip.slot, steps: edit.steps, midi: this.stepNote, setting, delta }];
    }
    if (!volume && this.recordScreen(world) && slot >= MASCHINE_KNOBS_PER_SCREEN) {
      // x2 (owner, 2026-12-23): right doubles the clip, left halves it.
      const setting: MaschineRecordSetting = (['div', 'length', 'key', delta > 0 ? 'double' : 'halve'] as const)[slot - 4]!;
      return [{ kind: 'recSetting', setting, delta }];
    }
    const t = this.knobTargets(world)[slot];
    return t ? [this.turn(t, delta)] : [];
  }

  /** A knob turn; with SHIFT held, a fine one. */
  private turn(t: MaschineKnobTarget, delta: number): MaschineAction {
    return { kind: 'turn', moduleId: t.moduleId, paramId: t.paramId, delta, ...(this.shiftDown ? { fine: true } : {}) };
  }

  private nav(delta: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (!delta) return [];
    if (this.holding.has(MaschineButton.TEMPO)) return this.nudgeTempo(delta, world, now);
    if (this.holding.has(MaschineButton.VOLUME)) {
      const t = this.laneWorld(world).volume;
      return t ? [this.turn(t, delta)] : [];
    }
    if (this.design.active) {
      this.design.turn(delta, this.designWorld(world));
      return [];
    }
    if (this.holding.has(MaschineButton.NOTE_REPEAT) && this.repeatView()) {
      this.repeatRate = clamp(this.repeatRate + delta, 0, MASCHINE_REPEAT_RATES.length - 1);
      this.show([null, `Repeat ${MASCHINE_REPEAT_RATES[this.repeatRate]!.label}`], this.laneWorld(world).colorHex, now);
      return [];
    }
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
      return this.auditionStep(world, now);
    }
    return [];
  }

  /** STEP: the encoder picked a note; play it briefly, so it can be heard. */
  private auditionStep(world: MaschineWorld, now: number): MaschineAction[] {
    const out: MaschineAction[] = [];
    const a = this.audition;
    if (a) out.push({ kind: 'note', lane: a.lane, midi: a.midi, velocity: 0, on: false });
    this.audition = null;
    // During a take every note is recorded: stay quiet.
    if (world.record) return out;
    this.audition = { lane: this.lane, midi: this.stepNote, offAt: now + MASCHINE_AUDITION_MS };
    out.push({ kind: 'note', lane: this.lane, midi: this.stepNote, velocity: MASCHINE_AUDITION_VELOCITY, on: true });
    return out;
  }

  /** TEMPO + turn: a beat a minute a click, a tenth with SHIFT. */
  private nudgeTempo(delta: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (world.bpm === null || world.bpm === undefined) {
      this.show(['No clock', null], this.modeColour(world), now);
      return [];
    }
    const bpm = Math.round(clamp(world.bpm + delta * (this.shiftDown ? 0.1 : 1), MASCHINE_BPM_MIN, MASCHINE_BPM_MAX) * 10) / 10;
    return bpm === world.bpm ? [] : [{ kind: 'tempo', bpm }];
  }

  /** TAP: three taps or more set the tempo from how far apart they came. */
  private tap(world: MaschineWorld, now: number): MaschineAction[] {
    const last = this.taps[this.taps.length - 1];
    if (last !== undefined && now - last > MASCHINE_TAP_RESET_MS) this.taps = [];
    this.taps.push(now);
    if (this.taps.length > 5) this.taps.shift();
    const colour = this.modeColour(world);
    if (this.taps.length < MASCHINE_TAPS) {
      this.show(['Tap again', null], colour, now);
      return [];
    }
    if (world.bpm === null || world.bpm === undefined) {
      this.show(['No clock', null], colour, now);
      return [];
    }
    const gap = (this.taps[this.taps.length - 1]! - this.taps[0]!) / (this.taps.length - 1);
    const bpm = Math.round(clamp(60000 / Math.max(1, gap), MASCHINE_BPM_MIN, MASCHINE_BPM_MAX) * 10) / 10;
    this.show([`Tempo ${bpmText(bpm)}`, null], colour, now);
    return [{ kind: 'tempo', bpm }];
  }

  private buttonUp(id: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (id !== MaschineButton.SHIFT) {
      if (!this.holding.delete(id)) return [];
      if (id === MaschineButton.DUPLICATE) this.dupSource = null;
      if (id === MaschineButton.NOTE_REPEAT) {
        // Held pads stop repeating; a note sounding now goes on until let go.
        for (const h of this.held.values()) {
          h.nextAt = null;
          h.offAt = null;
        }
      }
      return [];
    }
    const tap = this.shiftDown && !this.shiftUsed;
    this.holding.delete(MaschineButton.SHIFT);
    this.shiftUsed = false;
    if (!tap || !world.record) return [];
    if (this.locked) return this.sayLocked(now);
    this.show([null, world.record.overdub ? 'Overdub off' : 'Overdub on'], MASCHINE_RECORD_HEX, now);
    return [{ kind: 'recOverdub' }];
  }

  /** REC (owner, 2026-12-24): start a take once through, or with SHIFT as an
   *  overdub, on the lane on the screens; during a take, end it. */
  private recButton(world: MaschineWorld, now: number, overdub: boolean): MaschineAction[] {
    if (world.record) {
      this.show([null, 'Recording off'], MASCHINE_RECORD_HEX, now);
      return [{ kind: 'recStop' }];
    }
    return this.startTake(this.lane, world, now, overdub);
  }

  /** Start a take on `lane`, in its first empty clip slot, with the pads a
   *  keyboard (CHORDS stays CHORDS). */
  private startTake(lane: number, world: MaschineWorld, now: number, overdub: boolean): MaschineAction[] {
    const slot = firstEmpty(world.lanes[lane]?.clips);
    if (slot < 0) {
      this.show(['Lane is full', null], MASCHINE_RECORD_HEX, now);
      return [];
    }
    this.dropDesign();
    this.toLane(lane);
    this.goTo('play', this.padView === 'chord' ? 'chord' : 'keyboard');
    this.show([overdub ? 'Overdub: play a note' : 'Play a note', null], MASCHINE_RECORD_HEX, now);
    return [{ kind: 'recStart', lane, slot, overdub }];
  }

  /** A lane button while the take waits for its first note: the take goes to
   *  that lane instead. */
  private moveTake(lane: number, world: MaschineWorld, now: number): MaschineAction[] {
    const rec = world.record!;
    if (lane === rec.lane) {
      this.show(['Recording here', null], MASCHINE_RECORD_HEX, now);
      return [];
    }
    const slot = firstEmpty(world.lanes[lane]?.clips);
    if (slot < 0) {
      this.show(['Lane is full', null], MASCHINE_RECORD_HEX, now);
      return [];
    }
    this.toLane(lane);
    this.show([`Recording lane ${lane + 1}`, null], MASCHINE_RECORD_HEX, now);
    return [{ kind: 'recMove', lane, slot }];
  }

  /** Go to a mode and a pad view. Leaving STEP forgets the clips picked with
   *  SELECT+pad and lets go of the steps held there. */
  private goTo(mode: MaschineMode, view: MaschinePlayView): void {
    const inStep = mode === 'play' && view === 'step';
    if (!inStep) {
      this.editSlots.fill(null);
      this.heldSteps.clear();
    }
    this.mode = mode;
    this.padView = view;
  }

  private toLane(lane: number): void {
    if (lane === this.lane) return;
    this.heldSteps.clear();
    this.lane = lane;
    this.stack = 0;
    this.page = 0;
    this.stepPage = 0;
  }

  /** MUTE + a lane button: the lane's mixer channel MUTE. */
  private muteLane(lane: number, world: MaschineWorld, now: number): MaschineAction[] {
    const l = world.lanes[lane];
    if (l?.volume === null) return this.noMixer(world, now);
    const text = !l?.muted ? `Lane ${lane + 1} muted` : l.clipMuted ? 'Muted in Clip Player' : `Lane ${lane + 1} unmuted`;
    this.show([text, null], this.modeColour(world), now);
    return [{ kind: 'muteLane', lane }];
  }

  /** SOLO + a lane button: the mixer's SOLO on that lane and no other; again,
   *  no solo. The mutes are not touched. */
  private solo(lane: number, world: MaschineWorld, now: number): MaschineAction[] {
    const l = world.lanes[lane];
    if (l?.volume === null) return this.noMixer(world, now);
    const alone = !!l?.soloed && world.lanes.every((o, i) => i === lane || !o.soloed);
    const text = alone ? 'Solo off' : `Lane ${lane + 1} solo${l?.muted || l?.clipMuted ? ', but muted' : ''}`;
    this.show([text, null], this.modeColour(world), now);
    return [{ kind: 'soloLane', lane: alone ? null : lane }];
  }

  private noMixer(world: MaschineWorld, now: number): MaschineAction[] {
    this.show(['No mixer', null], this.modeColour(world), now);
    return [];
  }

  private button(id: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (HOLD_BUTTONS.includes(id)) {
      this.holding.add(id);
      if (id === MaschineButton.SHIFT) this.shiftUsed = false;
      if (id === MaschineButton.DUPLICATE) this.dupSource = null;
      if (id === MaschineButton.NOTE_REPEAT && this.repeatView()) {
        // Pads already held start repeating.
        const every = this.repeatMs(world);
        for (const h of this.held.values()) {
          h.nextAt = now + every;
          h.offAt = h.sounding ? now + every / 2 : null;
        }
      }
      return [];
    }
    if (id === MaschineButton.REC) return this.recButton(world, now, this.shiftDown);
    const sceneButton = MASCHINE_SCENE_BUTTONS.indexOf(id);
    if (sceneButton >= 0) {
      const t = this.lastSceneTap;
      const double = t !== null && t.scene === sceneButton && now - t.at <= MASCHINE_DOUBLE_TAP_MS;
      this.lastSceneTap = double ? null : { scene: sceneButton, at: now };
      // With no scene there it does nothing (owner, 2026-12-26); a dark scene
      // pad, in scene mode, is what stops everything.
      return world.scenes[sceneButton] ? [{ kind: 'launchScene', slot: sceneButton, immediate: double }] : [];
    }
    // PLAY starts the clock, and stops it when it runs (Maschine's own).
    if (id === MaschineButton.PLAY) return [{ kind: 'transport', running: !world.running }];
    if (id === MaschineButton.STOP) {
      if (this.shiftDown && this.editing(world)) return this.deleteButton(world, now);
      return world.running ? [{ kind: 'transport', running: false }] : [];
    }
    if (id === MaschineButton.RESTART) {
      this.show(['Restart', null], this.modeColour(world), now);
      return world.running ? [{ kind: 'restart' }] : [{ kind: 'restart' }, { kind: 'transport', running: true }];
    }
    if (id === MaschineButton.TAP) return this.tap(world, now);
    if (id === MaschineButton.FIXED_VEL) {
      this.fixedVelocity = !this.fixedVelocity;
      this.show([null, this.fixedVelocity ? 'Fixed velocity on' : 'Fixed velocity off'], this.laneWorld(world).colorHex, now);
      return [];
    }
    if (id === MaschineButton.PLUGIN) {
      if (!this.design.active) return this.openDesign(world, now);
      this.closeDesign(world, true);
      this.sayMode(world, now);
      return [];
    }
    if (id === MaschineButton.CHANNEL) {
      this.dropDesign();
      // CHANNEL goes on a mode; SHIFT+CHANNEL goes back one.
      const order: MaschineMode[] = ['play', 'video', 'scene'];
      this.goTo(order[(order.indexOf(this.mode) + (this.shiftDown ? order.length - 1 : 1)) % order.length]!, this.padView);
      this.lastTap = null;
      if (this.mode === 'video') this.setVideo(this.video, world);
      this.sayMode(world, now);
      return [];
    }
    const viewOf: Record<number, MaschinePlayView> = {
      [MaschineButton.PAD_MODE]: 'pad',
      [MaschineButton.KEYBOARD]: 'keyboard',
      [MaschineButton.CHORDS]: 'chord',
      [MaschineButton.STEP]: 'step',
    };
    if (viewOf[id]) {
      this.closeDesign(world, this.mode !== 'video');
      this.heldSteps.clear();
      this.goTo('play', viewOf[id]);
      this.stepPage = 0;
      const name = VIEW_NAMES[this.padView];
      this.show([name, name], this.laneWorld(world).colorHex, now);
      return [];
    }
    const laneButton = MASCHINE_SCREEN_BUTTONS.indexOf(id);
    if (laneButton >= 0) {
      if (this.holding.has(MaschineButton.MUTE)) {
        return this.muteLane(laneButton, world, now);
      }
      if (this.holding.has(MaschineButton.SOLO)) return this.solo(laneButton, world, now);
      if (this.design.active) return this.reply(this.design.button(id, this.designWorld(world), this.shiftDown), now);
      if (this.mode === 'video') {
        // In video mode the eight buttons pick a video module.
        if (laneButton < world.videoModules.length) this.setVideo(laneButton, world);
        return [];
      }
      if (this.armedTake(world)) return this.moveTake(laneButton, world, now);
      this.toLane(laneButton);
      return [];
    }
    if (this.design.active) return this.reply(this.design.button(id, this.designWorld(world), this.shiftDown), now);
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

  /** The mode's name over both screens. */
  private sayMode(world: MaschineWorld, now: number): void {
    const name = this.mode === 'play' ? `Play - ${VIEW_NAMES[this.padView]}` : this.mode === 'video' ? 'Video' : 'Scenes';
    this.show([name, name], this.modeColour(world), now);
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

  /** SHIFT+STOP in STEP: the first asks, the second takes the clip off its pad
   *  (owner, 2026-12-26) and shows the lane's clips, where the pad is dark. */
  private deleteButton(world: MaschineWorld, now: number): MaschineAction[] {
    const clip = this.laneWorld(world).step!;
    const c = this.confirmDelete;
    if (c && c.lane === this.lane && c.slot === clip.slot && now <= c.until) {
      this.confirmDelete = null;
      this.goTo('play', 'pad');
      this.show([`Clip ${clip.slot + 1} deleted`, 'SHIFT+PAD 1: undo'], MASCHINE_RECORD_HEX, now);
      return [{ kind: 'deleteClip', lane: this.lane, slot: clip.slot }];
    }
    this.confirmDelete = { lane: this.lane, slot: clip.slot, until: now + MASCHINE_CONFIRM_MS };
    return [];
  }

  /** PAD MODE and STEP: where SHIFT+pad edits a clip. */
  private clipEditView(): boolean {
    return !this.design.active && this.mode === 'play' && (this.padView === 'pad' || this.padView === 'step');
  }

  /** SHIFT+pad: what Maschine prints above the pad (MASCHINE_SHIFT_PADS). The
   *  clip ones work on the clip STEP edits on the lane, in PAD MODE and STEP
   *  only; the screen names that clip while SHIFT is held. */
  private shiftPad(pad: number, world: MaschineWorld, now: number): MaschineAction[] {
    const n = risingIndex(pad);
    const f = MASCHINE_SHIFT_PADS[n]!;
    const lane = this.laneWorld(world);
    const say = (text: string) => this.show([f.name, text], lane.colorHex, now);
    if (!f.used || (f.clip && !this.clipEditView())) {
      say('Not used here');
      return [];
    }
    const clip = lane.step;
    const onClip = (act: (slot: number) => MaschineAction, done: (c: number) => string): MaschineAction[] => {
      if (!clip) {
        say('No clip here');
        return [];
      }
      say(done(clip.slot + 1));
      return [act(clip.slot)];
    };
    switch (f.name) {
      case 'Undo':
        say(world.canUndo ? 'Undone' : 'Nothing to undo');
        return world.canUndo ? [{ kind: 'undo' }] : [];
      case 'Redo':
        say(world.canRedo ? 'Redone' : 'Nothing to redo');
        return world.canRedo ? [{ kind: 'redo' }] : [];
      case 'Nudge <':
      case 'Nudge >': {
        const delta = f.name === 'Nudge <' ? -1 : 1;
        return onClip((slot) => ({ kind: 'nudgeNotes', lane: this.lane, slot, delta }), (c) => `Clip ${c}`);
      }
      case 'Clear':
        return onClip((slot) => ({ kind: 'emptyClip', lane: this.lane, slot }), (c) => `Clip ${c} cleared`);
      case 'Clear auto':
        return onClip((slot) => ({ kind: 'clearAuto', lane: this.lane, slot }), (c) => `Clip ${c}`);
      case 'Copy':
        return onClip((slot) => ({ kind: 'copyClip', lane: this.lane, slot }), (c) => `Copied clip ${c}`);
      case 'Paste':
        if (!world.canPaste) {
          say('Nothing to paste');
          return [];
        }
        return onClip((slot) => ({ kind: 'pasteClip', lane: this.lane, slot }), (c) => `Pasted into ${c}`);
      default:
        return this.transpose(f.name, n === 12 ? -1 : n === 13 ? 1 : n === 14 ? -12 : 12, world, now);
    }
  }

  /** SHIFT+pad 13-16: move the keyboard (or STEP's note) a semitone or an
   *  octave. */
  private transpose(name: string, by: number, world: MaschineWorld, now: number): MaschineAction[] {
    const lane = this.laneWorld(world);
    const say = (text: string) => this.show([name, text], lane.colorHex, now);
    if (this.mode !== 'play' || this.padView === 'pad') {
      say('Keys only');
      return [];
    }
    if (this.padView === 'step') {
      this.stepNote = clamp(this.stepNote + by, 0, 127);
      say(`Note ${maschineNoteName(this.stepNote)}`);
      return this.auditionStep(world, now);
    }
    if (this.padView === 'chord' && !lane.mono) {
      if (Math.abs(by) < 12) {
        say('Chords: octaves only');
        return [];
      }
      const next = this.keyBase + by;
      if (next >= MASCHINE_KEYBOARD_LOW && next <= MASCHINE_KEYBOARD_HIGH) this.keyBase = next;
      say(`Chords ${maschineNoteName(12 * Math.floor(this.keyBase / 12) + mod12(lane.keyRoot))}`);
      return [];
    }
    this.keyBase = clamp(this.keyBase + by, MASCHINE_KEYBOARD_LOW, MASCHINE_KEYBOARD_HIGH);
    say(`${maschineNoteName(this.keyBase)} - ${maschineNoteName(this.keyBase + MASCHINE_PADS - 1)}`);
    return [];
  }

  /** SELECT+pad: open the clip in STEP; a dark pad gets a new clip first
   *  (owner, 2026-12-26). */
  private selectPad(pad: number, world: MaschineWorld, now: number): MaschineAction[] {
    const lane = this.laneWorld(world);
    const isNew = (lane.clips[pad] ?? 'empty') === 'empty';
    this.goTo('play', 'step');
    this.editSlots[this.lane] = pad;
    this.heldSteps.clear();
    this.stepPage = 0;
    const text = `${isNew ? 'New' : 'Edit'} clip ${pad + 1}`;
    this.show([text, text], lane.colorHex, now);
    return isNew ? [{ kind: 'newClip', lane: this.lane, slot: pad }] : [];
  }

  /** DUPLICATE held: the first pad is the clip, every pad after gets a copy. */
  private duplicatePad(pad: number, world: MaschineWorld, now: number): MaschineAction[] {
    const lane = this.laneWorld(world);
    const src = this.dupSource;
    if (!src) {
      if ((lane.clips[pad] ?? 'empty') === 'empty') {
        this.show([null, 'No clip to copy'], lane.colorHex, now);
        return [];
      }
      this.dupSource = { lane: this.lane, slot: pad };
      return [{ kind: 'copyClip', lane: this.lane, slot: pad }];
    }
    if (src.lane === this.lane && src.slot === pad) return [];
    this.show([null, `Clip ${src.slot + 1} to ${pad + 1}`], lane.colorHex, now);
    return [{ kind: 'pasteClip', lane: this.lane, slot: pad }];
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
    if (this.design.active) {
      if (this.shiftDown) return this.designShiftPad(pad, world, now);
      this.design.padDown(pad, this.designWorld(world));
      return [];
    }
    if (this.shiftDown) return this.shiftPad(pad, world, now);
    if (this.mode === 'play') {
      if (this.holding.has(MaschineButton.DUPLICATE)) return this.duplicatePad(pad, world, now);
      if (this.holding.has(MaschineButton.SELECT)) return this.selectPad(pad, world, now);
      if (this.sceneDown || this.patternDown) return this.clipboardPad(pad, world, now);
    }
    const double =
      this.lastTap !== null && this.lastTap.pad === pad && this.lastTap.mode === this.mode && now - this.lastTap.at <= MASCHINE_DOUBLE_TAP_MS;
    this.lastTap = double ? null : { pad, at: now, mode: this.mode };

    if (this.mode === 'scene') return this.launchScene(pad, double, world, now);
    if (this.mode === 'video') {
      return world.looks[pad] ? [{ kind: 'launchLook', slot: pad, immediate: double }] : [];
    }
    const lane = this.laneWorld(world);
    switch (this.padView) {
      case 'pad': {
        const state = lane.clips[pad] ?? 'empty';
        if (state === 'empty') {
          if (lane.playing === null && lane.queued === null) return [];
          if (this.locked) return this.sayLocked(now);
          return [{ kind: 'queueLane', lane: this.lane, slot: 'stop', immediate: false }];
        }
        // The playing pad stops its lane at the loop end, as the clip player's
        // own pad and the Launchpad do. Hit again it plays on: a double tap is
        // a launch now, and a later tap takes the waiting stop back.
        const stops = lane.playing === pad && lane.queued !== 'stop' && !double;
        if (stops && this.locked) return this.sayLocked(now);
        return [{ kind: 'queueLane', lane: this.lane, slot: stops ? 'stop' : pad, immediate: double }];
      }
      case 'keyboard':
      case 'chord': {
        const midis = this.padView === 'chord' && !lane.mono ? chordNotes(lane, this.keyBase, pad) : [keyboardNote(this.keyBase, pad)];
        const out = this.padUp(pad); // a pad cannot be held twice; finish the old one
        const v = this.fixedVelocity ? MASCHINE_FIXED_VELOCITY : clamp(Math.round(velocity), 1, 127);
        const repeat = this.repeating();
        const every = this.repeatMs(world);
        this.held.set(pad, {
          lane: this.lane,
          midis,
          velocity: v,
          sounding: true,
          nextAt: repeat ? now + every : null,
          offAt: repeat ? now + every / 2 : null,
        });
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

  /** A scene pad: launch the scene; an empty one stops every lane at the end
   *  of its clip, and says so. */
  private launchScene(slot: number, immediate: boolean, world: MaschineWorld, now: number): MaschineAction[] {
    if (world.scenes[slot]) return [{ kind: 'launchScene', slot, immediate }];
    const something = world.lanes.some((l) => l.playing !== null || l.queued !== null);
    if (something && this.locked) return this.sayLocked(now);
    this.show([something ? 'Stop all at loop end' : 'Nothing is playing', null], this.modeColour(world), now);
    return [{ kind: 'stopAll' }];
  }

  private padUp(pad: number, world?: MaschineWorld): MaschineAction[] {
    this.design.padUp(pad);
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
    if (!h.sounding) return [];
    return h.midis.map((midi) => ({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false }) as MaschineAction);
  }

  // ── state helpers ──

  private laneWorld(world: MaschineWorld): MaschineLaneWorld {
    return world.lanes[this.lane] ?? EMPTY_LANE;
  }

  /** The pads play notes, so NOTE REPEAT can repeat them. */
  private repeatView(): boolean {
    return !this.design.active && this.mode === 'play' && (this.padView === 'keyboard' || this.padView === 'chord');
  }

  /** NOTE REPEAT is held where the pads play notes. */
  private repeating(): boolean {
    return this.holding.has(MaschineButton.NOTE_REPEAT) && this.repeatView();
  }

  /** NOTE REPEAT's time between hits at the clock's tempo. */
  private repeatMs(world: MaschineWorld): number {
    const bpm = world.bpm && world.bpm > 0 ? world.bpm : 120;
    return (60000 / bpm) * MASCHINE_REPEAT_RATES[this.repeatRate]!.beats;
  }

  /** In STEP with a clip to edit: SHIFT+STOP deletes it. */
  private editing(world: MaschineWorld): boolean {
    return !this.design.active && this.mode === 'play' && this.padView === 'step' && this.laneWorld(world).step !== null;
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

  /** The take waits for its first note, and a lane button moves it (locked, it
   *  stays where it is and the button picks the lane). */
  private armedTake(world: MaschineWorld): boolean {
    return world.record?.phase === 'armed' && this.mode !== 'video' && !this.locked;
  }

  /** The pads show the lane's clips: a button that picks a clip is held. */
  private clipPick(): boolean {
    return (
      this.mode === 'play' &&
      (this.sceneDown || this.patternDown || this.holding.has(MaschineButton.SELECT) || this.holding.has(MaschineButton.DUPLICATE))
    );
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
    if (this.mode === 'scene') return SCENE_HEX;
    return this.laneWorld(world).colorHex;
  }

  /** What each knob turns now. */
  knobTargets(world: MaschineWorld): Array<MaschineKnobTarget | null> {
    if (this.holding.has(MaschineButton.VOLUME)) {
      // VOLUME held: the eight knobs are the eight lanes' volumes.
      return Array.from({ length: MASCHINE_KNOBS }, (_, i) => {
        const t = world.lanes[i]?.volume;
        return t ? { ...t, label: `Lane ${i + 1}` } : null;
      });
    }
    if (this.design.active) return new Array<MaschineKnobTarget | null>(MASCHINE_KNOBS).fill(null);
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

  /** `onScreen` says whether the device is showing exactly these two Design
   *  screens; the button that changes the rack is dark until it does. */
  view(world: MaschineWorld, now: number, onScreen?: MaschineOnScreen): MaschineDeviceView {
    this.onScreen = onScreen ?? null;
    const lane = this.laneWorld(world);
    if (this.helpUp) return this.helpView(world, lane);
    if (this.design.active) return this.designView(world, lane, now);
    const volume = this.holding.has(MaschineButton.VOLUME);
    const screens = volume ? this.volumeScreens(world) : this.mode === 'video' ? this.videoScreens(world) : this.laneScreens(world, lane);
    this.heldOverlays(world, lane, screens);
    this.putOverlay(screens, now);
    const fixed: Array<MaschineFixedSlot | null> = new Array(MASCHINE_KNOBS).fill(null);
    const edit = volume ? null : this.stepEdit(world);
    if (edit) {
      this.stepEditScreen(edit, lane, screens[1], fixed);
    } else if (!volume && this.recordScreen(world)) {
      this.recordScreenSpec(world.record!, screens[1], fixed);
    }
    if (this.confirming(world, now)) {
      // The owner's warning on the left; how to say yes on the right (my choice).
      screens[0].overlay = { text: 'Delete clip?', colorHex: MASCHINE_RECORD_HEX };
      screens[1].overlay = { text: 'SHIFT+STOP to delete', colorHex: MASCHINE_RECORD_HEX };
    }
    // A touched knob: its screen shows it big (the surface fills in the text).
    if (this.touched !== null) screens[this.touched < MASCHINE_KNOBS_PER_SCREEN ? 0 : 1].touched = this.touched;
    return { screens, knobs: this.knobTargets(world), fixed, leds: this.leds(world, lane), line: this.line(world) };
  }

  /** The passing message, if its time is not up. */
  private putOverlay(screens: [MaschineScreenSpec, MaschineScreenSpec], now: number): void {
    const o = this.overlay && now < this.overlay.until ? this.overlay : null;
    if (!o) this.overlay = null;
    o?.text.forEach((text, i) => {
      if (text) screens[i].overlay = { text, colorHex: o.colorHex };
    });
  }

  private designView(world: MaschineWorld, lane: MaschineLaneWorld, now: number): MaschineDeviceView {
    const w = this.designWorld(world);
    const volume = this.holding.has(MaschineButton.VOLUME);
    const byLane = this.holding.has(MaschineButton.MUTE) || this.holding.has(MaschineButton.SOLO);
    const screens = volume
      ? this.volumeScreens(world)
      : (this.design.screens(w).map((d, i): MaschineScreenSpec => {
          // MUTE or SOLO held: the eight buttons are the lanes, the heard ones on.
          const keys = byLane
            ? d.keys.map((_, k) => ({ label: `Lane ${i * 4 + k + 1}`, on: heard(world, i * 4 + k) }))
            : d.keys;
          return { mode: MaschineScreenMode.Picture, title: d.title, accentHex: d.accentHex, sourceId: null, overlay: null, design: { ...d, keys } };
        }) as [MaschineScreenSpec, MaschineScreenSpec]);
    this.drawn = !this.onScreen || this.onScreen(screens.map((s) => s.design ?? null));
    this.heldOverlays(world, lane, screens);
    if (this.shiftDown && this.design.draft) {
      screens[0].overlay = { text: 'Pad 1: drop this', colorHex: '#ffffff' };
    } else if (this.shiftDown) {
      screens[0].overlay = { text: w.undo ? short(`Undo ${w.undo.words}`) : 'Nothing to undo', colorHex: '#ffffff' };
      screens[1].overlay = { text: w.redo ? short(`Redo ${w.redo.words}`) : 'Nothing to redo', colorHex: '#ffffff' };
    }
    this.putOverlay(screens, now);
    if (this.touched !== null) {
      const screen = screens[this.touched < MASCHINE_KNOBS_PER_SCREEN ? 0 : 1];
      const name = volume ? null : this.design.touched(this.touched, w);
      if (volume) screen.touched = this.touched;
      else if (name) screen.overlay = { text: short(name), colorHex: screen.accentHex };
    }
    return {
      screens,
      knobs: this.knobTargets(world),
      fixed: new Array(MASCHINE_KNOBS).fill(null),
      leds: this.leds(world, lane),
      line: this.line(world),
    };
  }

  /** Design's lights, over the ones every mode has. */
  private designLeds(leds: Uint8Array, world: MaschineWorld): void {
    const { Dim, Bright } = MaschineLedState;
    const w = this.designWorld(world);
    const white = (led: number, on: boolean, bright = false) => {
      leds[led] = on ? maschineLedByte(MaschineColour.White, bright ? Bright : Dim) : 0;
    };
    white(MaschineLed.CHANNEL, true);
    white(MaschineLed.PLUGIN, true, true);
    white(MaschineLed.MIXER, true);
    const can = this.design.helpFacts(w);
    white(MaschineLed.BROWSER, can.add);
    white(MaschineLed.ERASE, can.remove);
    for (const b of ['SCENE', 'PATTERN', 'SELECT', 'DUPLICATE'] as const) white(MaschineLed[b], false);
    for (const b of ['PAD_MODE', 'KEYBOARD', 'CHORDS', 'STEP'] as const) white(MaschineLed[b], true);
    if (!this.holding.has(MaschineButton.MUTE) && !this.holding.has(MaschineButton.SOLO)) {
      this.design.keys(w).forEach((k, i) => white(MaschineLed.BUTTON_1 + i, !!k?.on && (this.drawn || !k.commits), !!k?.picked));
    }
    const tilts = this.design.tilts(w, this.shiftDown);
    white(MaschineLed.ENCODER_UP, tilts.up);
    white(MaschineLed.ENCODER_DOWN, tilts.down);
    white(MaschineLed.ENCODER_LEFT, tilts.left);
    white(MaschineLed.ENCODER_RIGHT, tilts.right);
    white(MaschineLed.LEFT, tilts.back);
    white(MaschineLed.RIGHT, tilts.on);
    for (let pad = 0; pad < MASCHINE_PADS; pad++) leds[MASCHINE_LED_PAD + pad] = this.design.padLed(pad, w);
  }

  /** What a held button is waiting for, over the screens while it is held. */
  private heldOverlays(world: MaschineWorld, lane: MaschineLaneWorld, screens: [MaschineScreenSpec, MaschineScreenSpec]): void {
    const say = (i: 0 | 1, text: string, colorHex = lane.colorHex) => {
      screens[i].overlay = { text, colorHex };
    };
    if (this.shiftDown && this.clipEditView() && !this.locked) {
      // What SHIFT+pad would work on, before it does.
      say(0, lane.step ? `SHIFT: CLIP ${lane.step.slot + 1}` : 'SHIFT: NO CLIP');
    }
    if (this.holding.has(MaschineButton.TEMPO)) {
      say(0, this.locked ? 'Locked' : world.bpm === null || world.bpm === undefined ? 'No clock' : `Tempo ${bpmText(world.bpm)}`, this.modeColour(world));
    }
    if (this.repeating()) say(1, `Repeat ${MASCHINE_REPEAT_RATES[this.repeatRate]!.label}`);
    if (this.mode !== 'play' || this.design.active) return;
    if (this.locked && (this.holding.has(MaschineButton.DUPLICATE) || this.sceneDown || this.patternDown)) {
      say(1, 'Locked');
    } else if (this.holding.has(MaschineButton.DUPLICATE)) {
      const src = this.dupSource;
      say(0, src ? `Duplicate clip ${src.slot + 1}` : 'Duplicate');
      say(1, src ? `Clip ${src.slot + 1} to: pick pad` : 'Pick a clip');
    } else if (this.holding.has(MaschineButton.SELECT)) {
      say(1, 'Pick a clip to edit');
    } else if (this.patternDown) {
      // PATTERN held: what a pad would get.
      const cb = world.clipboard;
      if (!cb || !world.canPaste) {
        say(1, 'Nothing to paste');
      } else {
        say(0, cb.slot !== null && cb.lane !== null ? `Paste clip ${cb.slot + 1} lane ${cb.lane + 1}` : 'Paste a clip');
        say(1, cb.audio ? `Audio, ${cb.steps} steps` : `${cb.steps} steps, ${cb.notes} notes`);
      }
    } else if (this.sceneDown) {
      say(1, 'Pick a clip to copy');
    }
  }

  /** Every help page for where the modes are now (maschine-help.ts). */
  help(world: MaschineWorld): MaschineHelpPage[] {
    const lane = this.laneWorld(world);
    const [left, right] = this.mode === 'video' ? [null, null] : this.screenModules(world);
    const laneColour = nearestMaschineColour(lane.colorHex);
    const hex = (c: number) => `#${(MASCHINE_PALETTE[c] ?? 0xffffff).toString(16).padStart(6, '0')}`;
    const mark = (c: number) => ({ hex: hex(c), name: COLOUR_NAMES[c] ?? 'Colour' });
    const rec = world.record;
    const cb = world.canPaste ? world.clipboard : null;
    const ctx: MaschineHelpContext = {
      mode: this.mode,
      padView: this.padView,
      lane: this.lane,
      laneHex: lane.colorHex,
      lanesWithModules: Array.from({ length: MASCHINE_LANES }, (_, i) => (world.lanes[i]?.modules.length ?? 0) > 0),
      modules: [left?.title ?? null, right?.title ?? null],
      videoModules: world.videoModules.slice(0, MASCHINE_LANES).map((m) => m.title),
      videoIndex: this.video,
      mono: lane.mono,
      keyRange: `${maschineNoteName(this.keyBase)} - ${maschineNoteName(this.keyBase + MASCHINE_PADS - 1)}`,
      chordRoot: maschineNoteName(12 * Math.floor(this.keyBase / 12) + mod12(lane.keyRoot)),
      stepNote: maschineNoteName(this.stepNote),
      stepClip: lane.step ? lane.step.slot + 1 : null,
      stepPages: !!lane.step && lane.step.length > MASCHINE_STEPS_PER_PAGE,
      stepHeld: this.stepEdit(world) !== null,
      confirmDelete: this.confirmDelete !== null,
      record: rec ? { phase: rec.phase, overdub: rec.overdub, lane: rec.lane } : null,
      video: this.mode === 'video' ? (world.videoModules[this.video]?.title ?? null) : null,
      bpm: world.bpm === null || world.bpm === undefined ? null : bpmText(world.bpm),
      laneVolume: !!lane.volume,
      fixedVelocity: this.fixedVelocity,
      locked: this.locked,
      scenes: world.scenes.slice(0, MASCHINE_SCENE_BUTTONS.length),
      design: this.design.active ? this.design.helpFacts(this.designWorld(world)) : null,
      repeatRate: MASCHINE_REPEAT_RATES[this.repeatRate]!.label,
      clipboard: cb && cb.slot !== null && cb.lane !== null ? `clip ${cb.slot + 1}, lane ${cb.lane + 1}` : cb ? 'a clip' : null,
      recordMark: mark(recordColour(laneColour)),
      keyColours: { root: mark(keyRootColour(laneColour)), inKey: mark(keyInColour(laneColour)) },
      stepColours: {
        always: hex(laneColour),
        every: mark(everyColour(laneColour)),
        own: mark(ownChanceColour(laneColour)),
        clip: mark(clipChanceColour(laneColour)),
      },
    };
    return maschineHelp(ctx);
  }

  /** The help is up: both screens show the help page, as pictures the app
   *  draws, and the buttons that do something light. */
  private helpView(world: MaschineWorld, lane: MaschineLaneWorld): MaschineDeviceView {
    const pages = this.help(world);
    const at = clamp(this.helpPage, 0, pages.length - 1);
    const page = pages[at]!;
    const f = this.helpFocus;
    const screen = (h: MaschineHelpScreen, i: 0 | 1): MaschineScreenSpec => {
      const help: MaschineHelpScreen = { ...h };
      if (f?.note && i === 0) help.note = f.note;
      if (f?.at && f.at.page === at && f.at.screen === i) {
        if (f.at.line !== undefined) help.focus = f.at.line;
        if (f.at.above !== undefined) help.focusAbove = f.at.above;
      }
      return { mode: MaschineScreenMode.Picture, title: h.title, accentHex: h.accentHex, sourceId: null, overlay: null, help };
    };
    return {
      screens: [screen(page.screens[0], 0), screen(page.screens[1], 1)],
      knobs: this.knobTargets(world),
      fixed: new Array(MASCHINE_KNOBS).fill(null),
      leds: this.helpLeds(world, lane, pages, page),
      line: `Help ${at + 1}/${pages.length} · ${this.line(world)}`,
    };
  }

  /** The help's lights: the buttons that do something here are lit, those on
   *  the line last looked up brightly; the pads keep showing what they show. */
  private helpLeds(world: MaschineWorld, lane: MaschineLaneWorld, pages: readonly MaschineHelpPage[], page: MaschineHelpPage): Uint8Array {
    const leds = this.leds(world, lane);
    const listed = new Set(maschineHelpPresses(pages).flat());
    const lit = new Set<number>();
    const f = this.helpFocus?.at;
    if (f && pages[f.page] === page) {
      const s = page.screens[f.screen];
      if (f.line !== undefined) for (const chord of s.lines[f.line]?.press ?? []) for (const id of chord) lit.add(id);
      if (f.above !== undefined) lit.add(MASCHINE_SCREEN_BUTTONS[f.screen * 4 + f.above]!);
    }
    for (const [button, led] of BUTTON_LED) {
      leds[led] = listed.has(button) ? maschineLedByte(MaschineColour.White, lit.has(button) ? MaschineLedState.Bright : MaschineLedState.Dim) : 0;
    }
    leds[MaschineLed.IDEAS] = maschineLedByte(MaschineColour.White, MaschineLedState.Bright);
    return leds;
  }

  /** The right screen during a take: where it is, and knobs 5-8. */
  private recordScreenSpec(rec: MaschineRecordWorld, screen: MaschineScreenSpec, fixed: Array<MaschineFixedSlot | null>): void {
    const where = rec.step === null ? '' : ` ${rec.step + 1}/${rec.length}`;
    screen.mode = MaschineScreenMode.Legends;
    screen.sourceId = null;
    screen.accentHex = MASCHINE_RECORD_HEX;
    const lane = `LANE ${rec.lane + 1}`;
    // An overdub take (SHIFT+REC) says so from the start. Both are 24 long.
    const armed = rec.overdub ? `OVERDUB ${lane} PLAY NOTE` : `ARMED ${lane} PLAY A NOTE`;
    screen.title = rec.phase === 'armed' ? armed : `${rec.phase === 'overdubbing' ? 'OVERDUB' : 'REC'} ${lane}${where}`;
    const red = MASCHINE_RECORD_HEX;
    fixed[4] = { label: 'Division', text: rec.divLabel, frac: rec.div / Math.max(1, rec.divCount - 1), colorHex: red };
    fixed[5] = { label: 'Length', text: `${rec.length} steps`, frac: rec.length / MAX_CLIP_STEPS, colorHex: red };
    fixed[6] = { label: 'Key', text: rec.keyLabel, frac: mod12(rec.root) / 11, colorHex: red };
    fixed[7] = { label: 'x2', text: '/2 <  > x2', frac: 0.5, colorHex: red };
  }

  /** The right screen while step pads are held: the note's chance, how often
   *  it plays, its velocity and its length, on knobs 5-8. */
  private stepEditScreen(
    edit: { clip: MaschineStepClip; steps: number[] },
    lane: MaschineLaneWorld,
    screen: MaschineScreenSpec,
    fixed: Array<MaschineFixedSlot | null>,
  ): void {
    const first = edit.steps[0]!;
    const note = edit.clip.notes.find((n) => n.midi === this.stepNote && n.step <= first && first < n.step + (n.length ?? 1));
    const chance = note?.chance ?? 1;
    const every = note?.every ?? 1;
    const velocity = note?.velocity ?? VEL_DEFAULT;
    const length = note?.length ?? 1;
    screen.mode = MaschineScreenMode.Legends;
    screen.sourceId = null;
    screen.title =
      edit.steps.length === 1
        ? `LANE ${this.lane + 1} STEP ${first + 1} ${maschineNoteName(this.stepNote)}`
        : `LANE ${this.lane + 1} ${edit.steps.length} STEPS ${maschineNoteName(this.stepNote)}`;
    fixed[4] = { label: 'Chance', text: `${Math.round(chance * 100)}%`, frac: chance, colorHex: lane.colorHex };
    fixed[5] = { label: 'Every', text: everyText(every), frac: (every - 1) / 7, colorHex: lane.colorHex };
    fixed[6] = { label: 'Velocity', text: String(velocity), frac: velocity / 127, colorHex: lane.colorHex };
    fixed[7] = {
      label: 'Length',
      text: length === 1 ? '1 step' : `${length} steps`,
      frac: length / Math.max(1, edit.clip.length),
      colorHex: lane.colorHex,
    };
  }

  private laneScreens(world: MaschineWorld, lane: MaschineLaneWorld): [MaschineScreenSpec, MaschineScreenSpec] {
    // "LANE 2 MUTED FILTER", and in scene mode "SCENES LANE 2 FILTER" in green
    // (owner, 2026-12-26). The module's name comes last, so that is what a
    // title too long for the screen loses.
    const scenes = this.mode === 'scene';
    const where = `${scenes ? 'SCENES ' : ''}LANE ${this.lane + 1}${heard(world, this.lane) ? '' : ' MUTED'}`;
    const spec = (m: MaschineModuleView | null): MaschineScreenSpec => ({
      mode: m?.picture ? MaschineScreenMode.Video : MaschineScreenMode.Legends,
      title: (m ? `${where} ${m.title}` : where).slice(0, MASCHINE_TITLE_MAX).trimEnd(),
      accentHex: scenes ? SCENE_HEX : lane.colorHex,
      sourceId: m?.picture ? m.id : null,
      overlay: null,
    });
    const [l, r] = this.screenModules(world);
    return [spec(l), spec(r)];
  }

  /** VOLUME held: the eight lane volumes on the knobs. */
  private volumeScreens(world: MaschineWorld): [MaschineScreenSpec, MaschineScreenSpec] {
    const spec = (title: string): MaschineScreenSpec => ({
      mode: MaschineScreenMode.Legends,
      title: `${this.mode === 'scene' ? 'SCENES ' : ''}${title}`,
      accentHex: this.mode === 'scene' ? SCENE_HEX : this.laneWorld(world).colorHex,
      sourceId: null,
      overlay: null,
    });
    return [spec('VOLUME LANES 1-4'), spec('VOLUME LANES 5-8')];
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
    const lock = this.locked ? ' · Locked' : '';
    if (this.design.active) return `Design · ${this.design.where(this.designWorld(world))}`;
    const rec = world.record
      ? ` · ${world.record.phase === 'armed' ? 'Armed' : world.record.phase === 'overdubbing' ? 'Overdub' : 'Rec'}`
      : '';
    if (this.mode === 'video') return `Video · ${titleCase(world.videoModules[this.video]?.title ?? 'no video')}${rec}${lock}`;
    if (this.mode === 'scene') return `Scenes · Lane ${this.lane + 1}${rec}${lock}`;
    const step = this.laneWorld(world).step;
    const clip = this.padView === 'step' && step ? ` · Clip ${step.slot + 1}` : '';
    return `Play · ${VIEW_NAMES[this.padView]} · Lane ${this.lane + 1}${clip}${rec}${lock}`;
  }

  private leds(world: MaschineWorld, lane: MaschineLaneWorld): Uint8Array {
    const leds = new Uint8Array(MASCHINE_LED_COUNT);
    const white = (led: number, state: MaschineLedStateValue | null) => {
      leds[led] = state === null ? 0 : maschineLedByte(MaschineColour.White, state);
    };
    const { Dim, Bright, DimFlash, BrightFlash } = MaschineLedState;
    const held = (b: number) => (this.holding.has(b) ? Bright : Dim);

    white(MaschineLed.CHANNEL, Bright);
    white(MaschineLed.PLUGIN, Dim);
    white(MaschineLed.SHIFT, held(MaschineButton.SHIFT));
    white(MaschineLed.IDEAS, this.helpUp ? Bright : Dim);
    if (this.mode === 'play') {
      for (const b of ['SCENE', 'PATTERN', 'SELECT', 'DUPLICATE'] as const) white(MaschineLed[b], held(MaschineButton[b]));
    }
    for (const b of ['MUTE', 'SOLO', 'TEMPO', 'VOLUME'] as const) white(MaschineLed[b], held(MaschineButton[b]));
    white(MaschineLed.NOTE_REPEAT, this.repeatView() ? held(MaschineButton.NOTE_REPEAT) : null);
    white(MaschineLed.FIXED_VEL, this.fixedVelocity ? Bright : Dim);
    white(MaschineLed.LOCK, this.locked ? Bright : Dim);
    white(MaschineLed.RESTART, Dim);
    white(MaschineLed.TAP, Dim);
    const rec = world.record?.phase;
    white(MaschineLed.REC, rec === 'recording' ? Bright : rec === 'overdubbing' ? BrightFlash : rec === 'armed' ? DimFlash : Dim);
    white(MaschineLed.PLAY, world.running ? Bright : Dim);
    white(MaschineLed.STOP, this.confirmDelete ? BrightFlash : Dim);
    const views: Array<[number, MaschinePlayView]> = [
      [MaschineLed.PAD_MODE, 'pad'],
      [MaschineLed.KEYBOARD, 'keyboard'],
      [MaschineLed.CHORDS, 'chord'],
      [MaschineLed.STEP, 'step'],
    ];
    for (const [led, v] of views) white(led, this.mode === 'play' && this.padView === v ? Bright : Dim);
    const laneLed = (i: number, state: MaschineLedStateValue | null) => white(MaschineLed.BUTTON_1 + i, state);
    if (this.holding.has(MaschineButton.MUTE) || this.holding.has(MaschineButton.SOLO)) {
      // MUTE or SOLO held: the lane buttons say which lanes are heard.
      for (let i = 0; i < MASCHINE_LANES; i++) laneLed(i, heard(world, i) ? Bright : Dim);
    } else if (this.mode === 'video') {
      // The eight buttons pick a video module.
      for (let i = 0; i < MASCHINE_LANES; i++) laneLed(i, i === this.video ? Bright : i < world.videoModules.length ? Dim : null);
    } else if (this.armedTake(world)) {
      // The take waits for its first note: a lane button moves it.
      for (let i = 0; i < MASCHINE_LANES; i++) laneLed(i, i === this.lane ? BrightFlash : DimFlash);
    } else {
      for (let i = 0; i < MASCHINE_LANES; i++) {
        const has = (world.lanes[i]?.modules.length ?? 0) > 0;
        laneLed(i, i === this.lane ? Bright : has ? Dim : null);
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
    if (this.design.active) this.designLeds(leds, world);
    return leds;
  }

  private padLed(pad: number, world: MaschineWorld, lane: MaschineLaneWorld): number {
    const { Dim, Bright, BrightFlash } = MaschineLedState;
    if (this.mode === 'scene') return sceneLed(pad, world);
    if (this.mode === 'video') {
      return played(MaschineColour.Purple, !!world.looks[pad], world.lookPlaying === pad, world.lookQueued === pad);
    }
    const laneColour = nearestMaschineColour(lane.colorHex);
    // SHIFT held where it edits a clip: the pads that would delete something.
    if (this.shiftDown && this.clipEditView() && lane.step && !this.locked) {
      const f = MASCHINE_SHIFT_PADS[risingIndex(pad)]!;
      if (f.destroys && (f.name !== 'Paste' || world.canPaste)) return maschineLedByte(recordColour(laneColour), Bright);
    }
    // A button that picks a clip is held: the pads show the lane's clips,
    // whatever the view; DUPLICATE's clip flashes white.
    const view = this.clipPick() ? 'pad' : this.padView;
    switch (view) {
      case 'pad': {
        const src = this.dupSource;
        if (this.holding.has(MaschineButton.DUPLICATE) && src && src.lane === this.lane && src.slot === pad) {
          return maschineLedByte(MaschineColour.White, BrightFlash);
        }
        const state = lane.clips[pad] ?? 'empty';
        if (state === 'rec-active') return maschineLedByte(recordColour(laneColour), BrightFlash);
        if (state === 'rec-armed') return maschineLedByte(recordColour(laneColour), Dim);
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
        // The Launchpad's and the Push's colours (owner, 2026-12-26: "adopt
        // push coloring"): the root cyan, the key green, the rest barely lit.
        if (this.padView === 'chord' && !lane.mono) {
          const degree = chordDegree(pad);
          if (degree === 0 || degree === 7) return maschineLedByte(keyRootColour(laneColour), Bright);
          return maschineLedByte(keyInColour(laneColour), risingIndex(pad) >= 8 ? Dim : Bright);
        }
        const pc = mod12(keyboardNote(this.keyBase, pad) - lane.keyRoot);
        if (pc === 0) return maschineLedByte(keyRootColour(laneColour), Bright);
        return scaleOf(lane).includes(pc) ? maschineLedByte(keyInColour(laneColour), Bright) : maschineLedByte(MaschineColour.Grey, Dim);
      }
      case 'step': {
        const clip = lane.step;
        const step = this.stepPage * MASCHINE_STEPS_PER_PAGE + pad;
        if (!clip || step >= clip.length) return 0;
        if (this.heldSteps.has(pad)) return maschineLedByte(MaschineColour.White, BrightFlash);
        if (clip.playhead === step) return maschineLedByte(MaschineColour.White, Bright);
        const notes = clip.notes.filter((n) => n.step === step);
        const mine = notes.find((n) => n.midi === this.stepNote);
        if (!notes.length) return maschineLedByte(MaschineColour.Grey, Dim);
        // Another note, not the one STEP writes: grey, bright.
        if (!mine) return maschineLedByte(MaschineColour.Grey, Bright);
        // The marks differ in brightness as well as colour: a note that only
        // plays sometimes is dim, one that always plays is bright.
        return maschineLedByte(stepNoteColour(mine, laneColour), stepNoteSometimes(mine) ? Dim : Bright);
      }
    }
  }
}

/** A launch light: off when there is nothing, dim when there is, bright while
 *  it plays and flashing while it waits to start (the review the owner
 *  accepted on 2026-12-24: Maschine's and Push's own). */
function played(colour: number, defined: boolean, playing: boolean, queued: boolean): number {
  if (!defined) return 0;
  const { Dim, Bright, BrightFlash } = MaschineLedState;
  return maschineLedByte(colour, queued ? BrightFlash : playing ? Bright : Dim);
}

/** Scene `slot`'s light, the same on a scene pad and on A-H. */
function sceneLed(slot: number, world: MaschineWorld): number {
  const playing = world.scenePlaying === slot;
  return played(MaschineColour.Green, !!world.scenes[slot], playing, world.sceneQueued === slot || (playing && !!world.stopping));
}

/** A step note plays only some loops or at a chance below 100%. */
export function stepNoteSometimes(n: MaschineStepNote): boolean {
  return (n.every ?? 1) > 1 || (n.chance ?? 1) < 1;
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

/** The key root on the pads: cyan, as on the Launchpad and the Push, or light
 *  blue on a cyan lane, whose clips are cyan. */
export function keyRootColour(laneColour: number): number {
  return laneColour === MaschineColour.Cyan ? MaschineColour.LightBlue : MaschineColour.Cyan;
}

/** The other notes of the key: green, or lime on a green lane (default lane 4),
 *  whose clips are green. */
export function keyInColour(laneColour: number): number {
  return laneColour === MaschineColour.Green ? MaschineColour.Lime : MaschineColour.Green;
}

/** A clip recording: red, or pink on a red lane (default lane 1), so it is
 *  not taken for a clip that is only there. */
export function recordColour(laneColour: number): number {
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
