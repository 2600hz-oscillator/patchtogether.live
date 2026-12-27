// A module that is recording cannot be removed.
//
// TWOTRACKS keeps its tape in the module's own audio worklet, so removing the
// module destroys the take and undo cannot bring it back. Owner ruling
// 2026-12-27: block it.
//
// Being in record is a fact about ONE browser: each person's copy of the rack
// has its own tape. The state mirrored on `node.data` cannot stand in for it: in a
// shared rack every browser reports its own reel there, so somebody arriving
// writes "idle" over it, and a saved rack can carry "rec" from last time. So the module reports here from its own worklet, and other people's
// recordings arrive over presence (multiplayer/recording-presence.ts), which
// goes away by itself when that person leaves.
//
// This file is only the answer. The places that remove a module ask it.

const here = new Set<string>();
const watchers = new Set<() => void>();
let elsewhere: () => Iterable<string> = () => [];

/** The module `nodeId` started or stopped recording in this browser. */
export function setRecordingHere(nodeId: string, recording: boolean): void {
  if (here.has(nodeId) === recording) return;
  if (recording) here.add(nodeId);
  else here.delete(nodeId);
  for (const w of watchers) w();
}

/** Ids of the modules recording in this browser. */
export const recordingHere = (): string[] => [...here];

export function onRecordingHereChange(fn: () => void): () => void {
  watchers.add(fn);
  return () => void watchers.delete(fn);
}

/** Where to read other people's recordings from. Returns the way to undo it. */
export function setRecordingElsewhere(read: () => Iterable<string>): () => void {
  elsewhere = read;
  return () => {
    if (elsewhere === read) elsewhere = () => [];
  };
}

export const RECORDING_HERE = 'TWOTRACKS is recording. Stop the recording first.';
export const RECORDING_ELSEWHERE =
  'Someone else here is recording on TWOTRACKS. They need to stop the recording first.';

/** For a delete made on the way out, put back on return (storage/put-back.ts). */
export const RECORDING_KEPT = 'The TWOTRACKS you deleted is still here. Someone is recording on it.';

/** Why these modules cannot be removed now, or null when they can. */
export function recordingBlocksRemoval(nodeIds: Iterable<string>): string | null {
  const ids = new Set(nodeIds);
  if ([...here].some((id) => ids.has(id))) return RECORDING_HERE;
  if ([...elsewhere()].some((id) => ids.has(id))) return RECORDING_ELSEWHERE;
  return null;
}
