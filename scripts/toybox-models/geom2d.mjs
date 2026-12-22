// 2D shapes for the TOYBOX model generator (scripts/toybox-models/generate.mjs).
//
// Every shape here answers one question: the SIGNED distance from a point to
// its outline (negative inside). The extruder turns that into a solid with a
// rounded bevel, so a shape only has to be right about its outline.
//
// Two kinds of shape:
//   - polygonShape: filled outlines (font glyphs, our own Bézier drawings).
//     Each PIECE is filled by the nonzero rule on its own, and pieces are
//     joined by taking the smallest distance. Joining pieces that way (and not
//     by running nonzero over all outlines at once) matters: where two shaped
//     letters overlap, the edge of one letter sits inside the other, and a
//     plain nearest-edge distance would cut a groove along it on the face.
//   - strokeShape: a pen line of varying width along a path, built from
//     capsules whose radius changes from one end to the other.

/** Flatten SVG-style path commands into closed contours.
 *  cmds: [{ type: 'M'|'L'|'Q'|'C'|'Z', values: number[] }] (harfbuzz's
 *  glyphToJson shape). `map(x, y)` places each point; `tol` is the largest
 *  allowed gap between a curve and its chords, in mapped units. */
export function flattenPath(cmds, map, tol) {
  const contours = [];
  let cur = null;
  let px = 0;
  let py = 0;
  const push = (x, y) => {
    const [mx, my] = map(x, y);
    cur.push(mx, my);
  };
  for (const c of cmds) {
    const v = c.values;
    switch (c.type) {
      case 'M':
        if (cur && cur.length >= 6) contours.push(cur);
        cur = [];
        px = v[0];
        py = v[1];
        push(px, py);
        break;
      case 'L':
        px = v[0];
        py = v[1];
        push(px, py);
        break;
      case 'Q': {
        const [cx, cy, x, y] = v;
        const [a, b, d] = [map(px, py), map(cx, cy), map(x, y)];
        const dd = Math.hypot(a[0] - 2 * b[0] + d[0], a[1] - 2 * b[1] + d[1]);
        const n = Math.max(1, Math.ceil(Math.sqrt(dd / (8 * tol))));
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const u = 1 - t;
          push(u * u * px + 2 * u * t * cx + t * t * x, u * u * py + 2 * u * t * cy + t * t * y);
        }
        px = x;
        py = y;
        break;
      }
      case 'C': {
        const [c1x, c1y, c2x, c2y, x, y] = v;
        const [a, b, e, d] = [map(px, py), map(c1x, c1y), map(c2x, c2y), map(x, y)];
        const dd = Math.max(
          Math.hypot(a[0] - 2 * b[0] + e[0], a[1] - 2 * b[1] + e[1]),
          Math.hypot(b[0] - 2 * e[0] + d[0], b[1] - 2 * e[1] + d[1]),
        );
        const n = Math.max(1, Math.ceil(Math.sqrt((3 * dd) / (4 * tol))));
        for (let i = 1; i <= n; i++) {
          const t = i / n;
          const u = 1 - t;
          push(
            u * u * u * px + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x,
            u * u * u * py + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y,
          );
        }
        px = x;
        py = y;
        break;
      }
      case 'Z':
        if (cur && cur.length >= 6) contours.push(cur);
        cur = null;
        break;
      default:
        throw new Error(`flattenPath: unsupported command ${c.type}`);
    }
  }
  if (cur && cur.length >= 6) contours.push(cur);
  // Drop a closing point that repeats the first one.
  for (const k of contours) {
    const n = k.length;
    if (Math.hypot(k[0] - k[n - 2], k[1] - k[n - 1]) < 1e-9) k.length = n - 2;
  }
  return contours;
}

/** Signed area of a flat [x0,y0,x1,y1,…] contour (positive = counter-clockwise). */
export function contourArea(k) {
  let a = 0;
  const n = k.length / 2;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    a += k[2 * i] * k[2 * j + 1] - k[2 * j] * k[2 * i + 1];
  }
  return a / 2;
}

function bboxOf(contours) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const k of contours) {
    for (let i = 0; i < k.length; i += 2) {
      if (k[i] < b[0]) b[0] = k[i];
      if (k[i + 1] < b[1]) b[1] = k[i + 1];
      if (k[i] > b[2]) b[2] = k[i];
      if (k[i + 1] > b[3]) b[3] = k[i + 1];
    }
  }
  return b;
}

function boxDist(b, x, y) {
  const dx = Math.max(b[0] - x, 0, x - b[2]);
  const dy = Math.max(b[1] - y, 0, y - b[3]);
  return Math.hypot(dx, dy);
}

/** A filled shape made of PIECES, each a list of closed contours filled by the
 *  nonzero rule. Pieces join by union (smallest signed distance). */
export function polygonShape(pieces) {
  const ps = pieces
    .map((contours) => {
      const segs = [];
      for (const k of contours) {
        const n = k.length / 2;
        for (let i = 0; i < n; i++) {
          const j = (i + 1) % n;
          segs.push(k[2 * i], k[2 * i + 1], k[2 * j], k[2 * j + 1]);
        }
      }
      return { contours, segs: Float64Array.from(segs), bbox: bboxOf(contours) };
    })
    .filter((p) => p.segs.length > 0);
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of ps) {
    bounds[0] = Math.min(bounds[0], p.bbox[0]);
    bounds[1] = Math.min(bounds[1], p.bbox[1]);
    bounds[2] = Math.max(bounds[2], p.bbox[2]);
    bounds[3] = Math.max(bounds[3], p.bbox[3]);
  }

  function pieceDist(p, x, y) {
    const s = p.segs;
    let best = Infinity;
    let wind = 0;
    for (let i = 0; i < s.length; i += 4) {
      const ax = s[i];
      const ay = s[i + 1];
      const bx = s[i + 2];
      const by = s[i + 3];
      const ex = bx - ax;
      const ey = by - ay;
      const wx = x - ax;
      const wy = y - ay;
      const ll = ex * ex + ey * ey;
      const t = ll > 0 ? Math.max(0, Math.min(1, (wx * ex + wy * ey) / ll)) : 0;
      const dx = wx - ex * t;
      const dy = wy - ey * t;
      const d2 = dx * dx + dy * dy;
      if (d2 < best) best = d2;
      // Nonzero winding: count signed crossings of a ray toward +x.
      if (ay <= y) {
        if (by > y && ex * wy - ey * wx > 0) wind++;
      } else if (by <= y && ex * wy - ey * wx < 0) {
        wind--;
      }
    }
    const d = Math.sqrt(best);
    return wind !== 0 ? -d : d;
  }

  return {
    bounds,
    pieces: ps,
    dist(x, y) {
      let best = Infinity;
      for (const p of ps) {
        // A piece can only win if the point is inside its box or closer to
        // the box than the best distance so far.
        const bd = boxDist(p.bbox, x, y);
        if (bd > 0 && bd >= best) continue;
        const d = pieceDist(p, x, y);
        if (d < best) best = d;
      }
      return best;
    },
  };
}

/** Signed distance to a capsule whose radius goes from ra (at a) to rb (at b).
 *  Exact for both the straight flanks and the round ends. */
function unevenCapsule(px, py, ax, ay, bx, by, ra, rb) {
  let qx = px - ax;
  let qy = py - ay;
  const ex = bx - ax;
  const ey = by - ay;
  const h = ex * ex + ey * ey;
  if (h < 1e-18) return Math.hypot(qx, qy) - Math.max(ra, rb);
  // Rotate into the segment's frame (y along the segment), scaled by 1/h.
  const ux = Math.abs((qx * ey - qy * ex) / h);
  const uy = (qx * ex + qy * ey) / h;
  qx = ux;
  qy = uy;
  const b = ra - rb;
  const cx = Math.sqrt(Math.max(h - b * b, 0));
  const cy = b;
  const k = cx * qy - cy * qx;
  const m = cx * qx + cy * qy;
  const n = qx * qx + qy * qy;
  if (k < 0) return Math.sqrt(h * n) - ra;
  if (k > cx) return Math.sqrt(h * (n + 1 - 2 * qy)) - rb;
  return m - ra;
}

/** A pen line: `strokes` is a list of point lists [[x, y, r], …] (r = pen
 *  radius at that point); consecutive points become tapered capsules. `dots`
 *  adds filled circles [x, y, r]. Everything joins by union. */
export function strokeShape(strokes, dots = []) {
  const segs = [];
  for (const pts of strokes) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [ax, ay, ra] = pts[i];
      const [bx, by, rb] = pts[i + 1];
      const r = Math.max(ra, rb);
      segs.push({
        ax, ay, bx, by, ra, rb, r,
        box: [Math.min(ax, bx) - r, Math.min(ay, by) - r, Math.max(ax, bx) + r, Math.max(ay, by) + r],
      });
    }
  }
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of segs) {
    bounds[0] = Math.min(bounds[0], s.box[0]);
    bounds[1] = Math.min(bounds[1], s.box[1]);
    bounds[2] = Math.max(bounds[2], s.box[2]);
    bounds[3] = Math.max(bounds[3], s.box[3]);
  }
  for (const [x, y, r] of dots) {
    bounds[0] = Math.min(bounds[0], x - r);
    bounds[1] = Math.min(bounds[1], y - r);
    bounds[2] = Math.max(bounds[2], x + r);
    bounds[3] = Math.max(bounds[3], y + r);
  }
  return {
    bounds,
    dist(x, y) {
      let best = Infinity;
      for (const [cx, cy, r] of dots) best = Math.min(best, Math.hypot(x - cx, y - cy) - r);
      for (const s of segs) {
        // The capsule lies inside its box, so outside the box the box distance
        // is a lower bound; inside it, -r is.
        const bd = boxDist(s.box, x, y);
        if ((bd > 0 ? bd : -s.r) >= best) continue;
        const d = unevenCapsule(x, y, s.ax, s.ay, s.bx, s.by, s.ra, s.rb);
        if (d < best) best = d;
      }
      return best;
    },
  };
}

/** Union of 2D shapes (smallest signed distance). */
export function unionShape(shapes) {
  const bounds = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of shapes) {
    bounds[0] = Math.min(bounds[0], s.bounds[0]);
    bounds[1] = Math.min(bounds[1], s.bounds[1]);
    bounds[2] = Math.max(bounds[2], s.bounds[2]);
    bounds[3] = Math.max(bounds[3], s.bounds[3]);
  }
  return {
    bounds,
    dist(x, y) {
      let best = Infinity;
      for (const s of shapes) {
        const bd = boxDist(s.bounds, x, y);
        if (bd > 0 && bd >= best) continue;
        best = Math.min(best, s.dist(x, y));
      }
      return best;
    },
  };
}

/** Sample a cubic Bézier [p0, p1, p2, p3] (each [x, y]) at n+1 even steps of t. */
export function cubicPoints(p0, p1, p2, p3, n) {
  const out = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

/** An ellipse outline as a flat contour (counter-clockwise). */
export function ellipseContour(cx, cy, rx, ry, angle, n = 96) {
  const k = [];
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  for (let i = 0; i < n; i++) {
    const t = (i / n) * Math.PI * 2;
    const x = Math.cos(t) * rx;
    const y = Math.sin(t) * ry;
    k.push(cx + x * c - y * s, cy + x * s + y * c);
  }
  return k;
}
