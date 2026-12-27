import { describe, expect, it } from 'vitest';
import {
  backoffDelay, deriveLinkSecrets, fragment, isFirstIn, keyFromHash, linksToAsk, noLongerHeard, planLinks,
  presenceToPassOn, queuePosition, randomToken, Reassembler, shouldLink, waitingForRack, FRAME_PAYLOAD,
  type AskState, type Member,
} from './rtc-wire';

const M = (seq: number, role: Member['role']): Member => ({ id: `peer-${seq}`, seq, role });
const room = [M(1, 'collaborator'), M(2, 'collaborator'), M(3, 'collaborator'), M(4, 'collaborator'), M(5, 'observer'), M(6, 'observer')];

describe('topology', () => {
  it('collaborators mesh fully; observers link only to collaborators', () => {
    expect(planLinks(room[1], room).want.map((w) => w.id).sort()).toEqual(['peer-1', 'peer-3', 'peer-4', 'peer-5', 'peer-6']);
    expect(planLinks(room[4], room).want.map((w) => w.id).sort()).toEqual(['peer-1', 'peer-2', 'peer-3', 'peer-4']);
    expect(shouldLink(room[4], room[5])).toBe(false);
  });

  it('exactly one end of every link makes the offer', () => {
    for (const a of room) for (const b of room) {
      if (!shouldLink(a, b)) continue;
      const fromA = planLinks(a, room).want.find((w) => w.id === b.id)!.initiate;
      const fromB = planLinks(b, room).want.find((w) => w.id === a.id)!.initiate;
      expect(fromA).not.toBe(fromB);
    }
  });

  it('queue position counts only observers who joined earlier', () => {
    expect(queuePosition(room[4], room)).toBe(1);
    expect(queuePosition(room[5], room)).toBe(2);
    expect(queuePosition(room[0], room)).toBeNull();
  });

  it('the first person in is the one here longest, and it passes on when they leave', () => {
    const first = (r: Member[]) => r.filter((m) => isFirstIn(m, r)).map((m) => m.id);
    expect(first(room)).toEqual(['peer-1']);
    expect(first(room.slice(1))).toEqual(['peer-2']);
    // Coming back is arriving again: a new place at the end, not the old one.
    expect(first([...room.slice(1, 4), M(7, 'collaborator')])).toEqual(['peer-2']);
    expect(first([])).toEqual([]);
  });

  it('someone watching is never first, whatever the numbers say', () => {
    expect(isFirstIn(M(1, 'observer'), [M(1, 'observer'), M(2, 'collaborator')])).toBe(false);
    expect(isFirstIn(M(1, 'observer'), [M(1, 'observer')])).toBe(false);
  });
});

describe('fragmentation', () => {
  const roundTrip = (n: number) => {
    const msg = new Uint8Array(n).map((_, i) => (i * 31) & 255);
    const r = new Reassembler();
    let out: Uint8Array | null = null;
    const frames = fragment(msg);
    frames.forEach((f, i) => {
      const got = r.push(f);
      if (i < frames.length - 1) expect(got).toBeNull();
      else out = got;
    });
    expect(Array.from(out!)).toEqual(Array.from(msg));
    return frames.length;
  };

  it('round-trips empty, small, exact-boundary and large messages', () => {
    expect(roundTrip(0)).toBe(1);
    expect(roundTrip(10)).toBe(1);
    expect(roundTrip(FRAME_PAYLOAD)).toBe(1);
    expect(roundTrip(FRAME_PAYLOAD + 1)).toBe(2);
    expect(roundTrip(FRAME_PAYLOAD * 5 + 7)).toBe(6);
  });

  it('keeps consecutive messages apart', () => {
    const r = new Reassembler();
    const a = fragment(new Uint8Array(40_000).fill(1));
    const b = fragment(new Uint8Array([9, 9]));
    const got = [...a, ...b].map((f) => r.push(f)).filter(Boolean) as Uint8Array[];
    expect(got.map((g) => g.length)).toEqual([40_000, 2]);
  });

  it('refuses a message past the limit instead of growing without bound', () => {
    const r = new Reassembler(10);
    expect(() => r.push(new Uint8Array([1, ...new Array(20).fill(0)]))).toThrow(/limit/);
  });
});

describe('link key', () => {
  it('seals and opens for the same room, key and pair', async () => {
    const s = await deriveLinkSecrets('room-aaaa', 'k'.repeat(32));
    const sealed = await s.seal('a', 'b', { sdp: 'x' });
    expect(await s.open('a', 'b', sealed)).toEqual({ sdp: 'x' });
  });

  it('a different key, room or pair cannot open it', async () => {
    const s = await deriveLinkSecrets('room-aaaa', 'k'.repeat(32));
    const sealed = await s.seal('a', 'b', { sdp: 'x' });
    await expect((await deriveLinkSecrets('room-aaaa', 'j'.repeat(32))).open('a', 'b', sealed)).rejects.toThrow();
    await expect((await deriveLinkSecrets('room-bbbb', 'k'.repeat(32))).open('a', 'b', sealed)).rejects.toThrow();
    await expect(s.open('a', 'c', sealed)).rejects.toThrow();
    await expect(s.open('b', 'a', sealed)).rejects.toThrow();
  });

  it('the verifier is stable per key, differs across keys, and is not the key', async () => {
    const a1 = (await deriveLinkSecrets('room-aaaa', 'k'.repeat(32))).auth;
    const a2 = (await deriveLinkSecrets('room-aaaa', 'k'.repeat(32))).auth;
    const b = (await deriveLinkSecrets('room-aaaa', 'j'.repeat(32))).auth;
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
    expect(a1).toMatch(/^[0-9a-f]{64}$/);
    expect(a1).not.toContain('k'.repeat(8));
  });

  it('reads the key from either hash form and rejects junk', () => {
    const k = randomToken(32);
    expect(k).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(keyFromHash(`#${k}`)).toBe(k);
    expect(keyFromHash(`#k=${k}`)).toBe(k);
    expect(keyFromHash(`#x=1&k=${k}`)).toBe(k);
    expect(keyFromHash('')).toBeNull();
    expect(keyFromHash('#short')).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Passing presence on, over a whole room.
//
// A small model of what RtcProvider does with one presence change: the
// publisher sends it on every link; a collaborator that receives it for the
// first time passes it on to each other link whose peer does not hear the
// publisher directly (presenceToPassOn); a repeat changes nothing and goes
// nowhere (Y.Awareness emits no event for a clock it already has); observers
// pass nothing on. Every peer's client id is its seq here.
// ---------------------------------------------------------------------------

function fullRoom(collaborators: number, observers: number): Member[] {
  return [
    ...Array.from({ length: collaborators }, (_, i) => M(i + 1, 'collaborator')),
    ...Array.from({ length: observers }, (_, i) => M(collaborators + i + 1, 'observer')),
  ];
}

/** Planned links, less the pairs in `broken` (no direct route, as without TURN). */
function linksOf(roster: Member[], broken: Array<[number, number]> = []): Map<number, number[]> {
  const isBroken = (a: number, b: number) => broken.some(([x, y]) => (x === a && y === b) || (x === b && y === a));
  const out = new Map<number, number[]>();
  for (const m of roster) {
    out.set(m.seq, planLinks(m, roster).want
      .map((w) => roster.find((r) => r.id === w.id)!.seq)
      .filter((other) => !isBroken(m.seq, other)));
  }
  return out;
}

function spread(
  roster: Member[], links: Map<number, number[]>, publisher: number,
  announced: boolean,
): { sends: number; copies: Map<number, number> } {
  const role = new Map(roster.map((m) => [m.seq, m.role]));
  // What each peer says it hears: everyone it links to (all hellos arrived).
  const hears = (peer: number): Set<number> | null => (announced ? new Set(links.get(peer)) : null);
  const copies = new Map<number, number>();
  let sends = 0;
  const queue: Array<{ to: number; from: number }> = [];
  for (const to of links.get(publisher)!) { queue.push({ to, from: publisher }); sends++; }
  while (queue.length > 0) {
    const { to, from } = queue.shift()!;
    const seen = copies.get(to) ?? 0;
    copies.set(to, seen + 1);
    if (seen > 0 || role.get(to) !== 'collaborator') continue;
    for (const next of links.get(to)!) {
      if (next === from) continue;
      if (presenceToPassOn([publisher], to, hears(next)).length === 0) continue;
      queue.push({ to: next, from: to });
      sends++;
    }
  }
  return { sends, copies };
}

describe('passing presence on', () => {
  it('a full room: 57 sends for one cursor move before, 15 now, and everyone still gets it', () => {
    const roster = fullRoom(4, 12);
    const links = linksOf(roster);
    const before = spread(roster, links, 1, false);
    const after = spread(roster, links, 1, true);
    expect(before.sends).toBe(57);
    expect(after.sends).toBe(15);
    for (const m of roster.slice(1)) {
      expect(after.copies.get(m.seq), `peer ${m.seq}`).toBe(1);
      // Before, each observer got the same change four times.
      if (m.role === 'observer') expect(before.copies.get(m.seq)).toBe(4);
    }
  });

  it('a pair that cannot connect still gets it, second-hand', () => {
    const roster = fullRoom(4, 12);
    // Collaborator 1 cannot reach observer 7 or collaborator 3.
    const links = linksOf(roster, [[1, 7], [1, 3]]);
    const after = spread(roster, links, 1, true);
    for (const m of roster.slice(1)) expect(after.copies.get(m.seq), `peer ${m.seq}`).toBeGreaterThanOrEqual(1);
    // Only the peers without a route of their own were sent it second-hand.
    expect(after.sends).toBeLessThan(spread(roster, links, 1, false).sends);
  });

  it('a peer that never said what it hears (an older build) is sent everything, as before', () => {
    expect(presenceToPassOn([1, 2, 3], 9, null)).toEqual([1, 2, 3]);
  });

  it("a tab's own change always goes, even to a peer that hears it", () => {
    expect(presenceToPassOn([9, 2, 3], 9, new Set([9, 2]))).toEqual([9, 3]);
  });

  it('what a peer stopped hearing directly is what it needs from us at once', () => {
    expect(noLongerHeard(null, new Set([1]))).toEqual([]);
    expect(noLongerHeard(new Set([1, 2, 3]), new Set([2]))).toEqual([1, 3]);
  });
});

describe('asking for the rack', () => {
  const L = (over: Partial<AskState> & { id: string }) =>
    ({ open: true, source: true, asked: false, synced: false, holdsRack: null, earlier: true, ...over });

  it('without the rack: one link at a time', () => {
    const links = [L({ id: 'a' }), L({ id: 'b' }), L({ id: 'c' })];
    expect(linksToAsk(links, false).map((l) => l.id)).toEqual(['a']);
    links[0].asked = true;
    expect(linksToAsk(links, false)).toEqual([]);
  });

  it('once the first answer is in, the rest are asked together', () => {
    const links = [L({ id: 'a', asked: true, synced: true }), L({ id: 'b' }), L({ id: 'c' })];
    expect(linksToAsk(links, true).map((l) => l.id)).toEqual(['b', 'c']);
  });

  it('a link that closed while we waited does not hold the others back', () => {
    // The provider drops a dead link from the list; what remains is asked.
    const links = [L({ id: 'b' }), L({ id: 'c' })];
    expect(linksToAsk(links, false).map((l) => l.id)).toEqual(['b']);
  });

  it('observers and links not yet open are never asked', () => {
    const links = [L({ id: 'o', source: false }), L({ id: 'x', open: false }), L({ id: 'c' })];
    expect(linksToAsk(links, false).map((l) => l.id)).toEqual(['c']);
    expect(linksToAsk(links, true).map((l) => l.id)).toEqual(['c']);
  });

  it('with the rack, every new link is asked at once', () => {
    const links = [L({ id: 'a', asked: true }), L({ id: 'b' })];
    expect(linksToAsk(links, true).map((l) => l.id)).toEqual(['b']);
  });

  it('an answer from a peer still waiting for the rack keeps us waiting on that peer', () => {
    // CI run 50812619105: asking the next link here sent the rack twice.
    const links = [L({ id: 'a', asked: true, synced: true, holdsRack: false }), L({ id: 'b' })];
    expect(waitingForRack(links[0])).toBe(true);
    expect(linksToAsk(links, false)).toEqual([]);
    links[0].holdsRack = true;
    expect(waitingForRack(links[0])).toBe(false);
  });

  it('we do not wait on a peer that joined after us, so two newcomers never wait on each other', () => {
    const links = [L({ id: 'a', asked: true, synced: true, holdsRack: false, earlier: false }), L({ id: 'b' })];
    expect(waitingForRack(links[0])).toBe(false);
    expect(linksToAsk(links, false).map((l) => l.id)).toEqual(['b']);
  });

  it('a peer that never says (an older build) is taken to have sent the rack', () => {
    expect(waitingForRack(L({ id: 'a', asked: true, synced: true, holdsRack: null }))).toBe(false);
  });

  it('a link we never asked, or that closed, is not waited on', () => {
    expect(waitingForRack(L({ id: 'a', holdsRack: false }))).toBe(false);
    expect(waitingForRack(L({ id: 'a', asked: true, open: false }))).toBe(false);
  });
});

describe('retry waits', () => {
  it('doubles from the base, never passes the cap, and never falls below half of either', () => {
    for (const r of [0, 0.5, 0.999999]) {
      const rnd = () => r;
      expect(backoffDelay(0, 250, 60_000, rnd)).toBeGreaterThanOrEqual(125);
      expect(backoffDelay(0, 250, 60_000, rnd)).toBeLessThanOrEqual(250);
      expect(backoffDelay(3, 250, 60_000, rnd)).toBeGreaterThanOrEqual(1_000);
      expect(backoffDelay(3, 250, 60_000, rnd)).toBeLessThanOrEqual(2_000);
      for (const n of [9, 20, 1_000]) {
        expect(backoffDelay(n, 250, 60_000, rnd)).toBeGreaterThanOrEqual(30_000);
        expect(backoffDelay(n, 250, 60_000, rnd)).toBeLessThanOrEqual(60_000);
      }
    }
  });

  it('spreads tabs that failed together instead of bringing them back at once', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const delays = Array.from({ length: 100 }, () => backoffDelay(10, 250, 60_000, rnd));
    expect(new Set(delays).size).toBeGreaterThan(90);
    expect(Math.max(...delays) - Math.min(...delays)).toBeGreaterThan(20_000);
  });

  it('a pair that never connects is retried a few times an hour, not every 15 s', () => {
    // Redials from the provider: base 500 ms, cap 5 min. Steady state.
    const atCap = backoffDelay(30, 500, 300_000, () => 0);
    expect(atCap).toBe(150_000);
    expect(3_600_000 / atCap).toBeLessThanOrEqual(24);
  });
});
