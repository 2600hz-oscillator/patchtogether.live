// The public landing / front door (the scratch canvas moved to /rack in the
// landing-page overhaul). Fully STATIC:
//   - prerender=true  → baked to HTML at build time, like /docs/*. Served as a
//                       plain file so anon/crawlers get a fast first paint and
//                       the beta gate lets `/` through (see hooks.server.ts
//                       BETA_GATE_PUBLIC_PATHS).
//   - ssr=true, csr=true → normal SvelteKit hydration.
//
// It reads NO request state, and there is no login to read (removed in
// v1.5.2). Nothing request-specific is baked into the prerendered page.
export const prerender = true;
export const ssr = true;
export const csr = true;
