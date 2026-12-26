// IS THIS WHEEL EVENT A TRACKPAD SCROLL OR A MOUSE WHEEL? Pure.
//
// Both arrive as the same `wheel` event and no browser says which it was. On
// the canvas a two-finger scroll must PAN and a mouse wheel must keep ZOOMING,
// so the answer has to be inferred, and the two mistakes are not equal: calling
// a trackpad a wheel leaves the old behaviour, calling a wheel a trackpad takes
// zoom away from a mouse user. So the default is WHEEL, and a trackpad has to
// be recognised positively.
//
// THE TELL. For a high-resolution scroll, Chrome, Safari and Firefox derive the
// legacy `wheelDelta` as exactly -3 × the pixel delta. A notched wheel does not
// land on that ratio: Windows and Linux report 100-120 px against 120, and a
// Mac mouse reports fractional pixels (4.000244140625) against a whole 12.
//
// ONE VERDICT PER GESTURE. The first event decides and the rest of the burst
// inherits it, so an accelerated wheel that happens to hit the ratio halfway
// through, or a fast flick that happens to land on a whole notch, cannot flip a
// gesture from zoom to pan under the user's hand.
//
// WHAT IT CANNOT SEE. A Mac mouse whose driver smooths its wheel (and the Magic
// Mouse, whose surface IS a trackpad) sends events identical to a trackpad's,
// so those pan. A Windows precision touchpad does not keep the ratio in Chrome,
// so it goes on zooming as it does today. Ctrl/Cmd + scroll and pinch zoom on
// every device: the caller never asks about those.

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  timeStamp: number;
  /** Legacy, non-standard, and present in every current engine. */
  wheelDeltaX?: number;
  wheelDeltaY?: number;
}

export type WheelDevice = 'trackpad' | 'wheel';

/** A quiet gap longer than this starts a new gesture. */
export const WHEEL_BURST_GAP_MS = 200;
/** One notch of a wheel, in legacy `wheelDelta` units. */
const NOTCH = 120;

/** Judge ONE event on its own. */
export function classifyWheelEvent(e: WheelLike): WheelDevice {
  // `deltaMode` first: Firefox reports a mouse wheel in lines only to a page
  // that reads the mode before the deltas.
  if (e.deltaMode !== 0) return 'wheel';
  const axes: [number, number | undefined][] = [
    [e.deltaX, e.wheelDeltaX],
    [e.deltaY, e.wheelDeltaY],
  ];
  let moved = false;
  for (const [delta, legacy] of axes) {
    if (delta === 0) continue;
    moved = true;
    if (!legacy || legacy !== -3 * delta) return 'wheel';
    // A whole notch that also sits on the ratio is a wheel on a page zoomed to
    // 250%. A real trackpad gesture does not OPEN with a 40 px jump.
    if (legacy % NOTCH === 0) return 'wheel';
  }
  return moved ? 'trackpad' : 'wheel';
}

/** A classifier that remembers the current burst's verdict. */
export function createWheelClassifier(): (e: WheelLike) => WheelDevice {
  let verdict: WheelDevice = 'wheel';
  let last = -Infinity;
  return (e) => {
    if (e.timeStamp - last > WHEEL_BURST_GAP_MS) verdict = classifyWheelEvent(e);
    last = e.timeStamp;
    return verdict;
  };
}
