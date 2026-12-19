import { describe, expect, it } from 'vitest';
import {
  deriveLinkSecrets, fragment, keyFromHash, planLinks, queuePosition, randomToken,
  Reassembler, shouldLink, FRAME_PAYLOAD, type Member,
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
