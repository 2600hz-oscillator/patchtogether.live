// The pure parts of the WebRTC transport: who connects to whom, how a message
// is cut to fit a data channel, and how handshakes are sealed with the link
// key. No sockets and no peer connections here, so all of it unit-tests.

export type Role = 'collaborator' | 'observer';

export interface Member {
  id: string;
  /** Join order, from the rendezvous service. Lower joined earlier. */
  seq: number;
  role: Role;
}

// ---------------------------------------------------------------------------
// Topology
//
// Collaborators form a full mesh. An observer links to every collaborator and
// to no other observer — observers have nothing to tell each other, and the
// queue can be three times the size of the mesh.
// ---------------------------------------------------------------------------

export function shouldLink(a: Member, b: Member): boolean {
  return a.id !== b.id && (a.role === 'collaborator' || b.role === 'collaborator');
}

/** The later joiner makes the offer. Both ends compute this from the same
 *  roster, so exactly one of them does. */
export function isInitiator(me: Member, other: Member): boolean {
  return me.seq > other.seq;
}

export interface LinkPlan {
  /** Peers we must be linked to, with whether we make the offer. */
  want: Array<{ id: string; initiate: boolean }>;
}

export function planLinks(me: Member, roster: readonly Member[]): LinkPlan {
  const want: LinkPlan['want'] = [];
  for (const other of roster) {
    if (shouldLink(me, other)) want.push({ id: other.id, initiate: isInitiator(me, other) });
  }
  return { want };
}

/** An observer's place in line, 1-based; null for a collaborator. */
export function queuePosition(me: Member, roster: readonly Member[]): number | null {
  if (me.role !== 'observer') return null;
  const ahead = roster.filter((m) => m.role === 'observer' && m.seq < me.seq).length;
  return ahead + 1;
}

/** Whether `me` has been here longest of those who can edit. `seq` is the
 *  room's join order, so when the first person leaves this passes to the next
 *  by itself. Someone watching is never first: a free seat always goes to the
 *  head of the line at once, so nobody waiting arrived before anyone seated. */
export function isFirstIn(me: Member, roster: readonly Member[]): boolean {
  return me.role === 'collaborator'
    && !roster.some((m) => m.role === 'collaborator' && m.seq < me.seq);
}

// ---------------------------------------------------------------------------
// Passing presence on
//
// The plan above links everyone to every collaborator, and only collaborators
// publish presence. So when every link is up, nobody needs presence passed on
// second-hand. But links are not always up: one may still be opening, and with
// no TURN relay some pairs never connect at all. Passing everything on to
// everyone (what this used to do) covered those cases and, in a full room,
// sent each cursor move 57 times where 15 reach everyone.
//
// So each peer tells its links which publishers it hears directly (the Yjs
// client ids of its linked peers whose hello has arrived), and a collaborator
// passes a publisher's change on only to links that do not hear it themselves.
// A peer that never says (an older build) is sent everything, as before.
// ---------------------------------------------------------------------------

/**
 * The awareness clients, out of `changed`, to send on one link. `self` is this
 * tab's own client id: its own changes always go, because this tab is where
 * they come from. `hears` is what the peer on that link last said it hears
 * directly; null when it has not said.
 */
export function presenceToPassOn(
  changed: readonly number[], self: number, hears: ReadonlySet<number> | null,
): number[] {
  if (!hears) return [...changed];
  return changed.filter((c) => c === self || !hears.has(c));
}

/** Clients a peer used to hear directly and no longer does: they need the
 *  latest state from us now, not at their next change. */
export function noLongerHeard(before: ReadonlySet<number> | null, after: ReadonlySet<number>): number[] {
  if (!before) return [];
  return [...before].filter((c) => !after.has(c));
}

// ---------------------------------------------------------------------------
// Asking for the rack
//
// A tab that joins asks its linked collaborators what it lacks. Asking all of
// them at once with the same (empty) state vector makes every one of them send
// the whole rack — up to four copies of a rack that may hold megabytes of
// samples, over someone's home upload. So a tab that does not have the rack yet
// asks one link, and asks the rest once that answer is in, with the state
// vector the answer brought. A tab that has the rack asks every new link at
// once: its question is small and so is each answer.
//
// Observers are never asked: whatever they send is discarded (view-only is
// enforced by the receiver), so their answer would be wasted bytes.
//
// The one link asked may be a collaborator that is itself still waiting for
// the rack. Its answer is then only what it has so far, and taking that for
// the rack sends a second copy: the rest are asked with a state vector that
// lacks the rack, and that collaborator passes the rack on as soon as it gets
// it (CI run 50812619105, PR #2473). So every answer is preceded by a word
// saying whether the one answering holds the rack, and a tab that comes to
// hold it says so again on every link. Given "not yet", the newcomer keeps
// waiting on that link: it has the peer's whole copy, every later change is
// passed on to it, and when the peer says it holds the rack, so does the
// newcomer. Only then are the rest asked.
//
// "Passed on" is for those who are waiting. A tab passes on every change it is
// sent, and the rack arrives as one, so until 2026-12-27 each person who joined
// sent the whole rack back to the people who already had it (RtcProvider,
// onDocUpdate). Now each is sent the part it lacked when it last asked, and
// one that has not asked yet is left to ask.
//
// It waits only on a peer that joined before it. Two newcomers that reach each
// other first would otherwise wait on each other until the fallback; this way
// every wait points back in join order, and the earliest one asks on. An older
// build never says, and its answer is taken as the rack, as it always was.
// ---------------------------------------------------------------------------

export interface AskState {
  /** The data channel is open. */
  open: boolean;
  /** The peer is a collaborator, so what it sends is accepted. */
  source: boolean;
  /** We have asked on this link. */
  asked: boolean;
  /** Its answer has arrived. */
  synced: boolean;
  /** What the peer last said about holding the rack; null if it never said. */
  holdsRack: boolean | null;
  /** The peer joined the room before us. */
  earlier: boolean;
}

/** We are still waiting on this link for the rack. */
export function waitingForRack(l: AskState): boolean {
  if (!l.open || !l.source || !l.asked) return false;
  return !l.synced || (l.holdsRack === false && l.earlier);
}

/** The links to ask now. */
export function linksToAsk<T extends AskState>(links: readonly T[], haveRack: boolean): T[] {
  const unasked = links.filter((l) => l.open && l.source && !l.asked);
  if (haveRack) return unasked;
  if (links.some(waitingForRack)) return [];
  return unasked.slice(0, 1);
}

// ---------------------------------------------------------------------------
// Retrying
// ---------------------------------------------------------------------------

/**
 * How long to wait before retry `attempt` (0-based) of something that keeps
 * failing: doubling from `baseMs` up to `capMs`, and anywhere in the upper half
 * of that, so tabs that failed together (the service restarted, a shared
 * network dropped) do not all come back in the same instant.
 */
export function backoffDelay(
  attempt: number, baseMs: number, capMs: number, random: () => number = Math.random,
): number {
  const ceiling = Math.min(capMs, baseMs * 2 ** Math.min(Math.max(0, attempt), 30));
  return Math.round(ceiling / 2 + (ceiling / 2) * random());
}

// ---------------------------------------------------------------------------
// Fragmentation
//
// A data channel message has a size ceiling (16 KiB is the only figure every
// browser pair honours), and a rack's first sync is routinely larger. Each
// frame carries one flag byte: 1 = more follows, 0 = last. The channel is
// ordered and reliable, so reassembly is concatenation.
// ---------------------------------------------------------------------------

export const FRAME_PAYLOAD = 16 * 1024 - 1;

export function fragment(message: Uint8Array, payload = FRAME_PAYLOAD): Uint8Array[] {
  const frames: Uint8Array[] = [];
  let offset = 0;
  do {
    const end = Math.min(offset + payload, message.length);
    const frame = new Uint8Array(end - offset + 1);
    frame[0] = end < message.length ? 1 : 0;
    frame.set(message.subarray(offset, end), 1);
    frames.push(frame);
    offset = end;
  } while (offset < message.length);
  return frames;
}

export class Reassembler {
  private parts: Uint8Array[] = [];
  private size = 0;

  constructor(private readonly maxBytes = 64 * 1024 * 1024) {}

  /** Feed one frame; returns the whole message when its last frame arrives. */
  push(frame: Uint8Array): Uint8Array | null {
    if (frame.length === 0) return null;
    const body = frame.subarray(1);
    this.size += body.length;
    if (this.size > this.maxBytes) {
      this.parts = [];
      this.size = 0;
      throw new Error('rtc: message exceeds reassembly limit');
    }
    if (frame[0] === 1) {
      this.parts.push(body.slice());
      return null;
    }
    if (this.parts.length === 0) {
      this.size = 0;
      return body.slice();
    }
    const out = new Uint8Array(this.size);
    let at = 0;
    for (const p of this.parts) { out.set(p, at); at += p.length; }
    out.set(body, at);
    this.parts = [];
    this.size = 0;
    return out;
  }
}

// ---------------------------------------------------------------------------
// The link key
//
// The share link is /r/<room>#<key>. The fragment never reaches a server. From
// the key we derive two unrelated things:
//   - `auth`: a hash the rendezvous service stores to turn away strangers.
//     Knowing it does not reveal the key.
//   - a sealing key for handshake payloads (offers, answers, candidates).
//     A handshake the service cannot read or forge means the DTLS fingerprints
//     inside it are authentic, so the data channel is end-to-end between
//     holders of the link.
// ---------------------------------------------------------------------------

const enc = new TextEncoder();
const dec = new TextDecoder();

function b64(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
function unb64(s: string): Uint8Array<ArrayBuffer> {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const ROOM_ALPHABET = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-';
/** URL-safe random token; `bytes` of entropy. */
export function randomToken(bytes: number): string {
  const raw = crypto.getRandomValues(new Uint8Array(bytes));
  let s = '';
  for (const b of raw) s += ROOM_ALPHABET[b & 63];
  return s;
}

export interface LinkSecrets {
  auth: string;
  seal(from: string, to: string, value: unknown): Promise<string>;
  /** Throws if the payload was not sealed with this key for this exact pair. */
  open(from: string, to: string, sealed: string): Promise<unknown>;
}

async function sha256(text: string): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(text)));
}

export async function deriveLinkSecrets(roomId: string, key: string): Promise<LinkSecrets> {
  const authBytes = await sha256(`patchtogether/auth/v1\n${roomId}\n${key}`);
  let auth = '';
  for (const b of authBytes) auth += b.toString(16).padStart(2, '0');
  const sealKey = await crypto.subtle.importKey(
    'raw', await sha256(`patchtogether/seal/v1\n${roomId}\n${key}`),
    { name: 'AES-GCM' }, false, ['encrypt', 'decrypt'],
  );
  // The sender and recipient ids are bound in as associated data, so the
  // service cannot replay one pair's handshake into another pair.
  const aad = (from: string, to: string) => enc.encode(`${from}\n${to}`);
  return {
    auth,
    async seal(from, to, value) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const ct = new Uint8Array(await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: aad(from, to) }, sealKey, enc.encode(JSON.stringify(value)),
      ));
      const out = new Uint8Array(12 + ct.length);
      out.set(iv);
      out.set(ct, 12);
      return b64(out);
    },
    async open(from, to, sealed) {
      const raw = unb64(sealed);
      const pt = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: aad(from, to) }, sealKey, raw.subarray(12),
      );
      return JSON.parse(dec.decode(pt));
    },
  };
}

/** Parse `#<key>` or `#k=<key>` from a location hash. */
export function keyFromHash(hash: string): string | null {
  const h = hash.replace(/^#/, '');
  if (!h) return null;
  const m = /(?:^|&)k=([A-Za-z0-9_-]{16,128})(?:&|$)/.exec(h);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{16,128}$/.test(h) ? h : null;
}
