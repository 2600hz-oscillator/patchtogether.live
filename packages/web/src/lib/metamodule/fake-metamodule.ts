// TEST DOUBLE. What the MetaModule and our two patches do with the bytes, as
// read in 4ms's firmware v2.4.3 source. Nothing in the app may import this.
//
// It shares the wire constants with the sender on purpose (a changed CC number
// is a change of protocol, and patch-file.test.ts pins those against the file).
// What it does NOT share is the encoder: it joins the bytes itself.

import { createFakeSyncPatch } from './fake-sync-patch';
import {
  MM_JACK_COUNT,
  MM_PING_CC,
  MM_PONG_CC,
  MM_SYNC_FIRST_JACK,
  MM_SYNC_JACKS_CC,
  MM_SYNC_MARK_CC,
  MM_SYNC_RAMP_CC,
  MM_ZERO_CC,
  jackCc,
  numberToVolts,
  plainCc,
  readCcs,
} from './wire';

export type FakePatch = 'bridge' | 'sync' | 'sync-jacks';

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
  /** Which of our patches is playing. Only `open` tells the app it changed. */
  patch: FakePatch;
  /** Open a patch: every CC-driven input starts at 0 V, and its reply module says
   *  each of its numbers once. */
  open(patch: FakePatch): Uint8Array[];
  /** The sync patch only: play `samples` of this voltage into In 2. `outs` is
   *  Out 1 to Out 3, sample by sample; `replies` is what the patch sends back. */
  play(samples: number, ramp: (t: number) => number): { outs: number[][]; replies: Uint8Array[] };
}

export function createFakeMetaModule(opts: { fourteenBit?: boolean } = {}): FakeMetaModule {
  const fourteenBit = opts.fourteenBit ?? true;
  const coarse = new Array<number>(32).fill(0);
  const value = new Array<number>(128).fill(0);
  const past: number[][] = Array.from({ length: MM_JACK_COUNT }, () => []);
  const sync = createFakeSyncPatch(96000);
  const lastReply = new Map<number, number>();
  let pings = 0;

  /** Volts from the jack numbers. What a sync patch draws comes out of `play`. */
  const volts = (jack: number): number => {
    const plays =
      fake.patch === 'bridge' || (fake.patch === 'sync-jacks' && jack >= MM_SYNC_FIRST_JACK);
    return plays ? numberToVolts(value[jackCc(jack)]!, value[MM_ZERO_CC]!) : 0;
  };

  /** The patch's reply module: a cell speaks only when its value changes. */
  function replies(): Uint8Array[] {
    if (!fake.answering || pings === 0) return [];
    const ping = value[MM_PING_CC]! >> 7;
    const cells: [number, number][] = [[MM_PONG_CC, ping]];
    if (fake.patch !== 'bridge') {
      cells.push([MM_SYNC_RAMP_CC, sync.hasRamp() ? ping : 0]);
      if (fake.patch === 'sync-jacks') cells.push([MM_SYNC_JACKS_CC, ping]);
      cells.push([MM_SYNC_MARK_CC, ping]);
    }
    return cells
      .filter(([cc, v]) => lastReply.get(cc) !== v)
      .map(([cc, v]) => {
        lastReply.set(cc, v);
        return plainCc(cc, v);
      });
  }

  const fake: FakeMetaModule = {
    answering: true,
    patch: 'bridge',
    open(patch) {
      fake.patch = patch;
      value.fill(0);
      coarse.fill(0);
      lastReply.clear();
      pings += 1;
      return replies();
    },
    receive(bytes) {
      const out: Uint8Array[] = [];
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
          out.push(...replies());
        }
      }
      return out;
    },
    play(samples, ramp) {
      const volts = (cc: number): number => Math.min(10, (value[cc]! * 10) / 16256);
      const outs = Array.from({ length: samples }, (_, t) => sync.step(ramp(t), volts));
      return { outs, replies: replies() };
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
