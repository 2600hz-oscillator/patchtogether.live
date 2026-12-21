// Watching who leads a bot (Carl or Mike) without rebuilding it on every
// cursor move.
//
// The leader is computed from awareness, and awareness changes on every
// cursor move of every person in the room. The rack page runs the bot only in
// the leader's tab, in an effect that reads the leader state. Handing it a
// fresh object on each awareness change made that effect stop the bot,
// rebuild its catalog, re-seed it and restart its timer, at cursor rate, so
// the bot could not tick while anyone moved a mouse. Only two facts decide
// what that effect does: who leads, and whether that is this tab.

export interface LeaderFacts {
  leaderClientId: number | null;
  isLocalLeader: boolean;
}

export function sameLeader(a: LeaderFacts, b: LeaderFacts): boolean {
  return a.leaderClientId === b.leaderClientId && a.isLocalLeader === b.isLocalLeader;
}

export interface ChangeSource {
  on(event: 'change', handler: () => void): void;
  off(event: 'change', handler: () => void): void;
}

/**
 * Call `onChange` once now, then again only when who leads changes. Listens
 * to awareness `change` alone: the leader is read from state contents, and
 * `update` adds only repeats and unchanged keep-alives.
 */
export function watchLeader<T extends LeaderFacts>(
  awareness: ChangeSource,
  compute: () => T,
  onChange: (info: T) => void,
): () => void {
  let last: T | null = null;
  const fire = () => {
    const next = compute();
    if (last && sameLeader(last, next)) return;
    last = next;
    onChange(next);
  };
  awareness.on('change', fire);
  fire();
  return () => awareness.off('change', fire);
}
