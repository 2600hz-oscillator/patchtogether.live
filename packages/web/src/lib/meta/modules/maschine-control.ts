// MASCHINE CONTROL — a fixed control surface laid out for a Maschine+ running
// our custom firmware: EIGHT encoder slots (four under each display) and TWO
// assignable screens. electraControl's sibling, on the same pointer model.
//
// USAGE
//   Right-click any MIDI-assignable knob/fader and choose "Send to <maschine>"
//   → Encoder 1..8. The control's pointer (moduleId:paramId) lands on that
//   encoder; turning it on the hardware turns the SOURCE module's live param,
//   and the display above it shows the name, colour and value.
//   Each screen can instead be pointed at a video module, which it previews.
//
// MODEL
//   Pointers, not copies. All persistent state is on the node's `data`
//   (Yjs-synced) — see $lib/graph/maschine-control.ts. Which physical device
//   and transport carry it is rig state and is not stored here.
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
  // own — everything else on the surface proxies a param on ANOTHER node, which
  // no face key can address.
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
  // The eight encoder proxies and the two screen pickers are the extension's
  // `fullViewBody` — see $lib/ui/modules/maschineControl/shell-extension.ts.
  face: {
    glyph: 'none',
    order: ['maschine-connect-button-{n}'],
    extension: 'maschineControl',
  },
};
