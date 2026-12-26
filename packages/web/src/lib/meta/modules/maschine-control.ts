// MASCHINE CONTROL — the rack's end of a Maschine+ running our own program.
// CONNECT links the two; from then on the panel follows the modes
// ($lib/control/maschine/maschine-modes.ts, docs/maschine-modes.md):
//
//   PLAY   the eight screen buttons pick a clip lane; the knobs and screens
//          follow the lane's modules; the pads launch clips or play notes.
//   VIDEO  the pads launch video looks; the screens show a video module and
//          its controls.
//   SCENE  the pads launch scenes.
//
// MODEL
//   Nothing is assigned by hand and nothing is stored for the device: what it
//   shows is worked out from the rack each time (owner ruling 2026-12-23).
//   Which physical device and transport carry it is rig state.
//
// IO
//   Inputs: none. Outputs: none. Params: none. Meta domain: no engine binding.

import type { MetaModuleDef } from '$lib/meta/module-registry';

export const MASCHINE_CONTROL_TYPE = 'maschineControl';

export const maschineControlDef: MetaModuleDef = {
  type: MASCHINE_CONTROL_TYPE,
  palette: { top: 'Hybrid', sub: 'Hybrid' }, // beside ELECTRA CONTROL
  domain: 'meta',
  label: 'maschine control',
  docs: { blurb: 'Plays and controls the rack from a Maschine+' },
  category: 'tools',
  inputs: [],
  outputs: [],
  params: [],
  // SINGLETON — one device, one layout. Deletable, so a merge duplicate is
  // covered by the deterministic singleton cleanup (electraControl's shape).
  maxInstances: 1,

  // ONE family, for electraControl's reason: `params` is empty, so the only key
  // `face.order` can hold is a `<familyId>-{n}` template, and every declared
  // family must be ranked. CONNECT is the one gesture here that is the module's
  // own — everything else on the surface is a read-out of the device.
  controlFamilies: [
    {
      id: 'maschine-connect-button',
      label: 'Connect',
      kind: 'other',
      testidPrefix: 'maschine-connect-button',
    },
  ],

  // `glyph: 'none'` — no outputs and no a/d/s/r, so every live glyph binding
  // would fall to `static`, which module-face-lint refuses. No `pages`: one
  // ranked cell is one band. No `rear`: there are no jacks.
  //
  // The mode line and the two screen copies are the extension's
  // `fullViewBody` — see $lib/ui/modules/maschineControl/shell-extension.ts.
  face: {
    glyph: 'none',
    order: ['maschine-connect-button-{n}'],
    extension: 'maschineControl',
  },
};
