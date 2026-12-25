// packages/web/src/lib/video/tubeset/params.ts
//
// TUBESET — the user-facing parameter model (HOST).
//
// Own-code, clean-room. Every KEY below is part of the interface the signal and
// display pass builders read from `ctx.p` (after `resolveParams`, macros.ts), so
// keys are never renamed. Labels, help text and option names are our own,
// written for a rack panel: short, plain, and saying what the control does.
//
// Shape: each entry is a repo `ParamDef` plus three host-only fields (`key`,
// `group`, `help`). `TUBESET_PARAM_DEFS` strips those three so the integrator can
// spread the array straight into `tubesetDef.params`; `help` is meant for
// `docs.controls[id]`.

import type { NoUserControlParam, ParamDef, ParamLandmark, ParamOption } from '$lib/graph/types';

// ── groups ──────────────────────────────────────────────────────────────────

export type TubesetGroupId =
  | 'master'
  | 'color'
  | 'bend'
  | 'damage'
  | 'noise'
  | 'waves'
  | 'screen'
  | 'capture'
  | 'converge'
  | 'glass';

export interface TubesetParamSpec extends ParamDef {
  /** Same as `id`; the key the pass builders read from `ctx.p`. */
  readonly key: string;
  readonly group: TubesetGroupId;
  /** One-line help (docs.controls / advanced tooltip). */
  readonly help: string;
}

/** Preset slot names, in bank order. presets.ts defines the stamps in the SAME
 *  order (a test asserts it); they live here so the `preset` param's options can
 *  be built without params.ts importing presets.ts. */
export const TUBESET_PRESET_NAMES = [
  'INIT',
  'LATE NIGHT',
  'RENTAL TAPE',
  'ARCADE CAB',
  'GRADE MONITOR',
  'SECURITY CAM',
  'CABLE SNOW',
  'BENT CIRCUIT',
  'LOST HOLD',
  'FILMED TUBE',
  'WAVE PRISM',
  'HOT PHOSPHOR',
] as const;

// ── builders ────────────────────────────────────────────────────────────────

interface Extra {
  units?: string;
  curve?: ParamDef['curve'];
  options?: readonly ParamOption[];
  landmarks?: readonly ParamLandmark[];
}

function knob(
  group: TubesetGroupId,
  key: string,
  label: string,
  min: number,
  max: number,
  def: number,
  help: string,
  extra: Extra = {},
): TubesetParamSpec {
  const spec: TubesetParamSpec = {
    id: key,
    key,
    group,
    label,
    defaultValue: def,
    min,
    max,
    curve: extra.curve ?? 'linear',
    help,
    ...(extra.units !== undefined ? { units: extra.units } : {}),
    ...(extra.options !== undefined ? { options: extra.options } : {}),
    ...(extra.landmarks !== undefined ? { landmarks: extra.landmarks } : {}),
  };
  return spec;
}

function choice(
  group: TubesetGroupId,
  key: string,
  label: string,
  names: readonly (string | readonly [string, string])[],
  def: number,
  help: string,
): TubesetParamSpec {
  const options: ParamOption[] = names.map((n, value) =>
    typeof n === 'string' ? { value, label: n } : { value, label: n[0], title: n[1] },
  );
  return knob(group, key, label, 0, names.length - 1, def, help, { curve: 'discrete', options });
}

const AS_SET: readonly ParamLandmark[] = [
  { value: 0, label: 'off' },
  { value: 0.5, label: 'as set' },
  { value: 1, label: 'full' },
];

function macro(group: TubesetGroupId, key: string, label: string, what: string): TubesetParamSpec {
  return knob(
    group,
    key,
    label,
    0,
    1,
    0.5,
    `Group macro. Centre leaves the ${what} controls as set; down fades them to clean, up pushes them harder (from clean, up dials in a ready-made ${what} look).`,
    { landmarks: AS_SET },
  );
}

// ── the table ───────────────────────────────────────────────────────────────

export const TUBESET_PARAMS: readonly TubesetParamSpec[] = [
  // MASTER / output
  choice('master', 'preset', 'Preset', TUBESET_PRESET_NAMES, 0,
    'Recalls a stored look by rewriting every control in one undoable edit. The engine itself ignores this value.'),
  knob('master', 'dryWet', 'Mix', 0, 1, 1,
    'Blend from the untouched input (0) to the full tube picture (1).'),
  choice('master', 'rasterTier', 'Quality', [
    ['SD', 'Broadcast raster, 910 samples per line: softest, cheapest'],
    ['HI', 'Double-width raster, 1822 samples per line: finer detail'],
    ['SOURCE', 'Raster sized from the input picture: sharpest, heaviest'],
  ], 0, 'Resolution of the internal composite signal. SD is the cheapest and most period-correct.'),
  knob('master', 'outputBrightness', 'Bright', -0.25, 0.25, 0,
    'Output trim: lifts or lowers the highlights of the final picture.'),
  knob('master', 'outputContrast', 'Contrast', 0.5, 1.5, 1,
    'Output trim: contrast around mid-grey of the final picture.', { units: '×' }),

  // COLOR SIGNAL
  macro('color', 'macroColor', 'Color', 'colour signal'),
  knob('color', 'chromaBleed', 'Cross Color', 0, 1, 0,
    'Fine detail leaks into colour: rainbow crawl on stripes and edges.'),
  knob('color', 'bleed', 'Saturation', 0, 2.5, 1,
    'Colour level of the decoded picture. 0 is black and white.', { units: '×' }),
  knob('color', 'burn', 'Luma Gain', 0.4, 2, 1,
    'Brightness gain on the video signal before the tube. High values burn out highlights.', { units: '×' }),
  knob('color', 'signalClean', 'Clean Mix', 0, 1, 0,
    'Mixes the decoded signal back toward the clean input, keeping the tube but losing the analog colour faults.'),
  knob('color', 'drift', 'Hue Roll', 0, 1.2, 0,
    'Colour-burst phase wanders, so the hue slowly rolls.'),
  knob('color', 'rgbShift', 'RGB Skew', 0, 1, 0,
    'Red and blue land early and late against green: colour edges split.'),
  knob('color', 'rgbShiftAngle', 'Skew Dir', -180, 180, 0,
    'Turns the direction RGB Skew pulls red and blue apart. 0 keeps the stock direction, which also turns as RGB Skew rises.', { units: 'deg' }),
  knob('color', 'postSharpen', 'Peaking', 0, 1, 0,
    'TV-style edge enhancement after decode: bright and dark outlines on edges.'),
  knob('color', 'postGlow', 'Glow Trail', 0, 1, 0,
    'Bright areas smear a short glowing trail to the right before encoding.'),
  knob('color', 'postGlowSpread', 'Trail Length', 0.25, 4, 1,
    'Scales how far the glow trail reaches. 1 is the stock length, which still grows with Glow Trail. Needs Glow Trail above 0.', { curve: 'log', units: '×' }),
  knob('color', 'halation', 'Halation', 0, 1, 0,
    'Wide reddish halo around highlights, like light bouncing back through film.'),
  knob('color', 'halationRadius', 'Halo Size', 0.25, 2, 1,
    'Scales how wide the halation halo spreads. Needs Halation above 0.', { curve: 'log', units: '×' }),
  knob('color', 'halationTint', 'Halo Tint', 0, 2, 1,
    'Colour of the halation halo: 0 is neutral white, 1 the stock warm red, 2 a deep red. Needs Halation above 0.'),
  knob('color', 'glowThreshold', 'Glow Knee', 0, 0.9, 0.22,
    'Brightness where Glow Trail and Halation start to pick up light. Lower lets midtones glow too.'),

  // CIRCUIT BEND
  macro('bend', 'macroBend', 'Bend', 'circuit-bend'),
  knob('bend', 'circuitBend', 'Bend', 0, 1, 0,
    'Wet amount of the bent resonator path. The picture turns into ringing outlines and silhouettes.'),
  knob('bend', 'bendFrequencyMHz', 'Res Freq', 0.05, 5.5, 0.914,
    'Resonator centre frequency. Low gives wide bands, high gives fine ringing.', { units: 'MHz', curve: 'log' }),
  knob('bend', 'bendQ', 'Res Q', 0.25, 30, 5,
    'Resonator sharpness. Higher rings longer after each edge.', { curve: 'log' }),
  knob('bend', 'bendBoostDB', 'Drive', 0, 48, 24,
    'Gain into the saturating amplifier. More drive clips the ringing harder.', { units: 'dB' }),
  knob('bend', 'bendMotion', 'Wander', -1, 1, 0,
    'How fast the resonator tuning drifts. Left is slow and lazy, right is jittery.'),
  knob('bend', 'bendThresholdLowIRE', 'Gate Low', -40, 160, 18,
    'Signal level below which the bent path goes black.', { units: 'IRE' }),
  knob('bend', 'bendThresholdHighIRE', 'Gate High', -40, 160, 160,
    'Signal level above which the bent path goes black. 160 means no upper gate.', { units: 'IRE' }),
  knob('bend', 'bendFeedback', 'Regen', 0, 0.25, 0.009,
    'Feeds the bent output back into the resonator for runaway ringing.'),
  knob('bend', 'bendFeedbackDelay', 'Regen Delay', 0, 1.5, 0,
    'Delay in the feedback loop. Adds repeated echoes along each line.', { units: 'µs' }),

  // DAMAGE (tape / transport)
  macro('damage', 'macroDamage', 'Damage', 'tape damage'),
  knob('damage', 'tear', 'Sync Tear', 0, 1, 0,
    'Corrupts line sync so rows of picture tear sideways.'),
  knob('damage', 'tearRate', 'Tear Rate', 0.02, 1, 1,
    'How often the torn rows change. 1 picks new rows every frame; lower holds each tear for several frames.', { curve: 'log' }),
  knob('damage', 'jitter', 'Line Jitter', 0, 1, 0,
    'Each line starts at a slightly wrong time: the picture shimmers sideways.'),
  knob('damage', 'jitterRate', 'Jitter Rate', 0.02, 1, 1,
    'How often the line jitter changes. 1 is a new wobble every frame; lower makes it shudder in slower steps.', { curve: 'log' }),
  knob('damage', 'leftEdge', 'Line Start', 0, 1, 0,
    'Start-of-line instability: the left edge of the picture frays and wobbles in colour.'),
  knob('damage', 'vroll', 'Roll', 0, 1, 0,
    'Strips vertical sync so the set loses hold and the picture rolls.'),
  knob('damage', 'rollSpeed', 'Roll Speed', -3, 3, 1,
    'Speed of the roll once hold is lost. 1 is stock; negative rolls the other way. Needs Roll above 0.', { units: '×' }),
  knob('damage', 'agcSpeed', 'AGC Speed', 0.1, 4, 1,
    'How fast the receiver gain chases the sync level. Slow makes the brightness pump after tears and rolls.', { curve: 'log', units: '×' }),
  knob('damage', 'dropouts', 'Dropouts', 0, 1, 0,
    'Short losses of the tape signal on random lines.'),
  choice('damage', 'dropoutStyle', 'Drop Type', [
    ['Flare', 'Bright noisy streak'],
    ['Black', 'Line goes black'],
    ['Repeat', 'Previous line repeats'],
    ['Mono', 'Colour drops out'],
    ['Skew', 'Line is torn sideways'],
  ], 0, 'What a dropout looks like.'),
  knob('damage', 'dropoutLength', 'Drop Length', 0.1, 4, 1,
    'Scales how long each dropout runs along its line. Needs Dropouts above 0.', { curve: 'log', units: '×' }),
  knob('damage', 'dropoutRate', 'Drop Rate', 0.02, 1, 1,
    'How often the dropouts move to new lines. 1 is every frame; lower holds each dropout in place for longer.', { curve: 'log' }),
  knob('damage', 'headSwitch', 'Head Noise', 0, 1, 0,
    'Tape head-switch band of torn, noisy lines at the bottom of the frame.'),
  knob('damage', 'headSwitchHeight', 'Head Height', 0.25, 4, 1,
    'Scales how tall the head-switch band is, growing up from the bottom of the frame. Needs Head Noise above 0.', { curve: 'log', units: '×' }),
  knob('damage', 'humBar', 'Hum', 0, 1, 0,
    'A mains-hum band drifts slowly up the picture.'),
  knob('damage', 'humSpeed', 'Hum Speed', -3, 3, 1,
    'Speed of the hum band drift. 1 is stock, 0 stands still, negative drifts the other way. Needs Hum above 0.', { units: '×' }),
  knob('damage', 'humBands', 'Hum Bands', 1, 8, 1,
    'How many hum bands stack up the screen. Needs Hum above 0.'),
  knob('damage', 'ghosting', 'Echo', 0, 1, 0,
    'A faint delayed copy of the signal trails to the right.'),
  knob('damage', 'ghostDelay', 'Echo Delay', 0.25, 4, 1,
    'Scales how far behind the echo lands. Needs Echo above 0.', { curve: 'log', units: '×' }),
  knob('damage', 'exposureFlash', 'Flashes', 0, 1, 0,
    'Occasional bright exposure sweeps roll across the screen.'),
  knob('damage', 'flashRate', 'Flash Rate', 0.1, 4, 1,
    'Tempo of the exposure flashes. 1 is stock; lower spaces them out, higher fires them faster. Needs Flashes above 0.', { curve: 'log', units: '×' }),
  knob('damage', 'topSpectral', 'Top Burst', 0, 1, 0,
    'Coloured noise flicker on the top lines, where a set shows hidden data lines.'),

  // NOISE
  macro('noise', 'macroNoise', 'Noise', 'noise'),
  knob('noise', 'sparkle', 'Specks', 0, 1, 0,
    'Weak-reception snow: white and coloured specks across the picture.'),
  knob('noise', 'grit', 'Grain', 0, 1, 0,
    'Tape grain: fine luma grain and soft colour blotches.'),
  knob('noise', 'gritSize', 'Grain Size', 0.25, 4, 1,
    'Scales the size of the colour blotches in the grain. Needs Grain above 0.', { curve: 'log', units: '×' }),
  knob('noise', 'sparkleBand', 'Speck Size', 0, 1, 0.5,
    'Length of each speck along the line. Left is pin-point, right is long streaks.'),
  knob('noise', 'rfNoise', 'RF Hiss', 0, 1, 0,
    'Broadband hiss on the radio link: fine noise all over the picture, and sync and colour lock weaken as it rises.'),
  knob('noise', 'analogSnow', 'Snow', 0, 1, 0,
    'Content-following snow: soft coloured flecks that gather on edges and bright detail.'),
  knob('noise', 'analogSnowSize', 'Snow Size', 0, 1, 1,
    'Size of each snow fleck. At SD the scale runs the other way (right is finer). Needs Snow above 0.'),
  knob('noise', 'analogSnowPool', 'Snow Hold', 0, 1, 0,
    'How long snow flecks linger and pool from frame to frame. Needs Snow above 0.'),
  knob('noise', 'snowFloor', 'Snow Floor', 0, 1, 0,
    'Lets snow fall on flat and dark areas too, not only on detail. Needs Snow above 0.'),

  // WAVES
  macro('waves', 'macroWaves', 'Waves', 'wave-band'),
  knob('waves', 'modMix', 'Waves', 0, 1, 0,
    'Wet amount of the wave bands bent through the picture.'),
  knob('waves', 'modSpeed', 'Band Speed', 0, 8, 1,
    'How fast the wave bands travel. 1 is stock, 0 freezes them. Needs Waves above 0.', { units: '×' }),
  knob('waves', 'modWaves', 'Lines', 10, 150, 50,
    'How many wave bands cross the frame.', { curve: 'log' }),
  knob('waves', 'modReact', 'Luma Bend', 0, 0.3, 0,
    'Bright picture areas push the bands out of line.'),
  knob('waves', 'modLowpass', 'Smooth', 0, 8, 3,
    'Softens the band edges.'),
  choice('waves', 'modOrient', 'Axis', ['Horiz', 'Vert'], 1, 'Direction the bands run.'),
  choice('waves', 'modColor', 'Tint', [['Mono', 'Grey bands'], ['RGB', 'Coloured bands']], 1,
    'Grey or coloured bands.'),
  choice('waves', 'modDir', 'Travel', [['Fwd', 'Bands move forward'], ['Rev', 'Bands move backward']], 0,
    'Which way the bands move.'),
  choice('waves', 'modBlend', 'Mix Mode', ['Over', 'Multiply', 'Screen', 'Add'], 2,
    'How the bands combine with the picture.'),

  // SCREEN (tube)
  macro('screen', 'macroScreen', 'Screen', 'tube'),
  knob('screen', 'phosphor', 'Mask Depth', 0, 1, 0,
    'Strength of the phosphor mask pattern on the glass.'),
  choice('screen', 'displayType', 'Mask Type', [
    ['Slot', 'Slot mask'],
    ['Grille', 'Aperture grille (vertical stripes)'],
    ['Dot', 'Delta dot triads'],
    ['Fine', 'Fine slot mask'],
    ['Grid', 'Square grid'],
  ], 0, 'Phosphor mask family.'),
  knob('screen', 'maskScale', 'Pitch', 0, 1, 0.5,
    'Size of the mask cells, from fine to coarse.'),
  knob('screen', 'soften', 'Beam Soft', 0, 1, 0,
    'Spreads the beam spot and narrows bandwidth: a softer, rounder picture.'),
  knob('screen', 'softenRadius', 'Soft Size', 0.25, 4, 1,
    'Scales how far the beam spot spreads. Needs Beam Soft above 0.', { curve: 'log', units: '×' }),
  knob('screen', 'scanBlend', 'Line Blend', 0.25, 3, 1,
    'How much each scan line blends into its neighbours (SD and HI only): low gives crisp stepped lines, high a smooth picture.', { curve: 'log', units: '×' }),
  knob('screen', 'phosphorBloom', 'Cell Bloom', 0, 1, 0,
    'Bright phosphor cells spill light into their neighbours.'),
  knob('screen', 'phosphorBloomRadius', 'Bloom Size', 0.25, 4, 1,
    'Scales how far cell bloom spills, separate from how much. Needs Cell Bloom above 0.', { curve: 'log', units: '×' }),
  knob('screen', 'screenPulsePersistence', 'Decay', 0, 1, 0.35,
    'Phosphor afterglow: how long a trail moving things leave.'),
  knob('screen', 'flicker', 'Flicker', 0, 1, 0,
    'Refresh-rate shimmer of the whole screen.'),
  knob('screen', 'flickerSpeed', 'Flicker Rate', 0.1, 4, 1,
    'Speed of the slow supply sag inside the flicker. 1 is stock. Needs Flicker above 0.', { curve: 'log', units: '×' }),
  knob('screen', 'geoZoom', 'Overscan', 0, 1, 0,
    'Zooms the picture past the screen edges, like a real set.'),
  knob('screen', 'screenPulseRefresh', 'Refresh', 50, 120, 59.94,
    'Tube field rate. Also picks 50 or 60 Hz mains for the ripple.', { units: 'Hz' }),
  knob('screen', 'screenPulseJitter', 'Lock Wobble', 0, 1, 0,
    'Unstable deflection lock: the raster wanders and slips.'),
  knob('screen', 'screenPulseEdge', 'HV Ripple', 0, 1, 0.25,
    'High-voltage supply sag: the mask breathes at twice mains rate.'),
  knob('screen', 'tube', 'Character', 0, 1, 0,
    'One-knob tube character: adds mask, curve, vignette, misconvergence, flicker, bloom and a little jitter together.'),

  // CAPTURE (filmed screen)
  macro('capture', 'macroCapture', 'Capture', 'camera-capture'),
  knob('capture', 'screenPulse', 'Capture', 0, 1, 0,
    'Films the tube with a virtual camera: shutter and scan beat into rolling bands. 0 switches the capture stage off.'),
  knob('capture', 'screenPulseShutter', 'Shutter', 24, 500, 48,
    'Camera shutter speed, 1/x second. Faster shutters give narrower bands. Needs Capture above 0.', { units: '1/s', curve: 'log' }),
  knob('capture', 'screenPulseAngle', 'Band Tilt', -90, 90, 0,
    'Tilts the capture bands. Needs Capture above 0.', { units: 'deg' }),
  knob('capture', 'screenPulseReadout', 'Readout', 0, 1.5, 0,
    'Rolling-shutter readout: stretches, reverses, and near the top reads the whole frame at once. Needs Capture above 0.'),
  knob('capture', 'screenPulseRatio', 'Band Trim', 0, 2, 1,
    'Contrast trim on the capture bands. 1 is physically exact. Needs Capture above 0.'),
  knob('capture', 'screenPulseSoft', 'Band Soft', 0.25, 4, 1,
    'Scales the softness of the capture band edges. 1 is stock, which also softens with Beam Soft. Needs Capture above 0.', { curve: 'log', units: '×' }),
  knob('capture', 'moire', 'Moire', 0, 1, 0,
    'Beat pattern between the phosphor mask and the camera sensor.'),
  knob('capture', 'moireBeat', 'Moire Beat', 0, 0.3, 0.06,
    'Pitch mismatch between mask and sensor. Small values give wide slow ripples, larger ones fine tight ones. Needs Moire above 0.'),
  knob('capture', 'moireSpeed', 'Moire Drift', -6, 6, 1.5,
    'How fast the moire ripples crawl. 0 stands still, negative crawls the other way. Needs Moire above 0.', { units: 'rad/s' }),
  knob('capture', 'rainbowInterference', 'Rainbow', 0, 1, 0,
    'Scrolling red-green-blue interference stripes from the sensor.'),
  knob('capture', 'rainbowStripes', 'Stripes', 0.5, 12, 3.2,
    'How many rainbow stripes cross the screen. Needs Rainbow above 0.', { curve: 'log' }),
  knob('capture', 'rainbowSpeed', 'Stripe Speed', -5, 5, 1.25,
    'How fast the rainbow stripes scroll, in stripes per second. Negative scrolls the other way. Needs Rainbow above 0.', { units: 'Hz' }),

  // CONVERGENCE
  macro('converge', 'macroConverge', 'Converge', 'convergence'),
  knob('converge', 'fringe', 'Misconverge', 0, 1, 0,
    'The three beams drift apart toward the edges: colour fringes on outlines.'),
  knob('converge', 'convergeShift', 'Static Shift', 0, 1, 0,
    'The beams are offset by the same amount everywhere, centre included, along the skew angle. Adds to Misconverge.'),
  knob('converge', 'beamConvergeAngle', 'Skew Angle', 0, 360, 333.4349,
    'Direction the red and blue beams pull apart.', { units: 'deg' }),
  knob('converge', 'phosphorConverge', 'Landing', 0, 1, 0,
    'Each beam lands slightly off its own phosphor in every cell.'),

  // GLASS & OPTICS
  macro('glass', 'macroGlass', 'Glass', 'glass and optics'),
  knob('glass', 'geoCurve', 'Curve', 0, 1, 0,
    'Bulge of the tube glass. The mask stays even across the face.'),
  knob('glass', 'glow', 'Glass Glow', 0, 1, 0,
    'Wide soft scatter of light inside the faceplate.'),
  knob('glass', 'glowCore', 'Core Size', 0.25, 4, 1,
    'Scales the tight inner part of the glass glow, separate from its amount. Needs Glass Glow above 0.', { curve: 'log', units: '×' }),
  knob('glass', 'glowTail', 'Tail Size', 0.25, 4, 1,
    'Scales the wide outer haze of the glass glow, separate from its amount. Needs Glass Glow above 0.', { curve: 'log', units: '×' }),
  knob('glass', 'spectral', 'Prism', 0, 1, 0,
    'The glass splits light into colours toward the edges.'),
  knob('glass', 'spectralSpread', 'Prism Spread', 0.25, 3, 1,
    'Scales how far the prism spreads its colours. Needs Prism above 0.', { curve: 'log', units: '×' }),
  knob('glass', 'vignette', 'Vignette', 0, 1, 0,
    'Darkens the corners of the glass. Adds to the vignette that Character brings.'),
  knob('glass', 'vignetteSize', 'Vig Size', 0.5, 2, 1,
    'Size of the bright centre the vignette leaves. Small closes in tight, large keeps the darkening to the far corners.', { curve: 'log', units: '×' }),
  knob('glass', 'lensFisheye', 'Lens', -1, 2, 0,
    'Camera lens distortion over the whole screen, mask included. Left pinches, right bulges.'),
  knob('glass', 'geoStretch', 'Linearity', -1, 1, 0,
    'Scan linearity error: the picture bunches up or stretches out toward the sides.'),
  choice('glass', 'transparentOutside', 'Surround', [
    ['Black', 'Outside the glass is opaque black'],
    ['Clear', 'Outside the glass is transparent'],
  ], 1, 'What fills the area outside the curved glass.'),
  choice('glass', 'extendEdges', 'Edges', [
    ['Clip', 'Show a border past the picture edge'],
    ['Extend', 'Repeat the edge pixels instead of a border'],
  ], 0, 'What appears past the edge of the picture.'),

  // hidden — determinism toggle written only by the VRT harness
  knob('master', 'freeze', 'Freeze', 0, 1, 0,
    'Test-harness only: at 1 the module holds its last frame.'),
];

// ── derived tables ──────────────────────────────────────────────────────────

export const TUBESET_PARAM_BY_KEY: ReadonlyMap<string, TubesetParamSpec> = new Map(
  TUBESET_PARAMS.map((p) => [p.key, p]),
);

/** Plain repo ParamDefs (host-only fields stripped) for `tubesetDef.params`. */
export const TUBESET_PARAM_DEFS: readonly ParamDef[] = TUBESET_PARAMS.map((p) => {
  const d: ParamDef = {
    id: p.id,
    label: p.label,
    defaultValue: p.defaultValue,
    min: p.min,
    max: p.max,
    curve: p.curve,
    ...(p.units !== undefined ? { units: p.units } : {}),
    ...(p.options !== undefined ? { options: p.options } : {}),
    ...(p.landmarks !== undefined ? { landmarks: p.landmarks } : {}),
  };
  return d;
});

/** UI defaults (reset-to-clean values) for every param, `preset` and `freeze` included. */
export const TUBESET_DEFAULTS: Readonly<Record<string, number>> = Object.freeze(
  Object.fromEntries(TUBESET_PARAMS.map((p) => [p.key, p.defaultValue])),
);

/** Params a preset never stamps: the bank index itself and the harness toggle. */
export const TUBESET_NON_STAMPED_KEYS: readonly string[] = ['preset', 'freeze'];

/** Every param a preset stamp must cover. */
export const TUBESET_STAMP_KEYS: readonly string[] = TUBESET_PARAMS.map((p) => p.key).filter(
  (k) => !TUBESET_NON_STAMPED_KEYS.includes(k),
);

/** Group macro key per group (master has none). */
export const TUBESET_MACRO_KEYS: Readonly<Record<Exclude<TubesetGroupId, 'master'>, string>> = {
  color: 'macroColor',
  bend: 'macroBend',
  damage: 'macroDamage',
  noise: 'macroNoise',
  waves: 'macroWaves',
  screen: 'macroScreen',
  capture: 'macroCapture',
  converge: 'macroConverge',
  glass: 'macroGlass',
};

export interface TubesetGroup {
  readonly id: TubesetGroupId;
  readonly label: string;
  /** Param keys in face priority order; the first two are the lane-tier cells. */
  readonly keys: readonly string[];
}

/** Face pages in rack order. Every param except `freeze` appears exactly once. */
export const TUBESET_GROUPS: readonly TubesetGroup[] = [
  { id: 'master', label: 'MASTER', keys: ['preset', 'dryWet', 'rasterTier', 'outputBrightness', 'outputContrast'] },
  {
    id: 'color',
    label: 'COLOR',
    keys: [
      'macroColor', 'chromaBleed', 'bleed', 'burn', 'signalClean', 'drift', 'rgbShift', 'rgbShiftAngle', 'postSharpen',
      'postGlow', 'postGlowSpread', 'halation', 'halationRadius', 'halationTint', 'glowThreshold',
    ],
  },
  {
    id: 'bend',
    label: 'BEND',
    keys: [
      'macroBend', 'circuitBend', 'bendFrequencyMHz', 'bendQ', 'bendBoostDB', 'bendMotion',
      'bendThresholdLowIRE', 'bendThresholdHighIRE', 'bendFeedback', 'bendFeedbackDelay',
    ],
  },
  {
    id: 'damage',
    label: 'DAMAGE',
    keys: [
      'macroDamage', 'tear', 'tearRate', 'jitter', 'jitterRate', 'leftEdge', 'vroll', 'rollSpeed', 'agcSpeed',
      'dropouts', 'dropoutStyle', 'dropoutLength', 'dropoutRate', 'headSwitch', 'headSwitchHeight',
      'humBar', 'humSpeed', 'humBands', 'ghosting', 'ghostDelay', 'exposureFlash', 'flashRate', 'topSpectral',
    ],
  },
  {
    id: 'noise',
    label: 'NOISE',
    keys: [
      'macroNoise', 'sparkle', 'grit', 'gritSize', 'sparkleBand', 'rfNoise',
      'analogSnow', 'analogSnowSize', 'analogSnowPool', 'snowFloor',
    ],
  },
  {
    id: 'waves',
    label: 'WAVES',
    keys: ['macroWaves', 'modMix', 'modSpeed', 'modWaves', 'modReact', 'modLowpass', 'modOrient', 'modColor', 'modDir', 'modBlend'],
  },
  {
    id: 'screen',
    label: 'SCREEN',
    keys: [
      'macroScreen', 'phosphor', 'displayType', 'maskScale', 'soften', 'softenRadius', 'scanBlend',
      'phosphorBloom', 'phosphorBloomRadius', 'screenPulsePersistence', 'flicker', 'flickerSpeed', 'geoZoom', 'screenPulseRefresh', 'screenPulseJitter',
      'screenPulseEdge', 'tube',
    ],
  },
  {
    id: 'capture',
    label: 'CAPTURE',
    keys: [
      'macroCapture', 'screenPulse', 'screenPulseShutter', 'screenPulseAngle', 'screenPulseReadout',
      'screenPulseRatio', 'screenPulseSoft', 'moire', 'moireBeat', 'moireSpeed',
      'rainbowInterference', 'rainbowStripes', 'rainbowSpeed',
    ],
  },
  { id: 'converge', label: 'CONVERGE', keys: ['macroConverge', 'fringe', 'convergeShift', 'beamConvergeAngle', 'phosphorConverge'] },
  {
    id: 'glass',
    label: 'GLASS',
    keys: [
      'macroGlass', 'geoCurve', 'glow', 'glowCore', 'glowTail', 'spectral', 'spectralSpread', 'vignette', 'vignetteSize',
      'lensFisheye', 'geoStretch', 'transparentOutside', 'extendEdges',
    ],
  },
];

/** `noUserControl` material for the def: the hidden determinism toggle. */
export const TUBESET_NO_USER_CONTROL: readonly NoUserControlParam[] = [
  {
    param: 'freeze',
    writer: 'internal',
    why: 'Determinism toggle for visual-regression capture, with no control on the faceplate or the patch surface. Phosphor persistence, receiver lock state and frame-hashed noise make every frame differ by construction, so a screenshot never settles without it. Only the VRT harness writes it; at 1 draw() holds the last frame.',
  },
];
