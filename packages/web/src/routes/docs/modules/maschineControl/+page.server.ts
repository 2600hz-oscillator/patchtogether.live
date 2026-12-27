// Build-time data for the MASCHINE CONTROL guide. Like the Push and Launchpad
// guides it needs no module manifest; a server load keeps the route
// prerendering with the rest of the docs. The slug is the module TYPE, so
// right-click → "View docs" (which opens /docs/modules/<type>) lands here
// rather than on the generated [id] page.
//
// The stick file's SHA-256 is written into the page as it is built, not fetched
// by the reader: the guide is public on every tier and the file is not.
// scripts/place-maschine-stick.mjs fails a build whose page and file disagree.

import { building } from '$app/environment';
import { readStickManifest } from '$lib/ui/modules/maschineControl/maschine-stick';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = async () => {
  if (!building) return { stick: null }; // `vite dev` serves no file
  try {
    const { readFile } = await import('node:fs/promises');
    // The build runs in packages/web.
    return { stick: readStickManifest(JSON.parse(await readFile('../maschine-plus/bin/pt-maschine-stick.json', 'utf8'))) };
  } catch {
    return { stick: null };
  }
};
