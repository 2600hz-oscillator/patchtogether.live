// MUSIC NOTE: two beamed eighth notes, drawn here from scratch. Units are
// staff spaces (the gap between two staff lines). Each part is its own piece
// so the parts fuse where they overlap.

import { ellipseContour, polygonShape } from './geom2d.mjs';

// Notehead: a slanted oval, about 1.3 spaces wide and 0.95 high.
const HEAD_RX = 0.66;
const HEAD_RY = 0.46;
const HEAD_TILT = 0.38; // radians, rising to the right
const STEM = 0.2; // stem width
const BEAM = 0.55; // beam thickness (measured upright)

/** The stem's x range for a notehead centred at cx: flush with the head's
 *  right edge. */
function stemX(cx) {
  return [cx + HEAD_RX - STEM - 0.02, cx + HEAD_RX - 0.02];
}

export function musicNoteShape() {
  const heads = [
    [0, 0],
    [2.5, 0.55],
  ];
  const topLeft = 3.6; // y of the beam's upper edge over the first stem
  const topRight = 4.15; // … and over the second
  const pieces = [];
  const stems = heads.map(([cx]) => stemX(cx));
  for (const [cx, cy] of heads) pieces.push([ellipseContour(cx, cy, HEAD_RX, HEAD_RY, HEAD_TILT, 120)]);
  heads.forEach(([, cy], i) => {
    const [sx0, sx1] = stems[i];
    const top = i === 0 ? topLeft : topRight;
    // Counter-clockwise rectangle from inside the head up into the beam.
    pieces.push([[sx0, cy + 0.1, sx1, cy + 0.1, sx1, top - 0.1, sx0, top - 0.1]]);
  });
  // Beam: a slanted bar across both stems.
  const [lx] = stems[0];
  const [, rx] = stems[1];
  const slope = (topRight - topLeft) / (stems[1][1] - stems[0][0]);
  const yAt = (x, base) => base + (x - lx) * slope;
  pieces.push([[lx, yAt(lx, topLeft - BEAM), rx, yAt(rx, topLeft - BEAM), rx, yAt(rx, topLeft), lx, yAt(lx, topLeft)]]);
  return polygonShape(pieces);
}
