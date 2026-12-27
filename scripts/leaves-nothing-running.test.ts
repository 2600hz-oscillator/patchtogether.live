// The build guard, driven with real processes: it has to pass a clean command,
// keep the command's own exit code, and fail (and clean up) when something is
// left running. Without the last leg a guard that never looked would pass.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Adapter } from '@sveltejs/kit';
import { prerenderWithoutWorkerd } from '../packages/web/scripts/prerender-without-workerd.mjs';

const ROOT = join(import.meta.dirname, '..');
const SCRIPT = join(ROOT, 'scripts/leaves-nothing-running.mjs');

const run = (code: string) =>
  spawnSync(process.execPath, [SCRIPT, process.execPath, '-e', code], { encoding: 'utf8', timeout: 30_000 });

const alive = (pid: number) => {
  try {
    return !execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim().startsWith('Z');
  } catch {
    return false;
  }
};

describe('leaves-nothing-running', () => {
  it('passes a command that cleans up, and keeps a failing exit code', () => {
    expect(run('').status).toBe(0);
    expect(run('process.exit(7)').status).toBe(7);
  });

  it('fails when the command leaves a listener behind, names it, and stops it', () => {
    const r = run(`
      const c = require('child_process').spawn(process.execPath,
        ['-e', "require('http').createServer().listen(0,'127.0.0.1',()=>process.send('up'))"],
        { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
      c.on('message', () => { console.log('CHILD ' + c.pid); process.exit(0); });
    `);
    const pid = Number(/CHILD (\d+)/.exec(r.stdout)?.[1]);
    expect(pid, r.stderr).toBeGreaterThan(0);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('FAIL');
    expect(r.stderr).toContain(`pid ${pid}`);
    expect(alive(pid), 'the leftover is still running').toBe(false);
    // Longer than the guard's own grace period, which this case always uses up.
  }, 30_000);

  it('is what every site build in the Taskfile runs through', () => {
    const builds = readFileSync(join(ROOT, 'Taskfile.yml'), 'utf8')
      .split('\n')
      .filter((l) => !/^\s*#/.test(l) && l.includes('npm run build -w {{.WEB}}'));
    expect(builds.length).toBeGreaterThan(0);
    for (const l of builds) expect(l).toContain('leaves-nothing-running.mjs npm run build');
  });
});

describe('prerenderWithoutWorkerd', () => {
  afterEach(() => vi.unstubAllEnvs());

  // SvelteKit asks with `prerender: false` even while it prerenders, so both
  // answers are asked for in the worker.
  it('never asks the adapter while prerendering, and leaves dev and preview alone', async () => {
    let started = 0;
    const adapter = {
      name: 'fake',
      adapt: () => {},
      emulate: () => ({ platform: () => (started++, {}) }),
    } as unknown as Adapter;

    vi.stubEnv('SVELTEKIT_FORK', 'true');
    const emulator = await prerenderWithoutWorkerd(adapter).emulate!();
    for (const prerender of [false, true]) {
      expect(await emulator.platform!({ config: {}, prerender })).toEqual({ env: {} });
    }
    expect(started, 'the runtime was started').toBe(0);

    vi.stubEnv('SVELTEKIT_FORK', undefined);
    expect(prerenderWithoutWorkerd(adapter)).toBe(adapter);
  });
});
