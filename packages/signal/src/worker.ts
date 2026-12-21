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

import {
  admit, promotions, roster, validPeerId, validRoomId, validVerifier,
  COLLABORATOR_SEATS, PROTOCOL_VERSION, type Member,
} from './room';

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

const MAX_FRAME = 32 * 1024;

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

export class Room implements DurableObject {
  /** Changes whenever this object is re-created, which includes every wake
   *  from hibernation. Clients before 2026-12-20 reset their clock estimate
   *  on a change; newer ones do not (shared-clock.svelte.ts). */
  private readonly session = crypto.randomUUID();

  constructor(private readonly ctx: DurableObjectState) {}

  async fetch(): Promise<Response> {
    const pair = new WebSocketPair();
    this.ctx.acceptWebSocket(pair[1]);
    return new Response(null, { status: 101, webSocket: pair[0] });
  }

  private seated(except?: WebSocket): Array<{ ws: WebSocket; a: Attachment }> {
    const out: Array<{ ws: WebSocket; a: Attachment }> = [];
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === except) continue;
      const a = ws.deserializeAttachment() as Attachment | null;
      if (a) out.push({ ws, a });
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
    if (typeof raw !== 'string' || raw.length > MAX_FRAME) return;
    let msg: Record<string, unknown>;
    try { msg = JSON.parse(raw); } catch { return; }
    if (!msg || typeof msg !== 'object') return;
    const me = ws.deserializeAttachment() as Attachment | null;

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
    try { ws.close(4000, reason); } catch { /* already closed */ }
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
    const me = ws.deserializeAttachment() as Attachment | null;
    if (!me) return;
    ws.serializeAttachment(null);
    const rest = this.seated(ws);
    if (rest.length === 0) {
      await this.ctx.storage.deleteAll();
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
