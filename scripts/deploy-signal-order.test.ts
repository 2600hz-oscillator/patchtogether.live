// The rendezvous Worker ships with the pages that depend on it.
//
// Every job that builds the web bundle must first deploy that tier's Worker
// (.github/scripts/deploy-signal.sh) and bake the URL it reports into the
// build. A bundle built without it falls back to ws://localhost:1236 — pages
// that load and look fine and on which nobody can ever join a shared rack.
//
// This replaces deploy-relay-order.test.ts, which pinned the same idea for the
// Fly relay (retired 2026-12-18): the service a page talks to is upgraded
// before the page.
//
// What this cannot see: whether CLOUDFLARE_API_TOKEN really has Workers
// permission, or anything else about Cloudflare. It reads YAML and runs the
// script against stubs.

import { mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

interface Step { id?: string; name?: string; run?: string; env?: Record<string, string> }
interface Job { if?: string; needs?: string[] | string; steps?: Step[] }
type Context = Record<string, unknown>;

const ROOT = resolve(import.meta.dirname, '..');
const WORKFLOWS = join(ROOT, '.github/workflows');
const read = (file: string) => readFileSync(join(WORKFLOWS, file), 'utf8');
const jobs = (file: string): Record<string, Job> => parse(read(file)).jobs;
const deploy = jobs('deploy.yml');
const daily = jobs('daily-prod-deploy.yml');
const video = jobs('deploy-video-branch.yml');

/** Every job that builds the web bundle, with the tier its Worker must be. */
const BUILDERS: Array<[string, Job, 'prod' | 'dev' | 'autotest']> = [
  ['deploy.yml deploy-prod', deploy['deploy-prod']!, 'prod'],
  ['deploy.yml deploy-preview', deploy['deploy-preview']!, 'autotest'],
  ['deploy.yml deploy-autotest', deploy['deploy-autotest']!, 'autotest'],
  ['deploy.yml deploy-dev', deploy['deploy-dev']!, 'dev'],
  ['daily-prod-deploy.yml deploy-web', daily['deploy-web']!, 'prod'],
  ['deploy-video-branch.yml', Object.values(video).find((j) => j.steps?.some((s) => s.env?.VITE_SIGNAL_URL))!, 'dev'],
];

const isBuild = (s: Step) => typeof s.run === 'string' && /\btask build\b/.test(s.run);

describe('the rendezvous Worker is deployed before the pages that use it', () => {
  it('the builder list is complete: no other job builds the web bundle', () => {
    const named = new Set(BUILDERS.map(([, job]) => job));
    for (const [file, set] of [['deploy.yml', deploy], ['daily-prod-deploy.yml', daily], ['deploy-video-branch.yml', video]] as const) {
      for (const [name, job] of Object.entries(set)) {
        if (job.steps?.some(isBuild)) expect(named.has(job), `${file} ${name} builds the web bundle but is not checked here`).toBe(true);
      }
    }
  });

  for (const [name, job, tier] of BUILDERS) {
    it(`${name}: deploys the ${tier} Worker, then builds with its URL`, () => {
      const steps = job.steps ?? [];
      const signalAt = steps.findIndex((s) => s.id === 'signal');
      const buildAt = steps.findIndex(isBuild);
      expect(signalAt, 'a step with id: signal').toBeGreaterThanOrEqual(0);
      expect(buildAt, 'a build step').toBeGreaterThan(signalAt);
      expect(steps[signalAt]!.run).toMatch(new RegExp(`deploy-signal\\.sh ${tier}$`));
      expect(steps[signalAt]!.env).toMatchObject({
        CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
        CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
      });
      expect(steps[buildAt]!.env?.VITE_SIGNAL_URL).toBe('${{ steps.signal.outputs.url }}');
      // A failed Worker deploy must stop the job, not be waved through.
      expect(steps[signalAt]).not.toHaveProperty('continue-on-error');
    });
  }

  it('no workflow still points a build at the retired relay or deploys to Fly', () => {
    for (const file of ['deploy.yml', 'daily-prod-deploy.yml', 'deploy-video-branch.yml']) {
      const text = read(file);
      expect(text, file).not.toMatch(/VITE_SERVER_WS_URL/);
      expect(text, file).not.toMatch(/flyctl/);
      expect(text, file).not.toMatch(/\.fly\.dev/);
    }
  });
});

// The gates the relay-order test also pinned and that still matter.
function allowed(job: Job, context: Context): boolean {
  const expression = job.if!.replace(/\b(?:needs|github|inputs)(?:\.[\w-]+)+/g, (path) => {
    const value = path.split('.').reduce<unknown>((value, key) =>
      value && typeof value === 'object' ? (value as Context)[key] : undefined, context);
    return JSON.stringify(value ?? '');
  });
  return Boolean(new Function('always', 'contains', 'return (' + expression + ');')(
    () => true, (value: string, part: string) => value.includes(part),
  ));
}

describe('what may trigger a deploy is unchanged by the relay retirement', () => {
  for (const tier of ['dev', 'autotest']) {
    const web = deploy['deploy-' + tier]!;
    it(`${tier}: a push to main deploys`, () => {
      expect(allowed(web, { github: { event_name: 'push', ref: 'refs/heads/main' }, needs: {} })).toBe(true);
    });
    for (const result of ['success', 'failure', 'cancelled', 'skipped']) {
      it(`${tier}: a manual deploy needs exact-commit CI — verify-ci ${result}`, () => {
        expect(allowed(web, {
          github: { event_name: 'workflow_dispatch', event: { inputs: { target: tier } } },
          needs: { 'verify-ci': { result } },
        })).toBe(result === 'success');
      });
    }
    it(`${tier}: a manual deploy aimed at another tier does not deploy this one`, () => {
      expect(allowed(web, {
        github: { event_name: 'workflow_dispatch', event: { inputs: { target: 'prod' } } },
        needs: { 'verify-ci': { result: 'success' } },
      })).toBe(false);
    });
  }

  for (const bumped of ['true', 'false']) {
    it(`prod: a push to main deploys only on a version bump (bumped=${bumped})`, () => {
      expect(allowed(deploy['deploy-prod']!, {
        github: { event_name: 'push', ref: 'refs/heads/main' },
        needs: { 'detect-version-bump': { outputs: { bumped } } },
      })).toBe(bumped === 'true');
    });
  }

  for (const dryRun of [true, false]) {
    for (const changed of ['true', 'false']) {
      it(`nightly: dry run ${dryRun}, changed ${changed}`, () => {
        expect(allowed(daily['deploy-web']!, {
          inputs: { dry_run: dryRun },
          needs: { 'find-green': { outputs: { found: 'true', changed } } },
        })).toBe(!dryRun && changed === 'true');
      });
    }
  }

  it('nightly records the release only after the web deploy', () => {
    expect(daily.record!.needs).toContain('deploy-web');
  });
});

describe('deploy-signal.sh refuses a partial deploy', () => {
  const SCRIPT = join(ROOT, '.github/scripts/deploy-signal.sh');

  /** Run the script with `npx`, `curl` and `sleep` replaced by stubs. */
  function run(tier: string, npx: string, curl: string) {
    const bin = mkdtempSync(join(tmpdir(), 'signal-deploy-'));
    const out = join(bin, 'github-output');
    writeFileSync(out, '');
    for (const [name, body] of [['npx', npx], ['curl', curl], ['sleep', 'exit 0']] as const) {
      writeFileSync(join(bin, name), `#!/usr/bin/env bash\n${body}\n`);
      chmodSync(join(bin, name), 0o755);
    }
    const r = spawnSync('bash', [SCRIPT, tier], {
      env: { PATH: `${bin}:${process.env.PATH}`, GITHUB_OUTPUT: out }, encoding: 'utf8',
    });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, output: existsSync(out) ? readFileSync(out, 'utf8') : '' };
  }

  const DEPLOYED = 'echo "Deployed patchtogether-signal-dev triggers"; echo "  https://patchtogether-signal-dev.example.workers.dev"';
  const HEALTHY = `echo '{"ok":true,"service":"signal","protocol":1}'`;

  it('reports the wss URL when the Worker deploys and answers', () => {
    const r = run('dev', DEPLOYED, HEALTHY);
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout.trim()).toBe('wss://patchtogether-signal-dev.example.workers.dev');
    expect(r.output).toBe('url=wss://patchtogether-signal-dev.example.workers.dev\n');
  });

  // The second message is verbatim what Cloudflare returned for a Pages-only
  // token on PR #2450's first preview deploy (2026-12-18).
  for (const message of ['Authentication error [code: 10000]', 'No access to the specified resource.']) {
    it(`fails, with no URL, and names the token when wrangler says: ${message}`, () => {
      const r = run('dev', `echo "${message}"; exit 1`, HEALTHY);
      expect(r.status).toBe(1);
      expect(r.output).toBe('');
      expect(r.stderr).toMatch(/Workers Scripts: Edit/);
    });
  }

  it('fails, with no URL, on any other wrangler failure without blaming the token', () => {
    const r = run('dev', 'echo "Your Worker failed validation"; exit 1', HEALTHY);
    expect(r.status).toBe(1);
    expect(r.output).toBe('');
    expect(r.stderr).not.toMatch(/Workers Scripts: Edit/);
  });

  it('fails, with no URL, when the deployed Worker does not answer as the service', () => {
    const r = run('dev', DEPLOYED, 'echo "<html>not it</html>"');
    expect(r.status).toBe(1);
    expect(r.output).toBe('');
  });

  it('fails when wrangler prints no workers.dev URL', () => {
    const r = run('dev', 'echo "Deployed, but to a custom route only"', HEALTHY);
    expect(r.status).toBe(1);
    expect(r.output).toBe('');
  });

  it('rejects an unknown tier before running anything', () => {
    const r = run('staging', 'echo unexpected-deploy', HEALTHY);
    expect(r.status).toBe(2);
    expect(r.stdout).not.toContain('unexpected-deploy');
  });
});
