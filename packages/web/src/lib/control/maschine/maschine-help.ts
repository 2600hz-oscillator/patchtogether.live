// MASCHINE+ HELP — what every control does right now, for the help pages the
// owner asked for on 2026-12-24: "smart on-screen help menus sort of like we
// have in Push2, on any given view if we hold IDEA button it shoyld show us a
// mapping of what all the buttons currently do in that mode, using both screens
// intelligently … if we're holding IDEA we can turn the l/r/u/d encoder
// clockwise to move through help menus".
//
// HOW THE TWO SCREENS ARE SHARED (my layout, not ruled on). Each screen
// describes the side of the panel it sits over:
//
//   left screen   the buttons on the left: CHANNEL, the page arrows, the
//                 transport (PLAY, STOP, RESTART, REC, SHIFT), TEMPO, TAP,
//                 VOLUME and A-H.
//   right screen  the pad side: the pads, the buttons that pick what they do,
//                 SELECT, DUPLICATE, SCENE, PATTERN, MUTE, SOLO, FIXED VEL,
//                 NOTE REPEAT, the 4-D encoder, the knobs, and what the pad
//                 lights mean.
//
// Along the top of each screen, what its four buttons above do; along the
// bottom, what its four knobs below turn. The lines in between page: turning
// the encoder clockwise shows the next page and wraps round.
//
// PURE. The modes (maschine-modes.ts) describe where they are in a
// `MaschineHelpContext`; this file turns that into pages. Each line names the
// presses it describes (`press`), so a test can hold every line against what
// those presses really do (maschine-help.test.ts).

import { MASCHINE_SCREEN_BUTTONS, MaschineButton } from './maschine-protocol';
import type { MaschineDesignHelpFacts } from './maschine-design';
import { MASCHINE_MATRIX_TAKEN_HEX } from './maschine-matrix';

/** A press of any pad, in `press`. */
export const HELP_PAD = -1;
/** A turn of the 4-D encoder, in `press`. */
export const HELP_TURN = -2;

/** Lines in the middle of one screen on one page. */
export const MASCHINE_HELP_LINES = 9;

export interface MaschineHelpLine {
  /** The control, as the panel prints it: "SHIFT + REC". */
  keys: string;
  /** What it does, in plain words. */
  does: string;
  /** The presses this line describes, each a chord of button ids with the
   *  held buttons first (HELP_PAD for a pad, HELP_TURN for the encoder). */
  press?: ReadonlyArray<readonly number[]>;
  /** For a line about a light: its colour, and how it lights. */
  light?: { hex: string; dim?: boolean; flash?: boolean };
}

export interface MaschineHelpScreen {
  /** ASCII; the device draws it top left. */
  title: string;
  accentHex: string;
  /** The four buttons above this screen, left to right: what each does, or null. */
  above: Array<string | null>;
  /** Which of `above` is lit as picked, or -1. */
  abovePicked: number;
  /** The four knobs below: one label each, or one label across all four. */
  below: { cells: Array<string | null> } | { span: string } | null;
  lines: MaschineHelpLine[];
  page: number;
  pages: number;
  /** The line the last press is on (a press while the help is up), lit. */
  focus?: number;
  /** The button above the screen the last press was, lit. */
  focusAbove?: number;
  /** Across the top: what the last press does, when it is on no line. */
  note?: string;
}

export interface MaschineHelpPage {
  screens: [MaschineHelpScreen, MaschineHelpScreen];
}

/** Where the modes are, as the help needs to know it. */
export interface MaschineHelpContext {
  mode: 'play' | 'video' | 'scene';
  padView: 'pad' | 'keyboard' | 'chord' | 'step';
  /** 0-based. */
  lane: number;
  laneHex: string;
  /** Lanes 1-8 that have modules in them. */
  lanesWithModules: readonly boolean[];
  /** The modules on the left and right screens. */
  modules: [string | null, string | null];
  /** The video modules the eight buttons pick in video mode, by title. */
  videoModules: readonly string[];
  /** The one on the screens now, an index into videoModules. */
  videoIndex: number;
  mono: boolean;
  /** "C4 - D#5". */
  keyRange: string;
  /** "C3": the octave the chords sit in. */
  chordRoot: string;
  /** The note STEP writes, "C4". */
  stepNote: string;
  /** The clip STEP edits (1-based), or null. */
  stepClip: number | null;
  /** The clip is longer than the 16 pads. */
  stepPages: boolean;
  /** Step pads are held. */
  stepHeld: boolean;
  /** SHIFT+STOP was pressed once: waiting for the second. */
  confirmDelete: boolean;
  record: { phase: 'armed' | 'recording' | 'overdubbing'; overdub: boolean; lane: number } | null;
  /** The video module on the screens, or null. */
  video: string | null;
  /** The clock's tempo, "120", or null with no clock. */
  bpm: string | null;
  /** The lane has a volume on the mixer, for VOLUME + turn. */
  laneVolume: boolean;
  fixedVelocity: boolean;
  /** The stage lock is on: some lines say "Locked". */
  locked: boolean;
  /** Scenes 1-8: there is one to launch, so A-H does something. */
  scenes: readonly boolean[];
  /** Design is open, over `mode`. */
  design?: MaschineDesignHelpFacts | null;
  /** NOTE REPEAT's rate, "1/16". */
  repeatRate: string;
  /** What PATTERN would paste, "clip 3, lane 1" or "a clip", or null. */
  clipboard: string | null;
  /** The colour of a clip recording on this lane. */
  recordMark: StepMark;
  /** The key's root and its other notes on the pads. */
  keyColours: { root: StepMark; inKey: StepMark };
  /** The step colours on this lane: each mark's colour and its name, which
   *  changes where the lane is that colour itself. */
  stepColours: { always: string; every: StepMark; own: StepMark; clip: StepMark };
}

export interface StepMark {
  hex: string;
  /** "Red", or "Pink" on a red lane. */
  name: string;
}

const B = MaschineButton;
const A_TO_H: readonly number[] = [B.A, B.B, B.C, B.D, B.E, B.F, B.G, B.H];
const GREEN = '#20ff40';
const PURPLE = '#a040ff';
const WHITE = '#ffffff';
const GREY = '#808080';

function line(keys: string, does: string, ...press: number[][]): MaschineHelpLine {
  return press.length ? { keys, does, press } : { keys, does };
}

function light(keys: string, does: string, hex: string, how: { dim?: boolean; flash?: boolean } = {}): MaschineHelpLine {
  return { keys, does, light: { hex, ...how } };
}

const VIEW_BUTTONS = [[B.PAD_MODE], [B.KEYBOARD], [B.CHORDS], [B.STEP]];

function titleCase(s: string): string {
  return s
    .toLowerCase()
    .split(' ')
    .map((w) => (w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(' ');
}

const VIEW_TITLE: Record<MaschineHelpContext['padView'], string> = {
  pad: 'PAD',
  keyboard: 'KEYBOARD',
  chord: 'CHORDS',
  step: 'STEP',
};

/** The left screen: CHANNEL, the arrows, the transport, the tempo and A-H. */
function leftLines(c: MaschineHelpContext): MaschineHelpLine[] {
  const out: MaschineHelpLine[] = [];
  if (c.confirmDelete) {
    out.push(line('SHIFT + STOP', 'Yes: delete this clip', [B.SHIFT, B.STOP]));
    out.push(line('Anything else', 'No: keep it'));
  }
  const next = c.mode === 'play' ? 'Go to video mode' : c.mode === 'video' ? 'Go to scene mode' : 'Back to play mode';
  const back = c.mode === 'play' ? 'Go to scene mode' : c.mode === 'video' ? 'Back to play mode' : 'Go to video mode';
  if (c.locked) out.push(line('LOCK', 'Locked: SHIFT + LOCK unlocks', [B.LOCK], [B.SHIFT, B.LOCK]));
  if (c.design) out.push(line('PLUG-IN', 'Back to where you were playing', [B.PLUGIN]));
  out.push(line('CHANNEL', next, [B.CHANNEL]));
  out.push(line('SHIFT + CHANNEL', back, [B.SHIFT, B.CHANNEL]));
  if (c.locked) return [...out, ...lockedTransport(c), ...laterLeftLines(c)];
  if (!c.design) out.push(line('PLUG-IN', c.record ? 'Design: finish the take first' : 'Design: build the rack', [B.PLUGIN]));
  out.push(line('PLAY', 'Start the clock, or stop it', [B.PLAY]));
  out.push(line('STOP', 'Stop the clock, with this help up too', [B.STOP]));
  out.push(line('RESTART', 'Every clip from its start', [B.RESTART]));
  if (c.record) {
    out.push(line('REC', 'Stop recording', [B.REC], [B.SHIFT, B.REC]));
    out.push(line('SHIFT (tap)', c.record.overdub ? 'Overdub off: stop at the loop end' : 'Overdub on: keep going round'));
    if (c.record.phase === 'armed' && c.mode !== 'video') out.push(line('Lane button', 'Before a note: record there instead'));
  } else {
    out.push(line('REC', `Record a new clip on lane ${c.lane + 1}, once through`, [B.REC]));
    out.push(line('SHIFT + REC', 'Record a new clip as an overdub', [B.SHIFT, B.REC]));
  }
  const step = c.mode === 'play' && c.padView === 'step' && !c.design;
  if (step && c.stepClip !== null && !c.confirmDelete) {
    out.push(line('SHIFT + STOP', `Delete clip ${c.stepClip} (asks first)`, [B.SHIFT, B.STOP]));
  }
  if (step && c.stepPages) {
    out.push(line('LEFT / RIGHT', 'The next or last 16 steps', [B.LEFT], [B.RIGHT]));
  }
  out.push(line('TEMPO + turn', c.bpm ? `The tempo, now ${c.bpm} (SHIFT: finely)` : 'The tempo (there is no clock)', [B.TEMPO, HELP_TURN]));
  out.push(line('TAP', 'Tap the tempo, three taps or more', [B.TAP]));
  out.push(...laterLeftLines(c));
  out.push(line('LOCK', 'For a show: no stops, no edits', [B.LOCK]));
  return out;
}

/** The left buttons that say "Locked", and PLAY, which only starts. */
function lockedTransport(c: MaschineHelpContext): MaschineHelpLine[] {
  const out = [
    line('PLAY', 'Start the clock (stopping it is locked)', [B.PLAY]),
    line('STOP, RESTART', 'Locked', [B.STOP], [B.RESTART]),
    line('REC, TAP', 'Locked', [B.REC], [B.SHIFT, B.REC], [B.TAP]),
    line('TEMPO + turn', 'Locked', [B.TEMPO, HELP_TURN]),
    line('PLUG-IN, BROWSER', 'Locked', [B.PLUGIN], [B.BROWSER]),
  ];
  if (c.mode === 'play' && c.padView === 'step' && c.stepPages) {
    out.push(line('LEFT / RIGHT', 'The next or last 16 steps', [B.LEFT], [B.RIGHT]));
  }
  return out;
}

/** The left screen's last lines, locked or not. */
function laterLeftLines(c: MaschineHelpContext): MaschineHelpLine[] {
  const out: MaschineHelpLine[] = [];
  if (c.laneVolume) out.push(line('VOLUME + turn', 'This lane’s volume; the knobs: all 8', [B.VOLUME, HELP_TURN]));
  const lit = A_TO_H.filter((_, i) => c.scenes[i]);
  if (lit.length) out.push(line('A - H', 'Scenes 1-8 (twice quickly: now)', ...lit.map((b) => [b])));
  if (lit.length < A_TO_H.length) out.push(line('Dark A - H', 'No scene there: does nothing'));
  return out;
}

/** The 4-D encoder's tilts, where the screens show the lane. */
function laneTilts(): MaschineHelpLine[] {
  return [
    line('ENCODER < >', 'Move along the lane’s modules', [B.ENCODER_LEFT], [B.ENCODER_RIGHT]),
    line('ENCODER ^ v', 'More of their controls', [B.ENCODER_UP], [B.ENCODER_DOWN]),
  ];
}

const laneChords = (held: number): number[][] => MASCHINE_SCREEN_BUTTONS.map((b) => [held, b]);

/** Play mode, every view: the buttons that pick a clip with a pad. */
function clipLines(c: MaschineHelpContext): MaschineHelpLine[] {
  if (c.locked) {
    return [
      line('SELECT + pad', 'See its steps (a dark pad: locked)', [B.SELECT, HELP_PAD]),
      line('DUPLICATE + pad', 'Locked', [B.DUPLICATE, HELP_PAD]),
      line('SCENE, PATTERN + pad', 'Locked', [B.SCENE, HELP_PAD], [B.PATTERN, HELP_PAD]),
    ];
  }
  return [
    line('SELECT + pad', 'Edit its steps (dark pad: a new clip)', [B.SELECT, HELP_PAD]),
    line('DUPLICATE + 2 pads', 'Copy the first pad’s clip to the second', [B.DUPLICATE, HELP_PAD]),
    line('SCENE + pad', 'Copy that clip', [B.SCENE, HELP_PAD]),
    line('PATTERN + pad', c.clipboard ? `Paste ${c.clipboard} there` : 'Paste into that pad', [B.PATTERN, HELP_PAD]),
  ];
}

/** SHIFT+pad: undo and redo everywhere; the clip edits in PAD MODE and STEP;
 *  semitone and octave where there are keys or a note to move. */
function shiftPadLines(c: MaschineHelpContext): MaschineHelpLine[] {
  const pad = (does: string) => line('SHIFT + pad', does, [B.SHIFT, HELP_PAD]);
  if (c.locked) return [pad(c.mode === 'play' && c.padView !== 'pad' ? 'Locked, but for 13-16' : 'Locked')];
  if (c.mode !== 'play') return [pad('1: undo, 2: redo')];
  if (c.padView === 'keyboard' || c.padView === 'chord') return [pad('1: undo, 2: redo, 13-16: move the keys')];
  return [
    pad(c.stepClip === null ? 'As printed (this lane has no clip yet)' : `As printed, on clip ${c.stepClip}`),
    light(`${c.recordMark.name}, SHIFT held`, 'Clear, Clear auto, Paste: they delete', c.recordMark.hex),
  ];
}

/** The buttons that work the same everywhere, Design included. */
function laneLines(c: MaschineHelpContext): MaschineHelpLine[] {
  return [
    line('MUTE + lane button', 'Mute that lane, or hear it again', ...laneChords(B.MUTE)),
    line('SOLO + lane button', 'Hear only that lane; again: hear all', ...laneChords(B.SOLO)),
    line('FIXED VEL', `Pads play at one level (now ${c.fixedVelocity ? 'on' : 'off'})`, [B.FIXED_VEL]),
  ];
}

/** Every mode: SHIFT+pad, MUTE, SOLO, FIXED VEL and the knobs. */
function everywhereLines(c: MaschineHelpContext): MaschineHelpLine[] {
  return [
    ...shiftPadLines(c),
    ...laneLines(c),
    line('Touch a knob', 'See its name and value, big'),
    line('SHIFT + knob', 'Turn it finely'),
  ];
}

/** KEYBOARD, and CHORDS on a mono lane: the keys' colours. */
function keyLights(c: MaschineHelpContext): MaschineHelpLine[] {
  const { root, inKey } = c.keyColours;
  return [
    light(root.name, 'The key’s own note', root.hex),
    light(inKey.name, 'In the key', inKey.hex),
    light('Grey, dim', 'Not in the key', GREY, { dim: true }),
  ];
}

/** KEYBOARD and CHORDS: hold NOTE REPEAT. */
function repeatLines(c: MaschineHelpContext): MaschineHelpLine[] {
  return [
    line('NOTE REPEAT + pads', `Hold both: the notes repeat (${c.repeatRate})`, [B.NOTE_REPEAT, HELP_PAD]),
    line('NOTE REPEAT + turn', 'How fast they repeat', [B.NOTE_REPEAT, HELP_TURN]),
  ];
}

/** Design with an edit open: what is left to decide, and how to get out. */
function draftLines(c: MaschineHelpContext, d: MaschineDesignHelpFacts): MaschineHelpLine[] {
  if (d.draft === 'connect') {
    return [
      line('Buttons 2-4', 'The side to connect', [B.BUTTON_2], [B.BUTTON_3], [B.BUTTON_4]),
      line('PUSH ENCODER', d.push, [B.PUSH_ENCODER]),
      line('SHIFT + pad 1', 'Drop this; the rack stays as it is', [B.SHIFT, HELP_PAD]),
      ...laneLines(c),
      line('PAD MODE … STEP', 'Drop this and go back to play mode', ...VIEW_BUTTONS),
    ];
  }
  const turn = d.draft === 'add' ? 'The next module in the list' : d.draft === 'move' ? 'Move it, a place a click' : 'The next page';
  return [
    ...(d.several ? [line('TURN or ^ v', turn, [HELP_TURN], [B.ENCODER_UP], [B.ENCODER_DOWN])] : []),
    line('PUSH ENCODER', d.push, [B.PUSH_ENCODER]),
    ...(d.draft === 'add' ? [line('SHIFT + knob 8', 'Ten modules at a time')] : []),
    line('SHIFT + pad 1', 'Drop this; the rack stays as it is', [B.SHIFT, HELP_PAD]),
    line('Pads', 'Nothing, until you are out of this'),
    ...laneLines(c),
    line('PAD MODE … STEP', 'Drop this and go back to play mode', ...VIEW_BUTTONS),
  ];
}

/** Matrix: two modules, and the pads as the crossings of their jacks. */
function matrixLines(c: MaschineHelpContext, d: MaschineDesignHelpFacts): MaschineHelpLine[] {
  const rest = [
    line('SHIFT + pad', '1: undo, 2: redo, anything in the app', [B.SHIFT, HELP_PAD]),
    ...laneLines(c),
    line('PAD MODE … STEP', 'Back to play mode, with those pads', ...VIEW_BUTTONS),
  ];
  if (d.matrix === 'cables') return [line('TURN or ^ v', 'The next cable', [HELP_TURN], [B.ENCODER_UP], [B.ENCODER_DOWN]), line('Pads', 'Nothing here'), line('PUSH ENCODER', d.push, [B.PUSH_ENCODER]), ...rest];
  return [
    line('Pad', 'Pick a crossing: row out, column in', [HELP_PAD]),
    line('^ v', 'The output above or below', [B.ENCODER_UP], [B.ENCODER_DOWN]),
    line('TURN or < >', 'The next input', [HELP_TURN], [B.ENCODER_LEFT], [B.ENCODER_RIGHT]),
    line('PUSH ENCODER', d.push, [B.PUSH_ENCODER]),
    line('< > buttons', 'Four inputs on or back', [B.LEFT], [B.RIGHT]),
    line('SHIFT + < >', 'Four outputs on or back', [B.SHIFT, B.LEFT], [B.SHIFT, B.RIGHT]),
    line('Knob 3, 7', 'Only some jacks: a kind, or a named part'),
    line('SHIFT + knob 4, 8', 'Four jacks at a time'),
    ...rest,
    line('Touch a knob', 'See the whole name'),
    light('Bright', 'Connected, in the cable’s colour', WHITE),
    light('Orange', 'That input has a cable already', MASCHINE_MATRIX_TAKEN_HEX),
    light('White, dim', 'Free', WHITE, { dim: true }),
    light('Colour, dim', 'Free; that output has other cables', d.placeHex, { dim: true }),
    light('Off', 'These two do not go together', '#000000'),
  ];
}

/** Design: the pad map, then the rest of the pad side. */
function designLines(c: MaschineHelpContext, d: MaschineDesignHelpFacts): MaschineHelpLine[] {
  if (d.draft) return draftLines(c, d);
  if (d.matrix) return matrixLines(c, d);
  const pads = d.picker ? 'Look there for the other end' : 'Go there';
  return [
    line('Pads 1-8', `Lanes 1-8. ${pads}`, [HELP_PAD]),
    line('Pad 9', 'The video area'),
    line('Pad 10, MIXER', 'The mixer', [B.MIXER]),
    line('Pad 11', 'Synesthesia'),
    line('Pad 12', 'Recorderbox'),
    line('Pads 13, 14', 'Sends 1 and 2'),
    line('Pad 15', 'The clip player'),
    line('Pad 16', 'Output 1, the main picture'),
    ...(d.several ? [line('TURN or ^ v', `The next module in ${d.place}`, [HELP_TURN], [B.ENCODER_UP], [B.ENCODER_DOWN])] : []),
    line('PUSH ENCODER', d.push, [B.PUSH_ENCODER]),
    ...(d.details ? [line('Knob 8', 'More on the right screen')] : []),
    ...(d.picker
      ? [line('BROWSER', d.add ? 'Add a module here, and come back' : 'Nothing is added here', [B.BROWSER])]
      : [
          line('BROWSER', d.add ? 'Add a module here' : 'Nothing is added here', [B.BROWSER]),
          line('ERASE', d.remove ? 'Remove the picked module; it asks first' : 'Remove a module: none is picked', [B.ERASE]),
        ]),
    line('SHIFT + pad', '1: undo, 2: redo, anything in the app', [B.SHIFT, HELP_PAD]),
    ...laneLines(c),
    line('Touch a knob', 'See the whole name'),
    line('PAD MODE … STEP', 'Back to play mode, with those pads', ...VIEW_BUTTONS),
    light('Bright', 'Where you are', d.placeHex),
    light('Dim', 'There is something there', d.placeHex, { dim: true }),
    light('White', 'You are holding it', WHITE),
  ];
}

/** The right screen: the pads and what picks them, the encoder, the lights. */
function rightLines(c: MaschineHelpContext): MaschineHelpLine[] {
  if (c.design) return designLines(c, c.design);
  if (c.mode === 'video') {
    return [
      line('Pad', 'Bring on its video look at the loop end', [HELP_PAD]),
      line('Pad twice quickly', 'Bring it on now'),
      line('TURN or < >', 'Next or last video module', [HELP_TURN], [B.ENCODER_LEFT], [B.ENCODER_RIGHT]),
      line('PUSH ENCODER', 'Back to the main output', [B.PUSH_ENCODER]),
      line('ENCODER ^ v', 'More of its controls', [B.ENCODER_UP], [B.ENCODER_DOWN]),
      line('PAD MODE … STEP', 'Back to play mode, with those pads', ...VIEW_BUTTONS),
      ...everywhereLines(c),
      light('Purple, dim', 'A saved look', PURPLE, { dim: true }),
      light('Purple', 'The look on now', PURPLE),
      light('Flashing', 'Waiting to come on', PURPLE, { flash: true }),
    ];
  }
  if (c.mode === 'scene') {
    return [
      line('Pad', 'Launch that scene at the loop end', [HELP_PAD]),
      line('Pad twice quickly', 'Launch it now'),
      line('Dark pad', c.locked ? 'Locked' : 'Stop all at the loop end; scene flashes'),
      ...laneTilts(),
      line('PAD MODE … STEP', 'Back to play mode, with those pads', ...VIEW_BUTTONS),
      ...everywhereLines(c),
      light('Green, dim', 'A scene', GREEN, { dim: true }),
      light('Green', 'Playing', GREEN),
      light('Flashing', 'Waiting to start', GREEN, { flash: true }),
    ];
  }
  const views = line('PAD MODE … STEP', 'What the pads do', ...VIEW_BUTTONS);
  switch (c.padView) {
    case 'pad':
      return [
        line('Pad', 'Launch its clip at the loop end', [HELP_PAD]),
        line('Pad twice quickly', 'Launch it now'),
        line('Dark or playing pad', c.locked ? 'Locked' : 'Stop the lane at the loop end'),
        ...clipLines(c),
        ...everywhereLines(c),
        views,
        ...laneTilts(),
        light('Lane colour, dim', 'A clip', c.laneHex, { dim: true }),
        light('Lane colour', 'Playing', c.laneHex),
        light('Flashing', 'Waiting to start', c.laneHex, { flash: true }),
        light(c.recordMark.name, 'Recording audio', c.recordMark.hex, { flash: true }),
      ];
    case 'keyboard':
      return [
        line('Pads', `Play notes: ${c.keyRange}`, [HELP_PAD]),
        line('TURN ENCODER', 'Move the keys a semitone', [HELP_TURN]),
        line('PUSH ENCODER', 'Back to C4 at the bottom left', [B.PUSH_ENCODER]),
        ...repeatLines(c),
        ...clipLines(c),
        ...everywhereLines(c),
        views,
        ...laneTilts(),
        ...keyLights(c),
        light('White', c.record ? 'You hold it, or the take plays it now' : 'You are holding it', WHITE),
      ];
    case 'chord':
      if (c.mono) {
        return [
          line('Pads', `One note at a time: ${c.keyRange}`, [HELP_PAD]),
          line('TURN ENCODER', 'Move the keys a semitone', [HELP_TURN]),
          ...repeatLines(c),
          ...clipLines(c),
          ...everywhereLines(c),
          views,
          ...laneTilts(),
          ...keyLights(c),
        ];
      }
      return [
        line('Lower 8 pads', `The key’s chords, from ${c.chordRoot}`, [HELP_PAD]),
        line('Upper 8 pads', 'The same chords with a seventh'),
        line('TURN ENCODER', 'Up or down an octave', [HELP_TURN]),
        ...repeatLines(c),
        ...clipLines(c),
        ...everywhereLines(c),
        views,
        ...laneTilts(),
        light(c.keyColours.root.name, 'The key’s own chord', c.keyColours.root.hex),
        light(c.keyColours.inKey.name, 'Chords', c.keyColours.inKey.hex),
        light(`${c.keyColours.inKey.name}, dim`, 'Sevenths', c.keyColours.inKey.hex, { dim: true }),
      ];
    case 'step': {
      const s = c.stepColours;
      const out: MaschineHelpLine[] = c.stepClip === null
        ? [line('Pads', 'No note clip on this lane yet')]
        : c.locked
        ? [line('Pad', 'Locked: the steps only show', [HELP_PAD])]
        : [
            line('Pad', `Turn the step on or off (${c.stepNote})`, [HELP_PAD]),
            line('Hold pads + knob 5', 'Their chance'),
            line('Hold pads + knob 6', 'How often they play'),
            line('Hold pads + knob 7', 'Their velocity'),
            line('Hold pads + knob 8', 'How long they last'),
          ];
      out.push(
        line('TURN ENCODER', `Pick the note and hear it (${c.stepNote})`, [HELP_TURN]),
        ...clipLines(c),
        ...everywhereLines(c),
        views,
        ...laneTilts(),
        light('Lane colour', 'Plays every time', s.always),
        light('White', 'Where the clip is now', WHITE),
        light(`${s.every.name}, dim`, 'Plays only some loops', s.every.hex, { dim: true }),
        light(`${s.own.name}, dim`, 'Has its own chance', s.own.hex, { dim: true }),
        light(`${s.clip.name}, dim`, 'Plays at the clip’s chance', s.clip.hex, { dim: true }),
        light('Grey', 'Another note is on the step', GREY),
        light('Grey, dim', 'An empty step', GREY, { dim: true }),
      );
      return out;
    }
  }
}

function laneButtons(c: MaschineHelpContext, screen: 0 | 1): Array<string | null> {
  if (c.design) return c.design.keys.slice(screen * 4, screen * 4 + 4);
  return Array.from({ length: 4 }, (_, i) => {
    const lane = screen * 4 + i;
    if (c.mode === 'video') {
      const v = c.videoModules[lane];
      return v ? titleCase(v) : null;
    }
    if (c.record?.phase === 'armed' && !c.locked) return lane === c.record.lane ? `Recording lane ${lane + 1}` : `Record lane ${lane + 1}`;
    return c.lanesWithModules[lane] || lane === c.lane ? `Lane ${lane + 1}` : `Lane ${lane + 1}, empty`;
  });
}

function knobs(c: MaschineHelpContext, screen: 0 | 1): MaschineHelpScreen['below'] {
  if (c.design) {
    return { cells: c.design.knobs.slice(screen * 4, screen * 4 + 4) };
  }
  if (screen === 1 && c.stepHeld) return { cells: ['Chance', 'How often', 'Velocity', 'Length'] };
  if (screen === 1 && c.record && c.mode !== 'video' && c.locked) return { span: 'Knobs 5-8: Locked' };
  if (screen === 1 && c.record && c.mode !== 'video') return { cells: ['Division', 'Length', 'Key', '< halve  double >'] };
  if (c.mode === 'video') return c.video ? { span: `Knobs ${screen ? '5-8' : '1-4'}: ${titleCase(c.video)}` } : null;
  const m = c.modules[screen];
  return m ? { span: `Knobs ${screen ? '5-8' : '1-4'}: ${titleCase(m)}` } : null;
}

/** At most MASCHINE_TITLE_MAX (24) characters: "HELP STEP CLIP 16 LANE 8". */
function headTitle(c: MaschineHelpContext): string {
  if (c.design) return `HELP DESIGN ${c.design.draft ? c.design.draft.toUpperCase() : c.design.picker ? 'PICK' : c.design.matrix === 'cables' ? 'CABLES' : c.design.matrix ? 'MATRIX' : 'RACK'}`;
  if (c.mode === 'video') return 'HELP VIDEO';
  if (c.mode === 'scene') return `HELP SCENES LANE ${c.lane + 1}`;
  const clip = c.padView === 'step' && c.stepClip !== null ? ` CLIP ${c.stepClip}` : '';
  return `HELP ${VIEW_TITLE[c.padView]}${clip} LANE ${c.lane + 1}`;
}

/** Every help page for where the modes are now. Always at least one. */
export function maschineHelp(c: MaschineHelpContext): MaschineHelpPage[] {
  const left = leftLines(c);
  const right = rightLines(c);
  const pages = Math.max(1, Math.ceil(left.length / MASCHINE_HELP_LINES), Math.ceil(right.length / MASCHINE_HELP_LINES));
  const accent = c.design ? c.design.placeHex : c.mode === 'video' ? PURPLE : c.mode === 'scene' ? GREEN : c.laneHex;
  const picked = c.design ? c.design.picked : c.mode === 'video' ? c.videoIndex : c.record?.phase === 'armed' && !c.locked ? -1 : c.lane;
  return Array.from({ length: pages }, (_, page) => {
    const screen = (i: 0 | 1, lines: MaschineHelpLine[]): MaschineHelpScreen => ({
      title: i === 0 ? headTitle(c) : `HELP ${page + 1}/${pages}`,
      accentHex: accent,
      above: laneButtons(c, i),
      abovePicked: picked >= i * 4 && picked < i * 4 + 4 ? picked - i * 4 : -1,
      below: knobs(c, i),
      lines: lines.slice(page * MASCHINE_HELP_LINES, (page + 1) * MASCHINE_HELP_LINES),
      page,
      pages,
    });
    return { screens: [screen(0, left), screen(1, right)] };
  });
}

/** Every press a page set describes, buttons 1-8 included (they sit in
 *  `above`), for the tests. */
export function maschineHelpPresses(pages: readonly MaschineHelpPage[]): number[][] {
  const out: number[][] = [];
  for (const p of pages) {
    p.screens.forEach((s, i) => {
      s.above.forEach((a, k) => {
        if (a) out.push([MASCHINE_SCREEN_BUTTONS[i * 4 + k]!]);
      });
      for (const l of s.lines) for (const chord of l.press ?? []) out.push([...chord]);
    });
  }
  return out;
}
