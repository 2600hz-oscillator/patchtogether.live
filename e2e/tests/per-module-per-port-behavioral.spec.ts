// e2e/tests/per-module-per-port-behavioral.spec.ts
//
// BEHAVIORAL input-coverage sweep — the third sweep tier on top of
// io-spec-consistency.spec.ts (handle parity, which absorbed the handle-presence dim in #1861) + per-module-per-port-inputs.spec.ts `inputs-accept` dim.
//
// Motivation (Codex coverage finding #6): the `inputs-accept` dim only
// asserts "the edge lands without errors", which means a module can
// silently IGNORE every value that arrives on a wired CV/gate input
// without any test firing. The DOOM PR #393 class is closed against
// "the port disappears from the def"; this file closes the class
// "the port exists in the def + accepts a wire, but the module's
// runtime ignores it".
//
// Approach (per the design):
//   For each declared INPUT port on each module, run TWO patches in
//   sequence and assert the observable downstream output CHANGES
//   between them:
//
//     CONTROL  : SUT + driver-required upstream (gate/pitch from the
//                _drivers.ts override) + canonical sink. The port under
//                test is LEFT UNCONNECTED. Sample the sink.
//     PATCHED  : Same SUT, same driver, same sink. ALSO wire a type-
//                appropriate signal source (slow LFO / gate train /
//                white noise / animated test pattern) INTO the port
//                under test. Sample the sink again.
//
//   A meaningful delta proves the module's runtime actually CONSUMES
//   the input — vs. the weaker `inputs-accept` check, which only proved
//   the wire LANDS in the engine's edge map.
//
//   The delta thresholds are calibrated per output type. We compute a
//   multi-feature audio fingerprint per scope snapshot (RMS, peak,
//   crest factor, zero-crossing count, spectral centroid via Goertzel
//   at 24 log-spaced bins) and aggregate over 5 snapshots per run so
//   single-window jitter from slow CV sources (BUGGLES) doesn't mask
//   real perturbations. The delta is the OR of MANY metrics: any
//   single feature mean-shift OR range-expansion (a modulator widens
//   the patched output's per-snapshot variance) counts as proof. See
//   `computeDelta` for the thresholds.
//
//   ⚠ A FLOOR IS NOT ONE NUMBER (#1337). Each metric carries a universal
//   floor AND a floor DERIVED IN-RUN from that row's own control-vs-
//   patched scatter, and the delta must clear both:
//
//       max(universal floor, 3σ of the row's own sampling error)
//
//   A universal floor is one number for ~100 modules, and it cannot be a
//   floor for a quantity whose null scatter varies by three orders of
//   magnitude between them. Measured: `snaredrum` passed 24 of its 26
//   ports with NOTHING WIRED, because a drum voice re-struck by a
//   free-running sequencer scatters its own spectral centroid ±4000 Hz
//   against a 30 Hz `centMean` floor. The derived floor is a MAX, so it
//   can only make the gate stricter — no row that fails today can start
//   passing because of it. See the DERIVED FLOORS block in `computeDelta`.
//
//   PROVE IT, don't trust it: `task behavioral:negative-control` re-runs
//   the whole sweep with every perturbation edge omitted and asserts NO
//   ROW PASSES.
//
// What's exempt:
//   * Inputs whose downstream effect is only observable via gameplay /
//     file fixture / hardware (DOOM keyboard ports, BLUEBOX trigger
//     before sample upload, MIDI-routed inputs) land in
//     BEHAVIORAL_SWEEP_EXEMPT with a specific reason + a pointer to
//     the dedicated test that DOES cover the path.
//   * Modules whose canonical output is itself gameplay-conditional or
//     file-conditional get a whole-module skip in BEHAVIORAL_MODULE_EXEMPT.
//     The existing `inputs-accept` dim still pins wire-up for them.
//
// WHERE IT RUNS: pull requests run six fixed modules and every module they touch
// (ci.yml `behavioral-smoke`, required; scripts/behavioral-touched.mjs picks them). The whole sweep runs once a night on main, on 6 shards
// (.github/workflows/behavioral-flake-purge.yml), and by hand from the same
// workflow. The e2e shards exclude it.
//
// WHAT FAILS A ROW: anything but a PASS, unless UNRESOLVED_ROWS names the row.
// See _behavioral-verdict.ts.

import { test, expect, type Page } from '@playwright/test';
import { spawnPatch, buildKriaData, type SpawnNode, type SpawnEdge } from './_helpers';
import {
  readScopeSnapshot,
  captureCanvasStatsFrameSpaced,
  behavioralTimeoutMs,
  perPortBudgetMs,
  AUDIO_CAPTURES,
  AUDIO_CAPTURE_SPACING_MS,
  VIDEO_CAPTURES,
  VIDEO_CAPTURE_SPACING_FRAMES,
  VIDEO_CAPTURE_CAP_MS,
  SETTLE_MS,
  type SinkKind,
} from './_module-coverage-helpers';
import { REGISTRY, type RegistryModule } from './_registry';
import { driverFor, type ModuleDriver } from './_drivers';
import { collectPageErrors } from './_page-errors';
import { classifyRow, judgeRow, needsAnotherLook, type RowResult } from './_behavioral-verdict';
import { UNRESOLVED_ROWS } from './_behavioral-unresolved';

// ────────── Module-level skips ──────────
// Modules whose card can't render under bare spawnPatch (mirrors
// _per-module-per-port-shared.ts SKIP_SPAWN).
const SKIP_SPAWN: Record<string, string> = {
  // ⚠ THE `group` ROW IS GONE WITH ITS MODULE (owner ruling: group and sticky
  // are deleted entirely). It skipped the sweep because a bare spawnPatch of a
  // GROUP! rendered no flow card without `data.children`, and cited the
  // grouping phase-1 spec as its coverage. Both halves are now false: the
  // module is unregistered so the sweep never reaches it, and the spec it
  // cited is deleted too. The cited filename is deliberately NOT repeated
  // here — `exemption-coverage-anchors.test.ts` scans this file for spec
  // names and reds on any that is not in the tree, which is exactly the
  // check that caught this row.
  cadillac: 'overlay sprite, not a flow card (zero ports); covered by e2e/tests/cadillac.spec.ts',
};

// ────────── Module-level behavioral exemptions ──────────
//
// Modules whose canonical output is gameplay/file/MIDI/hardware-conditional
// and therefore can't be sampled at a stable baseline. The `inputs-accept`
// dim in per-module-per-port-inputs.spec.ts STILL pins wire-up for these — only
// the behavioral delta check is skipped.
//
// Keep tight; the design constraint is ~25 entries upper bound.
//
// Shared note for the VIDEO-SINK SwiftShader timeout class (cellshade /
// chromakey / outlines / edges) — see the block where these are exempted below.
const VIDEO_SINK_SWIFTSHADER_NOTE =
  "video-out-canvas per-frame WebGL is too slow to verify on CI's SwiftShader software renderer (passes on real GPU); real behavioral coverage for these lives in each module's VRT + bespoke e2e spec; re-enable needs a real-GPU CI lane or a reduced-capture behavioral path";
const BEHAVIORAL_MODULE_EXEMPT: Record<string, string> = {
  // ── Hardware-input sources: their outputs depend on physical IO that
  //    isn't present in the test browser, so the unpatched control reads
  //    silence and the patched reads silence — no observable delta.
  gamepad:    'no gamepad attached; covered by gamepad.spec.ts (when fixture lands)',
  joystick:   'no joystick movement; covered by joystick.spec.ts',
  numpadPlus: 'requires keypress on numpad; covered by numpad-related specs',
  // cameraInput requires a real getUserMedia stream; the camera-only
  // playwright project supplies one with --use-fake-device-for-media-stream
  // but THIS spec runs in the default `chromium` project (no camera flag).
  // Covered by e2e/tests/camera-input.spec.ts which IS in the camera project.
  cameraInput: 'requires fake-camera browser flag; covered by camera-input.spec.ts',
  // ES9 — every output carries signal from the PHYSICAL ES-9 interface via
  // the es9-bridge native app's localhost WebSocket; neither exists in CI, so
  // the observed output reads rms 0.000 in BOTH the control and patched arms
  // (the module sits in its documented "bridge not found" idle state) and no
  // input can EVER show a delta — its out1..out8 inputs feed the physical
  // 3.5mm jacks, not the browser-observable outputs. Mirrors the whole-module
  // emit exemption in per-module-per-port-outputs.spec.ts (inputs-accept still pins
  // wire-up there). Re-enable path: a mock es9-bridge WebSocket fixture
  // feeding deterministic frames. Ring/scaling/hysteresis/underrun policy is
  // pinned by the dsp es9-bridge-core unit suite; flow verified on hardware
  // per the native repo plan (patchtogether.es9/docs/inet-modular-es9-module-plan.md).
  es9: 'all outputs source from physical ES-9 hardware via the native bridge (absent in CI) — control + patched arms both read rms 0.000, so no input can show a delta; re-enable via a mock bridge WebSocket fixture; ring/scaling/policy covered by dsp es9-bridge-core tests, flow verified on hardware per the native repo plan',
  // VST INSTRUMENT — its audio outputs carry a mounted AU plugin's render
  // via the vst-bridge helper (patchtogether.nativeapps, ws://127.0.0.1:9309);
  // neither helper nor plugins exist in CI, so control + patched arms both
  // read rms 0.000 and no note input can show a delta. NOTE vstFx is NOT
  // exempted here on purpose: its not-connected LOCAL BYPASS routes in_l/r
  // to out_l/r inside the worklet, so driving its inputs shows a real delta —
  // that sweep row is genuine coverage of the bypass path. Re-enable path
  // for this entry: a mock vst-bridge WebSocket fixture feeding
  // deterministic frames. CV→MIDI conversion is pinned by the dsp
  // vst-bridge-core suite; wire codecs by vst/vst-transport tests; live
  // flow owner-verified per #1953 (the checklist lands with its M4 PR).
  vstInstrument: 'outputs source from a mounted AU plugin via the vst-bridge helper (absent in CI) — control + patched arms both read rms 0.000, so no note input can show a delta; re-enable via a mock bridge WebSocket fixture; CV→MIDI pinned by dsp vst-bridge-core tests, codecs by vst-transport tests, live flow owner-verified',

  // ── MIDI-driven: same as hardware — no MIDI device in test browser.
  midiCvBuddy: 'requires MIDI device; covered by midi-cv-buddy.spec.ts',
  midiclock:   'requires MIDI device; covered by midiclock.spec.ts',
  // (midiOutBuddy is a ZERO-output MIDI sink — emits MIDI to an external device,
  //  no audio/CV output for the sweep to observe → handled mechanically by the
  //  `mod.outputs.length === 0` DELETE filter in the test loop; input behavior
  //  covered by midi-out-buddy.spec.ts with a fake MIDIOutput.)
  // CV BUDDY — a SEPARATE-OUTPUT-PER-INPUT passthrough (cf. colourofmagic /
  //  4plexvid): the sweep observes only the FIRST scoped output (pitchCv), which
  //  ONLY the `pitch` input feeds — the `gate`/`velocity` inputs route to the
  //  SEPARATE gate/velCv outputs the observed pitchCv can never reflect, so those
  //  two inputs read Δ=0 against pitchCv by construction. (The run/clock outputs
  //  are owner-only + transport-driven, not input-driven at all.) Whole-module
  //  exempt: no single observed output responds to all inputs. inputs-accept
  //  still pins each wire-up. Signal logic covered by the pure cv-buddy
  //  slot-alloc/clock-math/es9-reconcile unit tests; on-hardware flow owner-
  //  verified at the ES-9 jacks. RE-ENABLE via a per-input-scoped sink (observe
  //  the output the driven input actually feeds).
  cvBuddy: 'separate-output-per-input passthrough (pitch→pitchCv, gate→gate, velocity→velCv) — the sweep observes only the first output (pitchCv), so gate/velocity inputs read Δ=0 by construction; run/clock are owner/transport-driven not input-driven. Covered by cv-buddy slot-alloc/clock-math/es9-reconcile unit tests + owner hardware-verify; re-enable via a per-input-scoped sink',
  cvBuddyMini: 'IDENTICAL structure to cvBuddy above, minus the velocity jack — the same separate-output-per-input passthrough (pitch→pitchCv, gate→gate), and it shares the SAME handle (createCvBuddyHandle in audio/modules/cv-buddy.ts), so the sweep observing only pitchCv reads Δ=0 on the gate input by construction, exactly as for cvBuddy. Was missed when the module shipped (#1398): it was exempted in _per-module-per-port-shared.ts but NOT mirrored here, so the failure stayed invisible until a PR carried the `behavioral` label. Covered by the same cv-buddy slot-alloc/clock-math/es9-reconcile unit tests plus cv-buddy-clock-skips.test.ts; re-enable via the same per-input-scoped sink that re-enables cvBuddy — they must be re-enabled TOGETHER, since one handle serves both',

  // ── File-input sources: output is silent until a file is uploaded.
  //    No upstream signal can perturb that.
  samsloop:       'needs an uploaded sample AND a trigger to emit (idle-by-default, no autoplay); covered by samsloop.spec.ts',
  // CLIP PLAYER: TIMELORDE-locked, launch-derived output (8 lanes). The outputs
  // are the LAUNCHED clip's pattern; the module has only ONE input (stop_all),
  // which SILENCES — a negative delta the one-input-at-a-time spawn-once harness
  // would need precise timing to catch — and there is no per-output input to
  // perturb. Output also requires a running TIMELORDE (no internal BPM), which
  // the sweep can't establish. Covered by clipplayer.test.ts (def + per-lane
  // launch / quantized-switch / stop / TIMELORDE-lock / silent via the REAL tick
  // loop) + the bespoke real-source-chain clipplayer.spec.ts (TIMELORDE → clip →
  // voice → audible RMS, incl. the freeze-while-stopped lock) + clip-types.test.ts
  // (note→V/oct + note-editor row math + per-lane/velocity helpers).
  clipplayer:     'TIMELORDE-locked launch output (8 lanes); inputs stop_all/reset only silence/rewind — no per-output input + needs a running transport, so no clean per-input delta in the short window; covered by clipplayer.test.ts + clipplayer.spec.ts + clipplayer-rate-reset.spec.ts (reset gate input via a REAL sequencer-clock cable) + clip-types.test.ts',
  // KRIA — same shape as clipplayer/sequencer: a 4-track grid step-sequencer
  // whose outputs are clock-derived (a seeded running pattern). Patching `clock`
  // only switches internal-tempo → external-clock advance (RE-PHASES the same
  // gate streams at a similar density, no attributable per-input footprint), and
  // `reset` only re-anchors the playhead to the loop start (a phase reset the
  // spawn-once one-input-at-a-time harness can't cleanly attribute). Covered by
  // kria.test.ts (def + 4-track factory tick loop: pitch/gate emit per track,
  // pattern-cue quantize, reset re-anchor) + kria-types.test.ts (step-advance /
  // scale→V/oct / loop / direction / cue math) + the bespoke real-source-chain
  // kria.spec.ts (TIMELORDE → KRIA → VCO+VCA → audible gated RMS).
  kria:           'clock-derived 4-track output (seeded running pattern); clock only re-phases, reset only re-anchors — no clean per-input delta in the short window; covered by kria.test.ts + kria-types.test.ts + kria.spec.ts',
  // Tape loop: idle output is hard-gated to silence and a fresh spawn has no
  // recorded tape, so NO single input perturbs the output in the one-input-at-
  // a-time control harness — audible output needs a record (audio-in + rec
  // gate) → play sequence (and a non-zero A/B gain for reel B), which this
  // sweep can't establish. Covered by twotracks.spec.ts (transport / EQ /
  // filter / A-B crossfade / lofi UI + OSC→twotracks→SCOPE wiring) and the
  // twotracks-transport + twotracks-ab unit tests.
  twotracks:      'tape loop — silent until record→play established; covered by twotracks.spec.ts + twotracks-transport/ab unit tests',
  videobox:       'needs uploaded video file to emit; covered by videobox.test.ts + videobox-sync.test.ts',
  videovarispeed: 'needs uploaded video file to emit; covered by videovarispeed-output.spec.ts',
  archivist:      'idle until an archive.org item loads (external network); play_trigger only acts on a loaded item; covered by archivist-query.test.ts + archivist-scrub.test.ts + route-mocked archivist.spec.ts',
  picturebox:     'needs uploaded image file to emit; covered by picturebox-related specs',
  // TV LIBRARIAN needs a live tuned HLS stream to emit any output, which the
  // behavioral sweep can't establish (and we never hit live famelack/streams in
  // CI). Same as videobox. Covered by tv-librarian-data/geo unit tests + a
  // network-mocked tv-librarian e2e.
  tvLibrarian:    'needs a live tuned HLS stream to emit; no network stream in the sweep (mirrors videobox); covered by tv-librarian-data.test.ts + tv-librarian-geo.test.ts + network-mocked tv-librarian e2e',
  // PEERTUBE needs a resolved + attached PeerTube stream to emit any output, which
  // the behavioral sweep can't establish (and we never hit live Sepia/instance/HLS
  // in CI). Same as tvLibrarian/videobox. Covered by peertube-query unit tests + a
  // network-mocked peertube e2e.
  peertube:       'needs a resolved + attached PeerTube stream to emit; no network stream in the sweep (mirrors tvLibrarian/videobox); covered by peertube-query.test.ts + network-mocked peertube e2e',
  // MILKDROP — the butterchurn visualizer self-animates CONTINUOUSLY (a
  // multi-pass warp-mesh + feedback render running on its own internal clock)
  // regardless of input, so the `out` luma-variance has a huge per-frame jitter
  // floor that swamps any single-input footprint across the short snapshot
  // window (the bentbox / b3ntb0x / backdraft animated-video variance class).
  // Whole-module exempt. Covered by milkdrop-render-smoke.spec.ts (deterministic
  // non-black/structured render: freeze + fixed delta + synthetic audio) + the
  // contract-lock / docs-lint / modules-card-map unit gates.
  milkdrop:       'self-animating multi-pass visualizer (animated-video variance class, cf. bentbox/b3ntb0x): the out luma-variance jitter floor swamps any per-input delta; covered by milkdrop-render-smoke.spec.ts + unit gates',
  // COLOUR OF MAGIC — a PARALLEL multi-block colorspace processor: three blocks
  // (RGB / YDbDr / HSV·HSL) run independently on the source and feed SEPARATE
  // outputs (pass / rgb / ydbdr / hsvhsl + r/g/b/luma mono taps). This sweep
  // observes only the module's FIRST video output — `pass`, which is the
  // UNTOUCHED source passthrough (outMode 0), structurally INDEPENDENT of all 18
  // block CV/override inputs (only `in` feeds it). So 18 of 19 inputs can never
  // perturb the observed output, and the coarse video-variance fingerprint the
  // sweep reads off `pass` is dominated by the animated ACIDWARP context's own
  // per-frame jitter (a different input reads Δ=0 each run — hsv_h_cv, hsv_v_cv,
  // … — the animated-video variance class, cf. milkdrop/backdraft). No single
  // observed output can respond to all inputs by design. Whole-module exempt.
  // Real PER-BLOCK, per-input coverage: colourofmagic-colorspace.test.ts (every
  // colorspace + adj/over-clamp + hue-rotation + palette path, known values) +
  // colourofmagic.spec.ts (real LINES→CHROMA→module chain: all 8 outs emit,
  // bias_r reddens the rgb out, a Db bias moves the ydbdr blue-yellow axis, a
  // mono override CLOBBERS its channel, OVER vs CLAMP differ) + the docs/
  // contract-lock/modules-card-map unit gates.
  colourofmagic:  'parallel multi-block colorspace processor — the sweep observes only the first video output `pass` (untouched source passthrough, independent of all 18 block CV/override inputs; each block feeds a SEPARATE output), and its video-variance fingerprint is dominated by the animated ACIDWARP context jitter (a random input reads Δ=0 each run, animated-video variance class cf. milkdrop); real per-block per-input coverage in colourofmagic-colorspace.test.ts + colourofmagic.spec.ts (all 8 outs emit, recolorization, mono-override channel clobber, over/clamp)',
  // SPIROGRAPHS — a line-GENERATOR that draws up to 3 hypotrochoid curves. Its
  // 30 geometry CV inputs (s1/s2/s3 × R / r / pen / inside / rotation / scale /
  // X / Y / thickness / chroma) RESHAPE the drawn curve, but reshaping a thin
  // line preserves the frame's global variance + neighbour-brightness: the
  // behavioral flake-purge (run 28486495363) measured 25 of 31 inputs with
  // Δμvar 0.03–1.87 against a ±0.3–4.7 per-spawn variance floor and Δμnb ≈ 0.0000
  // — sub-threshold on the coarse video-variance metric (the SAME class as
  // milkdrop / bentbox / acidwarp.speed_cv / tempest.rim). Deterministic (failed
  // all 5 purge passes on shard 5), so this is a metric-resolution gap, not a
  // flake and not dead CV (SpirographsCard wires every stem as a `cv` input;
  // spirographs-math/draw consume them). Whole-module exempt. RE-ENABLE PATH: a
  // shape-sensitive metric (edge/contour or centroid displacement) or per-port
  // calibration to each stem's measured jitter floor — the systemic
  // video-variance-metric follow-up. Covered by spirographs.test.ts +
  // spirographs-render-smoke.spec.ts (deterministic structured render).
  spirographs:    'line generator: 25/31 geometry CV inputs reshape a thin curve but keep global frame-variance/neighbour-brightness sub-threshold (Δμvar 0.03–1.87 vs ±0.3–4.7 floor) — video-variance-metric gap, cf. milkdrop/tempest.rim; deterministic (not flake), CV is wired. RE-ENABLE via a shape-sensitive/per-port-calibrated metric. Covered by spirographs.test.ts + spirographs-render-smoke.spec.ts',

  // ── User-toggled sequencer-like sources: output silent until steps are
  //    toggled by user interaction (which our spawnPatch doesn't model).
  //    The standard _drivers.ts driver writes steps for these in some
  //    cases, but not all — and the input we'd drive is typically `clock`
  //    or `reset`, whose effect IS step-advancement which the unpatched
  //    control already exhibits. Per-module specs cover their inputs.
  score:     'requires play_cv high + steps; covered by score.spec.ts',

  // ── Strike-gated voice: SIX STRUM is a plucked-string instrument whose
  //    `out` is hard-silent until a strum/pluck fires. The one-input-at-a-time
  //    harness never supplies that base strum (a generic driver needs a gatePort
  //    append to _drivers.ts — which USED to be blocked because that file was a
  //    collab-attest BASIS file; that attest was deleted 2026-08-17, so the
  //    append is now free and this exemption is PAYABLE, same as its per-port
  //    emit twin in per-module-per-port-outputs.spec.ts), so the mute1..mute6 palm-mute gates (and
  //    the accent/chord CVs) perturb an output reading rms 0.000 in BOTH
  //    arms — a structural no-delta, not dead CV. Re-enable path: the
  //    "provide the base signal, then perturb" pattern (hold a strum-gate
  //    train on strum1 via a per-port TEST source while driving each
  //    mute/CV), then split the strum rows back into the sweep per-port.
  //    Covered by the real-chain e2e/tests/sixstrum-poly.spec.ts
  //    (SEQUENCER.gate → strum1 → audible RMS + SEQUENCER.pitch → poly → RMS)
  //    + the sixstrum worklet-wiring unit test.
  sixstrum: 'plucked-string voice, silent-until-struck: the sweep never supplies the base strum (a generic driver needs an append to the collab-basis _drivers.ts), so mute1..mute6/accent/chord perturb a 0.000-rms output in both arms; re-enable via a base-signal driver (hold a strum train, then perturb) + a per-port split; covered by sixstrum-poly.spec.ts real-chain e2e (gate→strum1→RMS, pitch→poly→RMS) + the worklet-wiring unit test',

  // ── Modules whose ONLY outputs are gameplay/file/MIDI-conditional:
  //    score-event gates that fire on in-game events. Unpatched + patched
  //    both read silent; no behavioral delta to detect.
  doom:     'gameplay-conditional outputs; covered by doom-* specs + video-audio-cvgate-coverage',
  nibbles:  'gameplay-conditional outputs (snake/pellet/etc); covered by nibbles + video-audio-cvgate-coverage',
  pong:     'gameplay-conditional outputs; covered by pong-related specs',
  modtris:  'gameplay-conditional outputs; the five trigger inputs are counted pulse for move by game-trigger-inputs.test.ts + modtris.spec.ts',
  // BLOOD — ⚠ REASON CORRECTED 2026-08-13 (#1497): it was "data-gated … data is
  // gitignored, absent in CI, the engine aborts", and every clause was false —
  // the shareware is committed (ADR-007) and CI bakes it into the bundle. The
  // module is BOOT-gated, not data-gated: `blood-ready` costs the dedicated
  // specs 20–25 s, far past this sweep's per-input window, and until the menu is
  // driven into a level BOTH arms observe the same idle menu, so there is no
  // delta to detect — a structural no-delta, not dead CV.
  blood:    'boot-gated, not data-gated: the bundled shareware is committed + materialized on CI (docs/adr/007-game-asset-distribution.md) but `blood-ready` takes 20–25 s and, until the menu is driven into a level, driven + control arms observe the same idle menu → structural no-delta; real coverage = blood-audio-output.spec.ts (menu→level→fire→SCOPE) + blood-ingame specs + blood-keys.test.ts',
  frogger:  'gameplay-conditional outputs; the five trigger inputs are counted pulse for hop by game-trigger-inputs.test.ts + frogger.spec.ts',
  skifree:  'gate fires only on in-game crash/eaten; out is animated canvas; covered by e2e/tests/skifree.spec.ts + e2e/tests/skifree-face.spec.ts (the same gate → SCOPE path with the screen switched OFF)',
  gibribbon: 'gameplay-conditional outputs (evt_hit/miss/fire/kill/gameover fire on in-game judgement; health_cv is idle DC); covered by gibribbon.spec.ts (forcePulse) + gibribbon-engine.test.ts',

  // ── Pure-passthrough sink with no semantic transformation: VIDEOOUT
  //    just blits its input to canvas, so behavioral assertion would be
  //    "video in → video out" which is already covered by every spec
  //    that uses a VIDEOOUT sink.
  //    (AUDIO-OUT is a ZERO-output terminal node → now handled mechanically by
  //    the `mod.outputs.length === 0` DELETE filter in the test loop, not parked
  //    here.)
  videoOut: 'passthrough sink; outputs equal inputs by construction',

  // ── SCOPE is the canonical sink we USE in this test; can't be SUT.
  scope:    'is itself the canonical receiver',

  // ── TIMELORDE / clock-divider shape: their outputs are always
  //    derivative of an upstream clock. The driver IS the upstream
  //    clock; the inputs (rate, division, etc.) DO affect the clock
  //    rate, but the scope sees gate edges either way — the delta
  //    is too subtle for the universal 800ms-window heuristic.
  //    Dedicated timelorde specs measure the rate.
  timelorde: 'clock-divider; rate-delta needs spectral analysis; covered by timelorde specs',

  // (LIVECODE text-DSL editor + STICKY meta card are ZERO-output non-subjects —
  //  no output port to observe — so they're handled by the mechanical
  //  zero-output / zero-input filters in the test loop, not parked here.)

  // ── 4plexvid — multiplex selector: each input feeds a SPECIFIC
  //    output only (in_i → out_i, gated by gate_i edges). No "mix"
  //    output that aggregates all inputs. Behavioral testing would
  //    need per-input-to-its-own-output sink selection, which is
  //    per-module logic out of scope for this sweep. Wire-up is still
  //    covered by inputs-accept dim. Dedicated coverage: 4plexvid.test.ts.
  '4plexvid': 'multiplex selector with per-input → per-output isolation; covered by 4plexvid.test.ts',
  // ── fourplexer — same shape as 4plexvid but in the audio domain
  //    (cv inputs select to cv outputs). Same exemption reason.
  fourplexer: 'multiplex selector with per-input → per-output isolation; covered by fourplexer-related specs',

  // ── unityscalemathematik — three independent channels (u/a/b) each
  //    with their own in + atten + curve → own out. No "mix" output.
  //    Probing a_in against u_out is a vacuous no-op. Same shape as
  //    4plexvid. Covered by unityscalemathematik-related specs.
  unityscalemathematik: 'three independent channels with no mix; covered by unityscalemathematik-related specs',

  // ── cartesian — Marbles-style poly sequencer; outputs (pitch,
  //    gate, clock, lfo_*) are polyphonic + clock-derived. The
  //    SCOPE reads only the first cv channel which is silent until
  //    the sequencer's t-loop produces poly notes. Dedicated coverage:
  //    cartesian-related specs.
  cartesian: 'poly sequencer outputs; covered by cartesian-related specs',

  // ── bentbox — video-effect with a deep chain (HDR feedback +
  //    perspective + multiple shader passes). Sample-time aggregation
  //    inside the 1.5s window is too noisy across two spawns to
  //    reliably distinguish input perturbation from baseline jitter.
  //    Covered by bentbox.spec.ts which uses a 5-second window +
  //    spawn-once-perturb pattern.
  bentbox: 'deep shader chain; needs longer settle window than 1.5s; covered by bentbox.spec.ts',

  // ── b3ntb0x — bentbox's circuit-level NTSC re-arch (4-pass encode→bend→
  //    decode→CRT). Its `out` is a heavily ANIMATED composite: per-line sync
  //    drift + frame persistence + the (itself-animated) acidwarp probe give a
  //    per-frame luma-variance with a HUGE intrinsic jitter floor — the control
  //    run alone measures var≈1270 ±580. Sampling 5 snapshots × 2 spawns, the
  //    mean-of-5 has a standard error far larger than any input's footprint:
  //    the SAME input (bend_a) reads Δμvar≈63 one run and ≈2.8 the next, so the
  //    metric can't reliably distinguish ANY input from the source's own
  //    animation — every input straddles the Δμvar>5 threshold run-to-run.
  //    Whole-module exempt (same class as bentbox / mandelbulb animated video).
  //    Coverage is deterministic + stronger: 35 unit tests (the encode→demod
  //    ROUND-TRIP proves the carrier path is a real invertible signal, plus
  //    burst-starve colour-kill/crawl + mirror folds + gate edges) and a
  //    real-GL e2e (b3ntb0x.spec.ts: non-black decode + Sync-Crush/Enhance bend
  //    proof + CV param mutation). VRT-exempt for the same animation reason.
  // TUBESET (2026-12-24): measured both ways locally. Default Chromium (the
  // SwiftShader-class lane) runs the 18-pass signal + 5-pass display graph so
  // slowly that the 13-input sweep hit its budget at 3.3 min and the page was
  // torn down mid-evaluate; on the real GPU it completes (1.3 min) but EVERY CV
  // port reads INCONCLUSIVE (control var ±900–1700 from the animated driver vs
  // Δμvar 5–490), the b3ntb0x animated-video class.
  tubeset: 'virtual-CRT NTSC chain (18 signal + 5 display passes): SwiftShader blows the sweep budget, and on a real GPU every CV port is INCONCLUSIVE against the animated-video variance floor (b3ntb0x class); param→pixels covered by tubeset-render-smoke.spec.ts (frozen clock, INIT vs curved/masked tube, every tier, every preset) + tubeset.test.ts. The 8 MOD 1..8 slot jacks are inert by construction until a Mod Dest + Depth is set (default OFF), so a default-params sweep reads them as no-ops; their cable→pixels proof is the MOD-slot leg of tubeset-render-smoke.spec.ts (depth 1 vs depth 0 vs unpatched) + mod-slots.test.ts',
  // VIRTUAL CRT (2026-12-25): TUBESET's pass graph plus two spliced passes, so
  // TUBESET's measurement above applies by construction; it was not re-measured
  // separately. Its jack→pixels proof is deterministic instead: the frozen-frame
  // legs of virtualcrt-render-smoke.spec.ts (each control moves OUT where it is
  // honoured and is bit-identical where it is not, the MOD 1 and mirror-gate
  // cables) + virtualcrt.test.ts.
  virtualcrt: 'TUBESET\'s NTSC pass graph plus a bend circuit and a lock (same SwiftShader budget and animated-video INCONCLUSIVE class as tubeset, by construction); jack→pixels covered by virtualcrt-render-smoke.spec.ts (frozen-frame per-control legs in TUBE / LINE / Lite, a real cable into MOD 1 and into mirror_x_gate) + virtualcrt.test.ts',
  b3ntb0x: 'animated NTSC composite with a ±580 per-frame variance floor that swamps every input in the 5-snapshot window (bend_a swings Δμvar 63→2.8 run-to-run); whole-module exempt (bentbox/mandelbulb animated-video class); covered by b3ntb0x.test.ts (35 unit, incl. encode→demod round-trip + burst-starve) + b3ntb0x.spec.ts real-GL bend proof',

  // ── quadralogical — animated 4-input video MIXER. Its per-edge inputs are
  //    CONDITIONAL: edge{N}_fx/amount/param only affect the output when that
  //    edge is active (joystick near it) and only for the relevant effect
  //    (e.g. WIPE softness, IRIS feather); keyR/G/B only matter under CHROMA;
  //    invert only when a key is keying. With the default centered joystick +
  //    DISSOLVE edges + flat probe inputs, most don't perturb the luma-variance
  //    metric — same animated-video / conditional-input class as b3ntb0x.
  //    Whole-module exempt; covered by quadralogical.spec.ts (8-effect
  //    distinctness + per-edge independence + the no-more-always-dissolve
  //    regression), 8 composite VRTs, and unit (edgeWeights/blend2/HSV).
  quadralogical: 'animated 4-input mixer with conditional per-edge inputs (edge fx/amount/param active only when that edge dominates + that effect is selected; keyR/G/B only under CHROMA); luma-variance sweep can\'t attribute deltas (animated-video class, cf b3ntb0x); covered by quadralogical.spec.ts (8-effect distinctness + per-edge independence) + 8 composite VRTs + unit (edgeWeights/blend2)',

  // ── reshaper / ruttetra — coordinate-displacement video effects
  //    where x/y inputs displace pixels from the z input. Even with
  //    intensity=1, RASTERIZE-from-noise on x/y produces displacements
  //    too subtle for the variance metric to detect against the z
  //    baseline. Covered by reshaper- / ruttetra-related VRT specs
  //    which assert the displacement visually via screenshot diffs.
  reshaper: 'pixel-displacement effect; subtle deltas not visible in variance metric; covered by VRT specs',
  ruttetra: 'pixel-displacement effect; subtle deltas not visible in variance metric; covered by VRT specs',

  // ── scoreboard — text-rendering of an integer score; the score
  //    increment is event-driven (rising-edge counted) and BUGGLES
  //    smooth output's CV value at any instant is not "an integer".
  //    Covered by scoreboard-related specs (which drive a clean
  //    rising-edge gate train + screenshot the canvas).
  scoreboard: 'rising-edge integer counter; needs clean gates not noise CV; covered by scoreboard specs',

  // ── shapedramps — multi-output (h_lin/h_log/h_out/v_lin/v_out/
  //    mix1_out/mix2_out) where each input feeds a SPECIFIC output
  //    only. No mix-all-inputs output. Same shape as 4plexvid.
  //    Covered by shapedramps-related specs.
  shapedramps: 'multi-output with per-input → per-output isolation; covered by shapedramps specs',
  // ── shapes — out:mono-video of a parametric shape that's already
  //    rendered at default knob values; CV perturbations to shape/
  //    tile/rotate/zoom shift the shape SUBTLY in pixel-space, not
  //    enough to clear the variance threshold. Covered by VRT specs.
  shapes: 'parametric mono-video; subtle shape-knob perturbations not visible in variance; covered by VRT specs',

  // ── slewSwitch — CV switcher: each input is selected sequentially
  //    by step_clock edges. Out1 only reflects the currently-selected
  //    input. Same shape as 4plexvid.
  //
  //    ⚠ This reason used to name a `slewswitch` e2e spec, WHICH HAS NEVER
  //    EXISTED — and neither did any other test for this module, at any tier
  //    (#1524). The exemption's own prose was the only thing standing between
  //    SLEWSWITCH and zero coverage. slewswitch.test.ts (written to pay this)
  //    drives the real worklet processor through the slew one-pole, the
  //    rising-edge advance in all three MODEs, RESET, the crossfade, EOC and
  //    step_idx — and immediately found #1651 (LENGTH turned down below the
  //    current step emitted step_idx = +5.0 on a ±1 CV port).
  slewSwitch: 'CV switcher with sequential channel selection; covered by slewswitch.test.ts (real worklet: advance/reset/pendulum/random/EOC/step_idx)',

  // ── MI ports: marbles — a sequencer-like state machine whose outputs
  //    depend on prior state + multi-second probability distributions.
  //    Tests like "gate1 → out0" can't trigger a perturbation in 1.5s.
  //    Covered by its dedicated specs.
  marbles:  'probabilistic t-loop with multi-second distributions; covered by marbles-related specs',

  // ── wavesculpt — multi-voice (4 voices) wavetable cluster
  //    instrument. Driver picks gate1+voice1 output; gate2-4 and the
  //    morph2-4/pos_x/pos_y/scale knobs control OTHER voices that
  //    don't reach the chosen output. Covered by wavesculpt-related
  //    specs.
  wavesculpt: 'multi-voice cluster; non-voice1 ports target other voices not visible on L; covered by wavesculpt specs',

  // ── PR #471 land-now quarantine (subtle-CV-effect modules) ──
  //
  // These modules each have AT LEAST ONE declared input whose CV→audio/video
  // effect was too subtle to clear the universal behavioral delta threshold
  // within the test window when PR #471 quarantined them. The behavioral-
  // reconciliation leg drives this set down one module per PR — see the dated
  // CHANGELOG at docs/test-reconciliation/CHANGELOG.md. Each entry cites the
  // dedicated unit + spec coverage that DOES pin the module's behaviour, so a
  // quarantine is NOT a silent skip — it's a "covered elsewhere with stronger
  // signal" pointer + a concrete re-enable path. The `inputs-accept` dim in
  // per-module-per-port-inputs.spec.ts STILL pins wire-up for every port below.
  //
  // (adsr RE-ENABLED — behavioral-recon #3. adsr's decay/release CV
  //  scalers are now real-coverage passes via a BEHAVIORAL_PARAMS leverage boost
  //  — see BEHAVIORAL_PARAMS.adsr. Verified 3-4× locally.)

  // buggles — self-clocking random-CV source. The CV inputs modulate the woggle
  // STEP RATE / CHAOS, not the output amplitude. Because the observed `smooth`
  // output is itself a slow random walk, both the control + patched runs read
  // large baseline variance — the perturbation is hidden in BUGGLES's own noise
  // floor across the 1.5s window. (Measured behavioral-recon #3.)
  buggles: 'self-noise class: the observed `smooth` output is a slow random walk with a low RMS (~0.015) + high RELATIVE jitter, and the CV inputs modulate its STEP RATE / CHAOS, not its amplitude. external_clock gives a clean delta (Δμrms≈0.14), but clock_cv lands AT the 0.01 floor and chaos_cv reads a genuine ~0 delta (Δμrms≈0.004, Δrange≈0.017) in the 1.5s window — the rate/chaos change is buried in the walk\'s own noise. Re-enterable with a LONGER observation window (so the rate change accumulates) + a per-channel clock-output sink (the `clock` gate carries the rate change cleanly); covered by buggles.test.ts (DSP rate/chaos response) + buggles.spec.ts (E2E CV-driven rate sweep)',

  // backdraft — video feedback / motion-trail effect. The HDR
  // accumulation buffer needs many frames of input motion before
  // the trail differs MEASURABLY between control (steady ACIDWARP)
  // and patched (steady ACIDWARP + driven aux). Both runs show
  // similar variance because ACIDWARP itself dominates the trail
  // statistic. Same shape as the `bentbox` exemption above.
  // Covered by backdraft.test.ts (per-frame trail-buffer math) +
  // backdraft.spec.ts (E2E trail-persistence assertion).
  backdraft: 'animated-video VARIANCE-FLOOR class (cf. bentbox / b3ntb0x): the HDR feedback-trail `out` has a per-frame luma-variance baseline of ~7700 with a HUGE ±4000-6000 per-frame RANGE driven by the ACIDWARP context motion + trail accumulation. Across 3 video snapshots × 2 spawns the mean-of-3 standard error (±several thousand) SWAMPS every input\'s footprint — Δμvar runs 37→1750 and ΔRvar runs 2.7→4060 with NO correlation to which port is driven, so the variance metric can\'t attribute a delta to ANY input (the 22 ports all "passed" once but only on the animation\'s own noise). Whole-module exempt (same class as bentbox). Covered by backdraft.test.ts (per-frame trail-buffer math) + backdraft.spec.ts (E2E trail-persistence with a longer window + spawn-once-perturb pattern)',
  // GRAINS OF VISION — same animated-video VARIANCE-FLOOR class as backdraft /
  // bentbox / milkdrop: the granular scatter + feedback trails + reverb tail all
  // self-animate every frame (temporal grains read a moving history, the feedback
  // + reverb accumulators evolve), so the `out` (and `grains`) luma-variance
  // baseline has a large per-frame RANGE that swamps any single-input footprint in
  // the short 3-snapshot × 2-spawn window — the sweep can't attribute a delta to a
  // specific CV port. Whole-module exempt (same class as backdraft). Real coverage:
  // grainsOfVision.test.ts (grain window / hash / temporal-blend / feedback-UV /
  // reverb-accumulate / composite-mode CPU mirror) + the bespoke
  // grains-of-vision.spec.ts (real source→grains→OUT non-black + COMPOSITE distinct).
  grainsOfVision: 'animated-video variance-floor class (cf. backdraft/bentbox/milkdrop): granular scatter + feedback trails + reverb tail self-animate each frame, so the out/grains luma-variance range swamps every input footprint in the short window (no clean per-port delta). Whole-module exempt. Covered by grainsOfVision.test.ts + grains-of-vision.spec.ts',

  // FRAMETABLE — video wavetable oscillator (60-frame GPU ring → per-pixel
  // whole-frame SELECT). Same SwiftShader per-frame-WebGL→video-out-canvas timeout
  // class as freezeframe/chroma/fader/mappy: verifying a per-frame WebGL video
  // effect on the software renderer is too slow to land a clean per-port delta on
  // CI. Whole-module exempt. Real coverage: the pure inverse-CDF distribution +
  // freeze/save reducers in frametable-core.test.ts, the per-module-per-port emit
  // sweep (ACIDWARP→video_in), and the bespoke frametable.spec.ts (real source
  // chain → non-blank variance-probed output + FREEZE-holds-while-input-changes).
  frametable: VIDEO_SINK_SWIFTSHADER_NOTE,

  // VIDEOCUBE — the video isomorph of the audio CUBE: 3 60-frame GPU rings →
  // an occupancy-weighted trilinear combine. Same SwiftShader per-frame-WebGL→
  // video-out-canvas timeout class as frametable/freezeframe/chroma (3 rings +
  // a 24-fetch combine is HEAVIER on the software renderer, so even more so).
  // Whole-module exempt. Real coverage: the occupancy-combine + luma-reduction
  // CPU mirror in videocube-core.test.ts, the per-module-per-port emit sweep
  // (ACIDWARP→video_a), and the bespoke videocube.spec.ts (real 3-source chain →
  // non-blank variance-probed video_out + audible audio_out RMS).
  videocube: VIDEO_SINK_SWIFTSHADER_NOTE,


  // (treeohvox RE-ENABLED — behavioral-recon #4. The held-note driver
  //  (BEHAVIORAL_HELD_NOTE_DRIVER plays a constant C3 instead of the 60/64/67/72
  //  arpeggio) replaces the ±600-2800 Hz pitch-sequence centroid swing with a
  //  STABLE ~150 Hz baseline, against which gate_in (silent→sounding, Δμrms≈0.23),
  //  accent_in (Δμrms≈0.13) + waveform_cv (saw↔square, Δμrms≈0.03) are real-
  //  coverage passes (verified 3×). The 7 remaining filter/envelope/tune/pitch CV
  //  scalers are genuine subtle-303-CV ports, now per-port-exempt in
  //  BEHAVIORAL_SWEEP_EXEMPT with measured deltas + treeohvox-dsp.test.ts
  //  citations — NOT a held-note regression.)

  // mixmstrs — 8-channel stereo mixer. 127 drivable inputs (20 audio + 107 CV)
  // BLOW the per-test wall-clock at 2 spawns/input (foxy class), and each
  // per-channel CV scales ONE channel into the SUMMED masterL the sweep observes.
  // (Measured behavioral-recon #3: the read times out mid-run.)
  mixmstrs: 'heavy-fan-out + per-channel-on-summed-mix class: mixmstrs declares 127 drivable inputs (20 audio + 107 CV), so the sweep\'s 2-spawn-per-input loop = 254 spawns ≈ 42 min for ONE test — it BLOWS the per-test wall-clock budget (the read times out mid-run; same heavy-budget class as foxy/mandelbulb). On TOP of that, each ch{N}_{eq,comp,send,…}_cv scales ONE channel\'s contribution to the SUMMED masterL the sweep observes, so most single-channel CVs shift the summed RMS below the universal floor (the per-channel-on-mix class, cf. a per-band level scaler on a summed bus). Re-enterable only with BOTH a per-channel sink driver (observe the channel under test, not the sum) AND a way to test a SUBSET of representative ports under budget. Covered by mixmstrs.test.ts (per-channel gain/pan/comp-macro unit math) + the mixmstrs VRT baseline',

  // ── FOXY — SwoleVCO + RasterPainter heavy-mount chain. The module
  //    mounts 3 SwoleBlocks + 3 RasterPainters + WAVECEL worklet + 4-page
  //    card; on cold CI Linux each page navigation takes 15-30s. With 5
  //    drivable inputs × 2 spawns per input = 250s runtime >> 140s
  //    budget. All 5 inputs (pitch, fm, morph_cv, spread_cv, fold_cv) DO
  //    perturb out_l measurably — they just exceed the wall-clock budget.
  //    Covered by foxy.spec.ts which uses a single-spawn + settle pattern.
  foxy: 'heavy mount (SwoleBlocks + RasterPainters); 5 inputs × 2 spawns exceed 140s CI budget; covered by foxy.spec.ts',

  // ── VIDEO-SINK SwiftShader timeout class — cellshade / chromakey / outlines
  //    / edges. These VIDEO-domain processors route their observed output to
  //    the `video-out-canvas` sink. Every snapshot the SUT renders a per-frame
  //    WebGL pipeline (cel-shade / chroma-key / outline / Sobel pass) AND the
  //    sink read does a full-canvas readPixels — both ~10-30× slower under CI's
  //    SwiftShader SOFTWARE renderer than a real GPU, with the parallel workers
  //    contending a single GL pipeline. The per-input spawn→settle→frame-poll
  //    loop blows the per-test wall-clock budget REPRODUCIBLY on CI while
  //    PASSING on a real local GPU (the ci-swiftshader-video-e2e-timeouts
  //    class; cf. the foxy / mandelbulb heavy-mount exemptions above — same
  //    "exceeds the CI budget", NOT a per-port delta failure).
  //
  //    LOWER-WALL-TIME decision: SKIP these here (keeping the behavioral lane
  //    at its ~15-min baseline) rather than scaling the per-test timeout —
  //    the timeout-scaling leg pushed the lane to ~18-19 min, which the user
  //    decided against. The disabled/exempt count goes UP by these — that's
  //    the honest "reconcile = document-as-backlog" outcome, not fudged.
  //
  //    Real behavioral coverage for each lives in its VRT baseline + bespoke
  //    e2e spec (cellshade.spec.ts / keyer-functional.spec.ts + keying-core.test.ts for
  //    chromakey / outlines.spec.ts / edges.spec.ts), and per-module-per-port-inputs.spec.ts still pins each port's
  //    wire-up via the `inputs-accept` dim. Re-enable needs a real-GPU CI lane
  //    or a reduced-capture behavioral path. One shared note for all four:
  edges: VIDEO_SINK_SWIFTSHADER_NOTE,
  cellshade: VIDEO_SINK_SWIFTSHADER_NOTE,
  chromakey: VIDEO_SINK_SWIFTSHADER_NOTE,
  outlines: VIDEO_SINK_SWIFTSHADER_NOTE,
  // POSTERBOX (retro palette-crush, 2026-07-11): the same per-frame-WebGL →
  // video-out-canvas class as cellshade above. Real behavioral coverage lives
  // in posterbox.test.ts (the CPU mirror of the shader) + the theory-derived
  // e2e/tests/posterbox-functional.spec.ts (readPixels probes: continuity
  // anchors, hue-order, dither checker, mix sweep) + the VRT baselines.
  posterbox: VIDEO_SINK_SWIFTSHADER_NOTE,
  // ── VIDEO-SINK SwiftShader timeout class (2026-07-18 batch, task #188):
  //    chroma / fader / feedback / freezeframe / mappy — the SAME per-frame-WebGL
  //    → video-out-canvas processor class as cellshade/chromakey/outlines/edges/
  //    posterbox above. On main run 29636629277 they TIMED OUT (fader/feedback
  //    hard, chroma timeout→retry-then-6/7-delta, freezeframe/mappy flaked to a
  //    retry timeout) under CI's SwiftShader SOFTWARE renderer while up to 24
  //    parallel behavioral browsers contend a single GL pipeline (each
  //    SwiftShader browser ≈5.5 CPU-cores) — the per-input spawn→settle→frame-poll
  //    loop blows the `drivableInputs.length*22000+30000`ms budget. They PASS on a
  //    real local GPU (the ci-swiftshader-video-e2e-timeouts class; NOT a per-port
  //    delta failure). Skipping them here REDUCES the lane's CI wall-time. Real
  //    behavioral coverage lives in each module's VRT + bespoke e2e spec, and
  //    per-module-per-port-inputs.spec.ts still pins each port's wire-up via inputs-accept.
  //    RE-ENABLE: a real-GPU CI lane or a reduced-capture behavioral path.
  chroma: VIDEO_SINK_SWIFTSHADER_NOTE,
  fader: VIDEO_SINK_SWIFTSHADER_NOTE,
  edgefader: VIDEO_SINK_SWIFTSHADER_NOTE,
  feedback: VIDEO_SINK_SWIFTSHADER_NOTE,
  freezeframe: VIDEO_SINK_SWIFTSHADER_NOTE,
  mappy: VIDEO_SINK_SWIFTSHADER_NOTE,

  // ── VIDEO-SINK follow-up (2026-07-18, task #188): the rotating video tail is
  //    broader than any one run reveals — the behavioral run on PR #1096
  //    (run 29647252153, shard 3) surfaced two MORE video-domain modules that
  //    weren't in the run originally scoped. Both are video-out-canvas processors,
  //    but note they failed by DIFFERENT modes (verified from that shard's log):
  //
  //    lumakey — a genuine Class-A CONTENTION TIMEOUT: it timed out at 140s on
  //    the first attempt then PASSED on retry (flaky), and every one of its 5
  //    inputs (bg/fg/invert/softness/threshold) clears the delta with healthy
  //    margin (Δμvar 14–2330) when it completes → pure SwiftShader contention,
  //    exactly the chroma/fader class. Shared timeout note.
  lumakey: VIDEO_SINK_SWIFTSHADER_NOTE,
  //
  //    mirrorpool — did NOT time out; it completed and DETERMINISTICALLY failed
  //    the DELTA check on `rain_cv` (Δμvar 1.6–2.7 against mirrorpool's ~1428
  //    animated-pool variance floor, nb Δ=0.0000) — the SAME video-variance-metric
  //    class as its existing per-port exempts wind_dir_cv/wind_speed_cv/cam_z_cv/
  //    pos_z_cv (rain adds droplet energy the coarse global-variance metric can't
  //    resolve against the animated surface). It's whole-module-exempted here
  //    (rather than adding yet another per-port entry) because (a) it's a
  //    video-out-canvas module and therefore ALSO subject to the same rotating
  //    SwiftShader contention timeout as the group above, and (b) the video-
  //    variance tail is broader than one run shows (this is the 5th mirrorpool CV
  //    to fall sub-threshold) — per-port would be whack-a-mole. Its 4 pre-existing
  //    per-port mirrorpool.* sweep entries are now SHADOWED by this whole-module
  //    skip (harmless — no orphaned-key guard; they'd correctly re-apply if the
  //    module re-enters on module re-enable). Real coverage: mirrorpool-core.test.ts
  //    (swellField/cameraBasis math) + mirrorpool-composite.spec.ts + VRT.
  //    RE-ENABLE (whole class): a real-GPU CI lane or the shape-sensitive /
  //    per-port-calibrated video metric in the RATCHET TODO.
  mirrorpool: 'video-out-canvas animated pool: on PR #1096 (run 29647252153, shard 3) it did not time out but DETERMINISTICALLY failed the delta on rain_cv (Δμvar 1.6–2.7 vs the ~1428 animated-pool variance floor, nb Δ=0.0000) — the same video-variance-metric class as its per-port wind_dir/wind_speed exempts (now shadowed by this whole-module skip; the cam_z/pos_z rows were deleted 2026-08-10 as DEAD keys — that camera basis no longer exists); whole-module because it is ALSO subject to the group\'s rotating SwiftShader contention timeout and the video-variance tail is broader than one run shows. Covered by mirrorpool-core.test.ts (swellField/cameraBasis) + mirrorpool-composite.spec.ts + VRT. RE-ENABLE via a real-GPU CI lane or the shape-sensitive/calibrated video metric (RATCHET TODO).',

  // ── MOOG System 55/35 routing / mixer / utility modules (batch-2 +
  //    batch-5). These are PURE gain / patch-bay / format-converter /
  //    trigger-delay modules: their observed output is a passive function
  //    of an UPSTREAM audio/trigger SOURCE that the behavioral driver does
  //    not supply on the channels the universal sink observes. With no
  //    upstream signal the CONTROL and PATCHED runs both read the SAME idle
  //    value (silent C=P=0.000, or the constant idle CV C=P=0.500 the
  //    sequencer rows hold before the first clock-advanced step), so the
  //    delta can NEVER cross the threshold → they fail 100% of runs. The
  //    `inputs-accept` dim in per-module-per-port-inputs.spec.ts STILL pins wire-up
  //    for every port, and each module's own unit test pins its routing /
  //    conversion / gain math directly (where the upstream source IS
  //    supplied). Same intrinsic-no-observable-delta class as the
  //    audioOut / videoOut passthrough sinks above.
  //
  // (moog984 RE-ENABLED — behavioral-recon #1. It was NOT actually a
  //  "no-upstream-source" case: out1 = Σ in_i × m_i1 and ALL 16 cross-points
  //  default to 0, so the matrix is silent until a cross-point is dialled in —
  //  the IDENTICAL passive-mixer-with-default-0-levels class as attenumix /
  //  videoMixer, which are NOT exempt because they carry a
  //  BEHAVIORAL_PARAMS boost opening their gating knobs. Opening column-1
  //  cross-points (m11=m21=m31=m41=1, see BEHAVIORAL_PARAMS.moog984) lets the
  //  noise source on ANY of in1..in4 reach the observed out1 → all 4 inputs are
  //  real-coverage passes. Verified 3× locally.)
  //
  // (moog993 RE-ENABLED — behavioral-recon #2. NOT a "no-upstream-source"
  //  case: the default `route1=1` makes `trig_from1 → trig_out1` a UNITY
  //  passthrough (the observed first output is trig_out1, gate), so the 4-Hz
  //  gate-train source on trig_from1 reaches trig_out1 → a clean silent-vs-
  //  gated delta. trig_from2 / env_in1 / env_in2 are per-port-exempt in
  //  BEHAVIORAL_SWEEP_EXEMPT — route1 ignores source 2, and the env CVs feed
  //  the SEPARATE env_out* CV outputs the gate-typed observed trig_out1 can't
  //  see. Verified 3× locally.)
  //
  // (moog961 RE-ENABLED — behavioral-recon #2. NOT a "no-upstream-source"
  //  case: the observed first output v_out1 = `s_in held high OR audio→trigger
  //  rising-edge` (trigger-convert-dsp.ts). The 4-Hz gate-train source on s_in
  //  reaches v_out1 (format passthrough) against a clean SILENT control → a
  //  real-coverage pass (Δμrms≈0.72). BEHAVIORAL_PARAMS pins sensitivity high
  //  so the noise *context* on audio_in can't muddy the s_in control.
  //  audio_in / v_in_a / v_in_b are per-port-exempt; see BEHAVIORAL_SWEEP_EXEMPT
  //  for why. Verified 3× locally.)
  //
  // (moog911a RE-ENABLED — behavioral-recon #5. The diagnosis from #4 held:
  //  out1 is a ~1 ms ONE-SHOT pulse (TRIGGER_DELAY_PULSE_S), so the RMS-over-
  //  windows metric needs every 50 ms scope window to hold ≥1 pulse → the trig
  //  source must fire FASTER than 20 Hz, which the harness's bpm-300-capped 4-Hz
  //  SEQUENCER can't do (a C=P=0.000 boundary race). The concrete re-enable path
  //  that #4 pinned is now IMPLEMENTED: a per-port TEST source (an LFO SQUARE,
  //  shape=2 + depth=1 → ±2 swing crossing the 0.5 gate threshold, rate=50 Hz —
  //  see BEHAVIORAL_PORT_TEST_SOURCE) fires a rising edge every 20 ms, and a
  //  per-port SUT param override pins BOTH delays to the 2 ms minimum (see
  //  BEHAVIORAL_PORT_PARAMS) so each edge's out1 pulse fires before the next edge
  //  re-arms the countdown. out1 then reads ~0.14-0.22 RMS against a SILENT
  //  control (trig1 unpatched → out1 = 0) — a dense, deterministic silent-vs-
  //  pulsing delta. trig1 is a real-coverage pass; trig2 → out2 only (the first-
  //  output sink can't see out2 in OFF mode) → per-port exempt in
  //  BEHAVIORAL_SWEEP_EXEMPT. OFF/PARALLEL/SERIES coupling + the trig→out delay
  //  remain pinned deterministically by moog911a.test.ts. Verified 3× locally.)
  // moog960 — sequential CONTROLLER (analog step sequencer). It AUTO-RUNS on
  // spawn (startTransport() — like the repo `sequencer`) at the internal rate
  // (2 Hz), sweeping its 8 columns; but ALL 24 step pots default to 0.5 and the
  // ranges to ×1, so every column emits the SAME 0.5 on the observed row1 CV —
  // a CONSTANT 0.5 in BOTH the control AND patched runs regardless of which
  // transport input (clock/start/stop) is driven. Opening differing pots would
  // make row1 sweep, but then the FREE-RUNNING control already sweeps too, so a
  // 4-Hz clock/start/stop gate only RE-PHASES that same sweep — a subtle
  // variance/timing shift that straddles the universal RMS-over-windows
  // threshold (a subtle sequencer-state shift, not a clean silent-vs-sounding delta).
  // Deterministic per-step CV, range scaling, and
  // mode (SKIP/STOP) logic is pinned by moog960.test.ts (Seq960Stepper) +
  // seq960-dsp.test.ts. (Re-enterable once the harness supports a held-CV /
  // per-column-distinct-pots driver that makes the clock advance observable.)
  // (moog960 RE-ENABLED — behavioral-recon #4. NOT actually a "constant 0.5 /
  //  only re-phases" case once the row-1 step pots are made DISTINCT: with
  //  r1s1..r1s8 spanning a full 0→1 ramp (BEHAVIORAL_PARAMS.moog960) the
  //  free-running CONTROL sweeps row1 across all 8 columns at the internal 2-Hz
  //  rate, so the observed row1 CV's per-snapshot RMS VARIES across the 5-snapshot
  //  window (the staircase mean moves column-to-column). Driving the TRANSPORT
  //  gates then changes that sweep observably:
  //    • stop  → the 4-Hz stop train HALTS the transport on the first edge, so
  //      patched row1 FREEZES at one column (near-constant CV → rms.range≈0)
  //      while the control keeps sweeping (rms.range wide) — a clean range delta.
  //    • start → the 4-Hz start train RE-ZEROES to column 0 every 250 ms, pinning
  //      patched row1 near r1s1=0 vs the control's full sweep — a mean+range delta.
  //    • clock → connecting `clock` switches moog960 to EXTERNAL-clock mode
  //      (isClockConnected()), advancing one column per 4-Hz edge instead of the
  //      internal 2-Hz rate — a faster sweep with a wider per-window RMS range.
  //  All three clear the universal floor with margin; verified 3× locally. Per-
  //  step/range/mode logic still pinned by moog960.test.ts + seq960-dsp.test.ts.)

  // ── MANDELBULB — heavy ray-marched 3D fractal video source. Each frame
  //    is a full GPU ray-march; the behavioral sweep's 2-spawn × per-input
  //    iteration (11 drivable CV inputs × 2 spawns × multi-second settle)
  //    consistently exceeds the per-test wall-clock budget on cold CI Linux
  //    (the test times out at 162s in BOTH recent failing runs — NOT a
  //    delta failure on any single port). Same heavy-mount-exceeds-budget
  //    class as the `foxy` exemption above. Covered by mandelbulb-related
  //    VRT/specs which screenshot the fractal at distinct parameter values.
  mandelbulb: 'heavy ray-marched 3D fractal; 2-spawn × per-input sweep exceeds the 162s CI test budget (times out, not a per-port delta failure — same class as foxy); covered by mandelbulb VRT/specs',

  // ── vfpgaRunner — HOST module whose def declares the FULL I/O SUPERSET (4
  //    video in / 4 CV / 4 gate), but the LOADED VFPGA selects which subset is
  //    ACTIVE. The only bundled VFPGA (smpte-bars) is a pure GENERATOR: it uses
  //    cv1 (a SHIFT role that only rotates the bar columns) and ZERO video/gate
  //    inputs — so 11 of the 12 superset ports are CORRECTLY inert for this spec
  //    (they're activated by FUTURE VFPGAs in later waves), and cv1's bar-column
  //    rotation moves Δμvar≈0.6 (below the universal variance floor) at the
  //    sampled-frame statistic. The behavioral "every input perturbs the output"
  //    invariant is fundamentally wrong for a manifest-host whose ACTIVE inputs
  //    are per-loaded-spec; this is a HOST-SUPERSET exemption, not a regression.
  //    Per-spec input→effect coverage lives in vfpga-runner.spec.ts (smpte-bars
  //    renders to OUTPUT) + the spec-validation + snapshot unit tests; each
  //    port's wire-up is still pinned by per-module-per-port-inputs.spec.ts inputs-accept.
  vfpgaRunner: 'manifest-HOST superset class: the def declares the full I/O superset (vin1-4/cv1-4/g1-4) but the loaded VFPGA selects the active subset — the only bundled spec (smpte-bars) is a pure generator using just cv1 (SHIFT, Δμvar≈0.6 below floor) + 0 video/gate, so 11/12 superset ports are correctly inert for it. Covered by vfpga-runner.spec.ts (smpte-bars → OUTPUT) + spec-validation/snapshot unit tests; inputs-accept still pins each port wire-up.',

  // ── COARSE-METRIC subtle-CV percussion / VCO voices (2026-07-18 batch, task
  //    #188): kickdrum / tomtom / tidyVco. Each is a WORKING voice (the DSP
  //    consumes every CV — pinned deterministically by the unit tests cited
  //    below) whose SECONDARY CV inputs (EQ/level/tension/glue/click-shape trims;
  //    envelope-shape + attack scalers; accent/tune) produce a real but TINY
  //    perturbation (Δμrms 0.002–0.008) that sits INSIDE the coarse window-
  //    averaged RMS/zc/centroid metric's ~0.01 jitter floor against the module's
  //    dominant strike transient / oscillator fundamental. The crucial property:
  //    the sub-threshold port SET is NON-DETERMINISTIC — across the two attempts
  //    on main run 29636629277 the failing ports were DISJOINT (kickdrum 25↔26/29
  //    pass, zero-overlap fail sets; tidyVco 26↔23/27, zero-overlap; tomtom
  //    10↔10/11, a different single port each attempt), and tomtom's PASSING
  //    ports span Δμrms 0.001–0.011 (broadly at the floor). So the true marginal
  //    POPULATION is larger than any one run reveals and a per-port exempt would
  //    be perpetual whack-a-mole → whole-module (the subtle-CV-effect class, cf.
  //    the buggles quarantine above). NOT product bugs (CV wired + consumed),
  //    NOT contention. RE-ENABLE path = the calibrated metric in the RATCHET TODO
  //    (a per-transient PEAK / spectral metric for percussion + per-port
  //    thresholds sized to each port's measured jitter floor), which would re-
  //    admit these ports with real signal instead of growing the list.
  //    (Contrast moog911.t1_cv, per-port in BEHAVIORAL_SWEEP_EXEMPT: an ISOLATED
  //    marginal port whose siblings gate/t2_cv/t3_cv pass with real margin.)
  kickdrum: 'working layered-kick voice whose secondary CV trims (body/sub/click EQ+level, tension, glue, drive, attack, accent, pitch-amt) perturb the output only Δμrms 0.002–0.008 — inside the coarse RMS/zc/centroid metric floor against the dominant kick transient; the sub-threshold port SET is non-deterministic (25↔26/29 pass with DISJOINT failing ports across the two attempts on run 29636629277), so per-port would be whack-a-mole → whole-module (subtle-CV-effect class, cf. buggles). CV is wired + consumed; DSP pinned by kickdrum-dsp.test.ts + kickdrum.test.ts, per-model audio by kickdrum.spec.ts + the kickdrum ART profile. RE-ENABLE via the RATCHET-TODO per-transient / calibrated metric.',
  tomtom: 'working tom voice whose secondary CV (accent, tune, and broadly its trims — even PASSING ports span Δμrms 0.001–0.011 at the floor) perturb the output sub-threshold on the coarse metric against the strike transient; the failing port ROTATED between accent_in and tune_cv across the two attempts on run 29636629277 (10/11 each) → whole-module (subtle-CV-effect class), not per-port. CV wired + consumed; DSP pinned by tomtom-dsp.test.ts (+ tomtom-dsp.sonic-range.test.ts) + tomtom.test.ts + tomtom.spec.ts + the tomtom ART profile. RE-ENABLE via the RATCHET-TODO per-transient / calibrated metric.',
  tidyVco: 'working VCO voice whose envelope-shape + attack CV scalers (atk/fatk/env/shape1/shape2 …) perturb the output only Δμrms 0.002–0.008 — inside the coarse metric floor against the oscillator fundamental; the sub-threshold port SET is non-deterministic (26↔23/27 pass with DISJOINT failing ports across the two attempts on run 29636629277), so per-port would be whack-a-mole → whole-module (subtle-CV-effect class). CV wired + consumed; DSP pinned by tidy-vco-dsp.test.ts (+ tidy-vco-dsp.sonic-range.test.ts) + tidy-vco.test.ts + tidy-vco.spec.ts + the tidy-vco ART profile. RE-ENABLE via the RATCHET-TODO per-transient / calibrated metric.',
};

// ────────── Reconciliation law: every exemption is BACKLOG ──────────
//
// EVERY entry in BEHAVIORAL_MODULE_EXEMPT (and every per-port entry in
// BEHAVIORAL_SWEEP_EXEMPT) is reconciliation BACKLOG. There is NO permanent
// "intentional / correct-by-design" exempt bucket — the old reconcilable-vs-
// intentional split (a separate BEHAVIORAL_RECONCILABLE_EXEMPT map the counter
// read to report a smaller "fixable" number) was RETIRED, because lumping
// architecture-gated skips into a "this is fine forever" pile let the disabled
// count plateau instead of trending to 0.
//
// An entry leaves the backlog ONLY one of two ways:
//   • RE-ENABLED — driven in a context where the port genuinely affects the
//     observed output (provide the base signal, then perturb; use a metric that
//     fits the output shape — held-note/cent for pitch voices, per-transient
//     PEAK for one-shot pulses, per-channel sink for summed mixers), re-enabled
//     with a healthy ≥3× floor margin and flake-checked 3×. It then drops out of
//     BEHAVIORAL_MODULE_EXEMPT entirely.
//   • DELETED — if the port can NEVER affect output under any patching (a pure
//     terminal sink, a passthrough whose output equals its input by
//     construction), DELETE its auto-enrolled assertion with a one-line
//     rationale rather than parking it as exempt.
//
// Each remaining entry's note is therefore a CONCRETE re-enable path (or a
// delete rationale), not a "permanently exempt" justification. The harder cases
// (animated-video variance floors, heavy-mount wall-clock, MI multi-second state
// machines) need new harness capability (longer/spawn-once windows, per-channel
// sinks, a subset-under-budget runner) — that capability IS the backlog work,
// the entries are not waived.

// ────────── Per-module behavioral PARAMS override ──────────
//
// Some modules' default knob values gate inputs to no-ops — e.g.
// analogVco's fmAmount=0 means the `fm` audio input has zero effect.
// The default _drivers.ts params are tuned for "clean output for the
// per-module output-alive smoke", which is the OPPOSITE of what we
// want for behavioral input testing.
//
// This map BOOSTS modulation depths so the inputs perturb the output.
// Entries are layered ON TOP of driverFor(mod).params (override-merge).
// Only modules whose default params gate inputs need an entry.
//
// Each entry must:
//   * cite which inputs each knob unlocks (so the reason is auditable)
//   * NOT push knobs into clipping / NaN territory (test stability)
const BEHAVIORAL_PARAMS: Record<string, Record<string, number>> = {
  // Keep Ridgeline at steady gain across the context sequencer's rests.
  // Otherwise the gate's RMS swing masks the change between nearby slices.
  ridgeline: { base_vol: 1, release: 1 },
  // adsr (re-enabled, behavioral-recon #3): the `decay` + `release` CV scalers
  // are the two drivable shape inputs (gate is the dominant silent→~0.8 pass;
  // attack/sustain/retrig are per-port-exempt). At the DEFAULT decay=0.1 /
  // release=0.3 with the HIGH default sustain=0.7 the decay barely drops the
  // level (1→0.7), so a BUGGLES ±1V CV on decay/release only nudged the
  // per-snapshot RMS by ~1.05-1.65× the floor across a 3× check → near-threshold.
  // The fix MAXIMISES each scaler's leverage on the observed env RMS:
  //   • sustain=0.2 makes the DECAY phase a big 1→0.2 excursion, and decay=0.1 s ≈
  //     the 4-Hz context gate's 125 ms on-window — so within that window the level
  //     depends STEEPLY on the decay time, and the log-scaled CV (knob ×
  //     100^(cv/2)) sweeps the decay constant across two decades → the env
  //     amplitude at any fixed scope phase swings widely (Δrange≈0.20-0.29 RMS).
  //   • release=0.2 s > the 125 ms gate-off window so the release tail is CUT
  //     (sampled mid-fall) → the CV changes how much tail survives each off-window.
  //     The RELEASE test ALSO carries a per-port BEHAVIORAL_PORT_PARAMS override
  //     (sustain:0.6) so the tail starts TALLER; see
  //     BEHAVIORAL_PORT_PARAMS['adsr.release'].
  // All values stay inside the params' native ranges (decay/release 0.001-10 s,
  // sustain 0-1).
  //
  // ⚠ The "Δμrms≈0.033-0.054, verified 4×" claim that used to sit here was a
  // small sample of a distribution that actually spans 0.001-0.098 (measured
  // over ~35 main runs). `release` no longer relies on it — it is driven by a
  // deterministic −1 V source (BEHAVIORAL_PORT_TEST_SOURCE['adsr.release']).
  // `decay` still rides the generic BUGGLES walk; it clears mainly on the RMS
  // RANGE metric (Δr 0.08-0.24 vs a 0.02 floor, i.e. 4-12×) rather than on the
  // mean, which is why it has not flaked — but it is the same class, and the
  // same remedy applies if it ever does.
  adsr: { decay: 0.1, release: 0.2, sustain: 0.2 },
  // analogVco: fmAmount/pmAmount = 0 by default → fm/pm audio inputs
  // produce no audible change. Boost both to 0.5 so both audio inputs
  // AND their CV scalers (fmAmount/pmAmount inputs) perturb the sine.
  analogVco: { fmAmount: 0.5, pmAmount: 0.5 },
  // wavetableVco: same shape as analogVco (fmAmount/pmAmount gating).
  wavetableVco: { fmAmount: 0.5, pmAmount: 0.5, wavePos: 0.5 },
  // swolevco: timbre/symmetry/fold/ratio default tuned for clean; boost.
  swolevco: { timbre: 0.5, symmetry: 0.5, fold: 0.4, ratio: 0.3 },
  // Analyse every frame and follow at once, or the picture hops between two analyses and
  // is still easing in when a slow machine captures it.
  warrensvisions: { visionsSlice: 1, visionsSlew: 0.02 },
  // moog921Vco: the sync input is gated by the 3-way `sync` switch (default 0
  // = off), and lin_fm by `linFmAmount` (default 0). Put sync in HARD (+1) and
  // open linear-FM depth so those inputs can actually perturb the sine output.
  // (Verified locally: this makes both `sync` and `lin_fm` real-coverage passes.)
  moog921Vco: { sync: 1, linFmAmount: 0.6 },
  // moog921b: same gating shape as the 921 VCO. The dc_mod / ac_mod linear-FM
  // inputs are gated by `modAmount` (default 0 → no FM), and the `sync` input by
  // the 3-way `syncMode` switch (default 0 = off). Open modAmount + put syncMode
  // in HARD (+1) so all three audio-typed modulation inputs actually perturb the
  // observed sine output. (Verified locally: makes dc_mod / ac_mod / sync real-
  // coverage passes; width_bus is exempt — it shapes the rect/saw, not the sine.)
  moog921b: { modAmount: 0.7, syncMode: 1 },
  // moog961: S/V-trigger format converter. The observed v_out1 = `s_in held
  // high OR audio→trigger rising-edge` (trigger-convert-dsp.ts). moog961 is a
  // `utilities`-category module, so buildContextEdges feeds NOISE (level 0.4)
  // into the non-test audio input (audio_in) in BOTH the control + patched
  // runs — at the default sensitivity=0.5 that context noise would cross the
  // detector and pulse v_out1 in the CONTROL too, muddying the s_in test. Pin
  // sensitivity HIGH (0.95) so the level-0.4 context noise stays BELOW the
  // detector (its rectified peaks rarely reach 0.95) → the s_in control reads a
  // clean SILENT 0.000 and the gate-train-driven v_out1 is the only variable
  // (s_in is a real-coverage pass with Δμrms≈0.72, ~70× the floor). The
  // column-A/B V inputs (and audio_in itself) are per-port-exempt; see
  // BEHAVIORAL_SWEEP_EXEMPT for why.
  moog961: { sensitivity: 0.95 },
  // moog960 (re-enabled, behavioral-recon #4): analog step-sequencer. The whole
  // re-enable hinges on making the observed row1 CV ACTUALLY SWEEP — at the
  // default r1s*=0.5 every column emits 0.5 so row1 is a constant 0.5 (C=P). Make
  // the 8 row-1 step pots a DISTINCT 0→1 ramp (r1s1=0 … r1s8=1) so the free-
  // running CONTROL sweeps row1 across the full 0..1 span column-to-column → the
  // observed row1's per-snapshot RMS varies across the 5-snapshot window. Against
  // that sweeping baseline the transport gates produce a clean delta (stop freezes
  // the sweep, start re-zeroes it, clock re-rates it — see the module-exempt note).
  // range1 stays 0 (×1) so the CV spans the project's standard 0..1 unipolar span
  // (no clipping); rate stays at the default 2 Hz. Per-column DSP pinned by
  // moog960.test.ts.
  moog960: {
    r1s1: 0.0, r1s2: 0.14, r1s3: 0.29, r1s4: 0.43,
    r1s5: 0.57, r1s6: 0.71, r1s7: 0.86, r1s8: 1.0,
  },
  // resofilter: the RESONANCE knob is the gating knob for `reso_cv`. The param
  // is linear 0..1 and `cvScale: linear` gives ±1 V a ±0.5 excursion, so at the
  // shipped default 0.3 a full +1 V CV only reaches r=0.8 → damping k = 2−2r =
  // 0.4, i.e. Q ≈ 2.5 on a filter fed BROADBAND NOISE: the resonant peak is a
  // small fraction of the total passband energy and the output level barely
  // moves. Pinning the knob at 0.45 puts +1 V at r=0.95 → k = 0.1, Q ≈ 10 —
  // still INSIDE the declared range (no clamp; 0.5 would pin it exactly at the
  // 1.0 ceiling and test the clamp instead of the CV path) and the peak now
  // dominates the output.
  //   MEASURED (5 control + 5 patched spawns each, local, deterministic +1 V
  //   source — see BEHAVIORAL_PORT_TEST_SOURCE['resofilter.reso_cv']):
  //     knob 0.30  Δμrms 0.0434  worst control↔patched pair 0.0388 =  3.9× floor
  //     knob 0.45  Δμrms 0.1214  worst control↔patched pair 0.1063 = 10.6× floor
  //   The knob is what buys the 2.7× margin improvement; the deterministic
  //   source is what makes there BE a margin (BUGGLES gives Δμrms 0.0019).
  // The other two ports are unharmed by the bump and slightly better off —
  // measured 5×5 at knob 0.45 vs the default: `audio` (silent control) keeps 6
  // deciding metrics at 2.2-18.9× floor, `cutoff_cv` goes 5 → 6 metrics
  // (rmsRange 3.5×, crestRange 6.3×, zcMean 2.9×, zcRange 9.2×, centMean 3.1×,
  // centRange 7.8×). Neither needs a BEHAVIORAL_DECIDING_METRICS entry.
  resofilter: { resonance: 0.45 },
  // macrooscillator: harmonics/timbre/morph default tuned for clean; boost.
  macrooscillator: { harmonics: 0.5, timbre: 0.5, morph: 0.5, level: 0.8 },
  // vca: default base=0 means the VCA is silent until CV opens it.
  // Set base=1 (unity gain) so the audio input passes through at full
  // gain with no CV — then driving the CV input MODULATES that gain
  // (audible RMS shift). cvAmount stays at default 1.
  vca: { base: 1 },
  // stereovca: out = in * (strength + offset) * level. With offset=0 +
  // unconnected strength, output is silent. offset=1 means unconnected
  // strength still passes at unity, then strength_l/strength_r CV
  // modulates the gain.
  stereovca: { offset: 1, level: 0.8 },
  // attenumix: each channel attenuator (att1-att4) defaults to 0; mix
  // sums every channel post-attenuator. Set all four to ~0.5 so audio
  // inputs reach the mix bus and CV inputs (which sum onto att*) can
  // perturb the mix.
  attenumix: { att1: 0.5, att2: 0.5, att3: 0.5, att4: 0.5, master: 1 },
  // moog984: 4×4 cross-point matrix mixer. out_j = Σ_i in_i × m_ij; ALL 16
  // cross-points (m11..m44) default to 0 so the matrix is silent until a
  // connection is dialled in — the SAME default-0-levels passive-mixer class as
  // attenumix. The behavioral sweep observes out1 (first audio output),
  // so open COLUMN 1 (m11/m21/m31/m41 = 1) — then driving ANY of in1..in4 with
  // the noise source reaches out1 and perturbs it (the context-noise on the
  // other channels is the SAME in both control + patched, so the test input is
  // the only variable). The remaining columns stay at 0; out2..out4 aren't
  // observed by the sweep. Per-cross-point gain math is pinned by moog984.test.ts.
  moog984: { m11: 1, m21: 1, m31: 1, m41: 1 },
  // videoMixer: amount2-4 default to 0 (channel 1 only by default).
  // Open all four so each video input + amount CV perturbs the mix.
  videoMixer: { amount1: 0.4, amount2: 0.4, amount3: 0.4, amount4: 0.4 },
  // 4plexvid: same pattern as videoMixer.
  '4plexvid': { amount1: 0.4, amount2: 0.4, amount3: 0.4, amount4: 0.4 },
  // analogLogicMaths: attA/attB default to 1 (max). CV displacements
  // get clipped to [-1,1]. Pull them down to 0.5 so the cv inputs
  // have headroom to perturb upward.
  analogLogicMaths: { attA: 0.5, attB: 0.5 },
  // TOM DRUM — a percussive decaying voice: the scope's 43 ms windows land at
  // random phases of the 250 ms strike cycle, so at SHIPPING defaults the
  // control's own jitter is huge (the 7 st bend chirps every attack → zc/cent
  // range ±17/±25; breath+overtone widen it further) and buries small CV
  // perturbations. Pin the control to a QUIET, stable baseline: bend_amt=0
  // (stable pitch → control cent range ±6-10 Hz, measured 10×), bend_time=300
  // (a CV-driven bend stays audible across the whole strike cycle),
  // tone/noise=0.2 floors (gives accent's brighten-on-hard-strike macro
  // existing layers to lift), drive=0 (no tanh compression of level deltas),
  // decay=1200 (the voice rings between the 4 Hz driver strikes). All values
  // inside the params' native ranges.
  tomtom: { bend_amt: 0, bend_time: 300, tone: 0.2, noise: 0.2, drive: 0, decay: 1200 },
  // CLAP — a percussive noise voice: the scope's 43 ms windows land at random
  // phases of the 250 ms strike cycle, so at SHIPPING defaults the control's
  // own window jitter is huge (band-passed noise bursts + a 150 ms tail that
  // is DEAD in half the windows) and buries small CV perturbations. Pin the
  // control to a QUIET, stable baseline: width=0.15 (narrow → tonal, stable
  // zc/centroid), color=0 + drive=0 (no extra spectral churn / tanh
  // compression of level deltas), tail=700 (the room rings between the 4 Hz
  // driver strikes → every window carries signal), snap=0.4 (room-dominant
  // for a smooth control, burst still present so spread_cv stays audible).
  // All values inside the params' native ranges.
  clap: { width: 0.15, color: 0, drive: 0, tail: 700, snap: 0.4 },
  // TIDY VCO: pin the observability corners the SHIPPING defaults hide.
  // shape1/shape2=1 + pw=0.25 put both oscillators on their PULSE leg so
  // pwm_cv audibly moves the duty (at the default shape=0 both oscs are
  // SAWS and pw is a no-op — the one dead-CV case by design); drive=0
  // gives drive_cv its full 0→1 swing (the knob is loudness-compensated,
  // so the delta shows in crest/centroid, not rms); cutoff=5000 opens the
  // ladder so waveshape deltas reach the analyser; width=0 + detune=0 +
  // sub=0 kill the stereo/unison/sub churn that pads window variance. FOLD
  // is left at 0 module-wide (a bit-exact bypass — folding here would dilute
  // the weak pitch/cutoff_cv centroid deltas with the folder's harmonic
  // thicket); fold_cv is still observable from 0 (its LFO drives the folder
  // 0→engaged), and sym_cv — which is a NO-OP unless FOLD is up — gets a
  // per-port fold=0.5 override below. All values inside native ranges.
  tidyVco: { shape1: 1, shape2: 1, pw: 0.25, drive: 0, cutoff: 5000, res: 0.3, width: 0, detune: 0, sub: 0 },
};

// ────────── Per-port behavioral exemptions ──────────
// Format: `<moduleType>.<portId>` → reason.
//
// These ports DECLARE themselves + accept a wire (proven by the
// `inputs-accept` dim), but driving them with a generic CV/gate/audio
// source can't perturb the SUT's output in a way the universal sink
// observes within the test window.
//
// Each entry must cite the dedicated test that DOES cover the port's
// downstream effect — otherwise we're hiding a coverage gap.
const BEHAVIORAL_SWEEP_EXEMPT: Record<string, string> = {
  // ── LUSHGARDEN scene-geometry CV inputs (rate / horizon / view). The
  //    garden is a stochastic scene (random spawn positions/depths at ~2/s):
  //    the mono output's luma-variance fingerprint carries a ±300-std
  //    per-snapshot spread from the random bed itself, and the control vs
  //    patched phases compare two DIFFERENT random beds — so these three
  //    CVs' real but geometry-shaped effects land near the noise floor:
  //      • view  — pure horizontal parallax TRANSLATION; frame-variance is
  //        ~translation-invariant (the exact lines.phase / textmarquee.posY
  //        class). Measured Δμvar 2.8–99 across repeats → sporadic NO-DELTA.
  //      • horizon — vertically compresses far-rank anchors proportional to
  //        depth (near plants barely move). Δμvar 0.7–117 across repeats.
  //      • rate — repopulation speed; the wiggling spawn cadence is masked
  //        by the random bed's own variance spread. Δμvar 2.8–132.
  //    Measured over 7 local repeats: each row detected in most runs, each
  //    also read a Δμvar <4 at least once → the near-threshold class from
  //    the behavioral-stabilization campaign, not dead ports (grow / reset /
  //    background all stay gated here and detect with Δμvar 770–2690). The
  //    exact rate/horizon/view math is pinned deterministically in
  //    lushgarden-scene.test.ts (stepSpawner rate→interval, depth-0/depth-1
  //    anchor + FAR_SCALE, parallax shift rows), and view/horizon/rate knobs
  //    ride the same params the CV bridge writes. RE-ENABLE PATH: the
  //    campaign's per-port-calibrated metric, or a seeded-garden behavioral
  //    driver (__lushgardenVrtSeed) so control and patched phases compare
  //    the SAME plant set instead of two random beds.
  'lushgarden.rate': 'stochastic-garden variance floor (±300 std) masks the spawn-cadence wiggle (Δμvar 2.8–132 across repeats) → near-threshold class; rate→interval math pinned in lushgarden-scene.test.ts; re-enable via per-port-calibrated metric or a __lushgardenVrtSeed-seeded driver',
  'lushgarden.horizon': 'stochastic-garden variance floor (±300 std) swamps the depth-proportional horizon anchor shift (Δμvar 0.7–117) → near-threshold class, cf. lines.phase/textmarquee.posY; placement math pinned in lushgarden-scene.test.ts; re-enable via per-port-calibrated metric or a __lushgardenVrtSeed-seeded driver',
  'lushgarden.view': 'parallax pan is a horizontal TRANSLATION — frame-variance ~invariant (the lines.phase class), Δμvar 2.8–99 across repeats → near-threshold; parallax shift math pinned in lushgarden-scene.test.ts; re-enable via per-port-calibrated metric or a __lushgardenVrtSeed-seeded driver',
  // ── RECORDERBOX audio inputs. audio_l / audio_r are RECORDED into the MP4
  //    soundtrack — they do NOT render into the module's VIDEO `out` (which is
  //    a pure passthrough of the `in` video). So driving an audio input
  //    produces ZERO change in the observable video output, by design: the
  //    only "delta" the sweep could ever see is the ACIDWARP context
  //    animation's own per-frame variance noise (the same animated-video
  //    variance-floor class as b3ntb0x / backdraft / bentbox). A pass would be
  //    on noise, not a real effect → flaky. Exempt these two ports; the `in`
  //    port IS exercised here (it drives the passthrough `out`). The audio
  //    capture → MP4 path is covered by the dedicated recorderbox.spec.ts
  //    (real VCO → audio_l → finalized MP4 + crash-recovery assertions).
  'recorderbox.audio_l': 'audio is recorded into the MP4 soundtrack, not rendered into the video out (a pure passthrough of in) → no observable video-output delta; covered by recorderbox.spec.ts (real VCO → audio_l → finalized MP4)',
  'recorderbox.audio_r': 'audio is recorded into the MP4 soundtrack, not rendered into the video out → no observable video-output delta; covered by recorderbox.spec.ts',
  // ── PENTEMELODICA per-voice FM jacks. fm1..fm5 are audio-rate FM/PM
  //    modulators that only affect a voice that is SOUNDING — i.e. whose ADSR
  //    has been gated open by its poly lane. The behavioral sweep drives ONE
  //    input at a time against an idle control (it imports driverFor from
  //    _drivers.ts, NOT the kria/cartesian poly upstream from _per-port-drivers.ts), so
  //    when it drives fmN there is no concurrent gated poly → the voice's
  //    envelope is at 0 → the FM modulates silence → no delta on out_l. This
  //    is correct: FM is a no-op on a gated-off voice. The `poly` input IS
  //    exercised here (it gates + pitches the voices → perturbs out_l).
  //    FM/PM audibility-when-gated is covered by pentemelodica-dsp.test.ts
  //    (renderPentemelodica with an FM input) + the bespoke e2e (poly chord
  //    drives the OUT) + the per-port emit sweep (the cartesian poly driver gates
  //    all 5 voices so out_l/out_r + voice1..5 all emit).
  'pentemelodica.fm1': 'audio-rate FM/PM jack — only modulates a SOUNDING (gated) voice; behavioral sweep drives it without a concurrent gated poly → modulates a silent voice → no delta (correct). Covered by pentemelodica-dsp.test.ts + pentemelodica.spec.ts + the per-port emit sweep (cartesian-gated).',
  'pentemelodica.fm2': 'audio-rate FM/PM jack — only modulates a SOUNDING (gated) voice; no concurrent gate in the behavioral harness → no delta (correct). Covered by pentemelodica-dsp.test.ts + the per-port emit sweep.',
  'pentemelodica.fm3': 'audio-rate FM/PM jack — only modulates a SOUNDING (gated) voice; no concurrent gate in the behavioral harness → no delta (correct). Covered by pentemelodica-dsp.test.ts + the per-port emit sweep.',
  'pentemelodica.fm4': 'audio-rate FM/PM jack — only modulates a SOUNDING (gated) voice; no concurrent gate in the behavioral harness → no delta (correct). Covered by pentemelodica-dsp.test.ts + the per-port emit sweep.',
  'pentemelodica.fm5': 'audio-rate FM/PM jack — only modulates a SOUNDING (gated) voice; no concurrent gate in the behavioral harness → no delta (correct). Covered by pentemelodica-dsp.test.ts + the per-port emit sweep.',
  // ── SNARE DRUM roll_speed_cv. It ONLY modulates the two-hand DRUMROLL rate,
  //    which requires gate_in to be HELD HIGH — but the behavioral sweep drives
  //    the SUT off the _drivers.ts gatePort (trigger_in single strikes, NO
  //    roll), so roll_speed_cv modulates a roll that isn't running → no delta
  //    (correct, same class as pentemelodica.fmN modulating a gated-off voice).
  //    trigger_in / gate_in / accent_in / pitch_cv / choke_in ARE exercised
  //    here. The rate map (roll_speed_cv +1V doubles the rate) is unit-proven in
  //    snare-roll-dsp.test.ts, and ROLL-SPEED density is asserted in the real
  //    chain (snaredrum-roll.spec.ts: faster roll → higher inter-stroke floor).
  'snaredrum.roll_speed_cv': 'CV only modulates the drumroll rate, which needs gate_in held high; the behavioral sweep drives trigger_in single strikes (no roll) → no delta (correct, cf. pentemelodica.fmN). Rate map unit-proven in snare-roll-dsp.test.ts; density asserted in snaredrum-roll.spec.ts.',

  // ── CUBE / WAVECEL per-voice ADSR ports (poly + trigger). The behavioral
  //    sweep drives ONE input at a time against an idle, ungated control. CUBE /
  //    WAVECEL run a free-running DRONE when ungated (decision #4: env skipped →
  //    byte-identical legacy output). When the sweep gates a SINGLE voice (one
  //    poly lane, or the mono TRIGGER) the default ~pass-through ADSR (attack
  //    0.001 / sustain 1) attacks the lane-0 envelope to ≈1 over the SAME phase
  //    accumulator the drone uses, with 1/sqrt(1)=1 normalization → the gated
  //    output is ≈ the drone waveform → no observable delta against the drone
  //    control. This is correct: a single voice at unity envelope over the drone
  //    accumulator is the drone. The real per-voice ADSR behavior (attack ramp,
  //    release tail, chord normalization, soft-retrigger, env-audible count) is
  //    covered by adsr-env.test.ts + poly-osc-sum.test.ts + the worklet
  //    byte-identical/poly tests (cube/wavecel.test.ts) + the bespoke e2e
  //    (adsr-poly-midilane.spec.ts: TRIGGER gates the env, drone back-compat,
  //    everGated, poly chord).
  'cube.poly': 'single gated voice at default ~pass-through ADSR ≈ the lane-0 drone (same phase accumulator, env→1, 1/sqrt(1) norm) → no delta vs the drone control; per-voice ADSR + chord behavior covered by adsr-env/poly-osc-sum unit tests + cube.test.ts + adsr-poly-midilane.spec.ts',
  'cube.trigger': 'gating the mono TRIGGER opens lane-0\'s env to ≈1 over the SAME drone accumulator → ≈ the drone waveform → no delta vs the drone control; gate→env→release covered by adsr-env.test.ts + adsr-poly-midilane.spec.ts (TRIGGER gates env / drone back-compat / everGated)',
  'wavecel.poly': 'single gated voice at default ~pass-through ADSR ≈ the lane-0 drone (env→1, 1/sqrt(1) norm) → no delta vs the drone control; per-voice ADSR + chord behavior covered by adsr-env/poly-osc-sum unit tests + wavecel.test.ts + adsr-poly-midilane.spec.ts',
  'wavecel.trigger': 'gating the mono TRIGGER opens lane-0\'s env to ≈1 over the drone oscillator → ≈ the drone waveform → no delta vs the drone control; gate→env→release covered by adsr-env.test.ts + adsr-poly-midilane.spec.ts',

  // ── SYNESTHESIA copy B input. The sweep drives each input then watches a
  //    SINGLE canonical output (a_band1_audio, copy A). SYNESTHESIA is two
  //    INDEPENDENT copies by design — b_in feeds copy B's b_* outputs and has
  //    no path to any copy-A output, so it correctly shows no delta on the
  //    observed port. a_in IS exercised here (perturbs a_band1_audio); the
  //    copy-B path is covered by synesthesia-worklet.test.ts (copy A/B
  //    isolation) + the synesthesia composite spec.
  'synesthesia.b_in': 'copy B is independent; b_in perturbs b_* outputs, not the observed copy-A output (covered by synesthesia-worklet.test.ts + composite spec)',
  'synesthesia.a_video_in': 'video input is consumed card-side ONLY in VIDEO mode (a_mode=1); the sweep runs the default AUDIO mode so a_video_in is a correct no-op on a_band1_audio, and forcing a_mode=1 module-wide would break the a_in audio test on the same observed output (covered by synesthesia-worklet.test.ts + composite spec)',
  'synesthesia.b_video_in': 'video input is consumed card-side ONLY in VIDEO mode (b_mode=1); the sweep runs the default AUDIO mode so b_video_in is a correct no-op on the observed output (covered by synesthesia-worklet.test.ts + composite spec)',

  // ── TOYBOX video inputs (inA / inB). Same class as synesthesia's *_video_in:
  //    a video input only reaches the composited output when a LAYER selects it
  //    as its source (layer.videoSource = 'inA'|'inB'). The sweep spawns the
  //    DEFAULT patch (layer 0 = the default GEN shader; no layer points at a
  //    video port), so driving inA/inB is a correct no-op on the observed
  //    output. The cv1..cv6 modulation inputs DO perturb (they're routed) and
  //    are still exercised here. The patched-feed → layer-FBO → output flow is
  //    covered by toybox-video-inputs.spec.ts (selects In A/In B + asserts the
  //    feed reaches the output).
  'toybox.inA': 'video input only reaches output when a layer selects it as its source; default patch selects neither (correct no-op); covered by toybox-video-inputs.spec.ts',
  'toybox.inB': 'video input only reaches output when a layer selects it as its source; default patch selects neither (correct no-op); covered by toybox-video-inputs.spec.ts',

  // ── SCORE.play_cv toggles transport. With it un-driven the SUT is
  //    in stop state (no output), with it driven the SUT plays.
  //    But SCORE is exempt at the module level already.

  // ── SCOPE ch2 input: trace overlay only, no audio path, sink sees no
  //    delta. Covered by scope-ch2-related specs.
  'scope.ch2':  'overlay-only input; covered by dedicated scope ch2 specs',

  // ⚠ `'adsr.retrig'` DELETED 2026-08-10 — a DEAD exemption the new REGISTRY
  //    anchor caught on its first run. ADSR declares inputs gate / attack /
  //    decay / sustain / release; there is no `retrig` port, so the key could
  //    never be looked up. ADSR is not whole-module exempt; of its five real
  //    inputs, `attack` and `sustain` carry their own per-port entries (below)
  //    and gate / decay / release are swept. Deleting this key changes no
  //    test's behaviour — the retrigger semantics it described are still
  //    covered by adsr-vca-invert.spec.ts, which is where the reason already
  //    pointed.


  // ── CUBE morph_fc / connect / crush: each DOES shape the slice readout (the
  //    cube-dsp unit tests + node-ART baselines prove morph picks floor↔ceiling
  //    fill, connect morphs circle↔V, crush quantizes the grid+amplitude), but
  //    at the sweep's default config (axis-aligned slice through the default
  //    FLOOR=basic-shapes / WALL=harmonic-sweep / CEILING=basic-shapes tables) a
  //    BUGGLES ±1V CV summed into the [0,1] param only nudges these across a
  //    small excursion whose spectral/RMS change is below the sweep's centroid
  //    threshold — same class as macrooscillator.harm_cv / swolevco.timbre.
  //    pitch + slice_y/rx/ry/rz + tune all perturb (they pass the sweep). The
  //    morph/connect/crush DSP is covered by cube-dsp.test.ts (each crosses many
  //    levels), the cube worklet capture test (HARD vs SMOOTH differs), and the
  //    node-ART per-config .f32 baselines (crushed / morph-ceiling / connect-vee).
  'cube.morph_fc': 'morph floor↔ceiling fill is subtle at the default axis-aligned slice + default tables; ±1V excursion below centroid threshold — covered by cube-dsp.test.ts + node-ART morph-ceiling baseline',
  'cube.connect':  'circle↔V connector reshape is subtle at the default slice/tables; ±1V excursion below centroid threshold — covered by cube-dsp.test.ts + node-ART connect-vee baseline',
  'cube.crush':    'CRUSH is near-transparent at low values (only "eliminates substantial data" near max); a ±1V excursion off 0 barely moves RMS/centroid — covered by cube-dsp.test.ts (k=1 collapses levels) + node-ART crushed baseline',
  // connect_strength / space_crush / space_diffuse — the SAME subtle-slice
  // class as cube.morph_fc/connect/crush above: each shapes the slice/space
  // readout (connect_strength scales the circle↔V blend, space_crush /
  // space_diffuse reshape the spatialiser), but at the default axis-aligned
  // slice + default tables a BUGGLES ±1V CV summed into the [0,1] param nudges
  // RMS/centroid below the sweep's threshold (Δrms≈0.001-0.007, straddling the
  // ~0.01 floor) → near-threshold jitter that flakes red. Covered by
  // cube-dsp.test.ts (per-param DSP response) + the cube node-ART baselines.
  // slice_y — the slice-NAVIGATOR Y axis. slice_rx/ry/rz (rotation) all
  // perturb with big deltas (they pass), but the Y translation is the
  // constrained axis at the default axis-aligned slice: a ±1V excursion only
  // shifts the readout a little, so Δrms straddles the ~0.01 floor
  // (Δμrms≈0.005, Δrange≈0.000) → near-threshold jitter that flakes red.
  // Covered by cube-dsp.test.ts (slice-position DSP response).
  'cube.slice_y':          'slice-navigator Y translation is the constrained axis at the default axis-aligned slice; ±1V excursion straddles the ~0.01 RMS threshold (jitter) — covered by cube-dsp.test.ts',
  'cube.connect_strength': 'connect-blend scaler is subtle at the default slice/tables; ±1V excursion straddles the ~0.01 RMS threshold (jitter) — covered by cube-dsp.test.ts + node-ART connect-vee baseline',
  'cube.space_crush':      'space-crush reshape is subtle at the default slice/tables; ±1V excursion below the centroid/RMS threshold — covered by cube-dsp.test.ts + node-ART crushed baseline',
  'cube.space_diffuse':    'space-diffuse reshape is subtle at the default slice/tables; ±1V excursion below the centroid/RMS threshold — covered by cube-dsp.test.ts',

  // ── macrooscillator harm_cv: harmonics CV has no audible effect
  //    on model 0 (simple sine) — the harmonics-mapped MI model
  //    space requires model_cv ALSO be driven. Covered by
  //    macrooscillator-related specs which sweep models AND harm.
  'macrooscillator.harm_cv': 'harmonics knob no-op on default model (sine); covered by macrooscillator specs',

  // ── swolevco timbre/fold/ratio: each shifts waveform shape but the
  //    spectral signature change is below the centroid threshold at
  //    the test's default tune (mid-range with low BUGGLES smoothness
  //    drives partial-only excursions that don't clear the bin width).
  //    Covered by swolevco-related specs.
  'swolevco.timbre': 'waveform-shape CV: subtle shift below centroid threshold; covered by swolevco specs',
  'swolevco.fold':   'fold CV: subtle harmonics shift below centroid threshold; covered by swolevco specs',
  'swolevco.ratio':  'ratio CV: pitch-ratio shift requires longer window; covered by swolevco specs',

  // ── shapegen clock_in: a clock advances shape state; the visual
  //    delta on the canvas is subtle and below the variance metric's
  //    threshold within 1.5s. Covered by shapegen-related specs.
  'shapegen.clock_in': 'clock-advance visual delta too subtle for metric; covered by shapegen specs',

  // ── monoglitch hRamp/vRamp/intensity: subtle scanline-glitch
  //    parameters at intensity=0.6 with green-phosphor tint produce
  //    pixel-level shifts that don't clear the variance threshold
  //    against the ACIDWARP context. Covered by monoglitch VRT specs.
  'monoglitch.hRamp':     'subtle scanline-ramp shift; covered by monoglitch VRT specs',
  'monoglitch.vRamp':     'subtle scanline-ramp shift; covered by monoglitch VRT specs',
  'monoglitch.intensity': 'subtle intensity shift; covered by monoglitch VRT specs',

  // ── swolevco symmetry: at default tune=0, the waveform is at C4
  //    and the symmetry knob shifts pulse-width without moving spectral
  //    centroid much. Covered by swolevco-related specs.
  'swolevco.symmetry': 'PW-shift without spectral movement at C4; covered by swolevco specs',

  // (marbles per-port entries removed — moved to module-level
  // BEHAVIORAL_MODULE_EXEMPT above.)

  // ── macrooscillator pitch: at default `note=0`, pitch CV interacts
  //    with the model space; BUGGLES on pitch CV is too noisy for a
  //    clean centroid measurement (we drive trig too, so the audio
  //    is impulsive). The PITCH input IS consumed (zc shifts visibly)
  //    but mean delta sits at the threshold edge. Covered by
  //    macrooscillator-related specs.
  'macrooscillator.pitch': 'impulsive output + noisy pitch CV near threshold; covered by macrooscillator specs',


  // (marbles per-port entries removed — moved to module-level
  // BEHAVIORAL_MODULE_EXEMPT above.)

  // ── ADSR sustain: at default sustain=1, the envelope sits at peak
  //    for the whole sustain phase. BUGGLES on sustain at high gate
  //    fraction never shows a meaningful delta because the envelope
  //    is clipped at the peak. Covered by adsr-vca-invert.spec.ts
  //    (which uses gateLength=0.4 + slow seq to expose the sustain).
  'adsr.sustain': 'envelope clips at sustain=1 default; covered by adsr-vca-invert.spec.ts',

  // ── ADSR attack: at default attack ~0.01s the rise is too fast
  //    for BUGGLES-on-attack modulation to noticeably change the
  //    envelope shape in the scope window. Flaky — passes in some
  //    runs, fails in others. Covered by adsr-vca-invert.spec.ts.
  'adsr.attack': 'fast default attack masks CV modulation in scope window; covered by adsr-vca-invert.spec.ts',

  // ── analogVco fine + pmAmount/fmAmount as CV: BUGGLES.smooth even
  //    at rate=0.7 sits near-zero often enough that the cv-modulating-
  //    a-cv-knob-that-modulates-a-zero-input case fails to perturb in
  //    a 1.5s window. The audio-rate fm/pm channels also need DC-biased
  //    modulators (not zero-mean noise) to perturb pitch on average.
  //    Covered by analog-vco-modulation.test.ts (unit-level FM/PM depth + CV
  //    scaling) + cv-range-uniformity.spec.ts (cv knob displacement).
  'analogVco.fm':       'audio-rate FM with zero-mean noise cancels symmetrically; covered by analog-vco-modulation.test.ts',
  'analogVco.fine':     'cv displacement on a small-range knob (±100 cents); covered by cv-range-uniformity.spec.ts',
  'analogVco.fmAmount': 'cv-modulates-knob-that-modulates-zero-input; covered by analog-vco-modulation.test.ts',
  'analogVco.pmAmount': 'cv-modulates-knob-that-modulates-zero-input; covered by analog-vco-modulation.test.ts',
  'analogVco.shape':    'morph-only param: shape morphs the morph output, not the measured sine tap; covered by analog-vco-morph.test.ts',
  // moog921Vco: sync + lin_fm ARE covered (BEHAVIORAL_PARAMS opens sync=HARD +
  // linFmAmount=0.6). These two remain legit no-ops on the sine tap:
  'moog921Vco.width_cv':    'pulse-width sets the pulse/square output, not the measured sine tap; covered by moog921-vco.test.ts',
  'moog921Vco.linFmAmount': 'cv-modulates-the-FM-depth-knob — a no-op on output when the lin_fm signal input is unpatched (same pattern as analogVco.fmAmount); covered by moog921-vco.test.ts',

  // moog921A driver — observed output is `freq_bus`. freq_cv (the pitch CONTROL
  // INPUT) IS covered: driving it moves freq_bus. width_cv feeds the SEPARATE
  // `width_bus` output (not freq_bus), so it correctly shows no delta on the
  // observed port — same independent-output shape as synesthesia's b_in. The
  // width passthrough is pinned by moog921a.test.ts (worklet width-bus sum).
  'moog921a.width_cv': 'width_cv feeds the separate width_bus output, not the observed freq_bus (independent CV buses by design, like synesthesia.b_in); width passthrough pinned by moog921a.test.ts',

  // moog921B slave VCO — observed output is `sine`. freq_bus (pitch), dc_mod,
  // ac_mod + sync ARE covered (freq_bus is the pitch; BEHAVIORAL_PARAMS opens
  // modAmount=0.7 + syncMode=HARD so the FM + sync inputs perturb the sine).
  // width_bus shapes the rectangular/saw duty cycle, NOT the sine tap — the
  // identical legit no-op as moog921Vco.width_cv. Pinned by moog921b.test.ts.
  'moog921b.width_bus': 'pulse-width sets the rect/saw duty cycle, not the measured sine tap (same shape as moog921Vco.width_cv); covered by moog921b.test.ts',

  // ── MOOG 993 trigger/envelope patch-bay (re-enabled, behavioral-recon #2).
  //    Observed first output is trig_out1 (gate). The default `route1=1` makes
  //    trig_from1 → trig_out1 a unity passthrough (real coverage). The other
  //    inputs are legit no-ops on the observed trig_out1:
  'moog993.trig_from2': 'route1=1 (default) selects SOURCE 1 only, so trig_from2 is muted into trig_out1; the from-2 routing (route1=2) is pinned by moog993.test.ts',
  'moog993.env_in1':    'env_in1 is a unity passthrough to the SEPARATE env_out1 CV output, not the observed gate-typed trig_out1 (independent buses by design, like moog921a.width_cv); env passthrough pinned by moog993.test.ts',
  'moog993.env_in2':    'env_in2 is a unity passthrough to the SEPARATE env_out2 CV output, not the observed gate-typed trig_out1 (independent buses by design); env passthrough pinned by moog993.test.ts',

  // ── MOOG 961 S/V-trigger format converter (re-enabled, behavioral-recon #2).
  //    Observed first output is v_out1 (gate). s_in (format passthrough) is the
  //    real-coverage input: its 4-Hz gate train drives v_out1 against a clean
  //    SILENT control (Δμrms≈0.72; see BEHAVIORAL_PARAMS.moog961). The other
  //    three inputs are legit no-ops / masked on the observed v_out1:
  'moog961.audio_in': 'audio_in DOES drive v_out1 (level→trigger detector), but the behavioral harness fires the s_in CONTEXT gate at 240 BPM in BOTH runs — so v_out1 is already pulsing at rms≈0.7 and audio_in\'s added transients shift it by only Δμrms≈0.01 (straddles the threshold → near-threshold jitter). The audio→trigger detector path is pinned by moog961.test.ts (rectified-level crossing fires v_out1/v_out2)',
  'moog961.v_in_a': 'v_in_a → s_out_a only (column-A width-matched passthrough), never the observed v_out1; the v_in_a → s_out_a path is pinned by moog961.test.ts',
  'moog961.v_in_b': 'v_in_b → s_out_b only (column-B fixed-width one-shot), never the observed v_out1; the v_in_b → s_out_b path is pinned by moog961.test.ts',

  // ── MOOG 911A dual trigger DELAY (re-enabled, behavioral-recon #5). Observed
  //    first output is out1 (gate). trig1 is the real-coverage input: the
  //    50-Hz LFO-square test source + the 2 ms delay override (see
  //    BEHAVIORAL_PORT_TEST_SOURCE + BEHAVIORAL_PORT_PARAMS) turn out1 into a
  //    dense pulse train vs a silent control. trig2 is the legit no-op:
  'moog911a.trig2': 'in the default OFF mode trig2 → out2 ONLY (independent channels: trig1→out1, trig2→out2), and the behavioral sink observes the FIRST output out1 — so trig2 can never perturb out1 (the same per-channel-isolation no-op as moog993.trig_from2 / shapedramps); the trig2→out2 delay path is pinned by moog911a.test.ts',

  // ── MOOG 962 Sequential Switch: SHIFT advances the selector across in1..in3.
  //    The behavioral sweep drives ONE input at a time, so SHIFT is exercised
  //    with in1..in3 UNPATCHED (idle): advancing the selector routes near-idle →
  //    near-idle, giving Δμrms=0.004 — well inside the `out` CV's own ±0.089
  //    noise floor. Pass/fail is then decided by noise, i.e. FLAKY: it was green
  //    in all 5 flake-purge passes (run 28486495363) yet failed shard 4 on a real
  //    main run (28488538570). in1/in2/in3 pass (they route their own probe to
  //    out). RE-ENABLE: drive SHIFT WITH distinct sources patched to in1..in3
  //    (BEHAVIORAL_PORT_TEST_SOURCE) so advancing switches between them → a real
  //    attributable delta. Covered by moog962.test.ts (selector advance / routing).
  'moog962.shift': 'SHIFT advances the sequential-switch selector; the sweep drives it against UNPATCHED in1..in3 (idle→idle routing) → Δμrms=0.004 inside the out ±0.089 noise floor → near-threshold FLAKE (green in all 5 flake-purge passes, failed one real main run). in1/in2/in3 stay gated. RE-ENABLE: drive SHIFT with distinct sources on in1..in3. Covered by moog962.test.ts',

  // ── MOOG 911 Envelope Generator: esus_cv displaces the SUSTAIN level, which
  //    only shapes the env's HELD (gated-sustain) portion. The behavioral sweep's
  //    short 5-snapshot window over a retriggering env is dominated by attack/
  //    release, where sustain barely registers → Δμrms=0.003 inside the env's
  //    ±0.105 noise floor → near-threshold FLAKE (green in the flake-purge, failed
  //    shard 3 on a real main run 28490403808). t1/t2/t3 (times) + gate stay
  //    gated. RE-ENABLE: hold the gate through the sustain phase + widen the
  //    window so the sustain-level displacement is observable. Covered by
  //    moog911.test.ts (envelope contour / sustain math).
  'moog911.esus_cv': 'sustain-LEVEL CV only shapes the env\'s held-sustain phase; the short retriggering behavioral window is attack/release-dominated → Δμrms=0.003 inside the env ±0.105 noise floor → near-threshold flake (green in the purge, failed one real run); t1/t2/t3/gate stay gated. RE-ENABLE: hold the gate through sustain + widen the window. Covered by moog911.test.ts',

  // ── MOOG 911 EG (cont., 2026-07-18 task #188): t1_cv is the ATTACK-TIME CV.
  //    A retriggering env in the short 5-snapshot window is dominated by the
  //    FIXED default env times, so a CV on the attack time barely moves the
  //    window-averaged level → on main run 29636629277 t1_cv read Δμrms=0.005
  //    inside the env's ±0.105 noise floor → near-threshold FLAKE (it PASSED one
  //    attempt at Δμrms=0.019 and FAILED the other, so the run was marked flaky).
  //    This is an ISOLATED marginal port — gate (Δμrms 0.83), t2_cv (0.03–0.06)
  //    and t3_cv (0.06) all pass with real margin — so per-port (exactly like the
  //    sibling esus_cv above), NOT whole-module, is the correct + stable fix.
  //    RE-ENABLE: a per-transient / attack-keyed calibrated metric (RATCHET TODO).
  //    Covered by moog911.test.ts (envelope contour / attack-time math).
  'moog911.t1_cv': 'attack-TIME CV: the short retriggering behavioral window is dominated by the fixed default env times, so t1_cv reads Δμrms=0.005 inside the env ±0.105 noise floor → near-threshold flake (passed one attempt at 0.019, failed the other on run 29636629277 → the test was flaky); an ISOLATED marginal port (gate/t2_cv/t3_cv all pass with real margin), so per-port like the sibling esus_cv, not whole-module. RE-ENABLE via an attack-keyed / calibrated metric. Covered by moog911.test.ts',

  // ── MOOG 921B (slaved VCO): freq_bus is its 1V/oct pitch CV from a 921A
  //    driver (the 921B has no 1V/oct jack of its own). The pitch DOES respond —
  //    driving freq_bus with the sweep's time-varying probe SWEEPS the pitch
  //    (perturbed cent jitters ±13–24 Hz vs the control's ±1 Hz, mean 264→255),
  //    but the delta metric compares MEAN cent, and a symmetric sweep around a
  //    similar mean collapses to Δμcent 3–10 Hz — inside the metric's own noise →
  //    near-threshold flake (failed 2 flake-purge passes). This is a
  //    metric-mismatch, NOT dead CV (the ±24 Hz perturbed jitter proves the pitch
  //    moves). width_bus + fine/range stay gated. RE-ENABLE: drive freq_bus with
  //    a STEP (not a sweep) so the mean pitch shifts, or score the zero-cross /
  //    cent-RANGE. Covered by moog921b.test.ts (bus→pitch/octave math).
  'moog921b.freq_bus': '1V/oct pitch bus — the pitch DOES respond (perturbed cent jitters ±13–24 Hz vs control ±1 Hz, mean 264→255) but a symmetric sweep collapses the MEAN-cent metric to Δμcent 3–10 Hz → near-threshold metric-mismatch flake (not dead CV); width_bus/fine/range stay gated. RE-ENABLE: STEP the bus (not sweep) or score cent-RANGE/zero-cross. Covered by moog921b.test.ts',


  // ── wavetableVco mirrors analogVco's FM/PM gating shape. Same set
  //    of fundamentally-gated inputs that need DC-biased modulators
  //    or non-default knob state. Covered by wavetable-vco.test.ts.
  'wavetableVco.fm':       'audio-rate FM with zero-mean noise cancels; covered by wavetable-vco.test.ts',
  'wavetableVco.fine':     'cv on small-range knob (±100 cents); covered by cv-range-uniformity.spec.ts',
  'wavetableVco.fmAmount': 'cv-modulates-knob-that-modulates-zero-input; covered by wavetable-vco.test.ts',
  'wavetableVco.pmAmount': 'cv-modulates-knob-that-modulates-zero-input; covered by wavetable-vco.test.ts',


  // ── TREE.oh.VOX subtle filter/envelope/tune CV scalers (module re-enabled,
  //    behavioral-recon #4). With the held-note driver (BEHAVIORAL_HELD_NOTE_DRIVER
  //    plays a constant C3 → a STABLE ~150 Hz audio_out spectral-centroid baseline)
  //    the GATE-driven ports are now real-coverage passes — gate_in (silent→
  //    sounding, Δμrms≈0.23, ~23× floor), accent_in (the accent boost, Δμrms≈0.13,
  //    ~13× floor), and waveform_cv (saw↔square morph, Δμrms≈0.030 + Δrms.range
  //    ≈0.04, ~3× floor) all clear with margin, verified 3×. The remaining CV
  //    scalers below, however, are 303 TIMBRE/DYNAMICS shapers whose footprint on
  //    the 50 ms-windowed RMS/centroid metric sits AT or BELOW the gate-retrigger
  //    jitter floor: a zero-mean BUGGLES CV on them averages out across the window,
  //    and they flake run-to-run (pass on one metric/run, fail the next — measured
  //    2×). They are NOT a held-note regression (that fixed the centroid baseline);
  //    they are the genuine subtle-CV-on-a-303-filter class (the subtle
  //    percussion-CV class). Each is pinned per-param at the DSP level by treeohvox-dsp
  //    .test.ts + treeohvox-parity.test.ts (Open303 CV→filter/envelope response)
  //    and the treeohvox ART baseline. (Re-enterable with a per-port-calibrated
  //    floor sized to that stable baseline OR a DC-biased/swept driver per CV.)
  'treeohvox.pitch_in':   'pitch CV on a held-note baseline: the centroid swing flakes run-to-run (Δrms.range≈0.012-0.015 straddling the 0.02 floor; cent.range 15→287 Hz), a near-threshold jitter; pitch→filter-tracking response pinned by treeohvox-dsp.test.ts',
  'treeohvox.tune_cv':    'tune (±12 st) CV: the fine pitch shift on a held note straddles the floor (Δr cent 20→69 Hz, Δμrms<0.01 both runs) — near-threshold jitter; covered by treeohvox-dsp.test.ts',
  'treeohvox.cutoff_cv':  'filter-cutoff CV: zero-mean BUGGLES on the cutoff averages out over the 50 ms window (Δμrms≈0.001-0.002, Δrms.range 0.015-0.018 straddling the 0.02 floor) — fails one run, marginal the next; cutoff→spectrum response pinned by treeohvox-dsp.test.ts',
  'treeohvox.res_cv':     'resonance CV: the resonant-peak shift sits at the gate-retrigger jitter floor (passes on Δr.rms one run / Δr.zc the next, both ~1× floor) — near-threshold; res→Q response pinned by treeohvox-dsp.test.ts',
  'treeohvox.env_cv':     'envelope-mod-depth CV: the filter-env-sweep depth shift is below the windowed RMS/centroid floor (Δμrms≈0.000-0.002, Δrms.range 0.001→0.027 flaking across the 0.02 floor); env→filter-sweep response pinned by treeohvox-dsp.test.ts',
  'treeohvox.decay_cv':   'filter-decay-time CV: the tail-length shift straddles the floor on the gate-loop transient (Δμrms 0.001-0.010, Δrms.range 0.008-0.010, both ~at floor) — flakes; decay→envelope response pinned by treeohvox-dsp.test.ts',
  'treeohvox.accent_cv':  'accent-intensity CV: a GENUINE ~0 delta on audio_out (Δμrms≈0.001-0.003, Δrms.range≈0.005-0.016, all below floor both runs) — the accent CV scaler barely moves the bulk energy under a non-accented held note; accent→boost response pinned by treeohvox-dsp.test.ts',


  // ── RINGS subtle resonator-timbre CVs on a strummed transient. RINGS is
  //    an MI Rings modal/sympathetic-string resonator (rings.ts) driven by
  //    a `strum` gate. note_cv / level_cv / model_cv DO perturb the
  //    observed `odd` output (pitch shift / amplitude scale / model switch
  //    all pass). These four shape the RESONATOR TIMBRE — structure,
  //    brightness, damping, position — whose spectral-centroid change on a
  //    short strummed transient sits below the universal centroid threshold
  //    in the 1.5s window (the SAME subtle-spectral class as
  //    swolevco.timbre). Covered by rings.test.ts
  //    (per-param DSP response) + the rings ART/spec coverage.
  'rings.str_cv':    'structure CV: resonator-timbre shift below centroid threshold on a strummed transient; covered by rings.test.ts',
  'rings.bright_cv': 'brightness CV: resonator-timbre shift below centroid threshold on a strummed transient; covered by rings.test.ts',
  'rings.damp_cv':   'damping CV: resonator-decay shift below centroid threshold on a strummed transient; covered by rings.test.ts',
  'rings.pos_cv':    'position CV: pickup-position comb shift below centroid threshold on a strummed transient; covered by rings.test.ts',


  // ── ACIDWARP (acidwarp.ts): full-screen plasma video source that already
  //    fills every frame with high-variance colour. speed_cv displaces the
  //    palette-ROTATION RATE of that already-busy pattern (the per-frame
  //    variance is near-maxed in BOTH control + patched, so the rate change
  //    doesn't move the frame-variance/non-black metric — video-variance
  //    class). scene_cv rising-edges advance the scene, but scene changes
  //    are INFREQUENT (mean seconds between auto-changes) and may not land a
  //    transition inside the 1.5s window. Covered by the acidwarp VRT/spec
  //    coverage which screenshots distinct scenes/palettes.
  'acidwarp.speed_cv': 'palette-rotation RATE of an already-full-screen high-variance plasma; frame-variance unchanged (video-variance class); covered by acidwarp VRT/specs',
  'acidwarp.scene_cv': 'infrequent scene transitions may not land inside the 1.5s window; covered by acidwarp VRT/specs',

  // ── TEMPEST (tempest.ts): the rim CV moves the player CLAW — a glowing yellow
  //    claw spanning ONE of 16 lanes — around the rim. The claw DOES move (proven
  //    GL-free in tempest.test.ts: buildTempestLines claw vertices shift with the
  //    rim param), but a claw occupying ~1/16 of the rim sliding one lane barely
  //    changes the GLOBAL frame variance/non-black metric — the same
  //    video-variance class as acidwarp. Covered by tempest.test.ts + the
  //    tempest-render-smoke E2E.
  'tempest.rim': 'claw occupies ~1 of 16 lanes; sliding it does not move global frame-variance (video-variance class); claw motion unit-proven in tempest.test.ts + render-smoke',

  // ── MANDLEBLOT (mandleblot.ts): self-running Mandelbrot fractal whose
  //    color_out frame is already high-variance at every zoom level. zoom_cv
  //    zooms the fractal, but the per-frame variance/non-black metric stays
  //    saturated across the zoom (different region, similar statistic) —
  //    the SAME video-variance class as acidwarp.speed_cv. Covered by the
  //    mandleblot VRT coverage which screenshots distinct zoom depths.
  'mandleblot.zoom_cv': 'zooms a self-running high-variance fractal; frame-variance metric stays saturated across zoom (video-variance class); covered by mandleblot VRT/specs',
  // ── LINES (lines.ts): phase offset SCROLLS the procedural line pattern. Shifting
  //    the phase TRANSLATES the bands but preserves the frame's overall variance /
  //    non-black statistic (Δμvar=2.36 vs a ±63.7 per-snapshot variance floor) →
  //    near-threshold FLAKE, same video-variance class as tempest.rim/spirographs
  //    (green in the flake-purge, failed shard 3 on a real main run 28490403808).
  //    orient/amp/thickness stay gated (they reshape band structure → real delta).
  //    RE-ENABLE via a phase-correlation / centroid metric. Covered by
  //    lines-render-smoke.spec.ts.
  'lines.phase': 'phase offset scrolls/translates the procedural line bands but preserves global frame-variance (Δμvar 2.36 vs ±63.7 noise) → near-threshold flake, video-variance class (cf. tempest.rim); orient/amp/thickness stay gated. RE-ENABLE via a phase-correlation/centroid metric. Covered by lines-render-smoke.spec.ts',

  // ── TEXTMARQUEE (textmarquee.ts): posY translates the scrolling text band
  //    VERTICALLY. The other 3 CV inputs (scrollX / scrollY / posX) reliably
  //    perturb the metric; posY does NOT, because a horizontal text band moved
  //    up/down covers a near-identical pixel area → global frame-variance is
  //    unchanged (var ≈ 308.8 in both control and perturbed; the flake-purge saw
  //    Δμvar straddle the threshold 0.02→3.19 against a ±0.0–4.4 floor, failing
  //    3 of 5 purge passes on shard 6 — a near-threshold FLAKE). Same
  //    video-variance class as tempest.rim: the effect is real (posY has a Knob +
  //    a `cv` input in TextmarqueeCard; textmarquee-layout.test.ts proves the
  //    vertical offset) but sub-resolution for the coarse metric. Per-PORT exempt
  //    (posX/scrollX/scrollY stay gated). RE-ENABLE via a centroid-displacement /
  //    row-band metric. Covered by textmarquee.test.ts + textmarquee-layout.test.ts
  //    (vertical-position math) + textmarquee-render-smoke.spec.ts.
  'textmarquee.posY': 'vertical text translation keeps the covered pixel-area (and thus global frame-variance ≈ 308.8) unchanged → Δμvar straddles the threshold (flaky 3/5 purge passes), same video-variance class as tempest.rim; posX/scrollX stay gated. RE-ENABLE via a centroid/row-band metric. Covered by textmarquee.test.ts + textmarquee-layout.test.ts + textmarquee-render-smoke.spec.ts',
  // scrollY = VERTICAL scroll of the same horizontal text band — same geometry
  // as posY: it shifts the band up/down through a near-identical covered pixel
  // area, so global frame-variance barely moves (Δμvar 1.45–2.08 vs a ±0.0–5.7
  // floor; the control is a static var=308.8±0.0) → near-threshold flake (failed
  // 2 flake-purge passes on shard 6). The HORIZONTAL inputs posX/scrollX move
  // glyphs across columns → real variance delta, so they stay gated. RE-ENABLE
  // via the same centroid/row-band metric as posY. Covered by textmarquee.test.ts
  // + textmarquee-layout.test.ts (scroll math) + textmarquee-render-smoke.spec.ts.
  'textmarquee.scrollY': 'vertical scroll of the horizontal text band keeps the covered pixel-area/frame-variance ≈ constant (Δμvar 1.45–2.08 vs ±0–5.7, control static 308.8) → near-threshold flake, same geometry class as posY; posX/scrollX (horizontal → real delta) stay gated. RE-ENABLE via a centroid/row-band metric. Covered by textmarquee-layout.test.ts + textmarquee-render-smoke.spec.ts',

  // (b3ntb0x is WHOLE-MODULE exempt in BEHAVIORAL_MODULE_EXEMPT — its animated
  //  composite's ±580 variance floor swamps EVERY input, not just a few, so a
  //  per-port carve-out can't make it reliable. See that entry for the detail.)

  // ── DX7 poly (polyPitchGate): the universal sink reads DX7's summed
  //    mono `out`. Driving the poly note/gate input DOES retrigger the FM
  //    voice (zc/centroid wobble visibly: Δzc≈8-10, Δcent≈28-47Hz), but the
  //    BULK-ENERGY metric the sweep keys on (mean RMS) barely moves
  //    (Δμrms≈0.003, Δrange≈0.013) because the patched poly-note overlaps the
  //    context-gate's existing voice at a similar amplitude — the delta
  //    straddles the ~0.01 RMS floor and flakes red across the two
  //    independent spawns. The pitch + the algorithm/op params PASS. The poly
  //    note→voice path is pinned by dx7.test.ts (per-voice FM-operator math)
  //    + the dx7 ART/spec coverage. (A pitch/zc-keyed metric would gate this;
  //    see the systemic-fix TODO at the BEHAVIORAL_SWEEP_EXEMPT header below.)
  'dx7.poly': 'poly note/gate retriggers the FM voice (zc/centroid wobble) but mean-RMS delta straddles the ~0.01 floor under the overlapping context-gate voice (jitter); covered by dx7.test.ts + dx7 ART/specs',

  // ── MIRRORPOOL spatial-rearrangement CVs (wind_speed / wind_dir).
  //    The pool surface animates every frame (wind swell + rain rings), so the
  //    OUT carries a ~1390 luma-variance floor. Most CVs perturb it clearly
  //    (rain / brightness / surface_mode / the orbit + look camera CVs / zoom
  //    all read observable deltas). These two are the video-variance class (cf.
  //    lines.phase / tempest.rim / lushgarden.view): they REARRANGE the ripple
  //    field WITHOUT moving global frame-variance — Δμvar 0.06–3.7 vs the ±16
  //    floor → NO-DELTA.
  //      • wind_dir  — rotates the swell crest direction; a busy field of the
  //        same energy just reorients (variance-invariant).
  //      • wind_speed — adds swell energy on top of the already-rippling base
  //        (default 0.3 + rain chop); the incremental variance change stays
  //        sub-threshold vs the animation floor.
  //    Both are real, CV-wired inputs — the swell field (wind_dir/wind_speed
  //    change the height + gradient) is pinned in mirrorpool-core.test.ts's
  //    swellField tests, and the composite VRT (mirrorpool-composite.spec.ts,
  //    baseline held for owner preview) shows them visually. RE-ENABLE via a
  //    per-port-calibrated (optical-flow / spatial) metric — the systemic
  //    behavioral-metric fix.
  //
  // ⚠ `'mirrorpool.cam_z_cv'` and `'mirrorpool.pos_z_cv'` DELETED 2026-08-10 —
  //    two more DEAD exemptions the new REGISTRY anchor caught on its first
  //    run, and the most instructive of the four. MIRRORPOOL's camera model was
  //    reworked from a cam_*/pos_* basis to an orbit/look one: its live CV
  //    inputs are now orbit_az_cv / orbit_el_cv / orbit_dist_cv / look_yaw_cv /
  //    look_pitch_cv / zoom_cv, and NONE of cam_x/cam_y/cam_z/pos_x/pos_y/pos_z
  //    exists any more. Both keys, and the "pos_x_cv/pos_y_cv stay gated,
  //    paralleling cam_x/cam_y which PASS" reasoning attached to them, referred
  //    to ports that had already been deleted. MIRRORPOOL is additionally
  //    WHOLE-module exempt (BEHAVIORAL_MODULE_EXEMPT), so these per-port rows
  //    were doubly unreachable. Deleting them changes no test's behaviour.
  'mirrorpool.wind_dir_cv': 'rotates swell direction — variance-invariant reorientation of an equal-energy field (video-variance class, cf. lines.phase); covered by mirrorpool-core.test.ts:swellField + mirrorpool-composite.spec.ts',
  'mirrorpool.wind_speed_cv': 'adds swell energy on top of the already-animating base (default wind+rain); incremental Δμvar sub-threshold vs the ~1390 animation floor; covered by mirrorpool-core.test.ts:swellField + mirrorpool-composite.spec.ts',

};

// ─── ARTIFACT ANCHOR — behavioral exemption keys must name live modules/ports ─
//
// ⚠ THE TWO CAPS ARE GONE (2026-08-10) — P0 owner directive, "ratchets are an
// anti pattern; remove all ratchets".
//
//   `Object.keys(BEHAVIORAL_MODULE_EXEMPT).length  <= 77`
//   `Object.keys(BEHAVIORAL_SWEEP_EXEMPT).length   <= 108`
//
// WHAT THEY WERE: two hand-typed population counts, each trailed by a
// multi-thousand-character raise history (78→77, 113→108, 135→113, 175→135,
// 66→62 …). That history is deleted WITH the numbers, and deliberately so: it
// was a log of the COUNTER's movements, not of the coverage decisions. Every
// entry in both maps already carries its own reason string naming the measured
// delta, the class of failure, what pins the behaviour instead, and the
// re-enable path — THAT is where the justification lives, and it travels with
// the entry instead of accumulating in a shared line three branches edit.
//
// WHAT THEY PROTECTED: "an exemption list can only shrink; adding one fails on
// purpose." That protection is DROPPED. A future PR can add a named exemption
// with a reason and no test goes red. This is the pre-authorised coverage loss
// of the kill-ratchets directive. Two things blunt it: the "every exemption is
// BACKLOG, there is no permanent exempt bucket" law stated at the top of this
// file, and the fact that an addition has always been reviewed by reading its
// reason string — a count could only report that the number moved, never
// whether the move was justified.
//
// WHAT REPLACES THEM is protection neither count ever had. Both maps are read
// exactly once each — `BEHAVIORAL_MODULE_EXEMPT[mod.type]` and
// `BEHAVIORAL_SWEEP_EXEMPT[`${mod.type}.${p.id}`]` in the sweep below — so a key
// naming a module or an INPUT PORT that has since been renamed or deleted is
// silently never consulted: a dead exemption, invisible, occupying a slot in
// the very cap that was supposed to be watching. Not hypothetical: this anchor
// went RED on its FIRST run against four such keys — `sequencer.reset`
// (renamed to `reset_cv`), `adsr.retrig` (port gone), and
// `mirrorpool.cam_z_cv` / `mirrorpool.pos_z_cv` (the whole cam_*/pos_* camera
// basis replaced by orbit_*/look_*). All four are deleted above, each with a
// note where it stood. The caps had counted all four as live debt for months.
//
// ⚠ STATED SCOPE — what this anchor still cannot see:
//   • an exempted module/port whose behaviour has since been FIXED stays
//     exempt silently. The sweep `test.fixme`s a whole-module exemption and
//     simply filters a per-port one out of `drivableInputs`, so neither can
//     ever report "unexpectedly passing". Reclaiming that debt needs a human
//     to delete the entry and re-run.
//   • per-port entries SHADOWED by a whole-module exemption on the same module
//     (all the mirrorpool rows, for instance) are unreachable but not flagged
//     here. per-module-per-port-inputs.spec.ts pins its shadowed set name-by-name;
//     this file does not.
test('behavioral exemption keys are anchored to REGISTRY', () => {
  const modulesByType = new Map(REGISTRY.map((m) => [m.type, m]));
  const totalInputPorts = REGISTRY.reduce((n, m) => n + m.inputs.length, 0);

  // ── VACUITY FLOOR ──
  // Every assertion below is a lookup against REGISTRY. If REGISTRY resolved
  // nothing, "no key is stale" would be trivially true and this test would pass
  // while proving NOTHING. These are sanity FLOORS, not ratchets: the tree
  // carries ~196 modules and well over a thousand input ports, so they only
  // trip if the manifest is empty or truncated.
  expect(
    REGISTRY.length,
    'VACUITY: REGISTRY resolved almost no modules — every anchor below would pass trivially. '
    + 'Run `flox activate -- task test:emit-manifest` (e2e/.generated/registry-manifest.json).',
  ).toBeGreaterThan(100);
  expect(
    totalInputPorts,
    `VACUITY: REGISTRY declares ${totalInputPorts} input ports across ${REGISTRY.length} modules — `
    + 'far too few for the port anchor to be able to fail. The manifest emitter is broken.',
  ).toBeGreaterThan(300);

  // ── ARTIFACT ANCHOR ──
  // Ground truth is the REGISTRY module / INPUT port, not the list. The sweep
  // keys per-port exemptions off `mod.inputs`, so the resolver must check the
  // INPUT side specifically — matching any port would let a renamed input hide
  // behind a same-named output.
  const moduleKeyIsLive = (moduleType: string): boolean => modulesByType.has(moduleType);
  const inputKeyIsLive = (key: string): boolean => {
    const dot = key.indexOf('.');
    if (dot < 0) return false;
    const mod = modulesByType.get(key.slice(0, dot));
    if (!mod) return false;
    const portId = key.slice(dot + 1);
    return mod.inputs.some((p) => p.id === portId);
  };

  expect(
    Object.keys(BEHAVIORAL_MODULE_EXEMPT).filter((k) => !moduleKeyIsLive(k)).sort(),
    'STALE EXEMPTION: these BEHAVIORAL_MODULE_EXEMPT keys name modules that are no longer in '
    + 'REGISTRY. The module was renamed or deleted, so `BEHAVIORAL_MODULE_EXEMPT[mod.type]` can '
    + 'never match and the entry buys nothing — delete it (and re-pin the ledger: '
    + '`flox activate -- task test:ledger:accept`).',
  ).toEqual([]);

  expect(
    Object.keys(BEHAVIORAL_SWEEP_EXEMPT).filter((k) => !inputKeyIsLive(k)).sort(),
    'STALE EXEMPTION: these BEHAVIORAL_SWEEP_EXEMPT keys name a `<moduleType>.<inputPortId>` pair '
    + 'that no longer exists in REGISTRY (module gone, or the INPUT port was renamed/dropped). The '
    + 'sweep can never look the key up, so it is a dead exemption that LOOKS like live coverage '
    + 'debt. If the port was renamed, do NOT blindly re-key it — re-run the port unexempted first, '
    + 'because the behaviour may have been fixed by the same change that renamed it. Then re-pin '
    + 'the ledger: `flox activate -- task test:ledger:accept`.',
  ).toEqual([]);

  // ── PERMANENT NEGATIVE CONTROL, BOTH DIRECTIONS ──
  // Runs on EVERY execution, not once at authoring time. Without it, an anchor
  // that silently resolved nothing (empty manifest, a refactor that made a
  // resolver return `true` unconditionally) prints the same empty array as a
  // genuinely clean tree — "no stale keys" and "never looked" are
  // indistinguishable from the output. So force both answers out of the SAME
  // resolvers the assertions above used.
  const liveModule = REGISTRY.find((m) => m.inputs.length > 0);
  expect(liveModule, 'NEGATIVE CONTROL: no REGISTRY module has an input port').toBeTruthy();
  const liveType = liveModule!.type;
  const livePort = liveModule!.inputs[0].id;

  expect(
    moduleKeyIsLive('__no_such_module__'),
    'NEGATIVE CONTROL (false leg): the module resolver called a non-existent module type LIVE — '
    + 'it accepts anything, so the stale-module assertion above is decoration.',
  ).toBe(false);
  expect(
    moduleKeyIsLive(liveType),
    `NEGATIVE CONTROL (true leg): the module resolver called the real module "${liveType}" STALE — `
    + 'it rejects everything, so it would have reddened on a clean tree.',
  ).toBe(true);
  expect(
    inputKeyIsLive('__no_such_module__.in'),
    'NEGATIVE CONTROL (false leg, module half): the input resolver called a port on a '
    + 'non-existent module LIVE.',
  ).toBe(false);
  expect(
    inputKeyIsLive(`${liveType}.__no_such_port__`),
    `NEGATIVE CONTROL (false leg, PORT half): the input resolver called "${liveType}.__no_such_port__" `
    + 'LIVE — it only checks the module and never looks at the port id, so a renamed input would '
    + 'never be caught. This is the exact leg that would have hidden the four dead keys.',
  ).toBe(false);
  expect(
    inputKeyIsLive(`${liveType}.${livePort}`),
    `NEGATIVE CONTROL (true leg): the input resolver called the real input "${liveType}.${livePort}" `
    + 'STALE — it rejects everything, so the empty stale-list above proves nothing.',
  ).toBe(true);
});

// TODO(behavioral-coverage, systemic fix — tracks the header note + the
// behavioral-coverage TODO in .github/workflows/ci.yml): the Class-A
// near-threshold entries above (cube*, dx7.poly, and
// the existing swolevco/rings families) all straddle a SINGLE universal delta threshold
// that is too coarse for subtle CV→audio effects. The right long-term fix is a
// MORE SENSITIVE / per-port-CALIBRATED metric (e.g. a pitch/zc-keyed metric for
// retrigger inputs, a per-transient peak/spectral metric for percussion, and
// per-port thresholds sized to each port's measured unperturbed-jitter floor)
// which would SHRINK this exempt list instead of growing it. The per-port
// exempt is the fast path to a reliable, low-flake gate today; the calibrated
// metric is the follow-up that lets these ports re-enter the sweep with real
// signal.

// ────────── Type-aware upstream sources for input drive ──────────
//
// Mirrors _per-module-per-port-shared.ts pickInputSource but uses a
// DIFFERENT source for `cv` to maximise the chance of an observable
// delta: BUGGLES.smooth swings ±5V slowly, big perturbation. NOISE
// for audio is loud enough to dominate any baseline DC. ACIDWARP for
// video moves every frame.
type InputSource = {
  node: SpawnNode;
  outPort: string;
  sourceType: string;
  extraNode?: SpawnNode;
  /** The cable extraNode → node. Default: NOISE.white → in. */
  extraEdge?: { from: string; to: string; type: string };
};

function pickInputSource(inputType: string, idPrefix: string): InputSource | null {
  switch (inputType) {
    case 'audio':
      return {
        node: { id: `${idPrefix}-noise`, type: 'noise', position: { x: 60, y: 60 }, domain: 'audio', params: { level: 0.6 } },
        outPort: 'white',
        sourceType: 'audio',
      };
    case 'cv':
    case 'pitch':
      // BUGGLES.smooth: self-clocking ±5V random CV. We boost `rate`
      // from the default 0.4 (~1.5 Hz) to 0.7 (~10 Hz) and drop
      // `smoothness` to 0.1 so the smooth output traverses its full
      // range within a single 800ms test window — otherwise an
      // unlucky run could sample BUGGLES while it's near 0V across
      // both the control and patched window, masking a real
      // perturbation. The chaos param adds jitter so the value
      // distribution covers more of ±5V per second.
      return {
        node: { id: `${idPrefix}-buggles`, type: 'buggles', position: { x: 60, y: 60 }, domain: 'audio', params: { rate: 0.7, smoothness: 0.1, chaos: 0.3 } },
        outPort: 'smooth',
        sourceType: 'cv',
      };
    case 'gate':
      // KRIA on the same 16th grid + bpm as the deleted SEQUENCER source.
      // populateAllSequencerSteps seeds its pattern in the harness so the
      // gate actually fires (an unseeded kria emits nothing).
      return {
        node: { id: `${idPrefix}-seq`, type: 'kria', position: { x: 60, y: 60 }, domain: 'audio', params: { bpm: 240, running: 1 } },
        outPort: 'gate1',
        sourceType: 'gate',
      };
    case 'video':
      // ACIDWARP self-runs and changes every frame — guaranteed
      // perturbation for any video consumer.
      return {
        node: { id: `${idPrefix}-acid`, type: 'acidwarp', position: { x: 60, y: 60 }, domain: 'video' },
        outPort: 'out',
        sourceType: 'video',
      };
    case 'mono-video':
      return {
        node: { id: `${idPrefix}-rast`, type: 'rasterize', position: { x: 280, y: 60 }, domain: 'audio' },
        outPort: 'out',
        sourceType: 'mono-video',
        extraNode: { id: `${idPrefix}-noiseR`, type: 'noise', position: { x: 60, y: 60 }, domain: 'audio', params: { level: 0.6 } },
      };
    // `image` deliberately has NO entry. It used to reuse the mono-video
    // source "because image upcasts from mono-video" — it does not, and never
    // did: mono-video is ANIMATED and image is STILL, so that is a reduction on
    // the motion axis, which `canConnect` refuses (#1780). The case was
    // unreachable (no def declares an `image` input today) so nothing failed,
    // but it would have built an edge the type rule forbids the first time one
    // appeared. Falling to `null` is the loud path: the caller either extends
    // this picker with a REAL still-image source or earns an
    // EXEMPT_INPUT_DRIVE entry with a reason.
    case 'polyPitchGate':
      return {
        // CARTESIAN clocked by KRIA, the pair pentemelodica.spec.ts plays.
        // This used to name KRIA's `pitch`, a port KRIA does not have, so every
        // poly row was driven by nothing.
        node: { id: `${idPrefix}-chords`, type: 'cartesian', position: { x: 60, y: 60 }, domain: 'audio' },
        outPort: 'pitch',
        sourceType: 'polyPitchGate',
        extraNode: { id: `${idPrefix}-seq`, type: 'kria', position: { x: 60, y: 400 }, domain: 'audio', params: { bpm: 240, running: 1 } },
        extraEdge: { from: 'gate1', to: 'clock', type: 'gate' },
      };
    default:
      return null;
  }
}

// ────────── Steady stimuli ──────────
//
// The generic cv source above is a small random walk, so it can leave a working
// input looking dead. A 0.01 Hz square holds one level for 50 s, far longer than
// a capture: +1 V on phase0, -1 V on phase180, the range cv ports document.
const steadyCv = (level: 'high' | 'low'): InputSource => ({
  node: { id: `up-steady-${level}`, type: 'lfo', position: { x: 60, y: 60 }, domain: 'audio',
    params: { rate: 0.01, shape: 2, depth: 0.5 } },
  outPort: level === 'high' ? 'phase0' : 'phase180',
  sourceType: 'cv',
});

/** Rows driven by a steady level, in the direction that gives the control the
 *  longer travel from its default. Every row here read INCONCLUSIVE on CI under
 *  the random walk (run 52028866026, five passes), or was within a hair of it. */
const STEADY_ROWS: Record<string, 'high' | 'low'> = {
  'adsr.decay': 'low',
  'beads.blend_cv': 'low', 'beads.density_cv': 'high', 'beads.feedback_cv': 'high',
  'beads.pitch': 'low', 'beads.pitch_cv': 'low', 'beads.reverb_cv': 'high',
  'beads.shape_cv': 'low', 'beads.size_cv': 'low', 'beads.time_cv': 'high',
  'clouds.blend_cv': 'low', 'clouds.density_cv': 'low', 'clouds.pitch': 'low',
  'clouds.pitch_cv': 'high', 'clouds.position_cv': 'low', 'clouds.size_cv': 'low',
  'clouds.texture_cv': 'low',
  'cofefve.drift_cv': 'high', 'cofefve.drive_cv': 'high', 'cofefve.duck_cv': 'high',
  'cofefve.feedback_cv': 'low', 'cofefve.lfo_cv': 'high', 'cofefve.mix_cv': 'high',
  'cofefve.pan_cv': 'high', 'cofefve.time_cv': 'low',
  'cymbal.accent_in': 'high', 'cymbal.air_cv': 'high', 'cymbal.bloom_cv': 'high',
  'cymbal.body_cv': 'high', 'cymbal.closed_decay_cv': 'high', 'cymbal.color_cv': 'low',
  'cymbal.crash_decay_cv': 'low', 'cymbal.crash_tune_cv': 'high', 'cymbal.damp_cv': 'low',
  'cymbal.drive_cv': 'high', 'cymbal.hpf_cv': 'high', 'cymbal.level_cv': 'low',
  'cymbal.noise_cv': 'high', 'cymbal.open_decay_cv': 'high', 'cymbal.pitch_cv': 'high',
  'cymbal.reso_cv': 'high', 'cymbal.ring_cv': 'high', 'cymbal.snap_cv': 'high',
  'cymbal.spread_cv': 'low', 'cymbal.tune_cv': 'high', 'cymbal.wash_cv': 'low',
  'cymbal.width_cv': 'high',
  'destroy.bits': 'low', 'destroy.wet': 'low',
  'destructor.mangle': 'low',
  'drummergirl.decay': 'low', 'drummergirl.pitch': 'low', 'drummergirl.shape': 'high', 'drummergirl.tone': 'high',
  'drummergirl.volume': 'low',
  'filter.res': 'high',
  'illogic.in2': 'high', 'illogic.in3': 'high', 'illogic.in4': 'high',
  'inwards.density': 'high', 'inwards.speed': 'high',
  'cymbal.choke_in': 'high', 'illogic.in1': 'high',
  'charlottesEchos.delay': 'high', 'delay.time': 'high',
  'karplus.accent_in': 'high', 'karplus.pitch': 'low', 'macrooscillator.level_cv': 'low', 'karplus.bright_cv': 'low', 'karplus.burst_cv': 'low',
  'karplus.color_cv': 'low', 'karplus.decay_cv': 'low', 'karplus.position_cv': 'high',
  'karplus.stiff_cv': 'high', 'karplus.tune_cv': 'high',
  'luma.bias': 'low', 'luma.contrast': 'low', 'luma.gamma': 'high',
  'luma.posterizeLevels': 'low',
  'mapper.threshold': 'low',
  'meowbox.decay': 'low', 'meowbox.level': 'low', 'meowbox.morph': 'high',
  'meowbox.pitch': 'low',
  'moog902.fcv': 'low',
  'moog904a.cutoff_cv': 'low', 'moog904a.reso_cv': 'high',
  'moog904b.cutoff_cv': 'low',
  'moogCp3.ext4': 'high',
  'peakstate.color_speed_cv': 'high', 'peakstate.complexity_cv': 'high', 'peakstate.speed_cv': 'high',
  'phases.length_cv': 'high',
  'qbrt.pingDecay': 'low', 'qbrt.resonance': 'low',
  'rasterize.cursor': 'high', 'rasterize.gain': 'high', 'rasterize.samplesPerFrame': 'low',
  'rasterize.wrap': 'high',
  'ringback.feedback': 'high', 'ringback.mix': 'low', 'ringback.size': 'high',
  'rings.level_cv': 'low', 'rings.model_cv': 'high', 'rings.note_cv': 'low',
  'rings.pitch': 'high',
  'sidecar.env_mag_cv': 'low', 'sidecar.input_level_cv': 'low',
  'snaredrum.accent_in': 'high', 'snaredrum.body_decay_cv': 'low', 'snaredrum.bounce_cv': 'high',
  'snaredrum.ceiling_cv': 'low', 'snaredrum.crack_cv': 'high', 'snaredrum.crack_tone_cv': 'low',
  'snaredrum.damp_cv': 'high', 'snaredrum.damping_cv': 'high', 'snaredrum.drive_cv': 'high',
  'snaredrum.hard_cv': 'high', 'snaredrum.head_decay_cv': 'low', 'snaredrum.humanize_cv': 'high',
  'snaredrum.level_cv': 'low', 'snaredrum.pitch_amt_cv': 'high', 'snaredrum.pitch_cv': 'high',
  'snaredrum.pitch_time_cv': 'low', 'snaredrum.spread_cv': 'low', 'snaredrum.tone_cv': 'low',
  'snaredrum.tune_cv': 'high', 'snaredrum.width_cv': 'high', 'snaredrum.wire_cv': 'low',
  'snaredrum.wire_decay_cv': 'low', 'snaredrum.wire_tone_cv': 'low',
  'sourcery.colorSkew': 'low', 'sourcery.rotate': 'low', 'sourcery.thresholdA': 'high',
  'sourcery.thresholdB': 'high',
  'swolevco.fm': 'high', 'swolevco.mod_pitch': 'high',
  'textmarquee.posX': 'low',
  'tiler.tile_cv': 'high',
  'vdelay.feedback_cv': 'low', 'vdelay.mix_cv': 'low', 'vdelay.time_cv': 'high',
  'videoMixer.amount1': 'low', 'videoMixer.amount2': 'high', 'videoMixer.amount3': 'high',
  'videoMixer.amount4': 'high',
  'warrensspectrum.center_cv': 'low', 'warrensspectrum.lock_cv': 'low', 'warrensspectrum.partials_cv': 'high',
  'warrensspectrum.pitch': 'high', 'warrensspectrum.residual_cv': 'high', 'warrensspectrum.shape_cv': 'high',
  'warrensspectrum.slice_cv': 'high',
  'warrensvisions.center_cv': 'low', 'warrensvisions.coherence_cv': 'low', 'warrensvisions.components_cv': 'low',
  'warrensvisions.drift_cv': 'high', 'warrensvisions.mix_cv': 'low', 'warrensvisions.residual_cv': 'high',
  'warrensvisions.shape_cv': 'high',
};

/** Which part of a row's patch is held still, so that the control under test is the
 *  only thing that moves. Keyed by module, or by row (a row replaces its module's
 *  entry). Applies to BOTH arms.
 *   tone      an effect processes a 261 Hz sine, not white noise;
 *   quiet     nothing plays into the module's audio inputs;
 *   strike    a voice is struck 40 times a second, so every capture holds the same
 *             part of the sound, instead of 4 times a second to a melody;
 *   undriven  nothing plays the voice but the input under test;
 *   still     the test picture does not move, and the random BUGGLES voltage is kept
 *             out of the module's other cv inputs;
 *   ungated   nothing pulses the module's own gate input, which is FREEZE on these. */
type Held = 'tone' | 'quiet' | 'strike' | 'undriven' | 'still' | 'ungated';
const HOLD_STILL: Record<string, readonly Held[]> = {
  beads: ['tone', 'ungated'], clouds: ['tone', 'ungated'],
  // Here the sine is the signal under test, so the other channel keeps its noise.
  'beads.in_l': ['ungated'], 'beads.in_r': ['ungated'], 'clouds.in_l': ['ungated'], 'clouds.in_r': ['ungated'],
  // Already reliable the way the rest of the sweep patches them.
  'clouds.blend_cv': [], 'cymbal.open_in': [], 'cymbal.open_decay_cv': [], 'cymbal.crash_decay_cv': [], 'snaredrum.gate_in': [],
  'cofefve.time_cv': ['tone'], 'cofefve.feedback_cv': ['tone'], 'cofefve.lfo_cv': ['tone'],
  'cofefve.drift_cv': ['tone'], 'cofefve.pan_cv': ['tone'], 'cofefve.clock': ['tone'],
  'ringback.size': ['tone'], 'sidecar.sc_r_in': ['tone'], 'sidecar.env_mag_cv': ['tone'],
  'moog904b.cutoff_cv': ['tone'], 'rasterize.samplesPerFrame': ['tone'],
  warrensspectrum: ['ungated'],
  karplus: ['strike'], cymbal: ['strike'], snaredrum: ['strike'], meowbox: ['strike'],
  drummergirl: ['strike'],
  // Pinged with nothing playing into it, the filter rings and dies away on its own.
  'qbrt.resonance': ['strike', 'quiet'], 'qbrt.pingDecay': ['strike', 'quiet'], 'qbrt.L': ['undriven'],
  'cymbal.closed_in': ['undriven'], 'macrooscillator.trig': ['undriven'], 'phases.loop': ['undriven'],
  'snaredrum.bounce_cv': ['undriven'], 'snaredrum.humanize_cv': ['undriven'], 'snaredrum.spread_cv': ['undriven'],
  destructor: ['still'], luma: ['still'], mapper: ['still'], lushgarden: ['still'], sourcery: ['still'], tiler: ['still'],
  vdelay: ['still'], videoMixer: ['still'], shapegen: ['still'], warrensvisions: ['still', 'ungated'],
  // A freeze shows only against a picture that moves.
  'warrensvisions.gate': ['ungated'],
};
/** Gate inputs held open while a row is measured. These three shape the drum ROLL,
 *  which sounds only while GATE is high; a single strike ignores them. */
const HELD_GATE: Record<string, string> = {
  'snaredrum.bounce_cv': 'gate_in', 'snaredrum.humanize_cv': 'gate_in', 'snaredrum.spread_cv': 'gate_in',
};
/** Strikes a second for the 'strike' rows. CYMBAL's metal and SNARE DRUM's head ring
 *  unevenly, so those need several hits in every capture. */
const STRIKE_HZ: Record<string, number> = { cymbal: 100, snaredrum: 100 };
const holds = (type: string, port: string, what: Held): boolean =>
  (HOLD_STILL[`${type}.${port}`] ?? HOLD_STILL[type] ?? []).includes(what);

const STILL_PICTURE: InputSource = {
  node: { id: 'up-still', type: 'acidwarp', position: { x: 60, y: 60 }, domain: 'video', params: { speed: 0 } },
  outPort: 'out',
  sourceType: 'video',
};

/** A gate that rises `hz` times a second. */
const pulses = (id: string, hz: number): InputSource => ({
  node: { id, type: 'lfo', position: { x: 60, y: 60 }, domain: 'audio', params: { rate: hz, shape: 2, depth: 1 } },
  outPort: 'phase0',
  sourceType: 'cv',
});

/** MEOWBOX and DRUMMERGIRL release only when their gate is exactly 0, and an LFO's low half is -1, so
 *  their strikes come from a clock: 300 BPM, eight to the beat, is the same 40 Hz. */
const strikeFor = (type: string, id: string): InputSource => type === 'meowbox' || type === 'drummergirl'
  ? { node: { id, type: 'timelorde', position: { x: 60, y: 60 }, domain: 'audio', params: { bpm: 300 } }, outPort: '8x', sourceType: 'gate' }
  : pulses(id, STRIKE_HZ[type] ?? 40);

/** A 261 Hz sine: unmistakable beside the white noise the sweep feeds a stereo
 *  module's other channel. */
const TONE: InputSource = {
  node: { id: 'up-tone', type: 'analogVco', position: { x: 60, y: 60 }, domain: 'audio' },
  outPort: 'sine',
  sourceType: 'audio',
};
/** The RIGHT inputs. Each is observed on its own right output
 *  (BEHAVIORAL_OBSERVED_OUTPUT_BY_PORT); the left one is not meant to move. */
const RIGHT_CHANNEL_ROWS: Record<string, string> = {
  'beads.in_r': 'out_r', 'charlottesEchos.R': 'R', 'clouds.in_r': 'out_r', 'cofefve.inR': 'outR',
  'qbrt.R': 'R', 'ringback.in_r': 'out_r', 'sidecar.audio_r_in': 'audio_r_out', 'vstFx.in_r': 'out_r',
};

// ────────── Per-PORT TEST-input source override ──────────
//
// `pickInputSource(port.type, …)` picks a GENERIC type-appropriate source for
// the port under test (NOISE for audio, BUGGLES for cv, a 4-Hz SEQUENCER for
// gate, …). For a few ports that generic source can't expose the test-input's
// effect on the observed output — keyed `<moduleType>.<testPortId>`, an entry
// here REPLACES the generic test-input source for that one port:
//
//   moog911a.trig1 — the 911A is a TRIGGER DELAY: a rising edge on trig1 emits
//     a ~1 ms ONE-SHOT pulse on out1 (TRIGGER_DELAY_PULSE_S), NOT a held gate.
//     The generic gate source is a 4-Hz SEQUENCER (and the harness caps the
//     sequencer at bpm 300 = exactly 20 Hz), so the resulting out1 pulses sit
//     AT/BELOW the 50 ms scope-window's pulse-density boundary → a C=P=0.000
//     scheduler race (the BEHAVIORAL_SWEEP_EXEMPT note diagnosed this). A FAST
//     LFO SQUARE (shape=2 = pure square per lfo.ts's morph(); depth=1 → ±2
//     swing crossing the 0.5 gate threshold; rate=50 Hz) fires a rising edge
//     every 20 ms, so with delay1 pinned to the 2 ms minimum (see
//     BEHAVIORAL_PORT_PARAMS) out1 becomes a 50-Hz train of 1 ms pulses —
//     EVERY 50 ms scope window holds 2-3 pulses → out1 reads ~0.14-0.22 RMS
//     against a SILENT control (trig1 unpatched → out1 = 0). A clean, dense,
//     deterministic silent-vs-pulsing delta. (trig2 → out2 only, which the
//     first-output sink can't see → per-port exempt; see BEHAVIORAL_SWEEP_EXEMPT.)
// Hold +1 V throughout a capture. The default random walk can average
// back to C4 on pitch and barely leave the same transect on spread.
const ridgeStep: InputSource = {
  node: { id: 'up-ridge', type: 'lfo', position: { x: 60, y: 60 }, domain: 'audio',
    params: { rate: 0.01, shape: 2, depth: 0.5 } },
  outPort: 'phase0', sourceType: 'cv',
};

const BEHAVIORAL_PORT_TEST_SOURCE: Record<string, InputSource> = {
  ...Object.fromEntries(Object.entries(STEADY_ROWS).map(([row, level]) => [row, steadyCv(level)])),
  ...Object.fromEntries(Object.keys(RIGHT_CHANNEL_ROWS).map((row) => [row, TONE])),
  // MOOG994's two multiples are separate: b_in feeds b1..b3 only.
  'moog994.b_in': TONE,
  'cofefve.clock': pulses('up-clock', 16),
  'ninelives.reset': pulses('up-reset', 100),
  'moog960.clock': pulses('up-clock', 50), 'moog960.start': pulses('up-start', 50), 'moog960.stop': pulses('up-stop', 50),
  'holidayCheer.clock': pulses('up-clock', 50), 'holidayCheer.reset': pulses('up-reset', 50),
  'phases.loop': pulses('up-loop', 50), 'phases.phase_trigger': pulses('up-jump', 200), 'phases.reverse': pulses('up-reverse', 50),
  'macrooscillator.trig': pulses('up-trig', 40),
  // Cleared twenty times a second, the bed stays bare; unpatched, it fills.
  'lushgarden.reset': pulses('up-reset', 20),
  // Text that moves without crossing an edge leaves the picture's statistics alone.
  // A marquee starts its lap off screen, so a very slow one (+0.02 V) is still
  // coming in while the unpatched text sits whole in the middle.
  'textmarquee.scrollX': {
    node: { id: 'up-crawl', type: 'lfo', position: { x: 60, y: 60 }, domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.01 } },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // Gravity counts clock pulses, so a fast clock drops pieces fast.
  'seqtris.clock': {
    node: { id: 'up-seqtris-clock', type: 'lfo', position: { x: 60, y: 60 }, domain: 'audio',
      params: { rate: 50, shape: 2, depth: 0.5 } },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'ridgeline.pitch': ridgeStep,
  'ridgeline.morph_cv': ridgeStep,
  'ridgeline.spread_cv': ridgeStep,
  'ridgeline.fold_cv': ridgeStep,
  'ridgeline.fm': {
    node: { id: 'up-ridge-fm', type: 'analogVco', position: { x: 60, y: 60 }, domain: 'audio',
      params: { tune: -12 } },
    outPort: 'sine', sourceType: 'audio',
  },
  // ADSR release — a TIME CV on a GATE consumer, and the generic BUGGLES walk
  // cannot expose it. Two facts about ADSR make this port structurally
  // different from a plain CV scaler:
  //
  //  1. `release` is observable ONLY during the gate-OFF window. ADSR is a
  //     level-sensitive gate consumer: while the ctx-gate (240 BPM = 4 Hz,
  //     gateLength 0.5) is HIGH the envelope is running attack→decay→sustain
  //     and the release time is not in the signal path at all. So the CV can
  //     only move ~half the cycle, and only in the tail.
  //  2. The scope sink observes a 50 ms window (`timeMs: 50` → 2048 samples)
  //     of a 250 ms gate cycle, 5× at 150 ms. Each snapshot sees ONE phase of
  //     the envelope, and the phase it lands on is scheduling-dependent.
  //
  // On top of that, BUGGLES.smooth is a CORRELATED random walk starting from
  // 0V: `nextStepped` moves at most ±0.2 per woggle at chaos 0.3 and is scaled
  // by the default level=0.7, so over an 800 ms window it wanders only
  // ±~0.15 V (the same figure measured for tomtom.bend_cv below). Its PRNG is
  // seeded from the node id, so the value SEQUENCE is deterministic — but the
  // woggle scheduler runs off setTimeout, so WHICH values are in effect during
  // the 5 reads is pure timing. Net effect: the release time moves by ×1.4 at
  // best, in a random direction, at a random phase.
  //
  // MEASURED (local, 8 snapshots each, sustain 0.6 / release 0.2 s):
  //   control (unpatched)  mean rms 0.858
  //   BUGGLES              mean rms 0.857  → Δμrms 0.004   ← BELOW the 0.010 floor
  //   this LFO source      mean rms 0.616  → Δμrms 0.242   ← 24× the floor
  // and on CI the BUGGLES-driven Δμrms sampled a 0.001–0.098 distribution
  // STRADDLING the floor across ~35 main runs — i.e. a coin flip, which is
  // exactly how main went red on 43e092f2 (run 30408249284).
  //
  // The fix is a DETERMINISTIC full-scale CV, the same remedy the tomtom /
  // clap TIME-CV entries below already use. A SQUARE LFO at the rate floor
  // (0.01 Hz = a 100 s period) is constant for its first HALF cycle — 50 s,
  // versus the ~5 s from node creation to the last read — so it is a steady DC
  // for the whole observation, with no phase lottery and no PRNG.
  //   * `phase180` (not phase0) picks the NEGATIVE half: measured phase0 =
  //     +1 V and phase180 = −1 V at t=0. Sign matters and is not cosmetic —
  //     release is LOG-scaled (knob × 100^(cv/2)), and the two directions are
  //     wildly asymmetric against a 125 ms gate-off window. +1 V stretches
  //     release 0.2 s → 2 s, but a tail that was only falling to 0.225 now
  //     barely falls at all: Δμrms ≈ 0.02, still at the floor. −1 V collapses
  //     it 0.2 s → 0.02 s, so the envelope reaches TRUE ZERO ~20 ms into every
  //     gate-off window and holds there — every snapshot's min goes 0.004 →
  //     0.000 and rms drops hard. One-directional, so nothing cancels in the
  //     mean.
  //   * `depth: 0.5` is unity per lfo.ts (0.5 → ±1 swing), i.e. exactly the
  //     ±1 V the port documents. depth 1 (±2 V) measured WEAKER (Δμrms 0.246
  //     vs 0.284) because the log LUT clamps past ±1 — canonical amplitude is
  //     also the strongest one.
  //   * `shape: 2` = pure square per lfo.ts's morph().
  // Three independent metrics now clear together (rms mean, rms range, crest
  // mean), each by 10×+. Negative control: depth 0 (a wired, emitting, but
  // INFORMATION-FREE source) returns the delta to ~0 and the assertion fails —
  // see the PR body.
  'adsr.release': {
    node: {
      id: 'up-release-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase180',
    sourceType: 'cv',
  },
  // analogVco.pitch — UN-PARKED from FLAKE_PARK_1847 (#1847). The recorded CI
  // first-attempt failure, verbatim (behavioral smoke, run 32136080530):
  //
  //   analogVco.pitch (type=pitch) -> sine (type=audio): NO observable delta
  //   C(rms=0.706+/-0.008 zc=22+/-1 cent=263+/-2Hz  crest=1.42+/-0.02)
  //   P(rms=0.707+/-0.006 zc=23+/-4 cent=259+/-25Hz crest=1.42+/-0.01)
  //   Dmu(rms=0.000 peak=0.000 zc=1 cent=4Hz crest=0.00) | z=0.0sigma
  //
  // READ THE SPREADS, NOT THE MEANS. The patched arm's centroid scatter is
  // +/-25 Hz against the control's +/-2 Hz — the pitch input was WORKING, it
  // was moving the oscillator around. What it was NOT doing is moving the
  // MEAN, and the mean is what the detector compares. That is the exact
  // BUGGLES.smooth failure already written up on 'adsr.release' above: the
  // generic cv/pitch source is a setTimeout-scheduled correlated random walk,
  // so the perturbation's size and SIGN are a timing lottery. Here it is worse
  // than for a scaler, because analogVco's pitch is V/OCT around 261.626 Hz
  // (`261.626 * 2^(v/oct + tune/12 + ...)`, the def's own pitch-page hint): a
  // zero-mean walk about 0 V is a zero-mean walk about the CONTROL's operating
  // point, so Dmu(centroid) averages to nothing BY CONSTRUCTION and the row's
  // verdict is decided by where the walk happened to sit during the 9 captures.
  //
  // Same remedy as every other entry here: a DETERMINISTIC full-scale DC. A
  // square LFO at the 0.01 Hz rate floor is a 100 s period, so its first half
  // cycle is a steady DC for the whole ~5 s observation — no PRNG, no phase
  // lottery. `phase0` is the POSITIVE half (measured +1 V at t=0 in the
  // adsr.release calibration), and +1 V on a V/oct input is exactly one octave:
  // 261.6 Hz -> 523.3 Hz, i.e. the centroid DOUBLES and the zero-crossing count
  // doubles with it. One-directional, so nothing cancels in the mean.
  'analogVco.pitch': {
    node: {
      id: 'up-pitch-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // lfo.depth_cv — UN-PARKED from FLAKE_PARK_1847 (#1847). The recorded CI
  // first-attempt failure, verbatim (behavioral smoke, runs 32136080530 and
  // 32083832713):
  //
  //   lfo.depth_cv (type=cv) -> phase0 (type=cv): NO observable delta
  //   C(rms=0.212+/-0.107 zc=0+/-0 cent=89+/-20Hz crest=1.73+/-0.72)
  //   P(rms=0.208+/-0.112 zc=0+/-0 cent=94+/-38Hz crest=1.73+/-0.75)
  //   Dmu(rms=0.004 peak=0.005 zc=0 cent=5Hz crest=0.01) | z=0.0sigma
  //
  // TWO independent defects, and BOTH sides of the comparison carry one:
  //
  //  1. THE STIMULUS is the same BUGGLES.smooth random walk as above. Over the
  //     observation it wanders only about +/-0.15 V (the figure measured on
  //     'adsr.release'), and depth_cv is documented as "+/-1 sweeps depth across
  //     HALF its 0-1 range" — so the walk moves depth by at most +/-0.075 around
  //     the 0.5 unity default, in a random direction. A sub-8 % amplitude nudge.
  //
  //  2. THE OBSERVABLE's own null is enormous, which no stimulus can fix. The
  //     SUT is an LFO at its default rate of 1 Hz and the scope sink reads a
  //     50 ms window: that is 1/20 of a cycle, so each capture is a near-DC
  //     sample of a slow wave at whatever phase it lands on. The control arm's
  //     OWN scatter is +/-0.107 rms on a mean of 0.212 — FIFTY PERCENT relative
  //     — and the row passes only when its delta clears that scatter. This half
  //     is why lfo is the most-observed park in the census (14 hits): a wide
  //     null makes every verdict a coin flip regardless of the input.
  //
  // Fixing only (1) would leave a ~2 sigma row. Both are fixed:
  //   * the stimulus becomes the deterministic 0.01 Hz square DC used
  //     throughout this map, on `phase180` = the NEGATIVE half (-1 V), which
  //     drives depth 0.5 -> 0.0 = "still (flat)" per the def's own depth doc.
  //     The patched tap goes to a FLAT LINE. One-directional and total.
  //   * BEHAVIORAL_PORT_PARAMS['lfo.depth_cv'] pins the SUT's own rate high so
  //     the 50 ms window contains whole cycles instead of a phase sample, which
  //     collapses the control arm's scatter. See that entry.
  'lfo.depth_cv': {
    node: {
      id: 'up-depth-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase180',
    sourceType: 'cv',
  },
  // lfo.shape / lfo.rate / lfo.clock — the same two defects as lfo.depth_cv
  // above, on the three ports that fix left out. The CI failure (run
  // 52012042810, first attempt):
  //
  //   lfo.shape (type=cv) -> phase0 (type=cv): NO observable delta
  //   C(rms=0.223+/-0.097 crest=1.66+/-0.89)  P(rms=0.216+/-0.106 crest=1.67+/-0.75)
  //
  // The retry did not detect shape either: it read INCONCLUSIVE, which the sweep
  // printed and accepted until _behavioral-verdict.ts. Across 80 CI jobs shape was
  // a PASS in 2.
  //   * THE STIMULUS was the BUGGLES walk, a few percent of the morph range.
  //   * THE OBSERVABLE was a fragment of a 1 Hz cycle. Off the clock row,
  //     the context sequencer patched into `clock` also keeps resetting the
  //     phase, so a capture sees mostly the START of the cycle.
  // Each port now gets a steady +/-1 V or a fast clock, and
  // BEHAVIORAL_PORT_PARAMS runs the LFO under test fast enough to show whole
  // cycles. These entries are keyed to lfo.* only: no other module's row moves,
  // and DOOM (owner approval only) is not touched.
  //
  // shape: +1 V moves saw (rms 0.577, crest 1.73) to square (rms 1, crest 1).
  // A square's level is the same at every phase, so where a capture lands
  // cannot matter.
  'lfo.shape': {
    node: {
      id: 'up-shape-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // rate: -1 V (phase180) divides the rate by 100, so 40 Hz becomes 0.4 Hz and
  // the tap all but stops.
  'lfo.rate': {
    node: {
      id: 'up-rate-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase180',
    sourceType: 'cv',
  },
  // clock: a 100 Hz square resets a 25 Hz saw every quarter cycle, so it only
  // ever draws the bottom of its ramp (-1 to -0.5): rms 0.577 -> 0.76.
  'lfo.clock': {
    node: {
      id: 'up-clock-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 100, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // ANALOGLOGICMATHS a / b / attA_cv / attB_cv — all four for the same reason,
  // and the reason is the one already written up on 'adsr.release' above: the
  // generic cv test source is BUGGLES.smooth, a setTimeout-scheduled random
  // walk, so the perturbation's SIZE and SIGN are a timing lottery. Here BOTH
  // sides were a lottery — the CV *context* is a second BUGGLES (fixed by the
  // module-level BEHAVIORAL_PORT_CONTEXT_SOURCE entry, which see for the
  // measured control-vs-control numbers).
  //
  // A constant is the right stimulus for all four: a square LFO at the 0.01 Hz
  // rate FLOOR is a 100 s period, so its first half-cycle (50 s) is a steady DC
  // across the ~5 s from node creation to the last read. phase0 measures +1 V
  // (phase180 is the −1 V tap — see the adsr.release note). depth 0.5 = unity
  // ±1 V per lfo.ts, which is exactly the range these ports document.
  //
  // With the 80 Hz sine context S (±1 V) and attA=attB=0.5:
  //   a / b       control  sum = tanh(0.5·S)        — bipolar, crosses zero
  //               patched  sum = tanh(0.5 + 0.5·S)  — DC-offset, NEVER negative
  //     so rms rises AND the zero-crossing count collapses: two independent
  //     metrics move, in a fixed direction, with no phase relationship between
  //     source and context to get unlucky about.
  //   attA_cv /   control  sum = tanh(1.0·S)   (a and b carry the SAME S)
  //   attB_cv     patched  attenuvert 0.5 → 1.0 (clamped from 1.5), so
  //               sum = tanh(1.5·S) — more tanh saturation, so rms AND crest
  //     move together. +1 V (not −1 V) on purpose: −1 V drives the attenuvert
  //     to −0.5, which makes a·attA + b·attB EXACTLY cancel and the output
  //     degenerate to digital silence. That is a bigger delta but a worse test
  //     — every metric on a 0.000 buffer is trivially "different", which is
  //     indistinguishable from the module having died. Keep both arms audible.
  'analogLogicMaths.a': {
    node: {
      id: 'up-a-lfodc',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'analogLogicMaths.b': {
    node: {
      id: 'up-b-lfodc',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'analogLogicMaths.attA_cv': {
    node: {
      id: 'up-attacv-lfodc',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'analogLogicMaths.attB_cv': {
    node: {
      id: 'up-attbcv-lfodc',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'moog911a.trig1': {
    node: {
      id: 'up-trig1-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 50, shape: 2, depth: 1 },
    },
    outPort: 'phase0',
    sourceType: 'gate',
  },
  // TOM DRUM bend_cv / decay_cv — both are DEPTH/TIME CVs on a percussive
  // voice whose effect the generic BUGGLES walk (±~0.15 V excursions, and
  // half of them clamped: bend depth can't go below 0 from the pinned
  // bend_amt=0 control) regularly fails to expose within the 800 ms window
  // (measured: patched cent range flips 8↔32 Hz run-to-run → 4-5/5 flaky).
  // A deterministic ±1 V SINE (depth=0.5 → ±1 swing; shape=0 = sine per
  // lfo.ts morph(); 3 Hz ≈ the 4 Hz strike train's beat neighbor, so
  // successive strikes sample DIFFERENT phases of the swing) exercises the
  // FULL calibrated CV range every window: bend_cv sweeps 0→24 st of attack
  // chirp (cent/zc range explodes vs the stable-pitch control), decay_cv
  // sweeps the tail ×¼→×4 (per-window rms/crest range widens).
  'tomtom.bend_cv': {
    node: {
      id: 'up-bendcv-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'tomtom.decay_cv': {
    node: {
      id: 'up-decaycv-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // CLAP tone_cv / tail_cv / spread_cv — octave-law CVs on a percussive
  // noise voice whose effect the generic BUGGLES walk (±~0.15 V
  // excursions) under-exercises within the 800 ms window. A deterministic
  // ±1 V SINE (depth=0.5 → ±1 swing; shape=0 = sine per lfo.ts morph();
  // 3 Hz ≈ the 4 Hz strike train's beat neighbor, so successive strikes +
  // windows sample DIFFERENT phases of the swing) exercises the FULL
  // calibrated CV range every window: tone_cv sweeps the band center
  // 400→3000 Hz (zc/centroid range explodes vs the pinned narrow-band
  // control), tail_cv sweeps the room ×¼→×4 (per-window rms/crest range
  // widens), spread_cv re-latches each strike's burst grid 4→25 ms
  // (attack-window crest/rms range widens).
  'clap.tone_cv': {
    node: {
      id: 'up-tonecv-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'clap.tail_cv': {
    node: {
      id: 'up-tailcv-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'clap.spread_cv': {
    node: {
      id: 'up-spreadcv-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // TIDY VCO pwm_cv / drive_cv — full-swing CVs (±0.45 duty/V, ±1 V =
  // whole DRIVE range) that the generic walk's small excursions
  // under-exercise: the same deterministic ±1 V sine as clap's octave-law
  // ports. pwm_cv sweeps the pulse duty across most of 0.05..0.95 (zc +
  // even-harmonic centroid churn vs the pinned pw=0.25 control); drive_cv
  // sweeps the loudness-compensated tanh stage 0→1 (crest collapses +
  // centroid rises as the wave squares up).
  'tidyVco.pwm_cv': {
    node: {
      id: 'up-tvpwm-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'tidyVco.drive_cv': {
    node: {
      id: 'up-tvdrive-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // TIDY VCO fold_cv / sym_cv — full-swing wavefolder CVs that the generic
  // walk under-exercises: the same deterministic ±1 V sine as the pwm/drive
  // ports. fold_cv sweeps the fold amount around the control's fold=0.5
  // (harmonic thicket + stereo decorrelation churn); sym_cv sweeps the
  // fold-input DC bias (even-harmonic content — audible because the control
  // holds fold engaged).
  'tidyVco.fold_cv': {
    node: {
      id: 'up-tvfold-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  'tidyVco.sym_cv': {
    node: {
      id: 'up-tvsym-lfo',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 3, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
  // RESOFILTER reso_cv — the row that put this whole calibration exercise on the
  // board. It sat in the `behavioral smoke (required subset)` job (see the
  // grep-anchoring note in ci.yml) passing on NOISE, not on signal.
  //
  // THE DIAGNOSIS, measured rather than argued. Across 5 control + 5 patched
  // spawns of the SHIPPED configuration (BUGGLES.smooth on reso_cv, defaults on
  // the SUT) EVERY metric's control and patched populations OVERLAP:
  //
  //   rmsMean    C 0.0475-0.0519  P 0.0501-0.0520   Δμ 0.0019  ← floor 0.01, 5× short
  //   centMean   C  321-368 Hz    P  318-373 Hz     Δμ 0.35 Hz ← floor 30
  //   zcMean     C   80.6-86.0    P   76.8-82.8     Δμ 1.96    ← floor 8
  //
  // …while the RANGE metrics scatter WIDER than their own floors — control
  // centroid-range spans 52-216 Hz against a 60 Hz floor on the delta, control
  // zc-range 12-22 against a floor of 20 — so two draws of the SAME condition
  // routinely differ by more than the decision threshold. Nine OR-ed floors on
  // metrics that noisy pass largely by chance; the green runs were green on the
  // white-noise bed. See BEHAVIORAL_DECIDING_METRICS['resofilter.reso_cv'] for
  // the full per-metric control-scatter table.
  //
  // ROOT CAUSE of the missing signal: BUGGLES.smooth is a correlated random walk
  // from 0 V whose steps are ±0.2 max at chaos 0.3, scaled by level 0.7 — the
  // same ±~0.15 V excursion documented on adsr.release / tomtom.bend_cv above.
  // Resonance is a linear 0..1 param, so ±0.15 V moves it by ±0.075 around the
  // knob: damping k = 2−2r barely changes and the filter's output level barely
  // changes with it. The port is fine; the STIMULUS was ~7 % of the range the
  // port declares.
  //
  // THE FIX is the same remedy the entries above use — a DETERMINISTIC full-scale
  // CV. A SQUARE LFO at the rate floor (0.01 Hz = 100 s period) is constant for
  // its first half-cycle (50 s vs the ~5 s from node creation to the last read),
  // so it is a steady DC for the whole observation: no phase lottery, no PRNG.
  //   * `phase0` (not phase180) picks the POSITIVE half — measured +1 V at t=0.
  //     Sign is load-bearing: resonance UP is what makes the filter ring, and
  //     with the knob at 0.45 (BEHAVIORAL_PARAMS.resofilter) +1 V lands r=0.95,
  //     Q ≈ 10. −1 V would land r=0 (k=2, Q=0.5), a much smaller move away from
  //     the knob and in the direction where the output only gets duller.
  //   * `depth: 0.5` is unity per lfo.ts (0.5 → ±1 swing) = exactly the ±1 V the
  //     cv cable documents.
  //   * `shape: 2` = pure square per lfo.ts's morph().
  //
  // MEASURED with this source (5 control + 5 patched spawns, local):
  //   rmsMean   C 0.0543-0.0600 → P 0.1663-0.1911  worst pair Δ 0.1063 = 10.6× floor
  //   peakMean  C 0.1636-0.1782 → P 0.4742-0.5904  worst pair Δ 0.2960 = 14.8× floor
  // Both populations fully SEPARATED — the smallest control↔patched gap over all
  // 25 draw pairings is still an order of magnitude past the floor, versus the
  // shipped configuration where the two populations interleave.
  //
  // NEGATIVE CONTROL (`depth: 0` — a wired, spawned, EMITTING but information-
  // free source, 5×5): Δμrms 0.0001, Δμpeak 0.0067 — both an order of magnitude
  // UNDER their floors, so the row goes red. That is the leg the old
  // configuration could not pass: with the full 13-term OR the same depth-0
  // negative control still had draws whose centroid-range differed by 165 Hz
  // (control 107-349 Hz) against a 60 Hz floor, i.e. it could have passed on
  // nothing at all.
  'resofilter.reso_cv': {
    node: {
      id: 'up-resocv-lfosq',
      type: 'lfo',
      position: { x: 60, y: 60 },
      domain: 'audio',
      params: { rate: 0.01, shape: 2, depth: 0.5 },
    },
    outPort: 'phase0',
    sourceType: 'cv',
  },
};

// ────────── Per-PORT context-source override ──────────
//
// `buildContextEdges` feeds a generic context source (BUGGLES.smooth for
// CV utilities, NOISE for audio effects, ACIDWARP for video) into the
// SUT's NON-test inputs in BOTH the control + patched runs. For most
// modules that's correct, but a few ports need a SPECIFIC context shape
// to expose the test-input's effect:
//
//   sampleHold.gate_in — the SUT's `cv_in` is the "context" input here
//     (it's wired in both runs). With the default BUGGLES.smooth random
//     walk on cv_in, the CONTROL (gate unpatched → continuous quantizer/
//     pass-through) reads the live BUGGLES walk, and the PATCHED (gate
//     driven → sample & hold) reads a STAIRCASE sampled from that SAME
//     walk — but a staircase sampled from a random walk has nearly the
//     same RMS/variance as the walk itself, so no reliable delta. Drive
//     cv_in with a FAST SAW RAMP instead (LFO shape=1 = saw, rate=20 Hz):
//     the CONTROL cv_out is a continuously-ramping sawtooth (high crest +
//     wide per-window range), while the PATCHED cv_out is a held-flat
//     staircase (the latch holds each sampled level between gate edges →
//     near-DC inside a 50 ms scope window) — a clearly different waveform
//     shape (crest + range delta). This is the same "make the held value
//     differ from the continuous pass-through" property the dedicated
//     sample-hold.test.ts (latch vs continuous) asserts at the DSP level,
//     realized here as ramp-vs-staircase.
//
// Keyed `<moduleType>.<testPortId>` → the override source for the CV
// context input. The override replaces the BUGGLES.smooth source that
// would otherwise drive the SUT's primary CV input(s).
interface ContextCvOverride {
  /** Node spawned as the cv-context source (id is fixed to 'ctx-buggles'
   *  so buildContextEdges' existing edge wiring is reused). */
  node: SpawnNode;
  /** Output port on that node carrying the CV. */
  outPort: string;
}
// ────────── Held-note driver modules ──────────
//
// Modules whose observed audio output's SPECTRUM swings with the driven pitch,
// so the default 4-note driver arpeggio (60/64/67/72) injects a ±600-2800 Hz
// centroid baseline swing that HIDES the footprint of the CV scalers under test.
// For these the driver sequencer plays ONE constant note (see
// populateAllSequencerSteps' heldNoteDriver branch) → a STABLE centroid baseline
// against which cutoff/res/etc. CV is the only variable.
const BEHAVIORAL_HELD_NOTE_DRIVER = new Set<string>([
  // treeohvox — TB-303 voice (Open303). The audio_out spectral centroid is
  // dominated by the played pitch; a held C3 keeps the baseline stable so the
  // filter/envelope CV scalers register.
  'treeohvox',
]);

const BEHAVIORAL_PORT_CONTEXT_SOURCE: Record<string, ContextCvOverride> = {
  // SAMPLE & HOLD: drive cv_in with a FAST LFO SAW ramp (shape=2) at 20 Hz.
  // The canonical scope sink reads a ~50 ms window, so the ramp must be fast
  // enough that ONE 50 ms snapshot captures a full sawtooth cycle — the
  // CONTINUOUS pass-through (CONTROL, gate unpatched → quantizer mode, see
  // sample-hold.ts) then reads a ramping sawtooth (AC content: many
  // zero-crossings / high crest / wide range), while the SAMPLE & HELD
  // output (PATCHED, gate driven at 4 Hz → the latch holds each sampled
  // level flat between the ~250 ms-apart gate edges) reads a flat-held DC
  // within most 50 ms windows (near-zero AC). That waveform-shape contrast
  // (zc / crest / range) is the observable delta — the same "held differs
  // from continuous" property sample-hold.test.ts asserts at the DSP level,
  // realized here as ramp-vs-staircase. depth=1 swings the full range. At a
  // 2 Hz ramp (too slow) BOTH read as flat DC inside the 50 ms window → no
  // delta; 20 Hz fixes that. shape=1 is the SAW end of the LFO morph axis
  // (sine→saw→square: shape=0 sine, 1 saw, 2 SQUARE — see lfo.ts morph()); a
  // square (shape=2) would pass through as a square in BOTH arms (no
  // ramp-vs-staircase contrast), so shape MUST be 1 for the saw RAMP.
  'sampleHold.gate_in': {
    node: {
      id: 'ctx-buggles',
      type: 'lfo',
      position: { x: 60, y: 740 },
      domain: 'audio',
      params: { rate: 20, shape: 1, depth: 1 },
    },
    outPort: 'phase0',
  },
  // ANALOGLOGICMATHS — a MODULE-level entry (see contextCvSourceFor): all four
  // of its ports want the same deterministic context, so keying each one
  // separately would be four copies of this comment.
  //
  // WHY the default BUGGLES context cannot work here. ALM is a pure CV utility,
  // so buildContextEdges fans BUGGLES.smooth into every primary cv input that
  // isn't under test — i.e. the CONTROL's entire observable output is a random
  // walk. BUGGLES's PRNG is seeded from the node id, so the value SEQUENCE is
  // deterministic, but the woggle scheduler runs off setTimeout, so WHICH
  // values are in effect during the 5 reads is pure main-thread timing. That is
  // the SAME mechanism already documented on BEHAVIORAL_PORT_TEST_SOURCE
  // ['adsr.release'] — and it lands the same way: a coin flip on a loaded
  // runner.
  //
  // The walk's correlation time (~1/0.6 Hz ≈ 1.7 s) is 30× LONGER than the
  // 50 ms scope window, so each window's rms is a sample of the walk's position
  // rather than a property of the module. Measured on main @ 7d048c01 (run
  // 30842128606, shard 1/6) the CONTROL's own rms for the identical patch read
  // 0.079 / 0.096 / 0.137 / 0.164 / 0.166 / 0.175 across attempts, and
  // attB_cv's Δμrms sampled 0.000 and 0.105 on the SAME commit — straddling
  // the 0.01 floor in both directions, which is how the row went red.
  //
  // The fix is a source whose correlation time is SHORTER than the observation
  // window instead of longer: an 80 Hz sine puts ~4 full cycles inside every
  // 50 ms read, so the window statistics are the same no matter WHEN the window
  // opens. That is renderer/load-independent BY CONSTRUCTION rather than by
  // tuning — the CV-domain form of CLAUDE.md's "count frames, don't wait ms".
  // depth 0.5 = unity ±1 V per lfo.ts; shape 0 = pure sine per morph().
  //
  // NEGATIVE CONTROL (BEHAVIORAL_NEGATIVE_CONTROL=1, which re-runs the control
  // patch as BOTH arms — see the PERTURBATION EDGE block in the per-port loop):
  // the walk gave a control-vs-control Δμrms that reached 0.0104 and FIRED the
  // 0.01 rmsMean floor — the harness reporting "this port perturbs the output"
  // about a patch containing no perturbation at all. With this source the same
  // sweep reads Δμrms 0.000 on every port, every run. Numbers in the PR body.
  // ILLOGIC sums its four inputs: the same steady wave, for the same reason.
  illogic: { node: { id: 'ctx-buggles', type: 'lfo', position: { x: 60, y: 740 }, domain: 'audio', params: { rate: 80, shape: 0, depth: 0.5 } }, outPort: 'phase0' },
  analogLogicMaths: {
    node: {
      id: 'ctx-buggles',
      type: 'lfo',
      position: { x: 60, y: 740 },
      domain: 'audio',
      params: { rate: 80, shape: 0, depth: 0.5 },
    },
    outPort: 'phase0',
  },
};

/** Per-port entry first, then a MODULE-level fallback — the same idiom as
 *  `thresholdsFor` / `decidingMetricsFor`. A module whose ports all want one
 *  context (ANALOGLOGICMATHS) declares it once. */
function contextCvSourceFor(modType: string, portId: string): ContextCvOverride | undefined {
  return (
    BEHAVIORAL_PORT_CONTEXT_SOURCE[`${modType}.${portId}`] ??
    BEHAVIORAL_PORT_CONTEXT_SOURCE[modType]
  );
}

// ────────── Per-PORT SUT param override ──────────
//
// Layered ON TOP of BEHAVIORAL_PARAMS[mod] for a SPECIFIC test port only.
// Needed when one port wants a different SUT knob state than the rest of
// the module's ports. Keyed `<moduleType>.<testPortId>`.
//
/** Saved data a module needs before it can make any signal, in BOTH arms. */
const BEHAVIORAL_DATA: Record<string, Record<string, unknown>> = {
  // PHASES plays the envelope a person draws. An undrawn one is a flat zero, so
  // every input read as dead. Lopsided, so forward and reverse differ.
  phases: { vertices: [{ x: 0, y: 0.1, shape: 0 }, { x: 0.2, y: 1, shape: 0 }, { x: 0.6, y: 0.3, shape: 0 }, { x: 1, y: 0.7, shape: 0 }] },
};

const BEHAVIORAL_PORT_PARAMS: Record<string, Record<string, number>> = {
  // Off, SYNC ignores the clock.
  'cofefve.clock': { tempoSync: 12 },
  'holidayCheer.clock': { tempo: 40, length: 0.05 }, 'holidayCheer.reset': { tempo: 40, length: 0.05 },
  // KICK, at its shortest: silent between hits.
  'macrooscillator.trig': { model: 8, morph: 0 },
  'lushgarden.reset': { rate: 10 },
  // These jacks go through an amount knob that starts at 0.
  'beads.time_cv': { time_random: 1 }, 'beads.size_cv': { size_random: 1 },
  'beads.shape_cv': { shape_random: 1 }, 'beads.pitch_cv': { pitch_random: 1 },
  // The shortest delay, so the repeats have built up before anyone looks.
  'vdelay.feedback_cv': { delayTime: 1, colorShift: 0.5 }, 'vdelay.mix_cv': { delayTime: 1 },
  // A plain wave: a steady volt into FM raises its pitch by 200 Hz.
  'swolevco.fm': { timbre: 0, fold: 0, ratio: 0 },
  // With DRIFT up, COHERENCE decides whether the picture holds together.
  'warrensvisions.coherence_cv': { visionsDrift: 1 },
  // Start from a drum with no noise in it, a figure that barely turns, a sweep worth timing.
  'drummergirl.shape': { tone: 1 },
  'peakstate.speed_cv': { speed: 0.1 }, 'peakstate.complexity_cv': { speed: 0.1 },
  // Mute the layers made of noise, so the metal or the drum head is all there is.
  ...Object.fromEntries(['choke_in', 'tune_cv', 'spread_cv', 'ring_cv', 'snap_cv', 'reso_cv']
    .map((p) => [`cymbal.${p}`, { noise: 0 }])),
  'cymbal.air_cv': { noise: 0 },
  // A log CV of one volt multiplies this knob by nine: 900 Hz to 8 kHz.
  'cymbal.hpf_cv': { noise: 0, hpf: 900 }, 'cymbal.width_cv': { noise: 0, width: 0 },
  ...Object.fromEntries(['pitch_cv', 'tune_cv', 'head_decay_cv', 'damping_cv', 'pitch_amt_cv']
    .map((p) => [`snaredrum.${p}`, { wire: 0, crack: 0, tone: 1 }])),
  'snaredrum.pitch_time_cv': { wire: 0, crack: 0, tone: 1, pitch_amt: 12 },
  'snaredrum.body_decay_cv': { wire: 0, crack: 0, tone: 0 },
  'snaredrum.crack_cv': { wire: 0, tone: 0 }, 'snaredrum.crack_tone_cv': { wire: 0, crack: 1, tone: 0 },
  // Seed EXTERNAL: grains only while the seed gate is held.
  'beads.seed': { seed: 0, density: 0.8 },
  // Rings that stand still until SPEED moves them.
  'inwards.speed': { speed: 0 }, 'inwards.density': { speed: 0 }, 'inwards.thickness': { speed: 0 },
  'ninelives.reset': { rate: 30 },
  'moog960.clock': { rate: 0.1 },
  // Column 1 is silent and the others are not, so a stopped pointer shows.
  'moog960.stop': { rate: 20, r1s1: 0, r1s2: 1, r1s3: 1, r1s4: 1, r1s5: 1, r1s6: 1, r1s7: 1, r1s8: 1 }, 'moog960.start': { rate: 20 },
  // Turn up the channel under test and mute channel 1, which carries the
  // sweep's context picture; at the defaults channels 2-4 are off.
  'videoMixer.in2': { amount1: 0, amount2: 1 },
  'videoMixer.in3': { amount1: 0, amount3: 1 },
  'videoMixer.in4': { amount1: 0, amount4: 1 },
  // A looping envelope is always sounding, so stopping, jumping or stretching
  // it shows.
  'phases.length_cv': { loop: 1 },
  'phases.phase_trigger': { loop: 1 }, 'phases.reverse': { loop: 1 },
  'seqtris.clock': { gravity: 1 },
  // Raise the carrier so the FM shift clears the mean zero-crossing
  // threshold even when the capture starts at a different modulator phase.
  'ridgeline.fm': { tune: 24 },
  // At Killington row 29 the neighbours are materially different. Read
  // one tap vs three. Give the gate test its own audible envelope.
  'ridgeline.spread_cv': { morph: 29 / 63, spread: 1 },
  'ridgeline.trigger': { base_vol: 0, attack: 0.02, decay: 0.01, sustain: 0.2, release: 0.05 },
  // adsr.release — the module-wide BEHAVIORAL_PARAMS keeps sustain LOW (0.2) to
  // give the DECAY scaler a big 1→0.2 excursion, but that leaves the RELEASE tail
  // (which starts FROM the sustain level) only 0.2 tall. RAISE sustain to 0.6 for
  // the release test ONLY: the tail now starts from 0.6 (3× taller), so there is
  // 3× more level for the release-time CV to collapse. (decay's test keeps the
  // module-wide sustain=0.2; this per-port override touches release alone.)
  //
  // NOTE this knob is the SECOND half of the fix, not the whole one. It was
  // originally added on its own to lift a BUGGLES-driven delta off the floor,
  // and that never worked: the drive was a small random walk, so a taller tail
  // just scaled a random number. The delta is now carried by the DETERMINISTIC
  // −1 V source in BEHAVIORAL_PORT_TEST_SOURCE['adsr.release']; sustain 0.6
  // remains because a taller tail still makes the collapse-to-zero bigger.
  'adsr.release': { sustain: 0.6 },
  // DESTROY is transparent at its defaults (16 bits, no decimation), so WET
  // blends two identical signals and a few bits less cannot be heard.
  'destroy.wet': { bits: 2 },
  // TRIG plays the voice VOICE selects, a closed hat by default. These controls
  // belong to the other two, so play the one each control shapes.
  'cymbal.open_decay_cv': { voice: 1 },
  'cymbal.crash_decay_cv': { voice: 2 },
  'cymbal.crash_tune_cv': { voice: 2 },
  'cymbal.bloom_cv': { voice: 2 },
  'cymbal.wash_cv': { voice: 2 },
  // The modulator has a pitch of its own only when RATIO is 0.
  'swolevco.mod_pitch': { ratio: 0 },
  'destroy.bits': { bits: 8 },
  // outlines.collide — the COLLIDE gate is a LIVE inter-shape ELASTIC-bounce
  // mode: HIGH → shapes knock each other around, LOW → they pass through. For
  // the behavioral sweep to see a delta, collisions must actually HAPPEN in the
  // settle window, which needs a DENSE field of BIG shapes. Force rate=1 (the
  // internal clock fills the field at 1/500ms), d=1 (270 px shapes → guaranteed
  // overlaps in the 1024 field), spd=0.35 (moving so pairs keep meeting) and
  // decay=0 (persist, so the field accumulates). With the gate driver pulsing
  // HIGH (240 BPM sequencer = 4 Hz), the COMBINE output's shape layout
  // diverges from the pass-through control as soon as the first pair collides —
  // a robust, deterministic (seeded RNG) video delta. Verified 3× stable.
  'outlines.collide': { rate: 1, d: 1, spd: 0.35, decay: 0 },
  // outlines.shape — the SHAPE selector is LATCHED at spawn, so the behavioral
  // sweep's CV delta needs new spawns within the settle window to show. Force
  // rate=1 so the internal clock spawns fresh shapes (which latch the perturbed
  // SHAPE value) + d=1 so they're big enough to move the per-output metric, and
  // decay=0 so the field accumulates rather than fading before the read.
  'outlines.shape': { rate: 1, d: 1, decay: 0 },
  // outlines.rotation — ROTATION is a LIVE GLOBAL spin; with a dense static-ish
  // field the spun polygon edges shift the overlap/contour layout vs the
  // unspun control. Force rate=1 + d=1 so there's a dense field to spin, spd
  // low so the spin (not the drift) dominates the delta, decay=0 to persist.
  'outlines.rotation': { rate: 1, d: 1, spd: 0.1, decay: 0 },
  // moog911a.trig1 — pin BOTH delays to the 2 ms MINIMUM (def 0.002) so each
  // trig1 rising edge from the 50-Hz LFO-square test source (see
  // BEHAVIORAL_PORT_TEST_SOURCE) fires its out1 pulse 2 ms later — i.e. WELL
  // before the next edge 20 ms away. At the DEFAULT 100 ms delay a 50-Hz edge
  // train would RE-ARM the countdown (TriggerDelay re-triggers on every rising
  // edge) before it ever elapses, so out1 would never pulse. The short delay
  // turns trig1 into a dense 50-Hz out1 pulse train. mode stays 0 (OFF):
  // trig1 → out1, the observed first output.
  'moog911a.trig1': { delay1: 0.002, delay2: 0.002 },
  // tidyVco.sym_cv — SYMMETRY is a FOLD-GATED DC bias (tidyFoldBias scales by
  // the effective FOLD, so it is an EXACT no-op at the module-wide fold=0).
  // Engage the wavefolder (fold=0.5) for THIS row ONLY so sweeping sym_cv
  // moves the fold's asymmetry → even-harmonic content: a robust crest +
  // zero-cross + RMS-variance delta (Δcrest ≈ 0.9, Δr rms ≈ 0.32 — measured
  // 5× stable). Keeping fold=0 module-wide leaves the weak pitch/cutoff_cv
  // centroid deltas undiluted by the folder's harmonic thicket.
  'tidyVco.sym_cv': { fold: 0.5 },
  // lfo.depth_cv — STABILISE THE NULL, not the signal. At the shipped default
  // rate of 1 Hz the scope's 50 ms window is 1/20 of a cycle, so every capture
  // is a phase sample of a slow wave and the CONTROL arm's own rms scatter was
  // +/-0.107 on a mean of 0.212 (see the measured row on the
  // BEHAVIORAL_PORT_TEST_SOURCE entry). 40 Hz puts TWO whole cycles inside the
  // same window, so each capture measures the wave's amplitude rather than its
  // phase. This changes what the MEASUREMENT sees, never what the port does:
  // depth_cv still scales the same amplitude axis, and both arms get the same
  // rate, so it cannot manufacture a delta — it only stops the null from
  // swallowing one. `shape: 0` (sine) keeps the tap a clean single-frequency
  // wave so rms is a pure amplitude readout.
  'lfo.depth_cv': { rate: 40, shape: 0 },
  // The other three lfo ports, for the same reason. The waveforms are chosen
  // with the stimuli in BEHAVIORAL_PORT_TEST_SOURCE; both arms get the same
  // params, so these cannot manufacture a delta.
  'lfo.shape': { rate: 40, shape: 1 },
  'lfo.rate': { rate: 40, shape: 0 },
  'lfo.clock': { rate: 25, shape: 1 },
  // tomtom.tune_cv — the module-wide baseline is tone/noise 0.2 (broadband
  // breath dilutes the pitch centroid) + bend_amt 0. tune_cv sweeps the TUNE
  // knob (2 oct/V, 60–400 Hz). Strip TONE + NOISE for THIS row so the voice is
  // a clean membrane sine whose centroid IS the pitch — the slow-LFO sweep then
  // moves it 60↔400 Hz across the 4 Hz strikes (a large centroid mean+range
  // delta). Distinct from pitch_cv (whole-voice transpose); this rides the knob.
  'tomtom.tune_cv': { tone: 0, noise: 0 },
  // tomtom.bend_time_cv — the baseline pins bend_amt 0, so there is NO pitch
  // sweep for bend_time to TIME (an exact no-op). Engage a deep 24 st dive for
  // THIS row (clean sine) so sweeping the settle TIME reshapes the per-strike
  // pitch trajectory → a robust centroid range/zero-cross delta.
  'tomtom.bend_time_cv': { bend_amt: 24, tone: 0, noise: 0, decay: 250 },
  // tidyVco.shape1_cv — the baseline pins shape1 = 1 (already the pulse rail, so
  // adding CV clamps) behind a 5 kHz filter that hides the saw↔pulse harmonic
  // difference. Center the morph (0.5), take OSC1 only (mix 0) and OPEN the
  // filter (12 kHz, low res) for THIS row so the CV swings the full morph and
  // its even-harmonic content reaches the output → a clear centroid delta.
  'tidyVco.shape1_cv': { shape1: 0.5, mix: 0, cutoff: 12000, res: 0.1 },
  // tidyVco.fsus_cv — the SETTLED filter brightness while a note is held. Make
  // the filter EG the dominant timbre (env 1, low cutoff, fast attack/decay to
  // the sustain) so fsus_cv (additive on the 0–1 sustain) sweeps the held
  // brightness → a centroid mean delta.
  'tidyVco.fsus_cv': { env: 1, fatk: 0.001, fdec: 0.03, fsus: 0.4, cutoff: 220, res: 0.4 },
  // tidyVco.fatk_cv — the filter-EG ATTACK time. With notes retriggering at
  // 4 Hz (250 ms), set the base attack ~120 ms (comparable to the note) + env 1
  // so each note's brightness is still RAMPING; fatk_cv (4 oct/V ⇒ ~30–480 ms)
  // reshapes that ramp per note → a spectral variance (range) delta.
  'tidyVco.fatk_cv': { env: 1, fatk: 0.12, fdec: 3, fsus: 1, cutoff: 300, res: 0.4 },
  // tidyVco.fdec_cv — the filter-EG DECAY time. Fast attack, ~120 ms decay to a
  // low sustain within each 250 ms note; fdec_cv (4 oct/V) reshapes the per-note
  // brightness fall → a spectral variance (range) delta.
  'tidyVco.fdec_cv': { env: 1, fatk: 0.001, fdec: 0.12, fsus: 0.05, cutoff: 300, res: 0.4 },
  // tidyVco.frel_cv — the filter-EG RELEASE time. The 240 BPM driver gates
  // 125 ms ON / 125 ms OFF; open the filter fully during the note (env 1, fsus 1)
  // and keep the amp bleeding into the gap (rel 0.5) so the filter's RELEASE is
  // audible there. frel_cv (4 oct/V ⇒ ~25–400 ms) reshapes how fast the
  // brightness falls in each gap → a spectral variance delta.
  'tidyVco.frel_cv': { env: 1, fsus: 1, frel: 0.1, fatk: 0.001, fdec: 0.02, cutoff: 200, res: 0.4, sus: 1, rel: 0.5 },
  // tidyVco.rel_cv — the AMP-EG release time. Full sustain + short decay so the
  // voice sits at full level during the 125 ms gate, then rel_cv (4 oct/V ⇒
  // ~25–400 ms) sets how much tail bleeds into the 125 ms OFF gap → an RMS
  // mean/variance delta on the gap energy.
  'tidyVco.rel_cv': { atk: 0.001, dec: 0.06, sus: 0.12, rel: 0.14, env: 0.4, cutoff: 4000, res: 0.15 },
};

// ────────── Per-PORT / per-MODULE calibrated delta thresholds ──────────
//
// computeDelta() keys on a set of UNIVERSAL floors (rmsMean>0.01, centMean>30Hz,
// …) sized 2-3× above the typical unperturbed-jitter floor across ALL modules.
// That single universal floor is necessarily a COMPROMISE: it's too coarse for a
// genuine-but-subtle CV effect on a QUIET output (the signal falls under the
// floor) and — read the other way — too LOOSE for a noisy output whose intrinsic
// jitter already swings a metric past the floor (a no-delta port passes on
// noise). This is the systemic gap the BEHAVIORAL_SWEEP_EXEMPT header TODO calls
// out (cube*/dx7/treeohvox/… all straddle the single universal floor).
//
// This map lets a SPECIFIC port (or whole module) override ONLY the floors that
// matter for it — sized to THAT port's measured unperturbed-jitter floor — WITHOUT
// touching the universal floor every other module relies on.
//
// ⚠ SCOPE, since #1337: this table now has ONE legitimate direction, not two.
//
//   • TIGHTEN a floor (lower it) ONLY when the port's control-run jitter on that
//     metric is provably small (measure it 3× first): a real-but-small signal
//     then registers without lowering the bar for unrelated modules. Pair every
//     tightened floor with the measured control jitter in the comment so the
//     margin is auditable. ⚠ A tightened floor can no longer reach BELOW the
//     row's own measured null scatter — the DERIVED FLOORS block near
//     `computeDelta` takes a MAX against it — so an entry here that tries to
//     rescue a signal genuinely buried in the jitter now simply has no effect
//     rather than shipping a flake. That is deliberate.
//
//   • RAISING a floor is NO LONGER A THING YOU DO HERE, and a new entry that
//     does it is a bug. "A noisy output's intrinsic jitter trips the universal
//     floor, so a no-delta port passes on noise" was the entire failure mode
//     #1337 fixed systemically: every row now measures its own null scatter in
//     the same run it is judged in and raises its own floors to match. A
//     hand-typed raise is a per-module population of measured numbers that goes
//     stale the moment the module's params, driver or capture window change —
//     which is exactly how snaredrum came to pass 24 of 26 ports on nothing.
//
// NEVER tighten a floor to rescue a port whose measured signal genuinely sits in
// the jitter (that ships a flake — exactly what quarantined the subtle-CV class).
// Root-cause with BEHAVIORAL_PARAMS (open a gating knob so the effect is BIG) or
// a per-port driver FIRST; reach for a calibrated threshold only when the signal
// is real + stable but the universal floor is the wrong size for this port.
//
// Keyed `<moduleType>.<portId>` (per-port) OR `<moduleType>` (whole-module,
// applies to every non-overridden port). Per-port wins over per-module. Each
// field defaults to the universal floor when omitted.
//
// (Empty today: adsr + peaks — earlier re-enables — clear the UNIVERSAL floors
// with a healthy 2.4-13× margin via BEHAVIORAL_PARAMS / per-port exempts, so
// they need NO threshold override. The mechanism is the systemic-fix
// infrastructure that lets the NEXT batch — the noisy-output / quiet-exciter
// class still in BEHAVIORAL_SWEEP_EXEMPT / BEHAVIORAL_MODULE_EXEMPT backlog — be
// re-enabled with a per-port-calibrated floor instead of growing the exempt list.)
interface AudioThresholds {
  rmsMean: number;
  rmsRange: number;
  peakMean: number;
  crestMean: number;
  crestRange: number;
  zcMean: number;
  zcRange: number;
  centMean: number;
  centRange: number;
}
// ⚠ THESE ARE ONLY HALF OF EACH FLOOR. Every value below is a LOWER BOUND that
// `computeDelta` raises to the row's own measured null scatter — see the DERIVED
// FLOORS block there (#1337). Lowering one here therefore cannot make the sweep
// pass a row whose delta sits inside its own noise, and raising one to silence a
// noisy module is the hand-tuning that block exists to replace.
const UNIVERSAL_AUDIO_THRESHOLDS: AudioThresholds = {
  rmsMean: 0.01,
  rmsRange: 0.02,
  peakMean: 0.02,
  crestMean: 0.15,
  crestRange: 0.2,
  zcMean: 8,
  zcRange: 20,
  centMean: 30,
  centRange: 60,
};
/** The VIDEO branch's equivalents. They used to be three literals inline in
 *  `computeDelta`; a floor that lives at its use-site cannot be compared against
 *  the audio ones, and #1337 found them failing the same way. Same role, same
 *  place, same derived-floor treatment. */
const UNIVERSAL_VIDEO_THRESHOLDS = {
  varMean: 5,
  varRange: 10,
  nonBlackMean: 0.01,
} as const;
const BEHAVIORAL_DELTA_THRESHOLDS: Record<string, Partial<AudioThresholds>> = {
  // (See the note above for the intended shape:
  //   'somemod.subtle_cv': { rmsMean: 0.004, rmsRange: 0.008 },  // ctrl jitter ±0.002, measured 3×
  // )
  // TOM DRUM pitch_cv — 1 V/oct (fixed semantics, can't be re-scaled): the
  // BUGGLES walk's ±~0.15 V excursions move the 110 Hz fundamental ±~12 Hz,
  // which reads as a clean patched cent-RANGE of 24-47 Hz against the pinned
  // stable-pitch control's 6-10 Hz (measured 10×) — but the universal
  // centRange floor (60) and the range-ratio gate (>4×) both sit just past
  // it (ratio 2.4-5.3, flips run-to-run with the control's 6↔10 jitter).
  // centRange 16 splits the observed populations with ≥1.4× margin each way.
  'tomtom.pitch_cv': { centRange: 16 }, // ctrl range 6-10 Hz, patched 24-47 Hz, measured 10×
  // TOM DRUM tone_cv — the fundamental↔overtone tilt on the pinned tone=0.2
  // control: the patched run's per-window crest RANGE is 0.30-0.48 vs the
  // control's 0.13-0.19 (measured 10×; the tilt changes the waveform's
  // attack-vs-tail shape mix), a level separation the universal crestRange
  // floor (0.2 on the DELTA) only clears when the run lands 0.33+.
  // crestRange 0.1 on the delta clears every observed run (floor 0.11) with
  // ~2× margin over control self-jitter (≤0.06).
  'tomtom.tone_cv': { crestRange: 0.1 }, // ctrl crest range 0.13-0.19, patched 0.30-0.48, measured 10×
};

function thresholdsFor(modType: string, portId: string): AudioThresholds {
  const override =
    BEHAVIORAL_DELTA_THRESHOLDS[`${modType}.${portId}`] ??
    BEHAVIORAL_DELTA_THRESHOLDS[modType];
  return override ? { ...UNIVERSAL_AUDIO_THRESHOLDS, ...override } : UNIVERSAL_AUDIO_THRESHOLDS;
}

// ────────── Per-port DECIDING-METRIC restriction ──────────
//
// The pass predicate is an OR over THIRTEEN terms (9 absolute floors + 4 ratio
// gates). That is a deliberate sensitivity trade — any one metric catching the
// effect is proof the module consumed the input — but it has a failure mode the
// floors alone cannot express:
//
//   **If a port's own CONTROL-vs-CONTROL scatter on some metric is LARGER than
//   that metric's floor, the metric can fire with no module involvement at all.**
//   OR-ed together, enough such metrics make the row pass mostly by chance.
//
// ⚠ SINCE #1337 THAT SENTENCE DESCRIBES A CONDITION THE HARNESS NOW ENFORCES
// ITSELF. Every metric's effective floor is `max(universal, 3σ of the row's own
// measured null scatter)` — see the DERIVED FLOORS block near `computeDelta` —
// so a metric whose scatter exceeds its floor no longer decides anything; it
// raises its own floor out of its own noise instead. The table below is
// therefore no longer the DEFENCE against noise-decided rows, and a new entry
// added for that reason is treating a symptom that is already handled.
//
// What an entry here is still good for: a port where a metric is not noisy but
// is IRRELEVANT — it carries no information about this port either way, and
// naming the two metrics that do carry the signal makes a red row diagnosable.
// resofilter.reso_cv below is exactly that case, and its numbers are left intact
// as the worked example of how to measure before adding one.
//
// Measured on `resofilter.reso_cv` (5 control spawns, identical patch, local):
//
//   metric      control-vs-control spread   its floor   can fire on NOISE?
//   ────────    ─────────────────────────   ─────────   ──────────────────
//   rmsMean               0.0057              0.01        no  (0.57×)
//   peakMean              0.0146              0.02        no  (0.73×)
//   rmsRange              0.0047              0.02        no  (0.24×)
//   zcRange              15                  20           no  (0.75×)
//   crestMean             0.2675              0.15       YES  (1.8×)
//   crestRange            0.3237              0.2        YES  (1.6×)
//   zcMean                8.8                 8          YES  (1.1×)
//   centMean             92.5                30          YES  (3.1×)
//   centRange            97.7                60          YES  (1.6×)
//   centMeanRatio         1.27 (346→439 Hz)   1.15       YES  (1.1×)
//
// So SIX of the thirteen terms are decided by the white-noise excitation rather
// than by the port. An entry here NAMES the metrics allowed to decide that row;
// every other term is ignored FOR THAT PORT ONLY. Ports with no entry keep the
// full thirteen-term OR byte-for-byte (`ALL_DECIDING_METRICS`), so this is a
// deny-list of one row, not a change to the sweep.
//
// The rule for adding one: measure the control-vs-control spread per metric
// (spawn the CONTROL patch N times, no test input), then name only the metrics
// whose floor sits ABOVE that spread AND below the perturbed separation — and
// record both numbers in the comment so the sandwich is auditable.
type DecidingMetric =
  | 'rmsMean' | 'rmsRange' | 'peakMean'
  | 'crestMean' | 'crestRange'
  | 'zcMean' | 'zcRange'
  | 'centMean' | 'centRange'
  | 'centMeanRatio' | 'zcRangeRatio' | 'centRangeRatio' | 'rmsRangeRatio';

const ALL_DECIDING_METRICS: readonly DecidingMetric[] = [
  'rmsMean', 'rmsRange', 'peakMean', 'crestMean', 'crestRange',
  'zcMean', 'zcRange', 'centMean', 'centRange',
  'centMeanRatio', 'zcRangeRatio', 'centRangeRatio', 'rmsRangeRatio',
];

const BEHAVIORAL_DECIDING_METRICS: Record<string, readonly DecidingMetric[]> = {
  // RESOFILTER reso_cv — see BEHAVIORAL_PORT_TEST_SOURCE['resofilter.reso_cv']
  // for the stimulus and the full measurement. With the deterministic +1 V CV
  // and resonance pinned at 0.45 (BEHAVIORAL_PARAMS.resofilter), the two mean
  // levels separate CLEANLY and nothing else does:
  //
  //   rmsMean   C 0.0543-0.0600 → P 0.1663-0.1911   worst pair Δ 0.1063 = 10.6× floor 0.01
  //   peakMean  C 0.1636-0.1782 → P 0.4742-0.5904   worst pair Δ 0.2960 = 14.8× floor 0.02
  //
  // "worst pair" = min over ALL (control_i, patched_j) draws, which is what the
  // gate actually sees — it compares ONE control run against ONE patched run.
  // Both floors are UNCHANGED from universal; they need no recalibration because
  // this port's control scatter already sits below them (0.57× / 0.73×). The
  // other eleven terms are dropped per the table above: five of them can fire on
  // the noise bed alone, and the rest add nothing this pair doesn't already give.
  'resofilter.reso_cv': ['rmsMean', 'peakMean'],
};

function decidingMetricsFor(modType: string, portId: string): readonly DecidingMetric[] {
  return (
    BEHAVIORAL_DECIDING_METRICS[`${modType}.${portId}`] ??
    BEHAVIORAL_DECIDING_METRICS[modType] ??
    ALL_DECIDING_METRICS
  );
}

// ────────── Sink picker for SUT's primary output ──────────
//
// Pick the SUT's PRIMARY observable output port + a type-appropriate
// canonical sink. For modules where _drivers.ts pins `outputPort`, use
// that; otherwise pick the first audio/cv/gate/video output.
//
// Returns null when the module has no observable output (sinks like
// AUDIOOUT — handled at the module-exempt level).
type ObservedOutput = {
  outPort: string;
  outType: string;
  sink: SinkSpec;
};

type SinkSpec = {
  node: SpawnNode;
  inPort: string;
  targetType: string;
};

function pickOutputSink(outputType: string): SinkSpec | null {
  switch (outputType) {
    case 'audio':
    case 'cv':
    case 'gate':
    case 'pitch':
    case 'polyPitchGate':
      return {
        node: { id: 'sink-scope', type: 'scope', position: { x: 800, y: 60 }, domain: 'audio', params: { timeMs: 50 } },
        inPort: 'ch1',
        targetType: 'audio',
      };
    case 'video':
    case 'mono-video':
    case 'image':
      return {
        node: { id: 'sink-vout', type: 'videoOut', position: { x: 800, y: 60 }, domain: 'video' },
        inPort: 'in',
        targetType: 'video',
      };
    default:
      return null;
  }
}

// Some modules expose per-channel outputs (out1, out2, out3, out4)
// PLUS a "summed" output (mix, sum, out). For behavioral testing we
// PREFER the summed output so that any per-channel input perturbs it.
// Without this preference, in2 → out1 is a no-op and the test fails
// vacuously. Look for these well-known mix port names first.
const MIX_OUTPUT_HINTS = ['mix', 'sum', 'main', 'master'];

// ────────── Observed-output overrides ──────────
//
// The generic pick below falls back to "the FIRST video-ish output in def
// order", which is only right when every input can perturb that one port. A
// multi-output module whose outputs are DIFFERENT VIEWS of the same state
// breaks that assumption: an input that drives one view is provably a no-op on
// another, and the sweep then asserts something structurally impossible.
//
// That is an UNSOUND gate, not a flaky one — and it fails the "why are the
// GREEN runs green?" test: it passed only when incidental animation phase
// between the control and patched spawns happened to clear the delta floor
// (measured 1-in-3 red locally on main, Δμvar 3.59 vs 12.11 for a real hit).
//
// Name the port the module's inputs actually drive. Keep the reason inline —
// this list is a claim about the module's semantics, so it has to be checkable.
const BEHAVIORAL_OBSERVED_OUTPUT: Record<string, string> = {
  // PEAKSTATE emits three views of ONE pen ring. `mono_out` (first in def
  // order, so the generic pick) is stroked at a FIXED #eee — the Color control
  // has zero effect on it BY DESIGN (documented on the def: hue cycling is the
  // RGB/3D outputs only). So color_speed_cv → mono_out can never show a delta.
  // rgb_out is the module's primary surface and is driven by ALL three CV
  // inputs (speed + complexity move the pen/arms, color moves the hue).
  peakstate: 'rgb_out',
};

// PER-PORT observed output — for modules where DIFFERENT INPUTS FEED DIFFERENT
// OUTPUTS, and observing one output makes the others' inputs look dead.
//
// `pickObservedOutput` chooses ONE output for the whole module. On a stereo
// module that is wrong by construction: STEREOVCA's generic pick is `out_l`,
// so `in_r` and `strength_r` are measured against the LEFT output — which they
// must not move. Correct channel separation therefore reads as a dead port.
//
// This was invisible until the floors became honest (#1337). Before that, both
// rows PASSED — on the module's own scatter clearing a universal floor, i.e.
// the right answer for the wrong reason. With the derived floor they read
// z=1.2σ and z=1.6σ on CI: no effect, correctly measured, wrongly expected.
//
// Keyed `<module>.<port>`, with the claim inline, because this is an assertion
// about the module's routing and has to be checkable. A key naming a port or
// output that no longer exists THROWS (below) rather than being ignored.
const BEHAVIORAL_OBSERVED_OUTPUT_BY_PORT: Record<string, { out: string; why: string }> = {
  ...Object.fromEntries(Object.entries(RIGHT_CHANNEL_ROWS).map(([row, out]) => [row, {
    out, why: 'The right input feeds the right output. Measuring the left one would assert crosstalk.',
  }])),
  ...Object.fromEntries(['cursor', 'samplesPerFrame', 'gain', 'wrap'].map((port) => [`rasterize.${port}`, {
    out: 'out', why: 'These shape the painted picture. `thru` is the audio input passed on untouched.',
  }])),
  'sidecar.env_mag_cv': { out: 'env_out', why: 'ENV MAG scales the envelope outputs only, never the audio.' },
  'sidecar.sc_r_in': { out: 'audio_r_out', why: 'The right sidechain is summed into the right output only.' },
  'holidayCheer.clock': { out: 'gate', why: 'The clock sets how fast the gates come; the pitch alone barely shows it.' },
  'holidayCheer.reset': { out: 'gate', why: 'Every reset strikes the first note again, so its gate opens again.' },
  'moog923.audio': { out: 'lp', why: 'The audio input feeds the two filters. `white` is the module\'s own noise.' },
  'moog994.b_in': { out: 'b1', why: 'The B multiple copies b_in to b1..b3; a1 belongs to a_in.' },
  'seqtris.clock': { out: 'piece', why: '`line` needs a completed row. `piece` moves on every gravity step.' },
  'stereovca.in_r': {
    out: 'out_r',
    why: 'STEREOVCA is two independent VCA channels sharing a card. The RIGHT input feeds the RIGHT output only; measuring it against out_l asserts crosstalk, which would be the defect.',
  },
  'stereovca.strength_r': {
    out: 'out_r',
    why: 'Same channel split: strength_r is the RIGHT channel gain. Its effect is on out_r; out_l moving with it would mean the channels are not independent.',
  },
};

function pickObservedOutput(
  mod: RegistryModule,
  driver: ModuleDriver,
  portId?: string,
): ObservedOutput | null {
  // PER-PORT override outranks the per-module one: it is the more specific
  // claim, and it exists precisely because the module-wide pick is wrong for
  // this port.
  const byPort = portId ? BEHAVIORAL_OBSERVED_OUTPUT_BY_PORT[`${mod.type}.${portId}`] : undefined;
  if (byPort) {
    const port = mod.outputs.find((p) => p.id === byPort.out);
    if (!port) {
      throw new Error(
        `BEHAVIORAL_OBSERVED_OUTPUT_BY_PORT['${mod.type}.${portId}'] names output '${byPort.out}', ` +
          `which is not declared on ${mod.type}. Anchored on purpose: a stale routing claim is a ` +
          `bug, not a comment.`,
      );
    }
    const sink = pickOutputSink(port.type);
    if (!sink) {
      throw new Error(
        `BEHAVIORAL_OBSERVED_OUTPUT_BY_PORT['${mod.type}.${portId}'] → '${byPort.out}' ` +
          `(type ${port.type}) has no sink`,
      );
    }
    return { outPort: port.id, outType: port.type, sink };
  }

  // Explicit per-module override next — a curated claim beats every heuristic.
  const forced = BEHAVIORAL_OBSERVED_OUTPUT[mod.type];
  if (forced) {
    const port = mod.outputs.find((p) => p.id === forced);
    if (!port) throw new Error(`BEHAVIORAL_OBSERVED_OUTPUT['${mod.type}'] names '${forced}', which is not a declared output`);
    const sink = pickOutputSink(port.type);
    if (!sink) throw new Error(`BEHAVIORAL_OBSERVED_OUTPUT['${mod.type}'] → '${forced}' (type ${port.type}) has no sink`);
    return { outPort: port.id, outType: port.type, sink };
  }

  // Prefer a known "mix"-style output port (catches multi-channel
  // mixers' summed output — attenumix.mix, mixer.audio, etc.).
  for (const hint of MIX_OUTPUT_HINTS) {
    const port = mod.outputs.find((p) => p.id === hint);
    if (port) {
      const sink = pickOutputSink(port.type);
      if (sink) return { outPort: port.id, outType: port.type, sink };
    }
  }

  // Otherwise prefer the driver-declared output (per-module curated).
  const tryPort = (portId: string | undefined) => {
    if (!portId) return null;
    const port = mod.outputs.find((p) => p.id === portId);
    if (!port) return null;
    const sink = pickOutputSink(port.type);
    if (!sink) return null;
    return { outPort: port.id, outType: port.type, sink };
  };
  const driverPick = tryPort(driver.outputPort);
  if (driverPick) return driverPick;

  const scoped = mod.outputs.find(
    (p) => p.type === 'audio' || p.type === 'cv' || p.type === 'gate' || p.type === 'pitch' || p.type === 'polyPitchGate',
  );
  if (scoped) {
    const sink = pickOutputSink(scoped.type);
    if (sink) return { outPort: scoped.id, outType: scoped.type, sink };
  }
  const video = mod.outputs.find((p) => p.type === 'video' || p.type === 'mono-video' || p.type === 'image');
  if (video) {
    const sink = pickOutputSink(video.type);
    if (sink) return { outPort: video.id, outType: video.type, sink };
  }
  return null;
}

// ────────── Sink readers (audio + video) ──────────

interface AudioFingerprint {
  rms: number;
  peak: number;
  // Crest factor = peak/RMS; waveform-shape proxy. Sine ≈ 1.41,
  // square ≈ 1.0, narrow pulse ≈ huge. Sensitive to shape changes
  // a VCO undergoes when its waveform morphs without amplitude change.
  crest: number;
  // Zero crossings per buffer; proxy for the dominant frequency. A
  // 220Hz vs 440Hz VCO output reads ~22 vs ~44 ZC in a 50ms window.
  zeroCrossings: number;
  // Spectral centroid (Hz). Approximate FFT centroid via Goertzel-
  // style bin scan over a small set of frequencies + a power-weighted
  // average. Filter sweeps move this; VCO pitch shifts move it too.
  spectralCentroid: number;
  // Total samples used (so callers can sanity-check the window size).
  totalSamples: number;
}

/** Compute the multi-feature audio fingerprint from a Float32-like
 *  buffer. Same input as `summarize` but returns more metrics so the
 *  delta computation has multiple sensitive axes. */
function fingerprint(samples: ArrayLike<number>, sampleRate: number): AudioFingerprint {
  const n = samples.length;
  let peak = 0;
  let energy = 0;
  let zc = 0;
  let prevSign = samples[0]! >= 0 ? 1 : -1;
  for (let i = 0; i < n; i++) {
    const v = samples[i]!;
    const a = Math.abs(v);
    if (a > peak) peak = a;
    energy += v * v;
    const sign = v >= 0 ? 1 : -1;
    if (sign !== prevSign) {
      zc++;
      prevSign = sign;
    }
  }
  const rms = Math.sqrt(energy / Math.max(1, n));
  const crest = peak / Math.max(rms, 1e-6);

  // Spectral centroid via a logarithmic bin scan from 50Hz to
  // sampleRate/2. We use Goertzel-style real-DFT at ~24 log-spaced
  // bins — enough resolution to distinguish "spectral content
  // moved" while remaining sub-millisecond to compute.
  const numBins = 24;
  const minHz = 50;
  const maxHz = Math.min(sampleRate / 2, 12000);
  let sumPow = 0;
  let sumPowF = 0;
  for (let b = 0; b < numBins; b++) {
    const t = b / (numBins - 1);
    const f = minHz * Math.pow(maxHz / minHz, t);
    // Goertzel single-bin power.
    const omega = (2 * Math.PI * f) / sampleRate;
    const coeff = 2 * Math.cos(omega);
    let s0 = 0, s1 = 0, s2 = 0;
    for (let i = 0; i < n; i++) {
      s0 = samples[i]! + coeff * s1 - s2;
      s2 = s1;
      s1 = s0;
    }
    const power = s1 * s1 + s2 * s2 - coeff * s1 * s2;
    if (power > 0) {
      sumPow += power;
      sumPowF += power * f;
    }
  }
  const spectralCentroid = sumPow > 0 ? sumPowF / sumPow : 0;
  return { rms, peak, crest, zeroCrossings: zc, spectralCentroid, totalSamples: n };
}

/** Aggregate N scope/video snapshots into a single "envelope"
 *  fingerprint — for each feature, we track BOTH the average value
 *  AND the (max - min) range across the snapshots. The patched run is
 *  expected to either:
 *    (a) shift a feature's average (e.g. constant CV bumping pitch up)
 *    (b) widen a feature's range (e.g. LFO sweeping pitch over time)
 *  Comparing both gives sensitivity to BOTH steady-state shifts AND
 *  modulation-pattern shifts that an instantaneous snapshot misses.
 *
 *  N = 5 snapshots × 150ms = ~750ms observation window. Combined with
 *  the initial settle, the SUT is observed for ~1500ms — long enough
 *  for BUGGLES at rate=0.7 (~10 Hz) to traverse most of its ±5V range.
 */
/**
 * One metric's summary over the N snapshots of ONE arm.
 *
 * ⚠ `sd` and `n` are not decoration — they are what makes a PASS mean something.
 * `mean` and `range` alone describe WHERE the arm landed; only the arm's own
 * dispersion says how far it could have landed by chance with nothing wired.
 * See `nullNoise` / DERIVED FLOORS for how they are consumed (#1337).
 */
interface Dispersion {
  mean: number;
  range: number;
  /** Sample standard deviation (n−1) across the arm's snapshots. */
  sd: number;
  /** Snapshot count this arm actually captured (AUDIO_CAPTURES / VIDEO_CAPTURES). */
  n: number;
}

/** mean / range / sample-sd of one metric across one arm's snapshots. */
function disperse(vals: number[]): Dispersion {
  if (vals.length === 0) return { mean: 0, range: 0, sd: 0, n: 0 };
  const n = vals.length;
  const mean = vals.reduce((s, v) => s + v, 0) / n;
  const range = Math.max(...vals) - Math.min(...vals);
  // n−1 (Bessel): this is an ESTIMATE of the population scatter, and it is used
  // as a floor — biasing it low would loosen the gate.
  const sd = n < 2 ? 0 : Math.sqrt(vals.reduce((s, v) => s + (v - mean) ** 2, 0) / (n - 1));
  return { mean, range, sd, n };
}

interface AggregatedSample {
  kind: 'audio' | 'video';
  audio?: {
    rms: Dispersion;
    peak: Dispersion;
    crest: Dispersion;
    zeroCrossings: Dispersion;
    spectralCentroid: Dispersion;
    samples: number;
  };
  video?: {
    variance: Dispersion;
    nonBlackFrac: Dispersion;
    samples: number;
  };
}

function aggregateAudio(samples: AudioFingerprint[]): AggregatedSample {
  return {
    kind: 'audio',
    audio: {
      rms: disperse(samples.map((s) => s.rms)),
      peak: disperse(samples.map((s) => s.peak)),
      crest: disperse(samples.map((s) => s.crest)),
      zeroCrossings: disperse(samples.map((s) => s.zeroCrossings)),
      spectralCentroid: disperse(samples.map((s) => s.spectralCentroid)),
      samples: samples.length,
    },
  };
}

/** The VIDEOOUT canvas the video sink is read back from, NAMED BY NODE ID.
 *
 *  This was a bare `canvas[data-testid="video-out-canvas"]` — a testid only
 *  `VideoOutCard.svelte` ever emitted. On the shell a player gets there is no
 *  card, so that selector resolves nothing and `readSinkAggregated` returns
 *  `null` — a "could not measure" that arrives looking like a measurement. The
 *  lane tile paints `VideoTileThumb` from the same central engine frame and
 *  stamps its node id on `data-thumb-node`, so the sink is now addressed
 *  instead of being the only video canvas on the page. */
const videoSinkCanvas = (nodeId: string): string =>
  `canvas[data-testid="video-tile-thumb"][data-thumb-node="${nodeId}"]`;

/** Ten times the longest settle; a stalled clock never gets there. */
const AUDIO_STALL_MS = 15_000;

/** Wait until the audio clock has moved `ms` on. If audio stalls, the analyser keeps its
 *  last buffer: nine captures of one frozen snapshot have no noise at all, and any
 *  difference between two frozen arms would read as a certain PASS. So a stall throws. */
async function audioRuns(page: Page, ms: number): Promise<void> {
  type W = { __engine?: () => { getDomain: (d: string) => { ctx: AudioContext } } | null };
  const now = () => page.evaluate(() => (globalThis as unknown as W).__engine?.()?.getDomain('audio').ctx.currentTime ?? 0);
  const until = (await now()) + ms / 1000;
  await page.waitForFunction(
    (t) => ((globalThis as unknown as W).__engine?.()?.getDomain('audio').ctx.currentTime ?? 0) >= t,
    until,
    { timeout: AUDIO_STALL_MS },
  ).catch(async (e: unknown) => {
    throw new Error(`the audio clock did not move ${ms} ms in ${AUDIO_STALL_MS} ms (at ${await now()} s, wanted ${until} s): ${String(e)}`);
  });
}

async function readSinkAggregated(page: Page, sink: SinkSpec): Promise<AggregatedSample | null> {
  if (sink.node.type === 'scope') {
    // AUDIO: spacing stays MILLISECONDS. An AnalyserNode fills at the sample
    // rate — frames are not what paces it.
    const fps: AudioFingerprint[] = [];
    for (let i = 0; i < AUDIO_CAPTURES; i++) {
      const snap = await readScopeSnapshot(page, sink.node.id);
      if (snap) fps.push(fingerprint(snap.ch1, snap.sampleRate));
      if (i < AUDIO_CAPTURES - 1) await audioRuns(page, AUDIO_CAPTURE_SPACING_MS);
    }
    if (fps.length === 0) return null;
    return aggregateAudio(fps);
  }

  // VIDEO: spacing is RENDERED FRAMES, accumulated inside the page. Was three
  // `locator.evaluate` round trips separated by `waitForTimeout(200)` — a
  // window that measured 26–29 frames per gap on a free-running page and 10–11
  // under an ~8 fps load, i.e. a different observation window per machine. See
  // _module-coverage-helpers.ts for the measurement and the reasoning.
  const cap = await captureCanvasStatsFrameSpaced(page, videoSinkCanvas(sink.node.id), {
    captures: VIDEO_CAPTURES,
    spacingFrames: VIDEO_CAPTURE_SPACING_FRAMES,
    capMs: VIDEO_CAPTURE_CAP_MS,
  });
  if (!cap || cap.samples.length === 0) return null;

  // The instrument reports the unit it counts in, and we CHECK it rather than
  // trusting it: a capture that silently collapsed onto one rendered frame
  // would make `varRangeΔ` vacuous for both the control and the patched run,
  // which reads exactly like "this input has no effect on the range".
  const gaps = cap.frames.slice(1).map((f, i) => f - cap.frames[i]!);
  if (gaps.some((g) => g < VIDEO_CAPTURE_SPACING_FRAMES)) {
    throw new Error(
      `video capture returned samples ${cap.frames.join(',')} — gaps ${gaps.join(',')} FRAMES, ` +
      `below the ${VIDEO_CAPTURE_SPACING_FRAMES}-frame spacing asked for. The range metric ` +
      `would be measuring within a single rendered frame.`,
    );
  }

  return {
    kind: 'video',
    video: {
      variance: disperse(cap.samples.map((v) => v.variance)),
      nonBlackFrac: disperse(cap.samples.map((v) => v.nonBlackFrac)),
      samples: cap.samples.length,
    },
  };
}

// ────────── Delta computation ──────────
//
// Returns a human-readable delta description + a boolean "exceeded any
// threshold". The OR-of-three strategy means a SUT only has to produce
// EITHER an RMS shift OR a peak shift OR a ratio shift to pass.
interface DeltaResult {
  exceeded: boolean;
  /**
   * TRUE when the row moved something the UNIVERSAL floor would have accepted,
   * but not enough to clear its OWN measured noise — i.e. the measurement is
   * INCONCLUSIVE, not negative.
   *
   * ⚠ "no effect" and "could not resolve the effect" are different findings, so
   * they are reported apart. BOTH fail the row unless UNRESOLVED_ROWS names it:
   * accepting the second hid controls nobody had ever measured. Measured on CI: adsr.decay
   * moved rms by 0.088 (8.8x its universal floor) and still read 4.6σ against
   * its own scatter; lfo.depth_cv reads ~1σ because rms over a 50 ms window of
   * a SLOW oscillator is dominated by capture phase, not amplitude. Neither is
   * evidence that the port is dead — and the ports demonstrably are not.
   *
   * A genuinely dead port looks different and stays a hard failure: its delta
   * fails the universal floor TOO (swolevco's inert CV inputs measured exactly
   * 0.0000e+0), so nothing is suppressed and `inconclusive` is false.
   */
  inconclusive: boolean;
  description: string;
  /**
   * The row's HEADROOM against its own null scatter: the largest |Δ| / σ over
   * the absolute terms, counting ONLY terms that cleared their universal floor
   * and have a non-degenerate σ — i.e. exactly the terms the derived floor has
   * to suppress. Under BEHAVIORAL_NEGATIVE_CONTROL nothing is wired, so this is
   * a pure draw from the null and the sweep's largest observed value is the
   * empirical calibration of NULL_NOISE_SIGMAS. 0 when no term is at risk.
   *
   * This is what makes the σ multiplier a MEASUREMENT rather than a guess: the
   * gate reports how close it came to failing, so the next person can re-take
   * the calibration instead of re-deriving it by hand-editing this file.
   */
  nullZ: number;
}

/** Diagnostic mode: omit every perturbation edge, so the "patched" arm is the
 *  control patch run twice. ONE definition — the per-port loop and the
 *  end-of-test self-validation (#1330) must not read it separately. */
const NEGATIVE_CONTROL = process.env.BEHAVIORAL_NEGATIVE_CONTROL === '1';
/** Leave ONE row's stimulus cable out and judge the row as usual, e.g.
 *  BEHAVIORAL_UNPLUG=lfo.shape. The test must go RED: this checks the gate, where
 *  BEHAVIORAL_NEGATIVE_CONTROL checks the noise floors. Never set in CI. */
const UNPLUGGED_ROW = process.env.BEHAVIORAL_UNPLUG ?? '';

/**
 * TRUE when the patched capture is BIT-IDENTICAL to the control — every metric's
 * mean AND its range, to the last bit (#1330).
 *
 * ⚠ THIS IS THE INSTRUMENT CHECK, NOT A MODULE VERDICT. The control render here
 * is deterministic: the same patch measured twice returns summaries that match
 * to the last printed digit, INCLUDING their dispersion. So a perturbation that
 * actually landed cannot produce identity — a dead CV still resamples the same
 * noise and moves a range somewhere. Identity means the patched arm rendered the
 * CONTROL patch: the perturbation edge never reached the engine before the
 * capture.
 *
 * Before this existed, that case printed `NO observable delta — Δμ 0.000` — the
 * SAME line a genuinely dead port prints. The natural remedy for that line is
 * BEHAVIORAL_SWEEP_EXEMPT, which would have permanently blinded the sweep to a
 * port that works, with a plausible-looking justification (#1330: the affected
 * port migrated between runs on unchanged code, which no module property can do).
 */
function samplesBitIdentical(control: AggregatedSample, patched: AggregatedSample): boolean {
  if (control.kind !== patched.kind) return false;
  const pairs: Array<[Dispersion, Dispersion]> = [];
  if (control.kind === 'audio' && control.audio && patched.audio) {
    const c = control.audio, q = patched.audio;
    pairs.push([c.rms, q.rms], [c.peak, q.peak], [c.crest, q.crest],
               [c.zeroCrossings, q.zeroCrossings], [c.spectralCentroid, q.spectralCentroid]);
  } else if (control.kind === 'video' && control.video && patched.video) {
    const c = control.video, q = patched.video;
    pairs.push([c.variance, q.variance], [c.nonBlackFrac, q.nonBlackFrac]);
  } else {
    return false;
  }
  return pairs.every(([a, b]) => a.mean === b.mean && a.range === b.range);
}

// ────────── PERMANENT negative control ON THE DISCRIMINATOR ITSELF ──────────
//
// #1330 proved `samplesBitIdentical` could fire by asserting, under
// BEHAVIORAL_NEGATIVE_CONTROL, that each module scored at least one bit-identical
// row. That is the right instinct in the wrong place, and #1337 measured it
// failing: `analogVco` scored 1 identical row on one negative-control run and 0
// on the next, on unchanged code.
//
// Nothing about the DETECTOR changed between those runs — what changed is the
// MODULE. analogVco is a free-running oscillator, so two spawns start at
// different phases and their fingerprints differ in the last bits; whether any
// row lands exactly identical is a property of the module's determinism, not of
// the predicate. Asserting it per-module therefore (a) flaked, and (b) threw
// BEFORE the negative-control gate below could be evaluated — a flaky
// self-check that blocks the real check is strictly worse than no self-check.
//
// So the proof moves here, where it is deterministic and where it runs on EVERY
// invocation rather than only under the diagnostic env var. Both directions, as
// a permanent leg (CLAUDE.md: negative-control the instrument in BOTH
// directions, and call the SAME predicate the check calls) — the per-module
// count is still REPORTED in the sweep's negative-control log line, it is just
// no longer load-bearing.
test('samplesBitIdentical: fires on an identical pair, refuses a one-bit-perturbed one', () => {
  const fp = (rms: number): AudioFingerprint => ({
    rms, peak: rms * 2, crest: 2, zeroCrossings: 100, spectralCentroid: 440, totalSamples: 1024,
  });
  const audioArm = (last: number) => aggregateAudio([fp(0.1), fp(0.2), fp(last)]);

  // POSITIVE leg — the case the harness-miss detector exists to catch.
  expect(
    samplesBitIdentical(audioArm(0.3), audioArm(0.3)),
    'two identical audio arms must read bit-identical, or the #1330 harness-miss '
    + 'detector can never fire and its assertion is decoration',
  ).toBe(true);

  // NEGATIVE leg — one snapshot perturbed far below any threshold in this file.
  // If this ever returns true the predicate has become a rounding comparison and
  // would swallow a real perturbation as "the edge never landed".
  expect(
    samplesBitIdentical(audioArm(0.3), audioArm(0.3 + 1e-12)),
    'a 1e-12 perturbation in ONE snapshot must break bit-identity',
  ).toBe(false);

  // The video branch has its own pair list; cover both kinds and the
  // kind-mismatch guard, since a silent `false` there would read as a module
  // verdict rather than a shape error.
  const videoArm = (last: number): AggregatedSample => ({
    kind: 'video',
    video: {
      variance: disperse([10, 20, last]),
      nonBlackFrac: disperse([0.5, 0.5, 0.5]),
      samples: 3,
    },
  });
  expect(samplesBitIdentical(videoArm(30), videoArm(30)), 'identical video arms').toBe(true);
  expect(samplesBitIdentical(videoArm(30), videoArm(30.0000001)), 'perturbed video arm').toBe(false);
  expect(
    samplesBitIdentical(audioArm(0.3), videoArm(30)),
    'an audio arm and a video arm are not comparable and must never read identical',
  ).toBe(false);
});

// ────────── DERIVED FLOORS: a floor must sit above the ROW'S OWN noise ──────────
//
// #1337. The universal floors above are ONE number per metric for ~100 modules,
// and a fixed number cannot be a floor for a quantity whose own scatter varies by
// three orders of magnitude between modules. Measured under
// BEHAVIORAL_NEGATIVE_CONTROL=1 (which omits every perturbation edge, so BOTH
// arms are the control patch and every printed Δ is the instrument's own scatter):
//
//   module      family              drivable   rows that PASSED with NOTHING wired
//   ─────────   ─────────────────   ────────   ───────────────────────────────────
//   analogVco   steady oscillator      4          0
//   colorizer   video effect           4          2
//   snaredrum   percussive voice      26         24
//
// The universal floors are not "slightly loose" — they are calibrated for the
// DETERMINISTIC class (analogVco: its control render repeats to the last bit, so
// any floor at all works) and are meaningless for the STOCHASTIC class. snaredrum
// is a drum voice re-struck by a free-running 4 Hz sequencer: its control's own
// spectral centroid scatters ±4000 Hz across the five snapshots, against a
// `centMean` floor of 30 Hz and a `centRange` floor of 60 Hz. Those two floors
// cannot fail to fire. 24 of 26 ports were certified "this port perturbs the
// observed output" while measuring nothing but strike-to-strike variance.
//
// A false PASS is strictly worse than a red row: the behavioral lane is
// informational, so a red row is investigated and a false green is not — it
// silently certifies coverage that does not exist, and would keep certifying it
// if the CV were cut.
//
// THE FIX IS THE SHAPE, NOT THE NUMBERS. Every arm already reports five snapshots,
// so each row can measure its OWN null scatter in the same run it is judged in —
// no per-module table, nothing to hand-author, nothing to go stale. Each metric's
// effective floor becomes
//
//     max(universal floor, NULL_NOISE_SIGMAS × the row's own sampling error)
//
// i.e. a delta must clear BOTH the absolute floor AND the row's own noise. It is a
// MAX, so this can only ever make the gate stricter: no row that fails today can
// start passing because of it.
//
// ⚠ Why the two families take their σ from different arms — this is the one
// subtle part, and getting it backwards makes the range terms self-defeating:
//
//   • MEAN terms use the WELCH standard error of the difference of means, from
//     BOTH arms. Standard two-sample practice, and it does not fight itself: a
//     perturbation that shifts the mean shifts it against both arms' scatter.
//
//   • RANGE / range-RATIO terms take σ from the CONTROL ARM ONLY. These terms
//     exist to catch a modulator WIDENING the patched arm's dispersion — so the
//     patched arm's sd is the SIGNAL, and folding it into the noise estimate
//     would cancel exactly what is being detected (a modulator that inflates the
//     range 2.3× also inflates a both-arms noise estimate, and the term could
//     never fire). The control arm is the null hypothesis — "the patched arm is
//     the control arm re-run" — and under that null both arms share one σ, so
//     control-anchoring is unbiased where it matters: under negative control.
//
// ⚠ WHY 5σ AND NOT 3σ — this number was MEASURED, and the first value failed.
//
// At 3σ the negative control read 0, 0, then 1 false pass over three consecutive
// runs of snaredrum on unchanged code. That is not bad luck, it is arithmetic:
// the pass predicate is an OR over THIRTEEN terms evaluated on 26 rows, so a
// per-term 3σ tail of ~0.0027 gets ~234 chances per module and yields ~0.6
// expected false passes per run. A per-TERM significance is not a per-ROW one,
// and a per-row one is not a per-SWEEP one — the OR is a multiple-comparisons
// problem and the multiplier has to pay for it (the Bonferroni shape: with M
// terms OR-ed, per-term α must be α/M).
//
// The full sweep is ~100 modules and well over a thousand rows, and this gate is
// only worth having if it is green when the calibration is sound — so the target
// is ≪1 expected false pass across the WHOLE sweep, not per module. 5σ buys that
// with room for the tails being heavier than normal (σ is estimated from FIVE
// snapshots, so the true null is Student-t-ish, not Gaussian).
//
// MEASURED, both directions, 3 consecutive negative-control runs (local, 1
// worker), reading the `maxNullZ` each module now reports:
//
//   NULL  (nothing wired)   analogVco 0.00 0.00 0.00 | colorizer 0.29 0.20 0.39
//                           snaredrum 2.97 4.49 2.36        ← 26 rows × ~9 terms
//   REAL  (deciding rows)   analogVco.pitch 3.8 · snaredrum.choke_in 7.0 ·
//                           snaredrum.gate_in 8.4 · colorizer.in 23.8 ·
//                           snaredrum.trigger_in 86.7 · analogVco.sync 392.9
//
// Note what the two columns show: only the STOCHASTIC class produces at-risk
// draws at all (analogVco reads 0.00 — its deltas never even reach a universal
// floor), so raising this multiplier costs sensitivity ONLY on the modules whose
// rows were least trustworthy to begin with. That asymmetry is why it is set
// generously.
//
// ⚠ AND WHERE THE HEADROOM ACTUALLY IS — 4.49σ null against a 7.0σ weakest true
// effect is a factor of 1.6, not a comfortable gap. 5σ is chosen to sit inside
// it; 7σ would start cutting genuine rows (choke_in). Two consequences, stated
// so they are not rediscovered:
//   • This was calibrated on 102 rows. The FULL sweep is well over a thousand,
//     and the maximum of more draws is larger — expect sweep-wide null maxima
//     above these. If `maxNullZ` lands near 5 on a full run, this multiplier is
//     under-sized for the sweep and must go up.
//   • The right response to a false pass is this multiplier plus the measurement
//     that justified it — NEVER an exemption, and never a per-module floor.
//
// ⚠ THIS IS A POLICY CONSTANT ON A DERIVED MEASUREMENT, and it is checkable
// rather than asserted: every negative-control row reports its own |Δ|/σ, and
// each module logs the largest one as `maxNullZ`. Do NOT tune it to rescue one
// module's row.
//
// ────────── WHAT THIS MODEL STILL CANNOT SEE ──────────
//
// State the gate's scope inside the gate. σ here is estimated from the FIVE
// SNAPSHOTS OF ONE SPAWN, so it captures within-run scatter and is blind to
// BETWEEN-SPAWN scatter — and the two arms ARE separate spawns (fresh page,
// fresh AudioContext, fresh engine).
//
// For the MEAN family that gap is small and the model holds: across every
// negative-control row measured, no mean term exceeded 2.2σ.
//
// For the RANGE family it does NOT hold, and this is the source of every
// residual false pass measured (3 of 143 rows: clap.accent_in 6.5σ,
// resofilter.cutoff_cv 5.3σ, vca.cv 7.4σ). The model treats the two arms as
// sharing one σ and prices only the RANGE STATISTIC's sampling error at that
// fixed σ — but σ ITSELF varies spawn to spawn, and with five snapshots it
// varies enormously. Measured, both arms unwired and identical:
//
//   vca.cv          spectral-centroid range  501 → 2379   (4.7×)
//   clap.accent_in  crest range             0.41 → 1.59   (3.9×)
//
// Comparing two dispersions from 5 samples each is an F(4,4) problem, and
// F(4,4) is so wide that a 4-5× ratio is an ordinary draw. So a range-expansion
// term cannot be made both sensitive and safe at this sample size, and raising
// NULL_NOISE_SIGMAS cannot fix it: the null reaches 7.4σ while the weakest
// genuine effect measured sits at 7.0σ — the distributions OVERLAP.
//
// ⚠ AND THE OBVIOUS "FIX" IS WRONG, measured in both directions. Anchoring the
// range σ to max(control, patched) DOES suppress all three residuals — and it
// also kills analogVco.tune (zc range 1 → 19, a real LFO sweep), because the
// patched arm's dispersion is the signal. That is not a trade worth making
// silently, which is why the control-anchoring above stands.
//
// THE REAL FIX needs more data per row, not a different constant: either raise
// AUDIO_CAPTURES / VIDEO_CAPTURES, or spawn the CONTROL TWICE and measure the
// dispersion's own spawn-to-spawn variability directly. Both cost behavioral-lane
// wall time (a second control spawn is ~+50 % on a ~30-50 min lane), so both need
// owner sign-off on the CI budget before anyone implements one.
const NULL_NOISE_SIGMAS = 5;

/**
 * SD of the RANGE statistic of n samples, in units of σ (the control-chart d3).
 * d3 sits in 0.79–0.89 for every n from 2 to 10, so ONE constant covers every
 * capture this harness can produce (AUDIO_CAPTURES=5 → 0.864, VIDEO_CAPTURES=3 →
 * 0.888, and a short capture cannot fall outside the band). The band's TOP is
 * used deliberately: this value scales a FLOOR, so erring high errs strict.
 */
const RANGE_STAT_SD_OVER_SIGMA = 0.89;

/** The row's own sampling error, per metric family — the null scatter a delta
 *  must beat before it counts as evidence about the module. */
interface NullNoise {
  /** SE of the difference of the two arms' MEANS (Welch, both arms). */
  mean: number;
  /** SE of the difference of the two arms' RANGES (control-anchored). */
  range: number;
}

function nullNoise(c: Dispersion, p: Dispersion): NullNoise {
  const varOver = (d: Dispersion) => (d.n > 1 ? (d.sd * d.sd) / d.n : 0);
  return {
    mean: Math.sqrt(varOver(c) + varOver(p)),
    // Two independent range draws from the control's σ; √2 for the difference.
    range: RANGE_STAT_SD_OVER_SIGMA * c.sd * Math.SQRT2,
  };
}

function computeDelta(
  control: AggregatedSample,
  patched: AggregatedSample,
  thresholds: AudioThresholds = UNIVERSAL_AUDIO_THRESHOLDS,
  deciding: readonly DecidingMetric[] = ALL_DECIDING_METRICS,
  /** Noise multiplier. Only the ratchet passes anything else: it asks whether
   *  a PASS survives a doubled one. It can make a row stricter, never looser. */
  noiseSigmas: number = NULL_NOISE_SIGMAS,
): DeltaResult {
  if (control.kind === 'audio' && patched.kind === 'audio') {
    const c = control.audio!;
    const p = patched.audio!;
    // For each feature: compare BOTH the mean-of-means AND the
    // range-of-ranges. A modulation that sweeps a feature over time
    // shows up as a larger RANGE in the patched run (e.g. BUGGLES on
    // VCO.pitch makes the zc count vary across snapshots).
    const meanDelta = (a: { mean: number }, b: { mean: number }) => Math.abs(b.mean - a.mean);
    const rangeDelta = (a: { range: number }, b: { range: number }) => Math.abs(b.range - a.range);
    const ratio = (a: number, b: number) => {
      const aa = Math.max(Math.abs(a), 1e-6);
      const bb = Math.max(Math.abs(b), 1e-6);
      return Math.max(aa / bb, bb / aa);
    };

    const rmsMeanΔ = meanDelta(c.rms, p.rms);
    const rmsRangeΔ = rangeDelta(c.rms, p.rms);
    const peakMeanΔ = meanDelta(c.peak, p.peak);
    const crestMeanΔ = meanDelta(c.crest, p.crest);
    const crestRangeΔ = rangeDelta(c.crest, p.crest);
    const zcMeanΔ = meanDelta(c.zeroCrossings, p.zeroCrossings);
    const zcRangeΔ = rangeDelta(c.zeroCrossings, p.zeroCrossings);
    const centMeanΔ = meanDelta(c.spectralCentroid, p.spectralCentroid);
    const centRangeΔ = rangeDelta(c.spectralCentroid, p.spectralCentroid);
    const centMeanRatio = ratio(c.spectralCentroid.mean, p.spectralCentroid.mean);

    // Range-RATIO: a modulator typically widens the patched range to
    // many times the unperturbed control range. zc control range = 1,
    // patched range = 8 → ratio 8x. Sensitive to modulation patterns
    // that mean-deltas can't see.
    const zcRangeRatio = ratio(c.zeroCrossings.range, p.zeroCrossings.range);
    const centRangeRatio = ratio(c.spectralCentroid.range, p.spectralCentroid.range);
    const rmsRangeRatio = ratio(c.rms.range, p.rms.range);

    // OR-of-many: any single sensitive metric clearing its floor
    // demonstrates "the module consumed the input". Both MEAN shifts
    // (steady-state input changing the output's steady-state stats)
    // and RANGE shifts / RATIOS (modulating input widening the
    // output's moment-to-moment variation) count.
    //
    // Thresholds calibrated from observed run-to-run jitter floors on
    // unperturbed signals (typical jitter: rms ~±0.005, zc ~±3,
    // centroid ~±10Hz). Floors set 2-3x above jitter to leave margin.
    // `thresholds` defaults to UNIVERSAL_AUDIO_THRESHOLDS; a per-port /
    // per-module entry in BEHAVIORAL_DELTA_THRESHOLDS overrides only the
    // floors that need recalibrating for that specific port.
    const t = thresholds;

    // The row's OWN null scatter, per metric, measured from this run's snapshots
    // (#1337). `floorMean` / `floorRange` are what every term below is actually
    // compared against: the universal floor RAISED to the row's own noise where
    // that noise is the larger of the two.
    const nsRms = nullNoise(c.rms, p.rms);
    const nsPeak = nullNoise(c.peak, p.peak);
    const nsCrest = nullNoise(c.crest, p.crest);
    const nsZc = nullNoise(c.zeroCrossings, p.zeroCrossings);
    const nsCent = nullNoise(c.spectralCentroid, p.spectralCentroid);
    const floorMean = (universal: number, ns: NullNoise) =>
      Math.max(universal, noiseSigmas * ns.mean);
    const floorRange = (universal: number, ns: NullNoise) =>
      Math.max(universal, noiseSigmas * ns.range);

    const fRmsMean = floorMean(t.rmsMean, nsRms);
    const fRmsRange = floorRange(t.rmsRange, nsRms);
    const fPeakMean = floorMean(t.peakMean, nsPeak);
    const fCrestMean = floorMean(t.crestMean, nsCrest);
    const fCrestRange = floorRange(t.crestRange, nsCrest);
    const fZcMean = floorMean(t.zcMean, nsZc);
    const fZcRange = floorRange(t.zcRange, nsZc);
    const fCentMean = floorMean(t.centMean, nsCent);
    const fCentRange = floorRange(t.centRange, nsCent);

    // Each term evaluated independently, then OR-ed over the DECIDING set. With
    // the default `ALL_DECIDING_METRICS` this is exactly the OR it replaced,
    // term for term; a per-port entry in BEHAVIORAL_DECIDING_METRICS narrows the
    // set for that row alone (see the table there for why a row would need it).
    //
    // ⚠ The four RATIO terms carry the derived floor as an extra CONJUNCT rather
    // than replacing their own gate. A ratio is scale-free, so on a metric whose
    // own scatter is ±95 % of its mean (snaredrum's centroid) `centMeanRatio >
    // 1.15` is a coin flip that the ratio's own guards cannot see — they bound
    // the metric's MAGNITUDE, never its NOISE. Requiring the underlying absolute
    // difference to also clear the row's null scatter is what makes the ratio a
    // statement about the module.
    const fired: Record<DecidingMetric, boolean> = {
      rmsMean: rmsMeanΔ > fRmsMean,
      rmsRange: rmsRangeΔ > fRmsRange,
      peakMean: peakMeanΔ > fPeakMean,
      crestMean: crestMeanΔ > fCrestMean,
      crestRange: crestRangeΔ > fCrestRange,
      zcMean: zcMeanΔ > fZcMean,
      zcRange: zcRangeΔ > fZcRange,
      centMean: centMeanΔ > fCentMean,
      centRange: centRangeΔ > fCentRange,
      centMeanRatio:
        centMeanRatio > 1.15 && Math.max(c.spectralCentroid.mean, p.spectralCentroid.mean) > 50
        && centMeanΔ > noiseSigmas * nsCent.mean,
      // Range-ratio gates: control's range must be small enough that
      // expansion is meaningful, and patched's range must clear an
      // absolute floor (so 0.0001 → 0.0005 doesn't trigger).
      zcRangeRatio: zcRangeRatio > 4 && Math.max(c.zeroCrossings.range, p.zeroCrossings.range) > 5
        && zcRangeΔ > noiseSigmas * nsZc.range,
      centRangeRatio:
        centRangeRatio > 4 && Math.max(c.spectralCentroid.range, p.spectralCentroid.range) > 30
        && centRangeΔ > noiseSigmas * nsCent.range,
      rmsRangeRatio: rmsRangeRatio > 4 && Math.max(c.rms.range, p.rms.range) > 0.01
        && rmsRangeΔ > noiseSigmas * nsRms.range,
    };
    const exceeded = deciding.some((m) => fired[m]);

    // AUDIT TRAIL: terms that cleared the UNIVERSAL floor but not this row's own
    // noise. This is the line that explains a row which used to pass and no
    // longer does — without it the change reads as "the sweep got stricter for
    // no stated reason", and the per-module tables this replaces were authored
    // by hand precisely because the harness printed no such measurement (#1337).
    const suppressedTerms: string[] = [];
    let nullZ = 0;
    // A term only counts toward the headroom if the universal floor would have
    // let it through (σ is what has to stop it) and σ is non-degenerate (a
    // perfectly steady control gives σ=0, where the universal floor IS the gate
    // and a ratio to zero would be meaningless rather than alarming).
    const audit = (name: string, d: number, universal: number, sigma: number) => {
      if (d <= universal) return;
      if (sigma > 0) nullZ = Math.max(nullZ, d / sigma);
      if (d <= Math.max(universal, noiseSigmas * sigma)) {
        suppressedTerms.push(
          `${name}(Δ${d.toPrecision(3)}=${(sigma > 0 ? d / sigma : Infinity).toFixed(1)}σ≤${noiseSigmas}σ)`,
        );
      }
    };
    audit('rmsMean', rmsMeanΔ, t.rmsMean, nsRms.mean);
    audit('peakMean', peakMeanΔ, t.peakMean, nsPeak.mean);
    audit('crestMean', crestMeanΔ, t.crestMean, nsCrest.mean);
    audit('zcMean', zcMeanΔ, t.zcMean, nsZc.mean);
    audit('centMean', centMeanΔ, t.centMean, nsCent.mean);
    audit('rmsRange', rmsRangeΔ, t.rmsRange, nsRms.range);
    audit('crestRange', crestRangeΔ, t.crestRange, nsCrest.range);
    audit('zcRange', zcRangeΔ, t.zcRange, nsZc.range);
    audit('centRange', centRangeΔ, t.centRange, nsCent.range);
    const suppressed = suppressedTerms.length === 0
      ? ''
      : ` | below-own-noise=[${suppressedTerms.join(',')}]`;
    // A restricted row PRINTS its restriction — a red run has to be diagnosable
    // without reading this file, and "which metrics were even allowed to decide"
    // is the first thing you need.
    const restricted =
      deciding.length === ALL_DECIDING_METRICS.length
        ? ''
        : ` | deciding=[${deciding.join(',')}] fired=[${deciding.filter((m) => fired[m]).join(',') || 'none'}]`;

    return {
      exceeded,
      // Something cleared the universal floor and was then suppressed by this
      // row's own scatter — the measurement could not decide.
      inconclusive: !exceeded && suppressedTerms.length > 0,
      nullZ,
      description:
        `audio[${c.samples}↔${p.samples}] ` +
        `C(rms=${c.rms.mean.toFixed(3)}±${c.rms.range.toFixed(3)} ` +
        `zc=${c.zeroCrossings.mean.toFixed(0)}±${c.zeroCrossings.range.toFixed(0)} ` +
        `cent=${c.spectralCentroid.mean.toFixed(0)}±${c.spectralCentroid.range.toFixed(0)}Hz ` +
        `crest=${c.crest.mean.toFixed(2)}±${c.crest.range.toFixed(2)}) ` +
        `P(rms=${p.rms.mean.toFixed(3)}±${p.rms.range.toFixed(3)} ` +
        `zc=${p.zeroCrossings.mean.toFixed(0)}±${p.zeroCrossings.range.toFixed(0)} ` +
        `cent=${p.spectralCentroid.mean.toFixed(0)}±${p.spectralCentroid.range.toFixed(0)}Hz ` +
        `crest=${p.crest.mean.toFixed(2)}±${p.crest.range.toFixed(2)}) ` +
        `| Δμ(rms=${rmsMeanΔ.toFixed(3)} peak=${peakMeanΔ.toFixed(3)} zc=${zcMeanΔ.toFixed(0)} cent=${centMeanΔ.toFixed(0)}Hz crest=${crestMeanΔ.toFixed(2)}) ` +
        `Δr(rms=${rmsRangeΔ.toFixed(3)} zc=${zcRangeΔ.toFixed(0)} cent=${centRangeΔ.toFixed(0)}Hz)` +
        ` | z=${nullZ.toFixed(1)}σ` + restricted + suppressed,
    };
  }
  if (control.kind === 'video' && patched.kind === 'video') {
    const c = control.video!;
    const p = patched.video!;
    const varMeanΔ = Math.abs(p.variance.mean - c.variance.mean);
    const varRangeΔ = Math.abs(p.variance.range - c.variance.range);
    const nbMeanΔ = Math.abs(p.nonBlackFrac.mean - c.nonBlackFrac.mean);
    // Same derived floors as the audio branch (#1337), and video needed them
    // just as badly: under BEHAVIORAL_NEGATIVE_CONTROL, `colorizer` passed 2 of
    // its 4 ports with nothing wired — Δμvar 30.5 against the flat floor of 5,
    // while the control arm's OWN per-frame variance ranged ±281 in the same
    // three frames. The video floors are the last hardcoded numbers in this
    // function, so they are named here rather than left inline.
    const nsVar = nullNoise(c.variance, p.variance);
    const nsNb = nullNoise(c.nonBlackFrac, p.nonBlackFrac);
    const fVarMean = Math.max(UNIVERSAL_VIDEO_THRESHOLDS.varMean, noiseSigmas * nsVar.mean);
    const fVarRange = Math.max(UNIVERSAL_VIDEO_THRESHOLDS.varRange, noiseSigmas * nsVar.range);
    const fNbMean = Math.max(UNIVERSAL_VIDEO_THRESHOLDS.nonBlackMean, noiseSigmas * nsNb.mean);
    const exceeded = varMeanΔ > fVarMean || varRangeΔ > fVarRange || nbMeanΔ > fNbMean;
    const suppressedTerms: string[] = [];
    let nullZ = 0;
    const audit = (name: string, d: number, universal: number, sigma: number) => {
      if (d <= universal) return;
      if (sigma > 0) nullZ = Math.max(nullZ, d / sigma);
      if (d <= Math.max(universal, noiseSigmas * sigma)) {
        suppressedTerms.push(
          `${name}(Δ${d.toPrecision(3)}=${(sigma > 0 ? d / sigma : Infinity).toFixed(1)}σ≤${noiseSigmas}σ)`,
        );
      }
    };
    audit('varMean', varMeanΔ, UNIVERSAL_VIDEO_THRESHOLDS.varMean, nsVar.mean);
    audit('varRange', varRangeΔ, UNIVERSAL_VIDEO_THRESHOLDS.varRange, nsVar.range);
    audit('nbMean', nbMeanΔ, UNIVERSAL_VIDEO_THRESHOLDS.nonBlackMean, nsNb.mean);
    return {
      exceeded,
      inconclusive: !exceeded && suppressedTerms.length > 0,
      nullZ,
      description:
        `video[${c.samples}↔${p.samples}] ` +
        `C(var=${c.variance.mean.toFixed(1)}±${c.variance.range.toFixed(1)} nb=${c.nonBlackFrac.mean.toFixed(4)}) ` +
        `P(var=${p.variance.mean.toFixed(1)}±${p.variance.range.toFixed(1)} nb=${p.nonBlackFrac.mean.toFixed(4)}) ` +
        `| Δμvar=${varMeanΔ.toFixed(2)} ΔRvar=${varRangeΔ.toFixed(2)} Δμnb=${nbMeanΔ.toFixed(4)}` +
        ` | z=${nullZ.toFixed(1)}σ` +
        (suppressedTerms.length === 0 ? '' : ` | below-own-noise=[${suppressedTerms.join(',')}]`),
    };
  }
  return { exceeded: false, inconclusive: false, nullZ: 0, description: 'sink-kind mismatch (control vs patched diverged)' };
}

// ────────── Patch construction ──────────
//
// Build the control patch (SUT + driver + sink, no test-input). And
// the patched patch (same + upstream→test-input).
//
// Effect-shape note: modules whose primary output requires an audio
// input (filters, reverbs) will read SILENT for both control AND
// patched runs UNLESS we also drive their primary audio input. We
// detect this by looking at the SUT's input list: if it has an `audio`
// input AND we're testing a DIFFERENT input port, we feed noise into
// the first audio input as part of BOTH runs (it's part of the
// "context" not the variable). The same logic applies to `video`
// inputs for video-effect modules.

// Categories whose modules ALWAYS need an upstream audio/video signal
// to produce any output of their own — filter the noise, mix it, delay
// it, etc. We feed noise into their first audio input (and animated
// video into their first video input) as "context" wiring that's the
// SAME in both control + patched runs. The test-input perturbation is
// measured ON TOP of this baseline.
//
// 'sources' is OMITTED — VCOs / oscillators self-run, and feeding
// noise into a VCO's FM input as context can mask the test-input
// perturbation by saturating the output (the FM modulator dominates
// the VCO's narrowband output).
const NEEDS_AUDIO_CONTEXT_CATEGORIES = new Set(['effects', 'filters', 'processors', 'utility', 'utilities']);
// For video context we use a broader rule (any non-source module with
// a video input gets context). Chroma / chromakey / colorizer /
// luma etc. are in 'effects' but they're video-domain — without
// upstream video they're a passthrough of black.
const VIDEO_CONTEXT_CATEGORIES = new Set(['effects', 'filters', 'video-effects', 'processors', 'utility', 'utilities', 'output']);

function buildContextEdges(
  mod: RegistryModule,
  testInputPortId: string,
): { nodes: SpawnNode[]; edges: SpawnEdge[] } {
  // Find the first audio input on the SUT that isn't the port under
  // test. If present AND the module is effect-shape, feed it noise so
  // the SUT has something to process. We DON'T feed noise into the
  // audio inputs of source-shape modules (VCO's fm/pm) because those
  // are modulators, not main signal — feeding noise there can mask
  // the test-input's perturbation by saturating the output with noise.
  const nodes: SpawnNode[] = [];
  const edges: SpawnEdge[] = [];

  // Per-port CV-context override (e.g. sampleHold.gate_in wants an LFO
  // ramp on cv_in, not the default BUGGLES random walk).
  const cvCtxOverride = contextCvSourceFor(mod.type, testInputPortId);

  if (NEEDS_AUDIO_CONTEXT_CATEGORIES.has(mod.category)) {
    // Feed sustained noise into EVERY non-test audio input (fan-out from ONE
    // shared NOISE source), not just the first. A multi-input effect (e.g. a
    // multi-channel FDN, in1..in4 → summed mix_l) needs ALL its channels excited so a
    // per-channel input/feedback CV under test perturbs the observed output —
    // wiring only the first audio input leaves the other channels silent, so e.g.
    // fb3_cv (scales channel-3 feedback) is a no-op on a channel carrying nothing.
    // Single-audio-input effects (filters/reverbs with one `in`) get exactly the
    // same single-edge behavior as before. Same fan-out shape as the video-context
    // ACIDWARP wiring below.
    // ⚠ THIS USED TO BE `.find(...)` — ONE input — while the comment above
    // described the fan-out and even named the failure it prevents. The code
    // and its own documentation disagreed, and the documentation was right:
    // measured on STEREOVCA, wiring only `in_l` left `in_r` SILENT, so
    // `strength_r` (the right channel's gain) had nothing to scale and both
    // arms read all-zero on `out_r` — which the #1330 discriminator correctly
    // refused to call "no observable delta", since bit-identical silence is
    // not evidence about a control.
    const audioCtxInputs = mod.inputs.filter((p) => p.type === 'audio' && p.id !== testInputPortId);
    if (audioCtxInputs.length > 0 && !holds(mod.type, testInputPortId, 'quiet')) {
      const tone = holds(mod.type, testInputPortId, 'tone');
      nodes.push(tone ? { ...TONE.node, id: 'ctx-noise' } : {
        id: 'ctx-noise',
        type: 'noise',
        position: { x: 60, y: 200 },
        domain: 'audio',
        params: { level: 0.4 },
      });
      for (const [i, audioCtxInput] of audioCtxInputs.entries()) {
        edges.push({
          // Edge ids must stay unique across the fan-out; the first keeps its
          // historical id so nothing that greps for it moves.
          id: i === 0 ? 'e-ctx-noise' : `e-ctx-noise-${audioCtxInput.id}`,
          from: { nodeId: 'ctx-noise', portId: tone ? TONE.outPort : 'white' },
          to:   { nodeId: 'sut',       portId: audioCtxInput.id },
          sourceType: 'audio',
          targetType: 'audio',
        });
      }
    }
  }
  if (VIDEO_CONTEXT_CATEGORIES.has(mod.category)) {
    // Wire ACIDWARP to ALL non-test video inputs (videoMixer's
    // in1/2/3/4 — without all four wired, modulating amount2's gain
    // is a no-op because in2's value is 0). Same fan-out pattern as
    // ctx-buggles for cv utilities.
    const videoCtxInputs = mod.inputs.filter(
      (p) => p.type === 'video' && p.id !== testInputPortId,
    );
    if (videoCtxInputs.length > 0) {
      nodes.push({
        id: 'ctx-acid',
        type: 'acidwarp',
        position: { x: 60, y: 380 },
        domain: 'video',
        ...(holds(mod.type, testInputPortId, 'still') ? { params: { speed: 0 } } : {}),
      });
      videoCtxInputs.forEach((v, i) => {
        edges.push({
          id: `e-ctx-acid-${i}`,
          from: { nodeId: 'ctx-acid', portId: 'out' },
          to:   { nodeId: 'sut',      portId: v.id },
          sourceType: 'video',
          targetType: 'video',
        });
      });
    }
    // mono-video / image inputs (less common, no multi-channel
    // module today uses both; we wire one).
    const monoVideoCtxInput = mod.inputs.find(
      (p) => (p.type === 'mono-video' || p.type === 'image') && p.id !== testInputPortId,
    );
    if (monoVideoCtxInput) {
      nodes.push({
        id: 'ctx-noiseR',
        type: 'noise',
        position: { x: 60, y: 560 },
        domain: 'audio',
        params: { level: 0.6 },
      });
      nodes.push({
        id: 'ctx-rast',
        type: 'rasterize',
        position: { x: 280, y: 560 },
        domain: 'audio',
      });
      edges.push({
        id: 'e-ctx-noiseR',
        from: { nodeId: 'ctx-noiseR', portId: 'white' },
        to:   { nodeId: 'ctx-rast',   portId: 'in' },
        sourceType: 'audio',
        targetType: 'audio',
      });
      edges.push({
        id: 'e-ctx-rast',
        from: { nodeId: 'ctx-rast', portId: 'out' },
        to:   { nodeId: 'sut',      portId: monoVideoCtxInput.id },
        sourceType: 'mono-video',
        targetType: monoVideoCtxInput.type,
      });
    }
  }

  // CV-context wiring: when the SUT is a pure CV utility (analog
  // logic maths, illogic, unityscalemathematik) — category 'utilities'
  // with cv-only inputs — the outputs are functions of the cv inputs.
  // Without ANY upstream cv, the outputs sit at 0V/idle, regardless of
  // which input we're probing.
  //
  // We feed BUGGLES.smooth to EVERY primary-cv input (not just the
  // first) so e.g. analogLogicMaths can show changes when attB_cv is
  // probed — without `b` having a value too, `attB*b` stays at zero
  // regardless of attB.
  //
  // ONE shared BUGGLES drives ALL primary cv inputs via fan-out (Yjs
  // edges with distinct ids). Naming heuristic for "primary" input:
  // not ending in `_cv` (paramTarget scaler) and not starting with
  // `att` (attenuvert scaler).
  if (NEEDS_AUDIO_CONTEXT_CATEGORIES.has(mod.category) && !holds(mod.type, testInputPortId, 'still') && !mod.inputs.some((p) => p.type === 'audio')) {
    const primaryCvInputs = mod.inputs.filter(
      (p) =>
        p.type === 'cv'
        && p.id !== testInputPortId
        && !p.id.endsWith('_cv')
        && !p.id.startsWith('att'),
    );
    if (primaryCvInputs.length > 0) {
      // Default CV context = BUGGLES.smooth random walk; a per-port
      // override (BEHAVIORAL_PORT_CONTEXT_SOURCE) can swap in a different
      // shape (e.g. an LFO saw ramp for sampleHold.gate_in). The override
      // node keeps id='ctx-buggles' so the fan-out edge wiring below is
      // unchanged.
      const ctxNode: SpawnNode = cvCtxOverride
        ? cvCtxOverride.node
        : {
            id: 'ctx-buggles',
            type: 'buggles',
            position: { x: 60, y: 740 },
            domain: 'audio',
            params: { rate: 0.6, smoothness: 0.2, chaos: 0.2 },
          };
      const ctxOutPort = cvCtxOverride ? cvCtxOverride.outPort : 'smooth';
      nodes.push(ctxNode);
      primaryCvInputs.forEach((cvInput, idx) => {
        edges.push({
          id: `e-ctx-buggles-${idx}`,
          from: { nodeId: ctxNode.id, portId: ctxOutPort },
          to:   { nodeId: 'sut',      portId: cvInput.id },
          sourceType: 'cv',
          targetType: 'cv',
        });
      });
    }
  }

  // Gate-context wiring: when the SUT has a `gate` input (typically named
  // `gate` or `trig`) that ISN'T the port under test, the SUT needs that
  // gate firing to produce any output. For ADSR-shape modules, testing
  // `attack/decay/sustain/release` CV inputs is meaningless if no gate
  // ever fires. We add a context-sequencer firing at 240 BPM on the
  // first gate input that's not the test port.
  //
  // This is layered on top of any driver-spawned sequencer (which has
  // its OWN test-target gatePort). The two sequencers don't conflict —
  // the driver's gatePort is a SPECIFIC port from _drivers.ts; the
  // context-gate fires on ALL other gate inputs.
  const gateCtxInput = mod.inputs.find((p) => p.type === 'gate' && p.id !== testInputPortId);
  const heldGate = HELD_GATE[`${mod.type}.${testInputPortId}`];
  if (heldGate) {
    const open = steadyCv('high');
    nodes.push({ ...open.node, id: 'ctx-held-gate' });
    edges.push({ id: 'e-ctx-held-gate', from: { nodeId: 'ctx-held-gate', portId: open.outPort },
      to: { nodeId: 'sut', portId: heldGate }, sourceType: open.sourceType, targetType: 'gate' });
  }
  const gateHeld = heldGate !== undefined || (['ungated', 'strike', 'undriven'] as const).some((h) => holds(mod.type, testInputPortId, h));
  // A module struck through its own gate jack rather than a driver port (QBRT's PING).
  if (gateCtxInput && holds(mod.type, testInputPortId, 'strike') && !driverFor(mod).gatePort) {
    const strike = strikeFor(mod.type, 'ctx-strike');
    nodes.push(strike.node);
    edges.push({ id: 'e-ctx-strike', from: { nodeId: strike.node.id, portId: strike.outPort },
      to: { nodeId: 'sut', portId: gateCtxInput.id }, sourceType: strike.sourceType, targetType: 'gate' });
  }
  if (gateCtxInput && !gateHeld && !mod.inputs.some((p) => p.type === 'gate' && p.id === testInputPortId)) {
    // Only add a context gate when the SUT has a gate input AND the
    // test port itself is NOT a gate (because then we'd be racing the
    // test-input source). Modules whose only meaningful input is a
    // gate (ADSR's `gate`, drum voices' `gate`) have their gate as the
    // primary trigger — those iterations use the test-input source
    // itself as the gate.
    nodes.push({
      id: 'ctx-gate-seq',
      type: 'kria',
      position: { x: 60, y: 560 },
      domain: 'audio',
      // Same 16th-note base grid as the deleted SEQUENCER (both step at
      // 60/bpm/4 s), so the same bpm keeps the calibrated gate rate.
      params: { bpm: 240, running: 1 },
    });
    edges.push({
      id: 'e-ctx-gate',
      from: { nodeId: 'ctx-gate-seq', portId: 'gate1' },
      to:   { nodeId: 'sut',          portId: gateCtxInput.id },
      sourceType: 'gate',
      targetType: 'gate',
    });
  }
  return { nodes, edges };
}

function buildDriverEdges(
  mod: RegistryModule,
  driver: ModuleDriver,
  testInputPortId: string,
): { nodes: SpawnNode[]; edges: SpawnEdge[] } {
  const nodes: SpawnNode[] = [];
  const edges: SpawnEdge[] = [];
  // Only spawn the driver-sequencer if the driver actually demands it
  // AND the driver's gate/pitch port is NOT the one we're testing
  // (otherwise we'd patch over the input under test).
  const needGate = driver.gatePort && driver.gatePort !== testInputPortId;
  const needPitch = driver.pitchPort && driver.pitchPort !== testInputPortId;
  if ((!needGate && !needPitch) || holds(mod.type, testInputPortId, 'undriven')) return { nodes, edges };

  if (needGate && holds(mod.type, testInputPortId, 'strike')) {
    // No melody either: a pitch that steps would move the output by itself.
    const strike = strikeFor(mod.type, 'driver-seq');
    nodes.push(strike.node);
    edges.push({ id: 'e-driver-g', from: { nodeId: strike.node.id, portId: strike.outPort },
      to: { nodeId: 'sut', portId: driver.gatePort! }, sourceType: strike.sourceType, targetType: 'gate' });
    return { nodes, edges };
  }

  nodes.push({
    id: 'driver-seq',
    type: 'kria',
    position: { x: 60, y: 60 },
    // Same grid + same bpm as the deleted SEQUENCER driver (see ctx-gate-seq).
    params: { bpm: 240, running: 1 },
  });
  if (needGate) {
    edges.push({
      id: 'e-driver-g',
      from: { nodeId: 'driver-seq', portId: 'gate1' },
      to:   { nodeId: 'sut',        portId: driver.gatePort! },
      sourceType: 'gate',
      targetType: 'gate',
    });
  }
  if (needPitch) {
    edges.push({
      id: 'e-driver-p',
      from: { nodeId: 'driver-seq', portId: 'pitch1' },
      to:   { nodeId: 'sut',        portId: driver.pitchPort! },
      sourceType: 'pitch',
      targetType: 'cv',
    });
  }
  return { nodes, edges };
}

// ────────── Wait window per output type ──────────
//
// The SETTLE, deliberately in MILLISECONDS (see _module-coverage-helpers.ts for
// why this one is NOT a frame count): it waits on wall-clock processes — the
// AudioContext coming up, the cross-domain bridge wiring itself, an asset
// fetch/bake, and generators whose rate is declared per SECOND.
//
// Scope sink (same-domain SUT): 800ms reaches steady state for slow
// modulators + multiple gate cycles.
// Scope sink (cross-domain SUT): 1500ms covers the cross-domain audio
// bridge wire-up + a few signal cycles.
// Video sink: 1500ms covers the composite settling + cutout/asset bake.
function waitMsFor(sutDomain: string, sink: SinkSpec): number {
  if (sink.node.type !== 'scope') return SETTLE_MS.other;
  if (sutDomain !== sink.node.domain) return SETTLE_MS.other;
  return SETTLE_MS.sameDomainScope;
}

/** The sink kind drives BOTH the observation plan and the budget for it. */
function sinkKindOf(sink: SinkSpec): SinkKind {
  return sink.node.type === 'scope' ? 'audio' : 'video';
}

// ────────── Sequencer step population ──────────
//
// When a sequencer is spawned (driver or test-input source for gate/
// pitch), we have to write its steps inside a Yjs transact so the
// engine sees non-empty steps. Otherwise the gate sits at 0 forever
// even with isPlaying=1. Same pattern as per-module.spec.ts.
//
// This walks every sequencer node in the patch and seeds steps.
//
// `heldNoteDriver` (set per-module via BEHAVIORAL_HELD_NOTE_DRIVER) makes the
// DRIVER kria (`driver-seq`) play ONE constant MIDI note across all 4 steps
// instead of the default 60/64/67/72 arpeggio. A module whose observed output's
// spectrum SWINGS with the driven pitch (e.g. treeohvox / a TB-303 voice, whose
// audio_out spectral-centroid moves ±600-2800 Hz as the 4-note sequence plays)
// needs a STABLE pitch baseline so the CV scalers under test (cutoff/res/…) are
// the only thing moving the centroid — otherwise their footprint hides under the
// pitch-sequence's own jitter. The held note re-triggers at the 4-Hz gate rate
// (so the amp envelope still opens), but the PITCH is constant → a stable
// centroid baseline. Only the `driver-seq` node is held; the ctx-gate-seq + any
// test-input source sequencer keep the default steps.
async function populateAllSequencerSteps(
  page: Page,
  heldNoteDriver = false,
  sutData: Record<string, unknown> = {},
): Promise<void> {
  // KRIA is data-driven: an unseeded node has no active pattern and its
  // transport is a no-op, so the ctx/driver nodes MUST be seeded. The default
  // pattern is the 60/64/67/72 arpeggio the sweep's spectral baselines were
  // calibrated on; `heldNoteDriver` pins driver-seq to a held C3 instead.
  const ARP = [
    { note: 0, octave: 1 }, // C4 (60)
    { note: 2, octave: 1 }, // E4 (64)
    { note: 4, octave: 1 }, // G4 (67)
    { note: 0, octave: 2 }, // C5 (72)
  ];
  const HELD = Array.from({ length: 4 }, () => ({ note: 0, octave: 0 })); // C3 (48)
  await page.evaluate(({ arpData, heldData, held, sutData }) => {
    const w = globalThis as unknown as {
      __patch: { nodes: Record<string, { type: string; data?: Record<string, unknown> }> };
      __ydoc: { transact: (fn: () => void) => void };
    };
    w.__ydoc.transact(() => {
      // EVERY harness kria (ctx gate, driver, and the per-test-input gate
      // source `<prefix>-seq`) needs a pattern — never the SUT itself.
      for (const id of Object.keys(w.__patch.nodes)) {
        const node = w.__patch.nodes[id];
        if (!node) continue;
        if (id === 'sut') {
          for (const [k, v] of Object.entries(sutData)) (node.data ??= {})[k] = v;
          continue;
        }
        if (node.type === 'cartesian') {
          // Sixteen lit major chords, so whichever pad the clock lands on plays.
          (node.data ??= {}).cells = Array.from({ length: 16 }, (_, i) => (
            { on: true, midi: [60, 65, 67, 72][i % 4], chord: 'maj' }));
          continue;
        }
        if (node.type !== 'kria') continue;
        if (!node.data) node.data = {};
        const data = held && id === 'driver-seq' ? heldData : arpData;
        for (const [k, v] of Object.entries(data)) node.data[k] = v;
      }
    });
  }, { arpData: buildKriaData(ARP), heldData: buildKriaData(HELD), held: heldNoteDriver, sutData });
}

// ────────── Console error filter ──────────
// Shared with per-module-per-port-inputs.spec.ts + gibribbon.spec.ts — see
// `_page-errors.ts`. The private copy that used to live here dropped EVERY
// "Failed to load resource" unconditionally, so a 404'd worklet was invisible
// to this sweep too.

// ────────── Tests ──────────

test.describe.configure({ mode: 'parallel' });

// ── ⏸ FLAKE-PARK #1847 — the NONDETERMINISTIC modules of this sweep ─────────
//
// Each row below failed and then PASSED ON RETRY at the SAME SHA during the 96 h
// CI census to 2026-08-18. A recovered flake reports the job as SUCCESS, so none
// of this was visible in the green/red signal. These are parked with
// `test.fixme` — a parking space, not a verdict — NOT moved into
// BEHAVIORAL_MODULE_EXEMPT, because an exemption says "this module has no
// behavioral contract to assert" and that is not what is being claimed: the
// contract is real and the MEASUREMENT is unreliable.
//
// ⚠ wavecel is the one with a written-down hypothesis already (see the spread_cv
// analysis further down this file: a race against the async wavetable load in the
// TEST SETUP, not a budget). That note is the shape a root cause should take here.
//
// ⚠⚠ NOTHING IN THIS MAP IS IN THE REQUIRED behavioral-smoke SUBSET ANY MORE,
// and keeping it that way is the one hard constraint on adding to it. That
// job's grep in ci.yml is `\b(adsr|analogVco|filter|lfo|noise|stereovca|vca):
// each declared`, and `noise` is a known-dead alternative, so the subset
// resolves to SIX modules. `analogVco` and `lfo` were TWO of those six and were
// parked here, which left a REQUIRED pre-merge check silently executing FOUR:
// a recovered flake and a skipped row look identical from a green lane, and
// packages/web/src/lib/dev/behavioral-smoke-subset.test.ts cannot see the
// difference either — it pins which rows the grep SELECTS, never whether they
// EXECUTE, and a parked row still contributes its title.
// Both are now root-caused and running (see the note at the head of the map).
// ⚠ So: parking a module that the ci.yml grep selects means a required lane
// claims coverage it does not provide. Root-cause it instead.
//
// The value is the report-row reason string; keep the `FLAKE-PARK #1847` prefix,
// which is what scripts/e2e-skip-budget.mjs names.
const FLAKE_PARK_1847: Record<string, string> = {
  // ⚠ `analogVco` and `lfo` ARE NO LONGER HERE — they were the two entries in
  // the REQUIRED behavioral-smoke subset, and both are now ROOT-CAUSED AND
  // RUNNING. Both were the SAME defect wearing two coats: the sweep's generic
  // cv/pitch stimulus is BUGGLES.smooth, a setTimeout-scheduled random walk, so
  // the perturbation's size and sign were a lottery — and for `lfo` the
  // OBSERVABLE was a 1 Hz wave read through a 50 ms scope window, whose own
  // null scatter was 50 % of its mean. Each now has a deterministic full-scale
  // DC stimulus (BEHAVIORAL_PORT_TEST_SOURCE) and, for lfo, a stabilised
  // observation window (BEHAVIORAL_PORT_PARAMS) — the verbatim CI failure rows
  // and the arithmetic are on those entries. Neither was a timing race in the
  // module.
  clap: 'FLAKE-PARK #1847 — nondeterministic on CI: 2 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  cloudseed:
    'FLAKE-PARK #1847 — nondeterministic on CI: 2 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  colorizer:
    'FLAKE-PARK #1847 — nondeterministic on CI: 2 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  cube: 'FLAKE-PARK #1847 — nondeterministic on CI: 2 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  flipper:
    'FLAKE-PARK #1847 — nondeterministic on CI: 5 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  lines:
    'FLAKE-PARK #1847 — nondeterministic on CI: 5 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused. `fm` is measured by lines-fm.spec.ts meanwhile',
  moog911:
    'FLAKE-PARK #1847 — nondeterministic on CI: 4 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  moog921Vco:
    'FLAKE-PARK #1847 — nondeterministic on CI: 6 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  moog962:
    'FLAKE-PARK #1847 — nondeterministic on CI: 2 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  moog995:
    'FLAKE-PARK #1847 — nondeterministic on CI: 2 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  shimmershine:
    'FLAKE-PARK #1847 — nondeterministic on CI: 4 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  treeohvox:
    'FLAKE-PARK #1847 — nondeterministic on CI: 3 recovered-on-retry observations in the 96 h census to 2026-08-18; parked until root-caused',
  wavecel:
    'FLAKE-PARK #1847 — nondeterministic on CI: 15 recovered-on-retry observations across 10 SHAs in the 96 h census to 2026-08-18; leading hypothesis is the async wavetable-load race documented at the spread_cv analysis below; parked until root-caused',
};

// EVERY STIMULUS MUST NAME A REAL PORT. The poly source named one its module had
// lost, and the sweep went on "driving" poly inputs with a cable from nowhere:
// ridgeline.poly PASSED on it, because declaring the cable alone mutes the drone.
{
  const types = new Set(REGISTRY.flatMap((m) => m.inputs.map((p) => p.type)));
  const sources: Array<[string, InputSource | null]> = [
    ...[...types].map((t): [string, InputSource | null] => [`type ${t}`, pickInputSource(t, 'probe')]),
    ...Object.entries(BEHAVIORAL_PORT_TEST_SOURCE),
  ];
  const has = (type: string, dir: 'inputs' | 'outputs', id: string) =>
    REGISTRY.find((m) => m.type === type)?.[dir].some((p) => p.id === id) ?? false;
  const broken = sources.flatMap(([key, src]) => {
    if (!src) return [];
    const x = src.extraEdge ?? { from: 'white', to: 'in' };
    return [
      ...(has(src.node.type, 'outputs', src.outPort) ? [] : [`${key}: ${src.node.type}.${src.outPort}`]),
      ...(!src.extraNode || has(src.extraNode.type, 'outputs', x.from) ? [] : [`${key}: ${src.extraNode.type}.${x.from}`]),
      ...(!src.extraNode || has(src.node.type, 'inputs', x.to) ? [] : [`${key}: ${src.node.type}.${x.to} (input)`]),
    ];
  });
  if (broken.length > 0) throw new Error(`behavioral stimuli name ports that do not exist:\n  ${broken.join('\n  ')}`);
}

test.describe('per-module per-port: BEHAVIORAL input coverage (output changes on driven input vs unpatched)', () => {
  for (const mod of REGISTRY) {
    if (mod.inputs.length === 0) continue;
    // TERMINAL SINK (zero outputs — audioOut, midiOutBuddy, sticky): with no
    // output port, an input can NEVER produce an observable output delta, so
    // there is no behavioral assertion to make. Per this spec's reconciliation
    // doctrine these are DELETED (not parked as exempt backlog): they are simply
    // not behavioral subjects. Mechanical + fail-closed — keyed on the live
    // output count, so any module WITH an output still proceeds to test-or-exempt
    // and a future zero-output module drops out automatically. Each is covered by
    // its own spec (audioOut → audio-output specs; midiOutBuddy →
    // midi-out-buddy.spec.ts; sticky → meta-domain, no audio path).
    if (mod.outputs.length === 0) continue;
    const skipReason = SKIP_SPAWN[mod.type];
    const title = `${mod.type}: each declared input perturbs the module's observable output (vs unpatched control)`;
    if (skipReason) {
      test.fixme(`${title} [SKIPPED: ${skipReason}]`, () => {});
      continue;
    }
    // ⏸ FLAKE-PARK #1847 — parked, NOT exempt and NOT deleted. The title stays
    // IDENTICAL to the live one, so un-parking is a one-entry deletion from
    // FLAKE_PARK_1847; the assertion body below is untouched and still runs for
    // every module NOT in that map.
    // LOST WHILE PARKED, per module: the only dead-input detection this module
    // has outside the behavioral smoke subset — that each declared input
    // measurably perturbs its observable output against an unpatched control.
    // ⚠ ci.yml already records that deleting the full behavioral lane left the
    // modules outside that subset with no CI dead-input coverage at all; a park
    // here removes the last of it for these modules specifically.
    // Re-enable only on a root cause (#1847); "it passes now" is not one.
    const parkReason = FLAKE_PARK_1847[mod.type];
    if (parkReason) {
      test.fixme(title, { annotation: { type: 'fixme', description: parkReason } }, () => {
        /* FLAKE-PARKED — see FLAKE_PARK_1847 and #1847 */
      });
      continue;
    }
    const modExempt = BEHAVIORAL_MODULE_EXEMPT[mod.type];
    if (modExempt) {
      test.fixme(`${title} [SKIPPED: ${modExempt}]`, () => {});
      continue;
    }

    // Filter to non-exempt inputs whose type we know how to drive.
    const drivableInputs = mod.inputs.filter((p) => {
      if (BEHAVIORAL_SWEEP_EXEMPT[`${mod.type}.${p.id}`]) return false;
      return pickInputSource(p.type, 'probe') !== null;
    });
    if (drivableInputs.length === 0) {
      test.fixme(`${title} [SKIPPED: no drivable inputs after exemptions]`, () => {});
      continue;
    }

    // ⚠ MEASURED CI FLAKE — wavecel, 2026-08-12, behavioral shard 6/6, run
    // 31577091742. Reported `1 flaky` and the job was SUCCESS; the behavioural
    // lane is additionally non-blocking, so this failure was masked twice over.
    //
    // FIRST-ATTEMPT FAILURE, verbatim:
    //
    //   wavecel.spread_cv (type=cv) → out_l (type=audio): NO observable delta
    //   C(rms=0.389±0.200 zc=22±1 cent=310±27Hz crest=2.66±1.23)
    //   P(rms=0.389±0.184 zc=22±1 cent=311±28Hz crest=2.65±1.20)
    //   Δμ(rms=0.000 peak=0.000 zc=0 cent=0Hz crest=0.01)
    //
    // ⚠ THIS IS NOT A TIMING SIGNATURE AND MUST NOT BE TREATED AS ONE. The two
    // means are IDENTICAL to three decimals across every feature — the CV did
    // nothing, rather than the measurement being noisy (each arm's own spread
    // is ±0.2, so a noise explanation would move the means, not pin them).
    //
    // THE LEADING HYPOTHESIS, UNCONFIRMED, and it comes from the module's own
    // documented behaviour: wavecel's SPREAD panned taps read NEIGHBOURING
    // WAVETABLE FRAMES, and the def says the width is "the difference between
    // neighbouring waveshapes — widest where the table changes fastest", with
    // "at Spread 1 … L and R identical". So where the loaded table's adjacent
    // frames are identical, widening the spread is CORRECTLY a no-op and
    // out_l cannot move. If the default table load is async, a probe that
    // arrives before it lands measures a flat table and sees exactly this,
    // intermittently — a race against the wavetable load in the TEST SETUP,
    // not a budget.
    //
    // NEXT STEP, stated so it is not re-derived: assert the loaded table has
    // ≥2 DISTINCT frames before probing spread_cv (a non-vacuity precondition
    // on the subject, the same shape as the audio-freeze control's `moving > 0`
    // leg), and if the table genuinely is flat at defaults then spread_cv
    // belongs in BEHAVIORAL_SWEEP_EXEMPT with that reason — not left to pass
    // on a retry. Not done here: it needs a repro on the real sweep, and this
    // session's remit was the gates, not this module.
    test(title, async ({ page }) => {
      const errors = collectPageErrors(page);

      const driver = driverFor(mod);
      // When set, the driver sequencer plays one constant held note (stable
      // spectral baseline) instead of the 60/64/67/72 arpeggio — see
      // BEHAVIORAL_HELD_NOTE_DRIVER + populateAllSequencerSteps.
      const heldNoteDriver = BEHAVIORAL_HELD_NOTE_DRIVER.has(mod.type);
      const moduleObserved = pickObservedOutput(mod, driver);
      // Alias kept for the budget block below, which is per-MODULE by design.
      const observed = moduleObserved;

      // ─── BUDGET ───────────────────────────────────────────────────────
      // Derived from the plan this test will actually execute — the sink kind,
      // the settle, the capture count and the capture spacing — NOT a constant.
      //
      // It used to be `max(90 000, inputs × 22 000 + 30 000)`, whose own
      // comment derives the 22 000 from the AUDIO plan ("aggregated read
      // 5×150ms") and which was then applied unchanged to the VIDEO plan. A
      // video port is measurably more expensive: its SUT renders continuously
      // on the same main thread every Playwright operation needs. On main
      // (run 30742314468, shard 3) that cost `lushgarden` — 3 video ports,
      // 96 000 ms — a timeout on BOTH attempts, and `luma` — 5 video ports,
      // 140 000 ms — a timeout on its first, while the audio modules sharing
      // that shard finished inside the same constant.
      //
      // The audio budget is NOT loosened by this: the model reproduces 22 000
      // for the audio plan to within 1.4 %, and `behavioral-observation-window
      // .spec.ts` asserts that it still does, so a future timeout cannot be
      // "fixed" by inflating the shared factor.
      if (observed) {
        test.setTimeout(behavioralTimeoutMs(
          drivableInputs.length,
          sinkKindOf(observed.sink),
          waitMsFor(mod.domain, observed.sink),
        ));
      }

      if (!observed) {
        // No scope-able / video-sinkable output → can't sample. We
        // shouldn't have gotten here (modules without outputs are
        // filtered via mod.outputs.length earlier in many specs); if
        // we do, fail loudly so the design gets revisited.
        await page.goto('/rack?seed=none'); // give the test SOMETHING to navigate to before asserting
        expect(
          observed,
          `${mod.type}: no observable output type — module needs a BEHAVIORAL_MODULE_EXEMPT entry or pickObservedOutput extension`,
        ).not.toBeNull();
        return;
      }

      // Per-port loop. Two spawns per port: control + patched. We
      // navigate to '/' between EACH spawn (control + patched +
      // next-iter's control...) so each spawn starts from a fresh
      // AudioContext + engine — same determinism story as
      // per-module-per-port-outputs.spec.ts outputs-emit dim. Pattern:
      //  goto('/rack?seed=none') → spawnPatch(control) → settle → read
      //  goto('/rack?seed=none') → spawnPatch(patched) → settle → read → compare
      const failures: string[] = [];
      const passes: string[] = [];
      // Rows where the INSTRUMENT missed, kept apart from module verdicts so the
      // two can never be confused for one another again (#1330).
      const harnessMisses: string[] = [];
      // Rows UNRESOLVED_ROWS names: printed with their reason, not failed.
      const unresolvedRows: string[] = [];
      // Under BEHAVIORAL_NEGATIVE_CONTROL the perturbation edge is omitted on
      // purpose, so identity is the EXPECTED outcome — counted, not failed, and
      // asserted non-zero at the end so the detector proves it can fire.
      let ncIdentityHits = 0;
      // Largest |Δ|/σ observed on any at-risk term across this module's rows.
      let maxNullZ = 0;

      // A listed row that resolves, or does nothing, is measured again, so one odd
      // capture decides neither. See needsAnotherLook.
      const queue = drivableInputs.map((port) => ({ port, results: [] as RowResult[] }));
      for (const { port, results } of queue) {
        // OBSERVE THE OUTPUT THIS PORT ACTUALLY FEEDS. The module-level pick
        // above is the default and is right for the common single-output case;
        // a per-port entry overrides it where inputs route to different
        // outputs (stereo channels), so correct separation is not measured as
        // a dead port. Falls back to the module-level pick.
        const observed = pickObservedOutput(mod, driver, port.id) ?? moduleObserved;
        // Per-port TEST-input source override (e.g. moog911a.trig1 needs a
        // fast LFO square, not the generic 4-Hz sequencer) — falls back to the
        // generic type-appropriate source when no override is registered.
        const source =
          BEHAVIORAL_PORT_TEST_SOURCE[`${mod.type}.${port.id}`] ??
          (port.type === 'video' && holds(mod.type, port.id, 'still') ? STILL_PICTURE : pickInputSource(port.type, `up-${port.id}`));
        // pickInputSource null-checked at filter time, but TS doesn't
        // see that. Belt-and-suspender check.
        if (!source) continue;

        // ─── CONTROL ─────────────────────────────────────────────────
        // SUT + driver (if needed) + context (effect-shape upstream
        // noise/video) + sink. NO upstream on test input.
        await page.goto('/rack?seed=none');
        await page.waitForLoadState('networkidle');

        const sutNode: SpawnNode = {
          id: 'sut',
          type: mod.type,
          position: { x: 400, y: 60 },
          domain: mod.domain,
          // Layer BEHAVIORAL_PARAMS (per-module) then BEHAVIORAL_PORT_PARAMS
          // (per-port) over driverFor's params so modulation-depth knobs are
          // unlocked for behavioral testing (vs. _drivers.ts's "clean output"
          // tuning for the alive-smoke). The per-port layer lets a single
          // test port override a knob without forking the whole-module params.
          params: {
            ...(driver.params ?? {}),
            ...(BEHAVIORAL_PARAMS[mod.type] ?? {}),
            ...(BEHAVIORAL_PORT_PARAMS[`${mod.type}.${port.id}`] ?? {}),
          },
        };
        const driverWiring = buildDriverEdges(mod, driver, port.id);
        const ctxWiring = buildContextEdges(mod, port.id);
        const controlNodes: SpawnNode[] = [sutNode, observed.sink.node, ...driverWiring.nodes, ...ctxWiring.nodes];
        const controlEdges: SpawnEdge[] = [
          {
            id: 'e-sut-sink',
            from: { nodeId: 'sut', portId: observed.outPort },
            to:   { nodeId: observed.sink.node.id, portId: observed.sink.inPort },
            sourceType: observed.outType,
            targetType: observed.sink.targetType,
          },
          ...driverWiring.edges,
          ...ctxWiring.edges,
        ];

        await spawnPatch(page, controlNodes, controlEdges);
        await populateAllSequencerSteps(page, heldNoteDriver, BEHAVIORAL_DATA[mod.type]);
        await audioRuns(page, waitMsFor(mod.domain, observed.sink));
        const controlSample = await readSinkAggregated(page, observed.sink);
        if (!controlSample) {
          failures.push(`${mod.type}.${port.id}: control sink read failed`);
          continue;
        }

        // ─── PATCHED ─────────────────────────────────────────────────
        // Same nodes + edges, PLUS the test-input upstream.
        await page.goto('/rack?seed=none');
        await page.waitForLoadState('networkidle');

        const patchedNodes: SpawnNode[] = [
          ...controlNodes,
          source.node,
          ...(source.extraNode ? [source.extraNode] : []),
        ];
        // ─── THE PERTURBATION EDGE ───────────────────────────────────
        // BEHAVIORAL_NEGATIVE_CONTROL=1 omits it, so the "patched" arm is the
        // CONTROL patch run a second time and every Δ the sweep then prints is
        // the instrument's own control-vs-control scatter. It is a DIAGNOSTIC
        // switch, never set in CI — with it set every row SHOULD fail, so a
        // green run under it is itself the bug.
        //
        // This exists because BEHAVIORAL_DECIDING_METRICS' own instructions
        // ("measure the control-vs-control spread per metric, then name only
        // the metrics whose floor sits ABOVE that spread") described a
        // measurement the harness gave you no way to take — so the numbers in
        // that table had to be produced by hand-editing this file, and the
        // sandwich could not be re-checked later without redoing that edit.
        //
        // It pays for itself: run against `analogLogicMaths` on main it caught
        // the harness reporting PASS — "this port perturbs the output" — on a
        // patch with NO perturbation in it (attB_cv, Δμrms 0.0104 vs a 0.01
        // rmsMean floor). That is a FALSE POSITIVE in a coverage gate, which is
        // strictly worse than the red row that led us here, and nothing in the
        // ordinary output distinguishes it.
        //
        //   flox activate -- env BEHAVIORAL_NEGATIVE_CONTROL=1 \
        //     E2E_SKIP_WEBSERVER=1 npx playwright test \
        //     per-module-per-port-behavioral --grep <module> --workers=1
        const negativeControl = NEGATIVE_CONTROL;
        const patchedEdges: SpawnEdge[] = [
          ...controlEdges,
          ...(negativeControl || UNPLUGGED_ROW === `${mod.type}.${port.id}` ? [] : [{
            id: 'e-test-up-sut',
            from: { nodeId: source.node.id, portId: source.outPort },
            to:   { nodeId: 'sut',           portId: port.id },
            sourceType: source.sourceType,
            targetType: port.type,
          }]),
        ];
        if (source.extraNode) {
          const x = source.extraEdge ?? { from: 'white', to: 'in', type: 'audio' };
          patchedEdges.push({
            id: 'e-test-up-extra',
            from: { nodeId: source.extraNode.id, portId: x.from },
            to:   { nodeId: source.node.id,     portId: x.to },
            sourceType: x.type,
            targetType: x.type,
          });
        }

        await spawnPatch(page, patchedNodes, patchedEdges);
        await populateAllSequencerSteps(page, heldNoteDriver, BEHAVIORAL_DATA[mod.type]);
        await audioRuns(page, waitMsFor(mod.domain, observed.sink));
        const patchedSample = await readSinkAggregated(page, observed.sink);
        if (!patchedSample) {
          failures.push(`${mod.type}.${port.id}: patched sink read failed`);
          continue;
        }

        const delta = computeDelta(
          controlSample,
          patchedSample,
          thresholdsFor(mod.type, port.id),
          decidingMetricsFor(mod.type, port.id),
        );
        // Largest |Δ|/σ any at-risk term reached on this module. Under negative
        // control it is a pure null draw, so the module's max IS the measured
        // headroom of NULL_NOISE_SIGMAS (see its comment).
        maxNullZ = Math.max(maxNullZ, delta.nullZ);
        const identical = samplesBitIdentical(controlSample, patchedSample);
        const row = `${mod.type}.${port.id}`;
        const verdict = classifyRow({ ...delta, identical });
        const decisive = delta.exceeded && computeDelta(
          controlSample,
          patchedSample,
          thresholdsFor(mod.type, port.id),
          decidingMetricsFor(mod.type, port.id),
          NULL_NOISE_SIGMAS * 2,
        ).exceeded;
        // One machine-readable line per row, whatever the verdict, so the sweep
        // can be tallied from any lane's log.
        // eslint-disable-next-line no-console
        console.log(`[behavioral][row] ${JSON.stringify({
          row, type: port.type, out: observed.outPort, verdict, decisive,
          listed: row in UNRESOLVED_ROWS, z: Number(delta.nullZ.toFixed(2)), detail: delta.description,
        })}`);
        if (identical && negativeControl) {
          // Expected here: this arm has no perturbation edge at all.
          ncIdentityHits++;
        }
        const where = `${mod.type}.${port.id} (type=${port.type}) → ${observed.outPort} (type=${observed.outType})`;
        const listedReason = UNRESOLVED_ROWS[row];
        results.push({ row, verdict, decisive });
        if (!negativeControl && listedReason !== undefined && needsAnotherLook(results)) {
          test.setTimeout(test.info().timeout
            + perPortBudgetMs(sinkKindOf(observed.sink), waitMsFor(mod.domain, observed.sink)));
          queue.push({ port, results });
          continue;
        }
        const objection = negativeControl ? null : judgeRow(results, UNRESOLVED_ROWS);
        if (verdict === 'PASS' && (objection || listedReason === undefined || negativeControl)) {
          passes.push(`${where}: ${delta.description}`);
          if (objection) failures.push(`${objection} (${delta.description})`);
        } else if (objection && listedReason !== undefined) {
          failures.push(`${objection} (${where}: ${delta.description})`);
        } else if (!negativeControl && listedReason !== undefined) {
          // A NAMED unresolved row: printed with its reason, never silent.
          unresolvedRows.push(`${where}: ${verdict} — listed: ${listedReason} (${delta.description})`);
        } else if (verdict === 'INCONCLUSIVE' && !negativeControl) {
          failures.push(`${objection} (${where}: ${delta.description})`);
        } else if (identical && !negativeControl) {
          // NOT a module verdict — see samplesBitIdentical.
          harnessMisses.push(
            `${mod.type}.${port.id} (type=${port.type}) → ${observed.outPort} (type=${observed.outType}): ` +
            `PERTURBATION DID NOT LAND — the patched capture is bit-identical to the control ` +
            `INCLUDING dispersion (${delta.description})`,
          );
        } else {
          failures.push(`${mod.type}.${port.id} (type=${port.type}) → ${observed.outPort} (type=${observed.outType}): NO observable delta — ${delta.description}`);
        }
      }

      // Build a multi-line message so a failure pinpoints which ports
      // didn't perturb. Pass-list is logged but not asserted (only
      // failures gate the test).
      for (const line of passes) {
        // eslint-disable-next-line no-console
        console.log(`[behavioral] PASS ${line}`);
      }
      for (const line of unresolvedRows) {
        // eslint-disable-next-line no-console
        console.log(`[behavioral] UNRESOLVED ${line}`);
      }
      // ⚠ ASSERTED FIRST AND SEPARATELY: an instrument miss is not evidence
      // about the module, and must never be answered with an exemption (#1330).
      expect(
        harnessMisses,
        `${mod.type}: the HARNESS missed — these rows measured the control patch twice.\n`
        + `  DO NOT add them to BEHAVIORAL_SWEEP_EXEMPT: that would blind the sweep to ports\n`
        + `  that work. The perturbation edge did not reach the engine before the capture;\n`
        + `  re-run, and if it persists the settle budget (SETTLE_MS) is the suspect.\n    `
        + `${harnessMisses.join('\n    ')}`,
      ).toEqual([]);

      if (NEGATIVE_CONTROL) {
        // One greppable line per module, so the false-positive RATE is a
        // measurement anyone can re-take rather than a number in a PR body.
        // eslint-disable-next-line no-console
        console.log(
          `[behavioral][negative-control] ${mod.type}: rows=${drivableInputs.length} `
          + `falsePasses=${passes.length} noDelta=${failures.length} bitIdentical=${ncIdentityHits} `
          + `maxNullZ=${maxNullZ.toFixed(2)}σ (floor ${NULL_NOISE_SIGMAS}σ)`,
        );
        // The no-delta rows are the CORRECT answer in this mode, so they are not
        // asserted — but they carry the `below-own-noise=[…]` audit trail, which
        // is the only place the derived floor's MARGIN is visible (how close the
        // null scatter came to clearing its floor). Print them, or the gate is
        // green with nothing to inspect and the next person re-derives it by
        // hand-editing this file — the exact hole #1337 was filed about.
        for (const line of failures) {
          // eslint-disable-next-line no-console
          console.log(`[behavioral][negative-control] null ${line}`);
        }

        // SELF-VALIDATION of the #1330 discriminator has MOVED — see the
        // permanent two-direction negative control next to `samplesBitIdentical`.
        // It used to be asserted here as `ncIdentityHits > 0` per module, which
        // measured the MODULE's determinism rather than the predicate's ability
        // to fire: analogVco scored 1 then 0 on consecutive negative-control runs
        // of unchanged code, and the throw pre-empted the gate below. The count
        // stays in the log line above as a diagnostic; it no longer gates.

        // ⚠ THE #1337 GATE. Under negative control there is no perturbation edge
        // in the graph, so NO row can have evidence that its port did anything.
        // Every PASS here is a false positive by construction — the sweep
        // certifying coverage of a port it never stimulated.
        //
        // This mode used to be a DIAGNOSTIC that was red by design: it asserted
        // `failures` empty, which under negative control is every row, so its
        // output could not distinguish "the calibration is sound" from "the
        // module is broken" — you had to read the pass count out of a failure
        // message by hand. Inverted here, the mode becomes a check that can
        // GATE: green ⟺ no row can pass without a perturbation edge.
        //
        // `failures` is deliberately NOT asserted below in this mode: a row
        // reporting "no observable delta" when nothing was wired is the CORRECT
        // answer, not a defect.
        expect(
          passes,
          `${mod.type}: ${passes.length} of ${drivableInputs.length} rows reported "this port `
          + `perturbs the observed output" with NO PERTURBATION EDGE WIRED (#1337).\n`
          + `  Each line below is a FALSE POSITIVE: the row's delta cleared its floors on the\n`
          + `  module's own run-to-run scatter. The fix is NEVER an exemption (that blinds the\n`
          + `  sweep to a port that may work) and never a hand-tuned per-module floor — it is\n`
          + `  that the metric which fired has a null scatter larger than its floor.\n`
          + `  READ maxNullZ ON THE LINE ABOVE: it is the largest |Δ|/σ this module reached.\n`
          + `  If it is at or past NULL_NOISE_SIGMAS (${NULL_NOISE_SIGMAS}), the multiplier is under-sized for the\n`
          + `  sweep's row count and THAT is the fix — raise it and record the measurement.\n`
          + `  "below-own-noise=[…]" on the neighbouring rows shows the derived floor working.\n`
          + `  ⚠ A row decided by a RANGE term (rms/crest/zc/centRange, or a *RangeRatio) is\n`
          + `  the KNOWN residual, not a new defect — see "WHAT THIS MODEL STILL CANNOT SEE"\n`
          + `  by NULL_NOISE_SIGMAS. It needs more samples per row, not a bigger multiplier.\n    `
          + `${passes.join('\n    ')}`,
        ).toEqual([]);
      }

      if (!NEGATIVE_CONTROL) {
        expect(
          failures,
          `${mod.type}: every drivable input perturbed the observed output\n  Failures:\n    ${failures.join('\n    ')}\n  Total drivable inputs: ${drivableInputs.length} | Passed: ${passes.length}`,
        ).toEqual([]);
      }

      expect(
        errors.significant(),
        `${mod.type} behavioral: no console / page errors during input drive (a failed resource `
        + `load reads as "Failed to load resource" with the url in brackets; see _page-errors.ts)`,
      ).toEqual([]);
    });
  }
});
