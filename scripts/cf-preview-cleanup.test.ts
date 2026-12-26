// Unit coverage for the two CF Pages project scripts:
//   - cf-preview-cleanup.sh        — delete a closed PR's preview deployments
//   - cf-set-beta-gate.sh          — set BETA_GATE_PASS on a gated tier's scope
//
// The load-bearing logic in each is the CF API interaction:
//   * cleanup: LIST (paged, env=preview) → FILTER by
//     deployment_trigger.metadata.branch == pr-<N> → DELETE ?force=true,
//     tolerating per-deployment errors and "already gone".
//   * set-gate: PATCH deployment_configs.<scope>.env_vars.BETA_GATE_PASS as
//     a {type:"secret_text", value} object.
//
// We drive the real scripts against a MOCK CF API (a local http server) so the
// branch-filter + request shapes are asserted deterministically, with no live
// Cloudflare calls. CF_API_BASE points the scripts at the mock.

import { afterEach, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createServer, type Server, type IncomingMessage } from 'node:http';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { parse } from 'yaml';

const execFileAsync = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const CLEANUP = join(__dirname, 'cf-preview-cleanup.sh');
const SETGATE = join(__dirname, 'cf-set-beta-gate.sh');

type ReqLog = { method: string; url: string; body: string };

interface MockOpts {
  // deployments returned by GET list (single page); each has id + branch.
  deployments?: { id: string; branch: string }[];
  // ids whose DELETE should fail (simulate "already gone" / aliased).
  failDeleteIds?: Set<string>;
  // make the LIST call fail with success:false.
  listFails?: boolean;
  // make the PATCH call fail with success:false.
  patchFails?: boolean;
}

function startMock(opts: MockOpts): Promise<{ server: Server; base: string; reqs: ReqLog[] }> {
  const reqs: ReqLog[] = [];
  const server = createServer((req: IncomingMessage, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      reqs.push({ method: req.method ?? '', url: req.url ?? '', body });
      const send = (code: number, obj: unknown) => {
        res.writeHead(code, { 'content-type': 'application/json' });
        res.end(JSON.stringify(obj));
      };
      const url = req.url ?? '';

      // PATCH /accounts/x/pages/projects/<p>  → set preview env
      if (req.method === 'PATCH' && /\/pages\/projects\/[^/]+$/.test(url.split('?')[0])) {
        if (opts.patchFails) return send(200, { success: false, errors: [{ message: 'nope' }] });
        return send(200, { success: true, result: { name: 'p' } });
      }

      // GET …/deployments?env=preview&page=N → list
      if (req.method === 'GET' && url.includes('/deployments?')) {
        if (opts.listFails) return send(200, { success: false, errors: [{ message: 'denied' }] });
        const page = Number(new URL('http://x' + url).searchParams.get('page') ?? '1');
        // All deployments on page 1; empty thereafter (signals end of list).
        const result =
          page === 1
            ? (opts.deployments ?? []).map((d) => ({
                id: d.id,
                deployment_trigger: { metadata: { branch: d.branch } },
              }))
            : [];
        return send(200, { success: true, result });
      }

      // DELETE …/deployments/<id>?force=true
      const delMatch = url.match(/\/deployments\/([^/?]+)\?force=true/);
      if (req.method === 'DELETE' && delMatch) {
        const id = delMatch[1];
        if (opts.failDeleteIds?.has(id)) {
          return send(200, { success: false, errors: [{ message: 'already gone' }] });
        }
        return send(200, { success: true, result: null });
      }

      send(404, { success: false, errors: [{ message: 'unexpected route ' + url }] });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, base: `http://127.0.0.1:${port}`, reqs });
    });
  });
}

// Run the script ASYNCHRONOUSLY (not execFileSync): the mock CF API runs in
// THIS process, so a synchronous spawn would block the event loop and curl
// would never get a response (deadlock).
async function run(
  script: string,
  args: string[],
  env: Record<string, string>,
): Promise<{ status: number; stdout: string; stderr: string }> {
  try {
    const { stdout, stderr } = await execFileAsync('bash', [script, ...args], {
      env: { ...process.env, ...env },
      encoding: 'utf8',
    });
    return { status: 0, stdout, stderr };
  } catch (e) {
    const err = e as { code?: number; stdout?: string | Buffer; stderr?: string | Buffer };
    return { status: err.code ?? 1, stdout: String(err.stdout ?? ''), stderr: String(err.stderr ?? '') };
  }
}

let mock: Awaited<ReturnType<typeof startMock>> | undefined;
afterEach(() => {
  mock?.server.close();
  mock = undefined;
});

/** An obvious fake: no real gate password belongs in this repo. */
const FAKE_PASS = 'not-a-real-password';

const CREDS = { CLOUDFLARE_API_TOKEN: 'tok', CLOUDFLARE_ACCOUNT_ID: 'acct' };

describe('cf-preview-cleanup.sh', () => {
  it('deletes ONLY deployments whose branch matches the target pr-<N>', async () => {
    mock = await startMock({
      deployments: [
        { id: 'a1', branch: 'pr-786' },
        { id: 'b2', branch: 'pr-999' }, // different PR — must NOT be deleted
        { id: 'c3', branch: 'pr-786' },
        { id: 'd4', branch: 'main' }, // production branch — must NOT be deleted
      ],
    });
    const r = await run(CLEANUP, ['pr-786'], { ...CREDS, CF_API_BASE: mock.base });
    expect(r.status).toBe(0);

    const deletes = mock.reqs.filter((q) => q.method === 'DELETE');
    const deletedIds = deletes.map((q) => q.url.match(/\/deployments\/([^/?]+)/)?.[1]).sort();
    expect(deletedIds).toEqual(['a1', 'c3']);
    // Every delete uses force=true.
    expect(deletes.every((q) => q.url.includes('force=true'))).toBe(true);
    // Lists the PREVIEW scope.
    expect(mock.reqs.some((q) => q.method === 'GET' && q.url.includes('env=preview'))).toBe(true);
  });

  it('is a no-op (exit 0) when no deployment matches the branch', async () => {
    mock = await startMock({ deployments: [{ id: 'x', branch: 'pr-1' }] });
    const r = await run(CLEANUP, ['pr-786'], { ...CREDS, CF_API_BASE: mock.base });
    expect(r.status).toBe(0);
    expect(mock.reqs.some((q) => q.method === 'DELETE')).toBe(false);
    expect(r.stdout).toMatch(/nothing to delete/i);
  });

  it('tolerates a per-deployment DELETE failure without going red', async () => {
    mock = await startMock({
      deployments: [
        { id: 'a1', branch: 'pr-5' },
        { id: 'a2', branch: 'pr-5' },
      ],
      failDeleteIds: new Set(['a1']),
    });
    const r = await run(CLEANUP, ['pr-5'], { ...CREDS, CF_API_BASE: mock.base });
    expect(r.status).toBe(0); // overall still succeeds
    expect(mock.reqs.filter((q) => q.method === 'DELETE').length).toBe(2);
    expect(r.stdout).toMatch(/could not delete a1/);
    expect(r.stdout).toMatch(/deleted a2/);
  });

  it('tolerates a LIST failure (warn + exit 0, no deletes)', async () => {
    mock = await startMock({ listFails: true });
    const r = await run(CLEANUP, ['pr-5'], { ...CREDS, CF_API_BASE: mock.base });
    expect(r.status).toBe(0);
    expect(mock.reqs.some((q) => q.method === 'DELETE')).toBe(false);
    expect(r.stdout).toMatch(/list deployments failed/i);
  });

  it('no-ops (exit 0) without creds, hitting NO API', async () => {
    mock = await startMock({ deployments: [{ id: 'a', branch: 'pr-5' }] });
    const r = await run(CLEANUP, ['pr-5'], { CF_API_BASE: mock.base }); // no token/acct
    expect(r.status).toBe(0);
    expect(mock.reqs.length).toBe(0);
  });

  it('exits 2 on a usage error (missing branch arg)', async () => {
    const r = await run(CLEANUP, [], { ...CREDS });
    expect(r.status).toBe(2);
  });
});

/** What a gate step gets besides its password. */
const GATE_ENV = { ...CREDS, BETA_GATE_USER: 'someone' };

describe('cf-set-beta-gate.sh, no arguments: the PR-preview target', () => {
  it('PATCHes BETA_GATE_PASS as a secret_text var on the preview scope', async () => {
    mock = await startMock({});
    const r = await run(SETGATE, [], { ...GATE_ENV, CF_API_BASE: mock.base, PREVIEW_BETA_GATE_PASS: FAKE_PASS });
    expect(r.status).toBe(0);
    const patch = mock.reqs.find((q) => q.method === 'PATCH');
    expect(patch).toBeDefined();
    const body = JSON.parse(patch!.body);
    expect(body.deployment_configs.preview.env_vars.BETA_GATE_PASS).toEqual({
      type: 'secret_text',
      value: FAKE_PASS,
    });
  });

  it('no-ops (exit 0, no PATCH) when PREVIEW_BETA_GATE_PASS is unset', async () => {
    mock = await startMock({});
    const r = await run(SETGATE, [], { ...GATE_ENV, CF_API_BASE: mock.base });
    expect(r.status).toBe(0);
    expect(mock.reqs.some((q) => q.method === 'PATCH')).toBe(false);
  });

  it('tolerates a PATCH failure (warn + exit 0) — the assert step is the gate', async () => {
    mock = await startMock({ patchFails: true });
    const r = await run(SETGATE, [], { ...GATE_ENV, CF_API_BASE: mock.base, PREVIEW_BETA_GATE_PASS: FAKE_PASS });
    expect(r.status).toBe(0);
    expect(r.stdout).toMatch(/could not PATCH preview env/i);
  });
});

/** Every target the script accepts: project, scope, source variable. */
const GATED_TARGETS = [
  ['patchtogether-live-autotest', 'preview', 'PREVIEW_BETA_GATE_PASS'],
  ['patchtogether-live-autotest', 'production', 'AUTOTEST_BETA_GATE_PASS'],
  ['patchtogether-live-dev', 'production', 'DEV_BETA_GATE_PASS'],
] as const;

/** All three passwords set, each different, so a mix-up shows in the body. */
const ALL_PASSES = Object.fromEntries(GATED_TARGETS.map(([, , v]) => [v, `${FAKE_PASS}-${v}`]));

describe('cf-set-beta-gate.sh <project> <scope> <source variable>', () => {
  for (const [project, scope, source] of GATED_TARGETS) {
    it(`${project} ${scope}: sets only that scope, from ${source}, and never prints it`, async () => {
      mock = await startMock({});
      const r = await run(SETGATE, [project, scope, source], { ...GATE_ENV, ...ALL_PASSES, CF_API_BASE: mock.base });
      expect(r.status).toBe(0);
      expect(mock.reqs.map((q) => `${q.method} ${q.url}`)).toEqual([
        `PATCH /accounts/acct/pages/projects/${project}`,
      ]);
      // The WHOLE body: nothing else in the project is touched.
      expect(JSON.parse(mock.reqs[0]!.body)).toEqual({
        deployment_configs: {
          [scope]: {
            env_vars: {
              BETA_GATE_PASS: { type: 'secret_text', value: ALL_PASSES[source] },
              BETA_GATE_USER: { type: 'secret_text', value: 'someone' },
            },
          },
        },
      });
      expect(r.stdout + r.stderr).not.toContain(FAKE_PASS);
    });

    it(`${project} ${scope}: sets nothing, the username included (exit 0, no PATCH), when ${source} is unset`, async () => {
      mock = await startMock({});
      const r = await run(SETGATE, [project, scope, source], { ...GATE_ENV, ...ALL_PASSES, [source]: '', CF_API_BASE: mock.base });
      expect(r.status).toBe(0);
      expect(mock.reqs).toEqual([]);
      expect(r.stdout).toContain(source);
    });

    it(`${project} ${scope}: tolerates a PATCH failure without printing the value`, async () => {
      mock = await startMock({ patchFails: true });
      const r = await run(SETGATE, [project, scope, source], { ...GATE_ENV, ...ALL_PASSES, CF_API_BASE: mock.base });
      expect(r.status).toBe(0);
      expect(r.stdout).toMatch(/could not PATCH/);
      expect(r.stdout + r.stderr).not.toContain(FAKE_PASS);
    });
  }

  it('refuses a password with no username: exit 2, no API call', async () => {
    mock = await startMock({});
    const r = await run(SETGATE, [...GATED_TARGETS[1]], { ...CREDS, ...ALL_PASSES, BETA_GATE_USER: '', CF_API_BASE: mock.base });
    expect(r.status).toBe(2);
    expect(mock.reqs).toEqual([]);
    expect(r.stdout + r.stderr).not.toContain(FAKE_PASS);
  });

  const REFUSED: Array<[string, string[]]> = [
    ...['preview', 'production'].flatMap((scope) =>
      GATED_TARGETS.map(([, , v]): [string, string[]] => [`the prod project, ${scope}, ${v}`, ['patchtogether-live', scope, v]])),
    ['the prod project behind a path', ['patchtogether-live-dev/../patchtogether-live', 'production', 'DEV_BETA_GATE_PASS']],
    ['a glob', ['patchtogether-live*', 'production', 'DEV_BETA_GATE_PASS']],
    ["another tier's password", ['patchtogether-live-dev', 'production', 'AUTOTEST_BETA_GATE_PASS']],
    ['an unknown scope', ['patchtogether-live-dev', 'staging', 'DEV_BETA_GATE_PASS']],
    ['a variable that is not a gate password', ['patchtogether-live-dev', 'production', 'CLOUDFLARE_API_TOKEN']],
    ['a missing argument', ['patchtogether-live-dev', 'production']],
  ];
  for (const [name, args] of REFUSED) {
    it(`refuses ${name}: exit 2, no API call`, async () => {
      mock = await startMock({});
      const r = await run(SETGATE, args, { ...GATE_ENV, ...ALL_PASSES, CF_API_BASE: mock.base });
      expect(r.status).toBe(2);
      expect(mock.reqs).toEqual([]);
    });
  }

  it('an environment variable cannot redirect it to the prod project', async () => {
    mock = await startMock({});
    const r = await run(SETGATE, [], { ...GATE_ENV, ...ALL_PASSES, CF_API_BASE: mock.base, CF_PAGES_PROJECT: 'patchtogether-live' });
    expect(r.status).toBe(0);
    expect(mock.reqs.map((q) => q.url)).toEqual(['/accounts/acct/pages/projects/patchtogether-live-autotest']);
  });
});

// Cannot see whether the secrets are set in GitHub, or which branch Cloudflare
// treats as each project's production branch. It only reads YAML.
describe('the deploy workflows set each gate from its own secret, before the deploy', () => {
  interface Step { run?: string; env?: Record<string, string>; with?: { command?: string } }
  const jobs = (file: string): Record<string, { steps?: Step[] }> =>
    parse(readFileSync(join(__dirname, '../.github/workflows', file), 'utf8')).jobs;
  const deploy = jobs('deploy.yml');
  const setsGate = (s: Step) => /cf-set-beta-gate/.test(s.run ?? '');

  for (const [job, [project, scope, source]] of [
    ['deploy-preview', GATED_TARGETS[0]],
    ['deploy-autotest', GATED_TARGETS[1]],
    ['deploy-dev', GATED_TARGETS[2]],
  ] as const) {
    it(`${job}: ${source} → ${project} ${scope}`, () => {
      const steps = deploy[job]!.steps!;
      const gateAt = steps.findIndex(setsGate);
      const deployAt = steps.findIndex((s) => s.with?.command?.includes(`--project-name=${project} `));
      expect(gateAt).toBeGreaterThanOrEqual(0);
      expect(deployAt, `a deploy to ${project} after the gate step`).toBeGreaterThan(gateAt);
      expect(steps[gateAt]!.run).toMatch(new RegExp(`cf-set-beta-gate\\.sh ${project} ${scope} ${source}$`));
      expect(steps[gateAt]!.env?.[source]).toBe(`\${{ secrets.${source} }}`);
    });
  }

  it('the username is set once, for the whole workflow, so the gate and the smoke job cannot differ', () => {
    const workflow = parse(readFileSync(join(__dirname, '../.github/workflows/deploy.yml'), 'utf8'));
    const found: string[] = [];
    const walk = (value: unknown, path: string): void => {
      if (!value || typeof value !== 'object') return;
      for (const [key, child] of Object.entries(value)) {
        if (key === 'BETA_GATE_USER') found.push(`${path}${key}=${child}`);
        walk(child, `${path}${key}.`);
      }
    };
    walk(workflow, '');
    expect(found).toEqual(['env.BETA_GATE_USER=alpha']);
    expect(workflow.jobs['smoke-live'].env.BETA_GATE_PASS).toBe('${{ secrets.AUTOTEST_BETA_GATE_PASS }}');
  });

  it('no other job sets a gate, the prod deploys included', () => {
    const found = ['deploy.yml', 'daily-prod-deploy.yml', 'deploy-video-branch.yml'].flatMap((file) =>
      Object.entries(jobs(file)).filter(([, j]) => j.steps?.some(setsGate)).map(([name]) => name));
    expect(found.sort()).toEqual(['deploy-autotest', 'deploy-dev', 'deploy-preview']);
  });
});
