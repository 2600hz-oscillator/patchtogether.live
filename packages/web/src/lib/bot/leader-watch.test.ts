// The rack page runs Carl (or Mike) in the leader's tab, in an effect that
// reads the leader state it is handed by `observeLeader`. Handing it a fresh
// object re-runs that effect, which stops the bot, rebuilds its catalog,
// re-seeds it and restarts its timer (the review reproduced the re-run on
// Svelte 5.55.5). This suite's environment loads Svelte's server build, where
// effects do not run, so these tests pin the part that decides it: how often
// the page is handed a new leader object.

import { describe, expect, it } from 'vitest';
import { sameLeader, watchLeader } from './leader-watch';
import {
  computeLeader as computeCarlLeader,
  observeLeader as observeCarlLeader,
  publishLeaderCandidacy as publishCarl,
} from '$lib/carl/session-leader-elected';
import {
  observeLeader as observeMikeLeader,
  publishLeaderCandidacy as publishMike,
} from '$lib/mike/session-leader-elected';

/** Just enough of Y.Awareness: states, and `change` / `update` listeners. */
class FakeAwareness {
  readonly states = new Map<number, Record<string, unknown>>();
  private readonly listeners = { change: new Set<() => void>(), update: new Set<() => void>() };
  constructor(readonly clientID: number) { this.states.set(clientID, {}); }
  getStates() { return this.states; }
  getLocalState() { return this.states.get(this.clientID) ?? null; }
  setLocalStateField(field: string, value: unknown) {
    this.states.set(this.clientID, { ...this.getLocalState(), [field]: value });
    this.emit();
  }
  /** A remote peer's state arrived (or left, with `null`). */
  setRemote(clientId: number, state: Record<string, unknown> | null) {
    if (state) this.states.set(clientId, state); else this.states.delete(clientId);
    this.emit();
  }
  /** An unchanged keep-alive: `update` without `change`, as Y.Awareness does. */
  keepAlive() { for (const fn of this.listeners.update) fn(); }
  on(event: 'change' | 'update', fn: () => void) { this.listeners[event].add(fn); }
  off(event: 'change' | 'update', fn: () => void) { this.listeners[event].delete(fn); }
  listenerCount() { return this.listeners.change.size + this.listeners.update.size; }
  private emit() { for (const fn of this.listeners.change) fn(); for (const fn of this.listeners.update) fn(); }
}

const providerOf = (aw: FakeAwareness) => ({ awareness: aw }) as never;

/** Twenty cursor moves from this tab and a peer, with keep-alives between. */
function busyRoom(aw: FakeAwareness): void {
  for (let i = 0; i < 20; i++) {
    aw.setLocalStateField('cursor', { x: i, y: i });
    aw.setRemote(9, { user: { id: 'b' }, cursor: { x: i, y: 0 } });
    aw.keepAlive();
  }
}

describe('the leader state is handed over only when the leader changes', () => {
  for (const [name, observe, publish] of [
    ['Carl', observeCarlLeader, publishCarl],
    ['Mike', observeMikeLeader, publishMike],
  ] as const) {
    it(`${name}: cursor moves hand over nothing; a new leader, and its leaving, do`, () => {
      const aw = new FakeAwareness(3);
      const handed: Array<{ leaderClientId: number | null; isLocalLeader: boolean }> = [];
      const stop = observe(providerOf(aw), (info) => handed.push(info));
      expect(handed).toHaveLength(1);
      publish(aw);
      expect(handed.at(-1)).toMatchObject({ leaderClientId: 3, isLocalLeader: true });
      expect(handed).toHaveLength(2);
      busyRoom(aw);
      expect(handed).toHaveLength(2);
      // A peer with a lower client id becomes a candidate: it leads now.
      const field = name === 'Carl' ? 'carlLeader' : 'mikeLeader';
      aw.setRemote(1, { [field]: { clientId: 1, since: 0 } });
      expect(handed.at(-1)).toMatchObject({ leaderClientId: 1, isLocalLeader: false });
      // It leaves: this tab leads again.
      aw.setRemote(1, null);
      expect(handed.at(-1)).toMatchObject({ leaderClientId: 3, isLocalLeader: true });
      expect(handed).toHaveLength(4);
      stop();
      expect(aw.listenerCount()).toBe(0);
    });
  }

  it('control: the old subscription handed over a fresh object on every awareness event', () => {
    const aw = new FakeAwareness(3);
    let handed = 0;
    const fire = () => { computeCarlLeader(aw); handed++; };
    aw.on('change', fire);
    aw.on('update', fire);
    fire();
    publishCarl(aw);
    busyRoom(aw);
    // 1 at attach, 2 for the candidacy, then 5 per round of the busy room.
    expect(handed).toBe(1 + 2 + 20 * 5);
  });
});

describe('watchLeader', () => {
  it('reports once at once, then only on a change of leader or of whether it is this tab', () => {
    const aw = new FakeAwareness(5);
    const seen: unknown[] = [];
    let facts = { leaderClientId: null as number | null, isLocalLeader: false };
    const stop = watchLeader(aw, () => ({ ...facts }), (info) => seen.push(info));
    expect(seen).toHaveLength(1);
    aw.setLocalStateField('cursor', 1);
    expect(seen).toHaveLength(1);
    facts = { leaderClientId: 5, isLocalLeader: true };
    aw.setLocalStateField('cursor', 2);
    expect(seen).toHaveLength(2);
    stop();
    expect(aw.listenerCount()).toBe(0);
  });

  it('listens to `change` only: keep-alives do not even recompute', () => {
    const aw = new FakeAwareness(5);
    let computed = 0;
    const stop = watchLeader(aw, () => { computed++; return { leaderClientId: null, isLocalLeader: false }; }, () => {});
    aw.keepAlive();
    aw.keepAlive();
    expect(computed).toBe(1);
    stop();
  });

  it('sameLeader looks at who leads and whether it is this tab, nothing else', () => {
    expect(sameLeader({ leaderClientId: 1, isLocalLeader: false }, { leaderClientId: 1, isLocalLeader: false })).toBe(true);
    expect(sameLeader({ leaderClientId: 1, isLocalLeader: false }, { leaderClientId: 2, isLocalLeader: false })).toBe(false);
    expect(sameLeader({ leaderClientId: 1, isLocalLeader: true }, { leaderClientId: 1, isLocalLeader: false })).toBe(false);
  });
});
