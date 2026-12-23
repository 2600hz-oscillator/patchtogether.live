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
// PURE. The caller builds a MaschineWorld from the rack, passes each panel
// input to `handle` and carries out the actions it returns, and paints the
// device from `view`. Nothing here reads the store, sends MIDI or keeps time:
// `now` is passed in.

import type { ClipPadState } from '$lib/audio/modules/clip-types';
import {
  MASCHINE_LED_COUNT,
  MASCHINE_LED_PAD,
  MASCHINE_PADS,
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

const MAJOR: readonly number[] = [0, 2, 4, 5, 7, 9, 11];

/** NI palette numbers the modes use. */
export const MaschineColour = {
  Red: 1,
  Orange: 3,
  Yellow: 5,
  Green: 7,
  Purple: 13,
  Grey: 30,
  White: MASCHINE_PALETTE_WHITE,
} as const;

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

export interface MaschineStepClip {
  /** The clip's slot in the lane. */
  slot: number;
  length: number;
  notes: ReadonlyArray<{ step: number; midi: number }>;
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
  /** 16 flags: the scene on that pad has clips. */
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
}

// ──────────────────────────── what comes out ────────────────────────────

export type MaschineAction =
  | { kind: 'queueLane'; lane: number; slot: number | 'stop'; immediate: boolean }
  | { kind: 'launchScene'; slot: number; immediate: boolean }
  | { kind: 'stopAll' }
  | { kind: 'launchLook'; slot: number; immediate: boolean }
  | { kind: 'note'; lane: number; midi: number; velocity: number; on: boolean }
  | { kind: 'transport'; running: boolean }
  | { kind: 'turn'; moduleId: string; paramId: string; delta: number }
  | { kind: 'toggleStep'; lane: number; slot: number; step: number; midi: number };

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
}

export interface MaschineDeviceView {
  screens: [MaschineScreenSpec, MaschineScreenSpec];
  /** What each of the eight knobs turns, or null. */
  knobs: Array<MaschineKnobTarget | null>;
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
  private overlay: Overlay | null = null;
  private lastTap: { pad: number; at: number; mode: MaschineMode } | null = null;
  private readonly held = new Map<number, HeldPad>();

  /** One panel input; returns what to do. Inputs the modes do not use (a
   *  button release, an unknown button) return nothing. */
  handle(ev: MaschineRxEvent, world: MaschineWorld, now: number): MaschineAction[] {
    switch (ev.kind) {
      case 'encoder':
        return this.knob(ev.slot, ev.delta, world);
      case 'nav':
        return this.nav(ev.delta, world, now);
      case 'button':
        return ev.down ? this.button(ev.id, world, now) : [];
      case 'pad':
        return ev.down ? this.padDown(ev.pad, ev.velocity, world, now) : this.padUp(ev.pad);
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
    return [...this.held.keys()];
  }

  // ── inputs ──

  private knob(slot: number, delta: number, world: MaschineWorld): MaschineAction[] {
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

  private button(id: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (id === MaschineButton.PLAY) return world.running ? [] : [{ kind: 'transport', running: true }];
    if (id === MaschineButton.STOP) return world.running ? [{ kind: 'transport', running: false }] : [];
    if (id === MaschineButton.CHANNEL) {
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
      this.mode = 'play';
      this.padView = viewOf[id];
      this.stepPage = 0;
      const name = VIEW_NAMES[this.padView];
      this.show([name, name], this.laneWorld(world).colorHex, now);
      return [];
    }
    const laneButton = MASCHINE_SCREEN_BUTTONS.indexOf(id);
    if (laneButton >= 0) {
      if (this.mode === 'video' || laneButton === this.lane) return [];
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

  private padDown(pad: number, velocity: number, world: MaschineWorld, now: number): MaschineAction[] {
    if (pad < 0 || pad >= MASCHINE_PADS) return [];
    const double =
      this.lastTap !== null && this.lastTap.pad === pad && this.lastTap.mode === this.mode && now - this.lastTap.at <= MASCHINE_DOUBLE_TAP_MS;
    this.lastTap = double ? null : { pad, at: now, mode: this.mode };

    if (this.mode === 'scene') {
      if (!world.scenes[pad]) return [{ kind: 'stopAll' }];
      return [{ kind: 'launchScene', slot: pad, immediate: double }];
    }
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
        const clip = lane.step;
        const step = this.stepPage * MASCHINE_STEPS_PER_PAGE + pad;
        if (!clip || step >= clip.length) return [];
        return [{ kind: 'toggleStep', lane: this.lane, slot: clip.slot, step, midi: this.stepNote }];
      }
    }
  }

  private padUp(pad: number): MaschineAction[] {
    const h = this.held.get(pad);
    if (!h) return [];
    this.held.delete(pad);
    return h.midis.map((midi) => ({ kind: 'note', lane: h.lane, midi, velocity: 0, on: false }) as MaschineAction);
  }

  // ── state helpers ──

  private laneWorld(world: MaschineWorld): MaschineLaneWorld {
    return world.lanes[this.lane] ?? EMPTY_LANE;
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
    const screens = this.mode === 'video' ? this.videoScreens(world) : this.laneScreens(world, lane);
    const o = this.overlay && now < this.overlay.until ? this.overlay : null;
    if (!o) this.overlay = null;
    if (o) {
      o.text.forEach((text, i) => {
        if (text) screens[i].overlay = { text, colorHex: o.colorHex };
      });
    }
    return { screens, knobs: this.knobTargets(world), leds: this.leds(world, lane), line: this.line(world) };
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
    if (this.mode === 'video') return `Video · ${titleCase(world.videoModules[this.video]?.title ?? 'no video')}`;
    if (this.mode === 'scene') return `Scenes · Lane ${this.lane + 1}`;
    return `Play · ${VIEW_NAMES[this.padView]} · Lane ${this.lane + 1}`;
  }

  private leds(world: MaschineWorld, lane: MaschineLaneWorld): Uint8Array {
    const leds = new Uint8Array(MASCHINE_LED_COUNT);
    const white = (led: number, state: MaschineLedStateValue | null) => {
      leds[led] = state === null ? 0 : maschineLedByte(MaschineColour.White, state);
    };
    const { Dim, Bright } = MaschineLedState;

    white(MaschineLed.CHANNEL, Bright);
    white(MaschineLed.PLAY, world.running ? Bright : Dim);
    white(MaschineLed.STOP, Dim);
    const views: Array<[number, MaschinePlayView]> = [
      [MaschineLed.PAD_MODE, 'pad'],
      [MaschineLed.KEYBOARD, 'keyboard'],
      [MaschineLed.CHORDS, 'chord'],
      [MaschineLed.STEP, 'step'],
    ];
    for (const [led, v] of views) white(led, this.mode === 'play' && this.padView === v ? Bright : Dim);
    if (this.mode !== 'video') {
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

    for (let pad = 0; pad < MASCHINE_PADS; pad++) leds[MASCHINE_LED_PAD + pad] = this.padLed(pad, world, lane);
    return leds;
  }

  private padLed(pad: number, world: MaschineWorld, lane: MaschineLaneWorld): number {
    const { Dim, DimFlash, Bright, BrightFlash } = MaschineLedState;
    const played = (colour: number, defined: boolean, playing: boolean, queued: boolean) => {
      if (!defined) return 0;
      return maschineLedByte(colour, playing ? BrightFlash : queued ? DimFlash : Dim);
    };
    if (this.mode === 'scene') {
      return played(MaschineColour.Green, !!world.scenes[pad], world.scenePlaying === pad, world.sceneQueued === pad);
    }
    if (this.mode === 'video') {
      return played(MaschineColour.Purple, !!world.looks[pad], world.lookPlaying === pad, world.lookQueued === pad);
    }
    const laneColour = nearestMaschineColour(lane.colorHex);
    switch (this.padView) {
      case 'pad': {
        const state = lane.clips[pad] ?? 'empty';
        if (state === 'rec-active') return maschineLedByte(MaschineColour.Red, BrightFlash);
        if (state === 'rec-armed') return maschineLedByte(MaschineColour.Red, Dim);
        return played(laneColour, state !== 'empty', state === 'playing', state === 'queued');
      }
      case 'keyboard':
      case 'chord': {
        if (this.held.has(pad)) return maschineLedByte(MaschineColour.White, Bright);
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
        if (clip.playhead === step) return maschineLedByte(MaschineColour.White, Bright);
        const notes = clip.notes.filter((n) => n.step === step);
        if (notes.some((n) => n.midi === this.stepNote)) return maschineLedByte(laneColour, Bright);
        if (notes.length) return maschineLedByte(laneColour, Dim);
        return maschineLedByte(MaschineColour.Grey, Dim);
      }
    }
  }
}

function titleCase(s: string): string {
  return s.length ? s[0] + s.slice(1).toLowerCase() : s;
}
