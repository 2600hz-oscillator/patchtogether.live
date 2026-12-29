// What the MetaModule bridge's audio-thread tap does, as plain code (the worklet
// around it is ../mm-tap.ts).
//
// It watches eight voltages and says when a jack's wire number changes, with the
// exact sample it changed on. The main thread turns that sample into a send time.
//
//   gate, pitch  compared on every sample, so a change is reported where it
//                happened, and a new note's pitch leaves together with its gate.
//   cv           looked at 250 times a second, on a grid tied to the context's
//                frame count.
//   sync cable   the nine lanes after the jacks: how far a cable moves a sync
//                patch control. Looked at 120 times a second, and silent until
//                it leaves 0.
//
// THE CAP. No jack reports more than MM_MAX_UPDATES_PER_S times a second, gates
// included, so audio patched into a gate jack cannot flood the port. A gate that
// changes again too soon is not lost: the tap keeps comparing and reports where
// the gate has settled as soon as the wait is over. A 1 ms trigger therefore comes
// out 4 ms long. A pulse that starts AND ends inside the wait is dropped.

import {
  MM_CLASS,
  MM_JACK_COUNT,
  MM_MAX_UPDATES_PER_S,
  MM_SYNC_CV_UPDATES_PER_S,
  MM_TAP_LANES,
  gateIsHigh,
  syncCvNumber,
  toMmClass,
  toMmRange,
  valueToNumber,
  type MmClass,
  type MmRange,
} from './mm-wire';

/** One block's changes, as three parallel lists. Plain numbers clone cheaply. */
export interface MmTapReport {
  /** Context frame of each change (seconds = frame / sampleRate). */
  frames: number[];
  /** Jack, 0-based; from 8 up, a sync cable's lane (mm-wire syncCvAt). */
  jacks: number[];
  /** Wire number. For a sync cable, what it adds to the knob. */
  numbers: number[];
}

export interface MmTapConfig {
  /** Per jack, the saved class and range params. */
  classes: readonly number[];
  ranges: readonly number[];
}

export class MmTapCore {
  /** Samples between two looks at a cv jack, and the shortest wait between two
   *  reports from any jack. */
  readonly gap: number;
  /** The same for a sync cable. */
  readonly syncGap: number;

  private classes: MmClass[] = new Array(MM_JACK_COUNT).fill(MM_CLASS.cv);
  private ranges: MmRange[] = new Array(MM_JACK_COUNT).fill(toMmRange(0));
  private high: boolean[] = new Array(MM_JACK_COUNT).fill(false);
  private last: number[] = new Array(MM_JACK_COUNT).fill(-1);
  /** No cable means 0, which is also where the sender starts. */
  private lastSync: number[] = new Array(MM_TAP_LANES - MM_JACK_COUNT).fill(0);
  private nextAllowed: number[] = new Array(MM_JACK_COUNT).fill(-Infinity);

  constructor(sampleRate: number) {
    const rate = sampleRate > 0 ? sampleRate : 48000;
    this.gap = Math.max(1, Math.ceil(rate / MM_MAX_UPDATES_PER_S));
    this.syncGap = Math.max(1, Math.ceil(rate / MM_SYNC_CV_UPDATES_PER_S));
  }

  setConfig(config: Partial<MmTapConfig>): void {
    for (let j = 0; j < MM_JACK_COUNT; j++) {
      if (config.classes) this.classes[j] = toMmClass(config.classes[j] ?? 0);
      if (config.ranges) this.ranges[j] = toMmRange(config.ranges[j] ?? 0);
    }
  }

  /**
   * Read one block. `inputs[j]` is lane j's samples; undefined means no cable,
   * which reads as 0. `startFrame` is the context frame of the first sample.
   * Returns null when nothing changed.
   */
  process(
    inputs: readonly (Float32Array | undefined)[],
    frames: number,
    startFrame: number,
  ): MmTapReport | null {
    let report: MmTapReport | null = null;
    for (let j = 0; j < MM_JACK_COUNT; j++) {
      const samples = inputs[j];
      const cls = this.classes[j]!;
      const range = this.ranges[j]!;
      const isGate = cls === MM_CLASS.gate;
      const onGrid = cls === MM_CLASS.cv;
      const step = onGrid ? this.gap : 1;
      let i = onGrid ? (this.gap - (startFrame % this.gap)) % this.gap : 0;
      for (; i < frames; i += step) {
        const x = samples ? (samples[i] ?? 0) : 0;
        if (isGate) this.high[j] = gateIsHigh(x, this.high[j]!);
        const frame = startFrame + i;
        if (frame < this.nextAllowed[j]!) continue;
        const n = valueToNumber(isGate ? Number(this.high[j]) : x, cls, range);
        if (n === this.last[j]) continue;
        this.last[j] = n;
        this.nextAllowed[j] = frame + this.gap;
        report ??= { frames: [], jacks: [], numbers: [] };
        report.frames.push(frame);
        report.jacks.push(j);
        report.numbers.push(n);
      }
    }
    for (let s = 0; s < this.lastSync.length; s++) {
      const samples = inputs[MM_JACK_COUNT + s];
      let i = (this.syncGap - (startFrame % this.syncGap)) % this.syncGap;
      for (; i < frames; i += this.syncGap) {
        const n = samples ? syncCvNumber(samples[i] ?? 0) : 0;
        if (n === this.lastSync[s]) continue;
        this.lastSync[s] = n;
        report ??= { frames: [], jacks: [], numbers: [] };
        report.frames.push(startFrame + i);
        report.jacks.push(MM_JACK_COUNT + s);
        report.numbers.push(n);
      }
    }
    return report;
  }
}
