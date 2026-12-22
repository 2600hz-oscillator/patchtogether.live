// VIDEO LOOKS × the rack export: carry the video files that only a look uses.
//
// The rack .zip already carries every video file a module HOLDS RIGHT NOW (the
// export registry hands over their bytes). A saved look can name a file that
// no module holds at the moment of export: scene 2 plays clip B, and scene 1's
// look still wants clip A back. Those bytes are only in this browser's file
// store, so without this the rack would load on another machine with scene 1
// pointing at a file that is not there.
//
// The LOAD side needs nothing new: it already seeds every 'video' entry of the
// .zip into the file store under its id, and a look names its files by that
// same id.
//
// PURE orchestration: the file reader is passed in, so this is testable
// without IndexedDB.

import type { LookFileRef } from './video-looks';
import type { PerformanceMedia } from './performance-zip';

/** The little of a `File` this needs. */
export interface LookFileBytes {
  name: string;
  size: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}

/**
 * Resolve the bytes of every look-named file that is not in the export yet.
 *
 * `have` = the ids already in the export (files a module holds now).
 * `readFile` = read a stored file by id; null or a throw both mean "not in
 * this browser" (never picked here, the file moved, or the browser has not
 * been given permission to read it again this session).
 *
 * A file that cannot be read, is empty, or is over `maxBytes` is NOT a reason
 * to fail the export: it is listed in `missing` so the caller can say so.
 */
export async function collectLookOnlyVideoMedia(
  refs: readonly LookFileRef[],
  have: ReadonlySet<string>,
  readFile: (handleId: string) => Promise<LookFileBytes | null>,
  maxBytes: number,
): Promise<{ media: PerformanceMedia[]; missing: string[] }> {
  const media: PerformanceMedia[] = [];
  const missing: string[] = [];
  const done = new Set<string>(have);
  for (const ref of refs) {
    if (done.has(ref.handleId)) continue;
    done.add(ref.handleId);
    let file: LookFileBytes | null = null;
    try {
      file = await readFile(ref.handleId);
    } catch {
      file = null;
    }
    if (!file || file.size === 0 || file.size > maxBytes) {
      missing.push(ref.name || ref.handleId);
      continue;
    }
    const entry: PerformanceMedia = {
      nodeId: ref.nodeId,
      handleId: ref.handleId,
      role: 'video',
      name: ref.name || file.name,
      bytes: new Uint8Array(await file.arrayBuffer()),
    };
    if (ref.slot !== undefined && ref.slot > 0) entry.slot = ref.slot;
    media.push(entry);
  }
  return { media, missing };
}
