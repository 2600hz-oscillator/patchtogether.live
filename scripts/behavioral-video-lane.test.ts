// CI draws in software, so the behavioral sweep's picture rows must not run side by
// side (VIDEO_ROWS_TAG in per-module-per-port-behavioral.spec.ts says what it cost).
// This reads every command that runs the sweep in a workflow.
//
// CANNOT SEE: whether the tag lands on the right modules (the spec decides that from
// what each row is read from), nor how long a row really takes on the runner.
import { describe, expect, it } from 'vitest';
import { globSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { ALWAYS_RUN, grepFor } from './behavioral-touched.mjs';

const ROOT = resolve(import.meta.dirname, '..');
const SWEEP = 'per-module-per-port-behavioral';
const TAG = '@video-rows';

type Run = { grep: string; invert: string; workers: number };

/** Every command in a workflow that runs the sweep. A `--list` runs nothing. */
export function sweepRuns(yml: string): Run[] {
  const joined = yml.replace(/\\\n\s*/g, ' ');
  return joined.split('\n')
    .filter((l) => !/^\s*#/.test(l) && /playwright test\b/.test(l) && l.includes(SWEEP) && !/\s--list\b/.test(l))
    .map((l) => ({
      grep: /--grep[ =]"([^"]*)"/.exec(l)?.[1] ?? '',
      invert: /--grep-invert[ =]"([^"]*)"/.exec(l)?.[1] ?? '',
      workers: Number(/--workers=(\d+)/.exec(l)?.[1] ?? NaN),
    }));
}

/** What is wrong with a workflow's runs of the sweep, one line each. */
export function laneProblems(runs: readonly Run[]): string[] {
  const out: string[] = [];
  const rest = runs.filter((r) => r.workers !== 1 && r.grep !== grepFor(ALWAYS_RUN));
  for (const r of rest) {
    if (r.invert !== TAG) out.push(`runs picture rows ${r.workers} at a time: --grep "${r.grep}"`);
    // What it leaves out must run somewhere: the same modules, one at a time.
    const twin = r.grep ? `${r.grep}.*${TAG}` : TAG;
    if (!runs.some((o) => o.workers === 1 && o.grep === twin && o.invert === '')) out.push(`nothing runs "${twin}" one at a time`);
  }
  return out;
}

describe('the behavioral sweep runs its picture rows one at a time', () => {
  const workflows = globSync('.github/workflows/*.yml', { cwd: ROOT })
    .map((f) => ({ f, runs: sweepRuns(readFileSync(resolve(ROOT, f), 'utf8')) }))
    .filter(({ runs }) => runs.length > 0);

  it('finds the pull-request lane and the nightly', () => {
    const split = workflows.filter(({ runs }) => runs.some((r) => r.invert === TAG)).map(({ f }) => f.split('/').at(-1)).sort();
    expect(split).toEqual(['behavioral-flake-purge.yml', 'ci.yml']);
  });

  it('no workflow draws them side by side, and none drops them', () => {
    expect(workflows.flatMap(({ f, runs }) => laneProblems(runs).map((p) => `${f}: ${p}`))).toEqual([]);
  });

  it('the spec uses this tag, and the modules every pull request runs are audio', () => {
    expect(readFileSync(resolve(ROOT, `e2e/tests/${SWEEP}.spec.ts`), 'utf8')).toContain(`const VIDEO_ROWS_TAG = '${TAG}'`);
    const { modules } = JSON.parse(readFileSync(resolve(ROOT, 'e2e/.generated/registry-manifest.json'), 'utf8'));
    const domain = new Map(modules.map((m: { type: string; domain: string }) => [m.type, m.domain]));
    expect(ALWAYS_RUN.filter((t: string) => domain.get(t) !== 'audio')).toEqual([]);
  });

  describe('negative controls, on the same functions', () => {
    const cmd = (rest: string) => `run: |\n  npx playwright test \\\n    ${SWEEP}.spec.ts \\\n    ${rest}\n`;
    const one = cmd(`--grep "$G.*${TAG}" --workers=1`);
    const four = cmd(`--grep "$G" --grep-invert "${TAG}" --workers=4`);

    it('passes the pair, and the fixed audio subset', () => {
      expect(laneProblems(sweepRuns(one + four))).toEqual([]);
      expect(laneProblems(sweepRuns(cmd(`--grep "${grepFor(ALWAYS_RUN)}" --workers=4`)))).toEqual([]);
    });

    it.each([
      ['four at a time with no split', cmd('--grep "$G" --workers=4'), 2],
      ['the split with the picture run missing', four, 1],
      ['the picture run at four workers', four + one.replace('workers=1', 'workers=4'), 3],
      ['no worker count at all', cmd('--grep "$G"'), 2],
      ['a picture run for other modules', four + one.replace('$G', '$H'), 1],
      ['a picture run that only lists', four + one.replace('--workers=1', '--workers=1 --list'), 1],
    ])('catches %s', (_name, yml, count) => expect(laneProblems(sweepRuns(yml))).toHaveLength(count));
  });
});
