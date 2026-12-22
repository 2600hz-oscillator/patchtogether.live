// vitest.scripts.config.ts (repo-root)
//
// Root-level vitest config for tests that live OUTSIDE the workspace packages.
// Today that's just `scripts/*.test.ts` — covers the new-module scaffolder
// and any future repo-wide tooling. Workspace-internal tests still run
// via each package's own vitest config (packages/web/vitest.config.ts).
//
// IMPORTANT: this file is NOT named `vitest.config.ts` on purpose. A root
// `vitest.config.ts` is auto-discovered by per-package `vitest run` invocations
// (e.g. `npm test -w packages/server`) and shadows their own config, causing
// "No test files found" because the scripts include glob doesn't match.
// Per-package runs must NOT see this file — `task test:scripts` passes
// `--config vitest.scripts.config.ts` explicitly instead.
//
// We don't pull in svelte / SvelteKit aliases here because the scripts
// tests only need plain node fs / child_process to drive the scaffolder.

import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['scripts/**/*.test.ts'],
    environment: 'node',
    globals: false,
    // The scaffolder tests run against a throwaway fixture tree, never the
    // real registry files (see scripts/new-module.test.ts). The files run one
    // at a time so scripts tests don't race on shared temp/process state
    // (`maxWorkers: 1` replaces `poolOptions.forks.singleFork`, which Vitest 4
    // removed; each file gets its own fresh fork).
    pool: 'forks',
    maxWorkers: 1,
  },
});
