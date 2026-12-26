// VIRTUAL CRT — one video module that does the work of TUBESET, BENTBOX and
// B3NTB0X (owner rulings 2026-12-25; build spec:
// evidence/active/2026-12-25-virtual-crt/virtual-crt-build-spec.html).
//
// It runs TUBESET's whole pass graph unchanged and adds:
//   - BENTBOX's picture bends (row moves, hue, shimmer, Solarize) in a pass
//     ahead of the encoder, stepping in the real raster line count;
//   - B3NTB0X's bend circuit on TUBESET's composite voltage, and a Lock (TBC)
//     on the receiver's line error, both spliced into the graph (see
//     `../virtualcrt/graph.ts`);
//   - Output: TUBE (the whole set) or LINE (the decoded signal, no tube);
//   - LITE: BENTBOX's one-pass shader for slower computers;
//   - a finish pass that mixes with the untouched input, so Mix 0 is the input.
//
// Clocks and FREEZE follow TUBESET exactly (see `./tubeset.ts`): every visible
// motion derives from the engine clock, and a frozen frame is canonical.

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import type { PortDef } from '$lib/graph/types';
import { detectEdge, makeEdgeState } from '$lib/doom/cv-gate-edge';
import { resolveParams } from '../tubeset/macros';
import { rasterGeometry } from '../tubeset/signal-passes';
import { defaultMaskTexture } from '../tubeset/mask';
import { TubesetPipeline } from '../tubeset/pipeline';
import { modDepthKey, modDestKey, modInKey, modPortId, modSmoothKey } from '../tubeset/mod-slots';
import type { PassCtx, RasterTier } from '../tubeset/types';
import {
  VC_CV_PARAMS,
  VC_DEFAULTS,
  VC_LITE_LINES_240,
  VC_NEW_PARAMS,
  VC_NO_USER_CONTROL,
  VC_OUTPUT_LINE,
  VC_PAGES,
  VC_PARAMS,
  VC_PARAM_BY_KEY,
  VC_PARAM_DEFS,
} from '../virtualcrt/params';
import {
  ModSlew,
  VC_MOD_DEFAULTS,
  VC_MOD_FACE_KEYS,
  VC_MOD_INPUTS,
  VC_MOD_NO_USER_CONTROL,
  VC_MOD_PARAM_DEFS,
  VC_MOD_SLOTS,
  applyVcModSlots,
  vcModSlotsActive,
} from '../virtualcrt/mod-slots';
import { VC_WET, virtualcrtPasses } from '../virtualcrt/graph';
import { FINISH_FRAG, LITE_FRAG, PRE_FRAG } from '../virtualcrt/shaders';

const VC_NEW_KEYS: readonly string[] = VC_NEW_PARAMS.map((p) => p.key);

const CV_INPUTS: PortDef[] = VC_CV_PARAMS.map((id) => ({
  id,
  type: 'cv',
  paramTarget: id,
  cvScale: { mode: 'linear' },
}));

/**
 * Mirror gates: raw passthrough (no cvScale); a rising edge toggles the mirror.
 * Declared `edge: 'trigger'` so a patched trigger reaches `setParam` as the
 * bridge's counted `0, 1, level` replay, and the edge is detected THERE, on the
 * bridge's clock. Reading the level in `draw()` (what BENTBOX and B3NTB0X do)
 * misses a trigger shorter than a frame: see trigger-edge-placement.test.ts.
 */
const MIRROR_GATE_INPUTS: PortDef[] = [
  { id: 'mirror_x_gate', type: 'cv', edge: 'trigger', paramTarget: 'mirrorXGate' },
  { id: 'mirror_y_gate', type: 'cv', edge: 'trigger', paramTarget: 'mirrorYGate' },
];

function toTier(v: number | undefined): RasterTier {
  const t = Math.round(v ?? 0);
  return t === 1 ? 1 : t === 2 ? 2 : 0;
}

const n = (r: Readonly<Record<string, number>>, k: string): number => {
  const v = r[k];
  return typeof v === 'number' && Number.isFinite(v) ? v : (VC_DEFAULTS[k] ?? 0);
};

/**
 * The record the pass graph reads: TUBESET's resolved controls (macros
 * applied) plus VIRTUAL CRT's own keys. On LINE and in Lite, Character is
 * resolved as 0: it also nudges the receiver's jitter and Cell Bloom, and a
 * tube knob that picture does not have must not move it.
 */
export function resolveVirtualCrt(raw: Readonly<Record<string, number>>): Readonly<Record<string, number>> {
  const noTube = Math.round(n(raw, 'output')) === VC_OUTPUT_LINE || n(raw, 'lite') >= 0.5;
  const tubesetRaw = noTube ? { ...raw, tube: 0 } : raw;
  const own: Record<string, number> = {};
  for (const k of VC_NEW_KEYS) {
    const spec = VC_PARAM_BY_KEY.get(k)!;
    own[k] = Math.min(spec.max, Math.max(spec.min, n(raw, k)));
  }
  return Object.freeze({ ...resolveParams(tubesetRaw), ...own });
}

/** Is the picture-bend pass doing anything? */
export function preActive(p: Readonly<Record<string, number>>): boolean {
  return colourActive(p) || n(p, 'lineTear') > 0 || n(p, 'hDrift') > 0 || n(p, 'wobble') > 0 || n(p, 'vDrift') > 0;
}

export function colourActive(p: Readonly<Record<string, number>>): boolean {
  return n(p, 'tint') !== 0 || n(p, 'shimmer') > 0 || n(p, 'swim') > 0 || solarEngage(p) > 0;
}

/** Solarize stage weight engage: 0 at rest, 1 once Solarize or Solar Gain has moved 0.05. */
export function solarEngage(p: Readonly<Record<string, number>>): number {
  return Math.min(1, (n(p, 'solar') + Math.abs(n(p, 'solarGain') - 1)) * 20);
}

function trimsActive(p: Readonly<Record<string, number>>): boolean {
  return n(p, 'outputBrightness') !== 0 || n(p, 'outputContrast') !== 1;
}

const FACE_ORDER: readonly string[] = (() => {
  const lead = ['dryWet', 'lineTear', 'fold'];
  const rest = VC_PAGES.flatMap((pg) => pg.keys).filter((k) => !lead.includes(k));
  return [...lead, ...rest, ...VC_MOD_FACE_KEYS];
})();

const MOD_PAGE = {
  id: 'mod',
  label: 'MOD',
  controls: VC_MOD_FACE_KEYS,
  clusters: VC_MOD_SLOTS.map((s) => ({ label: `mod ${s}`, controls: [modDestKey(s), modDepthKey(s), modSmoothKey(s)] })),
  clusterFlow: 'row' as const,
};

const LABEL = new Map(VC_PARAMS.map((p) => [p.key, p.label]));

export const virtualcrtDef: VideoModuleDef = {
  type: 'virtualcrt',
  domain: 'video',
  label: 'virtual crt',
  category: 'effects',
  palette: { top: 'Video modules', sub: 'Processors' },
  inputs: [{ id: 'in', type: 'video' }, ...CV_INPUTS, ...VC_MOD_INPUTS, ...MIRROR_GATE_INPUTS],
  outputs: [{ id: 'out', type: 'video' }],
  params: [...VC_PARAM_DEFS, ...VC_MOD_PARAM_DEFS],
  noUserControl: [...VC_NO_USER_CONTROL, ...VC_MOD_NO_USER_CONTROL],

  // Thirteen pages. LIVE holds what you play: Preset, Output, Lite, Mix, the
  // six bends and the mirrors. Then the circuit and the receiver, TUBESET's
  // signal groups, OUTPUT (quality and trims), TUBESET's tube groups, and MOD.
  //
  // THE LANE TIER IS Mix, then Tear, then Fold: Mix is the fast way out, Tear
  // and Fold are the two biggest single gestures.
  face: {
    order: FACE_ORDER,
    pages: [
      ...VC_PAGES.map((pg) => ({ id: pg.id, label: pg.label, controls: pg.keys, ...(pg.clusters ? { clusters: pg.clusters } : {}) })),
      MOD_PAGE,
    ],
    paramCells: {
      dryWet: 'fader',
      macroColor: 'fader',
      macroBend: 'fader',
      macroDamage: 'fader',
      macroNoise: 'fader',
      macroWaves: 'fader',
      macroScreen: 'fader',
      macroCapture: 'fader',
      macroConverge: 'fader',
      macroGlass: 'fader',
      circuitBend: 'fader',
      modMix: 'fader',
      screenPulse: 'fader',
    },
    // A video def has no audio output: the picture comes from the video
    // surface and the `fullViewBody` extension.
    glyph: 'none',
    // Live picture, SCREEN ON/OFF, fullscreen, full-frame, second display and
    // resize. See `$lib/ui/modules/virtualcrt/shell-extension.ts`.
    extension: 'virtualcrt',
  },

  docs: {
    blurb: 'Old TV screen effect with bent and broken signals',
    explanation:
      'VIRTUAL CRT puts any video on a simulated cathode-ray television, and bends the signal on the way. It replaces TUBESET, BENTBOX and B3NTB0X. The picture is encoded into a composite signal, carried through a tape and RF transport, bent by a circuit, then decoded by a receiver with its own sync and colour lock, and drawn on a phosphor screen behind curved glass. Output picks what leaves OUT: TUBE is the whole set, LINE is the decoded signal with no tube, ready for another module. Lite swaps the whole chain for BENTBOX\'s one-pass picture on slower computers. The LIVE page holds the six biggest bends: Tear, Wobble, Hue, Solarize, Fold and Crush. Each group page has a macro: centre leaves the group as set, down fades it to clean, up pushes it harder. Preset recalls a full look in one undoable edit. At Mix 0 the output is the input, untouched.',
    inputs: {
      in: 'Video input: the picture to put on the set. Unpatched, the set shows a black signal (on TUBE the receiver still draws its raster and glass).',
      ...Object.fromEntries(
        VC_CV_PARAMS.map((id) => [id, `CV that sweeps the ${LABEL.get(id) ?? id} control across its range, centred on its current setting.`]),
      ),
      ...Object.fromEntries(
        VC_MOD_SLOTS.map((s) => [
          modPortId(s),
          `Assignable modulation input ${s}. Mod ${s} Dest picks which control it moves and Mod ${s} Depth how far: at depth ±1 a full-scale ±1 CV sweeps the whole knob travel. Unpatched, the slot does nothing.`,
        ]),
      ),
      mirror_x_gate: 'Gate input (edge / trigger): a rising edge TOGGLES Mirror X on or off. It reads the rising edge, not a held level (hysteresis rise > 0.6, fall < 0.4), so a clock can flip the picture in time.',
      mirror_y_gate: 'Gate input (edge / trigger): a rising edge TOGGLES Mirror Y on or off. Edge-triggered (hysteresis rise > 0.6, fall < 0.4), not level-held.',
    },
    outputs: {
      out: 'Video output: the finished picture, straight alpha. TUBE draws the set (Surround = Clear leaves the area beyond the glass transparent); LINE and Lite are opaque.',
    },
    controls: {
      ...Object.fromEntries(VC_PARAMS.map((p) => [p.key, `${p.label}: ${p.help}`])),
      ...Object.fromEntries(
        VC_MOD_SLOTS.flatMap((s) => [
          [modInKey(s), `Mod ${s} In: the raw value arriving on the MOD ${s} jack (written by the cable, no control).`],
          [modDestKey(s), `Mod ${s} Dest: which control the MOD ${s} jack moves. OFF disconnects the slot. Several slots on one control add together. Preset recall leaves the routing alone.`],
          [modDepthKey(s), `Mod ${s} Depth: how far, and which way, MOD ${s} moves its destination. ±1 lets a full-scale CV sweep the whole knob travel; 0 is off.`],
          [modSmoothKey(s), `Mod ${s} Slew: smooths the MOD ${s} signal before it is applied (time constant, ms). 0 follows the cable exactly.`],
        ]),
      ),
    },
  },

  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const params: Record<string, number> = { ...VC_DEFAULTS, ...VC_MOD_DEFAULTS };
    for (const [k, v] of Object.entries(node.params ?? {})) {
      if (k in params && typeof v === 'number') params[k] = v;
    }
    const slew = new ModSlew();
    let modLive = false;
    let effective: Readonly<Record<string, number>> = params;
    let resolved = resolveVirtualCrt(params);
    const resolveNow = (dt: number): void => {
      modLive = slew.step(params, dt);
      effective = vcModSlotsActive(params) ? applyVcModSlots(params, slew.values) : params;
      resolved = resolveVirtualCrt(effective);
    };
    resolveNow(0);
    let dirty = false;

    const pipe = new TubesetPipeline(gl, () => ctx.drawFullscreenQuad(), [defaultMaskTexture()]);
    let tier = toTier(resolved.rasterTier);
    pipe.setPasses(virtualcrtPasses(tier));

    // Module-level passes (engine quad, RGBA8 straight alpha).
    const pre = ctx.compileFragment(PRE_FRAG);
    const finish = ctx.compileFragment(FINISH_FRAG);
    const lite = ctx.compileFragment(LITE_FRAG);
    const loc = (prog: WebGLProgram, names: readonly string[]): Record<string, WebGLUniformLocation | null> =>
      Object.fromEntries(names.map((nm) => [nm, gl.getUniformLocation(prog, nm)]));
    const uPre = loc(pre, ['uIn', 'uRows', 'uTime', 'uMove', 'uColour', 'uSolar']);
    const uFin = loc(finish, ['uWet', 'uDry', 'uMix', 'uTrim', 'uFx', 'uMirror']);
    const uLite = loc(lite, ['uIn', 'uRows', 'uTime', 'uMove', 'uColour', 'uSolar', 'uMix', 'uTrim', 'uLite', 'uScan', 'uMirror']);

    const black = gl.createTexture();
    if (!black) throw new Error('VIRTUAL CRT: createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, black);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 0]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const preFbo = ctx.createFbo();
    const outA = ctx.createFbo();
    const outB = ctx.createFbo();
    let front = outA;
    let back = outB;

    const mirrorEdge = { x: makeEdgeState(), y: makeEdgeState() };

    let lastEngineT: number | null = null;
    let time = 0;
    let frame = 0;
    let frames = 0;
    let heldFrozen = false;
    let lastSrc: WebGLTexture | null = null;
    let lastW = ctx.res.width;
    let lastH = ctx.res.height;
    let lastLite = false;

    const bindTex = (unit: number, tex: WebGLTexture, u: WebGLUniformLocation | null | undefined): void => {
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      if (u) gl.uniform1i(u, unit);
    };
    const set4 = (u: WebGLUniformLocation | null | undefined, a: number, b: number, c: number, d: number): void => {
      if (u) gl.uniform4f(u, a, b, c, d);
    };
    const set3 = (u: WebGLUniformLocation | null | undefined, a: number, b: number, c: number): void => {
      if (u) gl.uniform3f(u, a, b, c);
    };

    /** Shared uniforms of PRE and LITE: rows, clock, row moves, colour stage. */
    const bendUniforms = (u: Record<string, WebGLUniformLocation | null>, p: Readonly<Record<string, number>>, rows: number): void => {
      if (u.uRows) gl.uniform1f(u.uRows, Math.max(1, rows));
      if (u.uTime) gl.uniform1f(u.uTime, time);
      set4(u.uMove, n(p, 'lineTear'), n(p, 'hDrift'), n(p, 'wobble'), n(p, 'vDrift'));
      set4(u.uColour, n(p, 'tint') / 360, n(p, 'shimmer'), n(p, 'swim'), colourActive(p) ? 1 : 0);
      set3(u.uSolar, n(p, 'solar'), n(p, 'solarGain'), solarEngage(p));
    };

    const surface: VideoNodeSurface = {
      fbo: front.fbo,
      texture: front.texture,
      draw(f) {
        const g = f.gl;
        const frozen = (params.freeze ?? 0) >= 0.5;
        const src = f.getInputTexture(node.id, 'in');
        if (
          frozen && heldFrozen && !dirty &&
          ctx.res.width === lastW && ctx.res.height === lastH && src === lastSrc
        ) return;
        let dt = 0;
        if (!frozen) dt = lastEngineT === null ? 0 : Math.min(0.1, Math.max(0, f.time - lastEngineT));
        if (dirty || modLive) {
          resolveNow(dt);
          dirty = false;
          const t = toTier(resolved.rasterTier);
          if (t !== tier) {
            tier = t;
            pipe.setPasses(virtualcrtPasses(tier));
          }
        }
        const W = ctx.res.width;
        const H = ctx.res.height;
        if (W !== lastW || H !== lastH) {
          pipe.dropTargets();
          lastW = W;
          lastH = H;
        }
        if (!frozen) {
          time = f.time;
          if (frames > 0) frame++;
        } else {
          // A frozen frame is canonical: fresh history, clocks at zero.
          pipe.dropTargets();
          time = 0;
          frame = 0;
        }
        lastEngineT = f.time;
        lastSrc = src;
        heldFrozen = frozen;

        const p = resolved;
        const isLite = n(p, 'lite') >= 0.5;
        if (isLite !== lastLite) {
          // Coming back from Lite: the signal history is stale, start it clean.
          if (!isLite) pipe.dropTargets();
          lastLite = isLite;
        }
        const mirrorX = n(p, 'mirrorX') >= 0.5 ? 1 : 0;
        const mirrorY = n(p, 'mirrorY') >= 0.5 ? 1 : 0;
        const trims = trimsActive(p) ? 1 : 0;

        if (isLite) {
          g.bindFramebuffer(g.FRAMEBUFFER, back.fbo);
          g.viewport(0, 0, W, H);
          g.useProgram(lite);
          bindTex(0, src ?? black, uLite.uIn);
          bendUniforms(uLite, p, Math.round(n(p, 'liteLines')) === VC_LITE_LINES_240 ? 240 : H);
          if (uLite.uMix) g.uniform1f(uLite.uMix, n(p, 'dryWet'));
          set3(uLite.uTrim, n(p, 'outputBrightness'), n(p, 'outputContrast'), trims);
          set4(uLite.uLite, n(p, 'fold'), n(p, 'crush'), n(p, 'phosphorBloom'), n(p, 'grain'));
          if (uLite.uScan) g.uniform2f(uLite.uScan, n(p, 'scanDepth'), frame % 2);
          if (uLite.uMirror) g.uniform2f(uLite.uMirror, mirrorX, mirrorY);
          ctx.drawFullscreenQuad();
        } else {
          const raster = rasterGeometry(tier, W, H);
          let pipeSrc: WebGLTexture | null = src;
          if (src && preActive(p)) {
            g.bindFramebuffer(g.FRAMEBUFFER, preFbo.fbo);
            g.viewport(0, 0, W, H);
            g.useProgram(pre);
            bindTex(0, src, uPre.uIn);
            bendUniforms(uPre, p, raster.activeY1 - raster.activeY0);
            ctx.drawFullscreenQuad();
            pipeSrc = preFbo.texture;
          }
          const pctx: PassCtx = {
            p,
            tier,
            raster,
            outW: W,
            outH: H,
            srcW: W,
            srcH: H,
            time,
            frame,
            field: frame % 4,
            dt,
          };
          const wet = pipe.render(pctx, pipeSrc, VC_WET);

          g.bindFramebuffer(g.FRAMEBUFFER, back.fbo);
          g.viewport(0, 0, W, H);
          g.useProgram(finish);
          bindTex(0, wet.tex, uFin.uWet);
          bindTex(1, src ?? black, uFin.uDry);
          if (uFin.uMix) g.uniform1f(uFin.uMix, n(p, 'dryWet'));
          set3(uFin.uTrim, n(p, 'outputBrightness'), n(p, 'outputContrast'), trims);
          set3(uFin.uFx, n(p, 'crush'), n(p, 'grain'), time);
          if (uFin.uMirror) g.uniform2f(uFin.uMirror, mirrorX, mirrorY);
          ctx.drawFullscreenQuad();
        }
        g.bindFramebuffer(g.FRAMEBUFFER, null);
        g.activeTexture(g.TEXTURE0);

        [front, back] = [back, front];
        surface.texture = front.texture;
        surface.fbo = front.fbo;
        frames++;
      },
      resize() {
        pipe.dropTargets();
        lastW = ctx.res.width;
        lastH = ctx.res.height;
        heldFrozen = false;
      },
      dispose() {
        pipe.dispose();
        for (const o of [preFbo, outA, outB]) {
          gl.deleteFramebuffer(o.fbo);
          gl.deleteTexture(o.texture);
        }
        gl.deleteTexture(black);
        for (const prog of [pre, finish, lite]) gl.deleteProgram(prog);
      },
    };

    let disposed = false;
    return {
      domain: 'video',
      surface,
      setParam(paramId, v) {
        if (typeof v !== 'number') return;
        // Mirror gates: one toggle per rising edge, detected here on the
        // bridge's clock (hysteresis rise > 0.6, fall < 0.4), never in draw().
        if (paramId === 'mirrorXGate' || paramId === 'mirrorYGate') {
          params[paramId] = v;
          const axis = paramId === 'mirrorXGate' ? 'mirrorX' : 'mirrorY';
          if (detectEdge(paramId === 'mirrorXGate' ? mirrorEdge.x : mirrorEdge.y, v)?.pressed === true) {
            params[axis] = params[axis]! >= 0.5 ? 0 : 1;
            dirty = true;
          }
          return;
        }
        // `preset` is store-only: recall is a graph edit (virtualcrt-preset-actions).
        if (!(paramId in params)) return;
        if (params[paramId] === v) return;
        params[paramId] = v;
        if (paramId !== 'preset' && paramId !== 'freeze') dirty = true;
      },
      readParam(id) {
        return params[id];
      },
      read(key) {
        if (key === 'isFloat') return pipe.caps.floatRender;
        if (key === 'framesElapsed') return frames;
        if (key === 'tier') return tier;
        if (key === 'lite') return lastLite;
        // Test probes: the raw params after the mod slots, the resolved record,
        // the pipeline and any internal pass texture from the last frame.
        if (key === 'effective') return effective;
        if (key === 'resolved') return resolved;
        if (key === 'pipeline') return pipe;
        if (key.startsWith('texture:')) return pipe.lastTexture(key.slice(8));
        return undefined;
      },
      dispose() {
        if (disposed) return;
        disposed = true;
        surface.dispose();
      },
    };
  },
};
