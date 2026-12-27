import { describe, expect, it } from 'vitest';
import {
  WHEEL_BURST_GAP_MS,
  classifyWheelEvent,
  createWheelClassifier,
  type WheelLike,
} from './wheel-intent';

const ev = (over: Partial<WheelLike>): WheelLike => ({
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  timeStamp: 0,
  ...over,
});
const trackpad = (dx: number, dy: number, timeStamp = 0) =>
  ev({ deltaX: dx, deltaY: dy, wheelDeltaX: -3 * dx, wheelDeltaY: -3 * dy, timeStamp });

describe('classifyWheelEvent', () => {
  it.each([
    ['a slow vertical scroll', trackpad(0, 2)],
    ['a sideways scroll', trackpad(-7, 0)],
    ['a diagonal scroll', trackpad(3, 11)],
  ])('%s is a trackpad', (_n, e) => expect(classifyWheelEvent(e)).toBe('trackpad'));

  it.each([
    ['a Windows notch', ev({ deltaY: 100, wheelDeltaY: -120 })],
    ['a Linux notch', ev({ deltaY: 120, wheelDeltaY: -120 })],
    ['a slow Mac mouse notch', ev({ deltaY: 4.000244140625, wheelDeltaY: -12 })],
    ['a Firefox notch, in lines', ev({ deltaY: 3, deltaMode: 1, wheelDeltaY: -9 })],
    ['a notch on a page zoomed to 250%', ev({ deltaY: 40, wheelDeltaY: -120 })],
    ['a browser with no legacy delta', ev({ deltaY: 5 })],
    ['an event that moves nothing', ev({})],
  ])('%s is a mouse wheel', (_n, e) => expect(classifyWheelEvent(e)).toBe('wheel'));
});

describe('createWheelClassifier', () => {
  it('a wheel that hits the trackpad ratio mid-spin keeps zooming', () => {
    const classify = createWheelClassifier();
    expect(classify(ev({ deltaY: 4.000244140625, wheelDeltaY: -12, timeStamp: 0 }))).toBe('wheel');
    expect(classify(trackpad(0, 10, 30))).toBe('wheel');
  });

  it('a flick that lands on a whole notch keeps panning', () => {
    const classify = createWheelClassifier();
    expect(classify(trackpad(0, 3, 0))).toBe('trackpad');
    expect(classify(trackpad(0, 40, 16))).toBe('trackpad');
  });

  it('judges again after a pause, so switching device works', () => {
    const classify = createWheelClassifier();
    expect(classify(trackpad(0, 3, 0))).toBe('trackpad');
    expect(
      classify(ev({ deltaY: 100, wheelDeltaY: -120, timeStamp: WHEEL_BURST_GAP_MS + 1 })),
    ).toBe('wheel');
  });
});
