# TUBESET — SIGNAL notes

Files: `signal-passes.ts` (`buildSignalPasses(tier)`, `rasterGeometry`), `signal-math.ts`
(pure mirrors + `resolveSignal(ctx.p)`), `signal.test.ts` (maths, graph integrity, glslang
compile of every frag for all 3 tiers).

## Pass graph (in order)

| id | out | inputs | target | enabled |
|---|---|---|---|---|
| sig.glowExtract | sig.glowHalo | source | source rgba16f mips | postGlow>0 or halation>0 (bypass source) |
| sig.glow | sig.glowOut | source, sig.glowHalo (mips) | source rgba16f mips | glow/halation >0, or tier≠SD and outW>1440 (mip proxy) |
| sig.snow | sig.snow | source, prev:sig.snow | active rgba16f persistent | analogSnow>0 (bypass source; the encoder reads it only when on) |
| sig.encode | sig.wave | sig.glowOut (mips when its lod>0), sig.snow | raster r32f nearest | always |
| sig.transportPre | sig.pre | sig.wave | raster rg32f | always (R=b, G=dropout run) |
| sig.bendState | sig.bendSt | sig.pre, self | lines×(24/47/128) rgba32f, `iterations` = ⌈max(1, NC−1) / (lookback+1)⌉ | circuitBend>0 |
| sig.bend | sig.bent | sig.pre, sig.bendSt | raster rg32f | circuitBend>0 (bypass sig.pre) |
| sig.fm | sig.rx | sig.bent, sig.wave | raster rg32f (signal, conf) | always |
| sig.measure | sig.meas | sig.rx | 1×lines rgba32f | always |
| sig.analyze | sig.rxState | sig.meas, prev:sig.rxState | fixed 2×1 rgba32f persistent | always |
| sig.lineState | sig.lines | sig.meas, prev:sig.rxState | 1×lines rgba32f | always |
| sig.demod | sig.demod | sig.rx, sig.lines | active rgba32f | always |
| sig.decode | sig.dec | sig.demod, sig.lines, sig.rx, sig.rxState, source | output rgba16f | always |
| sig.sharpen | sig.sharp | sig.dec | output rgba16f | postSharpen>0 (bypass sig.dec) |
| sig.modBlocks / sig.modPrefix / sig.mod | sig.modBlk / sig.modPre / sig.mod | sig.sharp … | output (32f/32f/16f) | modMix>0 (bypass sig.sharp) |
| sig.feedback | **decoded** | sig.mod, prev:decoded | output rgba16f persistent | feedbackMix≥0.02 (bypass sig.mod) |

Aliases chain: at defaults `decoded → sig.mod → sig.sharp → sig.dec`; the pipeline must resolve
bypass aliases transitively.

**Perf notes (2026-12-25).** The raster signals keep full 32-bit precision but only the channels
they use (r32f / rg32f): every write puts 0 in B and 1 in A, which is what a one- or two-channel
float texture reads back, so the change is bit-identical. The bend scan fills `lookback + 1`
chunk columns per draw (`bendLookback()` is the one copy of the lookback, passed as
`u_bend3.w`): column c reads only column c − lookback − 1, so a group never depends on itself.
Same runs from the same states, bit-identical, about half the draws. A one-draw variant that
walks each chain per fragment was also bit-identical but measured slower at HI, so it was dropped.

## Integrator contract notes
- **`u_iter` is declared `float`**; the iterated pass lists `'self'` explicitly in `inputs` and
  never reads it on iteration 0. All my uniforms are float/vec4/float[64] (`u_hann`).
- I do not use `u_time`/`u_frame`/`u_field`/`u_outSize`; sizes come from `textureSize`.
- Raster textures are indexed texel (x = sample, y = line n, line 0 = first VBI line); image
  textures are GL images (v_uv.y = 1 top). `sig.rxState` stores offsets from the initial state
  (cleared texture == initial state hP 0, agc 1, locks 1), so `prev:` black on the first frame /
  after resize is a correct reset.
- `ctx.raster` must come from `rasterGeometry(tier, srcW, srcH)` (exported here).
- Modblocks/prefix fragments beyond the block count `discard` (cheap; texture content there is
  undefined and never read).

## ctx.p keys read (all through `readParam`, defaults = 50 §1 UI defaults)
burn, bleed, postSharpen, postGlow, halation, signalClean, drift, chromaBleed, circuitBend,
bendMotion, bendFrequencyMHz, bendQ, bendBoostDB, bendThresholdLowIRE, bendThresholdHighIRE,
bendFeedback, bendFeedbackDelay, jitter, tear, vroll, dropouts, dropoutStyle, ghosting, humBar,
headSwitch, topSpectral, sparkle, sparkleBand, grit, modMix, modWaves, modReact, modLowpass,
modOrient, modColor, modDir, modBlend, soften, feedbackMix, fbZoom, fbRotate, fbHue, fbTrails.
Not defined by HOST (read if present, else inert defaults): analogSnow (0), analogSnowSize (1),
analogSnowPool (0), snowFloor (0), leftEdge (0). Tube coupling is NOT re-added (HOST folds it
into `jitter`). Cross-checked against NOTES-host.md.

## Deviations / UNCERTAIN choices
1. **SD uses the frozen-kernel differences** of 40 §8: inverted axis-aligned snow grid,
   bilinear (LOD 0) source fetch, hard-clamped Y/C crosstalk, ghost γ>0 only, no bend width
   normalisation, roll target `1+21R^1.3+1.5ν`, unnormalised V evidence. HI/SOURCE use the scaled
   formulas. (30 describes the scaled forms "at SD"; I followed 40's diff table.)
2. **Clocks:** vframe = tf = `ctx.frame`; colour field = `ctx.field`; interlace parity =
   `ctx.field & 1`; snow innovation field counter = frame; snow lock clock = 0.72·(0.5·frame)
   (field clock advancing 0.5 per rendered frame, per the spec recommendation). fps for snow pool
   and bend line time = `1/dt` clamped 1..240 (30 when dt=0). Seed constant 1.
3. **Snow** is off in the reference fill (crtWarp forced 0); here it is reachable only through the
   legacy keys above, which HOST does not expose → effectively inert, as in the reference.
4. **Circuit bend:** chunked scan (K=32; SOURCE K=max(32, ⌈W_a/128⌉)) carries exact DF-I biquad
   state per chunk; each fragment replays from its chunk start (≤K steps for delay ≤2 samples).
   For feedback delay D>2 the replay starts ⌈(D−2)/K⌉ chunks earlier with a 256-entry ring;
   feedback taps older than that window are taken as 0 — exact for the output sample, approximate
   only inside the warm-up (fb ≤ 0.25, decays through the filter).
5. Bend is applied to x ∈ active window on every line (40 literal), not only active rows.
6. Dropout TBC sign: `+` when H(·,67) < 0.5. Rounding everywhere is floor(v+0.5).
7. Tear false-sync edges only when syncFault>0 (40 §4.2.6; 30 omits the condition).
8. **H-PLL velocity clamped to ±180·sx** and NaN/Inf state reset (reference is unbounded:
   1.008^525 per fully unsynced frame would overflow). Burst phase kept wrapped to [−π,π).
9. With a clean signal the lock settles at the burst-lock filter fixed point 0.955 (spec formula;
   40 §12 says "lock → 1"); colour killer then gives cLock ≈ 0.97.
10. Post glow / halation sized on the source; enabled pass also provides the mipmapped source for
   the scaled-tier 1440-px LOD proxy (encode reads `sig.glowOut`).
11. Mod and blend are one pass (`sig.mod`); phase prefix = 2-level scan (16-px blocks, fract'ed
   block sums); IIR evaluated backward with warm-up W = ⌈ln 0.004/ln(1−α)⌉ ∈ [8,48] (starts at
   the true line start when closer). modFine = 0.95 (host constant).
12. Feedback honours `feedbackMix` (HOST forces 0 → pass always skipped).
13. SOURCE: progressive, no beam; demod gain gS above 1440 px; no raster cap (see cost).

## Cost estimate (texture fetches per pixel / texel; SD raster 910×525 = 478k samples)
| pass | grid | fetches | note |
|---|---|---|---|
| glowExtract / glow | source | 1 / 41 | only when used |
| snow | 752×480 | 125 + 1 (amount>0), else 0 | off by default |
| encode | raster | 1–4 | + snow 1 |
| transportPre | raster | 1–7 | ghost/dropout/head add taps |
| bendState | 24×525 × 23 iters | ≤K=32 (one column per iter) | tiny |
| bend | raster | avg 16 (D≤2), ≤ D+2K otherwise | ≈ 0.5–1 ms when on |
| fm | raster | 4 | 8 Gaussians |
| measure / analyze / lineState | 525 / 2 / 525 texels | 250 / 1050 / ≤525 | ~0.15M loop steps total |
| demod | 752×480 | 32 (SD), 64 (HI) | rotator, no per-tap trig |
| decode | output | ≤ 3×3 + 2 | |
| sharpen | output | 5 | when on |
| mod (3 passes) | output | 16 + ≤120/16 + ~8+W(≈20) | when modMix>0 |
| feedback | output | 2 | normally skipped |

SD at 1080p output estimate: ~1.5–3 ms on a laptop GPU with mod on, bend off; +~1 ms with bend.
HI ≈ 2× the raster passes. SOURCE at 1080p is ≈ 6× SD raster work with 42 demod taps — the
main perf risk (no cap applied).
14. **Sync depth = mean of the sync plateau (integrator fix).** The raw minimum over the scan
   window is biased ~3σ low by the FM noise floor (0.004 always on), which drove AGC to ≈0.90 at
   SD and ≈0.81 at HI on a clean signal (picture 10–20 % dark). `sig.measure` now averages the
   samples below −0.20 (≥ 4 of them) and keeps the raw minimum otherwise.

## Sub-controls

Signal-side sub-controls (glow knee/spread, halation size/tint, tear/jitter/dropout rates via hash
epochs `u_ep = floor(tf·rate)`, dropout length, head-switch height, echo delay, hum speed/bands, RF
hiss floor `u_dmg3.w`, grain size, roll speed, AGC speed, line blend, wave speed) and the snow /
left-edge keys are listed in `NOTES-subcontrols.md`. Every default reproduces the former constant.
