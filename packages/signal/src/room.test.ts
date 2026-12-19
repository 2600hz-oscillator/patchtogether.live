import { describe, expect, it } from 'vitest';
import { admit, promotions, roster, COLLABORATOR_SEATS, MAX_OBSERVERS, type Member } from './room';

function fill(n: number): Member[] {
  const members: Member[] = [];
  for (let i = 0; i < n; i++) {
    const r = admit(members, `peer-${String(i).padStart(4, '0')}`, i);
    if (!r.ok) throw new Error(`unexpected reject at ${i}`);
    members.push(r.member);
  }
  return members;
}

describe('seat allocation', () => {
  it('seats the creator and three more as collaborators, then queues observers', () => {
    const m = fill(6);
    expect(m.map((x) => x.role)).toEqual([
      'collaborator', 'collaborator', 'collaborator', 'collaborator', 'observer', 'observer',
    ]);
    expect(COLLABORATOR_SEATS).toBe(4);
  });

  it('promotes the head of the queue when a collaborator leaves, not the newest', () => {
    const m = fill(7).filter((x) => x.seq !== 1);
    const p = promotions(m);
    expect(p).toHaveLength(1);
    expect(p[0]).toMatchObject({ seq: 4, role: 'collaborator' });
  });

  it('promotes nobody when an observer leaves', () => {
    expect(promotions(fill(7).filter((x) => x.seq !== 5))).toEqual([]);
  });

  it('the creator leaving frees an ordinary seat', () => {
    const p = promotions(fill(5).filter((x) => x.seq !== 0));
    expect(p.map((x) => x.seq)).toEqual([4]);
  });

  it('a newcomer takes a free seat directly when nobody is queued', () => {
    const m = fill(4).filter((x) => x.seq !== 2);
    const r = admit(m, 'peer-late', 9);
    expect(r).toMatchObject({ ok: true, member: { role: 'collaborator' } });
  });

  it('rejects past the observer bound', () => {
    const m = fill(COLLABORATOR_SEATS + MAX_OBSERVERS);
    expect(admit(m, 'one-too-many', 99)).toEqual({ ok: false, reason: 'room-full' });
  });

  it('roster is in join order whatever the input order', () => {
    const m = fill(6).reverse();
    expect(roster(m).map((x) => x.seq)).toEqual([0, 1, 2, 3, 4, 5]);
  });
});
