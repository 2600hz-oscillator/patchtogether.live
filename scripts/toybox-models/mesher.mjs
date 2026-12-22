// Field → triangle mesh → Wavefront OBJ, for the TOYBOX model generator.
//
//   1. sample the signed-distance field on a regular grid,
//   2. surface nets: one vertex per grid cell the surface passes through,
//      one quad per grid edge it crosses (a closed, watertight mesh),
//   3. pull every vertex onto the true surface with a few Newton steps,
//   4. simplify with meshoptimizer (MIT) to a small triangle budget,
//   5. normals from the field's gradient (smooth, exact for the shape),
//   6. UVs (planar for the flat pieces, cylindrical for the cat),
//   7. centre the bounding box on the origin, longest side 2 units (the same
//      fit TOYBOX's OBJ loader applies, so the file already looks the way it
//      will be drawn).

import { MeshoptSimplifier } from 'meshoptimizer';
import { extrudeField, gradient } from './sdf3d.mjs';

/** Sample `field` on a grid covering `bounds` ([minx,miny,minz,maxx,maxy,maxz])
 *  with spacing `step`, padded by two cells so the surface never touches the
 *  grid edge. `prepare(origin, nx, ny)` may return a faster field that is only
 *  called at grid nodes (fast(i, j, z)). */
export function sampleGrid(field, bounds, step, prepare) {
  const pad = 2 * step;
  const ox = bounds[0] - pad;
  const oy = bounds[1] - pad;
  const oz = bounds[2] - pad;
  const nx = Math.ceil((bounds[3] - bounds[0] + 2 * pad) / step) + 1;
  const ny = Math.ceil((bounds[4] - bounds[1] + 2 * pad) / step) + 1;
  const nz = Math.ceil((bounds[5] - bounds[2] + 2 * pad) / step) + 1;
  const values = new Float32Array(nx * ny * nz);
  const fast = prepare ? prepare([ox, oy, oz], nx, ny) : null;
  let o = 0;
  for (let k = 0; k < nz; k++) {
    const z = oz + k * step;
    for (let j = 0; j < ny; j++) {
      const y = oy + j * step;
      for (let i = 0; i < nx; i++) values[o++] = fast ? fast(i, j, z) : field(ox + i * step, y, z);
    }
  }
  return { values, nx, ny, nz, origin: [ox, oy, oz], step };
}

const CORNERS = [
  [0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0],
  [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1],
];
const EDGES = [
  [0, 1], [2, 3], [4, 5], [6, 7],
  [0, 2], [1, 3], [4, 6], [5, 7],
  [0, 4], [1, 5], [2, 6], [3, 7],
];

/** Naive surface nets over a sampled grid. Returns positions (Float64Array,
 *  xyz) and triangle indices wound counter-clockwise seen from outside. */
export function surfaceNets(grid) {
  const { values: F, nx, ny, nz, origin, step } = grid;
  const at = (i, j, k) => F[(k * ny + j) * nx + i];
  const cx = nx - 1;
  const cy = ny - 1;
  const cz = nz - 1;
  const cellVert = new Int32Array(cx * cy * cz).fill(-1);
  const pos = [];
  const corner = new Float64Array(8);
  for (let k = 0; k < cz; k++) {
    for (let j = 0; j < cy; j++) {
      for (let i = 0; i < cx; i++) {
        let mask = 0;
        for (let c = 0; c < 8; c++) {
          const v = at(i + CORNERS[c][0], j + CORNERS[c][1], k + CORNERS[c][2]);
          corner[c] = v;
          if (v < 0) mask |= 1 << c;
        }
        if (mask === 0 || mask === 255) continue;
        let sx = 0;
        let sy = 0;
        let sz = 0;
        let n = 0;
        for (const [a, b] of EDGES) {
          const va = corner[a];
          const vb = corner[b];
          if (va < 0 === vb < 0) continue;
          const t = va / (va - vb);
          sx += CORNERS[a][0] + t * (CORNERS[b][0] - CORNERS[a][0]);
          sy += CORNERS[a][1] + t * (CORNERS[b][1] - CORNERS[a][1]);
          sz += CORNERS[a][2] + t * (CORNERS[b][2] - CORNERS[a][2]);
          n++;
        }
        cellVert[(k * cy + j) * cx + i] = pos.length / 3;
        pos.push(
          origin[0] + (i + sx / n) * step,
          origin[1] + (j + sy / n) * step,
          origin[2] + (k + sz / n) * step,
        );
      }
    }
  }
  const cell = (i, j, k) => cellVert[(k * cy + j) * cx + i];
  const tris = [];
  const P = pos;
  const emitQuad = (a, b, c, d, axis, outward) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    // Split along the shorter diagonal.
    const d1 = dist2(P, a, c);
    const d2 = dist2(P, b, d);
    const quad = d1 <= d2 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]];
    for (const t of quad) {
      const nrm = triNormal(P, t[0], t[1], t[2]);
      if (nrm[axis] * outward < 0) tris.push(t[0], t[2], t[1]);
      else tris.push(t[0], t[1], t[2]);
    }
  };
  for (let k = 1; k < cz; k++) {
    for (let j = 1; j < cy; j++) {
      for (let i = 0; i < cx; i++) {
        // x-edge (i,j,k)–(i+1,j,k)
        const a = at(i, j, k) < 0;
        const b = at(i + 1, j, k) < 0;
        if (a !== b) {
          emitQuad(cell(i, j - 1, k - 1), cell(i, j, k - 1), cell(i, j, k), cell(i, j - 1, k), 0, a ? 1 : -1);
        }
      }
    }
  }
  for (let k = 1; k < cz; k++) {
    for (let j = 0; j < cy; j++) {
      for (let i = 1; i < cx; i++) {
        const a = at(i, j, k) < 0;
        const b = at(i, j + 1, k) < 0;
        if (a !== b) {
          emitQuad(cell(i - 1, j, k - 1), cell(i - 1, j, k), cell(i, j, k), cell(i, j, k - 1), 1, a ? 1 : -1);
        }
      }
    }
  }
  for (let k = 0; k < cz; k++) {
    for (let j = 1; j < cy; j++) {
      for (let i = 1; i < cx; i++) {
        const a = at(i, j, k) < 0;
        const b = at(i, j, k + 1) < 0;
        if (a !== b) {
          emitQuad(cell(i - 1, j - 1, k), cell(i, j - 1, k), cell(i, j, k), cell(i - 1, j, k), 2, a ? 1 : -1);
        }
      }
    }
  }
  return { positions: Float64Array.from(pos), indices: Uint32Array.from(tris) };
}

function dist2(P, a, b) {
  const dx = P[3 * a] - P[3 * b];
  const dy = P[3 * a + 1] - P[3 * b + 1];
  const dz = P[3 * a + 2] - P[3 * b + 2];
  return dx * dx + dy * dy + dz * dz;
}

function triNormal(P, a, b, c) {
  const ux = P[3 * b] - P[3 * a];
  const uy = P[3 * b + 1] - P[3 * a + 1];
  const uz = P[3 * b + 2] - P[3 * a + 2];
  const vx = P[3 * c] - P[3 * a];
  const vy = P[3 * c + 1] - P[3 * a + 1];
  const vz = P[3 * c + 2] - P[3 * a + 2];
  return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
}

/** Newton-project every vertex onto the zero set of `field`. A step is capped
 *  at `maxStep` so a vertex never jumps across a thin part. */
export function projectToSurface(positions, field, h, maxStep, iterations = 4) {
  for (let v = 0; v < positions.length; v += 3) {
    let x = positions[v];
    let y = positions[v + 1];
    let z = positions[v + 2];
    for (let it = 0; it < iterations; it++) {
      const f = field(x, y, z);
      if (Math.abs(f) < 1e-7) break;
      const g = gradient(field, x, y, z, h);
      const gl2 = (g[0] * g[0] + g[1] * g[1] + g[2] * g[2]) / (4 * h * h);
      if (gl2 < 1e-12) break;
      let s = f / gl2 / (2 * h);
      const len = Math.abs(s) * Math.sqrt(gl2) * 2 * h;
      if (len > maxStep) s *= maxStep / len;
      x -= s * g[0];
      y -= s * g[1];
      z -= s * g[2];
    }
    positions[v] = x;
    positions[v + 1] = y;
    positions[v + 2] = z;
  }
}

/** Simplify to at most `maxTriangles` with meshoptimizer, keeping the error
 *  under `maxError` (a fraction of the mesh size). Returns a compacted mesh. */
export async function simplify(mesh, maxTriangles, maxError) {
  await MeshoptSimplifier.ready;
  const pos32 = Float32Array.from(mesh.positions);
  const target = Math.min(maxTriangles * 3, mesh.indices.length);
  const [idx] = MeshoptSimplifier.simplify(mesh.indices, pos32, 3, target, maxError, []);
  return compact(mesh.positions, idx);
}

function compact(positions, indices) {
  const remap = new Map();
  const out = [];
  const idx = new Uint32Array(indices.length);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i];
    let n = remap.get(v);
    if (n === undefined) {
      n = out.length / 3;
      remap.set(v, n);
      out.push(positions[3 * v], positions[3 * v + 1], positions[3 * v + 2]);
    }
    idx[i] = n;
  }
  return { positions: Float64Array.from(out), indices: idx };
}

/** Unit normals from the field's gradient. Falls back to the area-weighted
 *  face normal where the gradient vanishes. */
export function fieldNormals(mesh, field, h) {
  const { positions: P, indices: I } = mesh;
  const nv = P.length / 3;
  const N = new Float64Array(P.length);
  const face = new Float64Array(P.length);
  for (let t = 0; t < I.length; t += 3) {
    const n = triNormal(P, I[t], I[t + 1], I[t + 2]);
    for (let c = 0; c < 3; c++) {
      face[3 * I[t + c]] += n[0];
      face[3 * I[t + c] + 1] += n[1];
      face[3 * I[t + c] + 2] += n[2];
    }
  }
  for (let v = 0; v < nv; v++) {
    let g = gradient(field, P[3 * v], P[3 * v + 1], P[3 * v + 2], h);
    let l = Math.hypot(g[0], g[1], g[2]);
    if (!(l > 1e-9)) {
      g = [face[3 * v], face[3 * v + 1], face[3 * v + 2]];
      l = Math.hypot(g[0], g[1], g[2]) || 1;
    }
    N[3 * v] = g[0] / l;
    N[3 * v + 1] = g[1] / l;
    N[3 * v + 2] = g[2] / l;
  }
  return N;
}

/** Centre the bounding box on the origin and scale the longest side to 2. */
export function normalise(mesh) {
  const P = mesh.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], P[i + a]);
      hi[a] = Math.max(hi[a], P[i + a]);
    }
  }
  const c = [0, 1, 2].map((a) => (lo[a] + hi[a]) / 2);
  const s = 2 / Math.max(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]);
  for (let i = 0; i < P.length; i += 3) {
    for (let a = 0; a < 3; a++) P[i + a] = (P[i + a] - c[a]) * s;
  }
}

/** Build per-vertex UVs. 'planar': front projection over the bounding box
 *  (u across, v up, bottom-left origin, like an authored OBJ). 'cylinder':
 *  u around the Y axis (0.5 faces the viewer, the seam runs down the back),
 *  v up. For 'cylinder' every triangle that crosses the x = 0 plane is split
 *  there, and the cut vertices at the back are doubled (u = 0 on one side,
 *  u = 1 on the other), so no triangle wraps across the seam and every u
 *  stays in [0, 1]. Returns { positions, normals, uvs, indices }. */
export function withUvs(mesh, normals, mode) {
  const P = mesh.positions;
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) {
    for (let a = 0; a < 3; a++) {
      lo[a] = Math.min(lo[a], P[i + a]);
      hi[a] = Math.max(hi[a], P[i + a]);
    }
  }
  const vOf = (y) => (y - lo[1]) / (hi[1] - lo[1]);
  // x + 0 turns -0 into +0, so a vertex on the plane sits on the x >= 0 side.
  const uOf = (x, z) => Math.atan2(x + 0, z) / (2 * Math.PI) + 0.5;
  const pos = Array.from(P);
  const nrm = Array.from(normals);
  const uvs = [];
  for (let v = 0; v < P.length / 3; v++) {
    const x = P[3 * v];
    uvs.push(mode === 'cylinder' ? uOf(x, P[3 * v + 2]) : (x - lo[0]) / (hi[0] - lo[0]), vOf(P[3 * v + 1]));
  }
  if (mode !== 'cylinder') {
    return {
      positions: Float64Array.from(pos),
      normals: Float64Array.from(nrm),
      uvs: Float64Array.from(uvs),
      indices: Uint32Array.from(mesh.indices),
    };
  }

  const addVertex = (p, n, u, v) => {
    pos.push(p[0], p[1], p[2]);
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    nrm.push(n[0] / l, n[1] / l, n[2] / l);
    uvs.push(u, v);
    return pos.length / 3 - 1;
  };
  // One cut per mesh edge, shared by both triangles on it (no cracks).
  const cuts = new Map();
  const cutVertex = (a, b, side) => {
    const key = a < b ? `${a},${b}` : `${b},${a}`;
    let c = cuts.get(key);
    if (!c) {
      const t = P[3 * a] / (P[3 * a] - P[3 * b]);
      const p = [0, 1, 2].map((k) => P[3 * a + k] + (P[3 * b + k] - P[3 * a + k]) * t);
      p[0] = 0;
      const n = [0, 1, 2].map((k) => normals[3 * a + k] + (normals[3 * b + k] - normals[3 * a + k]) * t);
      const v = vOf(p[1]);
      c = p[2] < 0
        ? { pos: addVertex(p, n, 1, v), neg: addVertex(p, n, 0, v) } // back: the seam
        : { pos: addVertex(p, n, 0.5, v), neg: -1 }; // front: one shared vertex
      if (c.neg < 0) c.neg = c.pos;
      cuts.set(key, c);
    }
    return side > 0 ? c.pos : c.neg;
  };
  const side = (v) => (P[3 * v] + 0 >= 0 ? 1 : -1);
  const out = [];
  const I = mesh.indices;
  for (let t = 0; t < I.length; t += 3) {
    let tri = [I[t], I[t + 1], I[t + 2]];
    const s = tri.map(side);
    if (s[0] === s[1] && s[1] === s[2]) {
      out.push(...tri);
      continue;
    }
    // Rotate (keeping the winding) so tri[0] is the vertex alone on its side.
    const lone = s[0] !== s[1] && s[0] !== s[2] ? 0 : s[1] !== s[0] && s[1] !== s[2] ? 1 : 2;
    tri = [tri[lone], tri[(lone + 1) % 3], tri[(lone + 2) % 3]];
    const [l, m, n] = tri;
    const sl = side(l);
    const sm = -sl;
    const pl = cutVertex(l, m, sl);
    const ql = cutVertex(l, n, sl);
    const pm = cutVertex(l, m, sm);
    const qm = cutVertex(l, n, sm);
    out.push(l, pl, ql, pm, m, n, pm, n, qm);
  }
  return {
    positions: Float64Array.from(pos),
    normals: Float64Array.from(nrm),
    uvs: Float64Array.from(uvs),
    indices: Uint32Array.from(out),
  };
}

const num = (v, d) => {
  const s = v.toFixed(d);
  // Trim trailing zeros ("0.5000" → "0.5", "-0.0000" → "0").
  const t = s.includes('.') ? s.replace(/0+$/, '').replace(/\.$/, '') : s;
  return t === '-0' ? '0' : t;
};

/** Serialise to OBJ text: v / vt / vn per vertex, faces as a/a/a triples. */
export function toObj(mesh, header) {
  const lines = header.map((h) => `# ${h}`);
  const { positions: P, normals: N, uvs: T, indices: I } = mesh;
  const nv = P.length / 3;
  for (let v = 0; v < nv; v++) lines.push(`v ${num(P[3 * v], 4)} ${num(P[3 * v + 1], 4)} ${num(P[3 * v + 2], 4)}`);
  for (let v = 0; v < nv; v++) lines.push(`vt ${num(T[2 * v], 4)} ${num(T[2 * v + 1], 4)}`);
  for (let v = 0; v < nv; v++) lines.push(`vn ${num(N[3 * v], 4)} ${num(N[3 * v + 1], 4)} ${num(N[3 * v + 2], 4)}`);
  for (let t = 0; t < I.length; t += 3) {
    const a = I[t] + 1;
    const b = I[t + 1] + 1;
    const c = I[t + 2] + 1;
    lines.push(`f ${a}/${a}/${a} ${b}/${b}/${b} ${c}/${c}/${c}`);
  }
  return `${lines.join('\n')}\n`;
}

/** Field → finished mesh. `opts`: bounds, step, maxTriangles, maxError, uv,
 *  and optionally `prepare` (see sampleGrid). */
export async function buildMesh(field, opts) {
  const grid = sampleGrid(field, opts.bounds, opts.step, opts.prepare);
  const raw = surfaceNets(grid);
  const h = opts.step * 0.25;
  projectToSurface(raw.positions, field, h, opts.step);
  const simple = await simplify(raw, opts.maxTriangles, opts.maxError);
  const normals = fieldNormals(simple, field, h);
  normalise(simple);
  const mesh = withUvs(simple, normals, opts.uv);
  return {
    mesh,
    stats: {
      grid: [grid.nx, grid.ny, grid.nz],
      rawTriangles: raw.indices.length / 3,
      triangles: mesh.indices.length / 3,
      vertices: mesh.positions.length / 3,
    },
  };
}

/** Extrude a 2D shape (geom2d) into a slab with rounded edges and mesh it.
 *  The 2D distance is sampled once per grid column, so the grid costs one
 *  outline query per (x, y), not per voxel. */
export function extrudedMesh(shape, { halfDepth, bevel, step, maxTriangles, maxError }) {
  const [x0, y0, x1, y1] = shape.bounds;
  const field = extrudeField((x, y) => shape.dist(x, y), halfDepth, bevel);
  const prepare = (origin, nx, ny) => {
    const d2 = new Float32Array(nx * ny);
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) d2[j * nx + i] = shape.dist(origin[0] + i * step, origin[1] + j * step);
    }
    const slab = extrudeField((i, j) => d2[j * nx + i], halfDepth, bevel);
    return (i, j, z) => slab(i, j, z);
  };
  return buildMesh(field, {
    bounds: [x0, y0, -halfDepth, x1, y1, halfDepth],
    step,
    maxTriangles,
    maxError,
    uv: 'planar',
    prepare,
  });
}
