// packages/web/src/lib/docs/strict-docs.ts
//
// The PROMOTED set for the living-docs system: module types that have been
// raised to the full documentation bar. For a module in this set the
// module-docs lint enforces COMPLETENESS — every port, every param, and every
// declared control family MUST carry an authored `docs` entry (the
// deny(missing_docs) guarantee at the I/O surface), so adding a new port to a
// strict module fails CI until it is documented.
//
// Modules NOT in this set are checked only for CONSISTENCY (no orphaned doc
// keys) — they degrade gracefully while the bar rolls out. Promote a module
// here once its `docs` are authored + verified:
//  - batches of ~5 as background work,
//  - every NEW module ships into it,
//  - any module incidentally touched for a fix is brought up + added (the
//    boy-scout rule — see CLAUDE.md "Living docs: document on touch").
//
// ⚠ THERE IS NO COUNT. The `|STRICT_DOCS| >= 172` floor was deleted 2026-08-12
// (the no-ratchets sweep) and module-docs-lint.test.ts now asserts the property
// the floor was standing in for: ANY module whose co-located `docs` are already
// COMPLETE must be in this set. So authoring complete docs IS the promotion,
// and deleting a name here while its docs stay complete is RED — which the old
// floor could not see, since it sat 13 below the set's actual size. To
// un-promote for real, remove the docs, not the name.

export const STRICT_DOCS: ReadonlySet<string> = new Set<string>([
  'phases',
  'beads',
  // ES-9 native-bridge I/O module (2026-07-10): born strict — every jack,
  // class selector and reference toggle documented from day one (the counts
  // are derived from es9Def, never typed here).
  'es9',
  // VST BRIDGE cards (2026-08-19): born strict — the vst-bridge helper's
  // in-graph faces (instrument voice + stereo FX insert), every port
  // documented from day one.
  'vstInstrument',
  'vstFx',
  // CV BUDDY (2026-07-21): born strict — the ES-9 note-lane sink. Every port
  // (gate/pitch/velocity in; pitchCv/gate/velCv/run/clock out) + both clock
  // params documented from day one.
  'cvBuddy',
  'cvBuddyMini',
  // Pilot wave (2026-06-24): a spread across a synth utility, a modulator, a
  // dynamic-control sequencer, a video mixer, and a stereo effect.
  'adsr',
  'lfo',
  'fader',
  // COFEFVE DELAY — own-code analog delay (replaced the retired COCOA DELAY,
  // whose STRICT slot it inherits). Convention card (CofefveCard); kept OFF
  // INTERACTIVE_DOC_MODULES for parity with the module it replaced.
  'cofefve',
  // Batch 1 — foundational modules (2026-06-25): the bread-and-butter audio
  // chain — oscillator, amplifier, mixer, noise source, filter — each now
  // carrying authored co-located docs. (lfo + cofefve, the batch's other two
  // members, were already promoted in the pilot above.)
  'analogVco',
  'vca',
  'mixer',
  'noise',
  'filter',
  // Batch 2 (2026-06-25): the synth voices — macro/wavetable/FM oscillators and
  // the MI modal/physical-modeling resonators.
  'macrooscillator',
  'cube',
  'wavecel',
  'ridgeline',
  'dx7',
  'rings',
  'wavetableVco',
  'swolevco',
  // Batch 3 — CV utilities & modulation shapers (2026-06-26): the bread-and-
  // butter CV toolbox — attenuverters, polarizers, slew + switch, sample &
  // hold / quantizer, fixed-gain trim, and the two quad-VCA/mix utilities.
  'polarizer',
  'depolarizer',
  'scaler',
  'attenumix',
  'unityscalemathematik',
  'sampleHold',
  'holidayCheer',
  'slewSwitch',
  // Batch 4 — effects (2026-06-26): the wet-FX cluster — the basic reverb &
  // delay, the granular CLOUDS, the SHIMMERSHINE reverb-resonator,
  // the destructive CHARLOTTE'S ECHOS multi-tap delay, the DESTROY bitcrusher,
  // and the RINGBACK stereo crush.
  'reverb',
  'delay',
  'clouds',
  'charlottesEchos',
  'shimmershine',
  'destroy',
  'ringback',
  // Batch 5 — Moog System 35/55 signal-processing cluster (2026-06-26): the
  // classic Moog filtering & processing chain — the 902 VCA, the 904A low-pass
  // and 904B high-pass transistor-ladder filters, the 904C filter coupler
  // (VC band-pass / notch), the 905 spring reverb, the 907A and 914 fixed
  // filter banks (graphic-EQ-style spectral shapers), and the 923 noise +
  // filter utility. Every one of these is a `card:`-override module (its card
  // name doesn't match the conventional `<type>Card`), so — as an
  // override-card set — they stay OFF the INTERACTIVE_DOC_MODULES allowlist (the doc route's
  // defLite can't resolve an override card → static face fallback). Documented
  // (STRICT) without being live-card-interactive.
  'moog902',
  'moog904a',
  'moog904b',
  'moog904c',
  'moog905',
  'moog907a',
  'moog914',
  'moog923',
  // Batch 6 — Moog System 55/35 sources & utility cluster (2026-06-26): the
  // IIIc oscillator front-end + the passive console panels — the 921 VCO (the
  // standalone oscillator), the 921A driver + 921B slave (the master/slave
  // oscillator pair), the 903A random-signal/noise source, the 956 ribbon
  // controller (a manual pitch+gate source), the 961 interface (trigger/gate
  // format converter), the 962 sequential switch (gate-advanced selector), and
  // the passive 994 dual multiples + 995 attenuators. The override-card members
  // (903a / 956 / 961 / 962 / 994 / cp3) stay OFF INTERACTIVE_DOC_MODULES (the
  // doc route's defLite can't resolve a `card:` override → static face); the
  // convention-card members (921a / 921b / 921Vco / 995) ARE interactive.
  'moog921Vco',
  'moog921a',
  'moog921b',
  'moog903a',
  'moog956',
  'moog961',
  'moog962',
  'moog994',
  'moog995',
  // Batch 7 — Moog System 35/55 modulation & routing (2026-06-26): the cluster
  // that completes the Moog System rollout — the 911 contour generator (EG), the
  // 911A dual trigger delay, the 912 envelope follower, the 960 sequential
  // controller (3×8 analog step sequencer), the 984 4×4 matrix mixer, the 992 CV
  // panel (4→1 summer with an inverting channel), the 993 trigger & envelope
  // panel, and the CP3 console mixer. The convention-card members (moog911 /
  // moog984 — pure Knob + PatchPanel via MoogPanel) ARE interactive; the
  // override-card members (911a / 912 / 960 / 992 / 993 / cp3) stay STATIC (the
  // doc route's defLite can't resolve a `card:` override → static face fallback).
  'moog911',
  'moog911a',
  'moog912',
  'moog960',
  'moog984',
  'moog992',
  'moog993',
  'moogCp3',
  // Batch 8 — CV/signal utilities & small processors (2026-06-26): a coherent
  // utility cluster — the STEREOVCA (stereo VCA / ring modulator), GATEMAIDEN
  // (the gate↔trigger converter), ILLOGIC (attenuverter + sum/diff + digital
  // logic), ANALOGLOGICMATHS (continuous min/max/diff/sum/product), FOURPLEXER
  // (4×4 discrete signal router), FLIPPER (gate flip-flop / ÷2), plus the SCOPE
  // (2-channel oscilloscope) and two processors, SIDECAR (stereo sidechain
  // ducker) and RESOFILTER (multi-mode resonant filter). The convention-card
  // members (stereovca / gatemaiden / illogic / analogLogicMaths / sidecar /
  // resofilter — pure Fader/Knob + PatchPanel) ARE interactive; the others stay
  // STATIC: fourplexer + flipper carry a `card:` override (defLite can't resolve
  // it → static face), and scope's card runs a 2D-canvas rAF render loop.
  'stereovca',
  'gatemaiden',
  'illogic',
  'analogLogicMaths',
  'fourplexer',
  'flipper',
  'scope',
  'sidecar',
  'resofilter',
  // Batch 9 — synth voices & percussion sources (2026-06-26): a coherent cluster
  // of sound-generating modules — DRUMMERGIRL (one-shot synth drum voice),
  // MEOWBOX (formant cat-vocal voice), TREE.oh.VOX (TB-303 acid-bass voice),
  // BUGGLES (wogglebug chaotic random source), and PENTEMELODICA (5-voice
  // poly synth). (CALLSINE was here until 2026-08-02, when it was retired
  // for WARREN'S SPECTRUM — see the batch-14 entry below.) The convention-card
  // members (drummergirl / meowbox / treeohvox / buggles —
  // pure Fader/Knob + PatchPanel) ARE
  // interactive; PENTEMELODICA stays STATIC: it runs a
  // 2D-canvas render in the card (per-voice waveform scopes via $effect),
  // so the engine-less doc sandbox falls back to the static face. PENTEMELODICA
  // is POLY — its POLY input must be fed by a real poly source (MIDI LANE /
  // POLYSEQZ / SEQUENCER chord steps), noted in its prose.
  'drummergirl',
  'meowbox',
  'treeohvox',
  'buggles',
  'pentemelodica',
  // Batch 10 — sequencers, clocks & pattern generators (2026-06-26): the
  // off-cluster sequencer family — CARTESIAN (4×4 X/Y grid sequencer), DRUMSEQZ
  // (4-track drum/trigger sequencer), KRIA (monome-Kria multi-track grid),
  // MACSEQ (MACROOSCILLATOR model+note sequencer), POLYSEQZ (polyphonic chord
  // sequencer), WRITESEQ (write-in / live-record step sequencer), MARBLES (MI
  // random sampler + clock), and
  // NUMPAD+ (numpad live-record layered sequencer). The
  // convention-card members whose cards are pure Knob/Fader/buttons + PatchPanel
  // (a playhead-polling requestAnimationFrame is fine — the sequencer itself
  // does it and is interactive; the engine-less doc sandbox just no-ops the
  // read) are on INTERACTIVE_DOC_MODULES: cartesian / drumseqz / macseq /
  // polyseqz / writeseq / marbles. Two stay STATIC:
  // KRIA's card touches the WebSerial monome-grid API at init, so it stays out
  // of the shared doc sandbox (face fallback).
  //
  // ⚠ NUMPAD+ IS ALSO STATIC, AND THIS COMMENT USED TO GIVE THE WRONG REASON —
  // corrected here rather than quietly, because a wrong reason for a decision
  // outlives the decision. It read "NUMPAD+'s card installs a document-level
  // capturing keydown listener to own the Numpad keys". THE CARD DOES NOT: the
  // capture is installed by the FACTORY (`numpad-plus.ts`, torn down in
  // `dispose()`), which the ENGINE-LESS doc sandbox never runs — and the card's
  // only document listener is the conditional remap capture, alive only between
  // "Remap…" and the next keystroke. By this allowlist's own stated criteria
  // (a playhead-polling rAF is fine because the sandbox no-ops the read) the
  // module would qualify. ⚠ THE CORRECTION DOES NOT LICENSE PROMOTING IT: that
  // needs a `PROBES` row in `docs-virtual-module.spec.ts` and a verified live
  // run, which is its own work.
  //
  // POLYSEQZ and NUMPAD+ are POLY: their poly output must feed a real
  // poly-aware voice (DX7 / a module with a poly input),
  // noted in their prose.
  'cartesian',
  'kria',
  'marbles',
  'numpadPlus',
  // Batch 11 — MIDI, external control & audio I/O (2026-06-26): the cluster that
  // bridges the rack to the outside world — MIDICLOCK (external MIDI transport →
  // clock/run/start/stop), MIDI-CV-BUDDY (mono MIDI keyboard → pitch/gate/vel),
  // MIDI LANE (per-channel instrument bus with CC taps, a by-note gate, and an
  // always-live POLY output), MIDI-OUT-BUDDY (rack CV/gate → MIDI notes out to
  // hardware), JOYSTICK (manual XY → four bipolar CV), GAMEPAD (a game controller's
  // 18 axes/buttons → CV/gate), AUDIO IN (system audio capture → stereo L/R), and
  // AUDIO OUT (the terminal stereo sink with DC-block + limiter). MIDI LANE is the
  // POLY member — its `poly` output must feed a real poly-aware voice (DX7 /
  // CUBE / a module with a poly input), noted in its prose. ALL eight stay
  // STATIC (off INTERACTIVE_DOC_MODULES): the four MIDI cards run Web-MIDI device
  // pickers, AUDIO IN carries a `card:` override + getUserMedia, AUDIO OUT's card
  // enumerates media devices + polls the engine on mount, GAMEPAD's card runs a
  // ~60 Hz requestAnimationFrame poll of navigator.getGamepads, and JOYSTICK's
  // pad is an XY drag surface with no `control-<paramId>` Knob/Fader to probe —
  // all engine-less-doc-sandbox-unsafe or non-probeable, so the static face is
  // the right fallback for every one of them.
  'midiclock',
  'midiCvBuddy',
  'midiLane',
  'midiOutBuddy',
  'joystick',
  'gamepad',
  'audioIn',
  'audioOut',
  // Batch 12 — modulation, function generators, clocks & live-control utilities
  // (2026-06-26): the rack master clock
  // TIMELORDE, the sheet-music sequencer SCORE and the Ableton-style clip
  // launcher CLIP PLAYER, the ping-able stereo resonant filter QBRT, the
  // audio→video raster mapper RASTERIZE, and the LIVECODE scripting pair
  // (LIVECODE + the CLOCKED runner it spawns). The convention-card member whose
  // card is pure Knob/Fader + PatchPanel — qbrt — IS on
  // INTERACTIVE_DOC_MODULES. The rest stay STATIC: timelorde + rasterize run a
  // 2D-canvas render in the card (the wizard display / the raster framebuffer),
  // score's card is an SVG staff with mouse note-entry + an onMount/$effect
  // render, clipplayer's card runs a playhead-polling render loop and pairs with
  // the WebSerial monome grid, and clockedRunner + livecode mount a CodeMirror
  // editor — all engine-less-doc-sandbox-unwise, so the static face is the right
  // fallback. SCORE declares note/tie/dynamic cell families; CLIP PLAYER declares
  // the lane mono toggles + the launch-grid pads + the piano-roll note cells (a
  // stable indexed data-testid was added to the pads + cells, which had none).
  'timelorde',
  'score',
  'clipplayer',
  'qbrt',
  'rasterize',
  'chromaconsole',
  'mmbridge',
  // PTZCAM (2026-08-29): CV → physical PTZ camera via the PT-PTZ MIDI helper.
  // New module — ships with co-located docs.
  'ptzcam',
  // TRAILS (2026-08-31): the Bela Trails touch-gesture recorder read over
  // WebMIDI into twelve CV/gate jacks plus a divided clock. New module — ships
  // with co-located docs.
  'trails',
  // LINNSTRUMENT (2026-09-14): a LinnStrument 200 in User Firmware Mode as a
  // fourths keyboard, a control column and an XY/MPE pad — six retained
  // joystick CVs and two poly buses. New module — ships with co-located docs.
  'linnstrument',
  'clockedRunner',
  'livecode',
  // Batch 13 — heavy synth voices, effects & utilities (near the end of the
  // audio catalog, 2026-06-26): the previously-deferred large-param modules and
  // the remaining substantive voices/processors — CLOUDSEED (Ghost-Note algo
  // reverb, 7 macro + 38 message-port params), FOXY (hybrid realtime-wavetable
  // oscillator), TWOTRACKS (two-reel tape looper), SYNESTHESIA (dual 4-band
  // audio→CV/video analyser, 48 outputs), MIXMSTRS
  // (6-ch stereo mixer, 61 params), and BLUEBOX (DTMF/phreaker dialer). Only the
  // CONVENTION-card pure-Knob/Fader+PatchPanel member goes INTERACTIVE: cloudseed
  // (verified live by docs-virtual-module.spec.ts). The rest stay
  // STATIC: foxy/twotracks/synesthesia run a 2D-canvas render in
  // the card,
  // and bluebox has no `control-<paramId>` Knob/Fader to probe (its keys are
  // press-and-hold buttons) — so the static face is the right fallback for each.
  // HYPERCUBE was a member of this batch; it was DELETED wholesale on
  // 2026-08-10 (owner ruling — failed experiment), a real un-promotion by
  // deletion, and the set shrinks by 1. (No number to edit: the frozen floor
  // that used to be bumped here was deleted 2026-08-12 — see the header.)
  'cloudseed',
  'foxy',
  'twotracks',
  'synesthesia',
  'mixmstrs',
  'bluebox',

  // Batch 14 — WARREN'S SPECTRUM (2026-08-02). The spectral-resynth engine
  // ported from the CallSine VST's SPECTRAL half; born strict (docs authored
  // co-located on the def and fact-checked against src/dsp/SpectralResynth.cpp).
  // It REPLACES two strict members retired in the same PR — `callsine` (aliased
  // onto it) and `warrenspectrum` (dropped) — a net shrink of one, recorded
  // here because a net shrink should never be silent. (Both retirements were
  // real: their defs went with them, so the derived deny-by-default check in
  // module-docs-lint.test.ts stays satisfied.)
  'warrensspectrum',
  // Batch 14 — FINAL audio batch: the last undocumented AUDIO modules, which
  // completes the audio catalog (2026-06-26). The arcade GAME modules FROGGER /
  // MODTRIS / PONG / SKIFREE (gameplay-as-CV: gate inputs steer the game, gate
  // outputs pulse on its events), the
  // single-sample loop player SAMSLOOP, the scrolling-sonogram video generator
  // SPECTROGRAPH, and the hybrid 4-oscillator 3D video synth WAVESCULPT. All stay
  // STATIC: the four games + spectrograph run a 2D-canvas rAF render loop,
  // samsloop adds a waveform canvas + file-upload + mic record, and wavesculpt
  // renders WebGL2 (rendersWebGL — authoring its docs + controlFamilies is
  // attest-neutral by construction, like cube)
  // plus a per-osc .wav file picker. WAVESCULPT declares the wavetable strip as
  // THREE families — wavesculpt-preset / -table / -load — one per control kind
  // rather than one opaque cell per oscillator.
  //
  // ⚠ matrixMix. THIS NOTE USED TO READ "matrixMix stays undocumented on
  // purpose — it is the e2e 'undocumented module' fixture", AND THAT STATED A
  // POLICY REASON FOR A MECHANICAL FACT. matrixMix is not undocumented by
  // restraint, it is UNDOCUMENTABLE: `MetaModuleDef` has no `docs` field, and
  // `module-manifest.ts` globs `../audio/modules/*.ts` + `../video/modules/*.ts`
  // with NO meta glob, so there is nowhere for co-located docs to be written and
  // nowhere for them to be read. The boy-scout ratchet therefore does not apply
  // to it, and `e2e/tests/module-annotate.spec.ts` (which asserts NO Annotate
  // entry for it, gated on `hasDocs`) is safe.
  //
  // ⚠ WHY THAT DISTINCTION IS LOAD-BEARING RATHER THAN PEDANTIC. Read as a
  // policy choice, the old sentence invites a future reader to simply change
  // their mind. Read as the mechanical fact it is, it names the exact event that
  // ends the protection: the day `MetaModuleDef` gains a `docs?` field — a
  // plausible follow-on now that it has `face?` — the only thing standing
  // between a routine boy-scout edit and a red `module-annotate` run is a
  // sentence in a comment, and comments do not gate. WHOEVER ADDS `docs?` TO
  // `MetaModuleDef` MUST RE-POINT `module-annotate.spec.ts` AT ANOTHER
  // UNDOCUMENTED LIGHTWEIGHT MODULE IN THE SAME DIFF. (Promotion to a FACE does
  // NOT trigger this: a `face` is not `docs`, the Annotate entry is gated on
  // `hasDocs` specifically, and matrixMix is now faced with that spec untouched.)
  'frogger',
  'modtris',
  'pong',
  // SEQTRIS (2026-08-31): the 8×8 Launchpad Tetris note source. New module —
  // ships with co-located docs.
  'seqtris',
  'samsloop',
  'skifree',
  'spectrograph',
  'wavesculpt',
  // MIRRORPOOL (2026-07-15): hemisphere-pool liquid renderer (2 video in +
  // full-PTZ camera). New video source module — ships with co-located docs.
  'mirrorpool',
  // Video batch 1 (2026-06-26): classic single-effect video processors.
  'cellshade',
  'chromakey',
  'edges',
  // EDGEFADER (2026-10-01): born strict — every port, every param (the hidden
  // meltGate landing pad included) documented from day one.
  'edgefader',
  'colorizer',
  'luma',
  'lumakey',
  // Video batch 2 (2026-06-26): single-effect processors + delay.
  'chroma',
  'monoglitch',
  'vdelay',
  'reshaper',
  'tiler',
  'freezeframe',
  // Video batch 3 (2026-06-26): feedback/keyer/mixer/zoom + shape generators.
  'feedback',
  'mapper',
  'videoMixer',
  'inwards',
  'shapes',
  'shapegen',
  // Video batch 4 (2026-06-26): camera source + feedback/datamosh + line/shape gens + OUTPUT sink.
  'cameraInput',
  // Browser-viewport video source (getDisplayMedia -> GL texture, crop-to-viewport).
  'loopback',
  'backdraft',
  'destructor',
  'outlines',
  'lines',
  'videoOut',
  // Video batch 5 (2026-06-26): routers/mixers + paint source + audio-reactive viz + text + rutt-etra.
  '4plexvid',
  'quadralogical',
  'painter',
  'peakstate',
  'textmarquee',
  'ruttetra',
  // COLOUR OF MAGIC (2026-07-03): multi-colorspace processor (RGB / YDbDr /
  // HSV·HSL + palette REPLACE + per-channel mono overrides).
  'colourofmagic',
  // SOURCERY (2026-07-04): 2-input region shape-match recolor processor.
  'sourcery',
  'warrensvisions',
  // Video batch 6 (2026-06-26): plasma/ramp/spirograph generators + fractals + scoreboard.
  'acidwarp',
  'shapedramps',
  'spirographs',
  'mandelbulb',
  'mandleblot',
  'scoreboard',
  // Video batch 7 (2026-06-26): NTSC/composite destroyers + media players (tv/video/varispeed/picture).
  'b3ntb0x',
  'bentbox',
  'tvLibrarian',
  'videobox',
  'videovarispeed',
  'picturebox',
  // Video batch 8 (2026-06-26): media sources (archive.org / peertube) + recorder + games (gibribbon/nibbles).
  'archivist',
  'peertube',
  'recorderbox',
  'gibribbon',
  'nibbles',
  // Video batch 9 (2026-06-26): emulators + mappers/router (doom/mappy/onetonine/vfpgaRunner) — completes the video catalog.
  'doom',
  'mappy',
  'onetonine',
  'vfpgaRunner',
  // Milkdrop (feat/milkdrop): butterchurn (Winamp Milkdrop) music visualizer —
  // CV-instrumented per-band overrides + reactivity/speed/preset/morph + NEXT.
  'milkdrop',
  // Lush Garden (feat/lushgarden): generative layered-garden video source —
  // 4 style outputs (mono/watercolor/psychedelic/clean), grow/reset triggers,
  // invisible-horizon placement + parallax view pan, background passthrough.
  'lushgarden',
  // Audio analysis / modulation (2026-06-27): the audio→CV feature extractor.
  'featurecv',
  // GRAPHIC EQ (2026-06-27): Winamp-style graphic-EQ / VU-meter video output.
  'graphicEq',
  // NINE LIVES (2026-06-28): 9-output LFO on a geometric 1/3 rate ladder
  // (out_n = rate × (1/3)^(n-1), out9 = rate/6561) sharing one waveform, with a
  // reset trigger. Pure Fader + PatchPanel card (no canvas) — ships documented.
  'ninelives',
  // KICK DRUM (2026-07-02): the layered stereo kick voice (sub/body/click,
  // hard-switch drive, translate exciter, glue dynamics, M/S width — build
  // plan). Ships documented.
  'kickdrum',
  // SNARE DRUM (2026-07-04): the deep stereo snare voice + polyphonic two-hand
  // drumroll (head modal bank / body noise / shared re-excitable wire bed /
  // crack, hard-switch drive, M/S width + two-hand pan). Ships documented.
  'snaredrum',
  // CYMBAL (2026-12-19): closed hat, open hat and crash from one resonant
  // metal model (six-oscillator cluster + noise through a three-band resonant
  // bank, two bodies so closed chokes open and the crash rings over both).
  // Ships documented.
  'cymbal',
  // TOM DRUM (2026-07-11): the analog-modeled tom voice (membrane + 1.593×
  // overtone on one bend law, breath noise, warm drive — 808→909→Simmons
  // spectrum, frequency-compensated decay). Ships documented.
  'tomtom',
  // DOCKSCOPE (2026-07-11, workflow P2.5b): the slim 1u rail scope — vector
  // trace re-drawn at live pixel size (crisp under the dock 50–150% ladder),
  // ch1-only terminal visualiser. Ships documented.
  'dockscope',
  // TEMPOLOCK (2026-08-29): born strict — the beat-tracking clock (onset
  // train in → tracked steady quarter-note clock out). Every port + the band
  // param documented from day one.
  'tempolock',
  // KARPLUS (2026-07-11): the extended Karplus-Strong string/harp voice on
  // the cofefve delay-line core (Jaffe–Smith ρ-compensated decay, tracked
  // brightness damping, pick-position comb, dispersion allpasses, curated
  // exciter). Ships documented.
  'karplus',
  // SIX STRUM (2026-07-14): 6-voice guitar/bass/harp instrument — six karplus
  // string voices + per-voice ADSR + normalled strum triggers + mute gates +
  // chord voicer, summed mono through a resonant body. Ships documented.
  'sixstrum',
  // CLAP (2026-07-11): the analog-modeled handclap voice (808 twin-VCA
  // burst+tail topology; 909/ClapTrap/LinnDrum corners — PULSES×SPREAD
  // retrigger burst, TONE/WIDTH band-pass, COLOR noise tilt, SNAP
  // burst↔room balance). Ships documented.
  'clap',
  // POSTERBOX (2026-07-11): the retro palette-crush video processor — the
  // dedicated home of the per-channel 8-bit 3-3-2 / 16-bit 5-6-5 posterize
  // looks the CELLSHADE rebuild dropped (ported byte-exact), plus the Bayer
  // 4×4 ordered-dither companion and a dry/wet. Ships documented.
  'posterbox',
  // TIDY VCO (2026-07-11): the flagship VA subtractive voice (2-osc polyBLEP
  // morph + sub → nonlinear ZDF diode ladder with pitch-calibrated self-osc →
  // dual RC-punch ADSRs → OTA VCA; 5-voice poly + mono 2-voice unison,
  // stereo WIDTH fan). Ships documented.
  'tidyVco',
  // OUT TO LAUNCH (2026-07-18): Launchpad Mini Mk3 as a live 9×9 RGB video
  // monitor — GPU box-average downsample → 81 pixels pushed to the LEDs via the
  // batch-RGB SysEx (bind/connect + preview on the card). Ships documented.
  'outToLaunch',
  // GRAINS OF VISION (2026-07-18): granular VIDEO synthesizer — 2 video in / 2
  // video out, a fixed grains → feedback → reverb chain with COMPOSITE modes
  // (B modulates A's grains). Ships documented.
  'grainsOfVision',
  // FRAMETABLE (2026-07-19): video WAVETABLE oscillator — 60-frame GPU ring
  // (TEXTURE_2D_ARRAY), per-pixel whole-frame selection via an analytic inverse-CDF
  // bell (MORPH/SPREAD/SHIMMER/SHAPE), FREEZE gate-toggle + SAVE trigger-snapshot.
  // Ships documented..
  'frametable',
  // VIDEOCUBE (2026-07-19): the VIDEO isomorph of the audio CUBE oscillator —
  // 3 60-frame video rings combined by the SAME cube-dsp occupancy field
  // (occ / MORPH FC / CONNECT / CRUSH / SPACE / WRAP / MATERIAL), emitting BOTH a
  // morphed video_out AND a derived cube-slice audio_out. Born strict — docs
  // authored + verified against the source..
  'videocube',
  // TEMPEST (2026-08-21): BOY-SCOUTED IN, not born strict. It shipped (#935)
  // with no `docs` block at all and no entry here, which is exactly the debt
  // the living-docs ratchet says to pay when you next touch a module — so it
  // was paid alongside its face rather than re-noticed a fourth time. The prose
  // is written from this def's own header and factory, not from its plan doc.
  'tempest',
  // TUBESET — authored complete with its def: every port, every param
  // (help text from tubeset/params.ts) and the explanation.
  'tubeset',
  // VIRTUAL CRT — authored complete with its def: every port, every control
  // (help text from virtualcrt/params.ts) and the explanation.
  'virtualcrt',
]);
