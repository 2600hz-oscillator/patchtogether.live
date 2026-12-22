// INSHALLAH: the Arabic "إن شاء الله" (in shāʾ Allāh), shaped by HarfBuzz
// with the Amiri Bold font (SIL OFL 1.1) and extruded with a rounded bevel.
// The font file is not shipped; generate.mjs downloads a pinned copy.

import { shapeText } from './arabic.mjs';

/** U+0625 U+0646, space, U+0634 U+0627 U+0621, space, U+0627 U+0644 U+0644 U+0647. */
export const INSHALLAH_TEXT = 'إن شاء الله';

/** The shaped outline (font units, y up) plus the shaped glyph run. */
export function inshallahShape(fontBytes) {
  return shapeText(fontBytes, INSHALLAH_TEXT, 1.5);
}
