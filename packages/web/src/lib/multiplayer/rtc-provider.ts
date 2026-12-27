// RtcProvider — a shared rack over WebRTC, with no relay holding the document.
//
// Owner direction 2026-12-18: no login, no hosted relay; anyone with the share
// link joins peer-to-peer. The rack lives in the browsers of whoever is
// present (plus each browser's local replica).
//
// Moving parts:
//   - A WebSocket to the rendezvous service (packages/signal). It hands out
//     seats and forwards sealed handshakes. It never sees the document.
//   - One RTCPeerConnection + one ordered, reliable data channel per linked
//     peer (topology in rtc-wire.ts).
//   - On each channel: the standard Yjs sync protocol and awareness protocol.
//
// View-only is enforced at the RECEIVER, not just in the observer's UI: a
// collaborator discards document and awareness writes that arrive from a peer
// the roster calls an observer. An observer running modified code can change
// only its own copy.
//
// The public surface mirrors the parts of HocuspocusProvider this app used
// (awareness, on/off, synced, sendStateless, destroy, …) so the rest of the
// app did not have to learn a new transport. `role`, `roster` and the
// 'roster' event are the additions.

import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import {
  backoffDelay, deriveLinkSecrets, fragment, linksToAsk, noLongerHeard, planLinks, presenceToPassOn,
  queuePosition, randomToken, Reassembler,
  type LinkSecrets, type Member, type Role,
} from './rtc-wire';

const PROTOCOL_VERSION = 1;

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const MSG_HELLO = 2;
const MSG_AWARENESS_QUERY = 3;
/** Opaque application datagrams (DOOM lockstep). Never relayed. */
const MSG_APP = 4;
/** Which publishers this peer hears directly (rtc-wire.ts, "Passing presence
 *  on"). Older builds ignore it, and are sent everything as before. */
const MSG_HEARS = 5;
/** More than any room can hold; a longer list is not from an honest peer. */
const MAX_HEARS = 64;
/** Whether the sender holds the rack: 1, or 0 for not yet (rtc-wire.ts,
 *  "Asking for the rack"). Sent before every answer, and on every link when a
 *  tab comes to hold it. Older builds ignore it; one that never sends it has
 *  its answers taken as the rack, as before. */
const MSG_RACK = 6;

const SYNC_STEP1 = 0;
const SYNC_STEP2 = 1;
/** A Yjs update with no items and no deletions in it. */
const EMPTY_UPDATE_BYTES = 2;

/** Hold sends while this much is already queued in the channel. */
const HIGH_WATER = 1024 * 1024;
const LOW_WATER = 256 * 1024;

/** How long an open link may go without the peer's hello before we greet
 *  again, attempt by attempt. A healthy link gets the hello within a round
 *  trip, so none of these fire on one. */
const REGREET_AFTER_MS = [1_000, 2_000, 4_000, 8_000];

/** Rendezvous socket retries: from 250 ms, doubling, up to a minute. A tab
 *  that comes back online retries at once instead of waiting it out. */
const SOCKET_RETRY_BASE_MS = 250;
const SOCKET_RETRY_CAP_MS = 60_000;
/** Peer link redials: from 500 ms, doubling, up to five minutes. With no TURN
 *  relay some pairs never connect; they should not keep the rendezvous
 *  service busy every few seconds forever. A roster change, or the socket
 *  coming back, dials a missing link at once whatever this says. */
const REDIAL_BASE_MS = 500;
const REDIAL_CAP_MS = 300_000;

/** A tab without the rack asks one link for it (see linksToAsk). If that
 *  peer then sends nothing at all for this long, it is not going to answer
 *  (its tab hung, or the link died without saying so): ask every link, as
 *  this did before it asked one at a time. A peer that is sending is alive
 *  and answers, or a lost question is asked again by the greeting logic;
 *  after ASK_PATIENCE waits it is everyone's turn regardless. */
const ASK_FALLBACK_MS = 6_000;
const ASK_PATIENCE = 5;

export const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:stun.l.google.com:19302' },
];

export type RtcStatus = 'connecting' | 'connected' | 'disconnected';

export interface RtcProviderOptions {
  /** ws(s):// base of the rendezvous service. */
  signalUrl: string;
  roomId: string;
  /** The link key (URL fragment). */
  key: string;
  document: Y.Doc;
  iceServers?: RTCIceServer[];
  debug?: boolean;
  /**
   * Is there a rack in `document`, or is it still blank? A tab may hold the
   * room's rack only when it has one: being alone in the room, or hearing
   * nothing from anyone, does not turn a blank document into the rack. Call
   * `recheckRack()` when the answer may have changed for a reason this class
   * cannot see (the browser's saved copy has loaded). Left out: always yes.
   */
  hasRack?: () => boolean;
}

type Listener = (payload: never) => void;

interface Link {
  id: string;
  pc: RTCPeerConnection;
  channel: RTCDataChannel | null;
  open: boolean;
  initiate: boolean;
  /** Yjs clientID the peer announced, for awareness cleanup when it leaves. */
  clientId: number | null;
  reassembler: Reassembler;
  queue: Uint8Array[];
  pendingCandidates: RTCIceCandidateInit[];
  remoteSet: boolean;
  /** We have asked this peer what we lack (sent it our state vector). */
  asked: boolean;
  /** performance.now() of the last frame received on this link. */
  lastFrameAt: number;
  /** We have received this peer's full state at least once. */
  synced: boolean;
  /** What the peer had when it last asked us (its state vector); null until
   *  its question arrives. It never has less than this. */
  has: Uint8Array | null;
  /** Bytes of the document received on this link, as answers and as changes
   *  passed on: the rack comes either way. Specs read it. */
  docBytes: number;
  /** What the peer last said about holding the rack; null if it never said
   *  (an older build). */
  holdsRack: boolean | null;
  /** The publishers this peer last said it hears directly; null if it never
   *  said (an older build), and then it is sent everything. */
  hears: Set<number> | null;
  /** Other publishers' presence states passed on to this peer. Specs read it. */
  passedOn: number;
  /** Greetings re-sent because the peer's hello had not arrived. Specs read it. */
  regreets: number;
  regreetTimer: ReturnType<typeof setTimeout> | null;
  dead: boolean;
}

export class RtcProvider {
  readonly document: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  /** Always false: there is no server acknowledgement in a peer mesh. The
   *  local replica is the durability story. Kept for the status UI. */
  readonly hasUnsyncedChanges = false;

  private readonly opts: RtcProviderOptions;
  private readonly peerId = randomToken(16);
  private readonly peerSecret = randomToken(24);
  private readonly listeners = new Map<string, Set<Listener>>();
  private readonly links = new Map<string, Link>();
  private readonly retryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private readonly retryCount = new Map<string, number>();

  private secrets: LinkSecrets | null = null;
  private ws: WebSocket | null = null;
  private wsStatus: RtcStatus = 'connecting';
  private wsBackoff = 0;
  private wsTimer: ReturnType<typeof setTimeout> | null = null;
  private keepalive: ReturnType<typeof setInterval> | null = null;
  private me: Member | null = null;
  private members: Member[] = [];
  private _synced = false;
  /** This tab holds the rack: it was alone, or it has the whole copy of a peer
   *  that held it. `synced` (what the app reads) still turns true on the
   *  first answer, as it always did; this is what decides whom to ask, and
   *  what this tab tells the peers it answers. */
  private _holdsRack = false;
  private _nobodyHasRack = false;
  /** The ask fallback fired: from then on any answer is taken as the rack. */
  private gaveUpWaiting = false;
  private destroyed = false;
  private rejected = false;
  private offline = false;
  private askTimer: ReturnType<typeof setTimeout> | null = null;
  private askWaits = 0;
  /** Times this tab gave up on asking one link and asked them all. Specs read it. */
  private askedEveryone = 0;
  private signalChain: Promise<void> = Promise.resolve();

  constructor(opts: RtcProviderOptions) {
    this.opts = opts;
    this.document = opts.document;
    this.awareness = new awarenessProtocol.Awareness(opts.document);
    this.document.on('update', this.onDocUpdate);
    this.awareness.on('update', this.onAwarenessUpdate);
    globalThis.addEventListener?.('online', this.onOnline);
    void this.start();
  }

  // ---- public surface ------------------------------------------------------

  get synced(): boolean { return this._synced; }
  get isSynced(): boolean { return this._synced; }
  /** This tab holds the rack (see `_holdsRack`); the 'rack' event fires when
   *  it turns true. The rack page waits on this, not on `synced`, before it
   *  writes its default modules: the first answer can come from someone still
   *  fetching the rack. */
  get holdsRack(): boolean { return this._holdsRack; }
  /** Seated, without the rack, and so is every collaborator here: there is
   *  nobody to get it from. 'nobody' fires when this changes. */
  get nobodyHasRack(): boolean { return this._nobodyHasRack; }
  /** The document may have gained the rack by a way other than a peer. */
  recheckRack(): void { if (!this.destroyed) this.settleRack(); }
  get status(): RtcStatus { return this.wsStatus; }
  get role(): Role | null { return this.me?.role ?? null; }
  get localPeerId(): string { return this.peerId; }
  /** Everyone in the room, in join order, including this tab. */
  get roster(): readonly Member[] { return this.members; }
  /** 1-based place in the observer queue; null for a collaborator. */
  get queuePosition(): number | null { return this.me ? queuePosition(this.me, this.members) : null; }
  /** Peer ids with an open data channel right now. */
  get connectedPeers(): string[] {
    return [...this.links.values()].filter((l) => l.open).map((l) => l.id);
  }
  /** HocuspocusProvider-shaped status probe (shared-clock reads this). */
  get configuration(): { websocketProvider: { status: RtcStatus } } {
    return { websocketProvider: { status: this.wsStatus } };
  }

  on(event: string, fn: (payload: never) => void): this {
    let set = this.listeners.get(event);
    if (!set) this.listeners.set(event, (set = new Set()));
    set.add(fn);
    return this;
  }
  off(event: string, fn: (payload: never) => void): this {
    this.listeners.get(event)?.delete(fn);
    return this;
  }
  private emit(event: string, payload: unknown): void {
    for (const fn of [...(this.listeners.get(event) ?? [])]) {
      try { (fn as (p: unknown) => void)(payload); } catch (e) { console.error(`[rtc] listener for ${event} threw`, e); }
    }
  }

  /** Only the neutral clock exchange goes this way; the service answers it. */
  sendStateless(payload: string): void {
    if (this.ws?.readyState !== WebSocket.OPEN || !this.me) throw new Error('rtc: not connected');
    this.ws.send(JSON.stringify({ t: 'stateless', payload }));
  }

  /** Send an opaque datagram to one linked peer. False if no open channel. */
  sendApp(peerId: string, data: Uint8Array): boolean {
    const link = this.links.get(peerId);
    if (!link?.open) return false;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_APP);
    encoding.writeVarUint8Array(e, data);
    this.sendTo(link, encoding.toUint8Array(e));
    return true;
  }

  /**
   * Send this tab's ENTIRE document to every linked peer as one update.
   * The app never calls this — incremental updates and the sync handshake
   * cover every honest case. It exists so a test can play a misbehaving
   * observer at full strength: an incremental update that depends on writes
   * the receiver never saw is parked by Yjs rather than applied, which would
   * let a broken view-only check pass unnoticed.
   */
  pushFullState(): void {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    syncProtocol.writeUpdate(e, Y.encodeStateAsUpdate(this.document));
    const message = encoding.toUint8Array(e);
    for (const link of this.links.values()) this.sendTo(link, message);
  }

  /**
   * TEST SEAM. When true, the next greeting this provider would send on a
   * newly opened link is silently lost — what a GitHub runner did for real on
   * PR #2450 (the answering side's first messages never reached the dialer).
   * It is one-shot: a later greeting on the same link goes out. The app never
   * sets it. A spec arms it for a tab that has not loaded yet through
   * `window.__rtcLoseFirstGreeting`.
   */
  loseNextGreeting = (globalThis as { __rtcLoseFirstGreeting?: boolean }).__rtcLoseFirstGreeting === true;

  /** Come back after disconnect(). Takes whatever seat is free now. */
  connect(): void {
    if (this.destroyed || this.rejected) return;
    this.offline = false;
    if (!this.ws) this.openSocket();
  }

  /** Leave the room without discarding the provider: drops the seat and every
   *  peer link, and stays away until connect(). Local edits keep accumulating
   *  in the document and merge on return. */
  disconnect(): void {
    if (this.destroyed) return;
    this.offline = true;
    for (const id of [...this.links.keys()]) this.dropLink(id);
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.retryTimers.clear();
    if (this.wsTimer) { clearTimeout(this.wsTimer); this.wsTimer = null; }
    if (this.keepalive) { clearInterval(this.keepalive); this.keepalive = null; }
    if (this.askTimer) { clearTimeout(this.askTimer); this.askTimer = null; }
    this.askWaits = 0;
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(1000, 'disconnect'); } catch { /* already closed */ }
    this.me = null;
    this.members = [];
    this._synced = false;
    this._holdsRack = false;
    this.gaveUpWaiting = false;
    this.settleRack();
    this.setStatus('disconnected');
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    this.document.off('update', this.onDocUpdate);
    this.awareness.off('update', this.onAwarenessUpdate);
    globalThis.removeEventListener?.('online', this.onOnline);
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.document.clientID], 'destroy');
    for (const id of [...this.links.keys()]) this.dropLink(id);
    for (const t of this.retryTimers.values()) clearTimeout(t);
    this.retryTimers.clear();
    if (this.wsTimer) clearTimeout(this.wsTimer);
    if (this.keepalive) clearInterval(this.keepalive);
    if (this.askTimer) clearTimeout(this.askTimer);
    const ws = this.ws;
    this.ws = null;
    try { ws?.close(1000, 'destroy'); } catch { /* already closed */ }
    this.awareness.destroy();
    this.listeners.clear();
  }

  // ---- rendezvous socket ---------------------------------------------------

  private log(...args: unknown[]): void {
    // eslint-disable-next-line no-console
    if (this.opts.debug) console.log('[rtc]', ...args);
  }

  private setStatus(status: RtcStatus): void {
    if (this.wsStatus === status) return;
    this.wsStatus = status;
    this.emit('status', { status });
  }

  private async start(): Promise<void> {
    try {
      this.secrets = await deriveLinkSecrets(this.opts.roomId, this.opts.key);
    } catch (e) {
      console.error('[rtc] cannot derive link secrets', e);
      this.rejected = true;
      this.emit('authenticationFailed', { reason: 'unauthorized' });
      return;
    }
    if (!this.destroyed) this.openSocket();
  }

  private openSocket(): void {
    if (!this.secrets) return;
    this.setStatus('connecting');
    const url = `${this.opts.signalUrl.replace(/\/$/, '')}/room/${encodeURIComponent(this.opts.roomId)}`;
    let ws: WebSocket;
    try { ws = new WebSocket(url); } catch (e) { this.log('socket ctor failed', e); this.scheduleReconnect(); return; }
    this.ws = ws;
    ws.onopen = () => {
      ws.send(JSON.stringify({
        t: 'hello', v: PROTOCOL_VERSION, id: this.peerId, secret: this.peerSecret, auth: this.secrets!.auth,
      }));
    };
    ws.onmessage = (ev) => {
      if (this.ws !== ws || typeof ev.data !== 'string') return;
      let msg: Record<string, unknown>;
      try { msg = JSON.parse(ev.data); } catch { return; }
      // Strictly in arrival order: opening a sealed payload is async, and a
      // candidate must never overtake the offer it belongs to.
      this.signalChain = this.signalChain.then(() => this.onSignalMessage(msg)).catch((e) => this.log('signal error', e));
    };
    ws.onclose = () => {
      if (this.ws !== ws) return;
      this.ws = null;
      if (this.keepalive) { clearInterval(this.keepalive); this.keepalive = null; }
      if (this.destroyed || this.rejected) return;
      // Peer links are independent of this socket and stay up; only new
      // handshakes and seat changes wait for it to come back.
      this.setStatus('disconnected');
      this.scheduleReconnect();
    };
    ws.onerror = () => { /* onclose follows */ };
  }

  private scheduleReconnect(): void {
    if (this.destroyed || this.rejected || this.offline || this.wsTimer) return;
    const delay = backoffDelay(this.wsBackoff++, SOCKET_RETRY_BASE_MS, SOCKET_RETRY_CAP_MS);
    this.wsTimer = setTimeout(() => {
      this.wsTimer = null;
      if (!this.destroyed && !this.rejected && !this.offline && !this.ws) this.openSocket();
    }, delay);
  }

  /** The browser has a network again: do not sit out a long retry wait. */
  private onOnline = (): void => {
    if (this.destroyed || this.rejected || this.offline || this.ws || !this.wsTimer) return;
    clearTimeout(this.wsTimer);
    this.wsTimer = null;
    this.wsBackoff = 0;
    this.openSocket();
  };

  private async onSignalMessage(msg: Record<string, unknown>): Promise<void> {
    switch (msg.t) {
      case 'welcome': {
        this.wsBackoff = 0;
        this.me = msg.you as Member;
        this.log('welcome', this.me.role, 'seq', this.me.seq, 'peers', (msg.peers as Member[]).length);
        this.setStatus('connected');
        if (!this.keepalive) {
          this.keepalive = setInterval(() => {
            try { this.ws?.send(JSON.stringify({ t: 'ping' })); } catch { /* closing */ }
          }, 25_000);
        }
        this.applyRoster(msg.peers as Member[]);
        return;
      }
      case 'roster':
        if (this.me) this.applyRoster(msg.peers as Member[]);
        return;
      case 'reject': {
        this.rejected = true;
        const reason = msg.reason === 'room-full' ? 'rackspace-full' : 'unauthorized';
        this.log('rejected', msg.reason);
        this.setStatus('disconnected');
        this.emit('authenticationFailed', { reason });
        return;
      }
      case 'signal':
        if (typeof msg.from === 'string' && typeof msg.data === 'string') {
          await this.onPeerSignal(msg.from, msg.data);
        }
        return;
      case 'stateless':
        if (typeof msg.payload === 'string') this.emit('stateless', { payload: msg.payload });
        return;
    }
  }

  // ---- roster → links ------------------------------------------------------

  private roleOf(peerId: string): Role | null {
    return this.members.find((m) => m.id === peerId)?.role ?? null;
  }

  private applyRoster(peers: Member[]): void {
    const before = new Map(this.members.map((m) => [m.id, m.role]));
    const myOldRole = this.me?.role ?? null;
    this.members = peers;
    const mine = peers.find((m) => m.id === this.peerId);
    if (mine) this.me = mine;
    const me = this.me!;

    // Peers that left: close the link and clear their presence at once
    // rather than waiting out the awareness timeout.
    const present = new Set(peers.map((m) => m.id));
    for (const [id, link] of this.links) {
      if (present.has(id)) continue;
      if (link.clientId !== null) {
        awarenessProtocol.removeAwarenessStates(this.awareness, [link.clientId], 'left');
      }
      this.dropLink(id);
    }

    const plan = planLinks(me, peers);
    const wanted = new Set(plan.want.map((w) => w.id));
    for (const id of [...this.links.keys()]) if (!wanted.has(id)) this.dropLink(id);
    for (const w of plan.want) {
      if (this.links.has(w.id)) continue;
      if (w.initiate) void this.dial(w.id);
      // else: the other end dials; the link is created when its offer lands.
    }

    // A peer just promoted: whatever it sent while we still read it as an
    // observer was discarded. Ask again now that we accept it.
    for (const m of peers) {
      if (m.id === this.peerId || m.role !== 'collaborator') continue;
      if (before.get(m.id) !== 'observer') continue;
      const link = this.links.get(m.id);
      if (link?.open) this.greet(link);
    }
    // We were just promoted: start publishing.
    if (myOldRole === 'observer' && me.role === 'collaborator') {
      for (const link of this.links.values()) if (link.open) this.greet(link);
    }

    this.emit('roster', { you: me, peers, queuePosition: this.queuePosition });
    this.settleRack();
  }

  private documentHasRack(): boolean { return this.opts.hasRack?.() ?? true; }

  /**
   * Nobody else holds the rack when every other collaborator has answered and
   * said "not yet", which is also the case when there is no other. Then our
   * copy, with all of theirs in it, is the rack if there is a rack in it. If it
   * is blank we go on waiting, and say so: someone who has the rack may come.
   */
  private settleRack(): void {
    let nobody = false;
    if (!this._holdsRack && this.me) {
      nobody = this.members.every((m) => {
        if (m.id === this.peerId || m.role !== 'collaborator') return true;
        const link = this.links.get(m.id);
        return !!link?.open && link.synced && link.holdsRack === false;
      });
      if (nobody && this.documentHasRack()) {
        this.markHoldsRack();
        nobody = false;
      }
    }
    if (nobody === this._nobodyHasRack) return;
    this._nobodyHasRack = nobody;
    this.emit('nobody', { nobody });
  }

  private markSynced(): void {
    if (this._synced) return;
    this._synced = true;
    this.emit('synced', { state: true });
  }

  private markHoldsRack(): void {
    if (this._holdsRack) return;
    this._holdsRack = true;
    // Whoever took our answer while we were still waiting is waiting on us.
    // Everything we just got was passed on to them ahead of this word.
    // (Observers answer nobody, and peers discard what they send.)
    if (this.me?.role === 'collaborator') {
      for (const link of this.links.values()) if (link.open && !link.dead) this.sendRackStatus(link);
    }
    this.markSynced();
    this.emit('rack', { holdsRack: true });
    this.settleRack();
  }

  private sendRackStatus(link: Link): void {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_RACK);
    encoding.writeVarUint(e, this._holdsRack ? 1 : 0);
    this.sendTo(link, encoding.toUint8Array(e));
  }

  // ---- peer connections ----------------------------------------------------

  private newLink(id: string, initiate: boolean): Link {
    const pc = new RTCPeerConnection({ iceServers: this.opts.iceServers ?? DEFAULT_ICE_SERVERS });
    const link: Link = {
      id, pc, channel: null, open: false, initiate, clientId: null,
      reassembler: new Reassembler(), queue: [], pendingCandidates: [],
      remoteSet: false, asked: false, lastFrameAt: 0, synced: false, has: null, docBytes: 0, holdsRack: null, hears: null,
      passedOn: 0,
      regreets: 0, regreetTimer: null, dead: false,
    };
    this.links.set(id, link);
    pc.onicecandidate = (ev) => {
      if (ev.candidate) void this.signal(id, { k: 'ice', c: ev.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      this.log(id, 'pc', pc.connectionState);
      if (link.dead) return;
      if (pc.connectionState === 'failed' || pc.connectionState === 'closed') this.linkFailed(link);
    };
    pc.ondatachannel = (ev) => this.adopt(link, ev.channel);
    return link;
  }

  private adopt(link: Link, channel: RTCDataChannel): void {
    link.channel = channel;
    channel.binaryType = 'arraybuffer';
    channel.bufferedAmountLowThreshold = LOW_WATER;
    channel.onopen = () => {
      if (link.dead || link.open) return;
      link.open = true;
      this.retryCount.delete(link.id);
      this.log(link.id, 'channel open');
      this.greet(link);
      this.armRegreet(link);
      this.emit('peers', { connected: this.connectedPeers });
    };
    channel.onclose = () => { if (!link.dead) this.linkFailed(link); };
    channel.onbufferedamountlow = () => this.flush(link);
    channel.onmessage = (ev) => {
      if (link.dead) return;
      link.lastFrameAt = performance.now();
      let whole: Uint8Array | null;
      try { whole = link.reassembler.push(new Uint8Array(ev.data as ArrayBuffer)); }
      catch (e) { console.error('[rtc] dropping link:', e); this.linkFailed(link); return; }
      if (whole) this.onPeerMessage(link, whole);
    };
    if (channel.readyState === 'open') channel.onopen?.(new Event('open'));
  }

  private async dial(id: string): Promise<void> {
    if (this.destroyed || this.links.has(id)) return;
    this.log(id, 'dialing');
    const link = this.newLink(id, true);
    this.adopt(link, link.pc.createDataChannel('y', { ordered: true }));
    try {
      await link.pc.setLocalDescription(await link.pc.createOffer());
      if (link.dead) return;
      await this.signal(id, { k: 'offer', sdp: link.pc.localDescription!.sdp });
    } catch (e) {
      this.log(id, 'dial failed', e);
      this.linkFailed(link);
    }
  }

  private async signal(to: string, value: unknown): Promise<void> {
    if (!this.secrets || this.ws?.readyState !== WebSocket.OPEN) return;
    const data = await this.secrets.seal(this.peerId, to, value);
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify({ t: 'signal', to, data }));
  }

  private async onPeerSignal(from: string, sealed: string): Promise<void> {
    if (!this.secrets || !this.me) return;
    const other = this.members.find((m) => m.id === from);
    if (!other) return;
    let msg: { k?: string; sdp?: string; c?: RTCIceCandidateInit };
    try {
      msg = (await this.secrets.open(from, this.peerId, sealed)) as typeof msg;
    } catch {
      // Not sealed with our link key for this pair: forged, replayed, or a
      // peer holding a different key. Either way it is not ours to act on.
      this.log(from, 'unopenable signal dropped');
      return;
    }
    if (this.destroyed) return;
    this.log(from, 'signal', msg.k);
    try {
      if (msg.k === 'offer' && typeof msg.sdp === 'string') {
        // The dialer starts over (first attempt, or a retry after a failure).
        if (this.links.has(from)) this.dropLink(from);
        const link = this.newLink(from, false);
        await link.pc.setRemoteDescription({ type: 'offer', sdp: msg.sdp });
        link.remoteSet = true;
        for (const c of link.pendingCandidates.splice(0)) await link.pc.addIceCandidate(c);
        await link.pc.setLocalDescription(await link.pc.createAnswer());
        if (link.dead) return;
        await this.signal(from, { k: 'answer', sdp: link.pc.localDescription!.sdp });
        return;
      }
      const link = this.links.get(from);
      if (!link || link.dead) return;
      if (msg.k === 'answer' && typeof msg.sdp === 'string') {
        if (link.pc.signalingState !== 'have-local-offer') return;
        await link.pc.setRemoteDescription({ type: 'answer', sdp: msg.sdp });
        link.remoteSet = true;
        for (const c of link.pendingCandidates.splice(0)) await link.pc.addIceCandidate(c);
      } else if (msg.k === 'ice' && msg.c) {
        if (link.remoteSet) await link.pc.addIceCandidate(msg.c);
        else link.pendingCandidates.push(msg.c);
      }
    } catch (e) {
      this.log(from, 'signal handling failed', e);
    }
  }

  private dropLink(id: string): void {
    const link = this.links.get(id);
    if (!link) return;
    link.dead = true;
    this.links.delete(id);
    const t = this.retryTimers.get(id);
    if (t) { clearTimeout(t); this.retryTimers.delete(id); }
    if (link.regreetTimer) { clearTimeout(link.regreetTimer); link.regreetTimer = null; }
    try { link.channel?.close(); } catch { /* closed */ }
    try { link.pc.close(); } catch { /* closed */ }
    if (link.open) this.emit('peers', { connected: this.connectedPeers });
    if (this.destroyed || this.offline) return;
    // We no longer hear this peer directly: say so, so the others pass its
    // presence on to us again.
    if (link.clientId !== null) this.announceHears();
    // It may be the link we were waiting on for the rack: ask the next one.
    if (link.asked && !this._holdsRack) this.askPending();
    this.settleRack();
  }

  private linkFailed(link: Link): void {
    if (link.dead) return;
    const id = link.id;
    const wasInitiator = link.initiate;
    this.dropLink(id);
    // Only the dialer retries; the other end waits for the next offer.
    if (!wasInitiator || this.destroyed) return;
    const n = this.retryCount.get(id) ?? 0;
    this.retryCount.set(id, n + 1);
    const delay = backoffDelay(n, REDIAL_BASE_MS, REDIAL_CAP_MS);
    this.retryTimers.set(id, setTimeout(() => {
      this.retryTimers.delete(id);
      if (this.destroyed || !this.me) return;
      const still = planLinks(this.me, this.members).want.find((w) => w.id === id);
      if (still?.initiate && !this.links.has(id)) void this.dial(id);
    }, delay));
  }

  // ---- channel traffic -----------------------------------------------------

  private sendTo(link: Link, message: Uint8Array): void {
    if (!link.open || link.dead) return;
    for (const frame of fragment(message)) link.queue.push(frame);
    this.flush(link);
  }

  private flush(link: Link): void {
    const ch = link.channel;
    if (!ch || ch.readyState !== 'open') return;
    while (link.queue.length > 0 && ch.bufferedAmount < HIGH_WATER) {
      try { ch.send(link.queue.shift()! as Uint8Array<ArrayBuffer>); }
      catch (e) { this.log(link.id, 'send failed', e); this.linkFailed(link); return; }
    }
  }

  /** (Re)introduce ourselves on a link: who we are, whom we hear, and what
   *  we lack. Asking what we lack may wait for another link (askPending). */
  private greet(link: Link): void {
    if (this.loseNextGreeting) { this.loseNextGreeting = false; this.log(link.id, 'greeting lost (test)'); return; }
    const hello = encoding.createEncoder();
    encoding.writeVarUint(hello, MSG_HELLO);
    encoding.writeVarUint(hello, this.document.clientID);
    this.sendTo(link, encoding.toUint8Array(hello));
    this.sendHears(link);

    // Asked before and still no answer: the question may be what was lost.
    if (link.asked && !link.synced) this.ask(link);

    const query = encoding.createEncoder();
    encoding.writeVarUint(query, MSG_AWARENESS_QUERY);
    this.sendTo(link, encoding.toUint8Array(query));

    this.sendAwareness(link, [...this.awareness.getStates().keys()]);
    this.askPending();
  }

  /** What is accepted from this link's peer: a collaborator's writes. */
  private isSource(link: Link): boolean {
    return this.roleOf(link.id) === 'collaborator';
  }

  /** Send our state vector on a link: "send me what I lack". */
  private ask(link: Link): void {
    const step1 = encoding.createEncoder();
    encoding.writeVarUint(step1, MSG_SYNC);
    syncProtocol.writeSyncStep1(step1, this.document);
    this.sendTo(link, encoding.toUint8Array(step1));
    link.asked = true;
    if (!this._holdsRack) this.armAskFallback();
  }

  /** Ask whichever links should be asked now (rtc-wire.ts, "Asking for the rack"). */
  private askPending(): void {
    if (this.destroyed) return;
    const mySeq = this.me?.seq;
    const links = [...this.links.values()].filter((l) => !l.dead);
    const state = links.map((l) => {
      const theirSeq = this.members.find((m) => m.id === l.id)?.seq;
      return {
        link: l, open: l.open, source: this.isSource(l), asked: l.asked, synced: l.synced,
        holdsRack: l.holdsRack, earlier: mySeq !== undefined && theirSeq !== undefined && theirSeq < mySeq,
      };
    });
    for (const { link } of linksToAsk(state, this._holdsRack || this.gaveUpWaiting)) this.ask(link);
  }

  /** The one link asked has gone silent: ask them all. */
  private armAskFallback(): void {
    if (this.askTimer) return;
    this.askTimer = setTimeout(() => {
      this.askTimer = null;
      if (this.destroyed || this._holdsRack) return;
      const now = performance.now();
      const waiting = [...this.links.values()].filter((l) => !l.dead && l.open && l.asked && !l.synced);
      // Still sending (a large rack arrives frame by frame): keep waiting.
      if (this.askWaits < ASK_PATIENCE && waiting.some((l) => now - l.lastFrameAt < ASK_FALLBACK_MS)) {
        this.askWaits += 1;
        this.armAskFallback();
        return;
      }
      this.log('no answer; asking every link');
      this.askedEveryone += 1;
      this.gaveUpWaiting = true;
      for (const l of this.links.values()) {
        if (!l.dead && l.open && !l.asked && this.isSource(l)) this.ask(l);
      }
      // Every link has answered and none holds more than that: nobody here
      // has the rack, so what we have is it, unless that is a blank page.
      if (this._synced && this.documentHasRack() && ![...this.links.values()].some((l) => !l.dead && l.open && l.asked && !l.synced)) {
        this.markHoldsRack();
      }
    }, ASK_FALLBACK_MS);
  }

  /** The Yjs clients this tab hears directly: linked peers whose hello arrived. */
  private heardDirectly(): number[] {
    const out: number[] = [];
    for (const l of this.links.values()) if (l.open && !l.dead && l.clientId !== null) out.push(l.clientId);
    return out;
  }

  private sendHears(link: Link): void {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_HEARS);
    const heard = this.heardDirectly();
    encoding.writeVarUint(e, heard.length);
    for (const c of heard) encoding.writeVarUint(e, c);
    this.sendTo(link, encoding.toUint8Array(e));
  }

  private announceHears(): void {
    for (const link of this.links.values()) if (link.open && !link.dead) this.sendHears(link);
  }

  /**
   * Greet again while the peer's hello has not arrived.
   *
   * The first messages on a new link can go missing in EITHER direction (see
   * the note in `onPeerMessage`). When only one end's greeting is lost, the
   * other end's question is the cue to ask again. When both are lost nobody
   * has a question to answer and the link sits open and useless: each side
   * shows the other as connected, and the newcomer never gets the rack. A CI
   * runner produced exactly that on PR #2453 (both ends open, neither holding
   * the other's hello). So the cue cannot be the only way back: an open link
   * that still has no hello asks again on a timer, a few times.
   *
   * The test is the hello and not "has anything arrived": cursor and edit
   * traffic flows on a link in that state and would hide it. It is not "has
   * the full state arrived" either: that can take seconds for a large rack,
   * and asking again would make the peer send all of it again. The hello is
   * one small frame at the head of every greeting. Greeting is idempotent.
   */
  private armRegreet(link: Link): void {
    const wait = REGREET_AFTER_MS[link.regreets];
    if (wait === undefined) return;
    link.regreetTimer = setTimeout(() => {
      link.regreetTimer = null;
      if (this.destroyed || link.dead || link.clientId !== null) return;
      link.regreets += 1;
      this.log(link.id, 'no hello yet, greeting again');
      this.greet(link);
      this.armRegreet(link);
    }, wait);
  }

  private sendAwareness(link: Link, clients: number[]): void {
    // Observers are receivers only.
    if (this.me?.role !== 'collaborator' || clients.length === 0) return;
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_AWARENESS);
    encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients));
    this.sendTo(link, encoding.toUint8Array(e));
  }

  private onPeerMessage(link: Link, message: Uint8Array): void {
    const d = decoding.createDecoder(message);
    const kind = decoding.readVarUint(d);
    const senderWrites = this.roleOf(link.id) === 'collaborator';
    switch (kind) {
      case MSG_HELLO: {
        const clientId = decoding.readVarUint(d);
        if (link.clientId === clientId) return;
        link.clientId = clientId;
        // We hear this peer directly now; the others can stop passing its
        // presence on to us.
        this.announceHears();
        return;
      }
      case MSG_HEARS: {
        const n = decoding.readVarUint(d);
        if (n > MAX_HEARS) return;
        const heard = new Set<number>();
        for (let i = 0; i < n; i++) heard.add(decoding.readVarUint(d));
        const lost = noLongerHeard(link.hears, heard);
        link.hears = heard;
        // Whatever it stopped hearing directly, it hears from us from now on;
        // send the latest so it is not stale until the next change.
        const known = lost.filter((c) => this.awareness.meta.has(c));
        this.sendAwareness(link, known);
        return;
      }
      case MSG_SYNC: {
        // Peek the sync sub-type without consuming it.
        const subtype = decoding.readVarUint(decoding.createDecoder(message.subarray(d.pos)));
        if (subtype !== SYNC_STEP1 && !senderWrites) return; // view-only, enforced here
        if (subtype === SYNC_STEP1) link.has = decoding.readVarUint8Array(decoding.createDecoder(message.subarray(d.pos + 1)));
        else link.docBytes += message.length;
        const reply = encoding.createEncoder();
        encoding.writeVarUint(reply, MSG_SYNC);
        const handled = syncProtocol.readSyncMessage(d, reply, this.document, link);
        if (encoding.length(reply) > 1) {
          // Whether this answer is the rack, or only what we have so far.
          if (subtype === SYNC_STEP1) this.sendRackStatus(link);
          this.sendTo(link, encoding.toUint8Array(reply));
        }
        // They asked what we have, and we still have not heard what THEY have:
        // our own greeting may never have arrived. A data channel is reliable
        // once both ends are open, but the answering end can report open, and
        // send, before the dialing end is listening — seen on a CI runner,
        // where it left the dialer's earlier writes unknown to the answerer
        // and every later edit from the dialer parked behind them. Greeting
        // again is idempotent. It cannot loop: the peer's answer to our
        // question is ordered ahead of any question it re-asks, so by the time
        // that arrives `link.synced` is already true. This cue needs the
        // peer's question to arrive; `armRegreet` covers the case where it
        // does not either.
        if (subtype === SYNC_STEP1 && !link.synced) this.greet(link);
        if (handled === syncProtocol.messageYjsSyncStep2) {
          link.synced = true;
          this.markSynced();
          // From a peer that holds the rack, this is the rack: ask the links
          // that were waiting, with a state vector that makes their answers
          // small. From one still waiting for it, keep waiting on that peer
          // (MSG_RACK below), unless it joined after us (rtc-wire.ts).
          // An answer that is not known to be the rack counts only if there
          // is one in it.
          if (link.holdsRack || ((link.holdsRack === null || this.gaveUpWaiting) && this.documentHasRack())) this.markHoldsRack();
          this.askPending();
          this.settleRack();
        }
        return;
      }
      case MSG_RACK: {
        if (!senderWrites) return;
        const holds = decoding.readVarUint(d);
        if (holds !== 0 && holds !== 1) return;
        link.holdsRack = holds === 1;
        // We have this peer's whole copy and every change it has made or been
        // sent since: now that it holds the rack, so do we.
        if (link.holdsRack && link.synced) this.markHoldsRack();
        this.askPending();
        this.settleRack();
        return;
      }
      case MSG_AWARENESS:
        if (!senderWrites) return;
        awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), link);
        return;
      case MSG_AWARENESS_QUERY:
        this.sendAwareness(link, [...this.awareness.getStates().keys()]);
        return;
      case MSG_APP:
        if (!senderWrites) return;
        this.emit('app', { from: link.id, data: decoding.readVarUint8Array(d) });
        return;
    }
  }

  /** Everything needed to explain "an edit did not arrive", as plain data.
   *  Specs attach it to every run; it is not used by the app. */
  debugSnapshot(): Record<string, unknown> {
    const store = (this.document as unknown as { store?: { pendingStructs?: unknown; pendingDs?: unknown } }).store;
    return {
      peerId: this.peerId,
      me: this.me,
      members: this.members,
      synced: this._synced,
      holdsRack: this._holdsRack,
      nobodyHasRack: this._nobodyHasRack,
      askedEveryone: this.askedEveryone,
      socket: this.ws?.readyState ?? null,
      parkedUpdates: !!store?.pendingStructs,
      parkedDeletes: !!store?.pendingDs,
      links: [...this.links.values()].map((l) => ({
        id: l.id, initiate: l.initiate, open: l.open, dead: l.dead, asked: l.asked, synced: l.synced,
        docBytes: l.docBytes, holdsRack: l.holdsRack, hears: l.hears ? [...l.hears] : null, passedOn: l.passedOn,
        clientId: l.clientId, queued: l.queue.length, regreets: l.regreets,
        pc: l.pc.connectionState, ice: l.pc.iceConnectionState, signaling: l.pc.signalingState,
        channel: l.channel?.readyState ?? null, buffered: l.channel?.bufferedAmount ?? null,
      })),
    };
  }

  private onDocUpdate = (update: Uint8Array, origin: unknown): void => {
    // An observer's local writes go nowhere: peers would discard them.
    if (this.me?.role !== 'collaborator') return;
    const wrap = (u: Uint8Array): Uint8Array => {
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeUpdate(e, u);
      return encoding.toUint8Array(e);
    };
    const message = wrap(update);
    // While we are still getting the rack, what a peer sends us may be all of
    // it, and most of the room has it already. Someone who has asked us is
    // sent the part they lacked when they asked; someone who has not is sent
    // nothing, because our answer, when they do ask, will have it.
    if (!this._holdsRack && this.links.has((origin as Link | null)?.id ?? '')) {
      for (const link of this.links.values()) {
        if (link === origin || !link.has) continue;
        const lacked = Y.diffUpdate(update, link.has);
        if (lacked.length > EMPTY_UPDATE_BYTES) this.sendTo(link, wrap(lacked));
      }
      return;
    }
    // Forward to everyone but the link it came from. A peer that already has
    // the update applies it as a no-op and emits nothing, so this terminates —
    // and it keeps a partially connected mesh (no TURN) converging.
    for (const link of this.links.values()) if (link !== origin) this.sendTo(link, message);
  };

  private onAwarenessUpdate = (
    { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
    origin: unknown,
  ): void => {
    const clients = [...added, ...updated, ...removed];
    // Our own changes go to every link. Someone else's go only to links that
    // do not hear that publisher directly (rtc-wire.ts, "Passing presence on").
    const self = this.awareness.clientID;
    for (const link of this.links.values()) {
      if (link === origin) continue;
      const send = presenceToPassOn(clients, self, link.hears);
      if (this.me?.role === 'collaborator') link.passedOn += send.filter((c) => c !== self).length;
      this.sendAwareness(link, send);
    }
  };
}
