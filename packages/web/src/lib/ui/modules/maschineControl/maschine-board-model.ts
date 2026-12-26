// Spoken names for the Maschine board. Built here rather than inline so the
// accessible expression and the painted one are structurally different.

import { MASCHINE_SCREEN_LABELS } from '$lib/graph/maschine-control';
import { MASCHINE_PROTOCOL_VERSION } from '$lib/control/maschine/maschine-protocol';
import type { MaschineLinkStatus } from '$lib/ui/modules/maschine-cell-actions';
import type { MaschineVideoTransport } from '$lib/control/maschine/maschine-video-link';

// ── The CONNECT button's words (owner ruling 2026-12-22, "Yes, wording as
//    shown"; more states from the usability changes the owner
//    accepted, relayed 2026-12-26) ────
//
// The button says how the connection is going, on the button itself. Under it,
// in the dock, one short line (`note`) says what will happen or what to do
// next, and every state that needs the player points at the guide. At rest the
// button says "Connect Maschine", the same as its caption, and the line names
// what the browser is about to ask.

export interface MaschineConnectWords {
  label: string;
  title: string;
  /** 'ok' once connected, 'warn' when the player has something to do. */
  tone?: 'ok' | 'warn';
  /** The line under the button. */
  note?: string;
  /** Where the line's link goes. On every 'warn' state. */
  guide?: string;
}

export const MASCHINE_CONNECT_LABEL = 'Connect Maschine';
export const MASCHINE_CONNECT_TITLE =
  'Connect to a Maschine+ over USB and show this board on its knobs and screens.';
export const MASCHINE_CONNECT_NOTE =
  'Your browser may ask two things: to use MIDI devices, and to reach devices on your local network. Allow both.';
/** The guide's own list of these states and what to do. */
export const MASCHINE_GUIDE_HREF = '/docs/modules/maschineControl#trouble';

/** The browsers whose reason for slow screens differs. */
export type MaschineBrowser = 'chrome' | 'edge-mac' | 'other';

/** Which of those a user agent string is. Edge and Opera say "Chrome" too. PURE. */
export function maschineBrowser(userAgent: string): MaschineBrowser {
  if (/\bEdg\//.test(userAgent)) return /Mac OS X/.test(userAgent) ? 'edge-mac' : 'other';
  if (/\bOPR\//.test(userAgent)) return 'other';
  return /\bChrome\//.test(userAgent) ? 'chrome' : 'other';
}

const SLOW_SCREENS: Record<MaschineBrowser, string> = {
  chrome: 'Allow local network access for this site, then press again for faster screens.',
  'edge-mac': 'Edge on a Mac is blocking the fast link to the screens. Chrome can use it.',
  other: 'The fast link to the screens did not open, so pictures go over MIDI.',
};

export interface MaschineConnectFacts {
  browser: MaschineBrowser;
  /** The version the Maschine+ answered with. */
  deviceVersion: number | null;
}

/** The words for a status. `transport` is how frames go while ready. PURE. */
export function maschineConnectWords(
  status: MaschineLinkStatus,
  transport: MaschineVideoTransport | null,
  facts: MaschineConnectFacts,
): MaschineConnectWords {
  /** A state the player can do something about: the line is also the hover text. */
  const todo = (label: string, note: string): MaschineConnectWords => ({
    label,
    title: note,
    tone: 'warn',
    note,
    guide: MASCHINE_GUIDE_HREF,
  });
  switch (status) {
    case 'idle':
      return { label: MASCHINE_CONNECT_LABEL, title: MASCHINE_CONNECT_TITLE, note: MASCHINE_CONNECT_NOTE };
    case 'connecting':
      return { label: 'Connecting…', title: 'Waiting for the Maschine+ to answer.' };
    case 'ready':
      return transport === 'websocket'
        ? { label: 'Connected', title: 'Connected. Screens get video over the USB cable.', tone: 'ok' }
        : todo('Connected · slow screens', SLOW_SCREENS[facts.browser]);
    case 'unplugged':
      return todo('Maschine unplugged', 'Plug it back in and it carries on where you left off.');
    case 'unsupported':
      return todo('Use Chrome or Edge', "This browser can't use MIDI devices. Open this page in Chrome or Edge.");
    case 'no-midi-access':
      return todo('MIDI not allowed', 'This browser did not allow MIDI for this site. Allow it and press again.');
    case 'no-prompt':
      return todo(
        'Allow MIDI first',
        'The browser is waiting for you to allow MIDI. Look for a question or an icon by the address bar, then press again.',
      );
    case 'no-device':
      return todo(
        'No Maschine found',
        'Plug the Maschine+ in with USB. If it is plugged in, its USB link is off and has to be turned on again. It connects by itself once it shows up.',
      );
    case 'no-answer':
      return todo(
        'Maschine not ready',
        "The Maschine+ is plugged in but isn't running the patchtogether app yet. It connects by itself once the app starts.",
      );
    case 'version-mismatch': {
      const ours = `This page uses version ${MASCHINE_PROTOCOL_VERSION}`;
      const theirs = facts.deviceVersion;
      if (theirs === null) return todo('Update needed', `${ours} and the Maschine+ uses another.`);
      return todo(
        'Update needed',
        `${ours} and the Maschine+ uses version ${theirs}. ` +
          (theirs > MASCHINE_PROTOCOL_VERSION ? 'Reload this page.' : 'Update the app on the Maschine+.'),
      );
    }
    case 'other-tab':
      return todo('In another tab', 'Another tab is using the Maschine+. Press to use it here instead.');
  }
}

/** The status for the lane tile, where the button is only an arrow. Nothing
 *  before the first press. PURE. */
export function maschineTileWords(
  words: MaschineConnectWords,
  status: MaschineLinkStatus,
): { text: string; tone?: 'ok' | 'warn' } | null {
  return status === 'idle' ? null : { text: words.label, tone: words.tone };
}

// ── The small copy of each screen (owner ruling 2026-12-22, "Yes, add it") ──

/** What a screen's small copy shows: nothing (not connected), the picture
 *  last sent, or a drawing of the title and legends the device shows. */
export type MaschineThumbKind = 'dark' | 'frame' | 'legends';

/** `Left screen on the Maschine: showing SHAPES`. */
export function screenThumbName(screen: number, kind: MaschineThumbKind, title: string | null): string {
  const lower = (MASCHINE_SCREEN_LABELS[screen] ?? '').toLowerCase();
  const side = lower.charAt(0).toUpperCase() + lower.slice(1);
  const what =
    kind === 'dark'
      ? 'not connected'
      : kind === 'legends'
        ? `showing ${title ?? 'the knob names'}`
        : `showing ${title ?? 'a video module'}`;
  return `${side} screen on the Maschine: ${what}`;
}
