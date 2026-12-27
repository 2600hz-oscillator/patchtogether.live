// LINES — procedural line/grid mono-video source.
//
// What renders:
//   - Procedural sin-wave-edged lines at a chosen orientation, frequency,
//     and thickness. Phase scrolls slowly so the demo is visibly animated.
//   - FM: the picture patched into `fm` bends the line frequency per pixel.
//     Mid-grey leaves it at the Amp value, white packs the lines tighter,
//     black spreads them out, by up to one octave each way at full FM Depth.
//
// Output type is `mono-video`; downstream consumers (OUTPUT, future
// MIXER mono pots, COLORIZER via implicit upcast to video) will route
// through the engine's input-texture lookup.
//
// Inputs:
//   fm (mono-video): frequency modulator for the line pattern, scaled by fmDepth.
//   orient / amp / thickness / phase (cv, paramTarget=…): per-param CV.
//
// Outputs:
//   out (mono-video): the rendered procedural line pattern.
//
// Params:
//   orient (linear 0..1): line orientation (0 = horizontal → 1 = vertical).
//   amp (linear 0.5..50 lpx): line frequency (lines per width).
//   thickness (linear 0..1): line duty cycle.
//   phase (linear 0..1): phase offset (scrolls slowly over time).
//   fmDepth (linear 0..1): how far the fm picture bends the line frequency (1 = one octave each way).

import type { VideoModuleDef } from '$lib/video/module-registry';
import type { VideoNodeHandle, VideoNodeSurface } from '$lib/video/engine';

const FRAG_SRC = `#version 300 es
precision highp float;

in vec2 vUv;
out vec4 outColor;

uniform float uOrient;     // 0 = horizontal, 0.5 = diagonal, 1 = vertical
uniform float uAmp;        // lines per screen
uniform float uThickness;  // 0..1 — band half-width
uniform float uPhase;      // 0..1 — scroll
uniform float uFmDepth;    // 0..1 — octaves of swing either side of uAmp
uniform float uHasFm;      // 1 when a picture is patched into fm
uniform sampler2D uFm;

void main() {
  // Rotate UV so 'orient' selects the line direction. We center on (0.5,
  // 0.5) so the rotation happens around the canvas middle instead of the
  // bottom-left corner, which would slide the pattern off-screen at high
  // orient values.
  //
  // Spec convention: orient=0 -> HORIZONTAL lines (wave varies along Y),
  // orient=1 -> VERTICAL lines (wave varies along X). We swap sin/cos
  // from the naive (cos, sin) ordering so theta=0 reads t = c.y and
  // theta=PI/2 reads t = c.x. The earlier r1 mapping had this inverted
  // (orient=0 produced vertical lines); this is the section 3.7 fix
  // carried into Phase-1.
  float theta = uOrient * 1.5707963; // 0 → 0, 1 → π/2
  vec2 c = vUv - 0.5;
  float t = c.x * sin(theta) + c.y * cos(theta);

  // Procedural line waveform. The sin() argument is the per-pixel phase;
  // we use smoothstep on its absolute distance from a zero crossing to
  // get a soft-edged stripe. Higher uAmp → more lines on screen.
  // uThickness in [0, 1] maps to band half-width: 0 = razor-thin, 1 =
  // fully white. We want bright bands where |wave| < uThickness, with
  // a soft edge straddling that threshold.
  //
  // FM: the fm picture's red channel (mono-video's one channel), mid-grey =
  // no change, scales the frequency along the axis by up to 2^±depth. It does
  // not scale the scroll term, so the pattern drifts at the Amp value's rate
  // everywhere instead of tearing between bright and dark areas. Unpatched the
  // ratio is exactly 1.
  float ratio = uHasFm > 0.5
    ? exp2(uFmDepth * (2.0 * texture(uFm, vUv).r - 1.0))
    : 1.0;
  float wave = abs(sin(6.2831853 * uAmp * (t * ratio + uPhase)));
  float edge = max(0.005, uThickness * 0.5);
  float band = 1.0 - smoothstep(uThickness - edge, uThickness + edge, wave);

  // Phase 0: emit the band as a mono signal in the red channel; the
  // other two RGB channels are zero. Downstream consumers that treat
  // this as a mono-video stream (engine-level upcast to grayscale) only
  // sample R; the implicit-upcast set is documented in graph/types.ts.
  outColor = vec4(band, band, band, 1.0);
}`;

interface LinesParams {
  orient: number;
  amp: number;
  thickness: number;
  phase: number;
  fmDepth: number;
}

const DEFAULTS: LinesParams = {
  orient: 0.0,        // horizontal lines by default
  amp: 12,            // 12 lines per screen
  thickness: 0.35,    // ~35% duty — bright/dark stripes, plenty of contrast
  phase: 0.0,         // scrolls per frame in render loop
  // Half depth, so a cable into `fm` does something without a second move.
  // Nothing patched: no effect at any depth.
  fmDepth: 0.5,
};

export const linesDef: VideoModuleDef = {
  type: 'lines',
  palette: { top: 'Video modules', sub: 'Sources' },
  domain: 'video',
  label: 'lines',
  category: 'sources',
  inputs: [
    { id: 'fm', type: 'mono-video' },
    // Per-param CV inputs. The cross-domain CV bridge in PatchEngine
    // routes audio-side cv signals into VideoEngine.setParam, where the
    // target param id == this input port id. So the port ids MUST match
    // the param ids exactly (`orient`, `amp`, `thickness`, `phase`).
    // `fmDepth` has a fader and no CV jack: the `fm` picture is the
    // modulation, and the depth is how much of it is let in.
    { id: 'orient',    type: 'cv', paramTarget: 'orient', cvScale: { mode: 'linear' } },
    { id: 'amp',       type: 'cv', paramTarget: 'amp', cvScale: { mode: 'linear' } },
    { id: 'thickness', type: 'cv', paramTarget: 'thickness', cvScale: { mode: 'linear' } },
    { id: 'phase',     type: 'cv', paramTarget: 'phase', cvScale: { mode: 'linear' } },
  ],
  outputs: [
    { id: 'out', type: 'mono-video' },
  ],
  params: [
    { id: 'orient',    label: 'Orient',    defaultValue: DEFAULTS.orient,    min: 0,    max: 1,  curve: 'linear' },
    { id: 'amp',       label: 'Amp',       defaultValue: DEFAULTS.amp,       min: 0.5,  max: 50, curve: 'linear', units: 'lpx' },
    { id: 'thickness', label: 'Thickness', defaultValue: DEFAULTS.thickness, min: 0,    max: 1,  curve: 'linear' },
    { id: 'phase',     label: 'Phase',     defaultValue: DEFAULTS.phase,     min: 0,    max: 1,  curve: 'linear' },
    { id: 'fmDepth',   label: 'FM Depth',  defaultValue: DEFAULTS.fmDepth,   min: 0,    max: 1,  curve: 'linear' },
  ],

  //
  // WHAT LINES IS FOR: it is a GRATING. One trigonometric stripe field, dialled
  // by angle, density, duty and offset, emitted as mono-video. Its siblings
  // generate other primitives — `shapes` draws filled figures, `inwards` draws
  // concentric rings — and the thing only this one does is produce a straight
  // parallel field at an arbitrary angle, which is what makes it the fleet's
  // structural test pattern and a modulation texture for everything downstream.
  // The verb is RULE (as in ruled lines).
  //
  // THE TIER LADDER, read back as a sentence: at the smallest tier you get AMP,
  // the line COUNT — a 0.5..50 lpx span is the widest authority on this plate
  // by an order of magnitude, taking the picture from a couple of broad bands
  // to a fine moiré, and it is the control that decides what the pattern IS.
  // Add one and you get ORIENT, which decides which way it runs (0 horizontal,
  // 1 vertical, between = diagonal). Then THICKNESS, the duty cycle — it
  // changes how much ink is on screen but not the figure, and near 1 it just
  // floods the frame white. PHASE is LAST, and the reason is in the def's own
  // prose: the pattern "auto-scrolls on its own … so it is visibly alive
  // without touching a knob; your Phase value adds on top of that drift." It is
  // an offset onto an animation that runs regardless — the least load-bearing
  // control here, and the only one whose effect a player might never notice.
  // FM DEPTH comes after it because it does nothing until a picture is patched
  // into `fm`; it is on the plate because it is that input's only control.
  face: {
    order: ['amp', 'orient', 'thickness', 'phase', 'fmDepth'],

    // ⚠ NO `pages`. Five controls describing ONE grating are a single honest
    // band. Splitting angle from density would buy two headings over five
    // faders and describe the shader's uniform list rather than the module.

    // ⚠ FADERS, NOT KNOBS — the parity-critical declaration. `LinesCard.svelte`
    // draws all four with `NeonFader`, and nothing in a ParamDef separates "a
    // level" from any other continuous scalar, so an undeclared face resolves
    // them to KNOBS and the promotion silently substitutes dials for throws.
    // ⚠ NO DEF-READING GATE CAN SEE THAT — `contract-lock`, `module-docs-lint`
    // and the range assertions all read this same def, which says nothing about
    // the primitive. Declared, not inferred.
    paramCells: { amp: 'fader', orient: 'fader', thickness: 'fader', phase: 'fader', fmDepth: 'fader' },

    // ⚠ NO `bareCells`. One unlabelled band, so no section heading exists to
    // make a caption redundant, and the param labels are the
    // only thing separating five identical throws — the tidyVco side of the
    // per-control-label ruling, not the mixmstrs side.

    // ⚠ MANDATORY FOR A VIDEO DEF — `primaryAudioOutPortId` needs a
    // `type: 'audio'` output and this def has none (`out` is `mono-video`), so
    // any other glyph literal falls through `glyphBinding` to a dead
    // `{kind:'static'}` that reddens module-face-lint's dead-glyph clause. The
    // live picture arrives from `hasVideoSurface(def)` at the lane and the
    // `fullViewBody` extension at the dock — assert THAT, never this.
    glyph: 'none',

    // SCREEN ON/OFF arrives through this slot (#1928). An ADDITION rather than
    // a port: `LinesCard.svelte` draws no preview.
    // See `$lib/ui/modules/lines/shell-extension.ts`.
    extension: 'lines',
  },

  docs: {
    blurb: 'Stripes you can turn, thicken and scroll',
    explanation: "LINES is a procedural mono-video source that renders soft-edged parallel stripes whose orientation, count, thickness, and scroll you dial in. The shader rotates the UV space by Orient (0 = horizontal lines, 1 = vertical, anything between = diagonal), then computes wave = abs(sin(2pi * Amp * (position + Phase))) along that axis and lights up bright bands wherever the wave falls under the Thickness threshold, with a smoothstep soft edge straddling it. The result is a grayscale grating written equally to all three RGB channels (alpha 1). The pattern auto-scrolls on its own (Phase advances steadily over time, time * 0.15 wrapped to 0..1) so it is visibly alive without touching a knob; your Phase value adds on top of that drift. Patch a picture into FM and its brightness bends how tightly the lines are packed, point by point: white packs them closer, black spreads them apart, mid-grey leaves them alone, and FM Depth sets how far. Patch the OUT into an OUTPUT screen, a video mixer, or a colorizer; use it as a structural test pattern or as a moving modulation texture for downstream video modules.",
    inputs: {
      fm: "A picture that bends how tightly the lines are packed, point by point. White areas pack them closer, black areas spread them apart, and mid-grey leaves them where the Amp control puts them. FM Depth sets how far: at 1, white doubles the number of lines and black halves it. With nothing patched it does nothing.",
      orient: "CV input that modulates the Orient control, rotating the grating between horizontal (0) and vertical (1) through diagonal in between.",
      amp: "CV input that modulates the Amp control, changing how many stripes pack across the screen (the spatial frequency of the grating).",
      thickness: "CV input that modulates the Thickness control, widening or narrowing the bright bands (the stripe duty cycle).",
      phase: "CV input that modulates the Phase control, sliding the stripe pattern along its axis on top of the built-in auto-scroll.",
    },
    outputs: {
      out: "mono-video output carrying the rendered grayscale line/grating pattern. Route it to an OUTPUT screen, a video mixer, or a colorizer.",
    },
    controls: {
      orient: "Line orientation, 0 to 1 (linear). 0 = horizontal lines (the wave varies along Y), 1 = vertical lines (varies along X), intermediate values rotate the grating diagonally through pi/2. Default 0.",
      amp: "Line frequency in lines-per-width (lpx), 0.5 to 50 (linear). Higher values pack more stripes across the frame; low values give a few broad bands. Default 12.",
      thickness: "Band duty cycle, 0 to 1 (linear). It is the threshold below which the wave lights up: 0 = razor-thin bright lines, raising it fattens the bright bands until near 1 the frame goes mostly white. Default 0.35.",
      phase: "Phase offset, 0 to 1 (linear), sliding the stripes along their axis. Added on top of the steady built-in auto-scroll, so the pattern drifts even at 0. Default 0.",
      fmDepth: "How strongly the picture in the FM input bends the line spacing, 0 to 1 (linear). 0 = the FM input does nothing, 1 = up to twice as many lines in white areas and half as many in black ones. It has no effect with nothing patched into FM. Default 0.5.",
    },
  },
  factory(ctx, node): VideoNodeHandle {
    const gl = ctx.gl;
    const program = ctx.compileFragment(FRAG_SRC);

    const uOrient    = gl.getUniformLocation(program, 'uOrient');
    const uAmp       = gl.getUniformLocation(program, 'uAmp');
    const uThickness = gl.getUniformLocation(program, 'uThickness');
    const uPhase     = gl.getUniformLocation(program, 'uPhase');
    const uFmDepth   = gl.getUniformLocation(program, 'uFmDepth');
    const uHasFm     = gl.getUniformLocation(program, 'uHasFm');
    const uFm        = gl.getUniformLocation(program, 'uFm');

    // Bound while nothing is patched into fm, so the sampler always has a
    // texture to point at. uHasFm = 0 keeps it from being read.
    const emptyTex = gl.createTexture();
    if (!emptyTex) throw new Error('LINES: createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, emptyTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE,
      new Uint8Array([0, 0, 0, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    const { fbo, texture } = ctx.createFbo();

    const params: LinesParams = { ...DEFAULTS, ...(node.params as Partial<LinesParams>) };

    const surface: VideoNodeSurface = {
      fbo,
      texture,
      draw(frame) {
        const g = frame.gl;
        g.bindFramebuffer(g.FRAMEBUFFER, fbo);
        g.viewport(0, 0, ctx.res.width, ctx.res.height);
        g.useProgram(program);

        // Auto-scroll: phase advances at a steady rate so the demo is
        // obviously alive without the user touching a knob. The user's
        // explicit `phase` param is added on top.
        const autoPhase = (frame.time * 0.15) % 1;
        g.uniform1f(uOrient,    params.orient);
        g.uniform1f(uAmp,       params.amp);
        g.uniform1f(uThickness, params.thickness);
        g.uniform1f(uPhase,     params.phase + autoPhase);
        g.uniform1f(uFmDepth,   params.fmDepth);
        // LINES patched into its own FM would read the texture this draw is
        // writing, which GL refuses; treat that cable as unpatched.
        const input = frame.getInputTexture(node.id, 'fm');
        const fmTex = input === texture ? null : input;
        g.uniform1f(uHasFm, fmTex ? 1 : 0);
        g.uniform1i(uFm, 0);
        g.activeTexture(g.TEXTURE0);
        g.bindTexture(g.TEXTURE_2D, fmTex ?? emptyTex);

        ctx.drawFullscreenQuad();
        g.bindFramebuffer(g.FRAMEBUFFER, null);
      },
      dispose() {
        gl.deleteFramebuffer(fbo);
        gl.deleteTexture(texture);
        gl.deleteTexture(emptyTex);
        gl.deleteProgram(program);
      },
    };

    return {
      domain: 'video',
      surface,
      setParam(paramId, value) {
        if (paramId in params) (params as unknown as Record<string, number>)[paramId] = value;
      },
      readParam(paramId) {
        return (params as unknown as Record<string, number>)[paramId];
      },
      dispose() { surface.dispose(); },
    };
  },
};
