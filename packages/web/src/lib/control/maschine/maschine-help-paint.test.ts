// The help painter against a recording context: what it draws, and where.
import { describe, expect, it } from 'vitest';
import { MASCHINE_VIDEO } from './maschine-protocol';
import { MASCHINE_HELP_LAYOUT, fitText, paintMaschineHelp, type MaschineHelpCtx } from './maschine-help-paint';
import type { MaschineHelpScreen } from './maschine-help';

/** Every text drawn, where, in what colour; 7 px a character. */
function recorder() {
  const texts: Array<{ text: string; x: number; y: number; fill: string; font: string }> = [];
  const rects: Array<{ x: number; y: number; w: number; h: number; fill: string; alpha: number }> = [];
  const ctx: MaschineHelpCtx = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    font: '',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    fillRect(x, y, w, h) {
      rects.push({ x, y, w, h, fill: String(this.fillStyle), alpha: this.globalAlpha });
    },
    strokeRect() {},
    fillText(text, x, y) {
      texts.push({ text, x, y, fill: String(this.fillStyle), font: this.font });
    },
    measureText: (t) => ({ width: t.length * 7 }),
  };
  return { ctx, texts, rects };
}

const screen = (over: Partial<MaschineHelpScreen> = {}): MaschineHelpScreen => ({
  title: 'HELP PAD LANE 1',
  accentHex: '#ff7a10',
  above: ['Lane 1', 'Lane 2', 'Lane 3, empty', 'Lane 4, empty'],
  abovePicked: 0,
  below: { span: 'Knobs 1-4: Vco' },
  lines: [
    { keys: 'CHANNEL', does: 'Go to video mode' },
    { keys: 'Lane colour', does: 'A clip', light: { hex: '#ff7a10', dim: true } },
  ],
  page: 0,
  pages: 2,
  ...over,
});

describe('paintMaschineHelp', () => {
  it('fills the whole picture, and leaves the top left to the title the device draws', () => {
    const r = recorder();
    paintMaschineHelp(r.ctx, screen());
    expect(r.rects[0]).toMatchObject({ x: 0, y: 0, w: MASCHINE_VIDEO.width, h: MASCHINE_VIDEO.height });
    expect(r.texts.some((t) => t.text.includes('HELP PAD'))).toBe(false);
    const head = r.texts.filter((t) => t.y < MASCHINE_HELP_LAYOUT.headerH);
    expect(head.map((t) => t.text)).toEqual(['1 of 2 · turn the encoder for more']);
  });

  it('puts each button label under its own button, and the picked lane in the accent', () => {
    const r = recorder();
    paintMaschineHelp(r.ctx, screen());
    const labels = r.texts.filter((t) => t.y > MASCHINE_HELP_LAYOUT.aboveY && t.y < MASCHINE_HELP_LAYOUT.aboveY + MASCHINE_HELP_LAYOUT.aboveH);
    expect(labels.map((t) => [t.text, t.x])).toEqual([
      ['Lane 1', 60],
      ['Lane 2', 180],
      ['Lane 3, empty', 300],
      ['Lane 4, empty', 420],
    ]);
    expect(r.rects.some((b) => b.fill === '#ff7a10' && b.y === MASCHINE_HELP_LAYOUT.aboveY && b.x === 6)).toBe(true);
  });

  it('draws each line as the control and what it does, with a dim swatch for a light', () => {
    const r = recorder();
    paintMaschineHelp(r.ctx, screen());
    expect(r.texts.find((t) => t.text === 'CHANNEL')?.x).toBe(MASCHINE_HELP_LAYOUT.keysX);
    expect(r.texts.find((t) => t.text === 'Go to video mode')?.x).toBe(MASCHINE_HELP_LAYOUT.doesX);
    expect(r.texts.find((t) => t.text === 'Lane colour')?.x).toBe(MASCHINE_HELP_LAYOUT.keysX + 18);
    expect(r.rects.find((b) => b.w === 12 && b.h === 12)).toMatchObject({ fill: '#ff7a10', alpha: 0.4 });
  });

  it('a page with nothing on this side points to the other screen', () => {
    const r = recorder();
    paintMaschineHelp(r.ctx, screen({ lines: [], page: 1 }));
    expect(r.texts.filter((t) => t.text === 'More on the other screen')).toHaveLength(1);
    const one = recorder();
    paintMaschineHelp(one.ctx, screen({ lines: [], pages: 1 }));
    expect(one.texts.some((t) => t.text === 'More on the other screen')).toBe(false);
  });

  it('writes the knobs along the bottom; no page line with one page; long text is cut to fit', () => {
    const r = recorder();
    paintMaschineHelp(r.ctx, screen({ pages: 1, below: { cells: ['Chance', 'How often', null, null] } }));
    const bottom = r.texts.filter((t) => t.y > MASCHINE_HELP_LAYOUT.belowY);
    expect(bottom.map((t) => [t.text, t.x])).toEqual([
      ['Chance', 60],
      ['How often', 180],
    ]);
    expect(r.texts.some((t) => t.y < MASCHINE_HELP_LAYOUT.headerH)).toBe(false);
    expect(fitText(r.ctx, 'a'.repeat(100), 70)).toBe(`${'a'.repeat(9)}…`);
    expect(fitText(r.ctx, 'short', 70)).toBe('short');
  });
});
