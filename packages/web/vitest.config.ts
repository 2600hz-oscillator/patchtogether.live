// Vitest config for unit tests in the web package. Pure-data tests live next
// to their source as `*.test.ts`. Audio-context-dependent code is covered by
// the e2e Playwright suite (real browser, real AudioContext) and the ART
// scenarios (offline render); this config intentionally runs in `node` and
// does NOT pull in the audio module factories (which import WASM/worklet
// `?url` assets that only Vite can resolve).
//
// Tests can resolve the SvelteKit `$lib/...` alias via the `resolve.alias`
// entry below, mirroring what svelte-kit/vite does at runtime.
//
// Svelte plugin is loaded so .svelte.ts rune stores (e.g. audio-gate) can
// be unit-tested. The plugin compiles `$state`/`$derived` into the Svelte 5
// runtime calls; without it, the raw `$state(...)` source would fail at
// import time in vitest.

import { defineConfig, type Plugin } from 'vitest/config';
import { svelte } from '@sveltejs/vite-plugin-svelte';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));

const DSP_DIST = '@patchtogether.live/dsp/dist/';
const DSP_DIST_DIR = resolve(__dirname, '../dsp/dist');
const URL_QUERY = '?url';

/**
 * `?url` imports of DSP build artifacts THAT HAVE NOT BEEN BUILT.
 *
 * The unit lane never builds the DSP: ci.yml's `unit` and `typecheck` jobs run
 * straight after install, with no `packages/dsp/dist`. The module barrels
 * still import `@patchtogether.live/dsp/dist/<name>.{js,wasm,json}?url`, and
 * the docs setup file below imports the barrels whenever the generated docs
 * module is missing — which, on a fresh checkout, is every time.
 *
 * Under Vitest 3 that import did not throw when the artifact was absent.
 * Vitest 5's module runner treats a specifier Vite cannot resolve as external
 * and hands it to Node, which throws
 * `Cannot find package '@patchtogether.live/dsp/dist/adsr.wasm?url'`
 * (ERR_MODULE_NOT_FOUND) — in EVERY test file, because it happens in setup.
 * It is invisible on a developer tree, which has a built dist.
 *
 * So: when — and only when — the artifact is missing, resolve the import to
 * the path the artifact WOULD have. Vite's own `?url` handling then answers
 * exactly as it does for a built tree, because it derives the URL from the
 * path and never reads the file; the value is the same with or without a dist
 * (measured). A tree with a built dist is not touched. Nothing in this lane
 * reads the artifacts themselves — the whole suite passes with the dist moved
 * away. The lanes that do load them, ART and e2e, build or download a real
 * dist first.
 */
function unbuiltDspAssetUrl(): Plugin {
  return {
    name: 'patchtogether:unbuilt-dsp-asset-url',
    enforce: 'pre',
    resolveId(source) {
      if (!source.startsWith(DSP_DIST) || !source.endsWith(URL_QUERY)) return null;
      const file = resolve(DSP_DIST_DIR, source.slice(DSP_DIST.length, -URL_QUERY.length));
      return existsSync(file) ? null : file + URL_QUERY;
    },
  };
}

export default defineConfig({
  // vite-plugin-svelte 7 removed the `hot` option (it now warns "invalid plugin
  // option `hot`" and ignores it); `compilerOptions.hmr` is its replacement.
  plugins: [unbuiltDspAssetUrl(), svelte({ compilerOptions: { hmr: false } })],
  resolve: {
    alias: {
      $lib: resolve(__dirname, 'src/lib'),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    globals: false,
    pool: 'forks',
    // One file at a time. This was `poolOptions.forks.singleFork`, which
    // Vitest 4 removed (5.x only logs a deprecation and then runs the files in
    // PARALLEL, so the option must not come back). `isolate` stays at its
    // default, so each file now gets its own fresh fork instead of sharing one
    // process with a module reset between files — same order, no shared
    // process state. Measured on this suite: 220 s vs 209 s under 3.2.4.
    maxWorkers: 1,
    // Generate the gitignored `src/lib/docs/module-docs.generated.ts` BUILD
    // ARTIFACT when missing, before each test file is imported — several specs
    // import it transitively (module-manifest, modules-card-map) and it is no
    // longer committed. Fork-pool setupFiles, NOT globalSetup: globalSetup's
    // vite-node context denies the barrels' external `?url` worklet imports.
    setupFiles: ['./vitest.setup.docs.ts'],
  },
});
