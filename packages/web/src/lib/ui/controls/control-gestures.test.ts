import { describe, expect, it, vi } from 'vitest';
import { isRackKey, nudgeValue, takeControlWheel, valueForKey } from './control-gestures';

const el = {} as Element;
const wheel = (over: Partial<{ deltaX: number; deltaY: number; shiftKey: boolean }> = {}) => ({
  deltaX: 0,
  deltaY: -100,
  shiftKey: false,
  currentTarget: el,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
  ...over,
});
const key = (k: string, over = {}) => ({
  key: k, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, ...over,
});

describe('takeControlWheel: the wheel is a control\'s only while it has focus', () => {
  it('leaves the event alone when something else, or nothing, has focus', () => {
    for (const focused of [null, {} as Element]) {
      const e = wheel();
      expect(takeControlWheel(e, focused)).toBe(0);
      expect(e.preventDefault).not.toHaveBeenCalled();
      expect(e.stopPropagation).not.toHaveBeenCalled();
    }
  });

  it('takes the event whole when the control has focus', () => {
    const up = wheel();
    expect(takeControlWheel(up, el)).toBe(1);
    expect(up.preventDefault).toHaveBeenCalledOnce();
    expect(up.stopPropagation).toHaveBeenCalledOnce();
    expect(takeControlWheel(wheel({ deltaY: 100 }), el)).toBe(-1);
  });

  it('reads a Shift wheel the system turned sideways, and ignores a plain sideways scroll', () => {
    expect(takeControlWheel(wheel({ deltaY: 0, deltaX: -100, shiftKey: true }), el)).toBe(1);
    const sideways = wheel({ deltaY: 0, deltaX: -100 });
    expect(takeControlWheel(sideways, el)).toBe(0);
    expect(sideways.preventDefault).not.toHaveBeenCalled();
  });
});

describe('valueForKey', () => {
  const unit = { min: 0, max: 1 };

  it('steps, pages and jumps', () => {
    expect(valueForKey(key('ArrowUp'), 0.5, unit)).toBeCloseTo(0.51);
    expect(valueForKey(key('ArrowRight', { shiftKey: true }), 0.5, unit)).toBeCloseTo(0.501);
    expect(valueForKey(key('ArrowDown'), 0.5, unit)).toBeCloseTo(0.49);
    expect(valueForKey(key('PageUp'), 0.5, unit)).toBeCloseTo(0.6);
    expect(valueForKey(key('PageDown'), 0.5, unit)).toBeCloseTo(0.4);
    expect(valueForKey(key('Home'), 0.5, unit)).toBe(0);
    expect(valueForKey(key('End'), 0.5, unit)).toBe(1);
  });

  it('stops at the ends', () => {
    expect(valueForKey(key('PageUp'), 0.95, unit)).toBe(1);
  });

  it('leaves other keys and browser shortcuts alone', () => {
    expect(valueForKey(key('m'), 0.5, unit)).toBeNull();
    expect(valueForKey(key('Tab'), 0.5, unit)).toBeNull();
    expect(valueForKey(key('ArrowLeft', { altKey: true }), 0.5, unit)).toBeNull();
    expect(valueForKey(key('ArrowUp', { metaKey: true }), 0.5, unit)).toBeNull();
  });
});

describe('isRackKey', () => {
  it('is a bare letter, digit or Space, and nothing a control or the browser uses', () => {
    for (const k of ['m', '3', ' ']) expect(isRackKey(key(k)), k).toBe(true);
    for (const k of ['ArrowUp', 'Enter', 'Home', 'Tab', 'Escape']) expect(isRackKey(key(k)), k).toBe(false);
    expect(isRackKey(key('z', { metaKey: true }))).toBe(false);
  });
});

describe('nudgeValue on a stepped control', () => {
  const five = { min: 0, max: 4, curve: 'discrete' as const };
  it('always moves at least one step', () => {
    expect(nudgeValue(2, 0.01, five)).toBe(3);
    expect(nudgeValue(2, -0.001, five)).toBe(1);
    expect(nudgeValue(4, 0.01, five)).toBe(4);
  });
  it('moves further on a long roster', () => {
    expect(nudgeValue(0, 0.1, { min: 0, max: 100, curve: 'discrete' })).toBe(10);
  });
});
