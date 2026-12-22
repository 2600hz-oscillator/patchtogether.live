// PICTURE surfaces (toybox-pictures.ts): the catalog, the files it points at,
// their licence rows, the SURFACE select's value encoding, and pins that keep
// every existing OBJ look byte-for-byte the same in BOTH renderers.
//
// The pins: each OBJ shader is pinned by the SHA-256 of its text with the
// picture insertions (between `// >>> PICTURE` and `// <<< PICTURE`) removed.
// The four hashes were taken from the shaders as they were before pictures
// existed, so a change to any existing line of an OBJ shader fails here. If you
// mean to change an OBJ shader, re-pin on purpose and say why in the PR.

import { describe, it, expect } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { resolve, join } from 'node:path';
import {
  PICTURE_GLSL,
  PICTURE_VALUE_PREFIX,
  TOYBOX_PICTURES,
  getPicture,
  parseSurfaceSelectValue,
  pictureSelectValue,
  surfaceSelectValue,
} from './toybox-pictures';
import { MATCAP_GLSL } from './toybox-matcap';
import { LAYER_COUNT } from './toybox-content';
import { LAYER_INPUT_SOURCE } from './toybox-combine-graph';
import {
  __OBJ_VERT_SRC_FOR_TEST as MAIN_VERT,
  __OBJ_FRAG_SRC_FOR_TEST as MAIN_FRAG,
} from './modules/toybox';
import {
  __WORKER_OBJ_VERT_SRC_FOR_TEST as WORKER_VERT,
  __WORKER_OBJ_FRAG_SRC_FOR_TEST as WORKER_FRAG,
} from './worker/toybox-worker-handle';

const STATIC_ROOT = resolve(__dirname, '../../../static');
const PICTURES_DIR = join(STATIC_ROOT, 'toybox', 'pictures');
const LICENSES = readFileSync(join(STATIC_ROOT, 'toybox', 'LICENSES.md'), 'utf8');

/** The ids that shipped first, in order. Saved racks name these: append only. */
const SHIPPED_IDS = ['rust', 'brick', 'denim', 'knit', 'mossy-rock', 'leather'];

const MAX_FILE_BYTES = 160 * 1024;
const MAX_TOTAL_BYTES = 640 * 1024;

// ---------------- helpers ----------------

const MARKED = /\n[ \t]*\/\/ >>> PICTURE[^\n]*\n[\s\S]*?\n[ \t]*\/\/ <<< PICTURE[^\n]*/g;

/** The shader as it would be without pictures: insertions removed, the shared
 *  MATCAP_GLSL chunk replaced by a token (it has its own pins in
 *  toybox-matcap.test.ts), and the look count in the uMatcap comment
 *  normalised (it grows when a look is appended). */
function withoutPictures(src: string): string {
  return src
    .replace(MARKED, '')
    .replace(MATCAP_GLSL, '<MATCAP_GLSL>')
    .replace(/style index 0\.\.\d+/, 'style index 0..N');
}

function sha256(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex');
}

/** Width and height from a baseline or progressive JPEG's SOF segment. */
function jpegInfo(b: Buffer): { width: number; height: number; appMarkers: number[] } {
  expect(b[0] === 0xff && b[1] === 0xd8, 'starts with SOI').toBe(true);
  expect(b[b.length - 2] === 0xff && b[b.length - 1] === 0xd9, 'ends with EOI').toBe(true);
  const appMarkers: number[] = [];
  let i = 2;
  while (i < b.length) {
    expect(b[i], `marker at ${i}`).toBe(0xff);
    const m = b[i + 1]!;
    const len = b.readUInt16BE(i + 2);
    if (m >= 0xe0 && m <= 0xef) appMarkers.push(m - 0xe0);
    if (m === 0xc0 || m === 0xc1 || m === 0xc2) {
      return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7), appMarkers };
    }
    i += 2 + len;
  }
  throw new Error('no SOF segment');
}

// ---------------- the catalog ----------------

describe('picture catalog', () => {
  it('keeps the shipped ids first, in order (saved racks name them)', () => {
    expect(TOYBOX_PICTURES.slice(0, SHIPPED_IDS.length).map((p) => p.id)).toEqual(SHIPPED_IDS);
  });

  it('has unique ids and labels, plain short labels, and sane tiles', () => {
    const ids = TOYBOX_PICTURES.map((p) => p.id);
    const labels = TOYBOX_PICTURES.map((p) => p.label);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
    for (const p of TOYBOX_PICTURES) {
      expect(p.id, p.id).toMatch(/^[a-z][a-z-]*[a-z]$/);
      expect(p.label, p.id).toMatch(/^[A-Z][A-Z ]{1,11}$/);
      expect(p.url, p.id).toBe(`/toybox/pictures/${p.id}.jpg`);
      expect(Number.isFinite(p.tile) && p.tile > 0 && p.tile <= 4, `${p.id} tile`).toBe(true);
    }
  });

  it('getPicture resolves known ids only', () => {
    for (const p of TOYBOX_PICTURES) expect(getPicture(p.id)).toBe(p);
    for (const junk of [undefined, null, '', 'RUST', 'rust ', 3, {}, 'picture:rust']) {
      expect(getPicture(junk), String(junk)).toBeUndefined();
    }
  });
});

// ---------------- the files ----------------

describe('picture files', () => {
  const sizes = TOYBOX_PICTURES.map((p) => {
    const path = join(STATIC_ROOT, p.url);
    return { p, path, bytes: existsSync(path) ? readFileSync(path) : null };
  });

  it('every picture is a 512 × 512 JPEG with no EXIF/XMP/ICC block, within the size budget', () => {
    let total = 0;
    for (const { p, bytes } of sizes) {
      expect(bytes, `${p.url} is missing`).not.toBeNull();
      const info = jpegInfo(bytes!);
      expect([info.width, info.height], p.id).toEqual([512, 512]);
      // Only APP0 (JFIF) / APP14 (Adobe) may remain: metadata was stripped.
      expect(info.appMarkers.filter((n) => n !== 0 && n !== 14), `${p.id} metadata`).toEqual([]);
      expect(bytes!.length, `${p.id} bytes`).toBeLessThanOrEqual(MAX_FILE_BYTES);
      total += bytes!.length;
    }
    expect(total).toBeLessThanOrEqual(MAX_TOTAL_BYTES);
  });

  it('no file sits in pictures/ without a catalog entry', () => {
    const files = readdirSync(PICTURES_DIR).filter((f) => !f.startsWith('.'));
    expect(files.sort()).toEqual(TOYBOX_PICTURES.map((p) => `${p.id}.jpg`).sort());
  });

  it('every picture has a CC0 row in LICENSES.md with its source URL', () => {
    for (const p of TOYBOX_PICTURES) {
      const row = LICENSES.split('\n').find((l) => l.startsWith(`| \`pictures/${p.id}.jpg\``));
      expect(row, `${p.id}: no LICENSES.md row`).toBeDefined();
      expect(row!, p.id).toContain('| CC0-1.0 |');
      expect(row!, p.id).toMatch(/\| https:\/\/(polyhaven\.com|ambientcg\.com)\/a\/\S+ \|$/);
    }
  });
});

// ---------------- the SURFACE select ----------------

describe('SURFACE select values', () => {
  it('round-trips every picture', () => {
    for (const p of TOYBOX_PICTURES) {
      const v = pictureSelectValue(p.id);
      expect(v.startsWith(PICTURE_VALUE_PREFIX)).toBe(true);
      expect(parseSurfaceSelectValue(v)).toEqual({ picture: p.id });
      expect(surfaceSelectValue({ surfacePicture: p.id, surfaceSource: -1 })).toBe(v);
    }
  });

  it('keeps the numeric choices it always had', () => {
    const numeric = [-1, LAYER_INPUT_SOURCE, ...Array.from({ length: LAYER_COUNT }, (_, i) => i)];
    for (const n of numeric) {
      expect(parseSurfaceSelectValue(String(n))).toEqual({ source: n });
      expect(surfaceSelectValue({ surfaceSource: n })).toBe(String(n));
    }
    // An old material with no surface fields reads as MATCAP.
    expect(surfaceSelectValue({})).toBe('-1');
  });

  it('an unknown picture reads and parses as MATCAP / the stored source', () => {
    expect(parseSurfaceSelectValue(`${PICTURE_VALUE_PREFIX}nope`)).toEqual({ source: -1 });
    expect(surfaceSelectValue({ surfacePicture: 'nope', surfaceSource: 2 })).toBe('2');
    expect(surfaceSelectValue({ surfacePicture: 'nope' })).toBe('-1');
  });
});

// ---------------- the shaders ----------------

const SHADERS = {
  'main-thread vertex': MAIN_VERT,
  'main-thread fragment': MAIN_FRAG,
  'worker vertex': WORKER_VERT,
  'worker fragment': WORKER_FRAG,
} as const;

/** SHA-256 of withoutPictures(shader). Taken from the shaders at 6894e80
 *  (just before pictures) and checked equal to today's text outside the markers. */
const PINS: Record<keyof typeof SHADERS, string> = {
  'main-thread vertex': '659899d160a6ebc3121b2d1df1c73af48755fc6ad8eb5c736fad2dd68e8ef814',
  'main-thread fragment': '176f8f64edfe8766c0dda6f5fa744133180a74fdbc41358bc5541bc8bcb74fa1',
  'worker vertex': 'c8ee1c3efcbf52420310363de9540381bb2362702436d49c0298eb956e7874d7',
  'worker fragment': '314125e6b8b13de73451c773577c627d82f719c50c114bc6fc9d588c1ee0badf',
};

describe('OBJ shaders keep every existing look', () => {
  for (const [name, src] of Object.entries(SHADERS) as [keyof typeof SHADERS, string][]) {
    it(`${name}: the text outside the PICTURE markers is unchanged`, () => {
      expect(sha256(withoutPictures(src)), `${name} changed outside the PICTURE markers`).toBe(PINS[name]);
    });
    it(`${name}: markers are balanced and nothing is left to interpolate`, () => {
      expect((src.match(/\/\/ >>> PICTURE/g) ?? []).length).toBe((src.match(/\/\/ <<< PICTURE/g) ?? []).length);
      expect(withoutPictures(src)).not.toContain('PICTURE');
      expect(src).not.toContain('${');
    });
  }

  it('both fragment shaders wrap the picture the same way, only when asked', () => {
    for (const frag of [MAIN_FRAG, WORKER_FRAG]) {
      expect(frag).toContain(PICTURE_GLSL);
      expect(frag).toContain('in vec3 vObjNormal;');
      expect(frag).toMatch(/uniform int uUsePicture;/);
      expect(frag).toMatch(/uniform float uPictureTile;/);
      expect(frag).toContain('if (uUsePicture == 1) {');
      expect(frag).toContain('pictureTriplanar(uSurface, vObjPos, vObjNormal, uPictureTile)');
      expect(frag).toContain('outc = mix(mat, pictureLit(pic, mat), clamp(uSurfaceMix, 0.0, 1.0));');
    }
    for (const vert of [MAIN_VERT, WORKER_VERT]) {
      expect(vert).toContain('out vec3 vObjNormal;');
      expect(vert).toMatch(/vObjNormal = (n|aNormal);/);
    }
  });

  it('PICTURE_GLSL lights the picture with the look at the documented gain', () => {
    expect(PICTURE_GLSL).toContain('vec3 pictureTriplanar(sampler2D tex, vec3 p, vec3 n, float k)');
    expect(PICTURE_GLSL).toContain('return picture * look * 1.8;');
  });
});
