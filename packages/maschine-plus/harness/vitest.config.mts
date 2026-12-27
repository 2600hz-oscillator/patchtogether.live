// The Maschine+ round trip: the app's own session, frame pump and video links
// against the real daemon binary on its fake backend. It needs the Go build, so
// the web unit lane does not run it: `task maschine:roundtrip` does, here and in
// CI's `maschine-daemon` job.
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
