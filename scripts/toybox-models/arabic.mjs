// Shape a line of Arabic with HarfBuzz (harfbuzzjs, MIT) and turn the shaped
// glyph outlines into a 2D shape for the extruder. HarfBuzz does the real
// work: right-to-left order, joining forms (initial / medial / final), marks
// placed by the font, and the font's own ligatures. One glyph = one piece, so
// the joins between letters fuse without a seam (see geom2d.polygonShape).

import * as hb from 'harfbuzzjs';
import { flattenPath, polygonShape } from './geom2d.mjs';

/** Shape `text` with the font bytes and return { shape, glyphs, upem }.
 *  glyphs lists the shaped run in visual order (left to right) with each
 *  glyph's id, cluster (index into `text`) and pen position. `tol` is the
 *  curve-flattening tolerance in font units. */
export function shapeText(fontBytes, text, tol) {
  const blob = new hb.Blob(new Uint8Array(fontBytes));
  const face = new hb.Face(blob);
  const font = new hb.Font(face);
  const buf = new hb.Buffer();
  buf.addText(text);
  buf.guessSegmentProperties();
  hb.shape(font, buf);
  const infos = buf.getGlyphInfos();
  const positions = buf.getGlyphPositions();
  const glyphs = [];
  const pieces = [];
  let penX = 0;
  let penY = 0;
  for (let i = 0; i < infos.length; i++) {
    const gid = infos[i].codepoint;
    const p = positions[i];
    const ox = penX + p.xOffset;
    const oy = penY + p.yOffset;
    const cmds = font.glyphToJson(gid);
    const contours = flattenPath(cmds, (x, y) => [ox + x, oy + y], tol);
    glyphs.push({
      gid,
      cluster: infos[i].cluster,
      char: text.codePointAt(infos[i].cluster),
      x: ox,
      y: oy,
      advance: p.xAdvance,
      contours: contours.length,
    });
    if (contours.length > 0) pieces.push(contours);
    penX += p.xAdvance;
    penY += p.yAdvance;
  }
  return { shape: polygonShape(pieces), glyphs, upem: face.upem, hbVersion: hb.versionString() };
}
