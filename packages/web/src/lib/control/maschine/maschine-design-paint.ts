// MASCHINE+ DESIGN — one Design screen (maschine-design.ts) drawn as a 480×270
// picture, sent as a still the way the help pages are.
//
//   0-25     header. The DEVICE prints the title top left in its own font, so
//            only the page index, on the right, is drawn here.
//   26-54    what the four buttons above do, each under its own button.
//   55-85    the heading.
//   86-209   four rows, 31 pixels each; in the Matrix, the sixteen pads.
//   210-239  the detail line.
//   240-269  the four knobs below, each over its own knob.
//   270-271  black: the panel does not show them.
//
// The heights and the type sizes (18, 16 and 14) are the design's own. How they
// read at playing distance is for the owner to say with the device in hand.
//
// PURE apart from the 2-D context, like the help painter.

import { MASCHINE_VIDEO } from './maschine-protocol';
import type { MaschineDesignScreen } from './maschine-design';
import { MASCHINE_MATRIX_TAKEN_HEX } from './maschine-matrix';
import { fitText, type MaschineHelpCtx } from './maschine-help-paint';

const W = MASCHINE_VIDEO.width;
const H = MASCHINE_VIDEO.visibleHeight;
const COL = W / 4;
const BG = '#101014';
const HEAD = '#1c1c24';
const TEXT = '#f0f0f0';
const SOFT = '#c4c4cc';
const DIM = '#80808a';
const RULE = '#2c2c36';
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where each part sits, for the tests. */
export const MASCHINE_DESIGN_LAYOUT = {
  headerH: 24,
  keysY: 26,
  keysH: 29,
  headingY: 55,
  rowsY: 86,
  rowH: 31,
  detailY: 210,
  knobsY: 240,
  pad: 10,
} as const;

export function paintMaschineDesign(ctx: MaschineHelpCtx, s: MaschineDesignScreen): void {
  const L = MASCHINE_DESIGN_LAYOUT;
  const text = (t: string, x: number, y: number, max: number, align: CanvasTextAlign = 'left') => {
    ctx.textAlign = align;
    ctx.fillText(fitText(ctx, t, max), x, y);
  };
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, W, MASCHINE_VIDEO.height);
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = HEAD;
  ctx.fillRect(0, 0, W, L.headerH);
  ctx.fillStyle = s.accentHex;
  ctx.fillRect(0, L.headerH, W, 2);
  if (s.page) {
    ctx.font = `600 14px ${FONT}`;
    ctx.fillStyle = SOFT;
    text(s.page, W - L.pad, L.headerH / 2, W / 3, 'right');
  }

  s.keys.forEach((k, i) => {
    if (!k) return;
    const x = i * COL + 4;
    const w = COL - 8;
    const y = L.keysY + 3;
    const h = L.keysH - 5;
    if (k.picked) {
      ctx.fillStyle = s.accentHex;
      ctx.fillRect(x, y, w, h);
    } else if (k.on) {
      ctx.strokeStyle = SOFT;
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    }
    // A dim one has no box as well as a darker word.
    ctx.font = `600 14px ${FONT}`;
    ctx.fillStyle = k.picked ? '#111111' : k.on ? TEXT : DIM;
    text(k.label, x + w / 2, y + h / 2, w - 8, 'center');
  });

  ctx.font = `600 16px ${FONT}`;
  ctx.fillStyle = TEXT;
  text(s.heading, L.pad, L.headingY + 15, W - 2 * L.pad);

  if (s.grid) {
    // Each input's name over its column, then the pads, row for row beside the
    // outputs on the other screen.
    s.grid.cols.forEach((c, i) => {
      if (!c) return;
      ctx.font = c.picked ? `700 16px ${FONT}` : `600 14px ${FONT}`;
      ctx.fillStyle = c.picked ? TEXT : SOFT;
      text(c.label, i * COL + COL / 2, L.headingY + 15, COL - 8, 'center');
    });
    s.grid.cells.forEach((c, i) => {
      if (!c) return;
      const x = (i & 3) * COL + 4;
      const y = L.rowsY + (i >> 2) * L.rowH + 1;
      const [w, h] = [COL - 8, L.rowH - 3];
      const full = c.state === 'on' || c.state === 'part';
      if (full || c.state === 'taken') {
        ctx.globalAlpha = full ? 0.45 : 0.3;
        ctx.fillStyle = c.state === 'taken' ? MASCHINE_MATRIX_TAKEN_HEX : c.hex;
        ctx.fillRect(x, y, w, h);
        ctx.globalAlpha = 1;
      }
      ctx.strokeStyle = c.picked ? '#ffffff' : RULE;
      ctx.lineWidth = c.picked ? 3 : 1;
      ctx.strokeRect(x + 1.5, y + 1.5, w - 3, h - 3);
      ctx.font = c.picked ? `700 18px ${FONT}` : `600 16px ${FONT}`;
      ctx.fillStyle = c.state === 'no' ? DIM : c.state === 'taken' ? MASCHINE_MATRIX_TAKEN_HEX : c.state === 'branch' ? c.hex : TEXT;
      text(c.mark, x + w / 2, y + h / 2, w - 8, 'center');
    });
  }
  if (!s.grid && !s.rows.length && s.empty) {
    ctx.font = `16px ${FONT}`;
    ctx.fillStyle = DIM;
    text(s.empty, W / 2, L.rowsY + 2 * L.rowH, W - 2 * L.pad, 'center');
  }
  s.rows.forEach((r, i) => {
    const y = L.rowsY + i * L.rowH;
    const cy = y + L.rowH / 2;
    if (r.picked) {
      ctx.fillStyle = s.accentHex;
      ctx.globalAlpha = 0.3;
      ctx.fillRect(0, y, W, L.rowH - 1);
      ctx.globalAlpha = 1;
      ctx.fillRect(0, y, 5, L.rowH - 1);
    }
    // The left word keeps what the right one does not need, up to a bit over
    // half of the screen.
    const room = W - 2 * L.pad - 6;
    ctx.font = `16px ${FONT}`;
    const right = r.right ? Math.min(ctx.measureText(r.right).width + 12, room * 0.55) : 0;
    ctx.fillStyle = r.dim ? DIM : SOFT;
    if (r.right) text(r.right, W - L.pad, cy, right, 'right');
    ctx.font = r.picked ? `700 18px ${FONT}` : `16px ${FONT}`;
    ctx.fillStyle = r.dim ? DIM : TEXT;
    text(r.left, L.pad + 6, cy, room - right);
  });

  ctx.fillStyle = RULE;
  ctx.fillRect(0, L.detailY, W, 1);
  ctx.font = `14px ${FONT}`;
  ctx.fillStyle = SOFT;
  const { left, right } = s.detail;
  const dy = L.detailY + 15;
  const leftW = left ? Math.min(ctx.measureText(left).width, right ? (W - 3 * L.pad) * 0.6 : W - 2 * L.pad) : 0;
  if (left) text(left, L.pad, dy, leftW + 1);
  if (right) text(right, W - L.pad, dy, W - 2 * L.pad - leftW - (left ? L.pad : 0), 'right');

  ctx.fillStyle = RULE;
  ctx.fillRect(0, L.knobsY, W, 1);
  ctx.font = `600 14px ${FONT}`;
  ctx.fillStyle = s.accentHex;
  s.knobs.forEach((k, i) => {
    if (k) text(k, i * COL + COL / 2, L.knobsY + 15, COL - 8, 'center');
  });
}
