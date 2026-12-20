// The PURPLE COLUMN's gestures — one plain-TypeScript action per gesture, the
// same shape as `clipplayer-face-actions.ts` next door (and for the same
// reason: a gesture that lives only inside a component is lost the day a
// second surface needs it).
//
// The model is `$lib/graph/video-looks.ts` (what a look is) and
// `$lib/graph/video-looks-store.ts` (save / recall against the live patch).
// This file is only the launcher's side: which gesture calls which, the copy
// buffer, and the one place that decides "wait for the bar line or not".

import { getActiveEngine } from '$lib/audio/engine-ref';
import { applyVideoLaunchWrite, hasVideoLook } from '$lib/audio/modules/clip-video';
import {
  clearVideoLook,
  copyVideoLook,
  pasteVideoLook,
  recallVideoLook,
  saveVideoLook,
  videoAreaModuleIds,
  type CopiedVideoLook,
} from '$lib/graph/video-looks-store';
import { clipplayerData, writeClipplayerData } from './clipplayer-face-actions';

/**
 * THE COPY BUFFER FOR LOOKS. Its own buffer, not the clip clipboard: a look
 * can only be pasted onto a purple cell and a clip only onto a pad, so sharing
 * one buffer would only mean that copying a look makes you lose the clip you
 * copied a moment ago.
 *
 * Yours only, never synced, gone on reload — exactly like the clip clipboard.
 */
let copied: CopiedVideoLook | null = null;

/** Is there a copied look to paste? */
export function videoLookClipboardLoaded(): boolean {
  return copied !== null;
}

/** Test seam: empty the copy buffer. */
export function __test_resetVideoLookClipboard(): void {
  copied = null;
}

/** How many modules a save would capture right now. */
export function videoAreaModuleCount(nodeId: string): number {
  return videoAreaModuleIds(nodeId).length;
}

/**
 * LAUNCH the look on `slot`: queue it, and the clip engine brings it on at the
 * next bar line (right away with `immediate`, QNT off, or nothing playing).
 *
 * ⚠ WITH NO ENGINE IT IS APPLIED HERE, DIRECTLY. The engine is what consumes
 * the queue, and it does not exist until sound is switched on. A look is
 * picture, not sound: it must work before that, and there is no bar line to
 * wait for anyway.
 *
 * Returns false when the cell holds no look.
 */
export function launchClipplayerVideoLook(nodeId: string, slot: number, immediate = false): boolean {
  if (!hasVideoLook(clipplayerData(nodeId), slot)) return false;
  if (!getActiveEngine()) return recallVideoLook(nodeId, slot);
  writeClipplayerData(nodeId, (d) => {
    applyVideoLaunchWrite(d, slot, immediate);
  });
  return true;
}

/**
 * SAVE VIDEO STATE into the cell on `slot` — what the menu row and a
 * double-click on an empty cell both do. Returns how many modules were saved,
 * or null when there was nothing to save (no module in the video area): an
 * empty look would only be a cell that does nothing when launched.
 */
export function saveClipplayerVideoLook(nodeId: string, slot: number): number | null {
  if (videoAreaModuleCount(nodeId) === 0) return null;
  return saveVideoLook(nodeId, slot)?.modules ?? null;
}

/** COPY the look on `slot`. False when the cell is empty. */
export function copyClipplayerVideoLook(nodeId: string, slot: number): boolean {
  const got = copyVideoLook(nodeId, slot);
  if (!got) return false;
  copied = got;
  return true;
}

/** PASTE the copied look into the cell on `slot`. False when nothing is copied. */
export function pasteClipplayerVideoLook(nodeId: string, slot: number): boolean {
  if (!copied) return false;
  return pasteVideoLook(nodeId, slot, copied);
}

/** CLEAR the cell on `slot`. False when it was already empty. */
export function clearClipplayerVideoLook(nodeId: string, slot: number): boolean {
  return clearVideoLook(nodeId, slot);
}
