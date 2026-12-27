import type { AudioModuleDef } from '$lib/audio/module-registry';
import { drawRidgeline } from '$lib/audio/ridgeline-draw';
import { loadTerrain } from '$lib/audio/ridgeline-terrain';
import { wavecelDef, wavecelFactory } from './wavecel';

// Start over the middle of the survey, with neighbouring slices open
// on both sides. The underlying Wavecel parameter ranges stay identical.
const params = wavecelDef.params.map((p) => {
  if (p.id === 'morph') return { ...p, defaultValue: 0.5 };
  if (p.id === 'spread') return { ...p, defaultValue: 3 };
  return p;
});

export const ridgelineDef: AudioModuleDef = {
  type: 'ridgeline',
  domain: 'audio',
  label: 'ridgeline',
  category: 'sources',
  palette: wavecelDef.palette,
  chainWiring: { role: 'source' },
  inputs: wavecelDef.inputs,
  outputs: wavecelDef.outputs,
  stereoPairs: wavecelDef.stereoPairs,
  params,
  controlFamilies: [
    { id: 'ridgeline-area', label: 'Ski area', kind: 'other', testidPrefix: 'ridgeline-area' },
    { id: 'ridgeline-profile', label: 'Height or slope', kind: 'other', testidPrefix: 'ridgeline-profile' },
  ],
  face: {
    order: [
      'morph', 'spread', 'fold', 'ridgeline-area-{n}', 'ridgeline-profile-{n}', 'tune', 'fine',
      'attack', 'decay', 'sustain', 'release', 'base_vol',
    ],
    glyph: 'waveform',
    pages: [
      { id: 'terrain', label: 'terrain', controls: [
        'ridgeline-area-{n}', 'ridgeline-profile-{n}', 'morph', 'spread', 'fold', 'tune', 'fine',
      ] },
      { id: 'env', label: 'amp env', controls: ['attack', 'decay', 'sustain', 'release', 'base_vol'] },
    ],
    hero: { cell: 'ridgeline-profile-{n}' },
  },
  docs: {
    blurb: 'Oscillator that plays the shapes of real mountains',
    explanation:
      'Play the terrain around a New England ski area through the Wavecel stereo oscillator. Each of 64 west-to-east slices of a USGS 3DEP elevation grid makes one cycle. Height follows the skyline. Slope emphasizes changes in grade. The oscillator removes the tilt between the endpoints and centres each cycle around zero so the loop closes smoothly. The upper view shows the original terrain and the lower trace shows the selected cycle before spread and folding. Try a slow bipolar LFO into Morph CV with Morph at noon to travel from north to south. The oscillator drones until you patch a gate or a poly cable.',
    inputs: {
      pitch: 'One volt per octave for the mono voice. Zero volts plays middle C before tuning.',
      fm: 'Audio-rate pitch modulation shared by all voices. Patch another oscillator here for FM.',
      morph_cv: 'Offsets Morph. A full bipolar swing scans the whole survey with the knob at centre.',
      spread_cv: 'Offsets the width of the stereo window around the selected slice.',
      fold_cv: 'Offsets the wavefolder drive. Try an envelope for a brighter attack.',
      poly: 'A five-lane pitch and gate bus. Each lane plays its own note while gated and holds its pitch through release. A connected bus takes priority over the mono inputs and is silent before the first note.',
      trigger: 'Mono gate. A high level holds a note and a falling edge starts release. With this connected and Poly empty, the oscillator waits for a gate.',
    },
    outputs: {
      out_l: 'Left audio, favouring slices north of the scan position as Spread rises.',
      out_r: 'Right audio, favouring slices to the south. At minimum Spread both channels play the same cycle.',
      scope_out: 'Monochrome video of the nearest single cycle at the Morph knob position.',
      wave3d_out: 'Colour video of the surveyed terrain, highlighted scan and cycle at the Morph and Spread knob settings.',
    },
    controls: {
      'ridgeline-area-{n}': 'Choose the ski area and surrounding ridges. The survey is bundled with the instrument and the selection is saved in the patch.',
      'ridgeline-profile-{n}': 'Switch the sound between Height for the broad mountain shape and Slope for the steeper local details. The bright trace below the mountain shows the resulting wave.',
      morph: 'Crossfade between adjacent slices from the northern edge at zero to the southern edge at maximum.',
      spread: 'Pan neighbouring slices around the centre voice. One tap is mono and five give the widest stereo image.',
      fold: 'Fold the peaks back into the waveform for extra harmonics. Zero leaves the wave clean.',
      tune: 'Transpose all voices by up to three octaves in either direction, in semitones.',
      fine: 'Fine tune by up to one semitone in either direction, in cents.',
      attack: 'Time for a gated note to reach full level.',
      decay: 'Time from the attack peak to the sustained level.',
      sustain: 'Amplitude held after decay while the gate stays high.',
      release: 'Time for the envelope to fade after note-off.',
      base_vol: 'Minimum level for each active note. At zero the envelope has full control. At one the note stays at full level until the voice closes. The unpatched drone ignores this floor.',
    },
  },
  async factory(ctx, node) {
    const terrain = await loadTerrain();
    return wavecelFactory((data) => {
      const table = terrain(data);
      return {
        ...table,
        drawSurface: (canvas, w, h, morph, spread) => drawRidgeline(canvas, table, w, h, morph, spread),
      };
    }, params)(ctx, node);
  },
};
