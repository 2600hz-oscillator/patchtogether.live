// The rendezvous Worker: routes a WebSocket to its room's Durable Object.
//
// Wire protocol (JSON text frames), version PROTOCOL_VERSION:
//
//   client → {t:'hello', v, id, secret, auth}
//   server → {t:'welcome', you: Member, peers: Member[], seats}
//          | {t:'reject', reason}                      then close
//   server → {t:'roster', peers: Member[]}             on every join/leave/promotion
//   client → {t:'signal', to, data}                    data is opaque (encrypted by peers)
//   server → {t:'signal', from, data}
//   client → {t:'stateless', payload}                  clock-ping only
//   server → {t:'stateless', payload}
//   client → {"t":"ping"}  (exactly these bytes)       keepalive, every 25 s
//   server → {"t":"pong"}                              from the runtime, see KEEPALIVE
//
// What this service can and cannot do, by construction:
//   - It decides seats. A peer's role is whatever the roster says.
//   - It cannot read or alter rack data: it never receives any.
//   - It cannot impersonate a peer in a WebRTC handshake: `data` is sealed
//     with the link key, which is in the URL fragment and never sent here.
//   - `auth` is a hash derived from that key. The first peer in an empty room
//     sets it; later peers must match. It keeps strangers who only guessed a
//     room id from occupying seats. It is not the key and cannot open `data`.
//
// The room keeps its members in WebSocket attachments (hibernation-safe), so
// an evicted Durable Object loses nothing. An empty room deletes its storage:
// there is no record of a room nobody is in.
//
// What one client can make it do is bounded (limits.ts): a room holds at most
// MAX_SOCKETS and takes new connections at a bounded rate, a socket that does
// not say hello in time is closed, and a socket that sends a frame the client
// never sends, or sends faster than its allowance, is closed. These bound one
// room. Nothing here bounds how many rooms one client opens; that needs a
// limit by address, which belongs in front of the Worker. Close codes: 4000 rejected hello, 4001 replaced by the
// same tab's new socket, 4002 no hello in time, 4003 too fast, 4004 bad frame.

import {
  admit, promotions, roster, validPeerId, validRoomId, validVerifier,
  COLLABORATOR_SEATS, PROTOCOL_VERSION, type Member,
} from './room';
import {
  helloOverdue, take, type Bucket,
  ACCEPT_BURST, ACCEPT_PER_S,
  CLOSE_BAD_FRAME, CLOSE_HELLO_TIMEOUT, CLOSE_RATE, HELLO_DEADLINE_MS, MAX_FRAME, MAX_SOCKETS,
} from './limits';

/**
 * The keepalive and its answer. The first keepalive a room object sees arms
 * the runtime to answer every later one itself, without waking the object or
 * reaching webSocketMessage, so a quiet room can sleep. That first one gets
 * no answer; clients ignore the answer anyway, since the keepalive only has
 * to keep the socket from looking idle. This object's own code never sends a
 * pong, which is how a test can tell the runtime answered.
 */
const KEEPALIVE = { ping: '{"t":"ping"}', pong: '{"t":"pong"}' } as const;

export interface Env {
  ROOM: DurableObjectNamespace;
  /** Comma-separated origins allowed to open a socket. Unset = any (local dev). */
  ALLOWED_ORIGINS?: string;
}

function originAllowed(req: Request, env: Env): boolean {
  if (!env.ALLOWED_ORIGINS) return true;
  const origin = req.headers.get('Origin') ?? '';
  return env.ALLOWED_ORIGINS.split(',').some((pattern) => {
    const p = pattern.trim();
    if (!p) return false;
    if (!p.includes('*')) return p === origin;
    const [head, tail] = p.split('*');
    return origin.startsWith(head) && origin.endsWith(tail) && origin.length >= head.length + tail.length;
  });
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/health') {
      return Response.json({ ok: true, service: 'signal', protocol: PROTOCOL_VERSION });
    }
    const match = /^\/room\/([^/]+)$/.exec(url.pathname);
    if (!match || !validRoomId(match[1])) return new Response('not found', { status: 404 });
    if (req.headers.get('Upgrade') !== 'websocket') return new Response('expected websocket', { status: 426 });
    if (!originAllowed(req, env)) return new Response('origin not allowed', { status: 403 });
    return env.ROOM.get(env.ROOM.idFromName(match[1])).fetch(req);
  },
} satisfies ExportedHandler<Env>;

interface Attachment extends Member {
  /** Never broadcast. Lets the same tab reclaim its seat after a socket blip. */
  secret: string;
}

/** A socket that has connected and not yet said hello. */
interface Pending {
  pendingSince: number;
}

/** What a socket's attachment holds. `null` is a socket on its way out: it has
 *  left its seat, or was closed by this service, and counts for nothing. */
type Stored = Attachment | Pending | null;

function isMember(a: Stored): a is Attachment {
  return a !== null && typeof (a as Attachment).id === 'string';
}

export class Room implements DurableObject {
  /** Changes whenever this object is re-created, which includes every wake
   *  from hibernation. Clients before 2026-12-20 reset their clock estimate
   *  on a change; newer ones do not (shared-clock.svelte.ts). */
  private readonly session = crypto.randomUUID();

  /** Message allowances. In memory only: a socket busy enough to need one
   *  keeps this object awake, and a fresh allowance after a sleep is harmless. */
  private readonly buckets = new WeakMap<WebSocket, Bucket>();
  /** This room's allowance of new connections. In memory for the same reason. */
  private accepts: Bucket | undefined;

  constructor(private readonly ctx: DurableObjectState) {}

  async fetch(): Promise<Response> {
    const now = Date.now();
    // Sweep first, so sockets that overstayed do not count against a newcomer.
    this.sweepPending(now);
    if (this.live() >= MAX_SOCKETS) return new Response('room busy', { status: 503 });
    const accept = take(this.accepts, now, ACCEPT_BURST, ACCEPT_PER_S);
    this.accepts = accept.bucket;
    if (!accept.ok) return new Response('room busy', { status: 503 });
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    pair[1].serializeAttachment({ pendingSince: now } satisfies Pending);
    // An alarm, not a timer: this object sleeps between events, and a socket
    // that never speaks would otherwise never wake it.
    if ((await this.ctx.storage.getAlarm()) === null) {
      await this.ctx.storage.setAlarm(now + HELLO_DEADLINE_MS);
    }
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  async alarm(): Promise<void> {
    const next = this.sweepPending(Date.now());
    if (next !== null) await this.ctx.storage.setAlarm(next);
  }

  /** Sockets that count: seated, or still within their time to say hello. */
  private live(): number {
    let n = 0;
    for (const ws of this.ctx.getWebSockets()) if (ws.deserializeAttachment() !== null) n++;
    return n;
  }

  /** Close every socket that never said hello in time. Returns when the next
   *  one falls due, or null when none is waiting. */
  private sweepPending(now: number): number | null {
    let next: number | null = null;
    for (const ws of this.ctx.getWebSockets()) {
      const a = ws.deserializeAttachment() as Stored;
      if (a === null || isMember(a)) continue;
      if (helloOverdue(a.pendingSince, now)) {
        this.drop(ws, CLOSE_HELLO_TIMEOUT, 'hello-timeout');
        continue;
      }
      const due = a.pendingSince + HELLO_DEADLINE_MS;
      if (next === null || due < next) next = due;
    }
    return next;
  }

  /** Close a socket that is not seated. It stops counting at once, whether or
   *  not its owner ever answers the close. */
  private drop(ws: WebSocket, code: number, reason: string): void {
    ws.serializeAttachment(null);
    try { ws.close(code, reason); } catch { /* already closed */ }
  }

  /** Close a socket for breaking a limit, freeing its seat first if it has one. */
  private async expel(ws: WebSocket, code: number, reason: string): Promise<void> {
    await this.departed(ws);
    this.drop(ws, code, reason);
  }

  private seated(except?: WebSocket): Array<{ ws: WebSocket; a: Attachment }> {
    const out: Array<{ ws: WebSocket; a: Attachment }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const a = ws.deserializeAttachment() as Stored;
      if (isMember(a)) out.push({ ws, a });
    }
    return out;
  }

  private send(ws: WebSocket, msg: unknown): void {
    try { ws.send(JSON.stringify(msg)); } catch { /* socket already gone; its close event follows */ }
  }

  /** Send the current roster to every seated socket. `gone` is a socket that
   *  is closing (no longer a member); `skip` is a member that already has it. */
  private broadcastRoster(opts: { gone?: WebSocket; skip?: WebSocket } = {}): void {
    const seated = this.seated(opts.gone);
    const peers = roster(seated.map((s) => s.a));
    for (const { ws } of seated) if (ws !== opts.skip) this.send(ws, { t: 'roster', peers });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    const stored = ws.deserializeAttachment() as Stored;
    if (stored === null) return; // already on its way out
    // The client sends small JSON text frames and nothing else. Anything else
    // is not a slow or confused client; close it instead of reading on.
    if (typeof raw !== 'string' || raw.length > MAX_FRAME) return this.expel(ws, CLOSE_BAD_FRAME, 'bad-frame');
    const spend = take(this.buckets.get(ws), Date.now());
    this.buckets.set(ws, spend.bucket);
    if (!spend.ok) return this.expel(ws, CLOSE_RATE, 'rate');
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(raw); } catch { return this.expel(ws, CLOSE_BAD_FRAME, 'bad-frame'); }
    if (!msg || typeof msg !== 'object') return this.expel(ws, CLOSE_BAD_FRAME, 'bad-frame');
    const me = isMember(stored) ? stored : null;

    if (msg.t === 'hello') {
      if (me) return;
      await this.hello(ws, msg);
      return;
    }
    if (!me) return;

    if (msg.t === 'ping') {
      this.ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(KEEPALIVE.ping, KEEPALIVE.pong));
      return;
    }
    if (msg.t === 'signal' && typeof msg.to === 'string' && typeof msg.data === 'string') {
      const target = this.seated().find((s) => s.a.id === msg.to);
      if (target) this.send(target.ws, { t: 'signal', from: me.id, data: msg.data });
      return;
    }
    if (msg.t === 'stateless' && typeof msg.payload === 'string' && msg.payload.length <= 256) {
      const recv = Date.now();
      let request: { type?: unknown; id?: unknown };
      try { request = JSON.parse(msg.payload); } catch { return; }
      if (!request || request.type !== 'clock-ping' || !Number.isSafeInteger(request.id)) return;
      this.send(ws, {
        t: 'stateless',
        payload: JSON.stringify({
          type: 'clock-pong', id: request.id, session: this.session,
          serverRecvTs: recv, serverSendTs: Date.now(),
        }),
      });
    }
  }

  private reject(ws: WebSocket, reason: string): void {
    this.send(ws, { t: 'reject', reason });
    this.drop(ws, 4000, reason);
  }

  private async hello(ws: WebSocket, msg: Record<string, unknown>): Promise<void> {
    if (msg.v !== PROTOCOL_VERSION) return this.reject(ws, 'bad-version');
    if (!validPeerId(msg.id) || !validPeerId(msg.secret) || !validVerifier(msg.auth)) {
      return this.reject(ws, 'bad-hello');
    }
    const seated = this.seated(ws);
    const stored = await this.ctx.storage.get<string>('auth');
    if (seated.length > 0 && stored && stored !== msg.auth) return this.reject(ws, 'unauthorized');

    // Same tab, new socket (network blip, laptop lid): keep the seat.
    const prior = seated.find((s) => s.a.id === msg.id);
    if (prior) {
      if (prior.a.secret !== msg.secret) return this.reject(ws, 'id-taken');
      ws.serializeAttachment(prior.a);
      // The seat keeps its message allowance: reconnecting is not a refill.
      const spent = this.buckets.get(prior.ws);
      if (spent) this.buckets.set(ws, spent);
      prior.ws.serializeAttachment(null);
      try { prior.ws.close(4001, 'replaced'); } catch { /* already closed */ }
      const peers = roster(this.seated().map((s) => s.a));
      this.send(ws, { t: 'welcome', you: { id: prior.a.id, seq: prior.a.seq, role: prior.a.role }, peers, seats: COLLABORATOR_SEATS });
      return;
    }

    const seq = ((await this.ctx.storage.get<number>('seq')) ?? 0) + 1;
    const verdict = admit(seated.map((s) => s.a), msg.id, seq);
    if (!verdict.ok) return this.reject(ws, verdict.reason);
    await this.ctx.storage.put({ seq, auth: msg.auth });
    ws.serializeAttachment({ ...verdict.member, secret: msg.secret } satisfies Attachment);
    const peers = roster(this.seated().map((s) => s.a));
    this.send(ws, { t: 'welcome', you: verdict.member, peers, seats: COLLABORATOR_SEATS });
    this.broadcastRoster({ skip: ws });
  }

  private async departed(ws: WebSocket): Promise<void> {
    const me = ws.deserializeAttachment() as Stored;
    if (!isMember(me)) {
      // Never seated: nothing to hand on. It just stops counting.
      if (me !== null) ws.serializeAttachment(null);
      return;
    }
    ws.serializeAttachment(null);
    const rest = this.seated(ws);
    if (rest.length === 0) {
      await this.ctx.storage.deleteAll();
      // Clearing storage may clear the alarm too. Someone may still be
      // connecting; keep their deadline.
      const next = this.sweepPending(Date.now());
      if (next !== null) await this.ctx.storage.setAlarm(next);
      return;
    }
    for (const promoted of promotions(rest.map((s) => s.a))) {
      const target = rest.find((s) => s.a.id === promoted.id);
      if (target) target.ws.serializeAttachment({ ...target.a, role: promoted.role } satisfies Attachment);
    }
    this.broadcastRoster({ gone: ws });
  }

  async webSocketClose(ws: WebSocket): Promise<void> {
    await this.departed(ws);
    try { ws.close(); } catch { /* already closed */ }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.departed(ws);
  }
}
