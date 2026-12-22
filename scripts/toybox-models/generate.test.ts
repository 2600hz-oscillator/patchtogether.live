// The committed TOYBOX models must be exactly what the generator makes, so a
// hand edit or a generator change that was not rerun fails here.
//
// What this cannot see: INSHALLAH. Rebuilding it needs the Amiri font, which
// the generator downloads and the repo does not hold, and tests do not reach
// the network. Its outline is checked by hand against the browser (see the PR
// that added it) and its file rules by toybox-made-models.test.ts.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildModel, objPath } from './generate.mjs';

describe('scripts/toybox-models/generate.mjs', () => {
  for (const id of ['cat', 'music-note', 'treble-clef']) {
    it(`rebuilds ${id}.obj byte for byte`, async () => {
      const { text } = await buildModel(id, null);
      const committed = readFileSync(objPath(id), 'utf8');
      // Compare sizes first so a mismatch does not dump 200 KB into the log.
      expect(text.length).toBe(committed.length);
      expect(text === committed).toBe(true);
    }, 120_000);
  }
});
