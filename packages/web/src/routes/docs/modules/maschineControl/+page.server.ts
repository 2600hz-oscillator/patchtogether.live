// Build-time data for the MASCHINE CONTROL guide. Like the Push and Launchpad
// guides it needs no module manifest; a bare server load keeps the route
// prerendering with the rest of the docs. The slug is the module TYPE, so
// right-click → "View docs" (which opens /docs/modules/<type>) lands here
// rather than on the generated [id] page.

import type { PageServerLoad } from './$types';

export const load: PageServerLoad = () => {
  return {};
};
