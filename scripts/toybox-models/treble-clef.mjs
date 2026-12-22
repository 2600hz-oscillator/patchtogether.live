// TREBLE CLEF: a G clef drawn here as one pen stroke of varying width, plus
// the ball at the end of the tail. Units are staff spaces with the G line
// (second staff line from the bottom) at y = 0.
//
// The pen path is a smooth curve through hand-placed knots [x, y, width];
// the width is the full stroke width at that knot.

import { strokeShape } from './geom2d.mjs';

/** Centripetal-ish Catmull-Rom through knots [x, y, w], `per` samples per
 *  span; returns [x, y, radius] points for strokeShape. */
function penPath(knots, per) {
  const out = [];
  const n = knots.length;
  for (let i = 0; i + 1 < n; i++) {
    const p0 = knots[Math.max(i - 1, 0)];
    const p1 = knots[i];
    const p2 = knots[i + 1];
    const p3 = knots[Math.min(i + 2, n - 1)];
    for (let s = 0; s < per; s++) {
      const t = s / per;
      const t2 = t * t;
      const t3 = t2 * t;
      const at = (a) =>
        0.5 *
        (2 * p1[a] +
          (-p0[a] + p2[a]) * t +
          (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 +
          (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3);
      // Width eases between knots (no overshoot).
      const e = t * t * (3 - 2 * t);
      out.push([at(0), at(1), (p1[2] + (p2[2] - p1[2]) * e) / 2]);
    }
  }
  const last = knots[n - 1];
  out.push([last[0], last[1], last[2] / 2]);
  return out;
}

// Drawing order: from the inner end of the curl, up over the top of the
// bowl, round its right side and bottom, up the thick left side and the
// diagonal into the top loop, over the tip, straight down the stem through
// the bowl, and round into the tail, which ends in the ball.
export const CLEF_KNOTS = [
  [1.22, 0.05, 0.2],
  [1.36, 0.82, 0.18],
  [1.9, 1.32, 0.18],
  [2.58, 0.98, 0.32],
  [2.8, 0.15, 0.44],
  [2.45, -0.72, 0.36],
  [1.5, -1.05, 0.22],
  [0.45, -0.62, 0.38],
  [0.1, 0.32, 0.54],
  [0.4, 1.32, 0.52],
  [1.1, 2.15, 0.46],
  [1.5, 3.0, 0.32],
  [1.7, 3.85, 0.26],
  [2.0, 4.5, 0.22],
  [2.24, 4.22, 0.18],
  [2.16, 3.55, 0.17],
  [2.04, 2.6, 0.17],
  [1.93, 1.4, 0.17],
  [1.9, 0.0, 0.17],
  [1.92, -1.5, 0.17],
  [1.75, -2.2, 0.2],
  [1.3, -2.38, 0.22],
  [0.95, -2.1, 0.24],
];
export const CLEF_BALL = [0.95, -1.72, 0.42];

// A little bolder than a printed clef, so the thin parts hold up as a solid.
const WEIGHT = 1.15;

export function trebleClefShape() {
  const knots = CLEF_KNOTS.map(([x, y, w]) => [x, y, w * WEIGHT]);
  const [bx, by, br] = CLEF_BALL;
  return strokeShape([penPath(knots, 12)], [[bx, by, br * WEIGHT]]);
}
