# TUBESET — DISPLAY notes (CRT raster, bloom, glow, glass, master)

Files: `display-passes.ts`, `display-math.ts`, `mask.ts`, `display.test.ts`.
Specs: 10-crt-core.md, 20-glass-bloom-post.md P4–P7, 50-host-params.md §1 / §3.3 / §4.

## Pass graph (`buildDisplayPasses()`)

| id | out | inputs | target | enabled |
|---|---|---|---|---|
| `disp.crt` | `disp.lit` | `decoded`, `mask`, `prev:disp.lit` | padded 0.07, rgba16f, **mips, persistent** | always |
| `disp.bloomBlur` | `disp.bloomBlur` | `disp.lit` (mips) | padded 0.07 × `bloomBlurScale`, rgba16f (linear light) | `phosphorBloom > 0` (bypass `disp.lit`) |
| `disp.bloom` | `disp.emission` | `disp.lit`, `disp.bloomBlur` | padded 0.07, rgba16f, mips | `phosphorBloom > 0` (bypass `disp.lit`) |
| `disp.glow` | `disp.glow` | `disp.emission` (mips) | padded 0.07 × `glowScale`, rgba16f (linear light) | `crtBloom > 0` (bypass `disp.emission`) |
| `disp.glass` | `disp.glass` | `disp.lit`, `disp.emission`, `disp.glow` | output, rgba16f, premultiplied | always |
| `disp.master` | `final` | `source`, `disp.glass` | output, rgba16f, premultiplied | not neutral (bypass `disp.glass`) |

`mask` = `defaultMaskTexture()` from `mask.ts` (384×96 RGBA float, repeat, mips).

**Blur stores and lazy mips (perf, 2026-12-25).** `disp.bloomBlur` and `disp.glow` sample
mip ≥ 1 of their input, so `blurScale(lod)` stores them at half size from LOD 1 up (a quarter
of the fragments; readers sample normalised field UV, and the glass pass maps the glow with
the emission's full size). The bloom is split so only the 12-tap blur moves to the small store;
`disp.bloom` mixes it into the full-size emission. "(mips)" marks an input in the pass's
`mipInputs`: the pipeline rebuilds a chain only when such a reader binds it, so with bloom and
glow off no chain is built. Measured on an Apple M5 (Metal, 1024×768): INIT 4.5 → 3.4 ms,
the glow presets 17–26 → 8–12 ms at SD.

## Integrator contract assumptions (please honour or tell me)

1. **Padded size** = `(outW + 2·round(0.07·outH)) × (outH + 2·round(0.07·outH))`. Only `disp.crt`
   relies on this (`padPixels()` → `u_pad`); every reader re-derives the origin from
   `u_<input>_size`, so any symmetric padding works for them.
2. `disp.crt` reads `prev:disp.lit` while writing `disp.lit` → the persistent target must be
   ping-ponged (same as the signal chain's snow).
3. `mask` texture must be uploaded as a **filterable** format with mips (RGBA16F from the
   Float32Array; RGBA32F is not filterable / mip-generatable in core WebGL2). Values reach ≈1.1.
4. Padded textures use CLAMP_TO_EDGE; the shaders implement zero-outside themselves.
5. Shaders declare their own `in vec2 v_uv; out vec4 o_color;`; I use `u_res` (my uniform,
   = outW×outH) rather than the pipeline's `u_outSize`, whose meaning per pass is ambiguous.
   I do not use `u_time/u_frame/u_field`; `u_tubeField` is mine.

## ctx.p keys read (all from 50-host-params §1 / NOTES-host.md)

`displayType, phosphor, maskScale, geoCurve, geoZoom, geoStretch, moire, jitter, fringe,
beamConvergeAngle (deg), rgbShift, phosphorConverge, soften, humBar, flicker, phosphorBloom,
glow, spectral, lensFisheye, transparentOutside, extendEdges, screenPulse, screenPulseShutter,
screenPulseRefresh, screenPulseRatio, screenPulsePersistence, screenPulseReadout,
screenPulseAngle (deg), screenPulseJitter, screenPulseEdge, rainbowInterference, exposureFlash,
dryWet, outputBrightness, outputContrast, crtVignette` (`DISPLAY_PARAM_KEYS`).
Tube coupling is NOT re-applied (HOST folds it in). Optional, default-neutral, not defined by
HOST: `hostPreviewScale, camRoll, camYaw, camPitch, camDist, camZoom, camDoF, camFocus`
(`DISPLAY_OPTIONAL_KEYS`).

Display-side transforms: deg→rad, `crtBloom = min(glow^0.72, 1)`, refresh/shutter ladder snap
(Screen Pulse only; mask ripple uses raw values), mask pitch from `maskScale`.

## Deviations / UNCERTAIN choices

1. **Clocks.** `mt = ctx.time`; footage fps fixed at 30 (`TUBE_FPS`, host default for
   non-video); tube clock `vshimmer = vframe = time·30`. So the tube clock freezes with the
   module's freeze param (reference keeps it free-running while paused). Seed = 1.
2. **Persistence via `prev:`** uses true P22 decay per frame `exp(−dt/τ)`, τ = 0.05–2 ms ×
   (1.15, 1, 0.45), combined as `max(L, decay·prevL)` in linear light. With those constants the
   decay is < 1e-3 at 60 fps, so it is gated off (`u_persistOn`) in practice — faithful to the
   reference, which models persistence analytically inside Screen Pulse. dt ≤ 0 → no feedback.
   If the lead wants visible trails, that needs a non-reference long-tail term.
3. **Mask tile peaks** are the measured chromaticities rescaled to equal luma (mean of the
   three peak lumas). Reason: structure comes from luma, colour from luma-normalised chroma;
   raw peaks would make green columns ~1.5× brighter than red and break the measured 128×96
   luma period. ±2 % per-capsule variance; mean luma measured from the generated tile
   (`maskNormalisation()` = 0.5/mean, tested).
4. No procedural slot fallback (the tile is always bound). No `captureChroma` (no param).
5. Camera preset garnish skipped (host forces `cameraAngle = 0`). The continuous rig + DoF are
   implemented but only `lensFisheye` can activate projection with HOST's keys; DoF (16 taps ×
   re-evaluated light+coverage) runs only when `camDoF > 0`.
6. Lit stages after the mask stay in linear light (the reference's lin/delin round trips
   between gain stages are identities on ≥ 0 values) — saves 10 pow() per pixel.
7. Flash events, Screen Pulse beam/wander/slips, flicker gain, analytic mean are per-frame CPU
   scalars (`display-math.ts`); the flash sin-hash is JS double precision (spec: approximate).
8. Glow target uses the same padding as lit/emission (spec allows a larger halo apron).
9. Spectral/vignette/flicker/glow-scatter are uniform-gated branches in the glass pass.

## Cost estimate (texture fetches / pixel; 1080p ⇒ padded ≈ 2072×1232 = 2.55 Mpx)

| pass | fetches | notes |
|---|---|---|
| crt | 1–3 base; +30 with soften; mask slot 2 (fast) / 9 (per-gun, common); procedural 0; +1 persistence | + 5 warps (coverage) when geometry on; Screen Pulse ≤ 2×9 loop iters × vec3 exp ALU |
| mip gen lit | ~1.33 writes | only when bloom (or glow, with bloom off) reads it |
| bloom blur | 12 at ¼ of the pixels from LOD 1 | skipped at 0 |
| bloom mix | 2 | skipped at 0 |
| mip gen emission | ~1.33 | only when glow runs |
| glow | 32 (mip-sampled) at ¼ of the pixels from LOD 1 | skipped at glow 0 |
| glass (2.07 Mpx) | 2 (+1 glow, +13 spectral) ; DoF ×17 | |
| master | 2 | skipped at neutral |

Rough total at heavy settings ≈ 45–60 fetches/px over ~2.5 Mpx plus mips: est. 2.5–4 ms on a
laptop iGPU-class part; typical presets (no soften/spectral) ≈ 1.5–2.5 ms. (Estimate written
before the half-size blurs; the measured whole-module numbers are in the pass-graph section.)

## Validation

`display.test.ts`: maths mirrors, mask tile (size, periods, stagger, duty, mean/normalisation),
graph integrity (ids, inputs, prev: of persistent, sampler↔input binding, every set uniform is
declared, finite values), gating, and glslangValidator (`-S frag`) on all the frags (skips if
the tool is absent; negative-controlled by hand). `pipeline.test.ts`: scaled padded targets and
the mip-read scan (every pass that samples a chain above mip 0 declares it). The real-GPU
render smoke renders every preset at every tier with lazy and with eager mips and requires
identical bytes.

## Sub-controls

Display-side sub-controls (skew direction, soft size, bloom size, flicker rate, hum speed/bands,
flash rate, capture band softness, moire beat/drift, rainbow stripes/speed, static convergence
shift, glow core/tail size, prism spread, vignette size) are listed in `NOTES-subcontrols.md`.
Every default reproduces the former constant (`u_moireK = [1.06, 1.5]`, `u_rainbowK = [3.2, 1.25]`,
`u_vigK = 0.45`, all multipliers 1).
