// Is this the first rack of their own this browser has opened? Only that one
// comes with a synth and a loop in it (graph/first-rack.ts).
//
// "Waiting" is written before the rack loads and "done" once it has been dealt
// with, so a refresh in between does not lose it.
import { TUTORIAL_SEEN_KEY } from '$lib/ui/help/help-overlay.svelte';

const KEY = 'pt:first-rack';

/** Ask before the rack is on screen: the tutorial marks this browser as it opens. */
export function firstRackIsWaiting(): boolean {
  try {
    const mark = localStorage.getItem(KEY);
    if (mark) return mark === 'waiting';
    // Someone who has seen the tutorial open has already had a rack here.
    const first = localStorage.getItem(TUTORIAL_SEEN_KEY) === null;
    localStorage.setItem(KEY, first ? 'waiting' : 'done');
    return first;
  } catch {
    return false; // nothing can be remembered, so every rack would look like the first
  }
}

export function firstRackDone(): void {
  try {
    localStorage.setItem(KEY, 'done');
  } catch {
    /* see above */
  }
}
