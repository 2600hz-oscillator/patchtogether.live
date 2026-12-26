// Targeted tests for the beta-gate carve-out. Importing hooks.server.ts
// pulls in $env/dynamic/* which is a SvelteKit virtual module — vitest
// doesn't have it in its module graph by default. To keep this test
// hermetic we mock the env modules to an empty Record so the import
// doesn't throw at collect time.

import { describe, expect, it, vi } from 'vitest';

vi.mock('$env/dynamic/private', () => ({ env: {} }));
// PUBLIC_SENTRY_DSN is deliberately ABSENT here — this is the no-op gating
// case the whole Sentry wiring is built around (local/CI/prod-pre-DSN).
vi.mock('$env/dynamic/public', () => ({ env: {} }));
// Spy on the server-side Sentry module so we can assert it is NEVER touched
// when the DSN is unset. If the gate regressed, ensureSentryServer would be
// imported + called and this mock would record it.
const ensureSentryServer = vi.fn();
const captureServerError = vi.fn();
vi.mock('$lib/observability/sentry-server', () => ({
  ensureSentryServer,
  captureServerError,
}));

import { env as privateEnv } from '$env/dynamic/private';
import {
  accessLogShipTarget,
  betaGate,
  betaGateApplies,
  handleError,
  isBetaGateOpenHost,
  isBetaGatePublic,
} from './hooks.server';

describe('isBetaGatePublic', () => {
  it('exempts /api/health (uptime probe)', () => {
    expect(isBetaGatePublic('/api/health')).toBe(true);
  });

  it('exempts EXACTLY / (the public landing / front door), never the app under it', () => {
    // Finding C of the landing-page overhaul: the prerendered landing at `/`
    // must return 200 to anon/crawlers with the beta gate active, or the whole
    // "public front door" rationale for moving the canvas off `/` is defeated.
    expect(isBetaGatePublic('/')).toBe(true);
    // EXACT match only (BETA_GATE_PUBLIC_PATHS, not a prefix): the moved canvas
    // at /rack and everything else stay gated.
    expect(isBetaGatePublic('/rack')).toBe(false);
    expect(isBetaGatePublic('/rackspaces')).toBe(false);
  });

  it('exempts /docs and every /docs/* descendant', () => {
    expect(isBetaGatePublic('/docs')).toBe(true);
    expect(isBetaGatePublic('/docs/')).toBe(true);
    expect(isBetaGatePublic('/docs/modules')).toBe(true);
    expect(isBetaGatePublic('/docs/modules/kria')).toBe(true);
    expect(isBetaGatePublic('/docs/testing')).toBe(true);
    expect(isBetaGatePublic('/docs/deploy')).toBe(true);
  });

  it('does NOT exempt /docs-prefix-spoof or paths that merely start with the substring', () => {
    expect(isBetaGatePublic('/docss')).toBe(false);
    expect(isBetaGatePublic('/docs-foo')).toBe(false);
    expect(isBetaGatePublic('/api/docs')).toBe(false);
  });

  it('does NOT exempt other auth-touched paths', () => {
    expect(isBetaGatePublic('/rack')).toBe(false);
    expect(isBetaGatePublic('/media')).toBe(false); // media loader — gated like /rack
    expect(isBetaGatePublic('/dashboard')).toBe(false);
    expect(isBetaGatePublic('/sign-in')).toBe(false);
    expect(isBetaGatePublic('/r/abc123')).toBe(false);
    expect(isBetaGatePublic('/api/rackspaces')).toBe(false);
  });
});

describe('the live site is public; every other tier keeps its password', () => {
  const PASS = 'a-password-that-is-set';
  const applies = (href: string) => betaGateApplies(PASS, new URL(href));
  /** Paths the gate guards on a gated tier: the app, and the routes beside it. */
  const GATED_PATHS = ['/rack', '/r/abc123', '/media', '/present', '/dashboard', '/api/rackspaces'];

  it('asks for no password on patchtogether.live or www.patchtogether.live, on any path', () => {
    for (const host of ['patchtogether.live', 'www.patchtogether.live']) {
      expect(isBetaGateOpenHost(host)).toBe(true);
      for (const path of GATED_PATHS) {
        expect(applies(`https://${host}${path}`), `${host}${path}`).toBe(false);
      }
    }
    // A URL's hostname is already lower-case; the bare function is too.
    expect(isBetaGateOpenHost('WWW.PatchTogether.Live')).toBe(true);
  });

  it('still asks on dev, autotest, PR previews and the pages.dev addresses', () => {
    for (const host of [
      'dev.patchtogether.live',
      'autotest.patchtogether.live',
      'pr-2452.patchtogether-live-autotest.pages.dev',
      'patchtogether-live-dev.pages.dev',
      // The prod PROJECT's own pages.dev names are not the live site.
      'patchtogether-live.pages.dev',
      '1a2b3c4d.patchtogether-live.pages.dev',
    ]) {
      expect(isBetaGateOpenHost(host), host).toBe(false);
      for (const path of GATED_PATHS) {
        expect(applies(`https://${host}${path}`), `${host}${path}`).toBe(true);
      }
    }
  });

  it('is an exact match: a name that only contains or ends with the live name stays gated', () => {
    for (const host of [
      'patchtogether.live.example.com',
      'www.patchtogether.live.example.com',
      'notpatchtogether.live',
      'evil-patchtogether.live',
      'x.www.patchtogether.live',
      'localhost',
    ]) {
      expect(isBetaGateOpenHost(host), host).toBe(false);
      expect(applies(`https://${host}/rack`), host).toBe(true);
    }
  });

  it('leaves the public paths public on a gated tier, and asks for nothing where no password is set', () => {
    expect(applies('https://dev.patchtogether.live/')).toBe(false);
    expect(applies('https://dev.patchtogether.live/api/health')).toBe(false);
    expect(applies('https://dev.patchtogether.live/docs/modules')).toBe(false);
    // Called directly: `applies` defaults a missing password to a set one.
    for (const unset of [undefined, '']) {
      expect(betaGateApplies(unset, new URL('https://dev.patchtogether.live/rack'))).toBe(false);
      expect(betaGateApplies(unset, new URL('http://localhost:5173/rack'))).toBe(false);
    }
  });
});

describe('the gate handle itself, with a password set on the tier', () => {
  const PASS = 'a-password-that-is-set';
  /** Run the real handle for one request. `resolved` says whether the request
   *  got through to the app. */
  async function request(href: string, authorization?: string): Promise<{ status: number; resolved: boolean; challenge: string | null }> {
    const env = privateEnv as Record<string, string | undefined>;
    const before = env.BETA_GATE_PASS;
    env.BETA_GATE_PASS = PASS;
    try {
      let resolved = false;
      const url = new URL(href);
      const event = {
        url,
        request: new Request(href, authorization ? { headers: { authorization } } : undefined),
      } as unknown as Parameters<typeof betaGate>[0]['event'];
      const response = await betaGate({
        event,
        resolve: async () => {
          resolved = true;
          return new Response('the app', { status: 200 });
        },
      });
      return { status: response.status, resolved, challenge: response.headers.get('www-authenticate') };
    } finally {
      if (before === undefined) delete env.BETA_GATE_PASS;
      else env.BETA_GATE_PASS = before;
    }
  }

  it('serves the live site with no credentials at all', async () => {
    for (const host of ['patchtogether.live', 'www.patchtogether.live']) {
      const r = await request(`https://${host}/rack`);
      expect(r, host).toEqual({ status: 200, resolved: true, challenge: null });
    }
  });

  it('answers dev with a 401 and a browser prompt, and lets the right password in', async () => {
    const anon = await request('https://dev.patchtogether.live/rack');
    expect(anon.status).toBe(401);
    expect(anon.resolved).toBe(false);
    expect(anon.challenge).toMatch(/^Basic realm=/);

    const wrong = await request('https://dev.patchtogether.live/rack', 'Basic ' + btoa('alpha:not-the-password'));
    expect(wrong.status).toBe(401);
    expect(wrong.resolved).toBe(false);

    const right = await request('https://dev.patchtogether.live/rack', 'Basic ' + btoa(`alpha:${PASS}`));
    expect(right).toEqual({ status: 200, resolved: true, challenge: null });

    // The username counts too: the one used before 2026-12-26 is refused even
    // with the right password.
    const oldUser = await request('https://dev.patchtogether.live/rack', 'Basic ' + btoa(`beta:${PASS}`));
    expect(oldUser.status).toBe(401);
    expect(oldUser.resolved).toBe(false);
  });
});

describe('accessLogShipTarget — Better Stack ship gating', () => {
  it('is null (no-op) when the token OR host is unset — the default prod-pre-provisioning case', () => {
    expect(accessLogShipTarget(undefined, undefined)).toBeNull();
    expect(accessLogShipTarget('tok', undefined)).toBeNull();
    expect(accessLogShipTarget(undefined, 'sNNN.betterstackdata.com')).toBeNull();
    expect(accessLogShipTarget('', 'sNNN.betterstackdata.com')).toBeNull();
    expect(accessLogShipTarget('tok', '')).toBeNull();
  });

  it('returns the POST target when both are set (bare host → https URL)', () => {
    expect(accessLogShipTarget('tok', 's123.eu-fsn-3.betterstackdata.com')).toEqual({
      url: 'https://s123.eu-fsn-3.betterstackdata.com',
      token: 'tok',
    });
  });

  it('accepts a full-URL host verbatim (no double scheme)', () => {
    expect(accessLogShipTarget('tok', 'https://in.logs.betterstack.com')).toEqual({
      url: 'https://in.logs.betterstack.com',
      token: 'tok',
    });
  });
});

describe('handleError — Sentry gating', () => {
  it('is a total no-op when PUBLIC_SENTRY_DSN is unset (never touches the SDK)', async () => {
    const error = new Error('boom');
    const event = {
      locals: { requestId: 'req-123' },
    } as unknown as Parameters<typeof handleError>[0]['event'];

    const result = await handleError({
      error,
      event,
      status: 500,
      message: 'Internal Error',
    } as Parameters<typeof handleError>[0]);

    // Default-shaped message preserved (with the request id stitched in).
    expect(result).toEqual({ message: 'Internal Error', requestId: 'req-123' });
    // The DSN is unset → the Sentry server module must NEVER be invoked.
    expect(ensureSentryServer).not.toHaveBeenCalled();
    expect(captureServerError).not.toHaveBeenCalled();
  });

  it('returns the default message even without a request id', async () => {
    const result = await handleError({
      error: new Error('x'),
      event: { locals: {} } as unknown as Parameters<typeof handleError>[0]['event'],
      status: 500,
      message: 'Internal Error',
    } as Parameters<typeof handleError>[0]);
    expect(result).toEqual({ message: 'Internal Error' });
    expect(captureServerError).not.toHaveBeenCalled();
  });
});
