// The Maschine+ round trip: the app's own session, frame pump and video links
// against the real daemon binary on its fake backend. LOCAL ONLY — it needs
// the Go build, so no CI lane runs it. Run it with `task maschine:roundtrip`.
//
// It reuses the web package's unit config (the `$lib` alias and the Svelte
// plugin the app modules need) and only swaps what it runs.

import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import web from '../../web/vitest.config';

const here = dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  ...web,
  root: here,
  test: {
    ...web.test,
    include: ['*.harness.ts'],
    setupFiles: [],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
