// Shape tests for the server routes: the health probe, the shared-rack route,
// and the routes that are GONE. They run in @smoke so a live deploy is checked
// too.
//
// The file is still called auth-routes because the skipped-test ledger and the
// smoke lane know it by that name. There is no auth any more: the login
// service, the /dashboard, /sign-in and /sign-up pages and the user-scoped API
// routes were removed in v1.5.2 (owner direction 2026-12-19). The last block
// asserts they stay gone.

import { test, expect } from '@playwright/test';

/**
 * True when this run targets a DEPLOYED tier (the live smoke) rather than a
 * local dev/preview server.
 *
 * Why it's needed: the CI e2e lane sets DATABASE_URL to a LOCAL Postgres
 * service container, but `$lib/server/db.ts` always drives the Neon **HTTP**
 * driver — which cannot speak to a raw local Postgres socket. So on CI the
 * health probe legitimately reports the database as unreachable. Gating on a
 * live target keeps the assertion below out of the REQUIRED
 * `typecheck + unit + ART + E2E` lane entirely, where it would otherwise go
 * red for a reason that says nothing about the deploy.
 */
const IS_LIVE_TARGET = /^https?:\/\/(?!localhost|127\.0\.0\.1)/.test(
  process.env.E2E_BASE_URL ?? '',
);

test.describe('auth-route shape', () => {
  test('GET /api/health returns 200 and reports no login state @smoke', async ({ request }) => {
    const r = await request.get('/api/health');
    expect(r.status(), `health 200; got ${r.status()}`).toBe(200);
    const body = await r.json();
    expect(body.ok, 'health.ok').toBe(true);
    // The login fields are gone with the login service. Asserted as absences
    // so a deploy still serving the old build (which had them) fails here.
    expect(body, 'health no longer reports an auth field').not.toHaveProperty('auth');
    expect(body.env, 'health no longer reports login key flags').not.toHaveProperty('CLERK_SECRET_KEY');
    expect(body.env).not.toHaveProperty('PUBLIC_CLERK_PUBLISHABLE_KEY');
    // INVITE_SECRET presence + non-secret fingerprint (it was the
    // drift-detection input for the anon-handshake smoke, deleted with the
    // relay on 2026-12-21). Fingerprint is null when unset; a
    // `len=.. sha256:..` string otherwise — never the value itself.
    expect(typeof body.env.INVITE_SECRET).toBe('boolean');
    expect(
      body.inviteSecretFingerprint === null ||
        /^len=\d+ sha256:[0-9a-f]{8}$/.test(body.inviteSecretFingerprint),
      `inviteSecretFingerprint must be null or a fingerprint string; got ${body.inviteSecretFingerprint}`,
    ).toBe(true);
  });

  test('GET /api/health surfaces observability fields (status/version/deps) @smoke', async ({
    request,
  }) => {
    const r = await request.get('/api/health');
    expect(r.status(), `health 200; got ${r.status()}`).toBe(200);
    const body = await r.json();
    // `status` reflects relay + DB reachability; ALL THREE are valid in a smoke
    // env — the relay may be unreachable from the test runner (degraded), and a
    // DB-less/unreachable-DB runner is honestly 'down'. Assert the contract
    // shape (a known verdict), not a specific health outcome.
    expect(['healthy', 'degraded', 'down'], `status; got ${body.status}`).toContain(body.status);
    expect(typeof body.version, 'version is a string').toBe('string');
    // deps.hocuspocus is the cross-tier relay probe.
    expect(body.deps?.hocuspocus, 'deps.hocuspocus present').toBeTruthy();
    expect(typeof body.deps.hocuspocus.ok, 'deps.hocuspocus.ok is boolean').toBe('boolean');
    // deps.signal is the WebRTC rendezvous probe (what shared racks depend on now).
    expect(typeof body.deps?.signal?.ok, 'deps.signal.ok is boolean').toBe('boolean');
    // deps.database is PRESENT but NOT PROBED on the shallow default — the DB
    // read is opt-in (`?deep=1`) because this endpoint is polled every 3
    // minutes and a query on that path kept Neon awake 24/7 (99.8% of the
    // bill; the 2026-07-29 HTTP 402 outage). Assert the shallow contract
    // explicitly, so a regression that silently re-adds the query is visible
    // here rather than only on the invoice.
    expect(body.deps?.database, 'deps.database present').toBeTruthy();
    expect(body.deps.database.probed, 'shallow /api/health must NOT probe the DB').toBe(false);
    expect(body.deps.database.ok, 'unprobed reports ok=null, not a boolean verdict').toBeNull();
    expect(body.db, 'db field says unprobed on the shallow path').toBe('unprobed');
    // …and an unprobed DB must never be reported as an outage.
    expect(body.status, 'shallow must not report down from an unprobed DB').not.toBe('down');
  });

  // The DEEP probe: same endpoint, `?deep=1`, actually reads the database.
  // This is the contract the live-smoke script depends on every 10 minutes.
  test('GET /api/health?deep=1 runs the REAL DB read @smoke', async ({ request }) => {
    const r = await request.get('/api/health?deep=1');
    expect(r.status(), `health 200; got ${r.status()}`).toBe(200);
    const body = await r.json();
    expect(body.deps?.database, 'deps.database present').toBeTruthy();
    expect(body.deps.database.probed, 'deep must actually probe').toBe(true);
    expect(typeof body.deps.database.ok, 'deps.database.ok is boolean when probed').toBe('boolean');
    if (body.deps.database.ok) {
      expect(['current', 'mode-missing'], `db schema; got ${body.deps.database.schema}`).toContain(
        body.deps.database.schema,
      );
    }
  });

  // A DEPLOYED tier that HAS a database configured must be able to REACH it.
  //
  // Why this exists: `/r/[id]` used to answer an unreachable database with an
  // opaque 500, so the "must not 500" specs below doubled as the outage alarm.
  // Now that the loader correctly degrades to a 503 (see
  // $lib/server/db-availability), those specs would go GREEN during a total
  // database outage — the deploy gate would have stopped reporting the very
  // condition that took every rackspace URL down on 2026-07-28 (Neon compute
  // quota exhausted → HTTP 402 on autotest, dev AND prod for ~24h).
  //
  // So the outage assertion moves here, where it belongs: it names the real
  // condition instead of inferring it from a crash.
  //
  // Scope notes:
  //   • LIVE targets only — see IS_LIVE_TARGET above (CI's local Postgres is
  //     unreachable over the Neon HTTP driver by construction).
  //   • `db: 'missing'` (no DATABASE_URL — prod before launch, a DB-less
  //     preview) is exempt: an absent database is a valid configuration, an
  //     unreachable one is not.
  // ── The DB-reachability smoke that stood here was retired 2026-12-18. ──
  //
  // It asserted that a deployed tier could reach its Neon database, on the
  // grounds that "every rackspace URL on this tier is degraded (503)" when it
  // could not. That stopped being true the day shared racks went peer-to-peer:
  // /r/<room> has no server load and reads no database (owner direction
  // 2026-12-18 — no login, no relay). Login and the dashboard are unsupported
  // and vestigial, and the Neon credentials were shut down with them, so the
  // assertion was failing on every deploy for a dependency nothing supported
  // uses. What shared racks DO depend on is asserted below instead.
  test('deployed tier can REACH its rendezvous service @smoke', async ({ request }) => {
    test.skip(!IS_LIVE_TARGET, 'live-deploy only (E2E_BASE_URL must be a remote host)');
    const body = await (await request.get('/api/health')).json();
    expect(
      body.deps.signal.ok,
      `Deployed tier cannot reach its WebRTC rendezvous service — nobody can ` +
        `join a shared rack on this tier. Check that the packages/signal Worker ` +
        `for this tier is deployed and that the build's VITE_SIGNAL_URL points ` +
        `at it. Probe error: ${body.deps.signal.error ?? 'none reported'}`,
    ).toBe(true);
  });

  test('responses carry an x-request-id correlation header @smoke', async ({ request }) => {
    const r = await request.get('/api/health');
    const id = r.headers()['x-request-id'];
    expect(id, 'x-request-id header present').toBeTruthy();
    expect(id.length, `x-request-id length >= 16; got "${id}"`).toBeGreaterThanOrEqual(16);
  });

  test('GET /r/<id> on a fake id is never a 500 @smoke', async ({ request }) => {
    const r = await request.get('/r/not-a-real-rackspace', { maxRedirects: 0 });
    expect(r.status(), `/r/[id] must not 500; got ${r.status()}`).not.toBe(500);
  });

  test('GET /r/<id>?invite=<bad> on a fake id is never a 500 @smoke', async ({ request }) => {
    // Anon-via-invite (PR B-c) takes a separate code path through the route
    // loader (HMAC verify + early return). Make sure it doesn't 500 either.
    const r = await request.get('/r/not-a-real-rackspace?invite=0000000000000000', {
      maxRedirects: 0,
    });
    expect(
      r.status(),
      `/r/[id]?invite=<bad> must not 500; got ${r.status()}`,
    ).not.toBe(500);
  });

  // The login pages and the routes that only worked for a signed-in user are
  // removed. Each must answer 404: not a page, not a redirect to a sign-in
  // page, and not a 5xx from a handler that is half there. maxRedirects:0 so a
  // redirect is seen as a redirect instead of being followed to a 200.
  for (const path of ['/dashboard', '/sign-in', '/sign-up', '/sign-in/sso-callback', '/api/rackspaces']) {
    test(`GET ${path} is gone (404) @smoke`, async ({ request }) => {
      const r = await request.get(path, { maxRedirects: 0 });
      expect(r.status(), `${path} should not exist any more; got ${r.status()}`).toBe(404);
    });
  }

  test('POST /api/feedback and POST /api/rackspaces are gone @smoke', async ({ request }) => {
    for (const path of ['/api/feedback', '/api/rackspaces']) {
      const r = await request.post(path, { data: {}, maxRedirects: 0 });
      // No handler at all. SvelteKit answers a missing route with 404 (and a
      // cross-site form post with 403 before routing; this is a same-origin
      // JSON post, so 404 is the only acceptable answer).
      expect(r.status(), `POST ${path} should not exist any more; got ${r.status()}`).toBe(404);
    }
  });

  // Control for the block above: a route that DOES exist answers 200 through
  // the same client, so "404" is this app saying "no such route" and not the
  // test pointing at the wrong server.
  test('control: a route that exists still answers 200 @smoke', async ({ request }) => {
    const r = await request.get('/docs', { maxRedirects: 0 });
    expect(r.status(), `/docs; got ${r.status()}`).toBe(200);
  });
});
