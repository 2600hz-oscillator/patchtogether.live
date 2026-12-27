// packages/web/src/lib/ui/help/wiring-key.ts
//
// THE DEFAULT WIRING KEY (hotkey K): one picture of how a new rack is wired.
// Owner request, 2026-12-19: "a 'k' hotkey to open "default wiring key" which
// shows how clip player, mixmsters, synesthesia, recorderbox are wired
// together."
//
// It describes a NEW rack, not the one on screen: delete a default cable and
// the key still draws it. Three line styles carry three different claims:
//
//   solid   a cable that exists the moment a rack is made (DEFAULT_CABLES)
//   dashed  a cable the rack adds for you when you drop a module in a lane
//   dotted  an output that exists but is yours to patch
//
// ⚠ DEFAULT_CABLES IS A CLAIM ABOUT THE RACK, AND IT IS CHECKED AGAINST ONE.
// `workflow-help-overlays.spec.ts` opens a fresh rack and compares its cables
// with this list, both ways. The solid lines are drawn FROM this list, so the
// picture cannot show a cable the list does not have.
//
// Left out on purpose, to keep it to the four things the owner named plus what
// they connect to: the two send boxes, the clock, MIDI, cameras, outputs 2 to
// 4 and Electra control.
//
// PURE — no DOM, no Svelte.
import { shortcutLabel } from '$lib/graph/shortcuts';
import { WORKFLOW_PINNED_MODULES } from '$lib/graph/workflow-pins';
import { CLIP_LANES } from '$lib/audio/modules/clip-types';
import { INK, cable, keycap, laneInk, line, rect, text, type HelpNode } from './help-svg';

export interface DefaultCable {
  from: { type: string; port: string };
  to: { type: string; port: string };
  kind: 'audio' | 'video';
}

/** Every cable a brand-new rack starts with. */
export const DEFAULT_CABLES: readonly DefaultCable[] = [
  { from: { type: 'mixmstrs', port: 'masterL' }, to: { type: 'audioOut', port: 'L' }, kind: 'audio' },
  { from: { type: 'mixmstrs', port: 'masterR' }, to: { type: 'audioOut', port: 'R' }, kind: 'audio' },
  { from: { type: 'mixmstrs', port: 'masterL' }, to: { type: 'synesthesia', port: 'a_in' }, kind: 'audio' },
  { from: { type: 'mixmstrs', port: 'masterR' }, to: { type: 'synesthesia', port: 'b_in' }, kind: 'audio' },
  { from: { type: 'mixmstrs', port: 'masterL' }, to: { type: 'recorderbox', port: 'audio_l' }, kind: 'audio' },
  { from: { type: 'mixmstrs', port: 'masterR' }, to: { type: 'recorderbox', port: 'audio_r' }, kind: 'audio' },
  { from: { type: 'videoOut', port: 'out' }, to: { type: 'recorderbox', port: 'in' }, kind: 'video' },
];

export const WIRING_KEY_SIZE = { width: 1000, height: 470 } as const;

/** The hotkey that opens a module's own panel, upper case, or '' if none. */
function hotkeyFor(type: string): string {
  if (type === 'synesthesia') return shortcutLabel('synesthesia');
  const spec = WORKFLOW_PINNED_MODULES.find((s) => s.type === type);
  return spec ? shortcutLabel(spec.shortcut) : '';
}

/** Where each destination box sits, and what it says. */
const DESTS: readonly {
  type: string;
  y: number;
  h: number;
  name: string;
  lines: readonly string[];
  /** y the master's two cables arrive at; absent for the screen. */
  inY?: number;
}[] = [
  { type: 'audioOut', y: 30, h: 74, name: 'AUDIO OUT', lines: ['your speakers'], inY: 66 },
  {
    type: 'synesthesia',
    y: 128,
    h: 118,
    name: 'SYNESTHESIA',
    lines: ['listens to the master', 'left to A, right to B'],
    inY: 170,
  },
  { type: 'recorderbox', y: 270, h: 84, name: 'RECORDERBOX', lines: ['records the sound', 'and the picture'], inY: 300 },
  { type: 'videoOut', y: 384, h: 58, name: 'OUTPUT1', lines: ['the main screen'] },
];

const PANEL = { f: '#191c21', s: '#3a414c', r: 9 } as const;
const CHIP = { f: '#23272e', s: '#4a515d', r: 4 } as const;
const head = (x: number, y: number, s: string, size = 13): HelpNode =>
  text(x, y, s, { z: size, c: INK.text, b: true, ls: '.06em' });

export function wiringKeyDrawing(): HelpNode[] {
  const n: HelpNode[] = [];
  const laneY = (i: number) => 96 + i * 37;

  // Clip player, with a few clips in it.
  n.push(rect(14, 30, 176, 380, PANEL), head(28, 54, 'CLIP PLAYER'), ...keycap(156, 40, hotkeyFor('clipplayer')));
  n.push(text(28, 70, 'plays notes into each lane', { z: 10.5 }));
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 3; c++)
      n.push(rect(30 + c * 32, 104 + r * 32, 26, 26, { f: (r * 3 + c) % 4 === 0 ? '#2a2f3a' : '#15181c', r: 4 }));
  n.push(text(30, 282, 'clips', { z: 10, c: INK.faint }));

  // Lanes.
  n.push(head(262, 54, `LANES 1 TO ${CLIP_LANES}`));
  n.push(text(262, 70, 'what you drop in a lane gets wired in for you', { z: 10.5 }));

  // Mixer.
  n.push(rect(566, 30, 196, 380, PANEL), head(580, 54, 'MIXMSTRS'), ...keycap(728, 40, hotkeyFor('mixmstrs')));
  n.push(text(580, 70, 'one channel per lane', { z: 10.5 }));

  for (let i = 0; i < CLIP_LANES; i++) {
    const y = laneY(i);
    const ink = laneInk(i);
    n.push(rect(138, y - 10, 40, 20, { f: ink, s: ink, r: 4 }));
    n.push(text(158, y + 4, String(i + 1), { z: 11, c: '#0b0c0e', b: true, a: 'middle' }));
    // Clip player to lane: notes and a gate, added when a module lands.
    n.push(line(cable(178, y - 3, 258, y - 3), INK.pitch, { d: '5 4', w: 1.8 }));
    n.push(line(cable(178, y + 3, 258, y + 3), INK.gate, { d: '5 4', w: 1.8 }));
    n.push(rect(258, y - 14, 236, 28, { f: '#12151a', s: ink, d: '3 4', r: 6, op: 0.9 }));
    n.push(text(268, y + 4, `lane ${i + 1}`, { z: 10, c: i < 2 ? INK.text : INK.faint, m: true }));
    if (i === 0) {
      n.push(rect(318, y - 9, 62, 18, CHIP), text(349, y + 3.5, 'synth', { z: 9.5, c: INK.text, a: 'middle' }));
      n.push(line(`M380,${y} L398,${y}`, INK.audio, { d: '4 3', w: 1.6 }));
      n.push(rect(398, y - 9, 62, 18, CHIP), text(429, y + 3.5, 'reverb', { z: 9.5, c: INK.text, a: 'middle' }));
    } else if (i === 1) {
      n.push(rect(318, y - 9, 76, 18, CHIP), text(356, y + 3.5, 'kick drum', { z: 9.5, c: INK.text, a: 'middle' }));
    } else {
      n.push(text(318, y + 3.5, 'empty', { z: 9.5, c: '#414853' }));
    }
    // Lane to its mixer channel, then on to the master.
    n.push(line(cable(494, y, 578, y), INK.audio, { d: '5 4', w: 2 }));
    n.push(rect(578, y - 10, 50, 20, CHIP));
    n.push(text(603, y + 3.5, `ch ${i + 1}`, { z: 9.5, c: INK.text, a: 'middle', m: true }));
    n.push(line(cable(628, y, 684, 226), INK.audio, { w: 1, op: 0.35 }));
  }
  n.push(
    text(376, 392, 'each lane gets notes and a gate from the clip player', { z: 10, c: INK.dim, a: 'middle' }),
  );

  // Master.
  n.push(rect(684, 196, 66, 60, { f: '#0f2a28', s: INK.audio, r: 7 }));
  n.push(text(717, 220, 'MASTER', { z: 10, c: INK.text, b: true, a: 'middle', ls: '.06em' }));
  n.push(text(717, 238, 'L   R', { z: 11, c: INK.audio, b: true, a: 'middle', m: true }));

  // Where the master goes.
  for (const d of DESTS) {
    n.push(rect(836, d.y, 150, d.h, PANEL), head(848, d.y + 22, d.name, 12));
    const key = hotkeyFor(d.type);
    if (key) n.push(...keycap(954, d.y + 8, key));
    d.lines.forEach((s, i) => n.push(text(848, d.y + 38 + i * 14, s, { z: 10 })));
  }

  // The solid lines: one per default cable, nothing drawn that is not listed.
  for (const c of DEFAULT_CABLES) {
    const dest = DESTS.find((d) => d.type === c.to.type);
    if (!dest) throw new Error(`wiring key has no box for ${c.to.type}`);
    if (c.kind === 'video') {
      const src = DESTS.find((d) => d.type === c.from.type);
      if (!src) throw new Error(`wiring key has no box for ${c.from.type}`);
      n.push(line(`M911,${src.y} L911,${dest.y + dest.h}`, INK.video, { w: 2.6 }));
      n.push(text(920, src.y - 11, 'video', { z: 9.5, c: INK.video }));
      continue;
    }
    if (dest.inY == null) throw new Error(`wiring key cannot land audio on ${c.to.type}`);
    const left = c.from.port.endsWith('L');
    n.push(line(cable(750, left ? 222 : 230, 836, dest.inY + (left ? -3 : 3)), INK.audio, { w: 2.2 }));
  }

  // Synesthesia's outputs: there, and not patched to anything yet.
  for (let b = 0; b < 4; b++) {
    n.push(rect(848 + b * 33, 208, 28, 16, { f: '#12151a', s: INK.cv, d: '2 3', r: 4 }));
    n.push(text(862 + b * 33, 219.5, `b${b + 1}`, { z: 9, c: INK.cv, a: 'middle', m: true }));
  }
  n.push(text(848, 238, '4 bands out. not patched yet', { z: 9.5, c: INK.faint }));
  return n;
}
