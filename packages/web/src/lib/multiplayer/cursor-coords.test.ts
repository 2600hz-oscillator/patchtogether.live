import { describe, expect, it } from 'vitest';
import { rackToPane, screenToRack } from './cursor-coords';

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
