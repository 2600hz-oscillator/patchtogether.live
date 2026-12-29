// The MetaModule bridge's wire format, for the web package. The numbers live in
// the dsp package because the audio thread needs them too; see the header there.
// This file adds the MIDI bytes, built with the app's own CC encoder.

import { cc14Messages, ccMessage } from '$lib/midi/cc-out';
import {
  MM_CHANNEL,
  MM_ZERO_CC,
  coarseByte,
  jackCc,
  syncCc,
  type MmSyncControl,
} from '../../../../dsp/src/lib/mm-wire';

export * from '../../../../dsp/src/lib/mm-wire';

/** One control of one of the sync patch's outputs. */
export interface MmSyncSlot {
  control: MmSyncControl;
  output: number;
}

/** Which number: a jack (0 to 7), the zero line, or a sync control. */
export type MmSlot = number | 'zero' | MmSyncSlot;

export function slotCc(slot: MmSlot): number {
  if (slot === 'zero') return MM_ZERO_CC;
  return typeof slot === 'number' ? jackCc(slot) : syncCc(slot.control, slot.output);
}

/**
 * The messages that move one number to `n`, coarse first.
 *
 * The coarse byte acts the moment it lands and resets the fine one, so it must
 * go first and must always be followed by its fine byte. When only the fine
 * byte changed it goes alone, which avoids that step altogether.
 *
 * `lastN` is the number last SENT to this port, or null when that is unknown.
 */
export function slotMessages(slot: MmSlot, n: number, lastN: number | null): Uint8Array[] {
  if (n === lastN) return [];
  if (typeof slot === 'object' && slot.control === 'bars') return [plainCc(slotCc(slot), n)];
  const pair = cc14Messages(MM_CHANNEL, slotCc(slot), n);
  if (lastN !== null && coarseByte(lastN) === coarseByte(n)) return pair.slice(1);
  return pair;
}

/**
 * Join messages into one buffer for a single `send`. Web MIDI allows several
 * complete messages in one call; a fake port must therefore split them again.
 */
export function packMessages(messages: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(messages.reduce((sum, m) => sum + m.length, 0));
  let at = 0;
  for (const m of messages) {
    out.set(m, at);
    at += m.length;
  }
  return out;
}

/** One plain CC on the bridge's channel. */
export function plainCc(cc: number, value: number): Uint8Array {
  return ccMessage(MM_CHANNEL, cc, value);
}

/** Read the CCs out of one send or one received message. Anything that is not a
 *  complete CC is skipped. */
export function readCcs(bytes: ArrayLike<number>): { channel: number; cc: number; value: number }[] {
  const found: { channel: number; cc: number; value: number }[] = [];
  let i = 0;
  while (i < bytes.length) {
    const status = bytes[i]!;
    if ((status & 0xf0) === 0xb0 && i + 2 < bytes.length) {
      found.push({ channel: (status & 0x0f) + 1, cc: bytes[i + 1]!, value: bytes[i + 2]! });
      i += 3;
    } else {
      i += 1;
      while (i < bytes.length && bytes[i]! < 0x80) i += 1;
    }
  }
  return found;
}
