# TOYBOX shader bank — licenses

Most shaders in `shaders/` are **original code, re-authored clean-room** from
the named MIT reference function modules below (the MIT table). The EXCEPTIONS
are the explicitly-attributed **Shadertoy ports under CC BY 3.0** listed in the
separate CC-BY table further down — those are verbatim ports kept under their
original CC BY 3.0 attribution licence — and the **ported third-party shaders**
(CC0 / MIT, named authors) in the table after it. **No CC-BY-NC /
non-commercial code is used anywhere.** For the MIT bank: the helper functions (simplex noise, FBM
octave-sum, Worley neighbour-scan, HSV→RGB, IQ cosine-palette) are standard,
widely-published formulations transcribed into GLSL ES 300; the driving fields
and colour ramps are this project's own — unambiguously MIT and compatible with
this repository's licensing.

| Asset | SPDX | Re-authored from (source) | URL |
| --- | --- | --- | --- |
| `shaders/noise-fbm.frag.glsl` | MIT | stegu / webgl-noise (Ashima 2D simplex) + glsl-fbm (octave sum) | https://github.com/stegu/webgl-noise , https://github.com/yiwenl/glsl-fbm |
| `shaders/worley-cells.frag.glsl` | MIT | glsl-worley (3×3 F1/F2 cellular search) | https://github.com/Erkaman/glsl-worley |
| `shaders/hsv-plasma.frag.glsl` | MIT | glsl-hsv2rgb (branchless HSV→RGB) | https://github.com/hughsk/glsl-hsv2rgb |
| `shaders/cos-gradient.frag.glsl` | MIT | glsl-cos-palette (IQ cosine-palette technique) | https://github.com/Jam3/glsl-cos-palette |
| `shaders/voronoi-edges.frag.glsl` | MIT | Iñigo Quílez — "Voronoi - distances" edge-distance technique | https://iquilezles.org/articles/voronoilines/ |
| `shaders/gradient-noise.frag.glsl` | MIT | Iñigo Quílez — 2D gradient noise (hash-gradient dot + quintic fade) | https://iquilezles.org/articles/gradientnoise/ |
| `shaders/hex-grid.frag.glsl` | MIT | Original — public hex-lattice nearest-cell construction (Red Blob Games / IQ hex tutorials) | https://www.redblobgames.com/grids/hexagons/ |
| `shaders/truchet.frag.glsl` | MIT | Original — classic Truchet (Smith) tile construction (per-cell coin-flip quarter arcs) | https://en.wikipedia.org/wiki/Truchet_tiles |
| `shaders/star-field.frag.glsl` | MIT | Original — standard layered hashed-grid parallax starfield | (this project) |
| `shaders/flighty-sky.frag.glsl` | MIT | Original — daytime sky backdrop for the FLIGHTY preset (vertical azure→haze gradient + sun disc/halo + two domain-warped fBm cloud layers drifting on iTime); standard value-noise/fBm formulation only | (this project) |
| `shaders/reaction-diffusion-still.frag.glsl` | MIT | Original — analytic RD-look (domain-warped value noise thresholded to labyrinth stripes) | (this project) |
| `shaders/frag-iq-palette-map.frag.glsl` | MIT | Iñigo Quílez — cosine palette (luma → palette recolour of iChannel0) | https://iquilezles.org/articles/palettes/ |
| `shaders/frag-kaleido.frag.glsl` | MIT | Original — standard polar-fold kaleidoscope remap of iChannel0 | (this project) |
| `shaders/frag-metaballs-overlay.frag.glsl` | MIT | Original — inverse-square metaball field refracts/tints iChannel0 | (this project) |
| `shaders/frag-sdf-tunnel.frag.glsl` | MIT | Original — square-tunnel projection mapping iChannel0 onto the walls | (this project) |
| `shaders/frag-moire.frag.glsl` | MIT | Original — two interfering ring gratings modulate/ripple iChannel0 | (this project) |
| `shaders/frag-vhs-bars.frag.glsl` | MIT | Original — analog-VHS degrade (line jitter + tracking bar + chroma bleed + scanlines) of iChannel0 | (this project) |
| `shaders/growing-mountain.frag.glsl` | MIT | Original — single-pass raymarched GROWING peak (ridge-fBm heightmap + growth envelope) under weather (day/night sky, drifting clouds, fog, rain, lightning), click-to-grow via iMouse | (this project) |
| `shaders/peak-common.glsl` | MIT | Original — shared hash/value-noise/ridge-target helpers for the GROWING PEAK multi-buffer project | (this project) |
| `shaders/peak-bufferA.glsl` | MIT | Original — growable self-feedback heightmap buffer (RGBA32F ping-pong easing toward a ridge target; iMouse click-to-raise) | (this project) |
| `shaders/peak-image.glsl` | MIT | Original — fixed-step height-field raymarch of peak-bufferA into a weather sky | (this project) |
| `shaders/flow-field.frag.glsl` | MIT | Original — curl-of-scalar-potential flow field, streamline-integrated + speed-ramped | (this project) |
| `shaders/interference.frag.glsl` | MIT | Original — superposition of moving point-source circular wavefronts (moiré interference), hue-cycled | (this project) |
| `shaders/spiral-bloom.frag.glsl` | MIT | Original — log-spiral polar petals, pulsing + hue-cycled (feedback-friendly mandala) | (this project) |
| `shaders/frag-scanline-blinds.frag.glsl` | MIT | Original — greyscale horizontal-hold / venetian-blind glitch (banded horizontal tear + scanline modulation + radial highlight bloom + desaturation) of iChannel0 | (this project) |
| `shaders/frag-datamosh-wave.frag.glsl` | MIT | Original — colourful datamosh (stacked-sine per-row warp + RGB/chroma split + rainbow hue bleed + block/line tearing + oversaturation) of iChannel0 | (this project) |
| `shaders/frag-zoom-warp.frag.glsl` | MIT | Original — radial zoom + swirl polar remap with per-radius chroma fringe of iChannel0 (feedback-friendly) | (this project) |
| `shaders/frag-edge-glow.frag.glsl` | MIT | Original — Sobel luma-gradient edge detector tinted with a hue-cycling neon glow over a darkened iChannel0 | (this project) |
| `shaders/seascape.frag.glsl` | MIT | Original clean-room — animated ocean (sum-of-octaves heightfield + analytic normals + Fresnel sky/water mix). Titled after TDM's "Seascape" (Shadertoy `Ms2SD1`), which is **CC BY-NC-SA 3.0 / non-commercial** — NOT used; this is a from-technique reimplementation. | (this project) |
| `shaders/octgrams.frag.glsl` | MIT | Original clean-room — neon octahedron-lattice "descent" (folded-space SDF box frame raymarch + glow). Inspired by the "octgrams" Shadertoy look; no source text copied. | (this project) |
| `shaders/vangogh-sunset.frag.glsl` | MIT | Original clean-room — Van Gogh "Starry Night" swirling sky (curl-of-scalar-potential flow + domain-warped fBm + directional brush-stroke modulation + haloed stars/moon). Titled after Vincent van Gogh's public-domain painting; no image asset / source text used. | (this project) |
| `shaders/raymarch-primitives.frag.glsl` | MIT | Original clean-room — SDF-primitive gallery (sphere/box/torus/etc. sphere-tracing + soft shadows + AO), AA fixed at 1 for CI. Titled after IQ "Raymarching - Primitives" (`Xds3zN`), whose canonical page badge is **CC BY-NC-SA 3.0 / non-commercial** — NOT used; standard public SDF formulae only. | (this project) |
| `shaders/lava-lamp.frag.glsl` | MIT | Original clean-room — rising/merging metaball wax blobs (inverse-square field + smooth threshold + heat palette) | (this project) |
| `shaders/circuit-bloom.frag.glsl` | MIT | Original clean-room — glowing circuit-board traces (grid-cell wire routing + pulsing data packets) | (this project) |
| `shaders/frag-chromatic-shift.frag.glsl` | MIT | Original — RGB chromatic-aberration + hashed horizontal-tear glitch of iChannel0 | (this project) |
| `shaders/frag-posterize.frag.glsl` | MIT | Original — colour quantisation + ordered (Bayer) dither + optional duotone of iChannel0 | (this project) |
| `shaders/plasma-flow.frag.glsl` | MIT | Original — demoscene sine-plasma (sum of axis/radial/moving-centre sines) + IQ cosine palette | (this project) |
| `shaders/kaleido-bloom.frag.glsl` | MIT | Original — generative kaleidoscope mandala (polar wedge fold + radial petal/ring pattern), distinct from the FRAG kaleido (which folds the layer below) | (this project) |
| `shaders/warp-tunnel.frag.glsl` | MIT | Original — demoscene polar tunnel (u=angle, v=1/r) with a procedural wall pattern + distance fog | (this project) |
| `shaders/metaball-field.frag.glsl` | MIT | Original — generative metaballs (inverse-square field + iso-contours + gradient specular), distinct from the FRAG metaballs-overlay | (this project) |
| `shaders/warp-terrain.frag.glsl` | MIT | Original — scrolling top-down fBm terrain (domain-warp + elevation contour bands + height-ramp palette + gradient shading) | (this project) |
| `shaders/gyroid-slice.frag.glsl` | MIT | Original — animated 2D slice through a 3D gyroid (standard public minimal-surface formula) with iso-contour shading | (this project) |
| `shaders/hyperspace.frag.glsl` | MIT | Original — radial star-warp "jump to lightspeed" (hashed star layers + radial motion-blur accumulation) | (this project) |
| `shaders/caustic-pool.frag.glsl` | MIT | Original — underwater light caustics (octave-summed folded-sine ripple filaments + aqua palette) | (this project) |
| `shaders/frag-bloom.frag.glsl` | MIT | Original — light-bloom (luma-threshold bright pass + multi-tap gaussian blur + additive composite) of iChannel0 | (this project) |
| `shaders/frag-crt.frag.glsl` | MIT | Original — CRT/tube-monitor look (barrel UV warp + RGB aperture-grille mask + scanlines + vignette) of iChannel0 | (this project) |
| `shaders/frag-halftone.frag.glsl` | MIT | Original — angled dot-screen halftone (rotate UV → cell grid → dot radius from luma) + duotone of iChannel0 | (this project) |
| `shaders/frag-pixelate.frag.glsl` | MIT | Original — lo-fi mosaic (grid-snapped UV) + colour quantisation + hashed block-smear corruption of iChannel0 | (this project) |
| `shaders/frag-ascii.frag.glsl` | MIT | Original — ASCII text-mode renderer (cell-bin + brightness→procedural-glyph-density, NO font atlas) of iChannel0 | (this project) |
| `shaders/frag-mirror-fold.frag.glsl` | MIT | Original — planar triangle-wave mirror-kaleidoscope tiling of iChannel0 (distinct from the polar FRAG kaleido) | (this project) |

> NOTE on Seascape / Raymarching-Primitives: the canonical Shadertoy shaders of
> those names are **CC BY-NC-SA 3.0 (non-commercial)** and are NOT compatible
> with this permissive-only bank. The files above are **original clean-room**
> reimplementations from standard, individually-public techniques (octave-summed
> ocean heightfields, SDF primitive formulae, sphere tracing, soft shadows/AO) —
> no NC source text was copied. See PR #794 for the license decision.

## Shadertoy ports — CC BY 3.0 (attribution required)

These are verbatim Shadertoy ports run through TOYBOX's Shadertoy shim
(`mainImage`→`main`). They are licensed **CC BY 3.0** and are used here under
attribution to their original authors (the file headers carry the same notice).
CC BY 3.0 permits commercial use + modification with attribution; it is NOT
non-commercial.

| Asset | SPDX | Author | Title |
| --- | --- | --- | --- |
| `shaders/synthwave-sunset.frag.glsl` | CC-BY-3.0 | Jan Mróz (jaszunio15) | "Synthwave sunset" |

> Note: the "Cyber Fuji 2020" GEN port and the 5-file "Eroded Terrain Island"
> multi-buffer port were REMOVED (they were improperly bundled Shadertoy ports).
> The multi-buffer runtime is now demonstrated by the ORIGINAL clean-room
> `growing-peak` preset (peak-common/peak-bufferA/peak-image, MIT, above), and
> the growing-terrain niche by the original single-pass `growing-mountain` GEN.

## Ported third-party shaders — permissive licences (2026-12 shader wave)

These are ports of shaders whose authors state a permissive licence in the
source itself (or, for the code libraries, in the repository's LICENSE file).
Each ported file keeps the original licence header and lists what TOYBOX
changed. Shadertoy's default licence is CC BY-NC-SA 3.0, so a Shadertoy shader
is used here ONLY when its author put a CC0 / MIT line in the code. The
Shadertoy site blocks automated fetches, so the code was read from a mirror of
the site's public-API JSON; the licence line quoted is the author's own.

| Asset | SPDX | Author | Source | Licence evidence (quoted) | What TOYBOX changed |
| --- | --- | --- | --- | --- | --- |
| `shaders/star-nest.frag.glsl` | MIT | Pablo Roman Andrioli (Kali) | Shadertoy "Star Nest", https://www.shadertoy.com/view/XlfGRj | "// Star Nest by Pablo Roman Andrioli // License: MIT" | speed / fold constant / brightness became faders; defines renamed to avoid fader names |
| `shaders/golden-apollian.frag.glsl` | CC0-1.0 | mrange (Mårten Rånge) | Shadertoy "Golden apollian", https://www.shadertoy.com/view/WlcfRS | "// Licence CC0: Golden apollian" | speed + lens-warp faders; removed the 5 s fade-in; `tanh_approx` body → built-in `tanh` (unlabelled snippet) |
| `shaders/alien-planet.frag.glsl` | CC0-1.0 | mrange (Mårten Rånge) | Shadertoy "A battered alien planet", https://www.shadertoy.com/view/wsjBD3 | "// License CC0: A battered alien planet" | flight-speed fader |
| `shaders/topologica.frag.glsl` | CC0-1.0 | Otavio Good | Shadertoy "Topologica", https://www.shadertoy.com/view/4djXzz | "License CC0 - http://creativecommons.org/publicdomain/zero/1.0/" | orbit-speed + glow faders |
| `shaders/hex-plasma.frag.glsl` | MIT | Nemerix | Shadertoy "Hexagon Plasma", https://www.shadertoy.com/view/3fy3z3 | "// Shader by Nemerix, 2025-05-26. // Code made available under the MIT license." | speed + zoom faders |
| `shaders/neon-mandala.frag.glsl` | CC0-1.0 (+ MIT helpers) | mrange (Mårten Rånge) | Shadertoy "CC0: Quick hack on the train", https://www.shadertoy.com/view/mtjyz1 | "// CC0: Quick hack on the train"; helpers the author labels: `segment()` "License: MIT, author: Inigo Quilez", `mod1()` "License: MIT OR CC-BY-NC-4.0, author: mercury" (used under MIT, © 2011-2021 Mercury Demogroup) | speed + spoke-count faders |
| `shaders/stripe-torus.frag.glsl` | CC0-1.0 (+ MIT helpers) | mrange (Mårten Rånge) | Shadertoy "Saturday Torus", https://www.shadertoy.com/view/fd33zn | "// License CC0: Saturday Torus"; `rayTorus()`/`torusNormal()` come from Inigo Quilez's "Torus - intersection" (Shadertoy 4sBGDy): "// The MIT License // Copyright © 2014 Inigo Quilez" | speed + stripe-count faders; `tanh_approx` (labelled "License: Unknown") → built-in `tanh` |
| `shaders/aurora.frag.glsl` | CC0-1.0 | Zero Density ("ZD News Shaders") | https://github.com/zerodensity/ograf-studio/tree/main/plugins/zd-news-shaders (`src/11-aurora-curtains.glsl`) | pack LICENSE.txt: "Declared shader license: CC0-1.0"; file: "Original work for the ZD News Package, dedicated to the public domain under CC0-1.0." | brightness / waviness / flow became faders (brightness default 1.2 → 1.6) |
| `shaders/lightning-storm.frag.glsl` | CC0-1.0 | Zero Density ("ZD News Shaders 2") | https://github.com/zerodensity/ograf-studio/tree/main/plugins/zd-news-shaders-2 (`src/29-lightning-storm.glsl`) | same pack declaration and file line as above | strike rate / flash / cloud drift became faders |
| `shaders/energy-orb.frag.glsl` | CC0-1.0 | Zero Density ("ZD News Shaders") | https://github.com/zerodensity/ograf-studio/tree/main/plugins/zd-news-shaders (`src/16-energy-orb.glsl`) | same pack declaration and file line as above | swirl / veins / size became faders |
| `shaders/frag-led-wall.frag.glsl` | CC0-1.0 | Zero Density ("ZD News Shaders 2") | https://github.com/zerodensity/ograf-studio/tree/main/plugins/zd-news-shaders-2 (`src/24-led-matrix.glsl`) | same pack declaration and file line as above | LED pitch / fill / bloom became faders; output flattened to an opaque colour |
| `shaders/frag-oil-paint.frag.glsl` | MIT | Garrett Gunnell (Acerola) | https://github.com/GarrettGunnell/Post-Processing (`Assets/Kuwahara Filter/Kuwahara.shader`) | repo LICENSE.md: "MIT License / Copyright (c) 2022 Garrett Gunnell" | HLSL → GLSL ES 3.00 `mainImage`; fixed-size branch only; size / sample-spread / amount faders |
| `shaders/frag-ink.frag.glsl` | MIT | Evan Wallace | glfx.js, https://github.com/evanw/glfx.js (`src/filters/fun/ink.js`) | repo LICENSE: "Copyright (C) 2011 by Evan Wallace" + MIT terms | WebGL1 → GLSL ES 3.00 `mainImage`; strength curve moved into the shader; new spread + paper-wash faders |
| `shaders/frag-old-film.frag.glsl` | MIT | Mathew Groves, Chad Engler (PixiJS) | PixiJS Filters, https://github.com/pixijs/filters (`src/old-film/old-film.frag`) | repo LICENSE: "The MIT License / Copyright (c) 2013-2025 Mathew Groves, Chad Engler" | `mainImage` form; sepia / grain / scratch-density faders, other options fixed at Pixi defaults; per-frame random seed → hash of the 24 fps frame number |
| `shaders/frag-reflection.frag.glsl` | MIT | Mathew Groves, Chad Engler (PixiJS) | PixiJS Filters, https://github.com/pixijs/filters (`src/reflection/reflection.frag`) | repo LICENSE as above | `mainImage` form with Pixi's top-down coords flipped; horizon / wave size / speed faders, other options fixed at Pixi defaults; opaque output |

> Checked and NOT used (licence): Inigo Quilez's current Shadertoy shaders
> (e.g. "Mandelbrot - distance") now carry an all-rights-reserved notice;
> several xscreensaver-bundled Shadertoy ports are MIT only "by permission"
> to that project, with no licence line from the author in the source;
> shaders that embed nimitz / Aiekick code (CC BY-NC-SA) or snippets their
> author marks "License: Unknown" were left out unless the snippet could be
> swapped for a built-in. The PR lists every rejected candidate.

---

Note: "re-authored" means the algorithm/technique was reimplemented from the
public mathematical formulation, not pasted from the upstream file. The named
upstream reference modules are themselves MIT-licensed; the IQ articles describe
techniques (formulae), not copied source. Entries marked "(this project)" are
original constructions from standard, widely-published techniques. The GEN
shaders use the engine-native `void main()` convention (iTime + iResolution
vec2 + their declared float params, NO scene input); the FRAG shaders use the
Shadertoy `void mainImage(out vec4, in vec2)` convention (the runtime's shim
provides iResolution vec3 + the full iTime/iMouse/iChannel0-3 set) and every
FRAG shader READS the composited layer below as `iChannel0` (recolour /
displace / mix) so they are meaningfully distinct from GEN.

---

# TOYBOX model bank — licenses (Phase 3 OBJ layer)

Every mesh in `models/` that came from outside this project is **CC0 1.0 /
public-domain**, fetched + license-verified from its named source (the four
meshes this project makes itself are listed in their own table below). No
attribution is legally required for the CC0 meshes; the
provenance is recorded here as good practice. The built-in primitives
(CUBE / SPHERE / TORUS / HYPERCUBE) are generated procedurally in-house
(`packages/web/src/lib/video/primitives.ts`) and ship no asset file. The OBJ
**parser** and the **matcap shader** are this project's own code, and the
matcap is synthesized procedurally in-shader (no matcap image asset), so the
matcap looks have zero copied-asset license surface. (The PICTURE surfaces
are CC0 photo textures; see "TOYBOX picture surfaces" at the end.)

The surface looks on the MATCAP select (CHROME, CLAY, NEON and the looks
appended after them: GOLD, PEARL, JADE, TOON, RAINBOW, GLASS, WOOD, MARBLE,
BLUEPRINT, SKETCH) are all procedural GLSL in
`packages/web/src/lib/video/toybox-matcap.ts`, written for this project; no
image texture ships for any of them. The only borrowed pieces are numeric
constants in the integer hash behind the noise in JADE / RAINBOW / WOOD /
MARBLE: the "lowbias32" mixer from Chris Wellons' Hash Prospector, released to
the public domain (Unlicense), https://github.com/skeeto/hash-prospector , and
the three spatial-hash primes published in Teschner et al., "Optimized Spatial
Hashing for Collision Detection of Deformable Objects" (2003).

| Asset | SPDX | Source | URL |
| --- | --- | --- | --- |
| `models/spot.obj` (Spot the cow, control mesh) | CC0-1.0 (public domain) | Keenan Crane — 3D Model Repository (`spot.zip`); README: "As the sole author of this data, I hereby release it into the public domain." | https://www.cs.cmu.edu/~kmcrane/Projects/ModelRepository/ |
| `models/teapot.obj` (Utah-teapot, low-poly) | CC0-1.0 | drummyfish — "32 Low Poly Models"; file header: "by drummyfish, released under CC0 1.0, public domain" | https://opengameart.org/content/32-low-poly-models |
| `models/chess-pawn.obj` (chess pawn prop) | CC0-1.0 | drummyfish — "32 Low Poly Models"; file header: "by drummyfish, released under CC0 1.0, public domain" | https://opengameart.org/content/32-low-poly-models |
| `models/banana.obj` (low-poly banana) | CC0-1.0 | drummyfish — "32 Low Poly Models"; file header: "by drummyfish, released under CC0 1.0, public domain" | https://opengameart.org/content/32-low-poly-models |
| `models/snowman.obj` (low-poly snowman) | CC0-1.0 | drummyfish — "32 Low Poly Models"; file header: "by drummyfish, released under CC0 1.0, public domain" | https://opengameart.org/content/32-low-poly-models |
| `models/bird-ernest.obj` (songbird, spread wings — flighty hero) | CC0-1.0 | Quaternius (CC0) via poly.pizza (creator "Quaternius", inline "Licence":"CC0 1.0") | https://poly.pizza/m/gYYC0gYMnw |
| `models/pigeon.obj` (pigeon) | CC0-1.0 | Quaternius (CC0) via poly.pizza | https://poly.pizza/m/9NGlBTpDEr |
| `models/armabee.obj` (winged bee-bird) | CC0-1.0 | Quaternius (CC0) via poly.pizza | https://poly.pizza/m/42djT5zJnx |
| `models/armabee-evolved.obj` (winged bee-bird, large) | CC0-1.0 | Quaternius (CC0) via poly.pizza | https://poly.pizza/m/GcttdvsqsQ |
| `models/chick.obj` (baby chicken) | CC0-1.0 | Quaternius (CC0) via poly.pizza | https://poly.pizza/m/LH96IMq0rE |
| `models/chicken.obj` (chicken) | CC0-1.0 | Quaternius (CC0) via poly.pizza | https://poly.pizza/m/Z3RCoCYss4 |
| `models/bat.obj` (bat, winged flyer) | CC0-1.0 | Quaternius (CC0) via poly.pizza | https://poly.pizza/m/hNO9XvjlKa |

Built-in primitives (no asset file) — procedurally generated, this project's
own code (`packages/web/src/lib/video/primitives.ts`), ZERO copied-asset
license surface: `cube`, `sphere`, `torus`, `hypercube`, `tetrahedron`,
`octahedron`, `icosahedron`, `cylinder`, `cone`, `torus-knot`.

## Models this project makes itself

These four are generated by `scripts/toybox-models/generate.mjs` (rerun it to
remake them; the output is deterministic). The script uses two npm packages,
both MIT: `harfbuzzjs` (Arabic text shaping) and `meshoptimizer` (mesh
simplifying). No mesh was downloaded or traced from another model.

| Asset | SPDX | What it is made from | Source |
| --- | --- | --- | --- |
| `models/cat.obj` (sitting cat) | MIT (this project) | Original: smooth signed-distance shapes (ellipsoids, round cones, a tube tail) blended and meshed by the script | (this project) |
| `models/music-note.obj` (two beamed eighth notes) | MIT (this project) | Original 2D drawing (ovals, stems, beam) in the script, extruded with a rounded bevel | (this project) |
| `models/treble-clef.obj` (G clef) | MIT (this project) | Original 2D drawing: one pen stroke of varying width through hand-placed points, plus the ball, extruded with a rounded bevel. No font glyph was traced. | (this project) |
| `models/inshallah.obj` (Arabic "إن شاء الله", in shāʾ Allāh) | OFL-1.1 (letter shapes) | The glyph outlines of **Amiri Bold, version 1.002** (Copyright 2010-2022 The Amiri Project Authors, SIL Open Font License 1.1), shaped by HarfBuzz and extruded into a solid with a rounded bevel by the script | Font file: https://github.com/google/fonts/tree/c29af71b7353b0de06f47579a7d0ed1091d82664/ofl/amiri (SHA-256 of `Amiri-Bold.ttf`: `cfccb794268e7d573d857e6d6a67f89cf8a053e8ffd85dfa0c8ec1bb36fc4827`); project: https://github.com/aliftype/amiri |

About the Amiri row: the font file itself is not in this repository and is not
shipped; the script downloads the pinned copy above and checks its hash. Only
the extruded letter shapes ship, as a mesh. The OFL FAQ (question 1.1) allows
using OFL fonts "to manufacture objects based on their outlines" with no further
permission, and its answer 1.1.1 says the maker of such an object keeps its
copyright and the object is not restricted by the OFL. The row is tagged OFL-1.1
anyway, so the source of the letter shapes stays visible.

---

# CAT FEEDBACK preset — media provenance

The bundled `cat-feedback` preset is the OBJ-surface-mapped-video → multi-feedback
DEMO WIRING. It bundles **NO downloaded media**: a verifiable-CC0 cat video /
cat photo could not be sourced + license-verified clean-room, so per the
no-fabricated-provenance discipline NOTHING unverified is shipped. Instead the
preset is wired so the media is **user-supplied** and the deliverable is the
correct routing:

- **OBJ mesh** = `models/cat.obj`, this project's own CAT model (see "Models
  this project makes itself" above). Until it existed the preset used Spot the
  cow as a stand-in.
- **Cat video** (the OBJ surface) = layer 1, `kind: 'video'`, `videoSource: 'file'`,
  `videoMeta.name: null`, `contentId: null` → **user drops their own cat video**.
  It is `material.surfaceSource`-mapped (=1) onto the OBJ so it textures the mesh.
- **Background** = layer 2, `kind: 'image'`, `imageBytes: null` → **user drops
  their own cat photo / background**.
- The surface-mapped OBJ runs through **two FEEDBACK combine nodes in different
  modes** (fb1 = TUNNEL droste-zoom, fb2 = ADDITIVE glow trails), lumakeyed over
  the background.

No copied-asset license surface: the only bundled asset is the project's own
CAT mesh; the cat video + photo are local user files (the video bytes never ride the
Y.Doc — VIDEOBOX behaviour — and the image is blank until the user picks one).

---

# TOYBOX picture surfaces — licenses

The PICTURES on an OBJ layer's SURFACE select are photo textures wrapped round
the model (triplanar, in model space) and lit by the MATCAP look; see
`packages/web/src/lib/video/toybox-pictures.ts`. Every file in `pictures/` is
**CC0 1.0 / public domain**, downloaded from its source and checked against the
source's licence page on 2026-12-22. No attribution is legally required; it is
recorded here as good practice.

What changed in every file: the source's 1k colour (diffuse / albedo) map was
resized to 512 × 512 (KNIT was 1024 × 1040, so it is squashed by 1.6%),
re-encoded as JPEG quality 72, and its EXIF / XMP / Photoshop / ICC (sRGB)
metadata was removed. Nothing else was edited.

Poly Haven licence: "Our assets are all licensed as CC0, which is effectively
Public Domain even in jurisdictions that do not support the Public Domain."
(https://polyhaven.com/license). ambientCG licence: "All ambientCG assets are
provided under the Creative Commons CC0 1.0 Universal License."
(https://docs.ambientcg.com/license/).

| Asset | SPDX | Source | URL |
| --- | --- | --- | --- |
| `pictures/rust.jpg` (RUST) | CC0-1.0 | ambientCG — "Rust 009" (procedural material by ambientCG, released 2024-08-05), `Rust009_1K-JPG_Color.jpg` | https://ambientcg.com/a/Rust009 |
| `pictures/brick.jpg` (BRICK) | CC0-1.0 | Poly Haven — "Castle Brick 02 Red" by Rob Tuytel, `castle_brick_02_red_diff_1k.jpg` | https://polyhaven.com/a/castle_brick_02_red |
| `pictures/denim.jpg` (DENIM) | CC0-1.0 | Poly Haven — "Denim Fabric" by Rob Tuytel, `denim_fabric_diff_1k.jpg` | https://polyhaven.com/a/denim_fabric |
| `pictures/knit.jpg` (KNIT) | CC0-1.0 | Poly Haven — "Knitted Fleece" by colormass and Rico Cilliers, `knitted_fleece_diff_1k.jpg` | https://polyhaven.com/a/knitted_fleece |
| `pictures/mossy-rock.jpg` (MOSSY ROCK) | CC0-1.0 | Poly Haven — "Mossy Rock" by Rob Tuytel, `mossy_rock_diff_1k.jpg` | https://polyhaven.com/a/mossy_rock |
| `pictures/leather.jpg` (LEATHER) | CC0-1.0 | Poly Haven — "Brown Leather" by Rob Tuytel, `brown_leather_albedo_1k.jpg` | https://polyhaven.com/a/brown_leather |
