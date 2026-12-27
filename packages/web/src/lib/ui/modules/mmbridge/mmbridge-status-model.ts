// Every sentence the MetaModule bridge's face can say.

import type { MmLinkSnapshot } from '$lib/metamodule/link';

/** The line on the face: what is connected, or what to do next. No numbers. */
export function mmStatusLine(snap: MmLinkSnapshot): string {
  const name = snap.port?.name ?? 'the MetaModule';
  switch (snap.state) {
    case 'off':
      return 'Not connected here. Press Connect if the MetaModule is plugged into this computer.';
    case 'asking':
      return 'Waiting for you to allow MIDI in the browser.';
    case 'unsupported':
      return 'This browser cannot talk to MIDI devices. Use Chrome or Edge.';
    case 'refused':
      return 'MIDI is not allowed for this site. Allow it from the address bar, then press Connect again.';
    case 'no-prompt':
      return 'The browser did not ask about MIDI. Look for a MIDI icon in the address bar, allow it, then press Connect again.';
    case 'not-found':
      return 'No MetaModule found. Plug it in with USB and set its USB mode to Device, MIDI.';
    case 'checking':
      return `Sending eight voltages to ${name}. Looking for the bridge patch.`;
    case 'no-answer':
      return `Sending to ${name}, but the bridge patch is not answering. Open PT Bridge 1 on the MetaModule and press play.`;
    case 'connected':
      return `Sending eight voltages to ${name}. The bridge patch is playing.`;
    case 'lost':
      return 'Lost the MetaModule. Its jacks drop to 0 V. Plug it back in and it carries on by itself.';
  }
}

export const mmIsSending = (snap: MmLinkSnapshot): boolean =>
  snap.state === 'checking' || snap.state === 'no-answer' || snap.state === 'connected';

/** Offer the patch file when it may be what is missing. */
export const mmOffersPatch = (snap: MmLinkSnapshot): boolean =>
  snap.state === 'no-answer' || snap.state === 'not-found';

export function mmLinkDetail(snap: MmLinkSnapshot): string {
  if (!mmIsSending(snap)) return 'nothing is being sent';
  if (snap.late === 0) return `sending to ${snap.port?.name}, every change on time so far`;
  return `sending to ${snap.port?.name}, ${snap.late} changes went out late so far`;
}

export function mmPatchDetail(snap: MmLinkSnapshot): string {
  if (snap.state !== 'connected') return 'the bridge patch has not answered';
  return snap.roundTripMs === null
    ? 'the bridge patch is answering'
    : `the bridge patch answered in ${Math.round(snap.roundTripMs)} ms, there and back`;
}
