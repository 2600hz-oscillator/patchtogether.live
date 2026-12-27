// A SITE BUILD MUST NOT START A LOCAL CLOUDFLARE RUNTIME.
//
// adapter-cloudflare's `emulate()` starts one `workerd` process (through
// wrangler's `getPlatformProxy`) the first time anything asks for `platform`.
// Its only teardown is miniflare's `process.on('exit')` hook. SvelteKit
// prerenders in a WORKER THREAD that ends when the main process does, and Node
// does not run a thread's exit hooks in that case. So every `vite build` left
// one `workerd` behind, listening on two ports, owned by nobody.
//
// The adapter (7.2.10) neither hands out the proxy nor documents a way to
// dispose it. The build does not need it: wrangler.toml declares no bindings,
// and the proxy's own `waitUntil` does nothing. So while prerendering, `platform`
// is `{ env: {} }` and no process starts.
//
// ⚠ IT CANNOT BE DECIDED PER REQUEST. SvelteKit asks for `platform` once with
// `prerender: false` for every page it prerenders, before it has matched a
// route. So this asks which PROCESS it is in: SvelteKit sets SVELTEKIT_FORK in
// that worker and nowhere else. That name is SvelteKit's own, not a promise. If
// it changes, `scripts/leaves-nothing-running.mjs` fails the build.
//
// ⚠ IF A BINDING IS EVER ADDED to wrangler.toml, reading it while prerendering
// gives `undefined`, where the adapter throws once a route has matched.
//
// `vite dev` and `vite preview` keep the adapter's own emulator.

/**
 * @param {import('@sveltejs/kit').Adapter} adapter
 * @returns {import('@sveltejs/kit').Adapter}
 */
export function prerenderWithoutWorkerd(adapter) {
  if (process.env.SVELTEKIT_FORK !== 'true') return adapter;
  const platform = /** @type {App.Platform} */ (/** @type {unknown} */ ({ env: {} }));
  return { ...adapter, emulate: () => ({ platform: () => platform }) };
}
