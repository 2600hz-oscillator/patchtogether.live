// TEST DOUBLE. What the MetaModule and our bridge patch do with the bytes, as
// read in 4ms's firmware v2.4.3 source. Nothing in the app may import this.
//
// It shares the wire constants with the sender on purpose (a changed CC number
// is a change of protocol, and patch-file.test.ts pins those against the file).
// What it does NOT share is the encoder: it joins the bytes itself.

import {
  MM_JACK_COUNT,
  MM_PING_CC,
  MM_PONG_CC,
  MM_ZERO_CC,
  jackCc,
  numberToVolts,
  plainCc,
  readCcs,
} from './wire';

export interface FakeMetaModule {
  /** Take the bytes of one send. Returns what the patch sends back. */
  receive(bytes: ArrayLike<number>): Uint8Array[];
  /** Volts at a jack, 0-based. */
  volts(jack: number): number;
  /** Every voltage a jack has been at, in order, coarse-only moments included. */
  history(jack: number): number[];
  /** The USB cable comes out: the firmware zeroes every CC-driven input. */
  unplug(): void;
  pings(): number;
  /** False makes it behave as if some other patch were loaded. */
  answering: boolean;
}

export function createFakeMetaModule(opts: { fourteenBit?: boolean } = {}): FakeMetaModule {
  const fourteenBit = opts.fourteenBit ?? true;
  const coarse = new Array<number>(32).fill(0);
  const value = new Array<number>(128).fill(0);
  const past: number[][] = Array.from({ length: MM_JACK_COUNT }, () => []);
  let pings = 0;
  let lastPong = -1;

  const volts = (jack: number): number =>
    numberToVolts(value[jackCc(jack)]!, value[MM_ZERO_CC]!);

  const fake: FakeMetaModule = {
    answering: true,
    receive(bytes) {
      const replies: Uint8Array[] = [];
      for (const { cc, value: v } of readCcs(bytes)) {
        if (fourteenBit && cc < 32) {
          coarse[cc] = v;
          value[cc] = v << 7;
        } else if (fourteenBit && cc < 64) {
          value[cc - 32] = (coarse[cc - 32]! << 7) | v;
        } else {
          value[cc] = v << 7;
        }
        for (let j = 0; j < MM_JACK_COUNT; j++) past[j]!.push(volts(j));
        if (cc === MM_PING_CC) {
          pings += 1;
          // The patch's module only speaks when its value changes.
          if (fake.answering && v !== lastPong) {
            lastPong = v;
            replies.push(plainCc(MM_PONG_CC, v));
          }
        }
      }
      return replies;
    },
    volts,
    history: (jack) => past[jack]!,
    unplug() {
      value.fill(0);
      for (let j = 0; j < MM_JACK_COUNT; j++) past[j]!.push(volts(j));
    },
    pings: () => pings,
  };
  return fake;
}
