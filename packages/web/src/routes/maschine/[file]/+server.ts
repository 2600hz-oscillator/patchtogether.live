// THE MASCHINE+ STICK FILES, for the download button on the Maschine module:
//   /maschine/pt-maschine-stick.tar.gz    what goes on the stick
//   /maschine/pt-maschine-stick.json      its size, SHA-256 and commit
//
// WHY A ROUTE AND NOT A FILE IN static/. Cloudflare hands out everything SvelteKit
// knows as a static file without running the Worker, so without the login on
// dev, autotest and previews. The build therefore puts these two next to the
// static files AFTER the adapter has made its lists
// (scripts/place-maschine-stick.mjs). A request for them runs the Worker, the
// login check in hooks.server.ts comes first, and only then does this route
// fetch the file. scripts/check-maschine-download.mjs proves it on the build.
//
// `vite preview` has no Worker: maschineStickPreview in vite.config.ts serves
// the build's copy there.
// `vite dev` has no copy at all, so there this answers 404.

import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

const TYPES: Record<string, string> = {
  'pt-maschine-stick.tar.gz': 'application/gzip',
  'pt-maschine-stick.json': 'application/json',
};

export const prerender = false;

export const GET: RequestHandler = async ({ params, platform, url }) => {
  const type = Object.hasOwn(TYPES, params.file) ? TYPES[params.file] : undefined;
  const assets = platform?.env?.ASSETS;
  if (!type || !assets) error(404, 'Not found');
  const file = await assets.fetch(new URL(url.pathname, url));
  if (!file.ok) error(404, 'Not found');
  return new Response(file.body, {
    headers: {
      'content-type': type,
      // Never kept by a shared cache: on the gated tiers it needs the login.
      // Never repacked on the way: the reader checks its SHA-256.
      'cache-control': 'private, no-store, no-transform',
      'x-content-type-options': 'nosniff',
    },
  });
};
