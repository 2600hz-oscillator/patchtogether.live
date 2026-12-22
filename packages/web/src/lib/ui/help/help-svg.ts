// packages/web/src/lib/ui/help/help-svg.ts
//
// The small drawing kit behind the wiring key (K) and the tutorial pictures
// (T). A drawing is a flat list of plain nodes; `HelpSvg.svelte` paints them.
//
// WHY DRAWN, NOT SCREENSHOTS: a screenshot goes stale the day a module's face
// changes and needs an image file per slide. These are a few rectangles and
// words, they take the app's own cable and lane colours, and a face change
// cannot make them wrong about what a button looks like because they never
// claimed to show one.
//
// WHY NODES, NOT A STRING OF MARKUP: nothing else in the app injects raw
// markup, and this does not need to be the first.
//
// PURE — no DOM, no Svelte. Node-testable.
import { CABLE_VARS } from '$lib/ui/skins/palettes/_cables';
import { CLIP_LANES, defaultLaneColorHex } from '$lib/audio/modules/clip-types';

export type HelpNode =
  | {
      t: 'rect';
      x: number;
      y: number;
      w: number;
      h: number;
      rx: number;
      fill: string;
      stroke: string;
      sw: number;
      dash?: string;
      op?: number;
    }
  | {
      t: 'text';
      x: number;
      y: number;
      s: string;
      size: number;
      fill: string;
      bold: boolean;
      mono: boolean;
      anchor?: 'middle' | 'end';
      spacing?: string;
    }
  | { t: 'path'; d: string; fill: string; stroke: string; sw: number; round: boolean; dash?: string; op?: number }
  | { t: 'circle'; cx: number; cy: number; r: number; fill: string; op?: number };

/** The app's cable colours, by the names the drawings use. Read from the skin
 *  table, so the key matches the cables on the back of the rack. */
export const INK = {
  audio: CABLE_VARS['--cable-audio'],
  pitch: CABLE_VARS['--cable-pitch'],
  gate: CABLE_VARS['--cable-gate'],
  cv: CABLE_VARS['--cable-cv'],
  video: CABLE_VARS['--cable-video'],
  text: '#eef1f5',
  dim: '#9aa2ad',
  faint: '#5d6672',
  border: '#2c3037',
  module: '#1c1f24',
  accent: '#f97316',
  good: '#8fe0ae',
  bad: '#f08a8a',
} as const;

/** Lane N's colour (0-based), the same one the clip player and mixer use for
 *  a lane nobody has recoloured. */
export const laneInk = (lane: number): string => defaultLaneColorHex(lane % CLIP_LANES);

interface RectOpts {
  r?: number;
  f?: string;
  s?: string;
  sw?: number;
  d?: string;
  op?: number;
}
export const rect = (x: number, y: number, w: number, h: number, o: RectOpts = {}): HelpNode => ({
  t: 'rect',
  x,
  y,
  w,
  h,
  rx: o.r ?? 5,
  fill: o.f ?? INK.module,
  stroke: o.s ?? INK.border,
  sw: o.sw ?? 1,
  ...(o.d ? { dash: o.d } : {}),
  ...(o.op != null ? { op: o.op } : {}),
});

interface TextOpts {
  z?: number;
  c?: string;
  b?: boolean;
  m?: boolean;
  a?: 'middle' | 'end';
  ls?: string;
}
export const text = (x: number, y: number, s: string, o: TextOpts = {}): HelpNode => ({
  t: 'text',
  x,
  y,
  s,
  size: o.z ?? 10,
  fill: o.c ?? INK.dim,
  bold: !!o.b,
  mono: !!o.m,
  ...(o.a ? { anchor: o.a } : {}),
  ...(o.ls ? { spacing: o.ls } : {}),
});

interface LineOpts {
  w?: number;
  d?: string;
  op?: number;
}
export const line = (d: string, colour: string, o: LineOpts = {}): HelpNode => ({
  t: 'path',
  d,
  fill: 'none',
  stroke: colour,
  sw: o.w ?? 2,
  round: true,
  ...(o.d ? { dash: o.d } : {}),
  ...(o.op != null ? { op: o.op } : {}),
});

export const shape = (d: string, fill: string, stroke = 'none', sw = 0): HelpNode => ({
  t: 'path',
  d,
  fill,
  stroke,
  sw,
  round: false,
});

export const circle = (cx: number, cy: number, r: number, fill: string, op?: number): HelpNode => ({
  t: 'circle',
  cx,
  cy,
  r,
  fill,
  ...(op != null ? { op } : {}),
});

/** A keycap with one letter on it. */
export const keycap = (x: number, y: number, k: string): HelpNode[] => [
  rect(x, y, 20, 17, { f: '#262b33', s: '#454c58', r: 4 }),
  text(x + 10, y + 12.5, k, { z: 10, c: INK.text, b: true, m: true, a: 'middle' }),
];

/** A mouse pointer, tip at (x, y). */
export const pointer = (x: number, y: number): HelpNode =>
  shape(`M${x},${y} l0,15 l4,-4 l3.2,7 l2.6,-1.2 l-3.2,-7 l5.6,0z`, '#fff', '#000', 0.8);

/** An S-curve cable from one point to another. */
export const cable = (x1: number, y1: number, x2: number, y2: number): string =>
  `M${x1},${y1} C${(x1 + x2) / 2},${y1} ${(x1 + x2) / 2},${y2} ${x2},${y2}`;

/** Every word a drawing prints, in order. Tests read drawings through this. */
export const wordsIn = (nodes: readonly HelpNode[]): string[] =>
  nodes.flatMap((n) => (n.t === 'text' ? [n.s] : []));
