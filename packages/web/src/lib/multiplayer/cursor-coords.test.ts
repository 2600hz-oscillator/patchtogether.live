import { describe, expect, it } from 'vitest';
import { EDGE_MARK, edgeMarks, rackToPane, screenToRack } from './cursor-coords';

const module = { x: 600, y: 4320 };
const mine = { x: -200, y: -1000, zoom: 0.25 };
const theirs = { x: 340, y: -8000, zoom: 2 };
const myPane = { x: 44, y: 90 };

describe('cursors in rack coordinates', () => {
  it('a pointer on a module is on that module for someone with another pan and zoom', () => {
    const onMyPane = rackToPane(module, mine);
    const pointer = { x: onMyPane.x + myPane.x, y: onMyPane.y + myPane.y };
    const sent = screenToRack(pointer, myPane, mine);
    expect(sent.x).toBeCloseTo(module.x);
    expect(sent.y).toBeCloseTo(module.y);
    // 600 * 2 + 340 and 4320 * 2 - 8000, worked out by hand.
    expect(rackToPane(sent, theirs)).toEqual({ x: 1540, y: 640 });
  });

  it('the same pointer is another place in the rack after the view moves', () => {
    const pointer = { x: 100, y: 100 };
    const before = screenToRack(pointer, myPane, mine);
    const after = screenToRack(pointer, myPane, { ...mine, x: mine.x + 50 });
    expect(after.x - before.x).toBeCloseTo(-50 / 0.25);
    expect(after.y).toBeCloseTo(before.y);
  });
});

describe('cursors outside the view', () => {
  const pane = { width: 1000, height: 600 };
  const { width: w, height: h } = EDGE_MARK;

  it('one inside the view has no marker, up to the very edge', () => {
    expect(edgeMarks([{ x: 0, y: 0 }, { x: 1000, y: 600 }, { x: 400, y: 1 }], pane)).toEqual([null, null, null]);
  });

  it('each side and a corner: at the nearest point, pointing the way', () => {
    const at = (x: number, y: number) => edgeMarks([{ x, y }], pane)[0];
    expect(at(-50, 300)).toEqual({ x: 0, y: 300 - h / 2, angle: 180, arrowLast: false });
    expect(at(1050, 300)).toEqual({ x: 1000 - w, y: 300 - h / 2, angle: 0, arrowLast: true });
    expect(at(400, -9)).toEqual({ x: 400 - w / 2, y: 0, angle: -90, arrowLast: false });
    expect(at(400, 9000)).toEqual({ x: 400 - w / 2, y: 600 - h, angle: 90, arrowLast: false });
    expect(at(1100, 700)).toEqual({ x: 1000 - w, y: 600 - h, angle: 45, arrowLast: true });
  });

  it.each([
    ['right', { x: 5000, y: 300 }], ['left', { x: -5000, y: 590 }],
    ['top', { x: 500, y: -5000 }], ['bottom', { x: 500, y: 5000 }], ['a corner', { x: 5000, y: 5000 }],
  ])('a full room of people off one side (%s): none on another, all inside', (_, at) => {
    const marks = edgeMarks(Array.from({ length: 15 }, (_, i) => ({ x: at.x + i, y: at.y + i })), pane);
    marks.forEach((a, i) => {
      expect(a!.x).toBeGreaterThanOrEqual(0);
      expect(a!.x + w).toBeLessThanOrEqual(pane.width);
      expect(a!.y).toBeGreaterThanOrEqual(0);
      expect(a!.y + h).toBeLessThanOrEqual(pane.height);
      for (const b of marks.slice(0, i)) {
        expect(Math.abs(a!.x - b!.x) >= w || Math.abs(a!.y - b!.y) >= h).toBe(true);
      }
    });
  });
});
