// TUBESET — a virtual cathode-ray television set: composite encode, tape / RF
// transport damage, receiver decode, then a phosphor raster with shadow-mask,
// beam, persistence, bloom, glass and a filmed-screen capture model.
//
// Own-code, clean-room. The physics is public: NTSC composite timing (SMPTE
// 170M), quadrature colour encode/decode, FM tape transport, P22 phosphor decay,
// aperture/shadow-mask geometry and Gaussian beam spots, rolling-shutter capture
// of a refreshing raster. No proprietary shader code was consulted or
// transliterated. The pass graph lives in `../tubeset/` (signal-passes.ts,
// display-passes.ts, mask.ts); this file only wires it into the engine:
// `../tubeset/pipeline.ts` owns every GL object.
//
// Clocks (lead decision): `field = frame mod 4`, advanced once per rendered
// frame, so the colour phase and interlace parity alternate frame to frame.
// While `freeze` is set (the VRT harness), `time`, `frame` and `field` are 0
// and every frozen draw starts from cleared history. Once a frozen frame is
// drawn the graph is not re-run at all (the last output is held; a param edit
// draws one more frame). `dt` is the clamped
// frame.time delta (0 while frozen) — so every visible motion derives from the
// engine clock, never wall time.
//
// Output: the display chain ends in premultiplied RGBA16F 'final'; engine
// textures are straight-alpha RGBA8 (cf. toybox OVER's un-premultiply for the
// RGBA8 store), so a present pass un-premultiplies (and zeroes non-finite
// texels) into a ping-ponged managed RGBA8 pair.

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';
import type { PortDef } from '$lib/graph/types';
import {
  TUBESET_DEFAULTS,
  TUBESET_GROUPS,
  TUBESET_NO_USER_CONTROL,
  TUBESET_PARAMS,
  TUBESET_PARAM_DEFS,
} from '../tubeset/params';
import { resolveParams } from '../tubeset/macros';
import { buildSignalPasses, rasterGeometry } from '../tubeset/signal-passes';
import { buildDisplayPasses } from '../tubeset/display-passes';
import { defaultMaskTexture } from '../tubeset/mask';
import { TubesetPipeline } from '../tubeset/pipeline';
import {
  ModSlew,
  TUBESET_MOD_DEFAULTS,
  TUBESET_MOD_FACE_KEYS,
  TUBESET_MOD_INPUTS,
  TUBESET_MOD_NO_USER_CONTROL,
  TUBESET_MOD_PARAM_DEFS,
  TUBESET_MOD_SLOTS,
  applyModSlots,
  modDepthKey,
  modDestKey,
  modInKey,
  modPortId,
  modSlotsActive,
  modSmoothKey,
} from '../tubeset/mod-slots';
import type { PassCtx, RasterTier, TubesetPass } from '../tubeset/types';

/** Present pass: premultiplied RGBA16F 'final' → the engine's straight-alpha RGBA8. */
const PRESENT_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
out vec4 outColor;
uniform sampler2D uFinal;
void main() {
  vec4 c = texture(uFinal, vUv);
  if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0);
  c = clamp(c, 0.0, 1.0);
  outColor = c.a > 1e-4 ? vec4(c.rgb / c.a, c.a) : vec4(0.0);
}`;

/** Performance params that get a CV jack (not one jack per param). */
export const TUBESET_CV_PARAMS = [
  'dryWet',
  'macroColor',
  'macroBend',
  'macroDamage',
  'macroNoise',
  'macroWaves',
  'macroScreen',
  'macroCapture',
  'macroConverge',
  'macroGlass',
  'circuitBend',
  'geoCurve',
] as const;

const CV_INPUTS: PortDef[] = TUBESET_CV_PARAMS.map((id) => ({
  id,
  type: 'cv',
  paramTarget: id,
  cvScale: { mode: 'linear' },
}));

const LABEL = new Map(TUBESET_PARAMS.map((p) => [p.key, p.label]));

/** Every pass of the module for one raster tier, in execution order. */
export function tubesetPasses(tier: RasterTier): TubesetPass[] {
  return [...buildSignalPasses(tier), ...buildDisplayPasses()];
}

function toTier(v: number | undefined): RasterTier {
  const t = Math.round(v ?? 0);
  return t === 1 ? 1 : t === 2 ? 2 : 0;
}

/** Sub-headers inside the bigger bands (grouping hints over each page's own keys). */
const FACE_CLUSTERS: Partial<Record<string, readonly { label: string; controls: readonly string[] }[]>> = {
  bend: [
    { label: 'resonator', controls: ['bendFrequencyMHz', 'bendQ', 'bendBoostDB', 'bendMotion'] },
    { label: 'gate', controls: ['bendThresholdLowIRE', 'bendThresholdHighIRE'] },
    { label: 'regen', controls: ['bendFeedback', 'bendFeedbackDelay'] },
  ],
  screen: [
    { label: 'mask', controls: ['phosphor', 'displayType', 'maskScale'] },
    { label: 'beam', controls: ['soften', 'phosphorBloom', 'screenPulsePersistence', 'flicker', 'geoZoom'] },
    { label: 'supply', controls: ['screenPulseRefresh', 'screenPulseJitter', 'screenPulseEdge', 'tube'] },
  ],
  capture: [
    { label: 'camera', controls: ['screenPulseShutter', 'screenPulseAngle', 'screenPulseReadout', 'screenPulseRatio'] },
    { label: 'sensor', controls: ['moire', 'rainbowInterference'] },
  ],
};

const FACE_ORDER = [...TUBESET_GROUPS.flatMap((g) => g.keys), ...TUBESET_MOD_FACE_KEYS];

/** The MOD page: one cluster per slot (destination, depth, slew). */
const MOD_PAGE = {
  id: 'mod',
  label: 'MOD',
  controls: TUBESET_MOD_FACE_KEYS,
  clusters: TUBESET_MOD_SLOTS.map((n) => ({
    label: `mod ${n}`,
    controls: [modDestKey(n), modDepthKey(n), modSmoothKey(n)],
  })),
  clusterFlow: 'row' as const,
};

export const tubesetDef: VideoModuleDef = {
  type: 'tubeset',
  domain: 'video',
  label: 'tubeset',
  category: 'effects',
  // DEPRECATED (2026-12-25): VIRTUAL CRT replaces this module. It stays loadable
  // so old racks still open, and sits in the menu's Deprecated group.
  palette: { top: 'Deprecated', sub: 'Deprecated' },
  inputs: [{ id: 'in', type: 'video' }, ...CV_INPUTS, ...TUBESET_MOD_INPUTS],
  outputs: [{ id: 'out', type: 'video' }],
  params: [...TUBESET_PARAM_DEFS, ...TUBESET_MOD_PARAM_DEFS],
  noUserControl: [...TUBESET_NO_USER_CONTROL, ...TUBESET_MOD_NO_USER_CONTROL],

  // TUBESET is a whole television in one module, so its face is ten pages that
  // follow the signal from the input to the glass: MASTER (preset, mix, quality,
  // trims), then COLOR → BEND → DAMAGE → NOISE → WAVES (what happens to the
  // signal on its way in), then SCREEN → CAPTURE → CONVERGE → GLASS (what the
  // tube and the camera filming it do to the picture). A last MOD page holds
  // the eight assignable mod slots (`../tubeset/mod-slots.ts`): each routes one
  // MOD jack to any continuous control at a bipolar depth.
  //
  // THE LANE TIER IS `preset` THEN `dryWet`: a look is the first gesture and the
  // mix is the second — at Mix 0 the module is a wire.
  //
  // Every group page leads with its macro (one knob that scales the whole group:
  // centre = as set) and then the group's headline control.
  face: {
    order: FACE_ORDER,
    pages: [
      ...TUBESET_GROUPS.map((g) => {
        const clusters = FACE_CLUSTERS[g.id];
        return {
          id: g.id,
          label: g.label,
          controls: g.keys,
          ...(clusters ? { clusters } : {}),
        };
      }),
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
    // ⚠ MANDATORY FOR A VIDEO DEF: there is no audio output, so any other glyph
    // literal resolves to a dead static glyph. The picture comes from the
    // video surface + the `fullViewBody` extension.
    glyph: 'none',
    // Live CRT preview + SCREEN ON/OFF. See `$lib/ui/modules/tubeset/shell-extension.ts`.
    extension: 'tubeset',
  },

  docs: {
    blurb: 'Earlier TV screen effect, replaced by Virtual CRT',
    explanation:
      'TUBESET turns any video into a picture on a simulated cathode-ray television. The input is encoded into a composite signal, carried through a tape / RF transport where it can tear, roll, drop out, ghost and be circuit-bent, then decoded by a modelled receiver with its own sync and colour lock. The decoded picture is drawn by a scanning beam onto a phosphor screen — slot, grille, dot, fine or grid mask — with persistence, bloom, convergence error, curved glass, vignette and an optional camera-filmed-screen model (shutter bands, moiré, rainbow). Each of the nine group pages has a macro knob: centre leaves the group as set, down fades it to clean, up pushes it harder. Preset recalls a full look in one undoable edit. Quality picks the internal raster: SD is the cheapest and most period-correct, SOURCE the sharpest and heaviest.',
    inputs: {
      in: 'Video input — the picture to put on the tube. When unpatched the set shows a black signal (the receiver still draws its raster and glass).',
      ...Object.fromEntries(
        TUBESET_CV_PARAMS.map((id) => [id, `CV that sweeps the ${LABEL.get(id) ?? id} control across its range, centred on its current setting.`]),
      ),
      ...Object.fromEntries(
        TUBESET_MOD_SLOTS.map((n) => [
          modPortId(n),
          `Assignable modulation input ${n}. Mod ${n} Dest picks which control it moves and Mod ${n} Depth how far: at depth ±1 a full-scale ±1 CV sweeps the whole knob travel. Unpatched, the slot does nothing.`,
        ]),
      ),
    },
    outputs: {
      out: 'Video output — the finished tube picture (straight alpha; Outside = Clear leaves the area beyond the glass transparent).',
    },
    controls: {
      ...Object.fromEntries(TUBESET_PARAMS.map((p) => [p.key, `${p.label} — ${p.help}`])),
      ...Object.fromEntries(
        TUBESET_MOD_SLOTS.flatMap((n) => [
          [modInKey(n), `Mod ${n} In — the raw value arriving on the MOD ${n} jack (written by the cable, no control).`],
          [modDestKey(n), `Mod ${n} Dest — which control the MOD ${n} jack moves. OFF disconnects the slot. Several slots on one control add together. Preset recall leaves the routing alone.`],
          [modDepthKey(n), `Mod ${n} Depth — how far, and which way, MOD ${n} moves its destination. ±1 lets a full-scale CV sweep the whole knob travel; 0 is off.`],
          [modSmoothKey(n), `Mod ${n} Slew — smooths the MOD ${n} signal before it is applied (time constant, ms). 0 follows the cable exactly.`],
        ]),
      ),
    },
  },

  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const params: Record<string, number> = { ...TUBESET_DEFAULTS, ...TUBESET_MOD_DEFAULTS };
    for (const [k, v] of Object.entries(node.params ?? {})) {
      if (k in params && typeof v === 'number') params[k] = v;
    }
    // Mod slots: the slewed per-slot CV, applied to the raw params before
    // resolveParams (macros etc. then see an ordinary record).
    const slew = new ModSlew();
    let modLive = false;
    let effective: Readonly<Record<string, number>> = params;
    const resolveNow = (dt: number): void => {
      const moving = slew.step(params, dt);
      modLive = moving;
      effective = modSlotsActive(params) ? applyModSlots(params, slew.values) : params;
      resolved = resolveParams(effective);
    };
    let resolved = resolveParams(params);
    resolveNow(0);
    let dirty = false;

    const pipe = new TubesetPipeline(gl, () => ctx.drawFullscreenQuad(), [defaultMaskTexture()]);
    let tier = toTier(resolved.rasterTier);
    pipe.setPasses(tubesetPasses(tier));

    const present = ctx.compileFragment(PRESENT_FRAG);
    const uFinal = gl.getUniformLocation(present, 'uFinal');
    const outA = ctx.createFbo();
    const outB = ctx.createFbo();
    let front = outA;
    let back = outB;

    // Module clocks (see header).
    let lastEngineT: number | null = null;
    let time = 0;
    let frame = 0;
    let frames = 0;
    let heldFrozen = false;
    let lastSrc: WebGLTexture | null = null;
    let lastW = ctx.res.width;
    let lastH = ctx.res.height;

    const surface: VideoNodeSurface = {
      fbo: front.fbo,
      texture: front.texture,
      draw(f) {
        const g = f.gl;
        const frozen = (params.freeze ?? 0) >= 0.5;
        // FREEZE holds the last frame outright once a frozen frame has been
        // drawn: NOT re-running the graph pins the receiver / phosphor history,
        // so the picture is bit-still (the VRT harness asserts exactly that). A
        // param edit while frozen draws ONE more frame so the edit is visible.
        // Every frozen draw starts from the same state (see below).
        if (
          frozen && heldFrozen && !dirty &&
          ctx.res.width === lastW && ctx.res.height === lastH &&
          f.getInputTexture(node.id, 'in') === lastSrc
        ) return;
        let dt = 0;
        if (!frozen) {
          dt = lastEngineT === null ? 0 : Math.min(0.1, Math.max(0, f.time - lastEngineT));
        }
        if (dirty || modLive) {
          resolveNow(dt);
          dirty = false;
          const t = toTier(resolved.rasterTier);
          if (t !== tier) {
            tier = t;
            pipe.setPasses(tubesetPasses(tier));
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
          // A FROZEN FRAME IS CANONICAL: fresh history with the clocks at zero,
          // so it depends only on the params, the input and the size. Holding
          // the running clocks made it depend on how many live frames ran
          // before the freeze landed. That count varies with runner speed, and
          // so did the noise, phosphor and receiver state baked into the held
          // picture. Two VRT runs differed by the whole preview.
          pipe.dropTargets();
          time = 0;
          frame = 0;
        }
        lastEngineT = f.time;

        const src = f.getInputTexture(node.id, 'in');
        lastSrc = src;
        heldFrozen = frozen;
        const pctx: PassCtx = {
          p: resolved,
          tier,
          raster: rasterGeometry(tier, W, H),
          outW: W,
          outH: H,
          srcW: W,
          srcH: H,
          time,
          frame,
          field: frame % 4,
          dt,
        };
        const fin = pipe.render(pctx, src);

        g.bindFramebuffer(g.FRAMEBUFFER, back.fbo);
        g.viewport(0, 0, W, H);
        g.useProgram(present);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, fin.tex);
        g.uniform1i(uFinal, 0);
        ctx.drawFullscreenQuad();
        g.bindFramebuffer(g.FRAMEBUFFER, null);

        [front, back] = [back, front];
        surface.texture = front.texture;
        surface.fbo = front.fbo;
        frames++;
      },
      resize() {
        // Managed RGBA8 outputs are resized by the engine; the float graph is
        // re-allocated here (history reset).
        pipe.dropTargets();
        lastW = ctx.res.width;
        lastH = ctx.res.height;
        heldFrozen = false;
      },
      dispose() {
        pipe.dispose();
        for (const o of [outA, outB]) {
          gl.deleteFramebuffer(o.fbo);
          gl.deleteTexture(o.texture);
        }
        gl.deleteProgram(present);
      },
    };

    let disposed = false;
    return {
      domain: 'video',
      surface,
      setParam(id, v) {
        // `preset` is store-only: recall is a graph edit (tubeset-preset-actions),
        // so writing the index here changes nothing the engine renders.
        if (!(id in params) || typeof v !== 'number') return;
        if (params[id] === v) return;
        params[id] = v;
        if (id !== 'preset' && id !== 'freeze') dirty = true;
      },
      readParam(id) {
        return params[id];
      },
      read(key) {
        if (key === 'isFloat') return pipe.caps.floatRender;
        if (key === 'framesElapsed') return frames;
        if (key === 'tier') return tier;
        // Test probe: the raw params after the mod slots (before macros).
        if (key === 'effective') return effective;
        // Test probe: the texture an internal pass name resolved to last frame.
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
