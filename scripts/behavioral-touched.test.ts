// The pull-request half of the behavioral sweep: which modules a change touches
// (scripts/behavioral-touched.mjs). Runs against the live tree, so a path the script
// stops following shows up here.
//
// CANNOT SEE: whether the selected rows then ran. ci.yml passes the grep on, and the
// job summary lists what was measured.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALWAYS_RUN, coreOf, grepFor, makeClosure, modulesNamed, reachOf, report, runtimeImports, select, SHARED_CANARIES,
} from './behavioral-touched.mjs';

const ROOT = resolve(__dirname, '..');
const manifest = JSON.parse(readFileSync(resolve(ROOT, 'e2e/.generated/registry-manifest.json'), 'utf8'));
const closure = makeClosure(ROOT);
const reach = reachOf(ROOT, manifest, closure);
const core = coreOf(manifest, closure);
const SWEEP = 'e2e/tests/per-module-per-port-behavioral.spec.ts';
const pick = (files: string[], named: string[] = []) =>
  select({ files, reach, core, manifest, sweepFiles: new Set([SWEEP]), namedIn: () => named });

describe('a changed file is traced to its modules', () => {
  it('the def file of every module touches that module', () => {
    const blind = manifest.modules.map((m: { type: string }) => m.type)
      .filter((t: string) => !manifest.sources[t].some((f: string) => reach.get(f)?.includes(t)));
    expect(blind).toEqual([]);
  });

  it.each([
    ['its def', 'packages/web/src/lib/audio/modules/ringback.ts', 'ringback'],
    ['its worklet, through the dist URL', 'packages/dsp/src/ringback.ts', 'ringback'],
    ['a file the worklet imports', 'packages/dsp/src/lib/ringback-core.ts', 'ringback'],
    ['a Faust source', 'packages/dsp/src/qbrt.dsp', 'qbrt'],
    ['C++ behind a wasm', 'packages/dsp/src/native/beads/bridge.cc', 'beads'],
    ['its shell extension', 'packages/web/src/lib/ui/modules/textmarquee/TextmarqueeEditorBody.svelte', 'textmarquee'],
  ])('%s', (_what, file, type) => {
    expect(pick([file]).run).toContain(type);
    expect(pick([file]).shared).toEqual([]);
  });

  it('a change to the sweep runs the modules its lines name, and the canaries', () => {
    expect(pick([SWEEP], ['ringback']).run).toEqual([...SHARED_CANARIES, 'ringback'].sort());
  });

  it('names the row a changed line sits inside', () => {
    const text = "const X = {\n  'ringback.size': {\n    rate: 1,\n    depth: 2,\n  },\n  'qbrt.L': { rate: 3 },\n};";
    expect(modulesNamed('@@ -4 +4 @@\n-    depth: 1,\n+    depth: 2,', text, manifest)).toEqual(['ringback']);
    expect(modulesNamed("@@ -6 +6,0 @@\n-  'vdelay.time_cv': 'gone',", text, manifest)).toEqual(['vdelay']);
  });
});

describe('it never quietly runs nothing', () => {
  it.each([
    ['a file most modules load', 'packages/web/src/lib/graph/store.ts'],
    ['the video engine, though a few modules load it', 'packages/web/src/lib/video/engine.ts'],
    ['the shell', 'packages/web/src/lib/ui/Canvas.svelte'],
    ['a deleted or unknown app file', 'packages/web/src/lib/nowhere.ts'],
  ])('%s adds the canaries', (_what, file) => {
    const s = pick([file]);
    expect(s.shared).toEqual([file]);
    expect(s.run).toEqual(expect.arrayContaining(SHARED_CANARIES));
  });

  it('the canaries are real modules with rows that ci.yml does not already run', () => {
    expect(pick(['packages/web/src/lib/ui/Canvas.svelte']).run).toEqual([...SHARED_CANARIES].sort());
  });

  it('the rack page alone does not claim any module\'s own def', () => {
    expect(core.size).toBeGreaterThan(100);
    expect(Object.values(manifest.sources).flat().filter((f) => core.has(f as string))).toEqual([]);
  });

  it('ALWAYS_RUN is what ci.yml runs', () => {
    const yml = readFileSync(resolve(ROOT, '.github/workflows/ci.yml'), 'utf8');
    expect(yml).toContain(`--grep "${grepFor(ALWAYS_RUN)}"`);
  });

  it('prose and unit tests add nothing', () => {
    expect(pick(['docs/a.md', 'packages/web/src/lib/audio/modules/adsr.test.ts']).run).toEqual([]);
  });
});

describe('imports', () => {
  it('follows what loads code, and not a type', () => {
    expect(runtimeImports(`
      import a from './a'; import type { B } from './b'; import { type C } from './c'; import './d';
      export * from './e'; const f = import('./f'); new URL('./g', import.meta.url); import.meta.glob(['./h/*.ts']);
    `)).toEqual(['./a', './d', './e', './f', './g', './h/*.ts']);
    expect(runtimeImports('<script lang="ts">import X from "./X.svelte";</script><p/>')).toEqual(['./X.svelte']);
  });
});

describe('the summary', () => {
  it('names a listed input that did nothing, a parked module and an unmeasured input', () => {
    const row = (r: object) => ({ text: `[behavioral][row] ${JSON.stringify(r)}\n` });
    const md = report([{ suites: [{ specs: [
      { title: 'ringback: each declared input', tests: [{ status: 'expected', results: [{ stdout: [
        row({ row: 'ringback.size', verdict: 'FAIL', listed: true, detail: 'no change' }),
        row({ row: 'ringback.size', verdict: 'INCONCLUSIVE', listed: true, detail: '' }),
      ] }] }] },
      { title: 'vca: each declared input [SKIPPED: a reason]', tests: [{ status: 'skipped', results: [] }] },
    ] }] }], manifest);
    expect(md).toContain('1 inputs measured on 1 modules, 1 of them on the unresolved list');
    expect(md).toContain('- `ringback.size`: no change');
    expect(md).toContain('- `vca`: a reason');
    expect(md).toMatch(/did not measure[\s\S]*`ringback\./);
  });
});
