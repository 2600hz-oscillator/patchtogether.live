// packages/web/src/lib/ui/help/tutorial.ts
//
// THE TUTORIAL (hotkey T): thirteen short slides that take a newcomer from an
// empty rack to a bass line, a kick, a picture that moves to the kick, and a
// link to send a friend.
//
// Owner request, 2026-12-19, in their words: "i want the tutorial text to be
// simple and sound as non-aI as possible, simple words that look more human
// authored." So: short sentences, plain words, say what to click and what
// happens. No "simply", no "just", no exclamation marks.
//
// ⚠ EVERY MENU STEP IS A `MenuPick`, AND EVERY PICK IS CHECKED AGAINST THE
// REGISTRY. A slide never types a menu name: it reads it from the pick, and
// `tutorial.test.ts` fails if a pick's module is not in that group under that
// name. Move a module to another menu group and the test says which slide is
// now lying.
//
// The pictures are drawn (help-svg.ts), not screenshots.
//
// PURE — no DOM, no Svelte.
import { shortcutLabel } from '$lib/graph/shortcuts';
import { FULL_VOICES, MODULAR_COMPLEX } from '$lib/ui/module-categories';
import {
  INK,
  circle,
  keycap,
  laneInk,
  line,
  pointer,
  rect,
  shape,
  text,
  type HelpNode,
} from './help-svg';

/** One trip through the right-click "add module" menu. */
export interface MenuPick {
  /** Top row of the menu. */
  top: string;
  /** Group inside it. */
  sub: string;
  /** The module's registry type. */
  type: string;
  /** The name the menu shows for it. */
  label: string;
}

export const TUTORIAL_PICKS = {
  synth: { top: 'Audio modules', sub: FULL_VOICES, type: 'treeohvox', label: 'tree.oh.vox' },
  kick: { top: 'Audio modules', sub: FULL_VOICES, type: 'kickdrum', label: 'kick drum' },
  reverb: { top: 'Audio modules', sub: 'Effects', type: 'reverb', label: 'reverb' },
  lines: { top: 'Video modules', sub: 'Sources', type: 'lines', label: 'lines' },
} as const satisfies Record<string, MenuPick>;

const path = (p: MenuPick): string => `${p.top}, then ${p.sub}, then ${p.label}`;
const shortPath = (p: MenuPick): string => `${p.top}, ${p.sub}, ${p.label}`;

export interface TutorialSlide {
  id: string;
  title: string;
  text: readonly string[];
  picture: () => HelpNode[];
  /** The menu trips this slide asks for. */
  picks?: readonly MenuPick[];
}

export const TUTORIAL_PICTURE_SIZE = { width: 400, height: 170 } as const;

// ── picture parts ──────────────────────────────────────────────────────────

/** `n` lanes side by side; lane `hi` (0-based) is the one being pointed at. */
function lanes(n: number, hi: number): HelpNode[] {
  const out: HelpNode[] = [];
  for (let i = 0; i < n; i++) {
    const x = 20 + i * 92;
    const on = i === hi;
    out.push(
      rect(x, 10, 84, 126, {
        f: on ? '#15181d' : '#101215',
        s: on ? laneInk(i) : '#23272e',
        r: 6,
        ...(on ? {} : { d: '3 4' }),
      }),
      rect(x + 32, 142, 20, 16, { f: laneInk(i), s: laneInk(i), r: 4 }),
      text(x + 42, 154, String(i + 1), { z: 10, c: '#0b0c0e', b: true, a: 'middle' }),
    );
  }
  return out;
}

/** A module as it sits in a lane: a name and what kind of thing it is. */
function card(x: number, y: number, w: number, name: string, kind: string, ink: string = INK.audio): HelpNode[] {
  return [
    rect(x, y, w, 34, { f: '#20242a', s: '#3a414c', r: 5 }),
    rect(x, y + 3, 2.5, 28, { f: ink, s: ink, r: 0, sw: 0 }),
    text(x + 9, y + 15, name, { z: 10, c: INK.text, b: true }),
    text(x + 9, y + 27, kind, { z: 7.5, c: INK.faint, ls: '.1em' }),
  ];
}

/** The right-click menu, opened down to one item. */
function menu(x: number, y: number, pick: MenuPick): HelpNode[] {
  const rows = [pick.top, pick.sub, pick.label];
  const hi = rows.length - 1;
  const out: HelpNode[] = [rect(x, y, 150, rows.length * 19 + 10, { f: '#1f2227', s: '#4a515d', r: 6 })];
  rows.forEach((r, i) => {
    if (i === hi) out.push(rect(x + 4, y + 5 + i * 19, 142, 19, { f: '#2f3743', s: '#2f3743', r: 3 }));
    out.push(
      text(x + 12 + Math.min(i, 2) * 8, y + 18.5 + i * 19, r, {
        z: 10,
        c: i === hi ? INK.text : INK.dim,
        b: i === hi,
      }),
    );
  });
  return out;
}

/** A piece of the note grid: named rows, sixteen steps, some notes in it. */
function roll(rows: readonly string[], notes: readonly (readonly [step: number, row: number])[]): HelpNode[] {
  const STEPS = 16;
  const w = 336 / STEPS;
  const out: HelpNode[] = [];
  rows.forEach((r, ri) => {
    const y = 30 + ri * 24;
    out.push(text(35, y + 14, r, { z: 9.5, c: INK.dim, m: true, a: 'end' }));
    for (let i = 0; i < STEPS; i++)
      out.push(rect(40 + i * w, y, w - 2, 20, { f: i % 4 === 0 ? '#1b1f25' : '#15181c', s: '#23272e', r: 2 }));
  });
  for (const [step, row] of notes)
    out.push(rect(40 + step * w, 30 + row * 24, w - 2, 20, { f: INK.accent, s: INK.accent, r: 2 }));
  for (let b = 0; b < 4; b++) out.push(text(40 + b * 4 * w + 2, 22, String(b + 1), { z: 9, c: INK.faint, m: true }));
  return out;
}

/** The top line of the patch bay that opens when one module is dropped on
 *  another: which way the signal is about to go. */
function dropHead(a: string, b: string, y = 12): HelpNode[] {
  const aw = a.length * 6.6 + 14;
  return [
    rect(14, y, 372, 30, { f: '#171a1f', s: '#3a414c', r: 6 }),
    text(24, y + 19, 'DROP PATCH', { z: 8.5, c: INK.faint, ls: '.14em', m: true }),
    rect(102, y + 6, aw, 18, { f: '#10262a', s: INK.audio, r: 4 }),
    text(109, y + 18.5, a, { z: 10, c: INK.text, m: true }),
    text(102 + aw + 8, y + 19, '▶', { z: 9, c: INK.dim }),
    rect(102 + aw + 22, y + 6, b.length * 6.6 + 14, 18, { f: '#1b1526', s: INK.video, r: 4 }),
    text(102 + aw + 29, y + 18.5, b, { z: 10, c: INK.text, m: true }),
  ];
}

const P = TUTORIAL_PICKS;
/** The keys the slides name, from the shortcut table. */
const SPACE = shortcutLabel('play');
const TUTORIAL = shortcutLabel('tutorial');
const CLIPS = shortcutLabel('clip-player');
const FLIP = shortcutLabel('bay-flip');

// ── the slides ─────────────────────────────────────────────────────────────

export const TUTORIAL_SLIDES: readonly TutorialSlide[] = [
  {
    id: 'intro',
    title: 'Make a beat',
    text: [
      'This takes about five minutes. You will make a bass line and a kick drum, then make the picture move to the kick.',
      `If your rack came with a synth in lane 1, press ${SPACE} to hear it. ${SPACE} again stops it.`,
      `Use the arrow keys to step through. Press ${TUTORIAL} to hide this, and ${TUTORIAL} again to bring it back.`,
    ],
    picture: () => [
      ...lanes(2, -1),
      ...card(26, 60, 72, 'synth', 'VOICE'),
      ...card(118, 60, 72, 'kick', 'VOICE'),
      line('M214,86 l10,0 q6,-44 12,0 t12,0 l10,0', INK.accent, { w: 2.2 }),
      text(241, 120, 'kick', { z: 9.5, c: INK.faint, a: 'middle' }),
      rect(288, 26, 98, 110, { f: '#000', s: '#6b3fb0', r: 6 }),
      ...Array.from({ length: 8 }, (_, i) =>
        line(`M298,${40 + i * 12} q20,${i % 2 ? -7 : 7} 39,0 t39,0`, '#fff', { w: 1.3 + ((i * 3) % 4) * 0.4, op: 0.9 }),
      ),
      text(337, 154, 'the picture moves', { z: 9.5, c: INK.faint, a: 'middle' }),
    ],
  },
  {
    id: 'voice',
    title: 'Put a synth in lane 1',
    text: [
      'The numbered columns across the top are lanes. Right-click inside lane 1.',
      `In the menu pick ${path(P.synth)}.`,
      'It is already hooked up. The clip player plays it and it comes out of mixer channel 1. If lane 1 already has a synth in it, leave it there and go to the next step.',
    ],
    picks: [P.synth],
    picture: () => [...lanes(4, 0), pointer(52, 52), ...menu(70, 62, P.synth)],
  },
  {
    id: 'kinds',
    title: 'Full voices and parts',
    text: [
      "A full voice is a whole instrument. Drop it in a lane and it plays the notes based on what the clip for that lane defines (which we'll do in a later step).",
      `${MODULAR_COMPLEX} holds the parts: oscillators, noise, samplers. They can do more, but you have to patch them together before you hear a note.`,
    ],
    picture: () => [
      rect(14, 14, 180, 142, { f: '#12151a', s: '#2f6f4a', r: 8 }),
      text(26, 34, 'FULL VOICE', { z: 10, c: INK.good, b: true, ls: '.1em' }),
      ...card(40, 60, 128, P.synth.label, 'ONE MODULE'),
      text(104, 120, 'plays by itself', { z: 10.5, c: INK.text, a: 'middle' }),
      rect(206, 14, 180, 142, { f: '#12151a', s: '#3a414c', r: 8 }),
      text(218, 34, MODULAR_COMPLEX.toUpperCase(), { z: 10, c: INK.dim, b: true, ls: '.1em' }),
      rect(216, 60, 48, 34, { f: '#20242a', s: '#3a414c', r: 5 }),
      text(240, 81, 'vco', { z: 9.5, c: INK.text, a: 'middle' }),
      line('M264,77 l10,0', INK.audio),
      rect(274, 60, 48, 34, { f: '#20242a', s: '#3a414c', r: 5 }),
      text(298, 81, 'env', { z: 9.5, c: INK.text, a: 'middle' }),
      line('M322,77 l10,0', INK.audio),
      rect(332, 60, 46, 34, { f: '#20242a', s: '#3a414c', r: 5 }),
      text(355, 81, 'vca', { z: 9.5, c: INK.text, a: 'middle' }),
      text(296, 120, 'you patch the parts', { z: 10.5, c: INK.text, a: 'middle' }),
    ],
  },
  {
    id: 'kick',
    title: 'Add a kick drum',
    text: ['Right-click inside lane 2.', `Pick ${shortPath(P.kick)}.`],
    picks: [P.kick],
    picture: () => [
      ...lanes(4, 1),
      ...card(26, 96, 72, P.synth.label, 'VOICE'),
      pointer(142, 52),
      ...menu(162, 62, P.kick),
    ],
  },
  {
    id: 'reverb',
    title: 'Put reverb on the synth',
    text: [
      'Right-click an empty part of lane 1.',
      `Pick ${shortPath(P.reverb)}. It stacks on top of the synth, and the synth now runs through it on the way to the mixer.`,
    ],
    picks: [P.reverb],
    picture: () => [
      ...lanes(2, 0),
      ...card(26, 54, 72, P.reverb.label, 'EFFECT'),
      ...card(26, 96, 72, P.synth.label, 'VOICE'),
      ...card(118, 96, 72, P.kick.label, 'VOICE'),
      line('M62,96 L62,90', INK.audio, { w: 2 }),
      rect(214, 52, 172, 66, { f: '#12151a', s: '#23272e', r: 7 }),
      text(228, 80, 'synth', { z: 11, c: INK.text }),
      text(266, 80, '▶', { z: 9, c: INK.audio }),
      text(282, 80, 'reverb', { z: 11, c: INK.text }),
      text(326, 80, '▶', { z: 9, c: INK.audio }),
      text(342, 80, 'mixer', { z: 11, c: INK.text }),
      text(228, 102, 'wired for you', { z: 10, c: INK.faint }),
    ],
  },
  {
    id: 'clip',
    title: 'Open the clip player',
    text: [
      `Press ${CLIPS}.`,
      'It opens on the Play tab. Each column corresponds to one of the lanes of instruments. Each square holds a clip, which is a short loop of notes.',
    ],
    picture: () => {
      const out: HelpNode[] = [...keycap(18, 14, CLIPS), text(46, 27, 'clip player', { z: 10.5, c: INK.dim })];
      for (let c = 0; c < 8; c++) {
        out.push(rect(60 + c * 40, 40, 34, 10, { f: laneInk(c), s: laneInk(c), r: 2 }));
        for (let r = 0; r < 4; r++) out.push(rect(60 + c * 40, 56 + r * 26, 34, 22, { f: '#15181c', r: 3 }));
      }
      for (let r = 0; r < 4; r++) out.push(text(46, 71 + r * 26, '▶', { z: 10, c: INK.faint, a: 'middle' }));
      return out;
    },
  },
  {
    id: 'four',
    title: 'Kick on every beat',
    text: [
      'Double-click the top square in column 2. It opens on the Edit tab.',
      'Find one of the lighter rows, which all correspond to a C-note, with lower octaves at the bottom of the grid and higher octaves as we move up.',
      'Click its 1st, 5th, 9th and 13th squares. That puts one on each beat.',
    ],
    picture: () => [
      ...roll(
        ['C'],
        [
          [0, 0],
          [4, 0],
          [8, 0],
          [12, 0],
        ],
      ),
      text(200, 92, 'one note on each beat', { z: 11, c: INK.text, a: 'middle' }),
      pointer(248, 44),
      rect(20, 112, 360, 44, { f: '#12151a', s: '#23272e', r: 6 }),
      text(32, 131, 'column 2, top square', { z: 10, c: INK.dim }),
      text(32, 146, 'double-click to open it', { z: 10, c: INK.faint }),
    ],
  },
  {
    id: 'melody',
    title: 'Write a bass line',
    text: [
      'Click the Play tab, then double-click the top square in column 1.',
      'The lighter row is C. D is the row above it, and E is the row above that.',
      'Add eight notes, one on every other square: C C D C E C D C. If there are notes there already, that is this same line, so leave them.',
    ],
    picture: () => [
      ...roll(
        ['E', 'D', 'C'],
        [
          [0, 2],
          [2, 2],
          [4, 1],
          [6, 2],
          [8, 0],
          [10, 2],
          [12, 1],
          [14, 2],
        ],
      ),
      text(200, 128, 'C   C   D   C   E   C   D   C', { z: 13, c: INK.text, b: true, a: 'middle', m: true }),
      text(200, 150, 'column 1, top square', { z: 10, c: INK.faint, a: 'middle' }),
    ],
  },
  {
    id: 'play',
    title: 'Play it',
    text: ['Click the Play tab.', 'Click the arrow at the left of the top row. That starts both clips.', `If you hear nothing, press ${SPACE}.`],
    picture: () => {
      const out: HelpNode[] = [
        rect(28, 30, 40, 40, { f: '#2a1c3a', s: INK.video, r: 6 }),
        shape('M42,40 l16,10 l-16,10z', '#fff'),
        text(48, 88, 'top row', { z: 10, c: INK.dim, a: 'middle' }),
      ];
      for (let c = 0; c < 7; c++) {
        const on = c < 2;
        out.push(rect(82 + c * 44, 14, 38, 10, { f: laneInk(c), s: laneInk(c), r: 2 }));
        out.push(rect(82 + c * 44, 30, 38, 40, { f: on ? laneInk(c) : '#15181c', s: on ? '#fff' : '#2c3037', r: 3, op: on ? 0.9 : 1 }));
        out.push(rect(82 + c * 44, 76, 38, 30, { f: '#15181c', r: 3 }));
      }
      out.push(text(200, 140, 'the arrow starts every clip in its row', { z: 10.5, c: INK.text, a: 'middle' }));
      return out;
    },
  },
  {
    id: 'lines',
    title: 'Add some video',
    // The clip player's panel sits over the left of the VIDEO area, output1
    // included, and the next slide drops a module on output1. Found by walking
    // the tutorial (tutorial-walkthrough.spec.ts), not by reading it.
    text: [
      `Press ${CLIPS} to close the clip player. The music keeps playing.`,
      'Right-click in the purple VIDEO area.',
      `Pick ${shortPath(P.lines)}.`,
    ],
    picks: [P.lines],
    picture: () => [
      rect(12, 10, 376, 150, { f: '#17121f', s: '#6b3fb0', d: '4 4', r: 8 }),
      rect(170, 6, 60, 16, { f: '#8b4fd6', s: '#8b4fd6', r: 8 }),
      text(200, 18, 'VIDEO', { z: 9, c: '#160b24', b: true, a: 'middle', ls: '.14em' }),
      ...card(26, 108, 86, 'output1', 'OUTPUT', INK.video),
      ...card(126, 108, 96, 'synesthesia', 'HYBRID', INK.audio),
      pointer(64, 44),
      ...menu(84, 34, P.lines),
    ],
  },
  {
    id: 'drop',
    title: 'Patch by dropping',
    text: [
      'Grab lines by the small gray word under its name and drop it on output1. A patch bay opens.',
      `The top line shows which way you're patching the two modules, which picks a sane default based on which module has inputs that match the other module's output. ${FLIP} flips the direction that you're patching in.`,
      'Click OUT on the left, click IN on the right, then press patch. Lines is on the screen now.',
    ],
    picture: () => [
      ...dropHead('lines', 'output1'),
      text(200, 66, 'lines feeds the screen', { z: 10, c: INK.good, a: 'middle' }),
      rect(98, 92, 34, 18, { f: '#262b33', s: '#454c58', r: 4 }),
      text(115, 105, FLIP.toLowerCase(), { z: 10, c: INK.text, b: true, m: true, a: 'middle' }),
      text(140, 105.5, 'flips it if it points the wrong way', { z: 10.5, c: INK.text }),
    ],
  },
  {
    id: 'bass',
    title: 'Make the kick move the lines',
    text: [
      'Drop lines on synesthesia. The top line says synesthesia ▶ lines. That is right: the beat goes into lines.',
      'On the left pick A_BAND1_ENV_FAST. Band 1 is the bass. On the right pick AMP, then press patch.',
      'Now every kick makes the lines jump.',
    ],
    picture: () => [
      ...dropHead('synesthesia', 'lines'),
      rect(14, 50, 176, 24, { f: '#10262a', s: INK.audio, r: 4 }),
      text(24, 66, 'A_BAND1_ENV_FAST', { z: 9.5, c: INK.text, m: true }),
      text(182, 66, 'cv', { z: 8.5, c: INK.dim, a: 'end', m: true }),
      rect(14, 78, 176, 24, { f: '#15181c', s: '#23272e', r: 4 }),
      text(24, 94, 'A_BAND1_GATE', { z: 9.5, c: INK.dim, m: true }),
      rect(14, 106, 176, 24, { f: '#15181c', s: '#23272e', r: 4 }),
      text(24, 122, 'A_BAND1_TRIG', { z: 9.5, c: INK.dim, m: true }),
      rect(206, 50, 180, 24, { f: '#15181c', s: '#23272e', r: 4 }),
      text(216, 66, 'ORIENT', { z: 9.5, c: INK.dim, m: true }),
      rect(206, 78, 180, 24, { f: '#2a2110', s: INK.gate, r: 4 }),
      text(216, 94, 'AMP', { z: 9.5, c: INK.text, m: true }),
      text(378, 94, 'STAGED', { z: 8, c: INK.gate, a: 'end', m: true }),
      rect(206, 106, 180, 24, { f: '#15181c', s: '#23272e', r: 4 }),
      text(216, 122, 'THICKNESS', { z: 9.5, c: INK.dim, m: true }),
      rect(316, 138, 70, 22, { f: INK.accent, s: INK.accent, r: 5 }),
      text(351, 153, 'patch 1', { z: 10, c: '#170b02', b: true, a: 'middle' }),
      text(14, 153, 'band 1 is the bass', { z: 10, c: INK.faint }),
    ],
  },
  {
    id: 'share',
    title: 'Now jam with friends',
    text: [
      'Open File.. and pick Share rack…',
      'The link is copied. Send it to a friend.',
      'Three friends can play along with you. Anyone after that can watch, and gets a spot when someone leaves.',
    ],
    picture: () => [
      rect(14, 12, 64, 22, { f: '#2a2f3a', s: '#404652', r: 3 }),
      text(46, 27, 'File..', { z: 10.5, c: INK.text, a: 'middle' }),
      rect(14, 40, 150, 66, { f: '#1f2227', s: '#4a515d', r: 6 }),
      text(26, 58, 'New rack', { z: 10, c: INK.dim }),
      rect(18, 64, 142, 19, { f: '#2f3743', s: '#2f3743', r: 3 }),
      text(26, 77.5, 'Share rack…', { z: 10, c: INK.text, b: true }),
      text(26, 97, 'Quicksave', { z: 10, c: INK.dim }),
      rect(182, 48, 204, 26, { f: '#12151a', s: '#2f6f4a', r: 13 }),
      text(196, 65, 'link copied. send it', { z: 10, c: INK.good }),
      ...[0, 1, 2, 3].map((i) => circle(206 + i * 44, 112, 15, i === 0 ? INK.accent : laneInk(i + 3), i === 0 ? 1 : 0.85)),
      text(206, 116, 'you', { z: 8.5, c: '#170b02', b: true, a: 'middle' }),
      text(272, 146, 'you and three friends play. more can watch.', { z: 10, c: INK.dim, a: 'middle' }),
    ],
  },
];
