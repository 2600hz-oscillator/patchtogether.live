// The OBJ surface looks ("matcap styles"): the label list, the style range, the
// shared GLSL chunk, and back-compat for the three looks saved racks already use.
//
// ⚠ SCOPE — what these tests CANNOT see, and where that is covered instead:
//   * They never COMPILE the GLSL: the node `unit` lane has no WebGL context.
//     The compile + draw proof is e2e/tests/toybox-matcap-styles.spec.ts, tagged
//     `@webgl-smoke`, which runs on SwiftShader on every PR: it picks every look
//     through the face's MATCAP select and asserts each one draws a non-blank,
//     distinct picture with no GL errors. The style is a uniform, so there is ONE
//     OBJ program per renderer; "compiles with every style" means that program
//     compiles AND every branch draws.
//   * They prove the old three looks are the SAME SOURCE TEXT as before, not the
//     same pixels. The pixel check is the existing VRT scenes obj-teapot (CHROME),
//     obj-spot and obj-bird-ernest (CLAY), obj-sphere (NEON), obj-icosahedron
//     (CHROME) and the OBJ presets, none of which this change should move.

import { describe, it, expect } from 'vitest';
import { MATCAP_GLSL } from './toybox-matcap';
import { MATCAP_LABELS, MATCAP_STYLES, clampMatcapStyle } from './toybox-content';
import { __OBJ_FRAG_SRC_FOR_TEST, __OBJ_VERT_SRC_FOR_TEST } from './modules/toybox';
import {
  __WORKER_OBJ_FRAG_SRC_FOR_TEST,
  __WORKER_OBJ_VERT_SRC_FOR_TEST,
} from './worker/toybox-worker-handle';

// The matcap() function exactly as it shipped in modules/toybox.ts before the
// surface looks were added (origin/main a34c8ded5, the OBJ_FRAG_SRC body). It
// is a FROZEN fixture: never edit it to make a test pass. Racks, presets and
// exports saved since Phase 3 store style indexes 0..2 and expect these looks.
const ORIGINAL_MATCAP = `// Procedural hemispheric matcap. muv in [0,1]^2 from the (camera-space)
// normal; r = distance from the matcap centre (1 at the silhouette edge).
vec3 matcap(vec2 muv, int style) {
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
  } else {
    // NEON: dark body, electric edge glow + magenta/cyan ramp.
    vec3 inner = vec3(0.02, 0.0, 0.05);
    vec3 edge = mix(vec3(0.0, 1.0, 0.9), vec3(1.0, 0.1, 0.8), muv.x);
    vec3 base = mix(inner, edge, pow(r, 2.0));
    base += edge * pow(key, 3.0) * 0.6;
    return base;
  }
}
`;

/** The text between two markers of `src` (exclusive of `from`, inclusive of
 *  `through`). Throws if either is missing, so a moved marker fails loudly. */
function slice(src: string, from: string, through: string): string {
  const a = src.indexOf(from);
  if (a < 0) throw new Error(`marker not found: ${from}`);
  const b = src.indexOf(through, a + from.length);
  if (b < 0) throw new Error(`marker not found after ${from}: ${through}`);
  return src.slice(a + from.length, b + through.length);
}

/** Every `style == N` comparison in the GLSL, in source order. */
function styleBranches(src: string): number[] {
  return [...src.matchAll(/style == (\d+)\)/g)].map((m) => Number(m[1]));
}

describe('MATCAP_LABELS / MATCAP_STYLES', () => {
  it('the first three looks keep their index and name (saved racks store the index)', () => {
    expect(MATCAP_LABELS.slice(0, 3)).toEqual(['CHROME', 'CLAY', 'NEON']);
  });

  it('adds looks beyond the original three', () => {
    expect(MATCAP_STYLES).toBe(MATCAP_LABELS.length);
    expect(MATCAP_STYLES).toBeGreaterThan(3);
  });

  it('labels are unique, short, plain upper-case words', () => {
    expect(new Set(MATCAP_LABELS).size).toBe(MATCAP_LABELS.length);
    for (const l of MATCAP_LABELS) {
      expect(l, l).toMatch(/^[A-Z][A-Z ]{1,11}$/);
    }
  });
});

describe('clampMatcapStyle — the index the GL passes draw', () => {
  it('passes every listed index through unchanged (0..2 included)', () => {
    for (let i = 0; i < MATCAP_STYLES; i++) expect(clampMatcapStyle(i)).toBe(i);
  });

  it('rounds, then clamps into the list', () => {
    expect(clampMatcapStyle(1.4)).toBe(1);
    expect(clampMatcapStyle(1.6)).toBe(2);
    expect(clampMatcapStyle(-3)).toBe(0);
    expect(clampMatcapStyle(-Infinity)).toBe(0);
    expect(clampMatcapStyle(MATCAP_STYLES + 5)).toBe(MATCAP_STYLES - 1);
    expect(clampMatcapStyle(Infinity)).toBe(MATCAP_STYLES - 1);
  });

  it('NaN / a missing value draws style 0, as the old inline clamp did', () => {
    expect(clampMatcapStyle(NaN)).toBe(0);
    expect(clampMatcapStyle(undefined as unknown as number)).toBe(0);
  });
});

describe('MATCAP_GLSL — one branch per look', () => {
  it('has exactly one `style == N` branch for every index 0..MATCAP_STYLES-1', () => {
    const branches = styleBranches(MATCAP_GLSL).sort((a, b) => a - b);
    expect(branches).toEqual(Array.from({ length: MATCAP_STYLES }, (_, i) => i));
  });

  it('each added look is commented with its label, in index order', () => {
    // The comment heading each branch names the look, so a branch and its
    // label cannot drift apart unnoticed.
    for (let i = 3; i < MATCAP_STYLES; i++) {
      const body = slice(MATCAP_GLSL, `style == ${i}) {`, ':');
      expect(body.trim(), `style ${i}`).toBe(`// ${MATCAP_LABELS[i]}:`);
    }
  });

  it('has no unresolved template interpolation', () => {
    expect(MATCAP_GLSL).not.toContain('${');
  });
});

describe('MATCAP_GLSL — the original three looks are unchanged', () => {
  it('the shared prelude (c, r, rim, core, key) is byte-identical', () => {
    const prelude = slice(ORIGINAL_MATCAP, 'vec3 matcap(vec2 muv, int style) {', 'key = pow(key, 2.0);');
    const now = slice(MATCAP_GLSL, 'vec3 matcap(vec2 muv, int style, vec3 objPos) {', 'key = pow(key, 2.0);');
    expect(now).toBe(prelude);
  });

  it.each([
    [0, 'if (style == 0) {', 'if (style == 0) {'],
    [1, '} else if (style == 1) {', '} else if (style == 1) {'],
    // NEON was the bare `else` fallback; it is now an explicit `style == 2`.
    [2, '  } else {\n    // NEON', '  } else if (style == 2) {\n    // NEON'],
  ])('style %i body is byte-identical', (_i, oldHead, newHead) => {
    const before = slice(ORIGINAL_MATCAP, oldHead, 'return base;');
    const after = slice(MATCAP_GLSL, newHead, 'return base;');
    expect(after).toBe(before);
  });

  it('styles 0..2 are tested BEFORE any added look is reached', () => {
    // The added looks live in matcapMore(), called only after the three
    // original branches have each returned.
    const fn = slice(MATCAP_GLSL, 'vec3 matcap(vec2 muv, int style, vec3 objPos) {', '\n}\n');
    expect(styleBranches(fn)).toEqual([0, 1, 2]);
    expect(fn.trimEnd().endsWith('return matcapMore(style, c, r, rim, key, objPos);\n}')).toBe(true);
  });
});

describe('both OBJ renderers use the shared looks', () => {
  const renderers = [
    ['main-thread factory', __OBJ_VERT_SRC_FOR_TEST, __OBJ_FRAG_SRC_FOR_TEST],
    ['worker renderer', __WORKER_OBJ_VERT_SRC_FOR_TEST, __WORKER_OBJ_FRAG_SRC_FOR_TEST],
  ] as const;

  for (const [name, vert, frag] of renderers) {
    describe(name, () => {
      it('interpolates MATCAP_GLSL verbatim and keeps no private matcap copy', () => {
        expect(frag).toContain(MATCAP_GLSL);
        expect(frag.split('vec3 matcap(').length - 1).toBe(1);
      });

      it('calls matcap with the model-space position the solid looks need', () => {
        expect(frag).toContain('matcap(muv, uMatcap, vObjPos)');
        expect(frag).toMatch(/\bin vec3 vObjPos;/);
        expect(vert).toMatch(/\bout vec3 vObjPos;/);
        expect(vert).toContain('vObjPos = (');
        expect(vert).toMatch(/uniform vec3\s+uMeshCenter;/);
        expect(vert).toMatch(/uniform float\s+uMeshScale;/);
      });

      it('leaves no unresolved interpolation in either shader', () => {
        expect(vert).not.toContain('${');
        expect(frag).not.toContain('${');
      });
    });
  }
});
