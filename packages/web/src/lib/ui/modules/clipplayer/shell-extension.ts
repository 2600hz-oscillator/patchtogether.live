// The CLIP PLAYER shell extension — the module-owned end of the extension seam
// (#1512), on the `fullViewBody` AND `tileBody` slots.
//
// `clipplayerDef.face!.extension: 'clipplayer'` declares this file; the id IS
// this directory's name, resolved by the non-eager glob in
// `$lib/ui/workflow/shell-extensions.ts`. ModuleShell imports nothing from
// here, which is what keeps `module-shell-import-guard` green.
//
// ── WHAT IS A CELL AND WHAT IS A BODY, AND WHY THE LINE FALLS THERE ─────────
//
// SIX declared control families resolve to PF-14 panel CELLS, and since the
// five-tab design (owner-accepted 2026-12-19) each panel is also the home of
// everything else on its tab:
//
//   · the launch grid (Play), with each lane's mute above it, its stop under
//     it and stop-all in the corner;
//   · the piano roll (Edit), with the clip bar, the clip tools and the take;
//   · the automation arms (Audio Recorder), under the audio arms and LENGTH;
//   · the scene repeats (Arrange), under the timeline and above Print;
//   · mono / poly and the clock rate (Setup), with the lane colours and the
//     MONOME GRID and RESET buttons.
//
// The `fullViewBody` is what stays on screen on EVERY tab, and it is short on
// purpose: play/stop, the arrangement record button, the tempo with − and +,
// undo, redo, four lamps, and the prompt that offers an interrupted take back.
// None of it could be a cell, for a reason the registry states rather than a
// preference:
//
//   · the TRANSPORT and the tempo nudge write TIMELORDE'S params — a param on
//     ANOTHER NODE, which no `face.order` key can address (the electraControl
//     addressability argument, verbatim);
//   · the clip UNDO/REDO stack and the arrangement record button are gestures
//     with no ParamDef and no family;
//   · the four LAMPS are `node.data` state, and the per-frame engine reading
//     behind the panels' own lamps (transport running, which lanes are writing
//     automation, the track cap, the override) is taken once here and shared
//     through `clipplayerDeckLive`.
//
// HISTORY: until 2026-12-19 this body also carried both recorders, the
// per-lane MUTE/STOP deck, the monome GRID bind and the arranger pop-out above
// every tab. The owner accepted the design that moved each of them onto its
// own tab ("i accept all your proposals on that we can build it.") and named
// the recorder tab ("make sure the audio recording tab is clearly labeled
// Audio Recorder.").
//
// ── WHY A `tileBody` TOO ────────────────────────────────────────────────────
//
// Because `clipplayer` LEAVES `NON_SHELL_LANE_TYPES` in this PR (owner ruling
// 2026-08-31, owner-decisions item 10), and at the lane tier the ranked cells
// are STEP / QNT / S&H. A launcher on the canvas has to be able to say whether
// anything is playing, and a shell GLYPH cannot: `ShellExtensionGlyphProps`
// carries no nodeId, so every clip player in the rack would draw the same
// picture. The tile strip is per-node by construction.
//
// ⚠ AND IT CARRIES NOTHING ELSE. The tile mounts on every rack boot for every
// clip player, so it does one pure projection of `node.data` and no engine
// read, no rAF and no subscription — the #2314 rule. The rAF poll and the
// engine reads live in `fullViewBody`, which exists only while the dock full
// view is open, exactly as the legacy card's did while it was open. (The
// arranger pop-out left it on 2026-12-19: FULL EDITOR is on the Arrange tab.)

import type { ShellExtension } from '$lib/ui/workflow/shell-extensions';
import ClipplayerDeckBody from './ClipplayerDeckBody.svelte';
import ClipplayerTileBody from './ClipplayerTileBody.svelte';

export default {
  fullViewBody: ClipplayerDeckBody,
  tileBody: ClipplayerTileBody,
} satisfies ShellExtension;
