// CLIP PLAYER × VIDEO LOOKS — the pure readers and writers of the purple
// column's fields on `ClipPlayerData`.
//
// The clip launcher keeps one saved VIDEO LOOK per scene row (see
// `$lib/graph/video-looks.ts` for what a look is). This file is the launcher's
// side of that: which rows hold a look, which one is on, which one is waiting
// for the bar line, and the one write shape that queues one.
//
// PURE and store-free on purpose: the engine tick, the card, the hardware
// grids and the unit tests all read the same few fields, and none of them
// should have to import the graph layer to ask "does row 3 have a look?".
// Every writer mutates `d` IN PLACE inside the caller's transaction.

import { SCENE_STRIDE, type ClipPlayerData } from './clip-types';

type VideoFields = Pick<
  ClipPlayerData,
  'videoLooks' | 'videoMedia' | 'videoPlaying' | 'videoQueued' | 'videoQueuedImmediate' | 'videoApplied'
>;

/** The `videoLooks` key for a scene slot, or null when the slot is not one. */
export function videoLookKey(slot: number): string | null {
  const s = Math.trunc(Number(slot));
  if (!Number.isInteger(s) || s < 0 || s >= SCENE_STRIDE) return null;
  return String(s);
}

/** True when the scene at `slot` holds a saved look. PURE. */
export function hasVideoLook(data: VideoFields | undefined, slot: number): boolean {
  const key = videoLookKey(slot);
  if (key === null) return false;
  const raw = data?.videoLooks?.[key];
  return !!raw && typeof raw === 'object';
}

/** The raw stored look at `slot` (a live proxy in the app), or undefined. */
export function rawVideoLook(data: VideoFields | undefined, slot: number): unknown {
  const key = videoLookKey(slot);
  if (key === null) return undefined;
  const raw = data?.videoLooks?.[key];
  return raw && typeof raw === 'object' ? raw : undefined;
}

function coerceSlot(v: unknown): number | null {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < SCENE_STRIDE ? v : null;
}

/** The scene slot whose look is on, or null. PURE. */
export function readVideoPlaying(data: VideoFields | undefined): number | null {
  return coerceSlot(data?.videoPlaying);
}

/** The scene slot whose look is waiting for the bar line, or null. PURE. */
export function readVideoQueued(data: VideoFields | undefined): number | null {
  return coerceSlot(data?.videoQueued);
}

/** Is the waiting look marked NOW (skip the bar line)? PURE. */
export function videoQueuedImmediate(data: VideoFields | undefined): boolean {
  return data?.videoQueuedImmediate === true;
}

/** Read + coerce the applied counter, or null. PURE. */
export function readVideoApplied(data: VideoFields | undefined): { slot: number; n: number } | null {
  const raw = data?.videoApplied;
  if (!raw || typeof raw !== 'object') return null;
  const slot = coerceSlot((raw as { slot?: unknown }).slot);
  const n = Number((raw as { n?: unknown }).n);
  if (slot === null || !Number.isFinite(n)) return null;
  return { slot, n };
}

/**
 * QUEUE the look at `slot` — the one write shape every launch path uses (a
 * click on a purple cell, a scene launch from the card or a grid, the engine's
 * repeat auto-advance). A slot with no look returns false and writes NOTHING:
 * a scene without a video clip leaves the picture alone.
 */
export function applyVideoLaunchWrite(d: ClipPlayerData, slot: number, immediate: boolean): boolean {
  if (!hasVideoLook(d, slot)) return false;
  d.videoQueued = Math.trunc(slot);
  d.videoQueuedImmediate = immediate === true;
  return true;
}

/** Drop a waiting look without applying it. */
export function clearVideoQueued(d: ClipPlayerData): void {
  if (d.videoQueued !== null && d.videoQueued !== undefined) d.videoQueued = null;
  if (d.videoQueuedImmediate === true) d.videoQueuedImmediate = false;
}

/**
 * Mark the look at `slot` as APPLIED: it is the one that is on, nothing is
 * waiting, and the applied counter moves so every browser can tell a look
 * just came on. Two browsers applying the same look at the same instant both
 * write these same values, which is what makes the double apply harmless.
 */
export function markVideoApplied(d: ClipPlayerData, slot: number): void {
  const s = Math.trunc(slot);
  d.videoPlaying = s;
  clearVideoQueued(d);
  const prev = readVideoApplied(d);
  d.videoApplied = { slot: s, n: (prev?.n ?? 0) + 1 };
}

/** The cell states the purple column paints. */
export type VideoCellState = 'empty' | 'look' | 'queued' | 'active';

/** The state of the purple cell on `slot`. A waiting look outranks the one
 *  that is on, exactly as a queued pad outranks a playing one. PURE. */
export function videoCellState(data: VideoFields | undefined, slot: number): VideoCellState {
  if (!hasVideoLook(data, slot)) return 'empty';
  if (readVideoQueued(data) === slot) return 'queued';
  if (readVideoPlaying(data) === slot) return 'active';
  return 'look';
}
