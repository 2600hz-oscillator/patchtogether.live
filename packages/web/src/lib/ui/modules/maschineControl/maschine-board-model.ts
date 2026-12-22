// Spoken names for the Maschine board. Built here rather than inline so the
// accessible expression and the painted one are structurally different.

import { MASCHINE_SCREEN_LABELS, screenOfEncoder } from '$lib/graph/maschine-control';
import type { MaschineLinkStatus } from '$lib/ui/modules/maschine-cell-actions';
import type { MaschineVideoTransport } from '$lib/control/maschine/maschine-video-link';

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

// ── The CONNECT button's words (owner ruling 2026-12-22, "Yes, wording as
//    shown") ──────────────────────────────────────────────────────────────
//
// The button says how the connection is going, on the button itself, so the
// face gains no status line. At rest it says "Connect Maschine", the same as
// its caption; every other wording exists only after a press.

export interface MaschineConnectWords {
  label: string;
  title: string;
  /** 'ok' once connected, 'warn' when the player has something to do. */
  tone?: 'ok' | 'warn';
}

export const MASCHINE_CONNECT_LABEL = 'Connect Maschine';
export const MASCHINE_CONNECT_TITLE =
  'Connect to a Maschine+ over USB and show this board on its knobs and screens.';

/** The words for a status. `transport` is how frames go while ready. PURE. */
export function maschineConnectWords(
  status: MaschineLinkStatus,
  transport: MaschineVideoTransport | null,
): MaschineConnectWords {
  switch (status) {
    case 'idle':
      return { label: MASCHINE_CONNECT_LABEL, title: MASCHINE_CONNECT_TITLE };
    case 'connecting':
      return { label: 'Connecting…', title: 'Waiting for the Maschine+ to answer.' };
    case 'ready':
      return transport === 'websocket'
        ? { label: 'Connected', title: 'Connected. Screens get video over the USB cable.', tone: 'ok' }
        : {
            label: 'Connected',
            title:
              'Connected. Screens get video over MIDI, which is slower. Chrome may need you to allow "local network" access.',
            tone: 'ok',
          };
    case 'no-midi-access':
      return {
        label: 'MIDI not allowed',
        title: 'This browser did not allow MIDI for this site. Allow it and press again.',
        tone: 'warn',
      };
    case 'no-device':
      return { label: 'No Maschine found', title: 'Plug the Maschine+ in with USB and press again.', tone: 'warn' };
    case 'no-answer':
      return {
        label: 'Maschine not ready',
        title: "The Maschine+ is plugged in but isn't running the patchtogether app yet.",
        tone: 'warn',
      };
    case 'version-mismatch':
      return {
        label: 'Update needed',
        title: 'The Maschine+ is running a different version of the patchtogether app.',
        tone: 'warn',
      };
  }
}

// ── The small copy of each screen (owner ruling 2026-12-22, "Yes, add it") ──

/** What a screen's small copy shows: nothing (not connected), the picture
 *  last sent, or a drawing of the four legends the device shows. */
export type MaschineThumbKind = 'dark' | 'frame' | 'legends';

/** `Left screen on the Maschine: showing SHAPES`. */
export function screenThumbName(screen: number, kind: MaschineThumbKind, title: string | null): string {
  const lower = (MASCHINE_SCREEN_LABELS[screen] ?? '').toLowerCase();
  const side = lower.charAt(0).toUpperCase() + lower.slice(1);
  const what =
    kind === 'dark'
      ? 'not connected'
      : kind === 'legends'
        ? 'showing the encoder names'
        : `showing ${title ?? 'a video module'}`;
  return `${side} screen on the Maschine: ${what}`;
}
