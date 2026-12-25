# TUBESET — sub-controls

Granular controls over values that used to be hard-coded in the shaders or folded into one knob.
Every default reproduces the old constant exactly, so INIT and every preset render unchanged
(asserted per key in `subcontrols.test.ts`; uniform snapshots of all 12 presets × 3 tiers matched
before/after except the new uniform slots, which carry the old constants). Presets stamp every key
at its default (no preset was retuned). No CV jacks; modulation is the mod-slot system's job.

Amount-type keys (`analogSnow`, `rfNoise`, `leftEdge`, `convergeShift`, `vignette`) are primary
axes of their group macro with canonical voice 0 (the macro fades them, never dials them in).
`crtVignette = min(0.7·min(tube,1) + vignette, 1)`.

`analogSnow*`, `snowFloor`, `leftEdge` were already implemented in the signal chain but had no
user param (dormant); they are now exposed with their previous inert defaults.

Declaration order (= face order within each page):

| key | group | label | range | default | controls |
|---|---|---|---|---|---|
| `rgbShiftAngle` | color | Skew Dir | -180..180 linear deg | 0 | Turns the direction RGB Skew pulls red and blue apart. 0 keeps the stock direction, which also turns as RGB Skew rises. |
| `postGlowSpread` | color | Trail Length | 0.25..4 log × | 1 | Scales how far the glow trail reaches. 1 is the stock length, which still grows with Glow Trail. Needs Glow Trail above 0. |
| `halationRadius` | color | Halo Size | 0.25..2 log × | 1 | Scales how wide the halation halo spreads. Needs Halation above 0. |
| `halationTint` | color | Halo Tint | 0..2 linear | 1 | Colour of the halation halo: 0 is neutral white, 1 the stock warm red, 2 a deep red. Needs Halation above 0. |
| `glowThreshold` | color | Glow Knee | 0..0.9 linear | 0.22 | Brightness where Glow Trail and Halation start to pick up light. Lower lets midtones glow too. |
| `tearRate` | damage | Tear Rate | 0.02..1 log | 1 | How often the torn rows change. 1 picks new rows every frame; lower holds each tear for several frames. |
| `jitterRate` | damage | Jitter Rate | 0.02..1 log | 1 | How often the line jitter changes. 1 is a new wobble every frame; lower makes it shudder in slower steps. |
| `leftEdge` | damage | Line Start | 0..1 linear | 0 | Start-of-line instability: the left edge of the picture frays and wobbles in colour. |
| `rollSpeed` | damage | Roll Speed | -3..3 linear × | 1 | Speed of the roll once hold is lost. 1 is stock; negative rolls the other way. Needs Roll above 0. |
| `agcSpeed` | damage | AGC Speed | 0.1..4 log × | 1 | How fast the receiver gain chases the sync level. Slow makes the brightness pump after tears and rolls. |
| `dropoutLength` | damage | Drop Length | 0.1..4 log × | 1 | Scales how long each dropout runs along its line. Needs Dropouts above 0. |
| `dropoutRate` | damage | Drop Rate | 0.02..1 log | 1 | How often the dropouts move to new lines. 1 is every frame; lower holds each dropout in place for longer. |
| `headSwitchHeight` | damage | Head Height | 0.25..4 log × | 1 | Scales how tall the head-switch band is, growing up from the bottom of the frame. Needs Head Noise above 0. |
| `humSpeed` | damage | Hum Speed | -3..3 linear × | 1 | Speed of the hum band drift. 1 is stock, 0 stands still, negative drifts the other way. Needs Hum above 0. |
| `humBands` | damage | Hum Bands | 1..8 linear | 1 | How many hum bands stack up the screen. Needs Hum above 0. |
| `ghostDelay` | damage | Echo Delay | 0.25..4 log × | 1 | Scales how far behind the echo lands. Needs Echo above 0. |
| `flashRate` | damage | Flash Rate | 0.1..4 log × | 1 | Tempo of the exposure flashes. 1 is stock; lower spaces them out, higher fires them faster. Needs Flashes above 0. |
| `gritSize` | noise | Grain Size | 0.25..4 log × | 1 | Scales the size of the colour blotches in the grain. Needs Grain above 0. |
| `rfNoise` | noise | RF Hiss | 0..1 linear | 0 | Broadband hiss on the radio link: fine noise all over the picture, and sync and colour lock weaken as it rises. |
| `analogSnow` | noise | Snow | 0..1 linear | 0 | Content-following snow: soft coloured flecks that gather on edges and bright detail. |
| `analogSnowSize` | noise | Snow Size | 0..1 linear | 1 | Size of each snow fleck. At SD the scale runs the other way (right is finer). Needs Snow above 0. |
| `analogSnowPool` | noise | Snow Hold | 0..1 linear | 0 | How long snow flecks linger and pool from frame to frame. Needs Snow above 0. |
| `snowFloor` | noise | Snow Floor | 0..1 linear | 0 | Lets snow fall on flat and dark areas too, not only on detail. Needs Snow above 0. |
| `modSpeed` | waves | Band Speed | 0..8 linear × | 1 | How fast the wave bands travel. 1 is stock, 0 freezes them. Needs Waves above 0. |
| `softenRadius` | screen | Soft Size | 0.25..4 log × | 1 | Scales how far the beam spot spreads. Needs Beam Soft above 0. |
| `scanBlend` | screen | Line Blend | 0.25..3 log × | 1 | How much each scan line blends into its neighbours (SD and HI only): low gives crisp stepped lines, high a smooth picture. |
| `phosphorBloomRadius` | screen | Bloom Size | 0.25..4 log × | 1 | Scales how far cell bloom spills, separate from how much. Needs Cell Bloom above 0. |
| `flickerSpeed` | screen | Flicker Rate | 0.1..4 log × | 1 | Speed of the slow supply sag inside the flicker. 1 is stock. Needs Flicker above 0. |
| `screenPulseSoft` | capture | Band Soft | 0.25..4 log × | 1 | Scales the softness of the capture band edges. 1 is stock, which also softens with Beam Soft. Needs Capture above 0. |
| `moireBeat` | capture | Moire Beat | 0..0.3 linear | 0.06 | Pitch mismatch between mask and sensor. Small values give wide slow ripples, larger ones fine tight ones. Needs Moire above 0. |
| `moireSpeed` | capture | Moire Drift | -6..6 linear rad/s | 1.5 | How fast the moire ripples crawl. 0 stands still, negative crawls the other way. Needs Moire above 0. |
| `rainbowStripes` | capture | Stripes | 0.5..12 log | 3.2 | How many rainbow stripes cross the screen. Needs Rainbow above 0. |
| `rainbowSpeed` | capture | Stripe Speed | -5..5 linear Hz | 1.25 | How fast the rainbow stripes scroll, in stripes per second. Negative scrolls the other way. Needs Rainbow above 0. |
| `convergeShift` | converge | Static Shift | 0..1 linear | 0 | The beams are offset by the same amount everywhere, centre included, along the skew angle. Adds to Misconverge. |
| `glowCore` | glass | Core Size | 0.25..4 log × | 1 | Scales the tight inner part of the glass glow, separate from its amount. Needs Glass Glow above 0. |
| `glowTail` | glass | Tail Size | 0.25..4 log × | 1 | Scales the wide outer haze of the glass glow, separate from its amount. Needs Glass Glow above 0. |
| `spectralSpread` | glass | Prism Spread | 0.25..3 log × | 1 | Scales how far the prism spreads its colours. Needs Prism above 0. |
| `vignette` | glass | Vignette | 0..1 linear | 0 | Darkens the corners of the glass. Adds to the vignette that Character brings. |
| `vignetteSize` | glass | Vig Size | 0.5..2 log × | 1 | Size of the bright centre the vignette leaves. Small closes in tight, large keeps the darkening to the far corners. |

## Not exposed (and why)

- Circuit bend: already fully granular (freq, Q, drive, wander, gates, regen).
- Mask strength vs pitch: already separate (`phosphor`, `maskScale`).
- Peaking radius (fixed 1-texel kernel): fractional radii need a filtered rewrite; low value.
- Moire grating tilt (0.10), rainbow axis tilt (18°), flash band shapes: low performance value.
- Head-switch noise texture and specks keep sizzling every frame (only band position/height/rate is held).
- H-PLL / burst-lock loop gains: destabilise the receiver for little visual return; AGC speed covers the useful case.
- Curvature profile, top-burst height, cross-colour comb: niche; kept as stock constants.
- Frame feedback (`fb*`): inert in the reference, kept internal.
