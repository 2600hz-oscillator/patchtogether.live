// 3D signed-distance helpers for the TOYBOX model generator. A "field" is a
// plain function (x, y, z) → signed distance (negative inside). These are the
// standard, widely published SDF formulas (sphere, capsule, round cone,
// smooth min/max, rounded extrusion), written out here for this generator.

/** Smooth union of two distances with blend radius k (polynomial smooth min). */
export function smin(a, b, k) {
  if (k <= 0) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

/** Smooth subtraction: carve b out of a with blend radius k. */
export function ssub(a, b, k) {
  return -smin(-a, b, k);
}

/** Smooth intersection. */
export function sint(a, b, k) {
  return -smin(-a, -b, k);
}

export function sphere(x, y, z, cx, cy, cz, r) {
  return Math.hypot(x - cx, y - cy, z - cz) - r;
}

/** Ellipsoid (approximate distance, exact surface): the common
 *  k0·(k0 − 1)/k1 bound. */
export function ellipsoid(x, y, z, cx, cy, cz, rx, ry, rz) {
  const px = x - cx;
  const py = y - cy;
  const pz = z - cz;
  const k0 = Math.hypot(px / rx, py / ry, pz / rz);
  const k1 = Math.hypot(px / (rx * rx), py / (ry * ry), pz / (rz * rz));
  if (k1 < 1e-12) return -Math.min(rx, ry, rz);
  return (k0 * (k0 - 1)) / k1;
}

/** Round cone: a capsule from a (radius ra) to b (radius rb). */
export function roundCone(x, y, z, a, b, ra, rb) {
  const bax = b[0] - a[0];
  const bay = b[1] - a[1];
  const baz = b[2] - a[2];
  const l2 = bax * bax + bay * bay + baz * baz;
  const rr = ra - rb;
  const a2 = l2 - rr * rr;
  const il2 = 1 / l2;
  const pax = x - a[0];
  const pay = y - a[1];
  const paz = z - a[2];
  const yy = pax * bax + pay * bay + paz * baz;
  const zz = yy - l2;
  const qx = pax * l2 - bax * yy;
  const qy = pay * l2 - bay * yy;
  const qz = paz * l2 - baz * yy;
  const x2 = qx * qx + qy * qy + qz * qz;
  const y2 = yy * yy * l2;
  const z2 = zz * zz * l2;
  const k = Math.sign(rr) * rr * rr * x2;
  if (Math.sign(zz) * a2 * z2 > k) return Math.sqrt(x2 + z2) * il2 - rb;
  if (Math.sign(yy) * a2 * y2 < k) return Math.sqrt(x2 + y2) * il2 - ra;
  return (Math.sqrt(x2 * a2 * il2) + yy * rr) * il2 - ra;
}

/** A tube along a polyline [[x, y, z, r], …] (tapered capsules, union). */
export function tube(x, y, z, pts) {
  let best = Infinity;
  for (let i = 0; i + 1 < pts.length; i++) {
    const p = pts[i];
    const q = pts[i + 1];
    const d = roundCone(x, y, z, p, q, p[3], q[3]);
    if (d < best) best = d;
  }
  return best;
}

/** Extrude a 2D shape (shape.dist(x, y)) to a slab |z| ≤ halfDepth with every
 *  edge rounded by `bevel`. The outline at z = 0 is exactly the 2D outline;
 *  the flat faces sit at z = ±halfDepth. `dist2` lets the caller hand in a
 *  cached/interpolated 2D distance. */
export function extrudeField(dist2, halfDepth, bevel) {
  return (x, y, z) => {
    const wx = dist2(x, y) + bevel;
    const wy = Math.abs(z) - halfDepth + bevel;
    const inside = Math.min(Math.max(wx, wy), 0);
    const outside = Math.hypot(Math.max(wx, 0), Math.max(wy, 0));
    return inside + outside - bevel;
  };
}

/** Central-difference gradient of a field (not normalised). */
export function gradient(f, x, y, z, h) {
  return [
    f(x + h, y, z) - f(x - h, y, z),
    f(x, y + h, z) - f(x, y - h, z),
    f(x, y, z + h) - f(x, y, z - h),
  ];
}
