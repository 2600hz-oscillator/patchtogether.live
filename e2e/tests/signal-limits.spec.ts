// e2e/tests/signal-limits.spec.ts
//
// What one client can make the rendezvous service do (packages/signal).
//
// The service is on the open internet and a script can send any Origin, so its
// limits are tested the way a script would meet them: plain sockets from this
// process against the real Worker in wrangler's local runtime, no browser.
// The pure arithmetic is unit-tested in packages/signal/src/limits.test.ts;
// only a real socket can show that a limit actually closes one.
//
// Every limit here has a control beside it: the same room, in the same test,
// still serving someone who stayed inside the limit. A service that had simply
// fallen over would fail those.

import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';
import {
  ACCEPT_BURST, ACCEPT_PER_S, BUCKET_CAPACITY, CLOSE_BAD_FRAME, CLOSE_HELLO_TIMEOUT, CLOSE_RATE,
  HELLO_DEADLINE_MS, MAX_FRAME, MAX_SOCKETS,
} from '../../packages/signal/src/limits';

const SIGNAL = 'ws://localhost:1236';
const KEY = 'k'.repeat(43);

const roomId = (tag: string) => `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const authFor = (room: string) =>
  createHash('sha256').update(`patchtogether/auth/v1\n${room}\n${KEY}`).digest('hex');

type Frame = { t?: string; [k: string]: unknown };

interface Sock {
  ws: WebSocket;
  frames: Frame[];
  /** true once open; false if the service refused the connection. */
  opened: Promise<boolean>;
  closed: Promise<{ code: number; reason: string }>;
  /** Resolves with the first frame (past or future) that `pick` accepts. */
  next: (pick: (f: Frame) => boolean) => Promise<Frame>;
}

const open: Sock[] = [];

function connect(room: string): Sock {
  const ws = new WebSocket(`${SIGNAL}/room/${room}`);
  const frames: Frame[] = [];
  const waiters: Array<{ pick: (f: Frame) => boolean; resolve: (f: Frame) => void }> = [];
  ws.addEventListener('message', (ev) => {
    const f = JSON.parse(String(ev.data)) as Frame;
    frames.push(f);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pick(f)) waiters.splice(i, 1)[0].resolve(f);
    }
  });
  const closed = new Promise<{ code: number; reason: string }>((resolve) => {
    ws.addEventListener('close', (ev) => resolve({ code: ev.code, reason: ev.reason }));
  });
  const opened = new Promise<boolean>((resolve) => {
    ws.addEventListener('open', () => resolve(true));
    ws.addEventListener('error', () => resolve(false));
    ws.addEventListener('close', () => resolve(false));
  });
  const sock: Sock = {
    ws, frames, opened, closed,
    next: (pick) => {
      const seen = frames.find(pick);
      if (seen) return Promise.resolve(seen);
      return new Promise((resolve) => waiters.push({ pick, resolve }));
    },
  };
  open.push(sock);
  return sock;
}

/** Connect and take a seat, as a tab would. */
async function seat(room: string, n: number): Promise<Sock & { id: string }> {
  const s = connect(room);
  expect(await s.opened, `peer ${n} connects`).toBe(true);
  const id = `limit-peer-${n}-000`;
  s.ws.send(JSON.stringify({ t: 'hello', v: 1, id, secret: `limit-secret-${n}-0`, auth: authFor(room) }));
  await s.next((f) => f.t === 'welcome');
  return Object.assign(s, { id });
}

/** A clock probe answered: the plainest proof a socket is still being served. */
async function stillServed(s: Sock, probe: number): Promise<void> {
  s.ws.send(JSON.stringify({ t: 'stateless', payload: JSON.stringify({ type: 'clock-ping', id: probe }) }));
  await s.next((f) => f.t === 'stateless' && String(f.payload).includes(`"id":${probe}`));
}

test.afterEach(() => {
  for (const s of open.splice(0)) { try { s.ws.close(); } catch { /* already closed */ } }
});

test.describe('rendezvous service limits', () => {
  test('sockets that never say hello are closed at the deadline and stop holding places', async () => {
    test.setTimeout(HELLO_DEADLINE_MS * 3 + 20_000);
    const room = roomId('silent');
    const member = await seat(room, 1);
    const started = Date.now();
    // Fill every remaining place with sockets that say nothing.
    const silent = Array.from({ length: MAX_SOCKETS - 1 }, () => connect(room));
    expect(await Promise.all(silent.map((s) => s.opened))).toEqual(silent.map(() => true));
    expect(await connect(room).opened, 'the room is full of silent sockets').toBe(false);

    // The service closes them. `readyState` leaves OPEN when its close frame
    // arrives; the `close` event itself waits on the connection being torn
    // down, which the local runtime does some seconds later, so the event is
    // read below only for its code.
    await expect
      .poll(() => silent.every((s) => s.ws.readyState !== WebSocket.OPEN), { timeout: HELLO_DEADLINE_MS + 8_000 })
      .toBe(true);
    const took = Date.now() - started;
    // At the deadline: not at once, and not by some other limit.
    expect(took).toBeGreaterThanOrEqual(HELLO_DEADLINE_MS - 500);

    // Their places are free: a newcomer is seated, and the member who said
    // hello in time was never touched.
    const newcomer = await seat(room, 2);
    expect(newcomer.frames.find((f) => f.t === 'welcome')).toBeTruthy();
    await stillServed(member, 1);
    expect(member.ws.readyState).toBe(WebSocket.OPEN);

    expect((await silent[0].closed).code).toBe(CLOSE_HELLO_TIMEOUT);
  });

  test(`a room holds ${MAX_SOCKETS} sockets, refuses the next, and takes one more when a place frees`, async () => {
    const room = roomId('cap');
    const member = await seat(room, 1);
    const fillers = Array.from({ length: MAX_SOCKETS - 1 }, () => connect(room));
    expect(await Promise.all(fillers.map((f) => f.opened))).toEqual(fillers.map(() => true));

    const extra = connect(room);
    expect(await extra.opened, 'one past the cap is refused').toBe(false);

    // Another room is unaffected: the cap is per room.
    await seat(roomId('cap-other'), 2);

    fillers[0].ws.close();
    await fillers[0].closed;
    await expect.poll(async () => connect(room).opened, { message: 'a freed place is taken' }).toBe(true);
    await stillServed(member, 2);
  });

  test('an oversize, binary or non-JSON frame closes its sender and nobody else', async () => {
    const room = roomId('frames');
    const [big, binary, garbage, bystander] = await Promise.all([1, 2, 3, 4].map((n) => seat(room, n)));

    big.ws.send('x'.repeat(MAX_FRAME + 1));
    binary.ws.send(new Uint8Array([1, 2, 3]));
    garbage.ws.send('{ this is not json');

    for (const s of [big, binary, garbage]) expect((await s.closed).code).toBe(CLOSE_BAD_FRAME);

    // Their seats are free again: the bystander's roster shrinks to itself.
    await bystander.next((f) => f.t === 'roster' && Array.isArray(f.peers) && f.peers.length === 1);
    await stillServed(bystander, 3);

    // Control: a frame exactly at the size limit is not "oversize". It is not
    // JSON either, so use a valid message padded to the limit.
    const edge = await seat(room, 5);
    const pad = MAX_FRAME - JSON.stringify({ t: 'signal', to: bystander.id, data: '' }).length;
    edge.ws.send(JSON.stringify({ t: 'signal', to: bystander.id, data: 'd'.repeat(pad) }));
    const got = await bystander.next((f) => f.t === 'signal' && f.from === edge.id);
    expect(String(got.data).length).toBe(pad);
  });

  test('a flood is cut off at the allowance; a normal burst passes whole', async () => {
    const room = roomId('flood');
    const [flooder, target, polite] = await Promise.all([1, 2, 3].map((n) => seat(room, n)));

    // Control first: 300 messages at once is what a full-room join looks like.
    for (let i = 0; i < 300; i++) polite.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `p${i}` }));
    await target.next((f) => f.t === 'signal' && f.from === polite.id && f.data === 'p299');
    const fromPolite = target.frames.filter((f) => f.t === 'signal' && f.from === polite.id).map((f) => f.data);
    expect(fromPolite).toEqual(Array.from({ length: 300 }, (_, i) => `p${i}`));

    const SENT = 5_000;
    for (let i = 0; i < SENT; i++) flooder.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `f${i}` }));
    expect((await flooder.closed).code).toBe(CLOSE_RATE);

    // The target hears the roster lose the flooder; by then every forwarded
    // frame has arrived, because the service handles one socket's frames in order.
    await target.next((f) => f.t === 'roster' && Array.isArray(f.peers) && !f.peers.some((p: { id: string }) => p.id === flooder.id));
    await stillServed(target, 4);
    const forwarded = target.frames.filter((f) => f.t === 'signal' && f.from === flooder.id).length;
    expect(forwarded).toBeGreaterThan(0);
    // The burst, less the hello, plus whatever refilled while it was sending.
    expect(forwarded).toBeLessThan(BUCKET_CAPACITY + 200);
    expect(polite.ws.readyState).toBe(WebSocket.OPEN);
  });

  test('reconnecting does not refill the allowance, and a room hammered with connections refuses them', async () => {
    const room = roomId('churn');
    const target = await seat(room, 1);

    // Same tab, new socket, same seat: spend most of the burst, reconnect,
    // and the rest is all that is left.
    const first = await seat(room, 2);
    const SPEND = BUCKET_CAPACITY - 100;
    for (let i = 0; i < SPEND; i++) first.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `a${i}` }));
    await target.next((f) => f.t === 'signal' && f.data === `a${SPEND - 1}`);
    const second = await seat(room, 2);
    for (let i = 0; i < 400; i++) second.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `b${i}` }));
    expect((await second.closed).code).toBe(CLOSE_RATE);
    await target.next((f) => f.t === 'roster' && Array.isArray(f.peers) && f.peers.length === 1);
    const afterReconnect = target.frames.filter((f) => f.t === 'signal' && String(f.data).startsWith('b')).length;
    expect(afterReconnect).toBeLessThan(200);

    // Open and drop connections as fast as possible. The burst is honoured,
    // then the room says no.
    let refused = 0;
    for (let i = 0; i < ACCEPT_BURST + 20; i++) {
      const s = connect(room);
      if (await s.opened) s.ws.close(); else refused++;
    }
    expect(refused).toBeGreaterThan(0);
    // A different room, at the same moment, is untouched.
    await seat(roomId('churn-other'), 3);
    // And this one recovers at its refill rate, with its member still served.
    await expect
      .poll(async () => connect(room).opened, { timeout: (5 / ACCEPT_PER_S) * 1000 + 5_000 })
      .toBe(true);
    await stillServed(target, 5);
  });
});
