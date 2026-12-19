// Seat allocation for one shared rack — the pure part, no I/O.
//
// Owner ruling 2026-12-18, verbatim: "i made a rack and then i get a URL and i
// can share it, up to 3 people can join as collaborators and then subsequent
// people join in view only mode, queued, if a collaborator quits then the
// next-up observer becomes a collaborator".
//
// So: the creator plus three = COLLABORATOR_SEATS. Everyone after that is an
// observer, queued in join order. A freed seat goes to the head of the queue.
// "Creator" carries no lasting privilege — if the creator leaves, their seat
// is a free seat like any other.

export const PROTOCOL_VERSION = 1;
export const COLLABORATOR_SEATS = 4;
/** A bound on the queue so one room cannot hold unbounded sockets. This number
 *  is an engineering default, not an owner ruling. */
export const MAX_OBSERVERS = 12;

export type Role = 'collaborator' | 'observer';

export interface Member {
  /** Client-chosen random id. Public: it appears in every roster. */
  id: string;
  /** Join order. Lower joined earlier. Never reused within a room's life. */
  seq: number;
  role: Role;
}

export type AdmitResult =
  | { ok: true; member: Member }
  | { ok: false; reason: 'room-full' };

/** Decide the seat for a newcomer. Does not mutate `members`. */
export function admit(members: readonly Member[], id: string, seq: number): AdmitResult {
  const collaborators = members.filter((m) => m.role === 'collaborator').length;
  if (collaborators < COLLABORATOR_SEATS) {
    return { ok: true, member: { id, seq, role: 'collaborator' } };
  }
  const observers = members.length - collaborators;
  if (observers >= MAX_OBSERVERS) return { ok: false, reason: 'room-full' };
  return { ok: true, member: { id, seq, role: 'observer' } };
}

/**
 * Fill free seats from the head of the observer queue. Returns the members
 * that must change role; the caller persists the change. Normally at most one
 * per departure, but written as a loop so that any state with free seats and
 * waiting observers converges, however it arose.
 */
export function promotions(members: readonly Member[]): Member[] {
  let free = COLLABORATOR_SEATS - members.filter((m) => m.role === 'collaborator').length;
  if (free <= 0) return [];
  const queue = members.filter((m) => m.role === 'observer').sort((a, b) => a.seq - b.seq);
  const out: Member[] = [];
  for (const m of queue) {
    if (free-- <= 0) break;
    out.push({ ...m, role: 'collaborator' });
  }
  return out;
}

/** The roster as sent to clients: join order, so an observer's queue position
 *  is its index among the observers. */
export function roster(members: readonly Member[]): Member[] {
  return [...members].sort((a, b) => a.seq - b.seq).map(({ id, seq, role }) => ({ id, seq, role }));
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;
export const validRoomId = (s: unknown): s is string => typeof s === 'string' && ID.test(s);
export const validPeerId = validRoomId;
/** Hex SHA-256 — the room's access verifier, derived client-side from the link key. */
export const validVerifier = (s: unknown): s is string =>
  typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
