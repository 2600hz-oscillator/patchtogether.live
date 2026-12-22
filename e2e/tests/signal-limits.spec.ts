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
//
// The rate limits refill while a test runs, so how much got through depends on
// how long the Worker took, and a loaded runner takes longer. A fixed ceiling
// guesses that time and fails when the guess is short (2026-12-22: 212 against
// a ceiling of 200, about 2.8 s of refill). So each rate test reads the
// Worker's own clock just before and just after, with a clock probe, and allows
// exactly what the allowance could have refilled in between. That clock is the
// one the allowance refills by, so a slow runner raises the bound at least as
// much as it raises the count, and a limit that lets more through still fails.

import { createHash } from 'node:crypto';
import { test, expect } from '@playwright/test';
import {
  ACCEPT_BURST, ACCEPT_PER_S, BUCKET_CAPACITY, BUCKET_REFILL_PER_S, CLOSE_BAD_FRAME,
  CLOSE_HELLO_TIMEOUT, CLOSE_RATE, HELLO_DEADLINE_MS, MAX_FRAME, MAX_SOCKETS,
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

/**
 * The Worker's clock, read by a clock probe from a seated socket: the time the
 * Worker received the probe. The Worker handles one room's messages one at a
 * time, so a probe answered before a message is sent was read before that
 * message was handled, and a probe sent after something arrived was read after
 * the message that sent it was handled. The probe costs `s` one message.
 */
async function workerNow(s: Sock, probe: number): Promise<number> {
  s.ws.send(JSON.stringify({ t: 'stateless', payload: JSON.stringify({ type: 'clock-ping', id: probe }) }));
  const pongOf = (f: Frame) =>
    f.t === 'stateless' ? (JSON.parse(String(f.payload)) as { id?: unknown; serverRecvTs?: unknown }) : null;
  const pong = pongOf(await s.next((f) => pongOf(f)?.id === probe));
  if (typeof pong?.serverRecvTs !== 'number') throw new Error(`clock probe ${probe} came back without a time`);
  return pong.serverRecvTs;
}

/** A clock probe answered: the plainest proof a socket is still being served. */
async function stillServed(s: Sock, probe: number): Promise<void> {
  await workerNow(s, probe);
}

/** What an allowance refilling at `perSecond` can gain in `ms` of the Worker's clock. */
const refill = (ms: number, perSecond: number) => (ms * perSecond) / 1000;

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

    // Every roster from the joins came before the control's messages, so a
    // roster after this point is the one that drops the flooder.
    const sinceFlood = target.frames.length;
    // However long the flooder sat idle, its allowance is at most full now.
    const from = await workerNow(target, 4);
    const SENT = 5_000;
    for (let i = 0; i < SENT; i++) flooder.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `f${i}` }));

    // The target hears the roster lose the flooder. The message that cut it
    // off sent that roster, and every frame it forwarded went before it,
    // because the service handles one socket's frames in order.
    await target.next((f) => target.frames.indexOf(f) >= sinceFlood && f.t === 'roster' && Array.isArray(f.peers)
      && !f.peers.some((p: { id: string }) => p.id === flooder.id));
    const to = await workerNow(target, 5);
    expect((await flooder.closed).code).toBe(CLOSE_RATE);
    const forwarded = target.frames.filter((f) => f.t === 'signal' && f.from === flooder.id).length;
    // All of the burst the hello left, and no more than a full allowance plus
    // what it could refill while the flood was being handled.
    const refilled = refill(to - from, BUCKET_REFILL_PER_S);
    expect(forwarded, 'the flooder got its whole allowance through').toBeGreaterThanOrEqual(BUCKET_CAPACITY - 1);
    expect(
      forwarded,
      `a full allowance of ${BUCKET_CAPACITY} plus at most ${refilled} refilled in ${to - from} ms of the Worker's clock`,
    ).toBeLessThanOrEqual(BUCKET_CAPACITY + refilled);
    expect(polite.ws.readyState).toBe(WebSocket.OPEN);
  });

  test('reconnecting does not refill the allowance, and a room hammered with connections refuses them', async () => {
    const room = roomId('churn');
    const target = await seat(room, 1);

    // Same tab, new socket, same seat: spend most of the burst, reconnect,
    // and the rest is all that is left, plus what refilled since the seat's
    // first message. The clock is read before that message.
    const from = await workerNow(target, 5);
    const first = await seat(room, 2);
    const SPEND = BUCKET_CAPACITY - 100;
    for (let i = 0; i < SPEND; i++) first.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `a${i}` }));
    await target.next((f) => f.t === 'signal' && f.data === `a${SPEND - 1}`);
    const second = await seat(room, 2);
    // More than even a full allowance, so a seat that reconnecting refilled
    // is cut off too, and the count below tells the two apart.
    for (let i = 0; i < 2 * BUCKET_CAPACITY; i++) second.ws.send(JSON.stringify({ t: 'signal', to: target.id, data: `b${i}` }));
    // The roster that drops the seat (the only one of a single peer) is sent
    // by the message that cut it off.
    await target.next((f) => f.t === 'roster' && Array.isArray(f.peers) && f.peers.length === 1);
    const to = await workerNow(target, 6);
    expect((await second.closed).code).toBe(CLOSE_RATE);
    const afterReconnect = target.frames.filter((f) => f.t === 'signal' && String(f.data).startsWith('b')).length;
    const left = BUCKET_CAPACITY - 1 - SPEND; // the first socket's hello took one
    const refilled = refill(to - from, BUCKET_REFILL_PER_S);
    // A reconnect that refilled would let at least BUCKET_CAPACITY - 1 through.
    // That breaks the bound below only while the refill alone stays under SPEND.
    expect(
      refilled,
      `${to - from} ms of the Worker's clock could refill ${refilled} of the ${SPEND} spent, so this run cannot tell a reconnect that refills`,
    ).toBeLessThan(SPEND);
    expect(afterReconnect, 'the new socket kept what the seat had left').toBeGreaterThanOrEqual(left);
    expect(
      afterReconnect,
      `the ${left} left plus at most ${refilled} refilled in ${to - from} ms of the Worker's clock; a refilled seat lets ${BUCKET_CAPACITY - 1} or more through`,
    ).toBeLessThanOrEqual(left + refilled);

    // Open and drop connections as fast as possible until the room says no.
    // However long the room was quiet, its allowance is at most a full burst
    // now, so it takes that many plus what it could refill meanwhile.
    const churnFrom = await workerNow(target, 7);
    let accepted = 0;
    let refused = false;
    while (!refused && accepted < 4 * ACCEPT_BURST) {
      const s = connect(room);
      if (await s.opened) { accepted++; s.ws.close(); } else refused = true;
    }
    const churnTo = await workerNow(target, 8);
    const reopened = refill(churnTo - churnFrom, ACCEPT_PER_S);
    expect(
      accepted,
      `a burst of ${ACCEPT_BURST} plus at most ${reopened} refilled in ${churnTo - churnFrom} ms of the Worker's clock`,
    ).toBeLessThanOrEqual(ACCEPT_BURST + reopened);
    expect(refused, `the room took all ${accepted} connections`).toBe(true);
    // A different room, at the same moment, is untouched.
    await seat(roomId('churn-other'), 3);
    // And this one recovers at its refill rate, with its member still served.
    await expect
      .poll(async () => connect(room).opened, { timeout: (5 / ACCEPT_PER_S) * 1000 + 5_000 })
      .toBe(true);
    await stillServed(target, 9);
  });
});
