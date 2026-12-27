// THE DOUBLE TAP, once for every controller.
//
// The owner's ruling (2026-12-26): "double-tap is launch-now on every hardware
// surface". So the Launchpad, the Push 2, the monome grid and the Maschine+ all
// ask here whether a tap is the second of a pair.

/** The longest gap between the two taps, in milliseconds. It is the Maschine+'s
 *  number, which the owner kept on 2026-12-24; the Launchpad's own was 11
 *  scheduler ticks (about 275 ms) and joined it. */
export const DOUBLE_TAP_MS = 300;

/** Remembers the last tap. A pair is used up when it completes, so a third
 *  quick tap is a new first one. */
export class DoubleTap {
  private last: { key: number; at: number } | null = null;

  /** Record a tap on `key`. True when it completes a double tap. */
  tap(key: number, at: number): boolean {
    const double = this.last !== null && this.last.key === key && at - this.last.at <= DOUBLE_TAP_MS;
    this.last = double ? null : { key, at };
    return double;
  }

  /** Something else was pressed: the next tap is a first one. */
  clear(): void {
    this.last = null;
  }
}
