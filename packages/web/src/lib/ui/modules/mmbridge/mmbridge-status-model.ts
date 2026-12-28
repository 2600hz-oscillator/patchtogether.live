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
      if (snap.syncPatch) return syncLine(snap, name);
      return `Sending eight voltages to ${name}. The bridge patch is playing. The sync inputs do nothing in this patch.`;
    case 'lost':
      return 'Lost the MetaModule. Its jacks drop to 0 V. Plug it back in and it carries on by itself.';
  }
}

function syncLine(snap: MmLinkSnapshot, name: string): string {
  const patch = snap.syncJacks ? 'PT Sync Jacks 1' : 'PT Sync 1';
  const jacks = snap.syncJacks
    ? 'Cables into out4 to out8 are live; out1 to out3 do nothing in this patch.'
    : 'Cables into out1 to out8 do nothing in this patch.';
  if (snap.ramp === null) return `Connected to ${name}. ${patch} is playing. Looking for a ramp on In 2. ${jacks}`;
  if (snap.ramp) return `Connected to ${name}. ${patch} is playing, and a ramp is reaching In 2. ${jacks}`;
  return `${patch} is playing, but no ramp is reaching In 2, so Out 1 to 3 are at 0 V. Patch a vertical ramp from the video rack into In 2. ${jacks}`;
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
  const which = !snap.syncPatch
    ? 'the bridge patch'
    : snap.syncJacks ? 'the sync patch with jacks' : 'the sync patch';
  return snap.roundTripMs === null
    ? `${which} is answering`
    : `${which} answered in ${Math.round(snap.roundTripMs)} ms, there and back`;
}

/** The RAMP lamp is only there while the sync patch is. */
export const mmShowsRamp = (snap: MmLinkSnapshot): boolean =>
  snap.state === 'connected' && snap.syncPatch;

export const mmRampDetail = (snap: MmLinkSnapshot): string =>
  snap.ramp ? 'a ramp is running on In 2' : 'no ramp on In 2';
