// CAT: an original sitting cat, built from smooth signed-distance shapes
// (ellipsoids, round cones, a tube for the tail) blended together. Faces +Z,
// Y up, sits on y = 0. Units: about 1.9 tall before the generator rescales.

import { ellipsoid, roundCone, smin, ssub, sint, tube } from './sdf3d.mjs';

/** Catmull-Rom through control points [x, y, z, r], `per` samples per span. */
function spline(ctrl, per) {
  const out = [];
  for (let i = 0; i + 1 < ctrl.length; i++) {
    const p0 = ctrl[Math.max(i - 1, 0)];
    const p1 = ctrl[i];
    const p2 = ctrl[i + 1];
    const p3 = ctrl[Math.min(i + 2, ctrl.length - 1)];
    for (let s = 0; s < per; s++) {
      const t = s / per;
      const t2 = t * t;
      const t3 = t2 * t;
      out.push(
        [0, 1, 2, 3].map(
          (a) =>
            0.5 *
            (2 * p1[a] +
              (-p0[a] + p2[a]) * t +
              (2 * p0[a] - 5 * p1[a] + 4 * p2[a] - p3[a]) * t2 +
              (-p0[a] + 3 * p1[a] - 3 * p2[a] + p3[a]) * t3),
        ),
      );
    }
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}

// The tail starts inside the haunch, runs back and round the cat's right
// side on the floor, and ends curled in front of the right front paw.
const TAIL = spline(
  [
    [0.05, 0.2, -0.4, 0.08],
    [0.24, 0.11, -0.56, 0.078],
    [0.47, 0.085, -0.42, 0.074],
    [0.58, 0.075, -0.12, 0.07],
    [0.54, 0.07, 0.2, 0.066],
    [0.38, 0.065, 0.42, 0.062],
    [0.17, 0.06, 0.52, 0.055],
  ],
  6,
);
const TAIL_BOX = (() => {
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  for (const p of TAIL) {
    for (let a = 0; a < 3; a++) {
      b[a] = Math.min(b[a], p[a] - p[3]);
      b[a + 3] = Math.max(b[a + 3], p[a] + p[3]);
    }
  }
  return b;
})();

function boxDist(b, x, y, z) {
  const dx = Math.max(b[0] - x, 0, x - b[3]);
  const dy = Math.max(b[1] - y, 0, y - b[4]);
  const dz = Math.max(b[2] - z, 0, z - b[5]);
  return Math.hypot(dx, dy, dz);
}

/** One ear (mirrored by |x|): a flattened round cone with a hollow facing
 *  forward. */
function ear(ax, y, z) {
  const base = [0.17, 1.46, 0.1];
  const tip = [0.27, 1.79, 0.07];
  // Squash depth by 2.2 about the ear's plane so the ear is a thin, flat
  // triangle; dividing by the squash keeps the distance conservative.
  const sq = 2.2;
  const zz = (z - 0.09) * sq + 0.09;
  const outer = roundCone(ax, y, zz, base, tip, 0.125, 0.018) / sq;
  const hollow =
    roundCone(ax, y, (z - 0.125) * sq + 0.09, [0.175, 1.5, 0.1], [0.255, 1.74, 0.075], 0.085, 0.012) / sq;
  return ssub(outer, hollow, 0.015);
}

export function catField(x, y, z) {
  const ax = Math.abs(x);
  // Body: an egg, a wider seat, and a chest pushed forward.
  let d = ellipsoid(x, y, z, 0, 0.52, -0.02, 0.36, 0.52, 0.4);
  d = smin(d, ellipsoid(x, y, z, 0, 0.3, -0.1, 0.44, 0.3, 0.46), 0.15);
  d = smin(d, ellipsoid(x, y, z, 0, 0.8, 0.1, 0.28, 0.3, 0.28), 0.12);
  // Haunches and hind paws.
  d = smin(d, ellipsoid(ax, y, z, 0.3, 0.28, -0.1, 0.2, 0.27, 0.36), 0.1);
  d = smin(d, ellipsoid(ax, y, z, 0.32, 0.05, 0.16, 0.09, 0.055, 0.15), 0.06);
  // Front legs and paws.
  d = smin(d, roundCone(ax, y, z, [0.13, 0.7, 0.2], [0.12, 0.1, 0.3], 0.09, 0.075), 0.08);
  d = smin(d, ellipsoid(ax, y, z, 0.12, 0.055, 0.36, 0.085, 0.055, 0.12), 0.05);
  // Head: skull, wide cheeks, whisker pads, nose, ears.
  let h = smin(
    ellipsoid(x, y, z, 0, 1.3, 0.14, 0.33, 0.29, 0.29),
    ellipsoid(x, y, z, 0, 1.21, 0.19, 0.35, 0.19, 0.23),
    0.1,
  );
  h = smin(h, ellipsoid(ax, y, z, 0.055, 1.17, 0.38, 0.075, 0.065, 0.06), 0.05);
  h = smin(h, ellipsoid(x, y, z, 0, 1.225, 0.425, 0.038, 0.026, 0.03), 0.03);
  h = smin(h, ear(ax, y, z), 0.05);
  // Eyes: shallow almond sockets.
  h = ssub(h, ellipsoid(ax, y, z, 0.125, 1.325, 0.425, 0.068, 0.042, 0.05), 0.02);
  d = smin(d, h, 0.1);
  // Tail (skipped where it cannot change the result).
  const tb = boxDist(TAIL_BOX, x, y, z);
  d = smin(d, tb > 0.2 ? tb : tube(x, y, z, TAIL), 0.04);
  // Flat underside.
  return sint(d, -y, 0.02);
}

/** Bounds that hold the whole cat, for the mesher's grid. */
export const CAT_BOUNDS = [-0.7, -0.02, -0.72, 0.7, 1.86, 0.66];
