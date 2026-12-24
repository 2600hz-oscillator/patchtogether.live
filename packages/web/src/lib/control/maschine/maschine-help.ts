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
//                 transport (PLAY, REC, STOP, SHIFT) and A-H.
//   right screen  the pad side: the pads, the buttons that pick what they do,
//                 SCENE and PATTERN, the 4-D encoder, and what the pad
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
  record: { phase: 'armed' | 'recording' | 'overdubbing'; overdub: boolean } | null;
  picking: boolean;
  /** The video module on the screens, or null. */
  video: string | null;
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
const RED = '#ff2020';
const GREEN = '#20ff40';
const PURPLE = '#a040ff';
const YELLOW = '#fff020';
const ORANGE = '#ffa040';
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

/** The left screen: CHANNEL, the arrows, the transport and A-H. */
function leftLines(c: MaschineHelpContext): MaschineHelpLine[] {
  const out: MaschineHelpLine[] = [];
  if (c.confirmDelete) {
    out.push(line('SHIFT + STOP', 'Yes: delete the notes in this clip', [B.SHIFT, B.STOP]));
    out.push(line('Anything else', 'No: keep them'));
  }
  if (c.picking) out.push(line('REC', 'Never mind', [B.REC], [B.SHIFT, B.REC]));
  const next = c.mode === 'play' ? 'Go to video mode' : c.mode === 'video' ? 'Go to scene mode' : 'Back to play mode';
  out.push(line('CHANNEL', next, [B.CHANNEL]));
  out.push(line('PLAY / STOP', 'Start or stop the transport', [B.PLAY], [B.STOP]));
  if (c.record) {
    out.push(line('REC', 'Stop recording', [B.REC], [B.SHIFT, B.REC]));
    out.push(line('SHIFT (tap)', c.record.overdub ? 'Overdub off: stop at the loop end' : 'Overdub on: keep going round'));
  } else if (!c.picking) {
    const where = c.mode === 'play' && (c.padView === 'keyboard' || c.padView === 'chord') ? 'on this lane' : 'pick a lane';
    out.push(line('REC', `Record a new clip once through (${where})`, [B.REC]));
    out.push(line('SHIFT + REC', 'Record a new clip as an overdub', [B.SHIFT, B.REC]));
  }
  if (c.mode === 'play' && c.padView === 'step' && c.stepClip !== null && !c.confirmDelete) {
    out.push(line('SHIFT + STOP', `Delete the notes in clip ${c.stepClip} (asks first)`, [B.SHIFT, B.STOP]));
  }
  if (c.mode === 'play' && c.padView === 'step' && c.stepPages) {
    out.push(line('LEFT / RIGHT', 'The next or last 16 steps', [B.LEFT], [B.RIGHT]));
  }
  out.push(line('A - H', 'Scenes 1-8 (twice quickly: now)', [B.A], [B.B], [B.C], [B.D], [B.E], [B.F], [B.G], [B.H]));
  return out;
}

/** The 4-D encoder's tilts, where the screens show the lane. */
function laneTilts(): MaschineHelpLine[] {
  return [
    line('ENCODER < >', 'Move along the lane’s modules', [B.ENCODER_LEFT], [B.ENCODER_RIGHT]),
    line('ENCODER ^ v', 'More of their controls', [B.ENCODER_UP], [B.ENCODER_DOWN]),
  ];
}

const CLIPBOARD_LINES = (heldShowsClips: boolean): MaschineHelpLine[] => [
  line('SCENE + pad', heldShowsClips ? 'Copy that clip (pads show clips)' : 'Copy that clip', [B.SCENE, HELP_PAD]),
  line('PATTERN + pad', 'Paste into that pad', [B.PATTERN, HELP_PAD]),
];

/** The right screen: the pads and what picks them, the encoder, the lights. */
function rightLines(c: MaschineHelpContext): MaschineHelpLine[] {
  if (c.mode === 'video') {
    return [
      line('Pad', 'Bring on its video look at the loop end', [HELP_PAD]),
      line('Pad twice quickly', 'Bring it on now'),
      line('TURN or < >', 'Next or last video module', [HELP_TURN], [B.ENCODER_LEFT], [B.ENCODER_RIGHT]),
      line('PUSH ENCODER', 'Back to the main output', [B.PUSH_ENCODER]),
      line('ENCODER ^ v', 'More of its controls', [B.ENCODER_UP], [B.ENCODER_DOWN]),
      line('PAD MODE … STEP', 'Back to play mode, with those pads', ...VIEW_BUTTONS),
      light('Purple', 'A saved look', PURPLE, { dim: true }),
      light('Flashing', 'Waiting to start (dim) or on (bright)', PURPLE, { flash: true }),
    ];
  }
  if (c.mode === 'scene') {
    return [
      line('Pad', 'Launch that scene at the loop end', [HELP_PAD]),
      line('Pad twice quickly', 'Launch it now'),
      line('Dark pad', 'Stop everything at the loop end'),
      ...laneTilts(),
      line('PAD MODE … STEP', 'Back to play mode, with those pads', ...VIEW_BUTTONS),
      light('Green', 'A scene', GREEN, { dim: true }),
      light('Flashing', 'Waiting to start (dim) or playing (bright)', GREEN, { flash: true }),
    ];
  }
  const views = line('PAD MODE … STEP', 'What the pads do', ...VIEW_BUTTONS);
  switch (c.padView) {
    case 'pad':
      return [
        line('Pad', 'Launch its clip at the loop end', [HELP_PAD]),
        line('Pad twice quickly', 'Launch it now'),
        line('Dark pad', 'Stop the lane at the loop end'),
        line('SHIFT + pad', 'Edit that clip (a dark pad: new clip)', [B.SHIFT, HELP_PAD]),
        ...CLIPBOARD_LINES(false),
        views,
        ...laneTilts(),
        light('Lane colour', 'A clip', c.laneHex, { dim: true }),
        light('Flashing', 'Waiting to start (dim) or playing (bright)', c.laneHex, { flash: true }),
        light('Red', 'Recording audio', RED),
      ];
    case 'keyboard':
      return [
        line('Pads', `Play notes: ${c.keyRange}`, [HELP_PAD]),
        line('TURN ENCODER', 'Move the keys a semitone', [HELP_TURN]),
        line('PUSH ENCODER', 'Back to C4 at the bottom left', [B.PUSH_ENCODER]),
        ...CLIPBOARD_LINES(true),
        views,
        ...laneTilts(),
        light('Red', 'The key’s own note', RED),
        light('Yellow', 'In the key (dim: not in it)', YELLOW),
        light('White', c.record ? 'You hold it, or the take plays it now' : 'You are holding it', WHITE),
      ];
    case 'chord':
      if (c.mono) {
        return [
          line('Pads', `One note at a time: ${c.keyRange}`, [HELP_PAD]),
          line('TURN ENCODER', 'Move the keys a semitone', [HELP_TURN]),
          ...CLIPBOARD_LINES(true),
          views,
          ...laneTilts(),
          light('Red', 'The key’s own note', RED),
          light('Yellow', 'In the key (dim: not in it)', YELLOW),
        ];
      }
      return [
        line('Lower 8 pads', `The key’s chords, from ${c.chordRoot}`, [HELP_PAD]),
        line('Upper 8 pads', 'The same chords with a seventh'),
        line('TURN ENCODER', 'Up or down an octave', [HELP_TURN]),
        ...CLIPBOARD_LINES(true),
        views,
        ...laneTilts(),
        light('Red', 'The key’s own chord', RED),
        light('Yellow', 'Chords', YELLOW),
        light('Orange', 'Sevenths', ORANGE),
      ];
    case 'step': {
      const s = c.stepColours;
      const out: MaschineHelpLine[] = c.stepClip === null
        ? [line('Pads', 'No note clip on this lane yet')]
        : [
            line('Pad', `Turn the step on or off (${c.stepNote})`, [HELP_PAD]),
            line('Hold pads + knob 5', 'Their chance'),
            line('Hold pads + knob 6', 'How often they play'),
          ];
      out.push(
        line('TURN ENCODER', `Pick the note (now ${c.stepNote})`, [HELP_TURN]),
        ...CLIPBOARD_LINES(true),
        views,
        ...laneTilts(),
        light('Lane colour', 'Plays every time', s.always),
        light('White', 'Where the clip is now', WHITE),
        light(s.every.name, 'Plays only some loops', s.every.hex),
        light(s.own.name, 'Has its own chance', s.own.hex),
        light(s.clip.name, 'Plays at the clip’s chance', s.clip.hex),
        light('Dim', 'Another note is on the step', s.always, { dim: true }),
        light('Grey', 'An empty step', GREY, { dim: true }),
      );
      return out;
    }
  }
}

function laneButtons(c: MaschineHelpContext, screen: 0 | 1): Array<string | null> {
  return Array.from({ length: 4 }, (_, i) => {
    const lane = screen * 4 + i;
    if (c.picking) return `Record lane ${lane + 1}`;
    if (c.mode === 'video') return null;
    return c.lanesWithModules[lane] || lane === c.lane ? `Lane ${lane + 1}` : `Lane ${lane + 1}, empty`;
  });
}

function knobs(c: MaschineHelpContext, screen: 0 | 1): MaschineHelpScreen['below'] {
  if (screen === 1 && c.stepHeld) return { cells: ['Chance', 'How often', null, null] };
  if (screen === 1 && c.record && c.mode !== 'video') return { cells: ['Division', 'Length', 'Key', '< halve  double >'] };
  if (c.mode === 'video') return c.video ? { span: `Knobs ${screen ? '5-8' : '1-4'}: ${titleCase(c.video)}` } : null;
  const m = c.modules[screen];
  return m ? { span: `Knobs ${screen ? '5-8' : '1-4'}: ${titleCase(m)}` } : null;
}

/** At most MASCHINE_TITLE_MAX (24) characters: "HELP STEP CLIP 16 LANE 8". */
function headTitle(c: MaschineHelpContext): string {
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
  const accent = c.mode === 'video' ? PURPLE : c.mode === 'scene' ? GREEN : c.laneHex;
  const picked = c.mode === 'video' || c.picking ? -1 : c.lane;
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
