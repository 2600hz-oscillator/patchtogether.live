// The rendezvous service, spoken to directly over raw WebSockets.
//
// This is the REAL Worker (packages/signal, run by wrangler in its local
// runtime — the same code that deploys), not the pure seat functions its unit
// tests cover. Sockets are cheap, so this is where the bounds and the orderings
// that would take seventeen browser tabs are pinned.
//
// What this cannot see: Cloudflare's production runtime. Hibernation, eviction
// and cross-colo behaviour only exist there.

import { test, expect, type Page } from '@playwright/test';

const SIGNAL = 'ws://localhost:1236';
const AUTH_A = 'a'.repeat(64);
const AUTH_B = 'b'.repeat(64);

/** Install a tiny client in the page: open(name, room, auth, opts) / close(name) / state(name). */
async function install(page: Page): Promise<void> {
  await page.goto('/favicon.ico').catch(() => {});
  await page.evaluate((base) => {
    interface Client { ws: WebSocket; msgs: Array<Record<string, unknown>>; closed: boolean; id: string }
    const clients = new Map<string, Client>();
    const w = window as unknown as Record<string, unknown>;
    w.sigOpen = (name: string, room: string, auth: string, opts: { id?: string; secret?: string; v?: number } = {}) =>
      new Promise<Record<string, unknown>>((resolve, reject) => {
        const id = opts.id ?? `peer-${name}-${Math.random().toString(36).slice(2, 10)}`;
        const ws = new WebSocket(`${base}/room/${room}`);
        const c: Client = { ws, msgs: [], closed: false, id };
        clients.set(name, c);
        ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', v: opts.v ?? 1, id, secret: opts.secret ?? `secret-${id}`, auth }));
        ws.onmessage = (ev) => {
          const m = JSON.parse(ev.data as string);
          c.msgs.push(m);
          if (m.t === 'welcome' || m.t === 'reject') resolve({ ...m, id });
        };
        ws.onclose = () => { c.closed = true; };
        ws.onerror = () => reject(new Error('socket error'));
      });
    w.sigClose = (name: string) => clients.get(name)?.ws.close();
    w.sigSend = (name: string, msg: unknown) => clients.get(name)?.ws.send(JSON.stringify(msg));
    w.sigMsgs = (name: string) => clients.get(name)?.msgs ?? [];
    w.sigId = (name: string) => clients.get(name)?.id;
    /** Role this client holds per the LAST roster/welcome it received. */
    w.sigRole = (name: string) => {
      const c = clients.get(name);
      if (!c) return null;
      for (let i = c.msgs.length - 1; i >= 0; i--) {
        const m = c.msgs[i] as { t: string; peers?: Array<{ id: string; role: string }> };
        if (m.peers) return m.peers.find((p) => p.id === c.id)?.role ?? null;
      }
      return null;
    };
  }, SIGNAL);
}

type Hello = { t: string; reason?: string; you?: { role: string; seq: number }; peers?: Array<{ id: string; role: string; seq: number }> };
const sig = {
  open: (page: Page, name: string, room: string, auth = AUTH_A, opts: Record<string, unknown> = {}) =>
    page.evaluate(([n, r, a, o]) => (window as unknown as { sigOpen: (...x: unknown[]) => Promise<Hello> }).sigOpen(n, r, a, o),
      [name, room, auth, opts] as const),
  close: (page: Page, name: string) =>
    page.evaluate((n) => (window as unknown as { sigClose: (n: string) => void }).sigClose(n), name),
  role: (page: Page, name: string) =>
    page.evaluate((n) => (window as unknown as { sigRole: (n: string) => string | null }).sigRole(n), name),
  msgs: (page: Page, name: string) =>
    page.evaluate((n) => (window as unknown as { sigMsgs: (n: string) => Array<Record<string, unknown>> }).sigMsgs(n), name),
  send: (page: Page, name: string, msg: unknown) =>
    page.evaluate(([n, m]) => (window as unknown as { sigSend: (n: string, m: unknown) => void }).sigSend(n, m), [name, msg] as const),
  id: (page: Page, name: string) =>
    page.evaluate((n) => (window as unknown as { sigId: (n: string) => string }).sigId(n), name),
};

const room = (tag: string) => `sig-${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

test.describe('@collab rendezvous service', () => {
  test.beforeEach(async ({ page }) => { await install(page); });

  test('four collaborators, twelve observers, and the seventeenth is refused', async ({ page }) => {
    const r = room('bound');
    for (let i = 0; i < 16; i++) {
      const hello = await sig.open(page, `p${i}`, r);
      expect(hello.t, `peer ${i}`).toBe('welcome');
      expect(hello.you!.role, `peer ${i}`).toBe(i < 4 ? 'collaborator' : 'observer');
    }
    const refused = await sig.open(page, 'p16', r);
    expect(refused).toMatchObject({ t: 'reject', reason: 'room-full' });
  });

  test('seats are filled strictly in join order as collaborators leave', async ({ page }) => {
    const r = room('order');
    for (let i = 0; i < 7; i++) await sig.open(page, `p${i}`, r);
    // p4, p5, p6 wait. Two collaborators leave, one at a time.
    await sig.close(page, 'p1');
    await expect.poll(() => sig.role(page, 'p4')).toBe('collaborator');
    expect(await sig.role(page, 'p5')).toBe('observer');
    await sig.close(page, 'p0');
    await expect.poll(() => sig.role(page, 'p5')).toBe('collaborator');
    expect(await sig.role(page, 'p6')).toBe('observer');
    // An observer leaving promotes nobody.
    await sig.open(page, 'p7', r);
    await sig.close(page, 'p6');
    await expect.poll(async () => (await sig.msgs(page, 'p7')).at(-1)).toMatchObject({ t: 'roster' });
    expect(await sig.role(page, 'p7')).toBe('observer');
  });

  test('a different key hash is refused while the room is occupied, accepted once it is empty', async ({ page }) => {
    const r = room('auth');
    expect((await sig.open(page, 'owner', r, AUTH_A)).t).toBe('welcome');
    expect(await sig.open(page, 'stranger', r, AUTH_B)).toMatchObject({ t: 'reject', reason: 'unauthorized' });
    // The stranger was never seated, so the owner's roster never grew.
    expect((await sig.msgs(page, 'owner')).filter((m) => m.t === 'roster')).toHaveLength(0);

    await sig.close(page, 'owner');
    // Barrier: a same-key peer joining finds itself alone ⇒ the room emptied.
    await expect.poll(async () => {
      const h = await sig.open(page, `probe-${Math.random()}`.replace('.', ''), r, AUTH_B);
      return h.t === 'welcome' ? h.peers!.length : -1;
    }).toBe(1);
  });

  test('handshakes go only to the named peer, stamped with the true sender', async ({ page }) => {
    const r = room('route');
    await sig.open(page, 'a', r);
    await sig.open(page, 'b', r);
    await sig.open(page, 'c', r);
    const [aId, bId] = [await sig.id(page, 'a'), await sig.id(page, 'b')];
    // `from` in the request is ignored: the service stamps the real sender.
    await sig.send(page, 'a', { t: 'signal', to: bId, from: 'forged', data: 'sealed-blob' });
    await expect.poll(async () => (await sig.msgs(page, 'b')).find((m) => m.t === 'signal')).toEqual({ t: 'signal', from: aId, data: 'sealed-blob' });
    await sig.send(page, 'a', { t: 'stateless', payload: JSON.stringify({ type: 'clock-ping', id: 1 }) });
    await expect.poll(async () => (await sig.msgs(page, 'a')).some((m) => m.t === 'stateless')).toBe(true);
    expect((await sig.msgs(page, 'c')).some((m) => m.t === 'signal')).toBe(false);
  });

  test('the keepalive is answered by the runtime, so it does not wake the room', async ({ page }) => {
    // The room object's own code never sends a pong; only the auto-response
    // it arms on the first keepalive can. So every pong here is one the room
    // object was not woken for. (Negative control, 2026-12-20: against the
    // Worker before this change, no pong ever arrives.)
    const r = room('keepalive');
    await sig.open(page, 'a', r);
    const pongs = async () => (await sig.msgs(page, 'a')).filter((m) => m.t === 'pong').length;
    await expect.poll(async () => {
      await sig.send(page, 'a', { t: 'ping' });
      return pongs();
    }).toBeGreaterThan(0);
    const before = await pongs();
    for (let i = 0; i < 5; i++) await sig.send(page, 'a', { t: 'ping' });
    await expect.poll(pongs).toBe(before + 5);
    // The room still serves this socket as usual.
    await sig.send(page, 'a', { t: 'stateless', payload: JSON.stringify({ type: 'clock-ping', id: 7 }) });
    await expect.poll(async () => (await sig.msgs(page, 'a')).some((m) => m.t === 'stateless')).toBe(true);
  });

  test('a peer id cannot be taken over without its secret; with it, the seat is kept', async ({ page }) => {
    const r = room('resume');
    const first = await sig.open(page, 'tab', r, AUTH_A, { id: 'peer-resume-0001', secret: 'secret-resume-0001' });
    for (let i = 0; i < 4; i++) await sig.open(page, `x${i}`, r);
    expect(first.you!.role).toBe('collaborator');

    expect(await sig.open(page, 'thief', r, AUTH_A, { id: 'peer-resume-0001', secret: 'secret-guessed-0000' }))
      .toMatchObject({ t: 'reject', reason: 'id-taken' });

    // Same id + secret on a new socket (a network blip): same seat, same order,
    // and the waiting observer is NOT promoted past it.
    const again = await sig.open(page, 'tab2', r, AUTH_A, { id: 'peer-resume-0001', secret: 'secret-resume-0001' });
    expect(again).toMatchObject({ t: 'welcome', you: { role: 'collaborator', seq: first.you!.seq } });
    expect(await sig.role(page, 'x3')).toBe('observer');
  });

  test('malformed hellos are refused', async ({ page }) => {
    const r = room('bad');
    expect(await sig.open(page, 'v', r, AUTH_A, { v: 999 })).toMatchObject({ t: 'reject', reason: 'bad-version' });
    expect(await sig.open(page, 'a', r, 'not-a-hash')).toMatchObject({ t: 'reject', reason: 'bad-hello' });
    expect(await sig.open(page, 'i', r, AUTH_A, { id: 'x' })).toMatchObject({ t: 'reject', reason: 'bad-hello' });
  });
});
