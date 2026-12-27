// MASCHINE+ HELP — one help screen (maschine-help.ts) drawn as a 480×270
// picture, which the frame pump sends as a still (mode Picture).
//
//   0-24     header. The DEVICE draws the screen's title top left in its own
//            font (it does on every picture), so this leaves that corner
//            plain and only adds, on the right, how to reach the next page
//            and how to close the help.
//   28-52    the four buttons above this screen, each under its button.
//   middle   up to MASCHINE_HELP_LINES lines: the control, then what it does;
//            a line about a light starts with a swatch of that light.
//   240-268  the four knobs below, each over its knob, or one label across.
//
// PURE apart from the 2-D context it is handed (any CanvasRenderingContext2D
// will do; the tests hand it a recorder).

import { MASCHINE_VIDEO } from './maschine-protocol';
import type { MaschineHelpLine, MaschineHelpScreen } from './maschine-help';

/** The slice of CanvasRenderingContext2D the painter uses. */
export interface MaschineHelpCtx {
  fillStyle: string | CanvasGradient | CanvasPattern;
  strokeStyle: string | CanvasGradient | CanvasPattern;
  lineWidth: number;
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  globalAlpha: number;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { width: number };
}

const W = MASCHINE_VIDEO.width;
const H = MASCHINE_VIDEO.visibleHeight;
const COL = W / 4;
const BG = '#101014';
const HEAD = '#1c1c24';
const TEXT = '#f0f0f0';
const SOFT = '#c4c4cc';
const DIM = '#707078';
const RULE = '#2c2c36';
const FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

/** Where each part sits, for the tests. */
export const MASCHINE_HELP_LAYOUT = {
  headerH: 24,
  aboveY: 28,
  aboveH: 24,
  belowY: 242,
  lineH: 19,
  keysX: 10,
  keysW: 150,
  doesX: 166,
} as const;

/** `text`, cut with an ellipsis to fit `max` pixels. */
export function fitText(ctx: Pick<MaschineHelpCtx, 'measureText'>, text: string, max: number): string {
  if (ctx.measureText(text).width <= max) return text;
  let s = text;
  while (s.length > 1 && ctx.measureText(`${s}…`).width > max) s = s.slice(0, -1);
  return `${s.trimEnd()}…`;
}

function swatch(ctx: MaschineHelpCtx, l: NonNullable<MaschineHelpLine['light']>, x: number, y: number): void {
  const size = 12;
  ctx.globalAlpha = l.dim ? 0.4 : 1;
  ctx.fillStyle = l.hex;
  if (l.flash) {
    // Half bright, half dim: a light that flashes.
    ctx.fillRect(x, y, size / 2, size);
    ctx.globalAlpha = 0.35;
    ctx.fillRect(x + size / 2, y, size / 2, size);
  } else {
    ctx.fillRect(x, y, size, size);
  }
  ctx.globalAlpha = 1;
}

/** Draw one help screen over the whole picture. */
export function paintMaschineHelp(ctx: MaschineHelpCtx, h: MaschineHelpScreen): void {
  const L = MASCHINE_HELP_LAYOUT;
  ctx.globalAlpha = 1;
  ctx.textBaseline = 'middle';
  ctx.fillStyle = BG;
  ctx.fillRect(0, 0, W, MASCHINE_VIDEO.height);
  ctx.fillStyle = HEAD;
  ctx.fillRect(0, 0, W, L.headerH);
  ctx.fillStyle = h.accentHex;
  ctx.fillRect(0, L.headerH, W, 2);
  if (h.note) {
    // What the last press does, when no line says.
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = TEXT;
    ctx.fillText(fitText(ctx, h.note, W - 16), W - 8, L.headerH / 2);
  } else {
    ctx.font = `12px ${FONT}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = SOFT;
    const more = h.pages > 1 ? `${h.page + 1} of ${h.pages} · turn for more · ` : '';
    ctx.fillText(`${more}IDEAS: close`, W - 8, L.headerH / 2);
  }

  // The buttons above, each under its own button.
  let top = L.headerH + 8;
  if (h.above.some((a) => a !== null)) {
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'center';
    h.above.forEach((a, i) => {
      if (!a) return;
      const x0 = i * COL + 6;
      const w = COL - 12;
      if (i === h.focusAbove) {
        // The button last pressed: white, so it stands out from the picked one.
        ctx.fillStyle = TEXT;
        ctx.fillRect(x0, L.aboveY, w, L.aboveH);
        ctx.fillStyle = '#111111';
      } else if (i === h.abovePicked) {
        ctx.fillStyle = h.accentHex;
        ctx.fillRect(x0, L.aboveY, w, L.aboveH);
        ctx.fillStyle = '#111111';
      } else {
        ctx.strokeStyle = RULE;
        ctx.lineWidth = 1;
        ctx.strokeRect(x0 + 0.5, L.aboveY + 0.5, w - 1, L.aboveH - 1);
        ctx.fillStyle = SOFT;
      }
      ctx.fillText(fitText(ctx, a, w - 8), x0 + w / 2, L.aboveY + L.aboveH / 2);
    });
    top = L.aboveY + L.aboveH + 8;
  }

  // The lines. A page with none on this side says where the rest is, so an
  // empty screen does not look broken.
  if (h.lines.length === 0 && h.pages > 1) {
    ctx.font = `13px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = DIM;
    ctx.fillText('More on the other screen', W / 2, (top + (h.below ? L.belowY - 4 : H)) / 2);
  }
  ctx.textAlign = 'left';
  h.lines.forEach((l, i) => {
    const cy = top + i * L.lineH + L.lineH / 2;
    if (i === h.focus) {
      // The line the last press is on.
      ctx.fillStyle = h.accentHex;
      ctx.globalAlpha = 0.3;
      ctx.fillRect(0, cy - L.lineH / 2, W, L.lineH);
      ctx.globalAlpha = 1;
      ctx.fillRect(0, cy - L.lineH / 2, 4, L.lineH);
    }
    let kx = L.keysX;
    if (l.light) {
      swatch(ctx, l.light, L.keysX, cy - 6);
      kx += 18;
    }
    ctx.font = `700 13px ${FONT}`;
    ctx.fillStyle = l.light ? SOFT : TEXT;
    ctx.fillText(fitText(ctx, l.keys, L.keysX + L.keysW - kx), kx, cy);
    ctx.font = `13px ${FONT}`;
    ctx.fillStyle = SOFT;
    ctx.fillText(fitText(ctx, l.does, W - L.doesX - 8), L.doesX, cy);
  });

  // The knobs below, each over its own knob.
  if (h.below) {
    ctx.fillStyle = RULE;
    ctx.fillRect(0, L.belowY - 4, W, 1);
    ctx.font = `600 12px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.fillStyle = h.accentHex;
    const cy = L.belowY + (H - L.belowY) / 2;
    if ('span' in h.below) {
      ctx.fillText(fitText(ctx, h.below.span, W - 16), W / 2, cy);
    } else {
      h.below.cells.forEach((c, i) => {
        if (c) ctx.fillText(fitText(ctx, c, COL - 8), i * COL + COL / 2, cy);
      });
    }
  }
}
