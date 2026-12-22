// packages/web/src/lib/video/toybox-matcap.ts
//
// The OBJ layer's procedural SURFACE LOOKS ("matcap styles"), as one GLSL
// chunk shared by BOTH OBJ fragment shaders: the main-thread factory
// (modules/toybox.ts) and the worker renderer (worker/toybox-worker-handle.ts).
// Before this file each kept its own copy of the matcap function; one source
// means a new look cannot reach one renderer and miss the other.
//
// Every look is synthesized in-shader from the surface normal (plus, for the
// solid textures, the model-space position): no image asset, no fetch, no
// loader path, no licence surface. All of it is this project's own code. The
// borrowed pieces are numeric constants in mcHash: the "lowbias32" mixer from
// Chris Wellons' Hash Prospector, released to the public domain (Unlicense),
// https://github.com/skeeto/hash-prospector , and the three spatial-hash primes
// published in Teschner et al. 2003.
//
// ⚠ INDEXES ARE SAVED DATA. `material.matcap` stores the style INDEX in racks,
// presets and exports, so:
//   - styles 0..2 (CHROME / CLAY / NEON) are kept byte-for-byte as they were,
//     including the shared prelude above the branch; toybox-matcap.test.ts pins
//     that text, so an edit there fails a unit test instead of silently
//     restyling every saved OBJ layer;
//   - new looks are APPENDED with the next index, and their label is appended
//     to MATCAP_LABELS (toybox-content.ts) in the same change.
//
// Inputs to matcap():
//   muv    — the normal's xy mapped to [0,1]² (the classic matcap lookup);
//   style  — the clamped index (clampMatcapStyle);
//   objPos — the fragment's MODEL-space position, centred and scaled so the
//            longest side spans about -1..1 (the vertex shader's vObjPos), so a
//            solid texture (wood rings, marble veins, the blueprint grid) stays
//            stuck to the model as it spins instead of swimming over it.

/** GLSL ES 3.00 source: helper functions + `vec3 matcap(vec2 muv, int style,
 *  vec3 objPos)`. Interpolated verbatim into both OBJ fragment shaders, after
 *  their uniform/varying declarations and before `main`. Contains no `${}`. */
export const MATCAP_GLSL = `// ---- Surface-look helpers (styles 3+) ----
// Integer lattice hash → [0,1]. Lattice coords are offset positive before the
// uint cast, folded with the three spatial-hash primes from Teschner et al.,
// "Optimized Spatial Hashing for Collision Detection of Deformable Objects"
// (2003), then mixed with Wellons' public-domain lowbias32.
float mcHash(ivec3 i) {
  uvec3 u = uvec3(i + 4096);
  uint h = u.x * 73856093u ^ u.y * 19349663u ^ u.z * 83492791u;
  h ^= h >> 16u; h *= 0x7feb352du;
  h ^= h >> 15u; h *= 0x846ca68bu;
  h ^= h >> 16u;
  return float(h >> 8u) * (1.0 / 16777215.0);
}
// Smooth 3D value noise in [0,1].
float mcNoise(vec3 p) {
  vec3 fl = floor(p);
  vec3 f = p - fl;
  vec3 u = f * f * (3.0 - 2.0 * f);
  ivec3 b = ivec3(fl);
  float x00 = mix(mcHash(b), mcHash(b + ivec3(1, 0, 0)), u.x);
  float x10 = mix(mcHash(b + ivec3(0, 1, 0)), mcHash(b + ivec3(1, 1, 0)), u.x);
  float x01 = mix(mcHash(b + ivec3(0, 0, 1)), mcHash(b + ivec3(1, 0, 1)), u.x);
  float x11 = mix(mcHash(b + ivec3(0, 1, 1)), mcHash(b + ivec3(1, 1, 1)), u.x);
  return mix(mix(x00, x10, u.y), mix(x01, x11, u.y), u.z);
}
// Four octaves of value noise, normalised back to [0,1].
float mcFbm(vec3 p) {
  float s = 0.0;
  float a = 0.5;
  for (int k = 0; k < 4; k++) {
    s += a * mcNoise(p);
    p = p * 2.03 + vec3(17.1, 4.7, 9.3);
    a *= 0.5;
  }
  return s / 0.9375;
}
// A simple photo studio seen in a direction: dark floor, pale sky, one soft
// box up and to the left (the same side as the key light).
vec3 mcRoom(vec3 d) {
  vec3 room = mix(vec3(0.10, 0.11, 0.13), vec3(0.78, 0.84, 0.92), smoothstep(-0.3, 0.5, d.y));
  float box = smoothstep(0.86, 0.96, dot(normalize(d), normalize(vec3(-0.5, 0.7, 0.5))));
  return room + vec3(0.9) * box;
}
// One set of anti-aliased pencil lines along x (screen pixels), period px apart.
float mcHatch(float x, float period) {
  float f = abs(fract(x / period) - 0.5) * period;
  return 1.0 - smoothstep(0.6, 1.4, f);
}

// The looks added after the original three. c/r/rim/key are matcap()'s own
// prelude values, passed through so the shared prelude is computed once.
vec3 matcapMore(int style, vec2 c, float r, float rim, float key, vec3 p) {
  // A true unit-sphere normal for the matcap coordinate (view space, +z toward
  // the camera), the same top-left key light, and the view ray bounced off it.
  vec3 N = vec3(c, sqrt(max(1.0 - dot(c, c), 0.0)));
  vec3 L = normalize(vec3(-0.5, 0.6, 0.6));
  vec3 R = reflect(vec3(0.0, 0.0, -1.0), N);
  float ndl = dot(N, L);
  float diff = max(ndl, 0.0);
  float spec = max(dot(R, L), 0.0);
  float edge = 1.0 - N.z;          // 0 facing the camera, 1 at the silhouette
  if (style == 3) {
    // GOLD: warm polished metal — a floor-to-sky reflection ramp + hot highlight.
    float env = R.y * 0.5 + 0.5;
    vec3 col = mix(vec3(0.22, 0.10, 0.02), vec3(0.95, 0.66, 0.22), smoothstep(0.15, 0.75, env));
    col = mix(col, vec3(1.0, 0.92, 0.62), smoothstep(0.80, 0.98, env));
    col *= 0.6 + 0.5 * diff;
    col += vec3(1.0, 0.9, 0.7) * pow(spec, 48.0);
    col += vec3(0.6, 0.35, 0.08) * rim * 0.5;
    return col;
  } else if (style == 4) {
    // PEARL: soft white with a pastel sheen that shifts toward the edge.
    float soft = 0.55 + 0.45 * clamp(ndl * 0.5 + 0.5, 0.0, 1.0);
    vec3 col = vec3(0.93, 0.91, 0.89) * soft;
    vec3 sheen = 0.5 + 0.5 * cos(6.2832 * (edge * 1.2 + vec3(0.0, 0.33, 0.67)));
    col = mix(col, col * (0.7 + 0.6 * sheen), 0.25 + 0.5 * edge);
    col += vec3(1.0) * pow(spec, 24.0) * 0.55;
    return col;
  } else if (style == 5) {
    // JADE: deep translucent green — light wraps round, cloudy inside, glossy.
    float wrap = clamp((ndl + 0.6) / 1.6, 0.0, 1.0);
    float cloud = mcFbm(p * 2.5 + 3.0);
    vec3 col = mix(vec3(0.01, 0.12, 0.06), vec3(0.30, 0.72, 0.46), wrap * (0.55 + 0.6 * cloud));
    col += vec3(0.20, 0.55, 0.35) * edge * edge * 0.45;
    col += vec3(0.85, 1.0, 0.9) * pow(spec, 64.0) * 0.8;
    return col;
  } else if (style == 6) {
    // TOON: flat cartoon paint in three bands, a hard highlight, an ink outline.
    float band = ndl > 0.55 ? 1.0 : (ndl > 0.1 ? 0.68 : 0.4);
    vec3 col = vec3(1.0, 0.36, 0.30) * band;
    col = mix(col, vec3(1.0), step(0.6, pow(spec, 20.0)));
    col *= 1.0 - smoothstep(0.86, 0.9, r);
    return col;
  } else if (style == 7) {
    // RAINBOW: dark oily body with colour bands that slide with the angle.
    float t = edge * 1.4 + 0.3 * mcNoise(p * 3.0) + R.y * 0.2;
    vec3 film = 0.5 + 0.5 * cos(6.2832 * (t + vec3(0.0, 0.33, 0.67)));
    vec3 col = mix(vec3(0.03, 0.02, 0.06), film, 0.45 + 0.55 * edge);
    col *= 0.6 + 0.6 * diff;
    col += vec3(1.0) * pow(spec, 40.0) * 0.7;
    return col;
  } else if (style == 8) {
    // GLASS: the studio seen THROUGH the model (upside down, slightly blue),
    // its reflection taking over toward the edge, sharp highlights, dark rim.
    vec3 T = refract(vec3(0.0, 0.0, -1.0), N, 0.67);
    float f = 0.08 + 0.92 * pow(edge, 4.0);
    vec3 col = mix(mcRoom(T) * vec3(0.80, 0.92, 1.0), mcRoom(R), f);
    col += vec3(1.0) * pow(spec, 90.0) * 1.2;
    col *= mix(1.0, 0.35, smoothstep(0.93, 1.0, r));
    return col;
  } else if (style == 9) {
    // WOOD: growth rings round the model's up axis, fine grain, a varnish shine.
    float d = length(p.xz - vec2(0.35, -0.2)) * 6.0 + 0.9 * mcNoise(p * 1.7);
    float late = smoothstep(0.55, 0.95, fract(d));
    float grain = mcNoise(vec3(p.x * 30.0, p.y * 2.0, p.z * 30.0));
    vec3 col = mix(vec3(0.74, 0.50, 0.28), vec3(0.42, 0.24, 0.11), late);
    col *= 0.88 + 0.24 * grain;
    col *= 0.4 + 0.7 * diff;
    col += vec3(1.0, 0.92, 0.8) * pow(spec, 32.0) * 0.35;
    return col;
  } else if (style == 10) {
    // MARBLE: white stone with soft grey veins, polished.
    float w = mcFbm(p * 2.0);
    float v = abs(sin((p.x + p.y * 0.6) * 5.0 + w * 6.0));
    float vein = 1.0 - smoothstep(0.0, 0.18, v);
    vec3 col = mix(vec3(0.93, 0.92, 0.89), vec3(0.38, 0.40, 0.45), vein * 0.85);
    col *= 0.5 + 0.55 * diff;
    col += vec3(1.0) * pow(spec, 40.0) * 0.5;
    return col;
  } else if (style == 11) {
    // BLUEPRINT: deep blue paper with a grid drawn on the model and a pale
    // outline — the wireframe-drawing look on any mesh.
    vec3 gp = p * 5.0;
    vec3 g = abs(fract(gp + 0.5) - 0.5) / max(fwidth(gp), vec3(1e-4));
    float line = 1.0 - smoothstep(0.5, 1.5, min(min(g.x, g.y), g.z));
    vec3 ink = vec3(0.70, 0.90, 1.0);
    vec3 col = mix(vec3(0.05, 0.16, 0.40) * (0.6 + 0.5 * diff), ink, line * 0.9);
    col = mix(col, ink, smoothstep(0.88, 0.97, r));
    return col;
  } else if (style == 12) {
    // SKETCH: pencil on paper — the darker the shading, the more layers of
    // hatching (lines are in screen pixels, like a drawing), plus an outline.
    float tone = clamp(0.15 + 0.85 * diff, 0.0, 1.0);
    vec2 fc = gl_FragCoord.xy;
    float ink = mcHatch(fc.x + fc.y, 8.0) * (1.0 - smoothstep(0.55, 0.75, tone));
    ink = max(ink, mcHatch(fc.x - fc.y, 8.0) * (1.0 - smoothstep(0.30, 0.50, tone)));
    ink = max(ink, mcHatch(fc.y, 5.0) * (1.0 - smoothstep(0.10, 0.25, tone)));
    ink = max(ink, smoothstep(0.86, 0.93, r));
    return mix(vec3(0.96, 0.94, 0.88), vec3(0.18, 0.18, 0.22), ink);
  }
  // Unreachable: clampMatcapStyle keeps the uniform inside the list. Loud
  // magenta, so a look added to MATCAP_LABELS without a branch here shows up.
  return vec3(1.0, 0.0, 1.0);
}

// Procedural hemispheric matcap. muv in [0,1]^2 from the (camera-space)
// normal; r = distance from the matcap centre (1 at the silhouette edge).
vec3 matcap(vec2 muv, int style, vec3 objPos) {
  vec2 c = muv * 2.0 - 1.0;       // [-1,1]
  float r = clamp(length(c), 0.0, 1.0);
  float rim = pow(r, 3.0);        // bright edge
  float core = 1.0 - r;           // bright centre
  // A fake top-left key light.
  float key = clamp(dot(normalize(vec3(c, 0.6)), normalize(vec3(-0.5, 0.6, 0.6))), 0.0, 1.0);
  key = pow(key, 2.0);
  if (style == 0) {
    // CHROME: cool steel with a hot specular pip + rim.
    vec3 base = mix(vec3(0.10, 0.12, 0.16), vec3(0.55, 0.62, 0.72), core);
    base += vec3(0.9) * pow(key, 6.0);          // specular
    base += vec3(0.25, 0.35, 0.5) * rim;        // cool rim
    return base;
  } else if (style == 1) {
    // CLAY: warm matte, soft shading, faint rim.
    vec3 base = mix(vec3(0.18, 0.10, 0.08), vec3(0.78, 0.52, 0.40), 0.3 + 0.7 * key);
    base += vec3(0.15, 0.10, 0.08) * rim;
    return base;
  } else if (style == 2) {
    // NEON: dark body, electric edge glow + magenta/cyan ramp.
    vec3 inner = vec3(0.02, 0.0, 0.05);
    vec3 edge = mix(vec3(0.0, 1.0, 0.9), vec3(1.0, 0.1, 0.8), muv.x);
    vec3 base = mix(inner, edge, pow(r, 2.0));
    base += edge * pow(key, 3.0) * 0.6;
    return base;
  }
  return matcapMore(style, c, r, rim, key, objPos);
}
`;
