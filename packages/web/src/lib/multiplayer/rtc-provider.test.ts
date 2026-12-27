// RtcProvider over a fake mesh: real providers, real Yjs documents, real
// sealed handshakes — and a fake rendezvous service, fake peer connections and
// fake data channels that this file controls. The point is ORDER: which link
// opens first, and which answers are held back, so a race that a CI runner
// hits once in dozens of runs happens here every time.
//
// What this cannot see: anything about real WebRTC (ICE, DTLS, SCTP, buffer
// limits) and anything about the page. e2e/tests/rack-share.spec.ts runs the
// same rule on the real route between real browser contexts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { undoLatestEdit } from '$lib/control/edit-undo';
import { PINNED_MIXER_ID } from '$lib/graph/lane-order';
import { removeAllPatchNodes, removePatchNode } from '$lib/graph/mutate';
import { createPatch, patch, undoManager, ydoc } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { planPinnedSpawns, type PinnedNodeLike } from '$lib/graph/workflow-pins';
import { RtcProvider } from './rtc-provider';
import { Reassembler } from './rtc-wire';
import { hasRoomRack } from './room-rack';

type Role = 'collaborator' | 'observer';
const SEATS = 4;
const MSG_SYNC = 0;
const MSG_RACK = 6;
const RACK_MARKER = 'the-shared-rack-payload:';

/** Run `fn` on a later turn, so nothing here answers synchronously. Not a
 *  timer, so a test can fake the provider's timers and the wires still run. */
const later = (fn: () => void) => { setImmediate(fn); };

interface Tab { name: string; doc: Y.Doc; provider: RtcProvider }
interface Delivered { kind: number; subtype: number | null; bytes: number; carriesRack: boolean }

const marker = new TextEncoder().encode(RACK_MARKER);
function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  outer: for (let i = 0; i + needle.length <= hay.length; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return true;
  }
  return false;
}

/** The rendezvous service, the wires between tabs, and a record of what crossed them. */
class Net {
  readonly tabs: Tab[] = [];
  private seq = 0;
  private members: Array<{ id: string; seq: number; role: Role; socket: FakeSocket }> = [];
  /** Directions ("from>to") whose frames wait until released. */
  private readonly held = new Set<string>();
  /** Links ("a|b", sorted) that may not open yet. */
  private readonly gated = new Set<string>();
  /** Tabs that play a build from before MSG_RACK: they never send it, and
   *  never act on it (here, it never reaches them). In every other respect
   *  the ask and answer logic is the same, so this is the whole difference. */
  readonly older = new Set<string>();
  private pendingOpens: Array<{ dialer: FakePC; answerer: FakePC }> = [];
  private readonly queues = new Map<string, Array<{ to: FakeChannel; frame: Uint8Array }>>();
  private readonly pumping = new Set<string>();
  private readonly midMessage = new Set<string>();
  private readonly reassemblers = new Map<string, Reassembler>();
  /** Whole messages delivered, per direction. */
  readonly delivered = new Map<string, Delivered[]>();

  // ---- rendezvous --------------------------------------------------------
  fromSocket(socket: FakeSocket, msg: { t: string; id?: string; to?: string; data?: string }): void {
    if (msg.t === 'hello' && msg.id) {
      const collaborators = this.members.filter((m) => m.role === 'collaborator').length;
      const you = { id: msg.id, seq: ++this.seq, role: (collaborators < SEATS ? 'collaborator' : 'observer') as Role };
      this.members.push({ ...you, socket });
      socket.push({ t: 'welcome', you, peers: this.roster(), seats: SEATS });
      for (const m of this.members) if (m.socket !== socket) m.socket.push({ t: 'roster', peers: this.roster() });
    } else if (msg.t === 'signal' && msg.to) {
      const from = this.members.find((m) => m.socket === socket);
      const to = this.members.find((m) => m.id === msg.to);
      if (from && to) to.socket.push({ t: 'signal', from: from.id, data: msg.data });
    }
  }
  leave(socket: FakeSocket): void {
    this.members = this.members.filter((m) => m.socket !== socket);
    for (const m of this.members) m.socket.push({ t: 'roster', peers: this.roster() });
  }
  private roster() { return this.members.map(({ id, seq, role }) => ({ id, seq, role })); }

  // ---- links -------------------------------------------------------------
  /** Which tab owns this peer connection. Read from the providers' own link
   *  tables, which hold the connection from the moment it is made. */
  ownerOf(pc: FakePC): string | null {
    for (const t of this.tabs) {
      const links = (t.provider as unknown as { links: Map<string, { pc: unknown }> }).links;
      for (const l of links.values()) if (l.pc === pc) return t.name;
    }
    return null;
  }
  private static pair(a: string, b: string): string { return [a, b].sort().join('|'); }
  gate(a: string, b: string): void { this.gated.add(Net.pair(a, b)); }
  ungate(a: string, b: string): void { this.gated.delete(Net.pair(a, b)); this.tryOpen(); }
  hold(from: string, to: string): void { this.held.add(`${from}>${to}`); }
  release(from: string, to: string): void { const d = `${from}>${to}`; this.held.delete(d); this.pump(d); }

  connect(dialer: FakePC, answerer: FakePC): void {
    this.pendingOpens.push({ dialer, answerer });
    this.tryOpen();
  }
  private tryOpen(): void {
    const still: typeof this.pendingOpens = [];
    for (const p of this.pendingOpens) {
      const a = this.ownerOf(p.dialer);
      const b = this.ownerOf(p.answerer);
      if (!a || !b || this.gated.has(Net.pair(a, b))) { still.push(p); continue; }
      later(() => this.open(p.dialer, p.answerer));
    }
    this.pendingOpens = still;
  }
  private open(dialer: FakePC, answerer: FakePC): void {
    const out = dialer.channel!;
    const back = new FakeChannel(answerer);
    answerer.channel = back;
    out.peer = back;
    back.peer = out;
    for (const pc of [dialer, answerer]) {
      pc.connectionState = 'connected';
      pc.iceConnectionState = 'connected';
      pc.onconnectionstatechange?.();
    }
    out.readyState = 'open';
    back.readyState = 'open';
    // adopt() fires onopen itself for a channel that is already open.
    answerer.ondatachannel?.({ channel: back });
    out.onopen?.();
  }

  // ---- frames ------------------------------------------------------------
  send(from: FakeChannel, frame: Uint8Array): void {
    const to = from.peer;
    if (!to) return;
    const dir = `${this.ownerOf(from.pc)}>${this.ownerOf(to.pc)}`;
    const starts = !this.midMessage.has(dir);
    if (frame[0] === 1) this.midMessage.add(dir); else this.midMessage.delete(dir);
    // An older build has no rack status to send, and ignores one it is sent.
    const [fromTab, toTab] = dir.split('>');
    if (starts && frame[0] === 0 && frame[1] === MSG_RACK && (this.older.has(fromTab) || this.older.has(toTab))) return;
    let q = this.queues.get(dir);
    if (!q) this.queues.set(dir, (q = []));
    q.push({ to, frame });
    this.pump(dir);
  }
  private pump(dir: string): void {
    if (this.held.has(dir) || this.pumping.has(dir)) return;
    const q = this.queues.get(dir);
    if (!q || q.length === 0) return;
    this.pumping.add(dir);
    later(() => {
      this.pumping.delete(dir);
      if (this.held.has(dir)) return;
      const next = q.shift();
      if (next && next.to.readyState === 'open') {
        this.record(dir, next.frame);
        next.to.onmessage?.({ data: next.frame.slice().buffer });
      }
      this.pump(dir);
    });
  }
  private record(dir: string, frame: Uint8Array): void {
    let r = this.reassemblers.get(dir);
    if (!r) this.reassemblers.set(dir, (r = new Reassembler()));
    const whole = r.push(frame);
    if (!whole) return;
    let list = this.delivered.get(dir);
    if (!list) this.delivered.set(dir, (list = []));
    list.push({
      kind: whole[0], subtype: whole[0] === MSG_SYNC ? whole[1] : null,
      bytes: whole.length, carriesRack: contains(whole, marker),
    });
  }
  /** The tabs whose links into `to` ever carried the shared rack's payload. */
  rackCameFrom(to: string): string[] {
    const out: string[] = [];
    for (const [dir, list] of this.delivered) {
      const [from, into] = dir.split('>');
      if (into === to && list.some((m) => m.carriesRack)) out.push(from);
    }
    return out.sort();
  }
}

let net: Net;
let pcSeq = 0;
const pcs = new Map<string, FakePC>();

class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: ((ev: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_url: string) {
    later(() => { this.readyState = 1; this.onopen?.(); });
  }
  send(text: string): void { if (this.readyState === 1) net.fromSocket(this, JSON.parse(text)); }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    net.leave(this);
  }
  push(msg: unknown): void {
    later(() => { if (this.readyState === 1) this.onmessage?.({ data: JSON.stringify(msg) }); });
  }
}

class FakeChannel {
  readyState: 'connecting' | 'open' | 'closing' | 'closed' = 'connecting';
  binaryType = 'arraybuffer';
  bufferedAmount = 0;
  bufferedAmountLowThreshold = 0;
  onopen: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onmessage: ((ev: { data: ArrayBuffer }) => void) | null = null;
  onbufferedamountlow: (() => void) | null = null;
  peer: FakeChannel | null = null;
  constructor(readonly pc: FakePC) {}
  send(data: Uint8Array): void {
    if (this.readyState !== 'open') throw new Error('channel not open');
    net.send(this, new Uint8Array(data));
  }
  close(): void {
    if (this.readyState === 'closed') return;
    this.readyState = 'closed';
    const p = this.peer;
    if (p && p.readyState !== 'closed') later(() => { p.readyState = 'closed'; p.onclose?.(); });
  }
}

class FakePC {
  readonly key = `pc-${++pcSeq}`;
  signalingState = 'stable';
  connectionState = 'new';
  iceConnectionState = 'new';
  localDescription: { type: string; sdp: string } | null = null;
  onicecandidate: ((ev: { candidate: null }) => void) | null = null;
  onconnectionstatechange: (() => void) | null = null;
  ondatachannel: ((ev: { channel: FakeChannel }) => void) | null = null;
  channel: FakeChannel | null = null;
  constructor() { pcs.set(this.key, this); }
  createDataChannel(): FakeChannel { return (this.channel = new FakeChannel(this)); }
  async createOffer() { return { type: 'offer', sdp: this.key }; }
  async createAnswer() { return { type: 'answer', sdp: this.key }; }
  async setLocalDescription(d: { type: string; sdp: string }): Promise<void> {
    this.localDescription = d;
    this.signalingState = d.type === 'offer' ? 'have-local-offer' : 'stable';
  }
  async setRemoteDescription(d: { type: string; sdp: string }): Promise<void> {
    const other = pcs.get(d.sdp)!;
    if (d.type === 'offer') { this.signalingState = 'have-remote-offer'; return; }
    this.signalingState = 'stable';
    net.connect(this, other);
  }
  async addIceCandidate(): Promise<void> {}
  close(): void {
    if (this.connectionState === 'closed') return;
    this.connectionState = 'closed';
    this.channel?.close();
  }
}

// ---- helpers ----------------------------------------------------------------

function join(
  name: string, seed?: (doc: Y.Doc) => void, doc: Y.Doc = new Y.Doc(), hasRack?: () => boolean,
): Tab {
  seed?.(doc);
  const provider = new RtcProvider({
    hasRack,
    signalUrl: 'ws://rendezvous.test', roomId: 'fake-mesh-room', key: 'fake-mesh-link-key-0123456789', document: doc,
  });
  const tab = { name, doc, provider };
  net.tabs.push(tab);
  return tab;
}

interface LinkSnap { id: string; open: boolean; asked: boolean; synced: boolean; docBytes: number }
interface Snap { synced: boolean; holdsRack?: boolean; askedEveryone: number; links: LinkSnap[] }
const snap = (t: Tab) => t.provider.debugSnapshot() as unknown as Snap;
const linkTo = (t: Tab, other: Tab) => snap(t).links.find((l) => l.id === other.provider.localPeerId);

/** Wait for observable state. The bound only limits how long a failure takes. */
async function until(what: string, cond: () => boolean): Promise<void> {
  const start = performance.now();
  while (performance.now() - start < 4_000) {
    if (cond()) return;
    await new Promise((r) => setImmediate(r));
  }
  throw new Error(`never happened: ${what}`);
}

const hasRack = (t: Tab) => typeof t.doc.getMap('rack').get('payload') === 'string';
const seedRack = (doc: Y.Doc) => doc.getMap('rack').set('payload', RACK_MARKER + 'r'.repeat(9_000));
/** What every tab on /r/<room> holds before it has the room's rack: the
 *  defaults its canvas writes at mount (measured ~6 KB on CI, PR #2473). */
const seedOwn = (name: string) => (doc: Y.Doc) => doc.getMap(`own-${name}`).set('defaults', name.repeat(8_000 / name.length));

/** The rule rack-share.spec.ts asserts: links that brought more than half of
 *  what the busiest one did, as answers or as changes passed on. */
const rackLinks = (t: Tab) => {
  const links = snap(t).links;
  const largest = Math.max(...links.map((l) => l.docBytes));
  return links.filter((l) => l.docBytes > largest / 2);
};

/** Owner plus `n` collaborators, each holding the rack, every link open. */
async function roomWith(n: number): Promise<Tab[]> {
  const owner = join('owner', seedRack);
  await until('the owner is alone and holds the rack', () => owner.provider.synced);
  const tabs = [owner];
  for (let i = 1; i <= n; i++) {
    const c = join(`c${i}`, seedOwn(`c${i}`));
    tabs.push(c);
    await until(`c${i} has the rack`, () => c.provider.synced && hasRack(c));
  }
  await until('the collaborators are fully meshed', () => tabs.every((t) => t.provider.connectedPeers.length === tabs.length - 1));
  return tabs;
}

beforeEach(() => {
  net = new Net();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('RTCPeerConnection', FakePC);
});

afterEach(() => {
  for (const t of net.tabs) t.provider.destroy();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  pcs.clear();
});

describe('asking for the rack, over a fake mesh', () => {
  it('a newcomer whose first link is to a holder is sent the rack once', async () => {
    const [owner, c1, c2, c3] = await roomWith(3);
    for (const c of [owner, c1, c2]) net.gate('x', c.name);
    const x = join('x');
    await until('x is an observer linked to c3', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    for (const c of [owner, c1, c2]) net.ungate('x', c.name);
    await until('x has asked every link and heard back', () =>
      snap(x).links.length === 4 && snap(x).links.every((l) => l.asked && l.synced));

    expect(hasRack(x)).toBe(true);
    expect(snap(x).askedEveryone).toBe(0);
    expect(rackLinks(x).map((l) => l.id)).toEqual([c3.provider.localPeerId]);
    expect(net.rackCameFrom('x')).toEqual(['c3']);
  });

  // PR #2473, CI run 50812619105: the fifth person's first open link was to
  // the fourth, which was itself still waiting for the rack (its own question
  // had gone unanswered for three seconds). It answered with only what it had,
  // the newcomer took that for the rack and asked the next link with a state
  // vector that lacked it, so a second link sent the rack too — and the
  // fourth passed the rack on again as soon as it had it.
  it('a newcomer whose first link is to a collaborator still fetching the rack is sent it once', async () => {
    const [owner, c1, c2] = await roomWith(2);
    // c3 arrives, but nothing reaches it yet: it stays without the rack.
    for (const c of [owner, c1, c2]) net.hold(c.name, 'c3');
    const c3 = join('c3', seedOwn('c3'));
    await until('c3 is linked to everyone', () => c3.provider.connectedPeers.length === 3);
    expect(hasRack(c3)).toBe(false);

    // The observer's link to c3 opens first, and c3 answers it.
    for (const c of [owner, c1, c2]) net.gate('x', c.name);
    const x = join('x');
    await until('c3 has answered x', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    expect(hasRack(x)).toBe(false);
    // The page sees c3's copy at once, as before; the transport knows it is
    // not the rack yet.
    expect(x.provider.synced).toBe(true);
    expect(snap(x).holdsRack).not.toBe(true);

    // Then its other links open, in the order the CI runner opened them.
    for (const c of [c2, owner, c1]) net.ungate('x', c.name);
    await until('x is linked to everyone', () => x.provider.connectedPeers.length === 4);

    // c3 gets the rack.
    for (const c of [owner, c1, c2]) net.release(c.name, 'c3');
    await until('x has the rack, and has asked every link and heard back', () =>
      hasRack(x) && snap(x).links.every((l) => l.asked && l.synced));

    expect(snap(x).askedEveryone).toBe(0);
    expect(rackLinks(x).map((l) => l.id)).toEqual([c3.provider.localPeerId]);
    expect(net.rackCameFrom('x')).toEqual(['c3']);
  });

  // What was wrong until 2026-12-27: a tab passes on every change it is sent to
  // everyone else it is linked to, and the rack itself arrives as one such
  // change. So each person who joined sent the whole rack back to everyone who
  // already had it.
  it('nobody who has the rack is sent it again by the people who join', async () => {
    const tabs = await roomWith(3);
    await until('everyone has heard from everyone', () => tabs.every((t) => snap(t).links.every((l) => l.asked && l.synced)));
    expect(tabs.map((t) => net.rackCameFrom(t.name).length)).toEqual([0, 1, 1, 1]);
  });

  // CI run 52124099568: both of the watcher's first links were to people still
  // fetching the rack. It waits on the one it asked, and only that one sends it.
  it('a watcher linked to two people still fetching the rack is sent it once', async () => {
    const [owner, c1] = await roomWith(1);
    for (const c of [owner, c1]) { net.hold(c.name, 'c2'); net.hold(c.name, 'c3'); net.gate('x', c.name); }
    const c2 = join('c2');
    await until('c2 is linked to the holders', () => c2.provider.connectedPeers.length === 2);
    const c3 = join('c3');
    await until('c3 is linked to everyone', () => c3.provider.connectedPeers.length === 3);
    net.gate('x', 'c2');
    const x = join('x');
    await until('c3 has answered x', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    net.ungate('x', 'c2');
    await until('x is linked to both', () => x.provider.connectedPeers.length === 2);
    expect([c2, c3, x].some(hasRack)).toBe(false);

    for (const c of [owner, c1]) { net.release(c.name, 'c2'); net.release(c.name, 'c3'); }
    await until('x has the rack', () => hasRack(x) && x.provider.holdsRack);
    for (const c of [owner, c1]) net.ungate('x', c.name);
    await until('x has heard from everyone', () => snap(x).links.length === 4 && snap(x).links.every((l) => l.asked && l.synced));
    expect(net.rackCameFrom('x')).toEqual(['c3']);
    for (const t of [owner, c1, c2, c3]) expect(Y.encodeStateVector(x.doc)).toEqual(Y.encodeStateVector(t.doc));
  });

  // It is passed on only in part, so check that nothing goes missing: c3 can
  // reach only c2, and comes back with an old copy.
  it('someone who can reach only a person still fetching the rack gets all of it, deletions too', async () => {
    const owner = join('owner', seedRack);
    owner.doc.getMap('rack').set('old', 'deleted while c3 was away');
    const old = new Y.Doc();
    Y.applyUpdate(old, Y.encodeStateAsUpdate(owner.doc));
    owner.doc.getMap('rack').delete('old');
    owner.doc.getMap('rack').set('new', 'added while c3 was away');
    await until('the owner holds the rack', () => owner.provider.synced);
    net.hold('owner', 'c2');
    net.gate('owner', 'c3');
    const c2 = join('c2');
    await until('c2 is linked to the owner', () => c2.provider.connectedPeers.length === 1);
    const c3 = join('c3', undefined, old, () => false);
    await until('c2 has answered c3', () => !!linkTo(c3, c2)?.synced);
    net.release('owner', 'c2');
    await until('c3 has caught up', () => c3.doc.getMap('rack').has('new'));
    expect(c3.doc.getMap('rack').toJSON()).toEqual(owner.doc.getMap('rack').toJSON());
    // It had the rack itself already, and was not sent that part again.
    expect(net.rackCameFrom('c3')).toEqual([]);
    c3.doc.getMap('rack').set('back', 1);
    await until('its edits reach the owner through c2', () => owner.doc.getMap('rack').get('back') === 1);
  });

  it('two newcomers that reach each other first do not wait on each other', async () => {
    const owner = join('owner', seedRack);
    await until('the owner holds the rack', () => owner.provider.synced);
    // Neither newcomer can reach the owner yet; they reach each other.
    net.gate('owner', 'a');
    net.gate('owner', 'b');
    const a = join('a', seedOwn('a'));
    await until('a has a seat', () => a.provider.role === 'collaborator');
    const b = join('b', seedOwn('b'));
    await until('a and b have answered each other', () => !!linkTo(a, b)?.synced && !!linkTo(b, a)?.synced);
    expect(hasRack(a) || hasRack(b)).toBe(false);

    net.ungate('owner', 'a');
    net.ungate('owner', 'b');
    await until('both have the rack', () => hasRack(a) && hasRack(b));
    await until('both have asked every link and heard back', () =>
      [a, b].every((t) => snap(t).links.length === 2 && snap(t).links.every((l) => l.asked && l.synced)));

    expect(snap(a).askedEveryone + snap(b).askedEveryone).toBe(0);
    // The earlier joiner asked the owner; the later one waited for it.
    expect(net.rackCameFrom('a')).toEqual(['owner']);
    expect(net.rackCameFrom('b')).toEqual(['a']);
  });

  it('a newcomer meeting a collaborator on an older build takes its answer as the rack, as before', async () => {
    const [owner, c1, c2] = await roomWith(2);
    for (const c of [owner, c1, c2]) net.hold(c.name, 'c3');
    const c3 = join('c3', seedOwn('c3'));
    net.older.add('c3');
    await until('c3 is linked to everyone', () => c3.provider.connectedPeers.length === 3);

    for (const c of [owner, c1, c2]) net.gate('x', c.name);
    const x = join('x');
    await until('c3 has answered x', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    // No status came with the answer, so x went on as it always did.
    expect(snap(x).holdsRack).toBe(true);
    for (const c of [c2, owner, c1]) net.ungate('x', c.name);
    await until('x asked the next link at once', () => !!linkTo(x, c2)?.asked);
    for (const c of [owner, c1, c2]) net.release(c.name, 'c3');
    await until('x has the rack', () => hasRack(x));
  });

  it('a newcomer on an older build, meeting a collaborator still fetching the rack, gets it as it always did', async () => {
    const [owner, c1, c2] = await roomWith(2);
    for (const c of [owner, c1, c2]) net.hold(c.name, 'c3');
    const c3 = join('c3', seedOwn('c3'));
    await until('c3 is linked to everyone', () => c3.provider.connectedPeers.length === 3);

    for (const c of [owner, c1, c2]) net.gate('x', c.name);
    net.older.add('x');
    const x = join('x');
    await until('c3 has answered x', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    // c3 said "not yet"; an older build never hears it, takes the answer as
    // the rack, and asks the next link at once, as before.
    expect(snap(x).holdsRack).toBe(true);
    for (const c of [c2, owner, c1]) net.ungate('x', c.name);
    await until('x has the rack, and has asked every link and heard back', () =>
      hasRack(x) && snap(x).links.length === 4 && snap(x).links.every((l) => l.asked && l.synced));
    expect(snap(x).askedEveryone).toBe(0);
    for (const c of [owner, c1, c2]) net.release(c.name, 'c3');
  });

  it('a peer that never comes to hold the rack is waited on only until the ask fallback', async () => {
    // Only the provider's own timers are fake; the wires run on setImmediate.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const [owner, c1, c2] = await roomWith(2);
    for (const c of [owner, c1, c2]) net.hold(c.name, 'c3');
    const c3 = join('c3', seedOwn('c3'));
    await until('c3 is linked to everyone', () => c3.provider.connectedPeers.length === 3);

    for (const c of [owner, c1, c2]) net.gate('x', c.name);
    const x = join('x');
    await until('c3 has answered x', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    for (const c of [c2, owner, c1]) net.ungate('x', c.name);
    await until('x is linked to everyone', () => x.provider.connectedPeers.length === 4);
    // c3 never gets the rack. x waits on it, and asks nobody else…
    expect(snap(x).holdsRack).toBe(false);
    expect(snap(x).links.filter((l) => l.asked).map((l) => l.id)).toEqual([c3.provider.localPeerId]);

    // …until the fallback (ASK_FALLBACK_MS, 6 s) gives up and asks everyone.
    vi.advanceTimersByTime(6_000);
    await until('x has the rack, and has asked every link and heard back', () =>
      hasRack(x) && snap(x).links.every((l) => l.asked && l.synced));
    expect(snap(x).holdsRack).toBe(true);
    expect(snap(x).askedEveryone).toBe(1);
  });
});

// ---- holding the rack, as the page reads it ----------------------------------
//
// The rack page writes its default modules only once this tab holds the rack
// (Canvas.svelte, "the rack is in"). `synced` turns true on the first answer,
// which may come from someone still fetching the rack; `holdsRack` and the
// 'rack' event are what the page waits on.

describe('holding the rack, as the page reads it', () => {
  it('a lone creator holds the rack at its welcome, without waiting out the ask fallback', async () => {
    // Only the provider's own timers are fake and none is advanced: a hold
    // that came from the 6 s fallback could not happen here.
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const owner = join('owner', seedRack);
    let fired = 0;
    owner.provider.on('rack', () => { fired += 1; });
    expect(owner.provider.holdsRack).toBe(false);
    await until('the owner holds the rack', () => owner.provider.holdsRack);
    expect(fired).toBe(1);
    expect(owner.provider.synced).toBe(true);
    expect(snap(owner).askedEveryone).toBe(0);
  });

  it('a newcomer answered first by someone still fetching the rack holds it only once the rack is in', async () => {
    const [owner, c1, c2] = await roomWith(2);
    for (const c of [owner, c1, c2]) net.hold(c.name, 'c3');
    const c3 = join('c3', seedOwn('c3'));
    await until('c3 is linked to everyone', () => c3.provider.connectedPeers.length === 3);

    for (const c of [owner, c1, c2]) net.gate('x', c.name);
    const x = join('x');
    const hadRackWhenFired: boolean[] = [];
    x.provider.on('rack', () => { hadRackWhenFired.push(hasRack(x)); });
    await until('c3 has answered x', () => x.provider.role === 'observer' && !!linkTo(x, c3)?.synced);
    // `synced` is what it always was; `holdsRack` is not fooled.
    expect(x.provider.synced).toBe(true);
    expect(x.provider.holdsRack).toBe(false);
    expect(hadRackWhenFired).toEqual([]);

    for (const c of [c2, owner, c1]) net.ungate('x', c.name);
    for (const c of [owner, c1, c2]) net.release(c.name, 'c3');
    await until('x holds the rack', () => x.provider.holdsRack);
    expect(hadRackWhenFired).toEqual([true]);
  });
});

// ---- a newcomer's first writes, on the real store -----------------------------
//
// Before this fix every tab on /r/<room> wrote its default modules at mount,
// into an empty copy, before it had the room's rack (CI run 50812619105: each
// tab logged "ensured pinned modules" before its welcome). These are fixed ids
// (`pinned-<type>`). The first two tests measure what that did to the room;
// the third is the order the page uses now.

type Store = ReturnType<typeof createPatch>;
const MIXER = 'pinned-mixmstrs';

/** The writes of the rack page's pinned ensure (Canvas.svelte, "WORKFLOW MODE
 *  P1"): every pinned module this copy lacks, at its fixed id. A stand-in for
 *  the transport seam; rack-share.spec.ts runs the page's own. */
function ensurePinned(s: Store): number {
  const missing = planPinnedSpawns(Object.values(s.patch.nodes) as PinnedNodeLike[]);
  s.ydoc.transact(() => {
    for (const spec of missing) {
      if (s.patch.nodes[spec.id]) continue;
      s.patch.nodes[spec.id] = {
        id: spec.id, type: spec.type, domain: spec.domain, position: { x: 24, y: 24 }, params: {}, data: { pinned: true },
      };
    }
  });
  return missing.length;
}

const masterVolume = (s: Store) => s.patch.nodes[MIXER]?.params?.master_volume;
/** The document holds an item its own client wrote. */
const wroteAnything = (doc: Y.Doc) => doc.store.clients.has(doc.clientID);

/** A room whose owner has turned its pinned mixer down to 0.42. */
async function roomWithOwnMixer(ownerClientId: number): Promise<{ owner: Tab; room: Store }> {
  const room = createPatch();
  room.ydoc.clientID = ownerClientId;
  ensurePinned(room);
  room.patch.nodes[MIXER]!.params.master_volume = 0.42;
  const owner = join('owner', undefined, room.ydoc);
  await until('the owner holds the rack', () => owner.provider.synced);
  return { owner, room };
}

async function answeredEachOther(a: Tab, b: Tab): Promise<void> {
  await until(`${a.name} and ${b.name} have answered each other`, () => !!linkTo(a, b)?.synced && !!linkTo(b, a)?.synced);
}

describe('a newcomer\'s first writes, on the real store', () => {
  it('measured: defaults written before the rack replace the room\'s own when the newcomer\'s client id is higher', async () => {
    const { owner, room } = await roomWithOwnMixer(1_000);
    const s = createPatch();
    s.ydoc.clientID = 0xffffffff;
    expect(ensurePinned(s)).toBeGreaterThan(0);
    const x = join('x', undefined, s.ydoc);
    await answeredEachOther(owner, x);
    // The owner's change is gone on both, because the newcomer's whole node won.
    expect(masterVolume(room)).toBeUndefined();
    expect(masterVolume(s)).toBeUndefined();
  });

  it('measured: with a lower client id the same writes lose, so the harm is a coin flip on random ids', async () => {
    const { owner, room } = await roomWithOwnMixer(0xfffffff0);
    const s = createPatch();
    s.ydoc.clientID = 1_000;
    expect(ensurePinned(s)).toBeGreaterThan(0);
    const x = join('x', undefined, s.ydoc);
    await answeredEachOther(owner, x);
    expect(masterVolume(room)).toBe(0.42);
    expect(masterVolume(s)).toBe(0.42);
    // It still sent them: the room's copy now carries the newcomer's items.
    expect(room.ydoc.store.clients.has(1_000)).toBe(true);
  });

  it('seeding once the newcomer holds the rack, and only what is missing, leaves the room alone', async () => {
    const { owner, room } = await roomWithOwnMixer(1_000);
    const s = createPatch();
    s.ydoc.clientID = 0xffffffff;
    const x = join('x', undefined, s.ydoc);
    let wrote: number | null = null;
    x.provider.on('rack', () => { wrote = ensurePinned(s); });
    await until('x holds the rack', () => x.provider.holdsRack);
    await answeredEachOther(owner, x);
    expect(wrote).toBe(0);
    expect(masterVolume(room)).toBe(0.42);
    expect(masterVolume(s)).toBe(0.42);
    expect(wroteAnything(s.ydoc)).toBe(false);
    expect(room.ydoc.store.clients.has(s.ydoc.clientID)).toBe(false);
  });
});

// ---- the order of a lane, handed over in part ---------------------------------
//
// Undoing a delete puts a module back in its place in its lane because the
// lane's list is edited in place (graph/lane-order.ts, #2531). Someone who is
// handed only the part they lacked must end with that same list, not a copy
// that reads the same: a later undo works on the list itself. The owner here is
// the app's own store, with its own delete, Clear rack and undo.

describe('a lane order that reaches someone through a person still fetching the rack', () => {
  const lane = (doc: Y.Doc) =>
    (doc.getMap('nodes').toJSON() as Record<string, { data: { columns: Record<string, string[]> } }>)[PINNED_MIXER_ID]!.data.columns['1'];
  const bytes = (doc: Y.Doc) => Buffer.from(Y.encodeStateAsUpdate(doc)).toString('hex');
  /** What someone handed the owner's whole rack at once would hold. The owner's
   *  own copy is larger: it keeps what it deleted, for its own undo. */
  const handedWhole = () => {
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(ydoc));
    return bytes(doc);
  };
  const step = (edit: () => void) => { undoManager.stopCapturing(); edit(); undoManager.stopCapturing(); };

  beforeEach(() => {
    const node = (id: string, type: string, data: Record<string, unknown>) =>
      ({ id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {}, data }) as ModuleNode;
    ydoc.transact(() => {
      patch.nodes[PINNED_MIXER_ID] = node(PINNED_MIXER_ID, 'mixmstrs', { pinned: true, columns: { '1': ['z-synth', 'a-fx', 'm-fx'] }, sends: {} });
      patch.nodes['z-synth'] = node('z-synth', 'tidyVco', { channel: 1 });
      for (const id of ['a-fx', 'm-fx']) patch.nodes[id] = node(id, 'filter', { channel: 1 });
    });
    undoManager.clear();
  });
  afterEach(() => {
    for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
    undoManager.clear();
  });

  it.each([
    ['comes back lacking only a few edits', true],
    ['has nothing yet', false],
  ])('someone who %s ends with the same rack, and so do later undos', async (_who, cameBack) => {
    const copy = new Y.Doc();
    if (cameBack) Y.applyUpdate(copy, Y.encodeStateAsUpdate(ydoc));
    // While they were away: one delete undone, one that stands.
    step(() => removePatchNode('a-fx'));
    undoLatestEdit();
    step(() => removePatchNode('m-fx'));
    expect(lane(ydoc)).toEqual(['z-synth', 'a-fx']);

    const owner = join('owner', undefined, ydoc);
    await until('the owner holds the rack', () => owner.provider.synced);
    net.hold('owner', 'c2');
    net.gate('owner', 'x');
    const c2 = join('c2');
    await until('c2 is linked to the owner', () => c2.provider.connectedPeers.length === 1);
    const x = join('x', undefined, copy, () => false);
    await until('c2, still without the rack, has answered x', () => !!linkTo(x, c2)?.synced);
    expect(c2.provider.holdsRack).toBe(false);
    net.release('owner', 'c2');

    const everyoneHasIt = async (what: string) => {
      await until(what, () => [c2, x].every((t) => bytes(t.doc) === handedWhole()));
      for (const t of [c2, x]) expect(lane(t.doc)).toEqual(lane(ydoc));
    };
    await everyoneHasIt('the same rack, byte for byte');

    // The rest of the undo stack still lands in the right places, for them too.
    undoLatestEdit();
    expect(lane(ydoc)).toEqual(['z-synth', 'a-fx', 'm-fx']);
    await everyoneHasIt('the undo of the second delete');
    step(() => removeAllPatchNodes());
    await everyoneHasIt('Clear rack');
    undoLatestEdit();
    expect(lane(ydoc)).toEqual(['z-synth', 'a-fx', 'm-fx']);
    await everyoneHasIt('the undo of Clear rack');
  });
});

// ---- a room nobody with the rack is in ----------------------------------------
//
// The rack page, as these tabs play it: it says whether its document has a rack
// in it, and writes its default modules when (and only when) the provider says
// it holds the rack. Every newcomer here has the highest client id there is, so
// anything it did write at a fixed id would replace the room's own.

describe('a room nobody with the rack is in', () => {
  interface Page { tab: Tab; store: Store; wrote: number | null }
  const TOP = 0xffffffff;

  function openPage(name: string, clientId: number, store: Store = createPatch()): Page {
    store.ydoc.clientID = clientId;
    const page: Page = { tab: join(name, undefined, store.ydoc, () => hasRoomRack(store.ydoc)), store, wrote: null };
    page.tab.provider.on('rack', () => { page.wrote = ensurePinned(store); });
    return page;
  }
  /** Someone coming back with the copy their browser kept. */
  function openWithCopy(name: string, clientId: number): Page {
    const store = createPatch();
    store.ydoc.clientID = clientId;
    ensurePinned(store);
    store.patch.nodes[MIXER]!.params.master_volume = 0.42;
    return openPage(name, clientId, store);
  }
  const waiting = (p: Page) => p.tab.provider.nobodyHasRack;

  it('someone alone with a blank page holds nothing and writes nothing, and the rack arrives untouched', async () => {
    const guest = openPage('guest', TOP);
    const said: boolean[] = [];
    guest.tab.provider.on('nobody', ((e: { nobody: boolean }) => { said.push(e.nobody); }) as (p: never) => void);
    await until('the guest is told nobody has the rack', () => waiting(guest));
    expect(guest.tab.provider.holdsRack).toBe(false);
    expect(guest.tab.provider.synced).toBe(false);

    const holder = openWithCopy('holder', 1_000);
    await until('both hold the rack', () => guest.tab.provider.holdsRack && holder.tab.provider.holdsRack);
    await answeredEachOther(guest.tab, holder.tab);
    expect(guest.wrote).toBe(0);
    expect(wroteAnything(guest.store.ydoc)).toBe(false);
    expect(masterVolume(holder.store)).toBe(0.42);
    expect(masterVolume(guest.store)).toBe(0.42);
    expect(said).toEqual([true, false]);
    expect(snap(holder.tab).askedEveryone).toBe(0);
  });

  it('two people with blank pages do not talk each other into holding the rack, even past the ask fallback', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const a = openPage('a', TOP);
    await until('a waits', () => waiting(a));
    const b = openPage('b', TOP - 1);
    await answeredEachOther(a.tab, b.tab);
    await until('both wait', () => waiting(a) && waiting(b));
    vi.advanceTimersByTime(60_000);
    await until('the fallback fired', () => snap(a.tab).askedEveryone + snap(b.tab).askedEveryone > 0);
    expect([a.tab.provider.holdsRack, b.tab.provider.holdsRack]).toEqual([false, false]);
    expect([waiting(a), waiting(b)]).toEqual([true, true]);

    const holder = openWithCopy('holder', 1_000);
    await until('all three hold the rack', () => [a, b, holder].every((p) => p.tab.provider.holdsRack));
    for (const p of [a, b]) {
      expect(p.wrote).toBe(0);
      expect(wroteAnything(p.store.ydoc)).toBe(false);
    }
    for (const p of [a, b, holder]) expect(masterVolume(p.store)).toBe(0.42);
  });

  it('after giving up, a waiter asks a holder it can reach even if the other waiter cannot', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
    const a = openPage('a', TOP);
    await until('a waits', () => waiting(a));
    const b = openPage('b', TOP - 1);
    await until('both wait', () => waiting(a) && waiting(b));
    vi.advanceTimersByTime(60_000);
    await until('b gave up on a', () => snap(b.tab).askedEveryone === 1);
    net.gate('a', 'holder');
    openWithCopy('holder', 1_000);
    await until('b has the rack, and passed it on to a', () => masterVolume(b.store) === 0.42 && masterVolume(a.store) === 0.42);
  });

  it('a saved copy that loads after the welcome counts once the page says so', async () => {
    const page = openPage('owner', 1_000);
    await until('blank so far', () => waiting(page));
    ensurePinned(page.store);
    expect(page.tab.provider.holdsRack).toBe(false);
    page.tab.provider.recheckRack();
    expect(page.tab.provider.holdsRack).toBe(true);
    expect(waiting(page)).toBe(false);
  });

  it('while someone with the rack is here but not reached yet, nobody is told it is missing', async () => {
    const holder = openWithCopy('holder', 1_000);
    await until('the holder holds it', () => holder.tab.provider.holdsRack);
    net.gate('holder', 'guest');
    const guest = openPage('guest', TOP);
    await until('the guest has a seat', () => guest.tab.provider.role === 'collaborator');
    expect(waiting(guest)).toBe(false);
    net.ungate('holder', 'guest');
    await until('the guest has the rack', () => guest.tab.provider.holdsRack);
    await holder.tab.provider.destroy();
    await until('the holder left', () => guest.tab.provider.roster.length === 1);
    expect(guest.tab.provider.holdsRack).toBe(true);
  });

  it('control: a page that claims a blank document is the rack does overwrite the real one', async () => {
    const store = createPatch();
    store.ydoc.clientID = TOP;
    const guest = join('guest', undefined, store.ydoc);
    guest.provider.on('rack', () => { ensurePinned(store); });
    await until('the guest thinks it holds the rack', () => guest.provider.holdsRack);
    const holder = openWithCopy('holder', 1_000);
    await answeredEachOther(guest, holder.tab);
    expect(masterVolume(holder.store)).toBeUndefined();
  });
});
