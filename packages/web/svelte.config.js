import adapter from '@sveltejs/adapter-cloudflare';
import adapterStatic from '@sveltejs/adapter-static';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { prerenderWithoutWorkerd } from './scripts/prerender-without-workerd.mjs';

// PT_DESKTOP_BUILD=1 → build for the Electron shell's loopback static server
// (apps/desktop): plain static output + `fallback.html` SPA shell, because in
// that mode there is no Cloudflare worker to render non-prerendered routes
// (/rack is ssr:false + prerender:false — on Pages the worker serves it; the
// desktop server serves the fallback instead). Web deploys are untouched: the
// Cloudflare adapter below stays the default.
const desktopBuild = process.env.PT_DESKTOP_BUILD === '1';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    // Cloudflare Pages adapter. The app is fully client-rendered (the patch
    // canvas + audio engine are all browser-side), so every route is excluded
    // from Cloudflare Functions — what ships is a static HTML/JS/CSS bundle.
    adapter: desktopBuild ? adapterStatic({
      pages: 'build',
      assets: 'build',
      fallback: 'fallback.html',
      // /rack and friends are ssr:false — SPA-fallback mode, not full prerender.
      strict: false,
    }) : prerenderWithoutWorkerd(adapter({
      routes: {
        include: ['/*'],
        exclude: ['<all>'],
      },
      // In-memory bindings for the LOCAL emulated platform (dev + `vite
      // preview`; prod is real Cloudflare and unaffected). With on-disk
      // persistence, concurrent FIRST requests race the adapter's platform
      // memoization (`emulated ??= await get_emulated()` caches the value,
      // not the promise), each spawning a workerd against the same
      // `.wrangler/state/v3` SQLite → "database is locked: SQLITE_BUSY" →
      // fatal, killing the whole preview server. e2e tripped this the moment
      // the landing became prerendered: Playwright's readiness poll of `/`
      // stopped warming the proxy, so the 4 workers' first hits raced it
      // (shards 1/4/10 died with ERR_CONNECTION_REFUSED). We keep no state
      // in the emulated bindings, so in-memory loses nothing.
      platformProxy: { persist: false },
    })),
    prerender: {
      // Module-face PNGs (/docs/module-faces/<id>.png) are GENERATED from the
      // VRT-annotated baselines (docs:faces, sourced from e2e/vrt/__annotated__,
      // LFS) and may be absent in a partial/local checkout. A missing decorative
      // face image must NOT fail the whole prerender (it was hard-killing the
      // prod build since #891). Degrade those
      // 404s to a warning; everything else still fails the build.
      handleHttpError: ({ path, referrer, message }) => {
        if (path.startsWith('/docs/module-faces/')) {
          console.warn(`[prerender] missing doc face (non-fatal): ${path}${referrer ? ` (from ${referrer})` : ''}`);
          return;
        }
        throw new Error(message);
      },
    },
  },
  compilerOptions: {
    runes: true,
  },
};

export default config;
