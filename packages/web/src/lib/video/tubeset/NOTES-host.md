# TUBESET — HOST notes (params / macros / presets)

Files: `params.ts`, `macros.ts`, `presets.ts`, `params.test.ts`.

## What the pass builders read

`ctx.p = resolveParams(node.params)`. It contains:
- every key in the list below, clamped to range, discrete keys rounded;
- macro keys always reported as `0.5` (already applied, do not use them);
- `crtVignette = min(0.7 · min(tube, 1) + vignette, 1)` (Character's share plus the GLASS Vignette knob);
- fixed internals: `feedbackMix 0`, `fbZoom 1`, `fbRotate 0`, `fbHue 0`, `fbTrails 0.94`, `screenPulseSpeed 0.35`.

**Tube terms are already added** (do NOT add them again): `phosphor +1·t`, `geoCurve +0.55·t`,
`moire +0.5·t`, `jitter +0.12·t`, `fringe +0.35·t`, `flicker +0.2·t`, `phosphorBloom +0.32·t`
(each then `min(…, 1)`), `t = min(tube,1)`. Every other transform (deg→rad, `glow^0.72`,
`peaking`, shutter/refresh ladder snap, mask pitch from `maskScale`, beat pulse = 0) is the
pass builder's job. Values stay in user units.

## Full key list (83 params: 72 spec keys + 9 macros + preset + freeze)

Plus 39 sub-controls (granular sizes / rates / tints, and the formerly dormant snow and
left-edge keys), listed with ranges and defaults in `NOTES-subcontrols.md`; each page's table
below shows only the original keys — `TUBESET_GROUPS` is authoritative for order.

| group | keys (face priority order) |
|---|---|
| master | preset, dryWet, rasterTier, outputBrightness, outputContrast (+ hidden freeze) |
| color | macroColor, chromaBleed, bleed, burn, signalClean, drift, rgbShift, postSharpen, postGlow, halation |
| bend | macroBend, circuitBend, bendFrequencyMHz, bendQ, bendBoostDB, bendMotion, bendThresholdLowIRE, bendThresholdHighIRE, bendFeedback, bendFeedbackDelay |
| damage | macroDamage, tear, jitter, vroll, dropouts, dropoutStyle, headSwitch, humBar, ghosting, exposureFlash, topSpectral |
| noise | macroNoise, sparkle, grit, sparkleBand |
| waves | macroWaves, modMix, modWaves, modReact, modLowpass, modOrient, modColor, modDir, modBlend |
| screen | macroScreen, phosphor, displayType, maskScale, soften, phosphorBloom, screenPulsePersistence, flicker, geoZoom, screenPulseRefresh, screenPulseJitter, screenPulseEdge, tube |
| capture | macroCapture, screenPulse, screenPulseShutter, screenPulseAngle, screenPulseReadout, screenPulseRatio, moire, rainbowInterference |
| converge | macroConverge, fringe, beamConvergeAngle, phosphorConverge |
| glass | macroGlass, geoCurve, glow, spectral, lensFisheye, geoStretch, transparentOutside, extendEdges |

Ranges/defaults follow 50-host-params §1 UI values. Enums: rasterTier SD/HI/SOURCE,
displayType Slot/Grille/Dot/Fine/Grid, dropoutStyle Flare/Black/Repeat/Mono/Skew,
modOrient Horiz/Vert, modColor Mono/RGB, modDir Fwd/Rev, modBlend Over/Multiply/Screen/Add,
transparentOutside Black/Clear, extendEdges Clip/Extend. Log curves: bendFrequencyMHz, bendQ,
modWaves, screenPulseShutter.

## Deviations / UNCERTAIN choices

1. **Macros are stateless.** The reference stores a captured voicing + home intensity per group.
   Here the voicing is read from the detail values each resolve, and the knob has a fixed
   neutral: `0.5 = as set` (identity), `0 = group at neutral`, `1 = strongest axis at its bound`
   (voiced) or full canonical look (dormant). Below centre a clean group does nothing.
   The graph keeps detail values untouched; only `ctx.p` changes.
2. **Canonical voicings are ours** (reference: UNCERTAIN). Tables in `TUBESET_MACRO_GROUPS`;
   each group's largest voice is 1 (damage→headSwitch, color→chromaBleed, screen→phosphor, …).
   vroll, exposureFlash, flicker, screenPulseJitter/Edge/Persistence, signalClean, geoStretch,
   lensFisheye have canonical voice 0 (too destructive or animating for a default push).
3. **Support axes (dormant push)** lerp from the CURRENT value toward canonical by I (spec says
   from neutral; identical at defaults, but continuous for edited values). Discrete support axes
   (dropoutStyle, modOrient/Color/Dir/Blend, transparentOutside, extendEdges) are never moved.
4. **`tube` is exposed** as one advanced SCREEN knob, "Character" (last on the page). Reason: it
   is the only route to `crtVignette`, and it is a SCREEN macro primary axis anyway.
5. **rasterTier default = 0 (SD)**, not the reference reset value 2: cheapest on SwiftShader and
   period-correct. INIT therefore uses SD.
6. Excluded: chaos, retired v1 macros (legacy snow keys were later exposed as sub-controls), cameraAngle/Sway, group-master aliases,
   feedback fb* (emitted as fixed internals only), screenPulseSpeed (internal constant).
   `rasterSource` is honoured on input only when `rasterTier` is absent (→ 2 or 0).
7. outputContrast UI range 0.5..1.5 (reference load clamp was wider; not mirrored).
8. Presets stamp every param except `preset` and `freeze` (`TUBESET_STAMP_KEYS`); macros 0.5.

## Integrator hand-off

- `tubesetDef.params = [...TUBESET_PARAM_DEFS]` (includes `preset` and `freeze`); `help` → `docs.controls`.
- `noUserControl: TUBESET_NO_USER_CONTROL` (freeze, writer 'internal').
- Switch-shaped (0/1 discrete, default 0) → ACKNOWLEDGED_LATCHING: `modDir`, `extendEdges`.
- Preset recall: `tubesetPresetValues(slot)` (null for unknown) → one `mutateNode`; engine ignores `preset`.
- Macro landmarks at 0 / 0.5 / 1 ("off" / "as set" / "full").

## Recommended face layout

Pages = `TUBESET_GROUPS` order (10 pages → tab rail). Face `order` lane tier: `preset`, `dryWet`.
Per page, first two are its headline cells:
MASTER preset·dryWet | COLOR macroColor·chromaBleed | BEND macroBend·circuitBend |
DAMAGE macroDamage·tear | NOISE macroNoise·sparkle | WAVES macroWaves·modMix |
SCREEN macroScreen·phosphor | CAPTURE macroCapture·screenPulse | CONVERGE macroConverge·fringe |
GLASS macroGlass·geoCurve. Faders: dryWet, the nine macros, and each group amount
(circuitBend, modMix, screenPulse). Suggested clusters: BEND "resonator"(freq,Q,drive,wander) /
"gate"(low,high) / "regen"; SCREEN "mask"(depth,type,pitch) / "beam"(soft,bloom,decay,flicker,overscan) /
"supply"(refresh,wobble,ripple,character); CAPTURE "camera"(shutter,tilt,readout,trim) / "sensor"(moire,rainbow).
Possible xyPad: none natural (beamConvergeAngle is polar with fringe — could be a polar control later).
