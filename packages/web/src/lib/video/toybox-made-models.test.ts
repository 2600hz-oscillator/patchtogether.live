// Sanity checks for the OBJ models this project makes itself
// (scripts/toybox-models/generate.mjs): CAT, MUSIC NOTE, TREBLE CLEF and
// INSHALLAH. Reads the committed files off disk, so a regenerated model that
// broke one of these rules fails here, not as a blank layer in the browser.
//
// What this cannot see: whether a model LOOKS like a cat. The browser test
// (e2e toybox-new-content.spec.ts) proves each one draws a lit silhouette;
// the PR pictures are the look check.

import { describe, it, expect } from 'vitest';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseObj } from './obj-parse';

const STATIC_ROOT = resolve(__dirname, '../../../static');
const manifest = JSON.parse(readFileSync(join(STATIC_ROOT, 'toybox', 'manifest.json'), 'utf8')) as {
  models: Array<{ id: string; obj?: string; label: string; matcap?: number; license?: string }>;
};

const MADE_HERE = ['cat', 'music-note', 'treble-clef', 'inshallah'];
const MAX_BYTES = 300 * 1024;
const MAX_TRIANGLES = 6000;

interface RawObj {
  v: number[][];
  vt: number[][];
  vn: number[][];
  f: number[][][]; // per face: per corner [v, vt, vn] (1-based as written)
  header: string[];
}

function readRaw(src: string): RawObj {
  const out: RawObj = { v: [], vt: [], vn: [], f: [], header: [] };
  for (const line of src.split('\n')) {
    const t = line.trim().split(/\s+/);
    if (t[0] === '#') out.header.push(line);
    else if (t[0] === 'v') out.v.push(t.slice(1).map(Number));
    else if (t[0] === 'vt') out.vt.push(t.slice(1).map(Number));
    else if (t[0] === 'vn') out.vn.push(t.slice(1).map(Number));
    else if (t[0] === 'f') out.f.push(t.slice(1).map((c) => c.split('/').map(Number)));
  }
  return out;
}

const sub = (a: number[], b: number[]) => [a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!];
const cross = (a: number[], b: number[]) => [
  a[1]! * b[2]! - a[2]! * b[1]!,
  a[2]! * b[0]! - a[0]! * b[2]!,
  a[0]! * b[1]! - a[1]! * b[0]!,
];
const dot = (a: number[], b: number[]) => a[0]! * b[0]! + a[1]! * b[1]! + a[2]! * b[2]!;

describe('TOYBOX models made by this project', () => {
  it('each is listed once in the manifest with an OBJ, a label, a matcap and a license tag', () => {
    for (const id of MADE_HERE) {
      const entries = manifest.models.filter((m) => m.id === id);
      expect(entries, id).toHaveLength(1);
      const m = entries[0]!;
      expect(m.obj, id).toBe(`/toybox/models/${id}.obj`);
      expect(m.label.length, id).toBeGreaterThan(0);
      expect(Number.isInteger(m.matcap), id).toBe(true);
      expect(m.license?.length, id).toBeGreaterThan(0);
    }
  });

  for (const id of MADE_HERE) {
    describe(id, () => {
      const path = join(STATIC_ROOT, 'toybox', 'models', `${id}.obj`);
      const src = readFileSync(path, 'utf8');
      const raw = readRaw(src);

      it('is small (under 300 KB) and says it is generated', () => {
        expect(statSync(path).size).toBeLessThan(MAX_BYTES);
        expect(raw.header.join('\n')).toContain('scripts/toybox-models/generate.mjs');
      });

      it('has one position, UV and normal per vertex, all finite', () => {
        expect(raw.v.length).toBeGreaterThan(100);
        expect(raw.vt.length).toBe(raw.v.length);
        expect(raw.vn.length).toBe(raw.v.length);
        for (const row of [...raw.v, ...raw.vn]) {
          expect(row).toHaveLength(3);
          for (const x of row) expect(Number.isFinite(x)).toBe(true);
        }
        for (const row of raw.vt) {
          expect(row).toHaveLength(2);
          for (const x of row) expect(Number.isFinite(x)).toBe(true);
        }
      });

      it('normals are unit length', () => {
        let worst = 0;
        for (const n of raw.vn) worst = Math.max(worst, Math.abs(Math.hypot(n[0]!, n[1]!, n[2]!) - 1));
        // Written with 4 decimals, so a unit vector can be off by ~2e-4.
        expect(worst).toBeLessThan(1e-3);
      });

      it('UVs stay in [0, 1] (the cat is cut along its seam, not wrapped past it)', () => {
        for (const [u, v] of raw.vt) {
          expect(u!).toBeGreaterThanOrEqual(0);
          expect(u!).toBeLessThanOrEqual(1);
          expect(v!).toBeGreaterThanOrEqual(0);
          expect(v!).toBeLessThanOrEqual(1);
        }
      });

      it('every face is a triangle whose indices are in range', () => {
        expect(raw.f.length).toBeGreaterThan(100);
        expect(raw.f.length).toBeLessThanOrEqual(MAX_TRIANGLES);
        for (const face of raw.f) {
          expect(face).toHaveLength(3);
          for (const [p, t, n] of face) {
            for (const [i, count] of [
              [p, raw.v.length],
              [t, raw.vt.length],
              [n, raw.vn.length],
            ] as const) {
              expect(Number.isInteger(i)).toBe(true);
              expect(i!).toBeGreaterThanOrEqual(1);
              expect(i!).toBeLessThanOrEqual(count);
            }
          }
        }
      });

      it('is centred on the origin with its longest side 2 units (a centred spin pivot)', () => {
        const lo = [Infinity, Infinity, Infinity];
        const hi = [-Infinity, -Infinity, -Infinity];
        for (const p of raw.v) {
          for (let a = 0; a < 3; a++) {
            lo[a] = Math.min(lo[a]!, p[a]!);
            hi[a] = Math.max(hi[a]!, p[a]!);
          }
        }
        for (let a = 0; a < 3; a++) expect(Math.abs(lo[a]! + hi[a]!) / 2).toBeLessThan(2e-3);
        const ext = Math.max(hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!);
        expect(Math.abs(ext - 2)).toBeLessThan(2e-3);
      });

      it('faces wind outward and agree with their vertex normals', () => {
        // A closed surface wound outward encloses a positive volume.
        let volume = 0;
        let agree = 0;
        for (const face of raw.f) {
          const [a, b, c] = face.map(([p]) => raw.v[p! - 1]!);
          volume += dot(a!, cross(b!, c!)) / 6;
          const fn = cross(sub(b!, a!), sub(c!, a!));
          const vn = face.map(([, , n]) => raw.vn[n! - 1]!).reduce((s, n) => [s[0]! + n[0]!, s[1]! + n[1]!, s[2]! + n[2]!]);
          if (dot(fn, vn) > 0) agree++;
        }
        expect(volume).toBeGreaterThan(0);
        expect(agree / raw.f.length).toBeGreaterThan(0.99);
      });

      it('loads through the TOYBOX OBJ parser with smooth normals and its own UVs', () => {
        const mesh = parseObj(src);
        expect(mesh.triangleCount).toBe(raw.f.length);
        // The file is already framed, so the loader's auto-fit is ~identity.
        expect(Math.abs(mesh.frame.scale - 1)).toBeLessThan(2e-3);
        for (const c of mesh.frame.center) expect(Math.abs(c)).toBeLessThan(2e-3);
      });
    });
  }
});
