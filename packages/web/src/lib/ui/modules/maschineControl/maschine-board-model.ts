// Spoken names for the Maschine board. Built here rather than inline so the
// accessible expression and the painted one are structurally different.

import { MASCHINE_SCREEN_LABELS, screenOfEncoder } from '$lib/graph/maschine-control';

/** `Encoder 6, right screen`. `slot` is 0-based. */
export function encoderPositionName(slot: number): string {
  const screen = MASCHINE_SCREEN_LABELS[screenOfEncoder(slot)]?.toLowerCase() ?? '';
  return `Encoder ${slot + 1}, ${screen} screen`;
}

export function emptyEncoderName(slot: number): string {
  return `${encoderPositionName(slot)} — empty`;
}

export function screenPickerName(screen: number): string {
  const side = MASCHINE_SCREEN_LABELS[screen]?.toLowerCase() ?? '';
  return `What the ${side} screen shows`;
}

export function boardName(assigned: number, total: number): string {
  return `Maschine board — two screens of four encoders, ${assigned} of ${total} assigned`;
}
