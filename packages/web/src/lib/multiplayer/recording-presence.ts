// Tells the others in a shared rack which modules are recording in this
// browser, and reads theirs, so nobody can remove a module out from under
// somebody else's take (graph/recording-lock.ts). Presence, not the rack's
// document: it ends when the person leaves, so a closed tab cannot leave a
// module that nobody may remove.

import type { Awareness } from 'y-protocols/awareness';
import { onRecordingHereChange, recordingHere, setRecordingElsewhere } from '$lib/graph/recording-lock';

export const RECORDING_AWARENESS_FIELD = 'recordingNodeIds';

/** Share both ways until the returned function is called. */
export function shareRecording(awareness: Awareness): () => void {
  const publish = () => awareness.setLocalStateField(RECORDING_AWARENESS_FIELD, recordingHere());
  const stopPublishing = onRecordingHereChange(publish);
  const stopReading = setRecordingElsewhere(() => {
    const ids: string[] = [];
    for (const [clientId, state] of awareness.getStates()) {
      if (clientId === awareness.clientID) continue;
      const theirs = (state as Record<string, unknown>)[RECORDING_AWARENESS_FIELD];
      if (Array.isArray(theirs)) ids.push(...theirs.filter((id): id is string => typeof id === 'string'));
    }
    return ids;
  });
  if (recordingHere().length > 0) publish();
  return () => {
    stopPublishing();
    stopReading();
  };
}
