// scripts/vrt-lfs-warm.test.ts
//
// The vrt-lfs-warm job only prevents the cold-cache LFS stampede (2026-12-18:
// every vrt-strict shard pulled the full baseline set at once and github.com
// refused connections) if the shards RESTORE EXACTLY WHAT IT SAVES. A cache key
// or path edited in one job and not the other still looks fine in review and
// still goes green on a warm cache — it only fails the next time the cache is
// cold, which is the day nobody is looking. So the two cache steps are compared
// here, and the shard's dependency on the warm job is asserted.
//
// What this cannot see: whether the cache service actually returns a hit, or
// whether a burst from some OTHER job trips the same limit.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const CI = readFileSync(join(import.meta.dirname, '..', '.github', 'workflows', 'ci.yml'), 'utf8');

/** The body of one top-level job, from its `  <name>:` line to the next job. */
export function jobBody(yml: string, job: string): string {
  const lines = yml.split('\n');
  const start = lines.findIndex((l) => l === `  ${job}:`);
  if (start < 0) throw new Error(`ci.yml has no job '${job}'`);
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    if (/^ {2}[A-Za-z0-9_-]+:\s*$/.test(lines[i]!)) {
      end = i;
      break;
    }
  }
  return lines.slice(start, end).join('\n');
}

/** `path` and `key` of the job's VRT LFS cache step, comments stripped. */
export function lfsCacheIdentity(body: string): { path: string; key: string } {
  const code = body
    .split('\n')
    .filter((l) => !/^\s*#/.test(l))
    .join('\n');
  const at = code.indexOf('- name: Cache git-LFS objects (VRT baselines)');
  if (at < 0) throw new Error('no "Cache git-LFS objects (VRT baselines)" step in this job');
  const step = code.slice(at).split(/\n\s*- name: /)[0]!;
  const path = /^\s*path:\s*(.+)$/m.exec(step)?.[1]?.trim();
  const key = /^\s*key:\s*(.+)$/m.exec(step)?.[1]?.trim();
  if (!path || !key) throw new Error('the VRT LFS cache step has no path or key');
  return { path, key };
}

describe('vrt-lfs-warm saves the cache the vrt-strict shards restore', () => {
  const warm = jobBody(CI, 'vrt-lfs-warm');
  const shard = jobBody(CI, 'vrt-strict-shard');

  it('both jobs use the same cache path and key', () => {
    expect(lfsCacheIdentity(shard)).toEqual(lfsCacheIdentity(warm));
  });

  it('the key is derived from the baseline PNGs, so a moved baseline re-warms', () => {
    expect(lfsCacheIdentity(warm).key).toContain("hashFiles('e2e/vrt/__screenshots__/**/*.png')");
  });

  it('the shards wait for the warm job', () => {
    const needs = /^ {4}needs:\s*(.+)$/m.exec(shard)?.[1] ?? '';
    expect(needs).toContain('vrt-lfs-warm');
  });

  it('both jobs pull through the retrying script, never a bare git lfs pull', () => {
    for (const body of [warm, shard]) {
      const code = body
        .split('\n')
        .filter((l) => !/^\s*#/.test(l))
        .join('\n');
      expect(code).toContain('lfs-pull-retry.sh "e2e/vrt/__screenshots__/**"');
      expect(code).not.toMatch(/git lfs pull/);
    }
  });
});

describe('negative controls (same functions as above)', () => {
  const yml = (key: string, needs: string) =>
    [
      'jobs:',
      '  vrt-lfs-warm:',
      '    steps:',
      '      - name: Cache git-LFS objects (VRT baselines)',
      '        with:',
      '          path: .git/lfs',
      '          key: a-lfs-vrt-1',
      '  vrt-strict-shard:',
      `    needs: ${needs}`,
      '    steps:',
      '      - name: Cache git-LFS objects (VRT baselines)',
      '        with:',
      '          path: .git/lfs',
      `          key: ${key}`,
      '      - name: Fetch',
      '        run: echo',
      '  after:',
      '    steps: []',
    ].join('\n');

  it('a drifted key is seen', () => {
    const drift = yml('a-lfs-vrt-2', '[dsp-build, vrt-lfs-warm]');
    expect(lfsCacheIdentity(jobBody(drift, 'vrt-strict-shard'))).not.toEqual(
      lfsCacheIdentity(jobBody(drift, 'vrt-lfs-warm')),
    );
  });

  it('a matching key is accepted, and the job body stops at the next job', () => {
    const same = yml('a-lfs-vrt-1', '[dsp-build, vrt-lfs-warm]');
    expect(lfsCacheIdentity(jobBody(same, 'vrt-strict-shard'))).toEqual(
      lfsCacheIdentity(jobBody(same, 'vrt-lfs-warm')),
    );
    expect(jobBody(same, 'vrt-strict-shard')).not.toContain('after:');
  });

  it('a missing job fails loudly rather than comparing nothing', () => {
    expect(() => jobBody('jobs:\n  other:\n', 'vrt-lfs-warm')).toThrow();
  });
});
