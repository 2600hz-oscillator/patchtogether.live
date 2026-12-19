// What one client may make the rendezvous service do — the pure part, no I/O.
//
// Why this exists: the service is reachable by anyone on the internet, and a
// script can present any Origin header. Before these limits the only bound was
// the number of SEATED members (room.ts). Measured against the local runtime on
// 2026-12-19: one room accepted 8,000 sockets that never said hello, and one
// observer pushed 38,300 messages a second through the service at a
// collaborator with nothing dropped and nobody disconnected.
//
// These numbers are engineering defaults, not owner rulings. Each is set well
// above what the real client does, so a person never meets one.

import { COLLABORATOR_SEATS, MAX_OBSERVERS } from './room';

/** Everyone a room can seat. */
export const MAX_MEMBERS = COLLABORATOR_SEATS + MAX_OBSERVERS;

/**
 * Sockets one room will hold at once, seated or not. The headroom above
 * MAX_MEMBERS is for sockets that have connected and not yet said hello: a tab
 * reconnecting after a network blip briefly holds two.
 */
export const MAX_SOCKETS = MAX_MEMBERS + 8;

/**
 * How long a socket may stay connected without a valid hello. The real client
 * says hello the moment the socket opens; ten seconds allows for a tab whose
 * main thread is stalled while the rack boots.
 */
export const HELLO_DEADLINE_MS = 10_000;

/** Largest text frame accepted. A WebRTC offer with its candidates is a few KB. */
export const MAX_FRAME = 32 * 1024;

/**
 * Per-socket message allowance: a burst of BUCKET_CAPACITY, refilled at
 * BUCKET_REFILL_PER_S. The burst covers the worst real case, a newly promoted
 * collaborator in a full room dialling every other member at once (15 links,
 * an offer plus a few dozen candidates each). The steady rate covers the clock
 * probe (8 a second until it converges, then 1) with room to spare.
 */
export const BUCKET_CAPACITY = 600;
export const BUCKET_REFILL_PER_S = 40;

/**
 * New connections one room will accept: a burst of ACCEPT_BURST, refilled at
 * ACCEPT_PER_S. Without it the message allowance is per socket and a client
 * could reconnect for a fresh one as fast as it liked. The burst covers a full
 * room whose every member reconnects at once (after a deploy, say) three times
 * over; a room is never joined by two new people a second for long.
 */
export const ACCEPT_BURST = 48;
export const ACCEPT_PER_S = 2;

/** Close codes this service sends. 4000 and 4001 predate this file (worker.ts). */
export const CLOSE_HELLO_TIMEOUT = 4002;
export const CLOSE_RATE = 4003;
export const CLOSE_BAD_FRAME = 4004;

export interface Bucket {
  tokens: number;
  /** When `tokens` was last brought up to date (ms). */
  at: number;
}

/**
 * Spend one message from a socket's allowance. `bucket` is undefined for a
 * socket's first message. Never returns more than `capacity` tokens however
 * long the socket was quiet, and a clock that runs backwards refills nothing.
 */
export function take(
  bucket: Bucket | undefined,
  now: number,
  capacity: number = BUCKET_CAPACITY,
  perSecond: number = BUCKET_REFILL_PER_S,
): { ok: boolean; bucket: Bucket } {
  const elapsed = bucket ? Math.max(0, now - bucket.at) : 0;
  const filled = bucket ? Math.min(capacity, bucket.tokens + (elapsed / 1000) * perSecond) : capacity;
  if (filled < 1) return { ok: false, bucket: { tokens: filled, at: now } };
  return { ok: true, bucket: { tokens: filled - 1, at: now } };
}

/** True when a socket that connected at `since` has run out of time to say hello. */
export function helloOverdue(since: number, now: number, deadline: number = HELLO_DEADLINE_MS): boolean {
  return now - since >= deadline;
}
