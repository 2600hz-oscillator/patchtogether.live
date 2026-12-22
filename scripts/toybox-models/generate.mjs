#!/usr/bin/env node
// Generate TOYBOX's home-made OBJ models: CAT, MUSIC NOTE, TREBLE CLEF and
// INSHALLAH (إن شاء الله). Writes packages/web/static/toybox/models/<id>.obj.
//
//   flox activate -- node scripts/toybox-models/generate.mjs
//   flox activate -- node scripts/toybox-models/generate.mjs --only cat,treble-clef
//   flox activate -- node scripts/toybox-models/generate.mjs --proof <dir>
//
// --proof also writes a flat, black-on-white picture of every 2D outline
// (<id>-outline.png) and prints the shaped Arabic glyph run, so the letters
// can be checked against the same text set by a browser.
//
// How each model is made (all shapes are this project's own, except the
// Arabic letter shapes, which come from the Amiri font):
//   - every model is a signed-distance field (negative inside),
//   - the flat ones (note, clef, Arabic) are a 2D outline extruded to a slab
//     with every edge rounded,
//   - the field is meshed (surface nets), pulled onto the exact surface,
//     simplified by meshoptimizer, and given normals from the field.
// The output is deterministic: the same inputs give byte-identical files.
//
// Dependencies (root devDependencies, pinned exactly so the output repeats):
//   harfbuzzjs (MIT) for Arabic shaping, meshoptimizer (MIT) for simplifying.
// The font is downloaded once from a pinned commit of github.com/google/fonts
// and checked against its SHA-256; it is cached under node_modules/.cache and
// never committed or shipped. Amiri: SIL Open Font License 1.1.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catField, CAT_BOUNDS } from './cat.mjs';
import { inshallahShape, INSHALLAH_TEXT } from './inshallah.mjs';
import { buildMesh, extrudedMesh, toObj } from './mesher.mjs';
import { musicNoteShape } from './music-note.mjs';
import { encodeGreyPng, rasterShape } from './png.mjs';
import { trebleClefShape } from './treble-clef.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = join(ROOT, 'packages/web/static/toybox/models');
const CACHE_DIR = join(ROOT, 'node_modules/.cache/toybox-models');

export const AMIRI = {
  name: 'Amiri Bold',
  version: '1.002',
  file: 'Amiri-Bold.ttf',
  url: 'https://raw.githubusercontent.com/google/fonts/c29af71b7353b0de06f47579a7d0ed1091d82664/ofl/amiri/Amiri-Bold.ttf',
  sha256: 'cfccb794268e7d573d857e6d6a67f89cf8a053e8ffd85dfa0c8ec1bb36fc4827',
};

async function loadFont() {
  const path = join(CACHE_DIR, AMIRI.file);
  let bytes = existsSync(path) ? readFileSync(path) : null;
  if (!bytes) {
    const res = await fetch(AMIRI.url);
    if (!res.ok) throw new Error(`font download failed: ${res.status} ${AMIRI.url}`);
    bytes = Buffer.from(await res.arrayBuffer());
  }
  const sum = createHash('sha256').update(bytes).digest('hex');
  if (sum !== AMIRI.sha256) throw new Error(`${AMIRI.file}: sha256 ${sum}, expected ${AMIRI.sha256}`);
  mkdirSync(CACHE_DIR, { recursive: true });
  writeFileSync(path, bytes);
  return bytes;
}

const GENERATED = 'Made by scripts/toybox-models/generate.mjs. Do not edit by hand; change the script and rerun it.';

/** id → how to build it. Triangle budgets keep each file well under 300 KB. */
export const MODELS = {
  cat: {
    header: ['CAT: an original sitting cat for TOYBOX (patchtogether.live).', 'License: MIT (this project).'],
    build: () =>
      buildMesh(catField, { bounds: CAT_BOUNDS, step: 0.008, maxTriangles: 2800, maxError: 0.01, uv: 'cylinder' }),
  },
  'music-note': {
    header: ['MUSIC NOTE: two beamed eighth notes, drawn for TOYBOX (patchtogether.live).', 'License: MIT (this project).'],
    shape: () => musicNoteShape(),
    proofScale: 60,
    extrude: { halfDepth: 0.24, bevel: 0.07, step: 0.014, maxTriangles: 2400, maxError: 0.01 },
  },
  'treble-clef': {
    header: ['TREBLE CLEF: a G clef drawn for TOYBOX (patchtogether.live).', 'License: MIT (this project).'],
    shape: () => trebleClefShape(),
    proofScale: 60,
    extrude: { halfDepth: 0.26, bevel: 0.07, step: 0.016, maxTriangles: 3000, maxError: 0.01 },
  },
  inshallah: {
    header: [
      'INSHALLAH: the Arabic words in sha Allah, for TOYBOX (patchtogether.live).',
      `Letter shapes: ${AMIRI.name} ${AMIRI.version} (SIL Open Font License 1.1, The Amiri Project Authors),`,
      'shaped with HarfBuzz (harfbuzzjs) and extruded with a rounded bevel.',
    ],
    shape: (font) => inshallahShape(font).shape,
    needsFont: true,
    proofScale: 0.25,
    extrude: { halfDepth: 110, bevel: 26, step: 8, maxTriangles: 3400, maxError: 0.01 },
  },
};

/** Build one model's OBJ text. `font` is the Amiri bytes (only INSHALLAH
 *  needs it); `proofDir`, when set, also gets the flat outline picture. */
export async function buildModel(id, font, proofDir = null) {
  const m = MODELS[id];
  let built;
  if (m.shape) {
    const shape = m.shape(font);
    if (proofDir) {
      const img = rasterShape(shape, m.proofScale);
      writeFileSync(join(proofDir, `${id}-outline.png`), encodeGreyPng(img.width, img.height, img.pixels));
    }
    built = await extrudedMesh(shape, m.extrude);
  } else {
    built = await m.build();
  }
  return { text: toObj(built.mesh, [...m.header, GENERATED]), stats: built.stats };
}

/** Where a model's OBJ lives in the tree. */
export const objPath = (id) => join(OUT_DIR, `${id}.obj`);

async function main() {
  const args = process.argv.slice(2);
  const onlyArg = args.indexOf('--only');
  const proofArg = args.indexOf('--proof');
  const only = onlyArg >= 0 ? args[onlyArg + 1].split(',') : Object.keys(MODELS);
  const proofDir = proofArg >= 0 ? resolve(args[proofArg + 1]) : null;
  for (const id of only) if (!MODELS[id]) throw new Error(`unknown model '${id}' (have: ${Object.keys(MODELS).join(', ')})`);
  const font = only.some((id) => MODELS[id].needsFont) ? await loadFont() : null;
  if (proofDir) mkdirSync(proofDir, { recursive: true });

  for (const id of only) {
    const t0 = Date.now();
    const { text, stats: s } = await buildModel(id, font, proofDir);
    writeFileSync(objPath(id), text);
    console.log(
      `${id}: ${s.vertices} vertices, ${s.triangles} triangles (from ${s.rawTriangles}, grid ${s.grid.join('x')}), ` +
        `${(text.length / 1024).toFixed(1)} KB, ${((Date.now() - t0) / 1000).toFixed(1)} s`,
    );
  }

  if (proofDir && only.includes('inshallah')) {
    const { glyphs, hbVersion } = inshallahShape(font);
    console.log(`\nShaped "${INSHALLAH_TEXT}" with HarfBuzz ${hbVersion}, ${AMIRI.name} ${AMIRI.version}`);
    console.log('visual order, left to right: glyph id, source character (cluster), pen x');
    for (const g of glyphs) {
      console.log(`  gid ${g.gid}\tU+${g.char.toString(16).toUpperCase().padStart(4, '0')} (#${g.cluster})\tx ${g.x}`);
    }
  }
}

// Run only when invoked as a script (the test imports buildModel).
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
