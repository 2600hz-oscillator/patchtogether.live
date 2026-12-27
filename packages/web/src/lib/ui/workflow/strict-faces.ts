// packages/web/src/lib/ui/workflow/strict-faces.ts
//
// The PROMOTED set for the workflow-mode UI-CURATION system — the face analog
// of STRICT_DOCS ($lib/docs/strict-docs). A module type in this set has been
// PROMOTED to the full curation bar: its co-located `face` MUST be COMPLETE —
// every param, every declared control family, and every numbered-legend control
// appears in `face.order` (the deny-missing-curation guarantee at the control
// surface), enforced by module-face-lint.test.ts.
//
// ⚠ THIS SET IS NOT AN INDEPENDENT ALLOWLIST — it is asserted EQUAL to the set
// of defs that declare a `face` (module-face-lint.test.ts, both directions).
// AUTHORING A `face` IS THE PROMOTION. There is no count anywhere: the old
// `|STRICT_FACES| >= 18` floor was deleted 2026-08-12 and the set identity
// carries what it protected. To un-promote a module, delete its `face`; to
// promote one, author a complete `face` and add the name here in the same PR.
//
// (Historically, modules with an unpromoted `face` were checked only for
// CONSISTENCY — no orphaned keys — while the bar rolled out. Measured
// 2026-08-12, that population is EMPTY, which is why the identity can be
// asserted rather than described.)
//
// P1 BATCH 1 (2026-07-25): the first faced-module wave — six total reworks to
// the gallery spec (the ranking model now lives in
// .claude/skills/module-surfaces/references/bespoke-surface-lessons.md).
// Each entry below carries a complete co-located `face` (order + pages + glyph)
// authored against its fullcard mock.
//
// P1 BATCH 2 (2026-07-26): the second wave — the two pitched voices (dx7,
// sixstrum), the two percussion voices (snaredrum, tomtom) and the two
// processors (shimmershine, qbrt). Same bar: a complete co-located `face`
// (order + pages + glyph + `rear`), authored from what each module ACTUALLY
// is rather than transcribed from the surface it replaced. The two pitched
// voices are
// additionally enrolled in default-pitch-accuracy (unit + e2e).
//
// P1 BATCH 3 (2026-07-26): the third wave — the plucked-string voice (karplus)
// and the four workhorse processors/utilities (filter, mixer, delay, reverb) a
// rack reaches for on every patch. Same bar: a complete co-located `face`
// (order + pages + glyph + `rear`).
//
// FACE BATCH B+ (2026-08-02): ringback — the first module PROMOTED from having
// no face at all in this wave (the batch-B reworks all rewrote existing ones).
// It ships the same bar plus the two things batch B established: the ranges
// live in ONE model module the def AND the card import
// ($lib/audio/ringback-crush-model), and its `glyph`/`order` are checked
// against measurements taken from the real DSP core rather than argued in a
// comment.
//
// FACE BATCH 3 (2026-08-03): the PF-20 wave — clap, drummergirl and
// pentemelodica, plus a RE-DO of sixstrum's shipped face. Faceplates authored
// against what each module IS rather than against the surface it replaced,
// each with a
// hero, a declared sidebar and DERIVED readouts registered in
// face-readout-values.ts (never a knob relabelled), negative-controlled
// PERMANENTLY in a per-module `*-face-model.test.ts`.
//
// sixstrum is a RE-DO rather than a promotion, and it is the entry that fixes a
// live defect: its shipped face ranked three next-STRIKE-only controls into the
// lane and had no strike key at all, so under `?shell=1` the dock offered
// twenty controls over an instrument that could not be sounded.
//
// meowbox (2026-08-08) joins that batch as a second promotion-from-nothing, and
// it is the entry that answers a wall drummergirl hit and worked around by
// DEFERRING: `module-face-lint` refuses a PANEL cell SELECTED at a lane tier and
// the 'full' lane cap is SIX, so a hero picture's first legal rank is 7 — which a
// module with four params and one audition can never reach. drummergirl dropped
// its picture and its audition together over this. meowbox ships both, because a
// `sidebar` `custom` block carries no `face.order` key and therefore no rank at
// all: the picture is `formant-bank` in the sidebar and the audition is a
// `mode:'gate'` action at rank 5. Its `gate` port is additionally the first on
// this module to DECLARE `edge` — the def's prose called it a trigger while the
// DSP's `en.adsr` sustains at 0.4, and module-docs-lint's vocabulary check does
// `if (!p.edge) continue`, so the one gate that owns that vocabulary was
// structurally unable to see it.
//
// ⚠ analogVco was authored, verified and then DROPPED from this batch. Its
// `face-analogVco-compact` VRT scene was NOT pixel-deterministic: unlike every
// other faced module, analogVco is a FREE-RUNNING oscillator, so its live
// `scope` glyph was drawing a genuinely moving saw rather than the flat
// centreline the spec header assumed (measured 254 / 154 / 315 px across three
// consecutive captures of the same tile). Its DOCK scene was stable, which
// confirmed the diagnosis — a `hero.cell` suppresses the glyph there.
// FACE BATCH 3 · analogVco (2026-08-08) — the RECOVERY of the face batch 3
// authored, verified and then dropped. Every unit gate passed at the time; the
// blocker was purely the pixel lane, and it is now fixed at the ROOT.
//
// THE BLOCKER WAS NOT WHERE THIS FACE'S OWN BRANCH THOUGHT IT WAS, and the
// correction is the interesting part. analogVco is a FREE-RUNNING oscillator —
// it sounds the instant it spawns — so the live `scope` glyph on its COMPACT
// lane tile drew a genuinely moving saw where every other face drew a flat
// centreline, and the tile could not baseline at all. The recovered branch
// concluded the fix was a `VRT_LIVE_SURFACES` mask plus a measured companion,
// and derived one honestly (1/10 unmasked vs 10/10 masked, 10 processes).
//
// It was treating a SYMPTOM. The cause was that `bootWithFace` never suspended
// the AudioContext, so EVERY face scene captured off a live graph; the roster
// got away with it because all 21 other faces are struck or silent and their
// analysers held zeros either way. #1420 freezes the graph in that ONE shared
// boot path, before the tile is framed, so a free-running voice's glyph tap is
// an analyser on a stopped graph and reads zeros like everyone else's. The mask
// this branch carried was therefore DELETED, not merged: the tile ships fully
// strict, glyph included.
//
// ⚠ AND THIS FACE IS THE FIRST REAL TEST OF THAT FIX. #1420 shipped covered
// only by a SYNTHETIC negative control, because — as its own author flagged —
// no module holding a face was free-running, so nothing in the roster could
// exercise the freeze. analogVco changes that. MEASURED 2026-08-08 (darwin,
// within-subject, vrt-face-audio-probe, 26/255 delta):
//
//   source: port=saw peak=0.999890 moving=1.953397   → genuinely free-running,
//                                                      read at the AnalyserNode
//   frozen pre-frame (shipping)          0 px, and 0 px across two INDEPENDENT
//                                        boots
//   freeze OFF                         394 px, entirely inside the glyph box
//   freeze LATE (wrong ordering)       337 px across independent boots
//
// All 21 other faces read 0 px in both perturbed configurations. So promoting
// this face converts #1420's synthetic-only coverage into REAL roster coverage,
// and it is the only entry that can catch a regression of either the freeze or
// its ORDERING. Gate derivation: 10/10 separate processes, unmasked.
//
// The face itself is unchanged from the verified batch-3 authoring, and its two
// live defects were fixed independently before it landed: the card/def bipolar
// range disagreement (#1311) and the impossible `pw`-with-an-LFO doc (897b6515).
//
// FACE BATCH 3 · macrooscillator (2026-08-09) — the SECOND free-running face,
// and the entry whose argument is that a faceplate must not paint a dead
// control as a working one. Six dials over FOURTEEN engines, three of which
// mean something different in each, so every readout is DERIVED from `model`
// plus the dial rather than read back off a knob.
//
// FOUR of them report a DEFECT rather than a feature (WAVETABLE's morph is
// dead over its bottom half, GRANULAR's is a 3-position switch, MODAL's timbre
// runs backwards, OUT spans 76.6 dB across engines). All four are worklet
// arithmetic, so they are documented rather than fixed — CLAUDE.md, and
// batch-3 INDEX rule 5.
//
// ⚠ THE MEASUREMENTS ARE DELIBERATELY NOT REPEATED HERE. Every number lives in
// `$lib/audio/modules/macro-engine-roster` and is RE-DERIVED from
// `macrooscillatorMath` on every run by `macrooscillator-face-model.test.ts` —
// so a copy in this comment could go stale while the gate stayed green, which
// is the drift this repo keeps re-learning. Freeze numbers likewise live once,
// in the FACES roster (`e2e/vrt/_shell-faces.ts`).
// FACE BATCH 3 · bluebox (2026-08-09) — the DTMF dialer, PROMOTED from having
// no face at all, and the entry that answers a question the batch had not had to
// answer: WHAT DOES `face.order` MEAN ON A MODULE WHOSE TWELVE CONTROLS ARE
// INTERCHANGEABLE?
//
// `order` is a PRIORITY ranking for the tiers that show a subset, and a
// telephone keypad has no priority. This face does not invent one. It ranks by
// LAYOUT — the twelve keys in the order a telephone prints them, DERIVED from
// `BLUEBOX_BUTTON_NAMES` rather than typed — and the property that buys is that
// every PREFIX of the ranking is still a recognisable keypad fragment: the
// 6-cell lane plate is the top two rows of a phone. The alternatives were
// considered and are all worse, including the one that is genuinely principled
// (the minimal bank cover {1,5,9,0,BLUEBOX,REDBOX}, the smallest set of keys
// that lights all ten oscillators), because it reads in a lane tile as a broken
// phone and is no more true. Then, because no prefix can carry the module's
// INFORMATION, the information moves off the key subset entirely: a `meter`
// glyph in the lane (the real hazard — eight simultaneous digits is full scale)
// and a ten-bar TONE BANK in the dock, the only surface anywhere that makes the
// shared-oscillator `+=` visible.
//
// ⚠ ITS READOUTS ARE BLIND TO A PRESS, and that is the platform, not the face:
// a `face.momentary` press writes the engine only and a gate cable is a node
// input, so neither reaches `node.params` (the source `ModuleShell.readoutValue`
// reads). Declared on the def, filed as a platform follow-up. Everything the
// numbers assert is negative-controlled in bluebox-face-model.test.ts, in both
// directions, against the REAL processor class on twelve key sets — including
// the one worklet constant the model has to mirror, which is anchored by
// measuring the shipping DSP rather than by a comment.

// FACE BATCH 3 · cube (2026-08-10) — the biggest face in the repo (26 params
// + 2 panels = 28 cells) and the first one whose HERO IS THE MODULE'S EXISTING
// RENDERER rather than a picture drawn for the faceplate.
//
// cube is "a solid and a cut": three wavetables stacked into a 3-D density
// field, read by one movable plane whose 256 samples ARE the waveform. The
// spec that preceded this face priced a cheaper 2-D hero; the owner required
// full visualisation parity, and the parity is not cosmetic — the volume
// render is the only surface anywhere that shows the cut INSIDE the solid. So
// the renderer moved out of CubeCard.svelte into `cube/CubeVizSurface.svelte`
// and BOTH mounts use it. That moved the WebGL attest basis SET (the card out,
// the surface in) and needs a real-GPU re-attest.
//
// ⚠ ITS RANKING IS THE INVERSE OF ITS OWN DEF, and that is the argument. The
// def and the pre-promotion surface both led with TUNE / FINE / MORPH /
// CONNECT and put
// the three rotations 12th-14th of 15 — an implementation order, since the
// field is computed before it is cut. Measured, the cut owns the timbre by 5×
// (`slice_ry` 0.885 rmsΔ over its travel against `morph_fc`'s 0.178), so the
// SLICE band is first and the SOLID second.
//
// ⚠ AND THE FACE'S BEST WORK IS ONE READOUT. `slice_y` is a real control that
// is inert in EXACTLY ONE STATE: the state the module spawns in. The ray march
// integrates over a window centred on the ray origin, so sliding the plane
// along its own normal moves the window and its contents together, and at
// spawn the normal IS the axis Y translates along (0.115 flat, 0.759 at ROT X
// 0.8). No surface has ever said so, and a knob readback structurally cannot —
// it prints 0.50 in both. `cube-y-live` prints `asleep — plane is flat` or
// `live`, and the `tilted` preset is one click that changes it.
//
// ⚠ THE PRE-#1448 DEFECT LIST IS PARTLY STALE AND THIS FACE DOES NOT REPEAT
// IT. Re-measured on the shipped default tables: CRUSH at its maximum is
// `acRms` 0.5528 (it used to be exactly 0.000000, a full-scale DC step), SPACE
// DIFFUSE at 1.0 is 0.2450 (likewise), and the two-table pigeonhole that left
// CONNECT bit-exactly dead at one end of MORPH is gone with the third factory
// table. A face that documented a repaired control as broken would be worse
// than one that said nothing, so every number this face prints was re-derived
// against the current DSP and is re-derived again on every run by
// cube-face-model.test.ts.

// FACE BATCH 4 · clouds (2026-08-10) — the granular TEXTURE processor, and the
// entry whose argument is that a face can be worth building for a module with
// NOTHING WRONG WITH IT.
//
// Every other promotion in this programme found a defect: a dead morph half, a
// dial that wrote values its def forbade, an instrument that could not be
// sounded. clouds has none. It has no dead controls in the ordinary sense, and
// it is the best-behaved module in its batch on level — 0 of 54 measured
// corners exceed full scale, worst −0.10 dBFS, against sidecar's +17.98 and
// resofilter's +44.4. What it has is INVISIBILITY, and each instance is
// invisible to precisely the instrument the repo would reach for:
//
//   * IT IS SILENT WHEN YOU PATCH IT — bit-zero for exactly one GRAIN LENGTH
//     (measured 60.0 / 134.1 / 300.0 / 670.8 / 800.0 ms at size 0 / .25 / .5 /
//     .75 / .9, POSITION-invariant to the sample), then ~12 dB down until the
//     2.0 s ring has filled, full level one grain after that. Nothing anywhere
//     said so. ⚠ The spec authored against `main` said "the first quarter
//     second is bit-zero" and "the step lands at t = 2.000 s to the sample";
//     both were artifacts of a 0.25 s measurement grid. The real silence is a
//     grain length and it MOVES with SIZE; the real level knee is a ~0.3 s ramp
//     starting at ≈2.02 s. Re-measured before anything was written around them.
//   * POSITION IS THE STRONGEST CONTROL AND NO LEVEL METRIC CAN SEE IT —
//     0.17 dB across the whole travel on broadband, against max|Δ| 0.99 on a
//     marked source. It would read as a dead dial in a lane tile, which is why
//     it is ranked 5 and promoted to the DOCK hero beside the one picture that
//     can show it.
//   * PITCH IS A ~10.6 dB FADER AT ZERO — a THRESHOLD, not a slope: −5.47 dB at
//     0 against −17.60 at ±0.5 st.
//
// ⚠ AND ONE THING THE FACE REFUSED TO PAINT AS WORKING — WHICH IS NOW FIXED,
// and the sequence is the argument for the whole discipline. Re-measurement
// found (the spec had not) that SIZE's top 19.50 % rendered BIT-IDENTICAL
// output: `safeLen = min(lengthSamples, 0.4·bufLen)` capped the grain at 800 ms
// while the dial's law asked for 1500. The face shipped a `CLAMPED` badge there
// rather than a working-looking dial, plus a bit-identity ORACLE pinning the
// defect to the DSP. #1456 raised the ceiling to the law's own top, the oracle
// went red exactly as it promised, and both badge and oracle are gone —
// replaced by the inverse claim measured on the SHIPPING WORKLET
// (art/scenarios/clouds/size-travel.test.ts).
//
// ⚠ ITS HERO PANEL HAS NO CLOCK, and that is the design rather than a
// limitation. A live write head would need the worklet's `fillLevel`, which is
// not an AudioParam and is never posted; anything derived from
// `AudioContext.currentTime` would make the VRT baseline a race against boot
// latency. Every pixel is a pure function of the six macros, so the tile is
// deterministic on a frozen graph, a live graph and a silent rack alike — a
// stronger guarantee than #1420's freeze, which this face therefore does not
// depend on. (Its `meter` glyph is unlit at the lane tiers for the
// mixer/reverb reason: an insert with nothing patched outputs exactly zero.)

// FACE BATCH 4 · noise (2026-08-10) — the SMALLEST module in the registry to
// carry a face, and the entry that had to argue with its own spec to exist.
//
// `` returns a verdict of NO FACE ON
// MERIT, and its arithmetic is correct: one param, zero inputs, zero modes, so
// `faceTierCap` gives mini 1 and compact 2 and ALL FOUR TIERS RENDER THE SAME
// SINGLE KNOB. This face does not dispute that and does not dress it up.
//
// It is promoted anyway because the spec measures a faceplate by its TIER
// LADDER and this module's problem is not curation, it is that THREE TRUE
// FACTS ABOUT IT ARE STATED NOWHERE — and each is invisible to the one control:
//
//   · THE THREE TAPS ARE NOT LEVEL-MATCHED. One linear gain is written to all
//     three tap gains in the same `setParam`, and they leave the module at
//     white −4.77, brown −11.84, pink −17.08 dBFS (LEVEL 1) — a 12.3 dB spread
//     that `level`'s own readback is INVARIANT to, because it prints 0.50 for
//     all three. Three derived readouts, closed-form from the coefficients.
//   · BROWN IS A ONE-POLE LOW-PASS, NOT A SLOPE. Flat below ≈ 77 Hz, −6 dB/oct
//     above — and the corner MOVES WITH THE INTERFACE (70.5 Hz at 44.1 k,
//     153.6 at 96 k) because `LEAK = 0.99` carries no `sampleRate` term while
//     the table length does. The def, the DSP header and the module manifest
//     all said a flat "1/f², heavy low-frequency content"; all three are
//     corrected in this PR, and the sidebar picture draws the actual knee.
//   · BROWN HAS NO BOUND. White is clamped at 1 by its uniform draw and pink by
//     its ROWS+1 normaliser; brown is a random walk, and 118 of 200 seeded 2 s
//     tables peak ABOVE full scale at LEVEL 1 (median 1.021, worst 1.362).
//     `noise-dsp.ts` says "peak excursions stay comfortably under ±1 … verified
//     to ~64k samples" — the shipped table is 96 000.
//
// ⚠ THE PICTURE COULD NOT HAVE BEEN A HERO CELL, AT THE FAR END OF A CONSTRAINT
// TWO FACES HAVE NOW HIT. A panel's first legal rank is 7 (module-face-lint
// refuses a panel SELECTED at a lane tier, and the lane plate is six cells).
// meowbox reached that wall with five keys and drummergirl dropped its picture
// over it; noise has ONE key and can never approach it. The `custom` sidebar
// block carries no `face.order` key at all, which is what makes a picture
// possible on a one-param module — and is the general answer, not a workaround.
//
// ⚠ AND IT IS THE FIRST FACE WHOSE HERO EMPTIES ITS ONLY BAND. One ranked key,
// promoted to `hero.control`, leaves the page-less `__all` band with nothing in
// it, and `heroFacePlan` drops an emptied band. `dock-faceplate-model.ts` wrote
// that branch defensively — "a no-op on every face declared today … landed now
// so the first face that needs it does not have to discover it" — and this is
// the face that needs it. Its VRT roster entry is `pages: 0`.
//
// ⚠ FREE-RUNNING, LIKE analogVco AND macrooscillator, AND BROADBAND UNLIKE
// EITHER. All three tables `.start()` unconditionally at factory time, so its
// `meter` glyph is live from spawn; #1420's pre-frame freeze is what makes the
// tile capturable. The two existing witnesses are periodic (a saw at a fixed
// phase), so a mis-ordered freeze shows up on them as a PHASE difference —
// which is why macrooscillator catches it only intermittently. A broadband
// witness has no phase to land on. NOT YET MEASURED as such — the claim is a
// PREDICTION for `vrt-face-audio-probe` to settle, not a result.
//
// OWNER CONSTRAINT, 2026-08-10 ("preserve today's look"): no pixel of the
// existing surface moved, the module keeps one prominent LEVEL control and its
// three
// jacks, and nothing is renamed or recoloured. The one difference the first
// pass could NOT honour is the reason this face was held a release: a ranked
// param paints as `KnobConic`, so the dock showed LEVEL as a dial where the
// card draws a FADER — on a module whose whole visual identity is one centred
// throw. The owner's answer was the platform `fader` cell kind rather than an
// exception, and `noise` is its first consumer (`face.paramCells`); clouds,
// mixer and vca are fader cards too and inherit it when they are faced.

// FACE BATCH 5 · cofefve (2026-08-10) — the analog delay, PROMOTED from having
// no face at all, and the entry whose argument is that A FACEPLATE MUST BE ABLE
// TO SAY THAT A CONTROL IS WAITING ON ANOTHER CONTROL.
//
// FIVE of its twenty-three params are BIT-EXACTLY inaudible at the factory
// default and two more are within a percent of it — SEVEN asleep in all,
// because each is the dependent half of an ENABLER PAIR whose enabler ships
// closed. Nothing on the pre-promotion panel said so, so a new user turned a
// third of
// the panel and hears nothing. That is a legibility defect, not a DSP one: four
// of the five pairs are the ordinary correct convention (a depth at zero
// silences its rate, a feature off silences its shaping controls), and the
// face's job is to make the dependency VISIBLE — the ranking puts every enabler
// above its dependents, a five-line sidebar block names each pair's live state,
// four presets open all five enablers in one click each, and the hero counts
// what is currently asleep.
//
// ⚠ AND BAND HINTS DO NOT PAINT AT REST EITHER — which is worth recording,
// because the face was designed on the assumption that they do. `face.hint` and
// `face.title` being annotation-gated was known; `bandHeaderPlan` blanks EVERY
// band hint under the same flag, by the same owner directive. The declaration
// is present, module-face-lint's reachability clause is green, and the rendered
// dock shows six bare band labels. Only capturing the panel and looking at it
// showed that. So this face's argument rests entirely on the three surfaces
// that DO paint unconditionally — the hero count, the hero picture's captions
// and greyed WOW ripple, and the five-line sidebar block — and the band hints
// carry the MECHANISM as a fourth tier for annotation mode.
//
// ⚠ THE SAME LOOK-AT-IT PASS CAUGHT A SHARED-PRIMITIVE DEFECT, which this face
// deliberately does NOT fix. Three of the newly declared `options` rosters
// ellipsized in their `.seg` buttons (`SYS…`, `PING-P…`, `CIRCUL…`, `STATE…`)
// while `faces-parity` stayed green, because it reads `textContent` — the DOM
// says `Ping-Pong` while the panel paints `PING-P…`. The cause is measured on
// cofefve's def: `.seg` is `flex: 1`, i.e. flex-BASIS 0, so buttons split the
// group's max-content width EQUALLY and every caption gets exactly the roster
// MEAN — zero margin by construction, so the widest caption of any uneven
// roster always clips. It is ALREADY LIVE on cloudseed `pre`/`post`,
// warrensspectrum `LIVE`/`FREEZE` and tidyVco `-1`/`0`/`+1`. The one-line fix
// (`flex: 1 1 auto`) repaints those three modules' dock baselines, so it wants
// its own PR and an owner preview. Two caption workarounds were tried and
// MEASURED, and both failed: shortening `System` to `SYS` NARROWED the group
// and clipped `MIDI` harder, and equalising by character count still clipped by
// 1–3 px because equal characters are not equal pixels. Hunting a caption set
// that measures identically is calibrating against one renderer — the thing
// CLAUDE.md's frame-count rule exists to forbid — so the full names stay.
//
// ⚠ THE SPEC IT WAS BUILT FROM WAS WRONG ABOUT PAN, and the error was in the
// INSTRUMENT rather than the analysis — which is why it is recorded here.
// Measured with the SAME signal in both inputs, PAN MODE moves nothing at any
// setting of anything except PAN, from which "PAN is its enabler" follows and
// is false. PING-PONG swaps the two channels' FEEDBACK, and a swap of two equal
// things is the identity, so a probe feeding L and R the same waveform is
// structurally blind to the one mode that does not need PAN at all. Feed them
// different waveforms, or skew them with STEREO, and PING-PONG wakes at PAN 0
// (measured 2.31e-1 / 2.84e-1 against a bit-exact 0.00e+0 at pan alone). PAN
// MODE therefore has TWO enablers with different jurisdictions, both ranked
// above it, and the `ping-pong` preset opens STEREO and leaves PAN at 0 so the
// corrected fact is the one a click teaches.
//
// ⚠ TWO DEFECTS FIXED INLINE, both pure def/card. `syncPeriod` was declared as
// a user PARAM while being host-written 62 times a second by the factory's own
// `setInterval` — a control that cannot hold a value, and one that a COMPLETE
// face would have been obliged to paint. It is off the control surface; the
// worklet still declares it and the bridge still writes it, so no audio and no
// wiring changed. And `CofefveCard.svelte` re-typed 34 literal ranges the def
// already declares — the most of any card in its batch — so it is now bound
// through `paramSpec` and enrolled in RANGE_BOUND_CARDS + MAPPING_BOUND_CARDS,
// which is what makes the divergence visible to a gate at all.
//
// ⚠ ONE DEFECT DELIBERATELY NOT FIXED: DRIVE GAIN ships at 0.1 of 10, which is
// neither the DSP's own exact bypass (`driveGain <= 0` is an early return) nor
// an audible drive — a sliver of saturation at 1 % of the control's travel that
// leaves DRIVE MIX and DRIVE ITERATIONS with almost no authority. Whether that
// default is intended is an owner question, and changing it changes the
// module's shipped sound and re-pins its ART baseline, so it is DOCUMENTED (on
// the param, in the band hint, in the sidebar) rather than changed in a face PR.
//
// Every number this face prints is DERIVED and negative-controlled in BOTH
// directions in cofefve-face-model.test.ts, and the claims that are about audio
// are re-derived from the REAL worklet processor class on every run — so a DSP
// fix turns a stale claim RED instead of leaving the faceplate insisting on a
// repaired defect.

// FACE BATCH 4 · marbles (2026-08-11) — the rack's only RANDOM SOURCE, and the
// FIRST FACE AUTHORED UNDER THE NO-PROSE DIRECTIVE.
//
// Owner, 2026-08-11, on the shipped clouds faceplate: *"i really don't like any
// of this text… we should prefer almost zero AI authored text, and all future
// faceplate work should reflect that. our old faces are pretty self
// explanatory. i want to lose all the ai text, and bring back right click →
// annotate based on authored docs."* So this face has NO `hint`, NO band hints,
// NO explanatory captions and NO editorial band headers — six plain labels
// (`CLOCK`, `T GATES`, `T LOOP`, `X`, `QUANTISER`, `X LOOP`), a picture, and
// eleven bare values. Everything it learned is in the def's `docs`, one
// right-click away, and in the PR body.
//
// ⚠ marbles IS THE MODULE MOST TEMPTED TO NARRATE, which is what makes it a
// real test of that directive rather than an easy one: randomness genuinely
// cannot be read off knob positions. The answer taken here is to choose values
// that ARE the fact:
//
//   · `T random` / `X random` print `p = (2·dv − 1)²`, so DÉJÀ VU's travel
//     reads 100 % → 0 % → 100 %. That the MAXIMUM of the knob is not the
//     maximum of the behaviour is then visible by turning one dial.
//   · `T loop` / `X loop` print `free`, not `8 steps`, while their DÉJÀ VU is
//     0 — because LENGTH is BIT-EXACTLY inert there, and that is the shipped
//     default. The picture does the same thing in pixels: one slot, not eight.
//   · `glide 0 %` and `quantiser off` sit next to each other at the shipped
//     STEPS 0.50, which is the whole story of that dial's dead gap.
//
// ⚠ THE SPEC IT WAS BUILT FROM WAS WRONG FOUR TIMES, every one the same failure
// — probing a random process at ONE SEED on a coarse grid — and the corrections
// are recorded on the def. The headline: it reported the T loop as SATURATED
// across the top half of DÉJÀ VU while only the X loop was non-monotone. BOTH
// are non-monotone and both peak at exactly 0.5; the saturation was an artifact
// of `length 4` plus an IOI-tolerance metric on a seed whose four slots
// happened to sit on one side of the gate threshold. The oracle measures the
// per-clock GATE WORD at the shipped length 8 instead, which has neither
// problem.
//
// ⚠ ONE DEFECT DOCUMENTED, NOT FIXED: `t_model` 1 (CLUSTERS) is a two-line
// commented STUB that falls through to the COIN generator, in both the worklet
// core and the host mirror — bit-identical `t1` AND `t2` at three separate
// biases, with DRUMS as a passing control. Implementing it means porting the
// firmware's cluster generator, which changes audio and re-pins nothing that
// exists yet (there is no `art/baselines/marbles/`), so it is its own PR. The
// faceplate prints `CLUSTERS → COIN` rather than painting a dead model as a
// working one.
//
// ⚠ AND IT DECLARES NO GLYPH, which is the one finding this face made about
// ITSELF. It shipped `glyph: 'meter'` through three passes on the reasoning
// that marbles free-runs and a meter is what a 64 px tile can honestly say —
// until the binding was read rather than assumed. `primaryAudioOutPortId`
// matches `type === 'audio'`, and marbles declares none: t1/t2/clk are `gate`,
// x1/x2/x3 are `cv`. `glyphBinding` therefore returns `{ kind: 'static' }`,
// `tap` is undefined, and `<VuMeter>` falls back to its `level = 0` default —
// twelve segments that can never light, on the busiest module in the rack. It
// also means marbles is NOT a witness for #1420's audio freeze, which the same
// draft claimed: it free-runs, but nothing on the face was ever reading it.

// FACE BATCH 4 · resofilter (2026-08-11) — the clean multi-mode filter, and the
// SECOND face authored under the owner's no-prose ruling. (It was authored
// concurrently with `marbles` above, which landed first; the two branches
// reached the same shape independently, which is the useful part — the ruling
// is specific enough to converge on.) Nothing on this panel is a sentence: no
// `face.title`, no `face.hint`, no band caption, and no signal-flow block —
// that last one struck by the same day's SEPARATE ruling ("lets stop doing
// these and clean up the existing ones"), and it would have been a poor block
// here regardless, since one SVF whose five modes are taps off one shared state
// is one box rather than a chain. The band header is a plain label and every
// readout is a value and a unit. Everything explanatory went into `docs`, which
// is what right-click → annotate already reads.
//
// ITS ONE ARGUMENT: RESONANCE is a single dial setting a single number
// (`k = 2 − 2·res`, floored at 0.003) that becomes a different KIND of quantity
// in each mode, and no surface on the module said so. A `resonance` readback
// prints `0.30` in all five states while the player hears
//
//   LP · HP   a PEAK at cutoff, exactly 1/k — measured −6.02 / −2.92 / +1.94 /
//             +13.98 / +33.98 / +50.46 dB at res 0 / .3 / .6 / .9 / .99 /
//             ≥.9985, identical in both modes and at every cutoff 50 Hz–15 kHz
//   BP        that peak AND the band's −3 dB width
//   NT        WIDTH ONLY — the notch is a TRUE ZERO at cutoff at every
//             resonance, and the dial runs 2.53 → 0.004 octaves, which a
//             broadband level metric reads as 0.55 dB of nothing at all
//   AP        NEITHER — magnitude is exactly 1 at every frequency and every
//             resonance (span 0.00 dB over the whole travel) while `max|Δ|`
//             runs 9.3e-4 → 1.4e0. A pure phase rotation, invisible to every
//             level-based instrument in the repo.
//
// The face says that with TWO readouts that are each other's negative control
// — `peak` live in LP/HP/BP, `width` live in BP/NT/AP — plus a sidebar picture
// that switches to PHASE in allpass, because a magnitude plot there is a flat
// line, i.e. a picture certifying that a live control is dead.
//
// ⚠ FOUR OF THE SPEC'S NUMBERS DID NOT SURVIVE RE-MEASUREMENT, and two of them
// were the same mistake twice: a Q≈333 filter read before it had settled.
// `` reports the plateau gain
// as 50.441 dB and back-derives an "implied k_min ≈ 0.003006" from it — but
// `resToK` floors k at EXACTLY 0.003 (50.4576 dB), and the measurement
// converges there on a 2 s render (50.4547 / 50.4576 / 50.4576 / 50.4576 dB at
// 1 / 2 / 4 / 8 s). It likewise reports the notch as "50 dB deep and zero
// octaves wide" at resonance 1.0: −68.0 dB on a 1 s render, −154.9 dB on 4 s
// and 16 s. The notch is a true zero at every resonance. Its "18 of 60 corners
// exceed full scale" does not reproduce and cannot — the count is a property of
// which 60 corners (9 on a plausible grid) — so the face publishes the robust
// form instead: +50.46 dB of peak gain with nothing limiting, i.e. a −6 dBFS
// sine leaving at +44.46 dBFS. And its L/R dB figures do not reproduce while
// its `max|L−R| = 5.281e-1` does to the digit, so the CLAIM holds and only the
// reference level differed. Everything else in the spec reproduced unchanged.
//
// ⚠ AND THE SPEC'S ONE STATED BLOCKER WAS NOT ONE. It calls declaring `options`
// on MODE "a contract change (task docs:accept)" costing "+5 contract-lock
// lines". `contract-signature.ts` projects id/min/max/curve/default/units and
// nothing else, so naming a value moves ZERO lines — measured, contract-lock is
// byte-identical across this PR. Declaring it also let the def stop
// hand-duplicating `RESOFILTER_MODE_NAMES` — the copy's stated reason (an SSR
// `sampleRate` import) was false; the DSP lib takes `sr` as an argument
// everywhere.
//
// ⚠ THE SPEC'S OTHER WARNING ABOUT `options` RE-MEASURES **TRUE**, AND THIS
// FACE'S FIRST ANSWER TO IT WAS WRONG. It says filter's three two-letter
// captions already render `LP · H… · B…` at the dock — screenshotted on `main`,
// they do. The first draft here argued a five-caption roster was SAFE because
// an EVEN roster splits evenly and therefore cannot clip. The pixels say
// otherwise: the MODE cell is 182.5 px, `.seg` is `flex: 1 1 0%` → 31 px per
// button → 15.0 px of content box, and the captions lay out at LP 14.13 ·
// HP 16.02 · BP 15.11 · NT 15.72 px, so THREE OF FIVE clip (`H…`, `N…`, `A…`).
// Evenness was never the mechanism; total width is. The deficit is 0.1–0.4 px
// — ONE more pixel of button width fits all five.
//
// ⚠ AND EVERY CHEAP INSTRUMENT CALLED IT CLEAN. `scrollWidth === clientWidth`
// on all five (a one-line ellipsis leaves no overflow); a canvas `measureText`
// at the computed font returned 12.92 / 14.80 / 13.91 / 14.52 px, all under
// 15.0, because `measureText` DROPS `letter-spacing` — 0.6 px × 2 chars is
// exactly the 1.2 px it misses against a Range measurement; and `faces-parity`
// reads `textContent`, which an ellipsis does not change. A 3× screenshot of
// the cell is what found it. It ships anyway, because every alternative a face
// can reach is worse: without `options` the control is the `0.00`…`4.00` rotary
// this declaration exists to remove, `paramCells: 'grid'` hides the roster
// behind a chip, and the real fix (`.seg { flex: 1 1 auto }`) repaints five
// other modules' dock baselines and wants an owner preview.
//
// ⚠ TWO THINGS THE FACE DOCUMENTS RATHER THAN FIXES, both because they are
// contract or DSP changes that want their own PR and re-pin:
//   · `cutoff_cv` declares `cvScale: 'linear'` on a LOG-tapered param, so the
//     CV adds ±9990 **Hz** and clamps. From 1 kHz that is 5.64 octaves down and
//     3.46 up; at the 20 Hz bottom of the dial it cannot travel down AT ALL.
//     38 of the registry's 44 log-curve CV targets declare `log` (symmetric at
//     ±4.98 oct), including the qbrt and moog904c cutoffs. The `cv reach`
//     readout STATES the window.
//   · nothing limits the +50.46 dB peak. A DSP question with an ART re-pin.
//
// ⚠ AND ONE DELIBERATE NON-FIX ON THE CARD, WHICH THE GATES ARGUED WITH.
// `ResofilterCard.svelte` is now range- AND mapping-bound, and one of the five
// bound props is a NO-OP: MODE passed `curve="linear"` where the def says
// `discrete`, and `Knob.svelte` branches on `log`/`exp` only, so `discrete`
// falls through to linear and nothing renders differently. The first attempt
// left it unbound on exactly that reasoning (CLAUDE.md's "check the consumer
// reads it") and `card-range-source`'s curve-AGREEMENT clause refused, rightly:
// a range-bound card is CERTIFIED def-bound, and "this disagreement happens to
// be harmless" is the argument that lets the next one not be. What the binding
// does not do is make MODE detented. That needs the PRIMITIVE — the five-state
// Segmented the def now declares `options` for, which the DOCK renders — and
// swapping it on the card would move the `resofilter` vrt.spec baseline by
// roughly the 865 px #1213 measured for the identical swap on filter: UNDER
// DOCK_MAX_DIFF, therefore invisible to the gate AND unrepinnable by
// `--update-snapshots`. Its own PR, with an owner preview and a `git rm` first.
// The card is otherwise pixel-unchanged.

// FACE BATCH 4 · rings (2026-08-11) — the exciter-driven RESONATOR, PROMOTED
// from having no face at all, and the entry whose argument is that A MODULE
// THAT CANNOT BE SOUNDED IS NOT A FACEPLATE PROBLEM UNTIL SOMEONE LOOKS.
//
// rings is a BODY, not a voice. With nothing patched and nothing struck the
// output is not "quiet", it is EXACTLY ZERO — measured peak 0.000e+0 on both
// taps in both models over a 1 s render of the shipping worklet; the
// Float32Arrays are untouched. And until this PR the module could not be
// struck from ANY surface: `RingsCard` had a MODEL button, six faders and a
// jack field, and no strum. A user who spawned RINGS and turned all seven
// knobs heard nothing, with no indication why. That is the sixstrum defect on
// the pre-promotion surface rather than on a face, and it is fixed through ONE
// seam — a `strumCs` ConstantSource on worklet input 2 plus the
// factory's `manualTrigger` read key, the karplus pattern verbatim.
//
// ⚠ THE SPEC IT WAS BUILT FROM WAS STALE IN FOUR PLACES, and re-measuring
// first is the only reason this face does not repeat them. `strum` was said to
// declare no `edge` — it declares `edge: 'trigger'` and has since #1436. The
// ODD/EVEN separation was given as "116 dB, every bin" — measured per bin
// h1..h8 it is 129 / 124 / 113 / 110 / 110 / 110 / 98 / 84, so the honest
// figure is 84 dB at the worst bin and 116 is not the minimum of the spec's
// own table either. A claimed peak-find artifact at structure 0 does not
// reproduce (EVEN's h2 beats its h4 by 1.7 dB, as the spec's own §1 table
// already showed). And SYMPATHETIC's T60 was said to go back UP at high
// damping; measured it plateaus (490 / 342 / 340 ms at damping .5 / .75 / 1)
// rather than reversing. Everything else in it reproduced to the digit,
// including the mirror-symmetry table, the 5.37 dB model step and the 0.107 dB
// limiter no-op.
//
// ⚠ AND THE READOUT THIS FACE MOST WANTED IS NOT ON IT. Two knobs set the ring
// time and only one says so — BRIGHTNESS is documented as a tone control and
// moves T60 25x at a fixed DAMPING — but the number cannot be printed
// honestly: MODAL's T60 depends on the INTERFACE SAMPLE RATE, measured
// 3889 / 7420 / 476 ms at 44.1 / 48 / 96 kHz for one fixed pair of settings,
// because the decay constant is `q/(pi*sampleRate)` with no compensating term.
// The ratio is no better (18.2x / 25.3x / 3.4x). So the finding is carried by
// the band LABEL, which paints unconditionally where a hint does not, and the
// rate dependence is documented on the def as the DSP defect it is — a patch
// saved at 48 k is a different instrument at 96 k. Fixing that moves audio, so
// it is not folded into a faceplate PR.
//
// Its hero picture reaches `hero.cell` where meowbox's and noise's could not:
// a panel's first legal rank is 7 and rings has nine rankable keys, so the
// pickup comb is a real hero cell rather than a sidebar consolation.
//
// ⚠ IT SHIPS WITH NO SIDEBAR AT ALL, and that is the second owner directive
// this face absorbed mid-build. It carried one `signal-flow` block; the owner,
// looking at analogVco's, ruled the genre out entirely — "this really isn't
// accurate. lets stop doing these and clean up the existing ones, get rid of
// them." So the block is gone and NOTHING replaced it: an empty sidebar is
// reported as empty rather than padded with filler. Seven faces already ship
// this way (adsr, karplus, mixer, delay, reverb, tomtom, qbrt).
//
// The two directives are one rule. A faceplate states values; the explanation
// — the chain, the measurements, the two-knobs-set-the-decay finding — lives in
// `docs` for right-click → annotate. A stage list is additionally the surface
// most likely to go stale: a hand-maintained picture of code that moves
// underneath it, with no gate able to notice.
//
// ⚠ OTHER FACES STILL DECLARE `signal-flow`, so the shared renderer STAYS
// until the fleet sweep (#1468) lands — deleting it here would blank their dock
// panels in a faceplate PR for one module. Deliberately NOT stating how many:
// that is a population count, it goes stale the moment #1468 lands a partial,
// and `grep -l "kind: 'signal-flow'"` answers it against the tree.
// FACE BATCH 6 · sidecar (2026-08-14) — the stereo sidechain DUCKER, the first
// entry of the resumed queue, and the entry whose argument is that A MODULE CAN
// BE ENTIRELY CORRECT AND STILL BE UNREADABLE FROM ITS OWN CONTROLS.
//
// The audit found no dead control, no unexposed DSP capability and no
// card/def range disagreement. What it found is that FOUR of the nine faders
// print a number that is not the answer, and in each case the knob is not
// merely incomplete but INVARIANT to the thing that decides it:
//
//   · THRESHOLD IS NINE dB FROM WHERE DUCKING ACTUALLY STARTS, for two
//     independent reasons it cannot show. The detector is a stereo-linked sum
//     of rectifiers (`|aL| + |aR|`), so a mono main normalled to both channels
//     reads exactly 20·log10(2) = 6.0206 dB above its own peak — measured at
//     three amplitudes, the offset is that value every time — and the soft KNEE
//     opens `knee/2` BELOW the threshold (onset −17.99 / −19.49 / −20.99 /
//     −23.99 / −29.99 dB at knee 0 / 3 / 6 / 12 / 24, i.e. `threshold − knee/2`
//     to the hundredth). The dial says −18.00 in all of them.
//   · RATIO IS BLIND TO THRESHOLD, and the dial is badly non-linear in its own
//     top half: 0 / −12.010 / −18.015 / −21.018 / −22.820 dB at 1 / 2 / 4 / 8 /
//     20 against a full-scale mono main, so the last two thirds of the travel
//     buy under 2 dB.
//   · INPUT LVL AND MAKEUP ARE THE SAME DIMENSION, EXACTLY. `compressor-dsp`
//     step 9 multiplies the sidechain by both and `duckLin` is computed from
//     the MAIN pair alone, so the ordering is irrelevant: `inLvl 2 / makeup 0`,
//     `inLvl 1 / makeup 6.0206` and `inLvl 0.5 / makeup 12.0412` render
//     bit-identically. Neither readback can print the sidechain's real gain,
//     and at `inputLevel` 0 the path is silent whatever MAKEUP says.
//   · ENVMAG PRINTS 1.00 WHETHER ENV IS DEAD OR OVERSHOOTING. It is
//     audio-invariant (bit-identical output RMS at 0 / 0.5 / 1 / 2 — which is
//     why it is ranked LAST of nine), and its output is unclamped, so ENV
//     passes 1.0 whenever the reduction passes 24 dB. Measured 1.6889–1.7044 at
//     the DEFAULT envMag of 1.
//
// ⚠ THE MOST IMPORTANT FACT ABOUT THE MODULE IS ONE THE FACEPLATE IS
// STRUCTURALLY UNABLE TO STATE, and it is recorded here rather than faked.
// Measured: with the SIDECHAIN pair unpatched the output is BIT-IDENTICAL with
// every one of the nine controls at either extreme (0.003926950, 0.007853659,
// 0.011779882, 0.015705380 in both; peak 0.500000000 in both) — the box is a
// wire and the whole panel is inert. With the MAIN pair unpatched the reduction
// is exactly 0.000000 and six of the nine are inert. A `FaceReadoutValue` is
// `(read) => string` over PARAMS and can never observe a cable, so this went
// into `docs` (where right-click → annotate reads it) and NOT into a readout
// that would have had to guess. The readouts instead name their operating point
// in their own labels — `@ FS` is a full-scale mono main.
//
// ⚠ THREE DOCUMENTATION DEFECTS FIXED INLINE, all measured, none of them audio:
// `makeup` was documented as "a fixed OUTPUT gain … to bring the overall level
// back up" and provably is not (output bit-identical at 0 / 12 / 24 dB with the
// SC unpatched — it gains the ducked sidechain only); the ENV overshoot was
// documented as something that happens above envMag 1 when it happens at any
// envMag > 0; and `inputLevel` declared `units: '%'` on a 0..2 range — the ONLY
// such param in the registry, every other `%` param being 0..100 — so a
// faceplate would have painted `1.00 %` where the module means 100 %. That one
// is fixed with a `format` rather than by rescaling the range: the worklet's
// parameterDescriptor is 0..2 and every saved rack holds a 0..2 value, so
// moving the range would be an audio-affecting migration for a display bug.
//
// ⚠ AND ONE DEFECT THE FACE'S OWN ORACLE CAUGHT IN THE FACE ITSELF. Two
// bit-identical INPUT LVL / MAKEUP states printed `0.0 dB` and `-0.0 dB`,
// because `fmtDb` branches on `v > 0` and `20·log10(0.5) + 6.0206` evaluates to
// −2.8e-10. The readout that exists to show the two knobs are interchangeable
// was printing two different strings for the same state. `snapDb` fixes it and
// the equivalence is now an assertion rather than a claim.
//
// Every number above is RE-DERIVED on every run by sidecar-face-model.test.ts
// against the shipping `packages/dsp/src/lib/compressor-dsp.ts` — including a
// negative control on the ORACLE ITSELF (a deliberately mis-scaled knee term
// must redden the same comparison), so a DSP fix turns a stale faceplate claim
// red instead of leaving the panel insisting on a repaired defect.

// THE FACEPLATE QUEUE · Q11 — NINE LIVES, the ⅓-ladder modulation fan-out
// (2026-08-15), and the entry whose whole argument is that A KNOB CAN BE
// CORRECT AND STILL BE INVARIANT TO THE MODULE.
//
// §1 of the queue ranked the pool by PARAM COUNT and this module — 2 params, 1
// input, 9 outputs — is a rejection on that measure. It is the `noise` case
// verbatim: one dial, promoted because several stated facts about its taps are
// unprintable from it. RATE prints ONE frequency for NINE outputs 6561× apart.
// Measured through THIS module's own factory, port id by port id, at the
// shipped Rate of 1 Hz: out1 1.00 s, out5 1.4 min, out8 36.5 min, out9 1.8 h —
// and at the bottom of the dial (0.01 Hz) out9's cycle is 7.6 DAYS.
//
// ⚠ THE AUDIT'S SHARPEST FINDING IS ABOUT THE GLYPH, and it is the `noise`
// lane-meter hazard answered rather than repeated. With nine outputs, ANY
// analyser-backed glyph reads exactly one of them and paints it as the module.
// Here `primaryAudioOutPortId` returns NULL — every output is `cv`, so there is
// no audio output to resolve — which means `glyph: 'meter'` would have given
// `{ kind: 'static' }`, no tap, and twelve VuMeter segments that can never
// light: the marbles defect, verbatim, on a module with nine jacks. The face
// declares `'waveform'` instead, which resolves `{ kind: 'wave-morph' }`: a
// PARAM-DERIVED single cycle of the `shape` morph, tapping nothing. That is
// honest here for a module-specific reason — the waveform is genuinely SHARED
// by all nine taps, so the picture is of every output rather than one of them.
// Both halves are permanent legs of `ninelives-face-model.test.ts`.
//
// ⚠ AND THE ⅓ LADDER RE-MEASURED **TRUE**, which is the result the queue's own
// warning said not to assume. `art/scenarios/ninelives/ladder.test.ts` drives
// the shipped worklet through the def's factory in a real OfflineAudioContext
// and reads each DECLARED port's rate by unwrapped phase slope (a saw at
// `shape 1` IS the phase, so the same estimator resolves 100 Hz and 0.0152 Hz
// with one code path — a Goertzel cannot see out9 at all in a 1 s window).
// Every rung lands within 2.5e-7 relative of `rate × (1/3)^(n-1)`. Before this
// scenario NOTHING joined the factory's port map to what the processor writes:
// the module unit test pins the map against its own arithmetic, the DSP unit
// test indexes a scratch array with no port ids in it, and the ART profile
// drives the PROCESSOR CLASS with its own `out1..out9` literal.
//
// ⚠ TWO THINGS CORRECTED, NEITHER AUDIO. The def, its DSP core header, its
// `docs` and the module manifest all said out1 is "IDENTICAL to a normal LFO",
// unqualified. It is bit-identical at the LFO's shipped `depth` default (0.5,
// where the LFO's own `depth·2` scaling reaches unity) and at NO other depth —
// NINE LIVES has no depth control, so every tap is a fixed full-scale ±1. Both
// halves are permanent ART legs. And the def carried `const OUT_COUNT = 9`
// beside a nine-entry `outputs` literal while `ninelives-dsp.ts` sized the
// processor's loop off its own `NINE_LIVES_OUTPUT_COUNT` — two unjoined copies
// of the ladder length, where a disagreement publishes silently dead jacks. The
// def now imports the DSP constant and derives the roster from it, so the
// disagreement is unrepresentable rather than merely untested, and the
// hand-typed count is gone. `contract-lock.txt` is byte-identical across it.
export const STRICT_FACES: ReadonlySet<string> = new Set<string>([
  'phases',
  'beads',
  // P1 batch 1 — first 6 module faces
  'adsr',
  'cloudseed',
  'kickdrum',
  'lfo',
  'tidyVco',
  'vca',
  // P1 batch 2 — 6 more faces (2 pitched voices, 2 drums, 2 processors)
  'dx7',
  'qbrt',
  'shimmershine',
  'sixstrum',
  'snaredrum',
  'tomtom',
  // CYMBAL (2026-12-19): five bands under a hero (decay graph + VOICE switch +
  // STRIKE). Ships on the shell.
  'cymbal',
  // P1 batch 3 — 5 more faces (1 voice, 4 processors/utility)
  'delay',
  'filter',
  'karplus',
  'mixer',
  'reverb',
  // face batch B+ — the stereo crush (first promotion from no face at all)
  'ringback',
  // FACE BATCH 3 (2026-08-03) — see the header note above.
  'clap',
  'drummergirl',
  'pentemelodica',
  // FACE BATCH 3, cont. (2026-08-08) — see the header note above.
  'meowbox',
  // FACE BATCH 3 · the recovered free-running oscillator (2026-08-08).
  'analogVco',
  // FACE BATCH 3 · the fourteen-engine macro voice (2026-08-09).
  'macrooscillator',
  // FACE BATCH 3 · the DTMF dialer (2026-08-09) — see the header note above.
  'bluebox',
  // FACE BATCH 3 · the 3-D wavetable navigator (2026-08-10) — see below.
  'cube',
  // FACE BATCH 4 · the granular texture processor (2026-08-10) — see above.
  'clouds',
  // FACE BATCH 4 · the three-tap noise source (2026-08-10) — see above.
  'noise',
  // THE FACEPLATE QUEUE · Q23 — the first TABBED face, and the first VIDEO
  // module promoted here (2026-08-18). 31 params, 31 CV ports, 3 outputs.
  //
  // TABBED UNDER THE 2026-08-18 OWNER RULING, and the bar was MEASURED rather
  // than eyeballed: 31 params across TEN distinct control shapes (`discrete
  // 1..3` · `linear 1..12` · `0.5..11` · `0..8` · `discrete 0..1` · `0..2pi` ·
  // `4..60` · `-1..1` · `0.5..12` · `0..1`). Ten pages — `count`, then
  // figure/place/look per spiro — clear DOCK_TAB_MIN_BANDS = 7 without padding.
  // The four-page alternative (one page per spiro) was rejected on the ruling's
  // own words: it does not reach the rail AND it puts ten controls in a band,
  // which is `DOCK_ROW_MAX_CONTROLS` exactly — the dense-band shape the ruling
  // names.
  //
  // ⚠ THE AUDIT'S FINDING IS THAT TWENTY OF THE THIRTY-ONE PARAMS ARE
  // BIT-EXACTLY INERT AT SPAWN. `count` ships at 1, so spiro 2 and spiro 3
  // render nothing at all while carrying full, plausible-looking banks of ten
  // dials each. Nothing in the product said so, and it is the single most
  // expensive thing about the module to discover by hand. All three hero
  // readouts are gated on it — which is also what makes them un-fakeable by a
  // knob readback: at `count = 1`, perturbing any of spiro 3's ten dials moves
  // NONE of them while its own dial happily reports the new value.
  //
  // ⚠ SECOND FINDING: `inside` had NO `options` ROSTER — the fourplexer class
  // again, on the choice between a HYPOTROCHOID and an EPITROCHOID. The card
  // named the two states in a local `formatInside()`, and promotion removes the
  // card, so the faceplate would have rendered a two-position dial reading
  // `0`/`1` for the most visible decision on a spiro. Roster declared on the
  // def; cosmetic, so `contract-lock` does not move.
  //
  // ⚠ THIRD FINDING, and it is the one worth printing: WHETHER A FIGURE CLIPS
  // IS SCALE-INVARIANT. Only the FIXED circle is bound-constrained — its centre
  // bounces inside a box inset by its own screen radius `R * scale` — while the
  // drawn curve may overflow, which the module intends. So the curve reaches
  // past the frame exactly when `curveMaxReach > R`, and `scale` multiplies
  // BOTH sides and cancels. A zoom control that cannot change whether the
  // picture clips is not what a player assumes. Measured at the shipped
  // defaults: spiro 1 reaches 4.2 against R = 5 and always fits; spiro 2
  // reaches 7.5 against R = 7 and spiro 3 reaches 9.0 against R = 5, so both
  // can clip.
  //
  // ⚠ `glyph: 'none'` IS REQUIRED AND COUNTER-INTUITIVE. A video def has no
  // `audio` output, so `primaryAudioOutPortId` returns null and any other glyph
  // resolves to `{kind:'static'}` and reddens the dead-glyph clause. The
  // picture arrives from `hasVideoSurface(def)` instead, so `'none' + blank
  // tile` and `'none' + live picture` are indistinguishable from the
  // declaration — the face test asserts `hasVideoSurface`, which is the only
  // thing that tells them apart.
  //
  // The card also gains the SCREEN ON/OFF preview toggle (owner ruling
  // 2026-08-18), persisted in `node.data` like backdraft's so it survives a tab
  // switch. It can never tear down a producer here: the picture is produced by
  // the VIDEO ENGINE's module instance and this card only READS it, so
  // collapsing stops a BLIT and nothing else.
  'spirographs',
  // THE FACEPLATE QUEUE · Q29 — the 4x4 hard router (2026-08-18). Four
  // selectors, eight inputs, four outputs, one idea repeated four times.
  //
  // ⚠ THE AUDIT'S FINDING IS A CONTROL LOSS THAT PROMOTION WOULD HAVE CAUSED,
  // and it is the STOP-2 class the skill's grep is blind to because the
  // affordance is not a `<button>` — it is a DECLARATION THAT WAS NEVER MADE.
  // `sel1..sel4` are `curve: 'discrete'` with NO `options` roster, so nothing in
  // the def says what any of the four positions is CALLED. The pre-promotion
  // surface answered that in its own markup (`← IN {value + 1}`), and promoting
  // the module stops that surface rendering — so the faceplate would have
  // rendered
  // four dials reading 0..3, on the module whose entire job is "which input",
  // with nothing anywhere naming an input. Every gate is green either way:
  // `contract-lock` pins min/max/curve (a roster is cosmetic and not
  // projected), `module-face-lint` counts CELLS not names, and the card's own
  // test asserts the markup it hand-wrote. Fixed in this PR by declaring the
  // roster ONCE in `fourplexer-select.ts` and having BOTH the def and the card
  // read it — which also makes `paintsReadout` true, so the dock gets a named
  // button row and the lane dial paints `IN 2` instead of `2`.
  //
  // ⚠ NO GLYPH, AND IT IS FORCED RATHER THAN CHOSEN. Every output is typed
  // `cv`, so `primaryAudioOutPortId` returns NULL and every glyph kind falls
  // through to `{ kind: 'static' }` — the #1692 dead-glyph shape the lint
  // refuses by name. This is `moog921a`'s situation, and like it the assertion
  // lives in the module's face-model test with a negative control rather than
  // in a comment.
  //
  // NOT CONTROL-HEAVY, measured against the 2026-08-18 tabbed-face ruling: four
  // params at ONE distinct control shape (`discrete 0..3`), and one honest idea
  // to group them into. "Lots of controls of different types" is the bar and
  // this module is the opposite of both halves of it, so it takes a single
  // unlabelled band rather than a rail.
  'fourplexer',
  // FACE BATCH 5 · the analog delay (2026-08-10) — see the header note above.
  'cofefve',
  // FACE BATCH 4 · the random source (2026-08-11) — see the header note above.
  'marbles',
  // FACE BATCH 4 · the clean multi-mode filter (2026-08-11) — see above.
  'resofilter',
  // FACE BATCH 4 · the exciter-driven resonator (2026-08-11) — see above.
  'rings',
  // THE FACEPLATE QUEUE · Q6 — the 4-channel attenuating mixer (2026-08-14).
  //
  // The queue called this one MARGINAL on merit and it clears STOP 1 on the
  // half the rule cares about: the refusal needs ALL of ≤2 params / no control
  // families / no node.data affordances / no derived quantity worth a readout,
  // and this module fails the first and the last. Its four channel knobs ARE
  // interchangeable (the bluebox problem — a priority order over four identical
  // controls carries no information), so the ranking is by LAYOUT and the
  // INFORMATION moved to three derived readouts, each a join over five knobs
  // that no single readback can perform. The load-bearing one: at the shipped
  // defaults every attenuator is 0 and the mix bus is BIT-EXACTLY SILENT while
  // MASTER reads a confident `1.00`.
  //
  // Audited before authoring (the #1661 swolevco class): all four declared CV
  // inputs MOVE THE AUDIO through the CV path, measured on the shipping worklet
  // at the input index the DEF publishes, each paired with a knob positive
  // control, a bit-exact knob/CV equivalence leg and an instrument negative
  // control. attenumix cannot fail that way by the same mechanism — its
  // `cv1..cv4` are audio-rate worklet INPUTS, not `paramTarget` AudioParam
  // shadows — and `attenumix-cv-path.test.ts` now asserts both halves of that
  // sentence permanently, including that no attenumix input ever becomes one.
  'attenumix',
  // FACE BATCH 6 · the stereo sidechain ducker (2026-08-14) — see above.
  'sidecar',
  // FACE BATCH 6 · the two-engine spectral resynthesizer (2026-08-15).
  //
  // ⚠ THE PROMOTION IS GATED ON A PANEL, not on the face. This module's
  // 8-band FILTERBANK is `node.data`, not ParamDefs, and before this batch its
  // ONLY editor was `WarrensspectrumCard.svelte` — which promotion removes
  // from both surfaces. Shipping the face without `WarrensspectrumBankPanel`
  // would have made the bank unreachable: the samsloop failure, on a module
  // that has a live bank rather than an absent sample. The panel is registered
  // as the `ws-filterbank-{n}` shell cell and carries a `data` probe on
  // `wsBands[0].send`, so a dead editor is red rather than merely invisible.
  //
  // ⚠ AND THE AUDIT CAME FIRST. All six declared `paramTarget` CV inputs were
  // verified LIVE through the CV path — not the knob path — before a line of
  // face was written (`art/scenarios/warrensspectrum/cv-path.test.ts`), because
  // the two modules audited before it were both defective (#1661, #1662).
  'warrensspectrum',
  // THE FACEPLATE QUEUE · Q9 — the timbre-sweep oscillator (2026-08-15).
  //
  // A free-running voice — the third in the roster, after analogVco and
  // macrooscillator. Everything the header note above says about #1420 applies
  // here and is the reason this is not a repeat of the analogVco drop:
  // `bootWithFace` suspends the graph before the tile is framed, so a live
  // `scope` glyph reads zeros like every struck sibling. The glyph is kept — on
  // a WAVETABLE oscillator the trace is the readout of the control the hero
  // promotes. It is NOT a third freeze-ORDERING witness; see the roster entry
  // in `_shell-faces.ts` for what has and has not been probed.
  //
  // ⚠ THE AUDIT CAME FIRST, and for once it found nothing: all five declared
  // `paramTarget` CV inputs move the audio through the CV path
  // (`art/scenarios/wavetable-vco/cv-path.test.ts`), and the KNOB and CV legs
  // agree to every printed digit on every row — the strong form, since it says
  // the CV terminal is the SAME terminal the knob writes, not merely a live
  // one. That result is only worth anything because the sweep carries its
  // positive controls (a GainNode leg, a worklet-AudioParam leg, and a per-input
  // knob leg) permanently; a green sweep with no controls is indistinguishable
  // from a sweep that measured nothing.
  //
  // ⚠ IT DID FIND A LIVE CARD/DEF DIVERGENCE, and this PR is what pays it.
  // `WavetableVcoCard` passed `min={0}` on `fmAmount`/`pmAmount` where the def
  // declares `-1` — the analogVco backdraft class, so the documented polarity
  // inversion was unreachable from the card while the def-driven dock face
  // reaches all of it. It sat in `OPERATIONAL_DEBT` with a stated release
  // condition ("rides a PR that also carries the vrt-update.yml dispatch"), and
  // a face PR is definitionally that PR: the card is now `paramSpec`-bound, the
  // debt entry is DELETED rather than re-worded, and the card baseline is
  // re-captured by this branch's dispatch.
  'wavetableVco',
  // THE FACEPLATE QUEUE · Q11 — the ⅓-ladder modulation fan-out (2026-08-15).
  // See the header note above.
  'ninelives',
  // FACE BATCH 6 · the four-stage destructive echo (2026-08-15).
  //
  // ⚠ THE FACE EXISTS BECAUSE TWO OF THE FIVE DIALS ARE A STABILITY BOUNDARY
  // WEARING THE LABELS OF TASTE CONTROLS. The four AnalogDelayCore stages are in
  // SERIES and each carries an in-loop tanh drive whose small-signal gain is
  // `1 + DECAY·(1+stage)·0.8` — up to 4.20 at the last stage — and that
  // multiplies the feedback INSIDE each stage's own loop, so `FEEDBACK_MAX =
  // 0.995` does not bound it. The module stops decaying at
  // `FEEDBACK · 0.995 · (1 + DECAY·3.2) = 1`; the shipped default sits at 0.82,
  // i.e. 0.11 of DECAY or 0.11 of FEEDBACK from a patch that rings forever. The
  // card said none of it and no gate could: it is a VALUE, and every gate here
  // reads a DECLARATION.
  //
  // ⚠ AND A SPEC CLAIM WAS MEASURED AND REFUTED BEFORE IT WAS SHIPPED. The
  // batch-6 spec asserted the boundary is a function of DELAY too (a bisected
  // table sliding 0.318 → 0.208 of DECAY across the travel). That bisection used
  // a LEVEL threshold over a fixed-length render — an instrument that cannot
  // separate "does not decay" from "decays slowly", and a longer tape decays
  // slower in wall-clock time by construction. Under a RATE instrument (dB/s
  // between two late windows) the boundary is loop gain 1.000 at 0.02 s, 0.15 s,
  // 0.6 s AND 1.5 s. The `margin` readout is a closed form rather than a 3-D
  // interpolation over an artifact because of that correction.
  //
  // ⚠ AUDITED BEFORE AUTHORING (the #1661/#1662/#1664 class). This module
  // declares exactly ONE `paramTarget` CV input, and a one-row sweep is where
  // the audit is cheapest to skip: `art/scenarios/charlottes-echos/cv-path.test.ts`
  // drives the DEF's OWN FACTORY under node-web-audio-api and asserts not only
  // that the cable moves the audio but that `CV(+Δ)` and `KNOB(base+Δ)` are the
  // SAME RENDER TO THE BIT — a live jack wired to the wrong terminal passes the
  // movement leg and fails that one. It found no defect, which is a result.
  'charlottesEchos',
  // THE FACEPLATE QUEUE · Q13 — BUGGLES, the wogglebug (2026-08-15): the chaos
  // DISTRIBUTOR, and the entry whose argument is that FIVE JACKS CANNOT BE
  // SUMMARISED BY A PICTURE OF ONE.
  //
  // 5 params, 3 inputs, 5 outputs. It rolls ONE random decision per woggle tick
  // and sprays five correlated views of it — slewed, stepped, the tick as a
  // gate, a probabilistic ratchet of that tick, and the slewed voltage
  // ring-modulated — so the whole patch drifts together because it all came
  // from the same roll. RATE reaches all five and prints none of them: it is a
  // normalised 0..1 dial over a LOG map spanning 500x.
  //
  // ⚠ THE GLYPH DECISION IS THE ninelives HAZARD WITH THE OPPOSITE PORT SHAPE,
  // and it is a measurement. ninelives could not resolve a tap at all (every
  // output `cv`, so `primaryAudioOutPortId` returned NULL). Here exactly one of
  // five jacks is typed `audio` — RING — so ANY glyph but 'none' resolves
  // `{ kind: 'live-audio', portId: 'ring' }` and paints one fifth of the module
  // as the module. And it could not even paint that: the shell's tap is
  // GLYPH_TAP_FFT_SIZE = 2048 samples ~ 42.7 ms, while RING's carrier at the
  // shipped RATE is 0.30028 Hz — a 3.330 s period, so the window is 1.3% of ONE
  // CYCLE, and 53% at the very top of the dial. The picture would be a creeping
  // line at every knob position, resolving LIVE, so no gate would flag it. The
  // face declares `glyph: 'none'` and spends the picture's budget on a FIVE-ROW
  // OUTPUT TABLE instead — one row per declared jack, each depending on a
  // different subset of the knobs. Both halves are permanent legs of
  // `buggles-face-model.test.ts`, including the control that 'scope' HERE would
  // have tapped `ring`, so the 'none' is a decision rather than an omission.
  //
  // ⚠ AUDITED BEFORE AUTHORING, and it found TWO live defects — see the
  // preceding commit. `external_clock` captured 16.7% of the rising edges a
  // player sent (a 0.667 ms analyser ring against a 33 ms poll), FLAT across
  // every clock rate, because the answer is geometric; it now uses the shared
  // windowed `createEdgeCounter` and captures 100.0%. And RING was documented
  // as "audio-rate ... patchable straight into the audio path" in four places
  // while its carrier tops out at 12.5 Hz, under the floor of hearing — the
  // #1701 false-VALUE class, invisible to `contract-lock` (which pins `ring` as
  // `type: 'audio'`, correctly) and to the one ART leg named for RING, which
  // mirrors the construction at 200 Hz, 667x above the real carrier.
  'buggles',
  // THE FACEPLATE QUEUE · Q12 — the two fixed filter banks, promoted as a PAIR
  // (2026-08-15). They share `moog-filterbank-dsp`'s centre grid and
  // `buildFilterBank`'s wiring verbatim and differ only in which slice they
  // import, so they share ONE faceplate model
  // ($lib/ui/modules/moog-filterbank-face-model) and one rank law. Authoring
  // them separately would have guaranteed two layouts for one idea.
  //
  // ⚠ THE CV AUDIT IS VACUOUS HERE BY CONSTRUCTION, AND THAT IS STATED RATHER
  // THAN RUN AS A NULL SWEEP THAT PASSES. Both defs declare exactly one input
  // (`audio`, plain audio) and one output; neither declares a `paramTarget`
  // port, a `cv` port, or an `_cv` stem. The rig that stopped #1661/#1662/#1664
  // has no port to drive here, so a green `cv-path` sweep on these modules would
  // report nothing about them. `moog-filterbank-face-model.test.ts` asserts the
  // ABSENCE directly instead — zero cv-typed ports and zero paramTargets on
  // either def, in a leg that goes red the day someone adds one without an
  // audit.
  //
  // ⚠ THE RANK IS THE FREQUENCY AXIS, AND THE PREMISE WAS MEASURED. "N identical
  // band levels have no priority to express" is the spec's claim; per-section
  // authority (max |ΔdB| of the summed response when one level is driven 0.5→1
  // and 0.5→0) puts the 914 inside 2.07x across fourteen sections and the 907A
  // inside 3.54x across ten — and the two banks rank their own sections in
  // DIFFERENT orders, so an authority rank would have split the pair. See the
  // face comment on moog914.
  //
  // ⚠ WHAT THE AUDIT DID FIND is a VALUE, which is why no gate here could have:
  // the sections are summed by Web Audio fan-in, i.e. COHERENTLY, and they
  // overlap. At the shipped 0.5 defaults the 914's twelve band centres span
  // 7.1 dB and its summed response ripples 20.9 dB; the 907A ripples 17.5 dB and
  // carries a -21.6 dB null at 209 Hz that the 914 does not have. Both defs
  // documented that state as "a neutral middle to boost or cut from". The docs
  // are corrected in this PR and the three hero readouts publish the numbers
  // live.
  'moog907a',
  'moog914',
  // THE FACEPLATE QUEUE · Q20 — the noise + filter utility drawer (2026-08-18).
  // Three params, one input, FOUR outputs, and two instruments sharing a panel
  // and no signal path (measured: a 200 Hz sine through `audio` leaves `lp`/`hp`
  // bit-identical at LEVEL 1 and LEVEL 0). Merit is the `noise` argument with
  // more of it — four unprintable facts over four taps, not three over three.
  //
  // ⚠ THE AUDIT'S FINDING IS THE FILTER'S Q, AND NO GATE IN THE TREE COULD HAVE
  // SEEN IT. `moog923.ts` creates two `BiquadFilterNode`s and never assigns
  // `Q`. For `lowpass`/`highpass` the Web Audio API reads `Q` in DECIBELS
  // (`α = sin ω0 / (2·10^(Q/20))`) and defaults it to 1 — so the frequency the
  // knob sets, which the def called "the corner" in five places, is where the
  // filter reads +1.00 dB. Measured on the shipping factory at knob 0, 0.25,
  // 0.5, 0.75 and 1: the real −3 dB point is 1.3293x the declared corner on
  // `lp` and 0.7520x on `hp`, and each tap carries a +1.96 dB hump 0.36 oct
  // inside its own passband. Every closed form matches the analog prototype at
  // Q = 10^(1/20) exactly, which is how we know it is the platform default
  // showing through rather than a modelling choice. `contract-lock` pins
  // min/max/curve and is structurally blind to a filter coefficient; the
  // module's own unit test asserts `cutoffToHz` and the biquad's `.frequency`
  // agree, which they do — the number is simply not the corner. The DOCS are
  // corrected in this PR and the face publishes the real −3 dB points live;
  // whether the clone should CARRY 2 dB of unchosen resonance is an audio
  // question for the owner's ears and is filed separately, because an audio
  // change does not belong in a face PR that self-merges on green.
  //
  // ⚠ AND THE SECOND FINDING IS THE SHIPPED DEFAULT. Both dials default to 0.5,
  // so a reader concludes the two taps meet in a clean crossover at 894 Hz.
  // They do not: the −3 dB points move as x and 1/x off that shared corner, so
  // the taps OVERLAP by 0.82 oct — a band that arrives at both jacks. That is
  // the `split` readout, and it is the one number on this module that no single
  // dial can even approximate.
  //
  // ⚠ NO GLYPH, which is the #1692 finding answered rather than repeated.
  // `primaryAudioOutPortId` takes the first `audio` output — `white` — so every
  // glyph kind resolves to a live tap on the NOISE half and nothing can point
  // one at `lp`/`hp`. A glyph also costs a compact cell (three knob columns, or
  // two plus the glyph), so a filter patch would trade a dial it is using for a
  // picture of a path it is not. `noise` decided the other way on the opposite
  // facts and both decisions are in their face comments.
  'moog923',
  // THE FACEPLATE QUEUE · Q34 — the contour generator (2026-08-19). Four
  // params, five inputs, two `cv` outputs, two honest pages, no rail.
  //
  // ⚠ THE FINDING IS THAT THREE OF THE FOUR DIALS PRINT A DURATION THE MODULE
  // DOES NOT DELIVER, and one of the three is wrong by the amount a DIFFERENT
  // knob is turned. `egCoeff` makes each T a TIME CONSTANT (a ~99.3 % approach)
  // while each stage exits on its OWN threshold — attack at `level >= 0.999`,
  // decay at `|level − esus| <= 1e-3`, release at `level <= 1e-4` — so a stage
  // takes `T · ln(k)/5` and only the attack's `k` is a constant. Measured on
  // the SHIPPING worklet at 48 kHz, held gate, at the def's own defaults: the
  // dials read 10 / 200 / 400 ms and the module delivers 13.833 / 239.667 /
  // 695.958, a 949.458 ms contour against a dial sum of 610 (×1.5565). Holding
  // T2 at its default and sweeping ESUS moves the delivered settle 276.313 →
  // 262.063 → 239.667 → 92.104 → 0.021 ms **while the T2 dial reads 200.000 at
  // every one of them**. Nothing in the product said any of this; the three
  // hero readouts now print it live, and each is the other two's negative
  // control because `rise` is exactly ESUS-invariant and the other two are not.
  //
  // ⚠ THE INSTRUMENT WAS WRONG FIRST, in the way the queue's own spec records:
  // detecting the SUSTAIN stage by comparing a `Float32Array` sample to the
  // float64 literal `0.6` reports ZERO sustain samples, which reads exactly
  // like "this module never sustains". `Math.fround` fixes it, and what caught
  // it was the POSITIVE control — a HELD gate certainly sustains, so a probe
  // reporting 0 there is broken rather than the module (it reports 275 833).
  //
  // ⚠ INERTNESS DISCRIMINATES NOTHING HERE, which is worth saying because the
  // three faces before this one were each carried by a dead-at-spawn finding.
  // With `gate` unpatched, sweeping EACH of the four across its full declared
  // range leaves BOTH outputs bit-identical — all four are dead at spawn, so
  // #1758's habit finds four dead knobs and separates none of them. The ranking
  // rests on the time law instead. Positive control: with the gate held, T1, T2
  // and ESUS all move the output and T3 correctly does not (it needs a fall).
  //
  // NO GLYPH, and it is forced rather than chosen: both outputs are `cv`, so
  // `primaryAudioOutPortId` returns null and every kind except `'envelope'`
  // falls through to the dead `{kind:'static'}` — and `'envelope'` does not
  // rescue it either, because that arm keys on four HARDCODED param names
  // (attack/decay/sustain/release) and this module's are t1/t2/esus/t3 by
  // design. #1888 carries the declaration-shaped fix; ⚠ it is an ENABLER, not
  // a blocker, and its comment records why a role mapping ALONE would draw the
  // DIAL contour and so restate the very defect this face exists to expose.
  'moog911',
  // THE FACEPLATE QUEUE · Q35 — the dual trigger delay (2026-08-19). Three
  // params, two `gate` in, two `gate` out, two honest pages, no rail.
  //
  // ⚠ THE MERIT IS ONE NUMBER THE MODULE COULD NOT PRINT: the clock rate above
  // which the output is COMPLETELY SILENT. There is no trigger queue — an edge
  // arriving inside a running countdown RE-ARMS it — so a clock at or above
  // `1/delay` never lets one finish. Measured on the SHIPPING worklet at the
  // 0.1 s default, rising edges on `out1` over a 3.0 s render: 4 Hz -> 12/12,
  // 8 Hz -> 24/24, 9.9 Hz -> 29/30, then 10 Hz -> 0/30, 16 Hz -> 0/48,
  // 32 Hz -> 0/96. A CLIFF, bisected to 9.998958 Hz against a predicted
  // 10.000000. Positive control: the same 16 and 32 Hz clocks at the 0.002 s
  // minimum give 48/48 and 96/96. That is #1886 — FILED, NOT FIXED here, because
  // adding a queue changes what the module sounds like and belongs to the
  // owner's ears; the face makes it visible and the docs now state it.
  //
  // ⚠ STOP 2 HAD A REAL ITEM AND `options[]` PAID IT FOR FREE. The card renders
  // a live three-state NAME (OFF / PARALLEL / SERIES) from an exported const the
  // shell never reads, so a def-driven face would have printed `0.00` — a
  // functional-parity regression, which is a hard requirement rather than a
  // trade. `mode` was already `curve: 'discrete'`, so declaring the roster costs
  // no contract line and no attest, and the names come back from the
  // DECLARATION instead of from card markup.
  //
  // ⚠ AND THE OBVIOUS DISCRETE-MISMATCH FINDING IS FALSE HERE. `Knob.svelte` has
  // no `discrete` branch and the pure core clamps `mode <= 0 … >= 2`, which
  // together predict the card's name disagreeing with the DSP over HALF the
  // dial. Measured: 0 of 41 sampled positions disagree, because the WORKLET
  // rounds first and the boundaries bisect to 0.4999999851 / 1.4999999404 —
  // exactly `Math.round`. Promotion is behaviour-preserving on `mode`. The same
  // reasoning is CORRECT for `moog921b.range`; only reading the consumer
  // separates them.
  //
  // Ranking `delay1, mode, delay2`, and rank 2 is measured rather than asserted:
  // driving TRIG 2 ALONE gives one pulse in OFF and NONE in PARALLEL or SERIES,
  // so MODE turns an input JACK on and off while DELAY 1 is never conditional.
  // All three params are bit-exactly inert at spawn, so — as on moog911 —
  // inertness discriminates nothing and the ranking rests on the gating.
  'moog911a',
  // THE FACEPLATE QUEUE · Q36 — the CP3 mixer (2026-08-19). Five params, five
  // inputs, SEVEN outputs, two pages.
  //
  // ⚠ THE MERIT IS THE READOUT, NOT THE RANKING, and the face comment says so
  // plainly rather than presenting a channel-numbered mixer's channel order as
  // a redesign. `order` IS declaration order.
  //
  // THE FINDING: `cp3ChannelGain(k) = clamp(k,0,1)·2`, so UNITY IS AT THE DIAL'S
  // MIDPOINT and every one of the five knobs SHIPS AT MAX. Measured on the
  // shipping worklet (1 kHz sine, Hann-windowed single-bin DFT past the 80 Hz
  // smoother, with the instrument's own positive control first — a known 0.5
  // sine reads 0.500000 at its bin and 0.000000 at a wrong one): four
  // correlated unity inputs sum to a bus peak of 8.0000, i.e. +18.062 dB OVER
  // FULL SCALE, 10.0000 with EXT 4 also patched, and there is NO clamp or
  // saturator anywhere in the path. Nothing in the app said so.
  //
  // ⚠ OF SEVEN JACKS, TWO ARE THE KNOBS' BUSINESS. Sweeping every one of the
  // five knobs 1.0 -> 0.0 leaves `multiple_one/two/three`, `plus_twelve` and
  // `minus_six` BIT-IDENTICAL; the three multiples are bit-identical to each
  // other and to `in1`; the two references are constants (+2.400000 /
  // -1.200000, ratio exactly -2). The face groups them on the rear card so
  // nobody hunts for the knob that changes a multiple.
  //
  // ⚠ AND THE 4TH CHANNEL SHIPS A REDUNDANT CONTROL DIMENSION. `cp3Mix` applies
  // `(in4+ext4)·atten4·g4`, so the bus sees only the PRODUCT: swapping CH 4 and
  // ATT 4 with different signals on the two jacks is BIT-IDENTICAL at every
  // pair tried (max abs diff 0.000000000000), against a non-interchangeable
  // control pair that differs by 2.106857. This CORRECTS the earlier reading
  // that the two "look the same and are not". #1884 would change the equation;
  // that is audible on any saved rack and moves an ART baseline, so the face is
  // drawn against TODAY'S code with the redundancy stated rather than hidden.
  'moogCp3',
  // THE FACEPLATE QUEUE · Q7 — the full mixer (2026-08-15). 91 params, 111
  // input ports: 1.86x the previous largest face (pentemelodica, 49 cells).
  //
  // ⚠ CORRECTED 2026-12-21 — THE NOTE THAT STOOD HERE DESCRIBED A TRAY THAT NO
  // LONGER EXISTS. It said the `m` key routed to a separate pinned tray
  // (`dockStore.toggle('bottom', 'pinned-mixmstrs')` → `DockRail` →
  // `DockCardHost`), that the tray was BYTE-IDENTICAL before and after this
  // promotion, and that the always-on `pinned-mixmstrs` "cannot reach
  // `DockFullView` at all outside the e2e hook". All three stopped being true
  // in two steps: #1739 made the tray paint this face (`view='drawer'`), and
  // the owner's request of 2026-12-21 removed the tray altogether — `m` now
  // calls `dockStore.toggleFullView('pinned-mixmstrs')`, the same seam as a
  // module's Expand pill, so the always-on mixer IS a `DockFullView` pane
  // (`DOCK_KEY_TO_PINNED` in `workflow-pins.ts`; the dock-key handler in
  // `Canvas.svelte`).
  //
  // What is true today: this face has ONE dock surface, the pane, for the
  // pinned mixer and for every other instance alike (the submixes and parallel
  // buses the def explicitly supports), plus the lane tile for the instances
  // that have one. A mixer the player PARKS in a rail (right-click → Dock to
  // …) paints the same face through `DockCardHost`.
  //
  // ⚠ THE AUDIT FOUND FOUR MEASURED FACTS AND THE FACE PUBLISHES ALL FOUR.
  // Eighteen of ninety-one controls are BIT-EXACTLY inert on a factory-fresh
  // module (16 thresh/ratio behind a bypassed compressor, 2 PRE/POST switches
  // behind sixteen shut sends) against a measured module floor of 2.9062e-4;
  // two correlated full-scale channels already clip the bus (peak 1.2797 at
  // the defaults, and nothing limits); the per-channel VU tap WAS a mono sum
  // reading 0.0000e+0 on an anti-phase channel the master carried at full
  // level (fixed in slice 3b — stereo taps, energy-combined read('levels'));
  // and the comp macro overwrites a saved compressor at load, measured
  // +29.174 dB. The first three are hero readouts here. The fourth is a
  // def/factory bug that changes saved-rack audio and is NOT fixed in a face
  // PR — see the note on `applyCompMacro`.
  'mixmstrs',
  // MOOG 993 TRIGGER & ENVELOPE VOLTAGES (2026-08-19) — promoted on the back of
  // the #1911 fix, and the NARROWEST merit case in the set, recorded as such.
  //
  // Three params, no families, no `node.data`, and the three routers are PEERS,
  // so the "what does a shrinking tier keep" argument is nearly empty: mini
  // shows ROUTE 1 because it is the first out on the panel. What earns the two
  // baselines is the hero readout — the module's CONFIGURATION (a 1→3 trigger
  // multiple, or three outs split between two clocks, both named in its docs)
  // is a property of all three switches at once and no switch can print it.
  //
  // The cells are SEGMENTED rather than dials as a consequence of the def: each
  // router declares an `options` roster, which `paramCellKind` renders as a
  // segmented cell at the dock and which paints OFF / FROM 1 / FROM 2 instead
  // of a bare number. Before #1911 these were `curve: 'linear'` dials over a
  // DSP selecting on exact float equality — 149 of 201 dial positions delivered
  // silence — so promoting this module BEFORE that fix would have shipped the
  // same continuous dial onto a def-driven faceplate.
  'moog993',
  // THE FACEPLATE QUEUE · Q32 — OUTLINES, a stateful particle field, and the
  // face whose PAGES carry the module's hardest-to-discover property
  // (2026-08-19).
  //
  // FIVE OF ITS SEVEN KNOBS ARE LATCHED AT SPAWN. `d`, `v`, `spd`, `decay` and
  // `shape` are copied into each shape as it is born; turning them afterwards
  // changes nothing about what is already on screen. A player who turns SPEED
  // and sees nothing move is looking at a control that only applies to the
  // future. So `pages` groups by WHEN a control acts — spawn clock / latched at
  // birth / live field — rather than by what it affects, and the band labels
  // are the only place a resting faceplate states it.
  //
  // ⚠ `rotation` is the ONLY live control and still ranks sixth, because
  // `mapAngularVel(0.5)` is BIT-EXACTLY 0 and 0.5 is the shipped default — the
  // inertness-at-spawn rule beating conceptual importance.
  //
  // The four readouts are not joins; each exists because its mapping is
  // DISCONTINUOUS where the dial is not (`rate`'s engage step from no-clock to
  // 3996.50 ms; `decay = 0` as a persist MODE with the default sitting exactly
  // on it; `shape`'s six 0.166667 bands). Two of them are a PARITY requirement
  // — the card prints shape and spin, and promotion deletes the card.
  'outlines',
  // TREE.oh.VOX (2026-08-19, queue Q3) — promoted on the back of #1658, and the
  // entry whose READOUTS refute its own CUTOFF knob.
  //
  // The voice sweeps its ladder per sample by Open303's hardware-measured law,
  // `instCutoff = cutoff · 2^(scaler·(env − offset) + accentGain·env)`. At the
  // def's own defaults the CUTOFF DIAL SAYS 1000 Hz while the filter rests at
  // 533.4 Hz and peaks at 3757.6 Hz — the dial's number is a frequency the
  // filter is never at. Holding CUTOFF still and sweeping ENVMOD moves the peak
  // 1463 → 9651 Hz while REST moves the OPPOSITE way, 835 → 341 Hz, and no knob
  // readback can see either.
  //
  // ⚠ ITS AUDITION IS NOT OPTIONAL AND THE DEF SAYS SO. treeohvox is bit-silent
  // with nothing patched (0.000e+0 over 145 frames), and its card's gate pad
  // reached the dock only while it had no face. `treeohvox-gate-{n}` is ranked
  // THIRD — inside the compact lane budget — so the smallest tile showing more
  // than one control can already sound the voice.
  //
  // ⚠ ACCENT IS RANKED DOCK-ONLY on a measurement, not a preference: the
  // audition ConstantSource drives worklet input 1 (`gate_in`) alone, so an
  // auditioned note is never accented and ACCENT does nothing on the only
  // surface that can sound the module unpatched.
  'treeohvox',
  // MOOG 984 4×4 MATRIX MIXER (2026-08-19) — the first face whose subject is a
  // TABLE, and the entry that retires a "needs a MATRIX cell" blocker as stale.
  //
  // It needed no platform work. `consoleGridCols` already turns a band into a
  // fixed-column CONSOLE GRID when its clusters are equal-sized and stacked, so
  // ONE band of four 4-cell clusters renders the matrix with column j sharing a
  // centre down all four input rows — the mechanism shipping on mixmstrs.
  // (Declaring FOUR bands instead is the trap: `packRun` packs `[4,4,4,4]` into
  // two rows of eight and there is no matrix left.)
  //
  // ⚠ ITS SIXTEEN CONTROLS ARE BIT-EXACTLY SYMMETRIC — one generator loop, one
  // identical GainNode each — so unlike every other entry here the RANKING
  // carries nothing, and the face says so instead of dressing it up. What earns
  // the two baselines is the four hero readouts: `out_j = Σ_i in_i · m_ij`, so
  // an output's gain is a JOIN over a column that no cross-point can print. The
  // matrix makes that blindness geometric — a readback of `m11` moves
  // convincingly while being invariant to `m21`/`m31`/`m41`, three quarters of
  // what OUT 1 actually carries — and both negative-control legs are permanent
  // in `moog984-face-model.test.ts`.
  //
  // Its lane tile today is the un-migrated PLACEHOLDER (`laneRenderKind`
  // returns `'placeholder'`, not `'legacy'`, because faceplates are the
  // default), so promotion takes that surface from zero controls to six.
  'moog984',
  // THE FACEPLATE QUEUE · Q26 — GRAINS OF VISION, the granular video synth, and
  // the promotion that had to REPAIR AN EXISTING SPEC IN THE SAME DIFF.
  //
  // ⚠ THAT IS THE HEADLINE, NOT THE FACE. `workflow-shell-video.spec.ts` spawned
  // a literal `grainsOfVision` and said why in its own comment: the module is
  // UN-MIGRATED, so it exercises the PLACEHOLDER host of `VideoTileThumb` while
  // `backdraft` exercises the FACED one. A faced tile also has a thumb (#1785),
  // so promoting the hard-coded subject leaves all three of its assertions —
  // the tile has a thumb, the thumb's blit drives the real chain, the picture
  // animates — PASSING, while the host they exist to prove stops being covered.
  // Green, not red: CLAUDE.md's "a gate whose PRECONDITION is the defect" class.
  // The subject is now DERIVED (`VIDEO_SINK_FIXTURE`), so the next promotion
  // re-points it automatically and the pool refills (#1929).
  //
  // WHAT THE FACE IS. Six bands, untabbed, one per stage of a fixed chain:
  // grain / scatter / time / feedback / reverb / composite. `rate` is the hero
  // rank because it is the only control in the video bank that reaches into a
  // frame HISTORY — every other granular knob has a spatial analogue elsewhere.
  //
  // ⚠ TWO DEFECTS FIXED HERE BECAUSE THE FACE WOULD HAVE PAINTED THEM.
  // `fb_dry`/`rev_dry` are consumed as `>= 0.5` and were declared
  // `curve: 'linear'`, so a def-driven faceplate renders a continuous rotary
  // over a two-state value — and the CARD'S OWN COMMENT already claimed they
  // "render as 2-step DRY toggles" while the code did not honour it. And
  // `composite` had no `options[]`, so its five named modes would have painted
  // as an unlabelled 0..4 dial once the card's card-local formatter died with
  // the card.
  'grainsOfVision',
  // THE FACEPLATE QUEUE · Q31 — MIRRORPOOL, the fourth VIDEO face and the
  // second adopter of `face.xyPads` (2026-08-19).
  //
  // The audit's answer was "ZERO un-exposed DSP capability", which is a finding
  // rather than a shortfall — every one of the eleven params reaches the
  // shader, and every one has a matching CV input. What the face adds is not
  // access, it is ORIENTATION.
  //
  // ⚠ THREE OF THE QUEUE'S OWN PRESCRIPTIONS WERE REFUTED BY RE-MEASUREMENT,
  // and they are recorded on the def beside the declarations they changed:
  //   * "compact adds the position pad" — no lane tier EVER shows a pad;
  //     `laneOrder` excludes every pad anchor by construction.
  //   * an ABOVE/BELOW `eye-side` readout "genuinely underivable from any
  //     single knob" — it is `sign(orbit_el)` relabelled, since `dist` is
  //     clamped strictly positive (729 camera settings, zero disagreements).
  //     The `orbit_el`×`orbit_dist` JOIN that replaced it is real — the eye's
  //     horizontal radius is `dist·cos el`, so a readback of either dial is
  //     blind to the other — but it PAINTS NOWHERE: the resting-text ruling
  //     (#1957) landed after this face was built and deleted `hero.readouts`
  //     outright, so the arithmetic survives only in the unit lane
  //     (`mirrorpool-face-model.test.ts`) and in `aria-valuetext`.
  //   * the spec did not mention `paramCells` at all, and all seven non-pad
  //     controls are `<NeonFader>` throws on the card — undeclared, promotion
  //     would have silently repainted every one of them as a dial.
  //
  // The measurements it did make all reproduced exactly (fovY 70/45/20°, eye.y
  // −0.00026000 at `orbit_el = −0.0001`, `surfaceReflectivity(F, 0) === F`
  // bit-exactly, `wind_dir` bit-exactly inert at `wind_speed = 0`).
  'mirrorpool',
  // THE FACEPLATE QUEUE · Q14 — SLEWSWITCH, quad slew + 4→1 sequential switch
  // (2026-08-15), and the entry whose argument is that TWO ENGINES IN ONE BOX
  // ARE TWO PAGES, not one ranked list of seven.
  //
  // 7 params, 10 inputs, 7 outputs. Four independent lag processors that turn
  // any stepped voltage into a glide, plus a clocked selector that reads those
  // same four smoothed lines one at a time — so the module both CONDITIONS four
  // voltages and SEQUENCES between them, and out1..out4 stay live while it does.
  // sampleHold latches on an edge, fourplexer routes raw signals with no
  // conditioning; this one SHAPES and then SCANS.
  //
  // ⚠ THE FOUR SLEW DIALS LOOK INTERCHANGEABLE AND ARE NOT, which is what makes
  // the ranking an argument rather than declaration order with a story. LENGTH
  // counts UP from channel 1, so channel 1 is in the scan at all four length
  // settings, channel 2 at three, channel 3 at two, channel 4 only at length 4;
  // RESET returns to channel 1 and length 1 HOLDS channel 1. fourplexer's four
  // inputs genuinely ARE symmetric — it has no LENGTH — so the argument does
  // not transfer, which is the test of whether it is one. The whole SWITCH half
  // is then ranked below the slew half because it is gated on a CABLE: there is
  // no internal clock, so MODE / LENGTH / XFADE change nothing that leaves the
  // box until `step_clock` is patched.
  //
  // ⚠ THE GLYPH DECISION IS THE ninelives HAZARD WITH NO ESCAPE HATCH, and it
  // is measured. `primaryAudioOutPortId` returns NULL — six `cv` outputs and one
  // `gate`, no `audio` output at all — so the `live-audio` short-circuit cannot
  // fire, exactly as on ninelives. But ninelives could still declare 'waveform'
  // honestly, because it HAS a `shape` param 0..2 that every one of its nine
  // taps shares. This module has no `shape`, no ADSR quartet and no `algorithm`,
  // so 'scope', 'meter', 'waveform', 'envelope' and 'algorithm' ALL resolve
  // `{ kind: 'static' }`: a deterministic fake trace tapping nothing. There is
  // no honest picture available at any setting, so the face declares
  // `glyph: 'none'` and spends the budget on a SEVEN-ROW OUTPUT TABLE — one row
  // per declared jack, each reading a different subset of the dials. Every
  // branch is a permanent leg of `slewswitch-face-model.test.ts`, including the
  // control that each candidate glyph would have resolved `static`.
  //
  // ⚠ AUDITED BEFORE AUTHORING, and the CV half came back CLEAN — which is only
  // worth anything because the rig carried its controls. All four `paramTarget`
  // inputs move the audio on BOTH paths and the two columns agree TO THE BIT
  // (|cv − knob| = 0.0000e+0 on every channel), the four channels are perfectly
  // isolated (slew1_cv moves out1 by 1.1156e+0 and out2/out3/out4 by
  // 0.0000e+0), and the terminal partition is DERIVED off the live handle:
  // 4 param terminals, 6 port terminals, zero params published off-worklet.
  // `step_clock` captures 100.0 % of rising edges at 1 / 2 / 5 / 10 / 20 / 50 /
  // 100 Hz and is width-invariant from 1 to 256 samples — the buggles defect
  // measured for, and absent, because this consumer is a WORKLET doing a
  // per-sample compare rather than a main-thread analyser poll.
  //
  // ⚠ IT FOUND TWO OTHER DEFECTS, both in the two preceding commits. The
  // "glitch-free" equal-power crossfade ADDED a +41.42 % overshoot to every CV
  // hand-off (#1711) — the audio law applied to correlated CV, invisible
  // because the ART profile's `switched` assertion skips the fade window by
  // construction. And the slew dials are one-pole TIME CONSTANTS documented as
  // arrival times (#1712), a fixed 4.605x across three decades: the shipped
  // 0.5 s default arrives in 2.30 s. That second one is now the face's own
  // `settle` readout, so the panel prints the number the docs had wrong.
  'slewSwitch',
  // THE FACEPLATE QUEUE · Q15, COHORT 3 — the curve-morph attenuverter
  // (2026-08-15), and the entry whose merit argument is a SHAPE rather than a
  // count.
  //
  // Six other modules in the rack attenuate or invert a control voltage —
  // scaler, polarizer, depolarizer, attenumix, illogic, analogLogicMaths — and
  // every one of them is a straight line. This is the only module that changes
  // the SHAPE of a voltage: `y = sign(x)·|x|^k·atten`, `k = 1 + 2·curve`.
  //
  // ⚠ AN EXPONENT IS NOT A GAIN, and that is the whole face. Measured on the
  // shipped worklet through the def's own factory: at full CURVE a 0.5 input
  // leaves at 0.125 while a 2.0 input leaves at 8.0 — one dial, −12 dB at one
  // end of the range and +12 dB at the other, PIVOTING about a magnitude of
  // exactly 1. No single number a dial could print says both, which is why the
  // hero publishes the response at BOTH probe magnitudes and why the two move
  // in opposite directions on every render.
  //
  // ⚠ THE AUDIT FOUND THE DOCS ASSERTING ONLY THE HALF THAT SUITED THEM.
  // `docs.explanation` and both curve controls said the curve "leaves larger
  // excursions intact" / "preserves large ones". |x| = 1 is the ONLY fixed
  // point; above it the curve EXPANDS (2 → 8, 3 → 27). Every gate was blind
  // because the DECLARATION is correct and the defect is a VALUE inside prose —
  // the #1701 class. Corrected (#1715), and the corrected claim is now printed
  // as a live number rather than asserted in a sentence.
  //
  // ⚠ AND IT PAID A CARD/DEF DIVERGENCE ON ALL FIVE LABELS (#1714), with every
  // RANGE agreeing — the other half of the #1681 class, and the half that
  // becomes user-visible exactly here: the dock renders the DEF's label, so
  // promoting this module without binding the card would have shipped a rename
  // of five controls that nobody reviewed. All five were already sitting in
  // `VOCABULARY_DEBT`, so this is a KNOWN answer paid rather than a new find —
  // the CharlottesEchosCard precedent verbatim, and the reason the queue tells
  // you to grep the debt lists before authoring a face. The card is now
  // `paramSpec`-bound on every prop including `label`, enrolled in
  // RANGE_BOUND_CARDS + MAPPING_BOUND_CARDS, and the five ledger entries are
  // DELETED with no replacement counter.
  //
  // ⚠ THE PUSH 2 CARD MOVES, and no golden covers it. Promotion takes this
  // module from the GENERIC tier (declaration order: unityAtten, aAtten,
  // aCurve, bAtten, bCurve) to the FACE tier (`face.order`: aCurve, aAtten,
  // bCurve, bAtten, unityAtten) — five encoders re-assigned. That is the
  // INTENDED effect of ranking the identity first, and it is recorded here
  // because `push-card-schema.test.ts`'s AUTHORED goldens only cover modules
  // with an explicit `PUSH_CARD_CONTROLS` override, so "the card did not move"
  // and "nobody looked" would otherwise be one green.
  //
  // ⚠ `glyph: 'none'` IS A DECISION. Three `cv` outputs and no audio output, so
  // `primaryAudioOutPortId` returns null and any other glyph resolves to
  // `{ kind: 'static' }` — the marbles defect (#1692). The face takes the extra
  // lane cell instead.
  //
  // The CV audit found nothing, which is only worth anything because the sweep
  // carries its positive controls permanently (a GainNode leg, a
  // worklet-AudioParam leg, a per-input knob leg, and a DERIVED terminal
  // partition): all five declared `paramTarget` inputs move the audio through
  // the CV path and the KNOB and CV legs agree to every printed digit —
  // `art/scenarios/unityscalemathematik/cv-path.test.ts`.
  'unityscalemathematik',
  // THE FACEPLATE QUEUE · Q16, COHORT 3 — the audio→CV feature extractor
  // (2026-08-15), and the entry whose whole argument is that EVERY DIAL ON THE
  // MODULE IS IN THE WRONG UNITS FOR WHAT IT DECIDES.
  //
  // featurecv is the rack's LISTENER: one audio in, three continuous CVs (LOUD
  // = broadband RMS, BRIGHT = zero-crossing rate, PUNCH = crest factor) and an
  // ONSET trigger, all time-domain so it is fully deterministic. SYNESTHESIA
  // does the per-band version; nothing else in the rack publishes broadband
  // TIMBRE as control voltage at all.
  //
  // ⚠ THE FACE EXISTS BECAUSE THE SIX DIALS PRINT MULTIPLIERS AND LOCKOUTS
  // WHERE THE ANSWERS ARE LEVELS AND RATES. Measured on the shipping worklet
  // through this def's own factory (`art/scenarios/featurecv/analysis.test.ts`):
  // SENS `0.50` is a threshold of 2.60× the running mean flux and the map is
  // INVERTED; DEBNCE `80 ms` is a 12.5 Hz rate ceiling (12/12 pulses captured
  // at 12 Hz, and every OTHER hit at 16 Hz — 24 of 48); ATK `10 ms` is a one-pole TIME CONSTANT that
  // delivers a 22 ms 10→90 % rise; and LOUD is `clamp01(2·rms·gain)`, so at
  // unity trim any source above −6.02 dBFS RMS reads a flat full scale.
  //
  // ⚠ THE RANK-1 ARGUMENT IS A MEASUREMENT, NOT A PREFERENCE. POLARITY is the
  // ONLY control on this module with unconditional authority: every other one is
  // inert until a cable arrives, because with nothing patched all three feature
  // targets are 0. POLARITY still moves all three jacks a full rail — and the
  // direction is the surprise, since BIPOLAR maps that 0 to −1.00, so an idle
  // featurecv is holding three destinations at the BOTTOM of their range rather
  // than at their centre. Nothing on the module said so before this face.
  //
  // ⚠ THE CV AUDIT IS VACUOUS HERE BY CONSTRUCTION, and it is stated rather
  // than run as a null sweep that passes (the Q12 precedent). The def declares
  // exactly ONE input — plain `audio`, the signal under analysis — and zero
  // `paramTarget` ports, so the rig that stopped #1661/#1662/#1664 has nothing
  // to drive. `featurecv-face-model.test.ts` asserts the ABSENCE directly, in a
  // leg that goes red the day someone adds a CV input without an audit.
  //
  // ⚠ WHAT THE AUDIT DID FIND, and both are VALUES rather than declarations:
  //   * #1744 — the card's ONSET LED reports 18.8–25.0 % of the pulses the
  //     ONSET jack emits. `snapOnset` is OVERWRITTEN every render quantum and
  //     READ every sixteenth, and a trigger pulse is 240 samples ≈ 1.9 quanta,
  //     so four hits in five never coincide with a post. Fixed by LATCHING
  //     across the post interval; the ONSET OUTPUT itself was measured clean
  //     (100 % at 1/2/4/8/12 Hz, collapsing past the debounce ceiling exactly
  //     where it should).
  //   * #1745 — the DSP core's crest calibration comment claimed "white noise
  //     (~3.5) → ~0.5". That is a GAUSSIAN figure and the rack produces no
  //     Gaussian noise: `noise`'s white tap is UNIFORM in [−1,+1], crest √3 ≈
  //     1.73, so the canonical patch NOISE → FEATURECV lands PUNCH at 0.15
  //     unipolar / −0.71 bipolar — the bottom of the rail, not the middle.
  //   * #1746 — five card/def LABEL divergences, all already in
  //     `VOCABULARY_DEBT`, paid here because the dock renders the DEF's label.
  //
  // ⚠ AND ONE INSTRUMENT LESSON, recorded because it nearly shipped as a
  // finding. The first SENS sweep returned "the dial is bit-exactly dead across
  // its whole travel" on four amplitudes of a clean 4 Hz hit train. It is not:
  // an unambiguous transient clears every threshold, so the probe signal was
  // INVARIANT to the dimension under test. On ambiguous material the same
  // travel goes 1 → 13 pulses (a tremolo tone) and 4 → 10 (hits under a loud
  // noise bed). CLAUDE.md's "a no-op reading is FIRST an instrument bug",
  // one wave after `destroy` recorded it.
  //
  // ⚠ PROMOTION REMOVES A LIVE METER AND IT IS NOT REBUILT — decided on
  // measurement rather than on cost. The card's three bars read the extractor's
  // UNSMOOTHED, always-UNIPOLAR target, so they disagree with the jacks they
  // name (PUNCH bar 0.145 against a PUNCH jack at −0.703 at the shipped
  // default) and do not move when ATTACK or RELEASE do. What replaces them is
  // the `featurecv-maps` sidebar picture, DRAWN from the constants the worklet
  // inlines rather than traced off a snapshot — the `noise-taps` precedent,
  // reached from the opposite direction: noise could not be traced, featurecv
  // could be and should not be.
  //
  // ⚠ `glyph: 'none'`, and that is a decision. Three `cv` outputs and one
  // `gate`, no `audio` output, so `primaryAudioOutPortId` returns null and any
  // other glyph resolves to `{ kind: 'static' }` — the marbles defect (#1692),
  // asserted at its cause and negative-controlled in both directions.
  'featurecv',
  // THE FACEPLATE QUEUE · Q17 — ILLOGIC, the attenuverter / math / logic
  // utility (2026-08-16). Four dials, TEN jacks, and the merit argument is the
  // `ninelives` one in its strongest available form: the module's four controls
  // are four copies of the same control, and every interesting fact about its
  // outputs is a fact none of them can print.
  //
  // ⚠ FOUR OF THE TEN JACKS ARE BEHIND NONE OF THE FOUR KNOBS. AND, NAND, OR
  // and NOT threshold the RAW inputs, before the attenuverters, so sweeping any
  // knob its full −1 → +1 travel moves all four by BIT-EXACTLY 0.0000e+0 —
  // measured through this module's own factory, all four params × all ten
  // outputs, with the port sets DERIVED from the def (`gate`-typed vs
  // `cv`-typed) and asserted in BOTH directions, so the sweep cannot pass by
  // measuring nothing. Correct design (an attenuverted gate is not a gate), and
  // completely unknowable from a card showing four faders above ten jacks. The
  // faceplate says it twice: as a NUMBER in the readout row (`logic ×1.00`
  // beside three bus gains that do move) and as the routing picture, where the
  // boolean taps visibly branch upstream of the attenuverter triangles.
  //
  // ⚠ AND DIFF SHIPS AS A COMMON-MODE NULL. Its gain on a signal present at
  // every input is a1+a2−a3−a4, which is EXACTLY 0.00 at the shipped defaults
  // (all four at +1) — verified against the rendered graph, not just the
  // arithmetic. Underneath four faders sitting at maximum, one of the two mix
  // buses is configured to output silence. `diff ×0.00` is the resting face's
  // most useful two characters.
  //
  // ⚠ THE THIRD READOUT IS THE ONE THE OTHER TWO ARE BLIND TO. `peak` is Σ|aN|,
  // the worst case either bus reaches for ±1 inputs — SIGN-BLIND, where `sum`
  // and `diff` are signed and cancel. Neither bus is scaled by 1/n, so it reads
  // ×4.00 at the defaults on a CV convention of ±1; measured, a deliberately
  // modest 0.9/0.9/0.6/0.4 stimulus already leaves the rail on 26.8 % of SUM's
  // samples and 39.2 % of DIFF's. Flip one knob negative and `sum`/`diff` move
  // while `peak` does not, which is what makes them each other's control on
  // every run rather than three spellings of one quantity.
  //
  // ⚠ `glyph: 'none'`, ESTABLISHED rather than assumed. Six `cv` outputs and
  // four `gate`, no `audio` output, so `primaryAudioOutPortId` returns NULL and
  // every other glyph value resolves to `{ kind: 'static' }` — the marbles
  // defect (#1692). Asserted by calling both functions, negative-controlled in
  // both directions, in `illogic-face-model.test.ts`.
  //
  // ⚠ THE AUDIT FOUND ONE LIVE DEFECT AND THIS PR FIXES IT (#1750). The gate
  // threshold is declared as `>= 0.5` in three places — `illogicMath.gate`, the
  // def's own `docs`, and the module manifest — and the SHIPPED path disagreed
  // with all three AT EXACTLY THAT VALUE. `thresholdCurve` built its step with
  // `x >= threshold`, but a WaveShaperNode LINEARLY INTERPOLATES between curve
  // samples and 0.5 lands at index 3071.25 of 4096, a quarter of the way up the
  // ramp: an input sitting exactly on the declared threshold rendered a gate of
  // 0.25, so `not` read 0.750000 where the contract says 0 and `and` read
  // 0.062500 where it says 1. Every gate was green because every gate read ONE
  // SIDE — the pure helper's arithmetic, or a truth table sampled at 0.49/0.51.
  // The step is now snapped to the sample at-or-below the threshold, so
  // `v >= 0.5` renders an exact 1 and WaveShaper's unavoidable one-index ramp
  // sits entirely BELOW the threshold. The ART baselines are BYTE-IDENTICAL
  // across the fix (the profile drives 0/1 gate trains, far from the band) —
  // only the four `.sha` source pins moved, which is the verification.
  //
  // ⚠ WHAT THE AUDIT DID NOT FIND, stated as a result rather than as silence.
  // No dropped edges: the AND multiplier's AudioParam-modulator leg captures
  // 100 % of pulses at 1/2/4/8/16 Hz at every width down to a SINGLE SAMPLE
  // (20.8 µs), and so does its audio leg — both carried through the permanent
  // sweep with instrument controls that read 0 and read a number they were not
  // handed. No out-of-range excursion on coincident edges (worst 0.0000e+0), no
  // card/def divergence on any operational or vocabulary field including
  // `units`, no dead knob, and no FALSE value in the shipped docs — three
  // OMISSIONS, all now written and all now printed by the face.
  'illogic',

  // FACE BATCH 4 · destroy (2026-08-16) — the bitcrusher, and the entry whose
  // merit claim was A NUMBER: the queue (Q18) deferred it twice on the grounds
  // that "the decimator's effective sample rate and bit depth are genuinely
  // unprintable by a 0..1 dial", which is a faceplate argument that is only worth
  // anything if the numbers are TRUE. They were not.
  //
  // ⚠ IT SHIPPED WITH ITS HEADLINE NUMBER WRONG AT EVERY DIAL POSITION (#1716),
  // and that is fixed HERE rather than referenced: `packages/dsp/src/destroy.dsp`
  // TRUNCATED a `si.smoo`-ed slider (`ba.period(int(d))`). A one-pole smoother
  // stalls just BELOW its target in float32 — measured ≈ 4.8e-4 short at d = 8,
  // which is the update underflowing half an ULP, not slow convergence — so every
  // integer position resolved one step low. Measured on the shipping wasm, hold
  // length by DECIMATE, BEFORE → AFTER `int(d + 0.5)`:
  //
  //     DECIMATE     2     4     8    16    32    64
  //     before       1     3     7    15    31    63     ← DECIMATE 2 was a
  //     after        2     4     8    16    32    64        bit-exact NO-OP
  //
  // The declared range, the `paramTarget`, the `cvScale` and the docs were all
  // correct, so contract-lock, module-docs-lint and per-module-per-port were all
  // green: the defect was in the VALUE, and the only instrument that could see it
  // renders the module. It moves the ART baseline, reviewed as TIMBRAL.
  //
  // ⚠ AND THE QUEUE'S PROPOSED STRONGEST READOUT DOES NOT EXIST. §Q18 asked for a
  // JOIN — "the number of distinct output levels is a function of BITS and
  // DECIMATE together (a held sample is quantised once)" — and told this branch to
  // measure it before ranking. Measured: the level census is a function of BITS
  // ALONE (exactly 9 at 4 bits and 5 at 3 bits, at DECIMATE 1, 2, 4, 8, 16 AND
  // 64). Decimation re-uses grid cells, it does not remove them; the apparent
  // thinning at high DECIMATE is sampling exhaustion of a finite window, and it
  // vanishes at low bit depths where the grid is small enough to fill. The join
  // the face ships instead is the DATA RATE (bits × effective rate, kbit/s),
  // which is a genuine two-dial product and the figure of merit a player knows.
  //
  // ⚠ ITS GLYPH IS A TRACE ON A MEASUREMENT, NOT A HOUSE STYLE. A level meter is
  // INVARIANT TO THIS MODULE'S PRIMARY CONTROL: across DECIMATE's entire travel
  // the output RMS moves 0.12 dB on broadband noise and 0.00 dB on a sine, while
  // the error-vs-dry over the same travel moves 99.2 dB. Half the FX family
  // declares `meter`; here it would have painted a dead indicator over the dial a
  // player is turning.
  //
  // THE OTHER TWO THINGS THE AUDIT FOUND, both OMISSIONS rather than faults, both
  // now printed by the face and written into the docs: the quantiser has a DEAD
  // ZONE that is a cliff (at 1 bit a source 1.2× over −6.0 dBFS leaves at −4.3
  // dBFS and one at 0.98× leaves at −99.0), and WET's own smoother never closes,
  // so a residual dry path survives 89.8 dB down at WET 1 — inaudible, and the
  // reason nobody could measure this module: output samples inside a held plateau
  // are never bit-identical, so a bit-equality census reports "decimation does
  // nothing" and a distinct-value census reports "bit reduction does nothing".
  // Both are recorded as PERMANENT negative controls on the audit's instrument.
  'destroy',
  // FACE BATCH 4 · analogLogicMaths (2026-08-17) — the CONTINUOUS logic block,
  // and the entry that RETIRES ITS OWN REJECTION. Queue Q19.
  //
  // §9 refused it on merit: *"the module IS its five outputs, and the rear card
  // renders those without a face."* That is the `ninelives` argument with the
  // sign flipped — `ninelives` has 2 params and 9 outputs and was promoted
  // PRECISELY because the module is its outputs and no dial can print their
  // relation. The rear card renders five JACKS. It cannot render the five LAWS,
  // and the laws are the module.
  //
  // WHAT MAKES IT A FACE, measured on the shipping worklet through the def's
  // own factory (`art/scenarios/analog-logic-maths/face-audit.test.ts`, which
  // re-derives every figure on each run):
  //
  //  · SUM IS A SATURATOR, NOT A MIXER. Two dials at +1 have a nameplate gain
  //    of ×2.00 and deliver ×0.96 — −6.34 dB against the un-clipped sum, and
  //    −12.05 dB for two ±2 sources. §11.1 DERIVED those two figures from the
  //    declared law and told this branch to render them before authoring; they
  //    REPRODUCE to four decimal places (−6.3388 / −12.0470). The knee is not a
  //    corner case: the compression reads −0.96 dB at ±0.3 in each input and
  //    passes 1 dB by ±0.4, less than half the rail. And it is a JOIN — with ATT
  //    B at 0 the same full-scale input compresses by only −2.37 dB, so opening
  //    the second dial nearly triples
  //    it. Neither dial can print a number that only exists when both are open,
  //    which is the STOP-1 test this module was rejected for failing.
  //
  //  · AND THE SOFT-CLIP IS ON THE WRONG PAIR OF JACKS. For in-range inputs
  //    |a′·b′| ≤ 1, so PRODUCT's tanh cannot be protecting anything (it is a
  //    fixed −2.37 dB of distortion at the corner), while DIFF reaches
  //    |attA|+|attB| = ±2.00 UNCLIPPED and is the only jack on the module that
  //    leaves the ±1 rail. The DSP said the exact opposite in a comment — *"MIN
  //    / MAX / DIFF stay bounded for any in-range pair"* — wrong in both halves,
  //    corrected here, with the BEHAVIOUR deliberately unchanged (a soft-clipped
  //    difference would stop being a difference) and the live ceiling printed as
  //    `peak`.
  //
  //  · DIFF SHIPS AS A COMMON-MODE NULL (×0.00 with both faders at maximum),
  //    the illogic finding in a module with half the dials.
  //
  // ⚠ THE RANK AXIS ILLOGIC USED DOES NOT WORK HERE, AND THE AUDIT PROVES IT
  // RATHER THAN ASSUMING IT. Ranking by REACH reports attA moving five jacks
  // and attB four — and SWAPPING THE TWO INPUT AMPLITUDES FLIPS THE ANSWER,
  // because MIN and MAX are selectors and whichever channel is louder owns them.
  // Reach is a property of the STIMULUS on this module, not of the module. Both
  // readings are asserted as a permanent leg so the refusal cannot be quietly
  // forgotten. The intrinsic axis is POLARITY: `diff = a′ − b′` is the one
  // antisymmetric law, so ATT A enters all five jacks with the sign the panel
  // implies and ATT B inverts one of them.
  //
  // ⚠ ITS GLYPH IS 'none' ON A RESOLUTION, not a house style: five `cv` outputs
  // and no `audio` output means `primaryAudioOutPortId` returns null and every
  // other literal collapses to the dead `{kind:'static'}` binding. The face's
  // only picture is therefore a registered `custom` sidebar panel — the transfer
  // curve, where "SUM bends and DIFF does not, and it is the straight line that
  // crosses the rail" is one drawing instead of three sentences.
  //
  // ⚠ AND ITS TWO CV INPUTS ARE HALF-DEAD AT THE FACTORY SETTINGS, found by
  // sampling AT the declared value rather than around it (the #1750 lesson):
  // `attA`/`attB` ship at +1, which IS the top of their declared −1..+1 range,
  // and a CV cable ADDS to the knob, so a +1 — or a +5 — CV changes the output
  // by bit-exactly zero. Written into the docs; the knob-at-0 positive control
  // is a permanent leg.
  'analogLogicMaths',

  // THE FACEPLATE QUEUE · Q28 (COHORT 4) — the Moog 921 oscillator, as a PAIR.
  // ONE INSTRUMENT SPLIT ACROSS TWO DEFS: `moog921a` is a CV-only driver (3
  // params, two `cv` outputs, no audio anywhere) and `moog921b` is the
  // sound-making slave (5 params, four `audio` outputs) with no 1V/oct jack of
  // its own. Pitch arrives on the bus. They are promoted together because the
  // number that matters is a product of both faces.
  //
  // ⚠ THE MERIT IS A DIMENSIONLESS DIAL WITH ITS SCALE ON ANOTHER CONTROL.
  // `moog921a.frequency` runs −1..+1 and means nothing alone; `freqRange` picks
  // whether that span is ONE octave or SIX (`packages/dsp/src/moog921a.ts:66-72`).
  // DERIVED THROUGH THE SHIPPING CORE, 921B at its own defaults:
  //
  //   frequency +0.50, SEMI →  +0.5 V →   370.00 Hz  (F#4)
  //   frequency +0.50, OCT  →  +3.0 V →  2093.01 Hz  (C7)
  //
  // The same dial position, a factor of 5.66 apart, from a two-state switch —
  // and the shipped cards print `0.50` and `SEMI`/`OCT` and no Hz, no octave
  // count and no volts on either panel. The SEMI compass is 130.81..523.25 Hz;
  // the OCT compass is 4.09 Hz..16.74 kHz.
  //
  // ⚠ AND THE PAIR'S GLYPHS DIFFER, WHICH IS WHY AUTHORING THEM APART WOULD HAVE
  // GOT ONE WRONG. `moog921a`'s outputs are `cv`·`cv`, so `primaryAudioOutPortId`
  // is null and every glyph but 'none' collapses to the dead `{kind:'static'}`
  // binding (#1692). `moog921b`'s four `audio` outputs bind a live trace — to
  // `sine`, the FIRST declared audio output and one tap of four, which its docs
  // now say out loud. Both asserted, with negative controls, in
  // moog921-face-model.test.ts.
  //
  // ⚠ TWO SWITCH VOCABULARIES RECOVERED FROM CARD MARKUP. `SEMI`/`OCT` and
  // `OFF`/`LO`/`HI` existed only in each card's private array, so a def-driven
  // surface painted rotaries printing `1.00` and `0.00` over them. Both are now
  // `ParamDef.options` rosters the cards MAP rather than restate — and
  // `moog921b.syncMode`'s `curve` went `linear` → `discrete` in the same commit
  // to make the roster legal, which is correct on its own terms: the DSP
  // thresholds it at ±0.5, so half its declared travel was one flat state.
  //
  // ⚠ moog921b JOINS THE VRT ROSTER'S FREE-RUNNING SET — a VCO with no gate,
  // sounding from spawn — so its compact tile exercises #1420's pre-frame audio
  // freeze rather than being indifferent to it. moog921a is silent by
  // construction (it has no audio path at all) and carries no glyph. ⚠ NO
  // ORDINAL here or in the roster entry: "the Nth free-running voice" is a
  // population count, and the existing comments already need reading together
  // to establish what N is. State the PROPERTY per entry, never the position.
  //
  // DEFECTS FOUND BY THE AUDIT, FILED RATHER THAN FOLDED IN: #1791 (the 921A's
  // declared MINIMUM width produces the MIDPOINT duty — measured 49.85 % through
  // the real worklet chain, printed by the `duty` readout as `norm 50 %`) and
  // #1792 (the "1 Hz to 40 kHz" prose is wrong at both ends).
  'moog921a',
  'moog921b',

  // THE FACEPLATE QUEUE · the 921 pair's THIRD family member — `moog921Vco`,
  // the standalone monolith. Same oscillator core, a different instrument: the
  // driver and the slave packed into one module, with the jack neither half of
  // the pair has between them — its OWN 1V/oct input. Four simultaneous taps off
  // one phase, so a keyboard patched straight in feeds four timbres of the same
  // note to four destinations.
  //
  // ⚠ THE MERIT IS A 12-OCTAVE COMPASS PRINTED AS `0 oct` AND `0 st`. RANGE
  // (±5 oct) and FREQ (±12 st) join into ONE frequency through the shipping
  // core, and at the def's own declared endpoints that join spans
  // 4.09 Hz … 16.74 kHz — twelve octaves exactly. Both dials read ZERO at the
  // factory settings, where the answer is 261.63 Hz, and the C4 reference the
  // whole thing hangs off appears on no panel. The `pitch` readout is the only
  // surface in the app that states it.
  //
  // ⚠ TWO OF ITS SIX CONTROLS ARE BIT-EXACTLY DEAD AT SPAWN, and that is the
  // rank argument rather than a taste call. Rendered through the SHIPPING
  // worklet at 48 kHz with a 200 Hz sine on the jack, comparing against an
  // unpatched render and reporting the LAST DIVERGENT SAMPLE — the only
  // window-independent way to ask, and the attack the spec recorded against
  // itself: `linFmAmount = 0` and `sync = 0` each render BIT-IDENTICAL output.
  // Positive controls that do diverge: `linFmAmount = 0.01` (a ±20 Hz span) and
  // `sync = +1`, both through the final sample. So LIN FM and SYNC rank last,
  // and RANGE — never inert — is the hero.
  //
  // ⚠ A SWITCH VOCABULARY RECOVERED FROM CARD MARKUP, and a dead zone closed
  // with it (#1887). `SOFT`/`OFF`/`HARD` existed only in `Moog921VcoCard`'s
  // private array, so a def-driven surface painted a continuous rotary printing
  // `0.00` over a three-position comparator whose `off` state is EXACTLY 50 % of
  // the declared travel. `curve` went `linear` → `discrete` to make a
  // `ParamDef.options` roster legal, and the card now MAPS that roster. The dead
  // zone was reachable before this: a Push 2 encoder maps through
  // `knobFracToValue(frac, min, max, curve)`, and `sync = 0.3` measured
  // BIT-IDENTICAL to an unpatched sync jack while all three card buttons
  // rendered un-selected. ⚠ The names deliberately DIFFER from `moog921b`'s
  // `LO`/`OFF`/`HI` — each module keeps the vocabulary its own panel has always
  // painted; renaming a control the player knows would drop an affordance while
  // claiming to recover one.
  //
  // ⚠ THE GLYPH RESOLVES TO ONE TAP OF FOUR, AND THE FOUR ARE NOT LEVEL-MATCHED.
  // `primaryAudioOutPortId` is `sine` (first declared `audio` output), so the
  // trace is the sine tap alone — and measured at one LEVEL setting the jacks
  // sit −0.044 dB (rect), −3.011 dB (sine), −4.771 dB (triangle), −4.834 dB
  // (saw): a 4.789 dB spread, with the glyph drawing the middle of it. Both
  // facts are in `docs` and asserted in moog921-face-model.test.ts. It JOINS THE
  // VRT ROSTER'S FREE-RUNNING SET for the same reason moog921b does — a VCO with
  // no gate, sounding from sample 0 — so its compact tile exercises #1420's
  // pre-frame audio freeze. What would silently retire that property: `level`
  // ceasing to default to unity, and nothing else; there is no engine selector
  // here that could move the default onto a struck voice.
  //
  // DEFECTS FIXED HERE (module-scoped, so folded in rather than sequenced):
  // #1887 (the comparator's shape, above), #1882 (the docs promised THROUGH-ZERO
  // linear FM that the core's positive 0.01 Hz floor forecloses) and #1792 (the
  // "1 Hz to 40 kHz" prose, wrong at both ends, at every one of its sites).
  // FILED RATHER THAN FOLDED IN, because both change what the module SOUNDS
  // like: #1883 (SOFT sync is a conditional HARD zero, bit-identical to HARD at
  // 67.77 % of pitches) and the width_cv over-authority — a ±1 LFO against a
  // 0.96-wide knob span is 2.08×, so a full-scale modulator spends 68 % of every
  // cycle pinned at 2 % or 98 % instead of sweeping.
  'moog921Vco',
  // THE FACEPLATE QUEUE · Q38 — `moog902`, the rack's only DIFFERENTIAL VCA
  // (level as a voltage, with a bit-exact phase-inverted twin on a second jack).
  //
  // THE FINDING THIS FACE SHIPS: its RESPONSE switch is a LEVEL CONTROL wearing
  // a character switch's clothes, and nothing on the module said so. Measured on
  // the shipping worklet with a CHANNEL-AWARE probe, the LINEAR and EXPONENTIAL
  // laws coincide at ONLY two points — 0 V and the 6 V anchor — so between them
  // flipping the switch moves the output by −2.9841 dB at the shipped pot
  // position and by −5.4525 dB near the bottom of the dial, WITH NO DIAL
  // MOVEMENT. Unity itself moves with it (pot 0.499999985 → 0.641521305). The
  // face prints that as `moog902-gain-db`, whose permanent negative control is
  // exactly the switch a knob readback is blind to.
  //
  // ⚠ AND ITS DOCS WERE WRONG ABOUT THE CEILING, IN THE DEFAULT MODE (#1912,
  // FIXED IN THIS PR RATHER THAN FILED — it is prose, so it changes no audio).
  // "the ×3 ceiling near ~7.5 V" appeared unconditionally at five sites; 7.5 V
  // is the EXPONENTIAL curve's fitted anchor, and the LINEAR arm — WHICH IS THE
  // SHIPPED DEFAULT — reaches ×3 at 9.000000 V, delivering only ×2.500000 at
  // 7.5 V. The second readout (`moog902-ceiling`) prints the mode's real
  // ceiling, and it is INVARIANT to the gain pot, which is what keeps the two
  // readouts each other's control.
  //
  // Its VRT exemption reason carried two more falsehoods, both fixed here: it
  // described the surface this promotion makes unreachable, and it credited
  // ART coverage that does not exist (no `art/scenarios/moog902/`; the module is
  // in the ART backlog).
  //
  // ⚠ THE RAW-WRITE LEDGER ENTRY STAYS, against the spec's instruction, and the
  // reason is measured rather than argued: promotion does not delete
  // `Moog902VcaCard.svelte`, so its `target.params.mode = v` write still exists
  // and `mutate.guard`'s deny-by-default direction would redden on an entry
  // removed while the write remains. `moog921Vco` is the precedent — promoted,
  // card retained, ledger entry retained, green on main.
  'moog902',
  // THE FACEPLATE QUEUE · Q39 — `moog904a`, the transistor-ladder 24 dB/oct
  // low-pass: the one filter that stops being a filter and becomes an oscillator.
  //
  // THE FINDING: a cutoff dial that DECLARES `units: 'Hz'` and delivers three
  // different frequencies for the same number. RANGE multiplies the dial by
  // ×1 / ×4 / ×16 before the ladder sees it, so a dial pinned at 1000 Hz places
  // the filter at 1000 / 4000 / 16000 Hz — and nothing on the module said so.
  //
  // ⚠ AND THE CLAMP MAKES THE TOP OF THE DIAL BIT-EXACTLY DEAD. The 20 kHz
  // ceiling applies to the PRODUCT, so at RANGE 2 every dial position from
  // 5000 Hz up and at RANGE 3 every position from 1250 Hz up renders IDENTICALLY
  // to the maximum — the top 20.07 % and 40.14 % of the log taper, boundaries
  // landing exactly on 20000 ÷ ×4 and 20000 ÷ ×16, with a negative control 2 %
  // below each correctly differing. The `moog904a-cutoff-hz` readout pins at
  // `20.0 kHz` across precisely that span, so the face SHOWS the dead zone.
  // (Measured on the settled TAIL. Comparing whole buffers reports 0.00 / 0.00 /
  // 6.17 % instead, because `smCutoff` smooths the RAW dial in Hz BEFORE the
  // multiply-and-clamp — two dials that settle to one filter travel there
  // differently.)
  //
  // ⚠ THE SPEC'S PROPOSED CORNER READOUT WAS REJECTED ON A MEASUREMENT, not
  // skipped. `cutoff · rangeMultiplier · 0.43419` was described as carrying a
  // 0.19 % bias; that constant is the 4-pole cascade's LOW-FREQUENCY limit and
  // the ladder is a TPT design whose `tan` prewarp compresses toward Nyquist, so
  // the real error is −0.04 % / −1.70 % / −29.40 % at RANGE 1 / 2 / 3. Shipping
  // it would have printed a confident number nearly half an octave wrong exactly
  // where the module's headline claim lives.
  //
  // #1913 IS FILED, NOT FIXED — it is OWNER EARS (pitch and level), and no audio
  // changes here. What this PR does owe it is NAMING WHICH QUANTITY: as a FILTER
  // the module IS 1 V/oct (+0.998 / +1.999 / +3.002 oct at +1 / +2 / +3 V), and
  // as an OSCILLATOR it is NOT (+0.981 / +1.946 / +2.880 oct) — so "moog904a is
  // 1 V/oct" and "moog904a is not 1 V/oct" are BOTH true and the question is only
  // answerable by saying which. The docs now say which. ⚠ The first probe to ask
  // this got the FILTER answer wrong (×2.12 at +1 V) by bisecting with the corner
  // near Nyquist, where the TPT prewarp dominates — an instrument artefact, not
  // the DSP; re-measured at dial 200 Hz / RANGE 1 with a dial-doubling positive
  // control reproducing the same residual.
  //
  // ⚠ RAW-WRITE LEDGER: the `Moog904aVcfCard` entry STAYS, for the reason
  // measured on moog902 — promotion does not delete the card FILE, so its
  // `target.params.range = v` write still exists and removing the entry would
  // redden `mutate.guard`'s deny-by-default direction.
  'moog904a',
  // THE FACEPLATE QUEUE · Q40 — `moog912`, the rack's only ANALYSIS module, and
  // ⚠ THE CLOSEST STOP-1 CALL IN THE COHORT. Two params, no control families, no
  // `node.data` — three of the four refuse conditions. It is promoted on the
  // FOURTH clause alone (a derived quantity worth a readout), and if the
  // readouts are ever cut the answer flips to NO FACE ON MERIT rather than
  // degrading to a thin face. The moogCp3 precedent: the merit is the READOUT.
  //
  // WHAT THE READOUTS SAY THAT NOTHING ELSE DOES:
  //   response  the detector's cutoff in Hz. The SMOOTH dial is a bare 0..1 over
  //             an INVERTED logarithmic map — 50 Hz at 0, 1 Hz at 1, 5.64
  //             octaves, and turning the knob UP makes the number go DOWN.
  //             7.07 Hz at the shipped 0.5, which nothing on the module says.
  //   gate      how loud the input must be, in dBFS, to HOLD the gate open —
  //             −12.980 dBFS at the shipped sensitivity — and `—` once that
  //             passes full scale.
  //
  // ⚠ THAT DASH IS #1914 MADE VISIBLE. `GATE_THRESHOLD` is a bare constant that
  // does NOT scale with SENS, so below sens = 0.157080 no input can hold the
  // gate open — the bottom 15.71 % of a dial whose whole job is to open that
  // output. FILED, NOT FIXED (it changes behaviour); the face is where a player
  // can now see it.
  //
  // ⚠ THE NUMBER RANK 1 RESTS ON WAS UNVERIFIED, AND THIS PR VERIFIES IT. §27.6
  // derived the gate threshold arithmetically and said in terms that no
  // BiquadFilterNode had been run. `art/scenarios/moog912/face-audit.test.ts`
  // now drives the SHIPPING factory through a real node-web-audio-api
  // OfflineAudioContext: the settled envelope lands on 0.100001 against a
  // threshold of 0.100000. The arithmetic was right.
  //
  // ⚠ AND THE FIRST INSTRUMENT WAS WRONG, which is why that file keeps the
  // failure as a permanent leg. Bisecting on "did the gate EVER open" reported
  // −14.488 dBFS and read as though the spec were wrong by 1.5 dB. It was not:
  // the envelope OVERSHOOTS its steady state on attack by a constant 1.1861×, so
  // the module has TWO thresholds — a transient one and a sustained one — and
  // the readout prints the sustained one. Both are asserted, in both directions.
  //
  // ⚠ NO MILLISECOND READOUT, rejected on a measurement rather than skipped.
  // §27.6 proposed the ONE-POLE 10–90 % rise; the shipping filter is a BIQUAD at
  // Q = 0.5, measured 30 % away from it — and the rendered figure is itself
  // ripple-contaminated at the fast end. Two uncertain numbers are not a
  // readout, so the face prints the EXACT cutoff instead.
  //
  // FOLDED IN (behaviour-preserving, per the brief): the NaN guard from #1914.
  // `smoothingToCutoffHz`'s clamp was `v < 0 ? 0 : v > 1 ? 1 : v`, and BOTH
  // comparisons are false for NaN, so NaN fell through, `Math.exp` of it is NaN,
  // and that NaN reached `envFilter.frequency` — after which ENV and GATE were
  // both dead until something wrote a finite value. Every FINITE input maps
  // exactly as before.
  //
  // FILED SEPARATELY: #1918 — `buildRectifyCurve(1024)` has an EVEN length, so
  // x = 0 is never sampled and the curve's minimum is 9.7752e-4 rather than 0. A
  // silenced 912 therefore emits a small constant DC on ENV forever. Found by
  // this module's own POSITIVE CONTROL failing, which is the argument for
  // writing them.
  'moog912',
  // ⛔ REVIEW-HOLD · THE FIRST VIDEO FACE (2026-08-17) — Q22, `backdraft`.
  //
  // 37 params, 33 inputs (29 paramTarget CV + 4 video), 1 video out: the
  // largest generic-face candidate in the fleet that is neither blocked nor
  // carved out. It came back a STOP-2 REFUSAL in the 2026-08-14 audit on four
  // blockers, and it is promoted now because three of them were fixed and the
  // fourth is paid in this diff:
  //
  //   1. Six clock/gate inputs edge-detected in `draw()`, so a pulsed trigger
  //      was DEAD on all six — 28.6 % capture of a 5 ms trigger, 0.0 % at 8 fps.
  //      FIXED on main (#1725 / #1741): all six moved to `setParam`, 100 %.
  //      A face that ranked MIRROR X/Y, SHAPE, PURE GEO and TV MODE while their
  //      clock inputs were dead would have been a prettier broken module.
  //   2. Face completeness had no exemption for a param with NO user control,
  //      and this module has seven. FIXED on main (#1732): `def.noUserControl`,
  //      which backdraft already adopts — they render exactly ZERO cells.
  //   3. `face.extension`'s `fullViewBody` slot had no render site, and no
  //      ParamCellKind mounts a canvas. FIXED on main (#1732). See below.
  //   4. Three discrete params had no `options` roster and three 0/1 switches
  //      declared `curve: 'linear'`, so a def-driven face painted six of the
  //      module's most-used controls as anonymous continuous rotaries. PAID
  //      HERE — and unlike the rest of this promotion it is a `params` edit, so
  //      it MOVES THE WEBGL ATTEST HASH and needs an owner-machine re-attest.
  //
  // ⚠ PROMOTION WOULD OTHERWISE DELETE THE MODULE'S OUTPUT. The `⛶ OUTPUT`
  // button is `node.data`-backed rather than a ParamDef, and it is the SOLE
  // entry to Full Frame / Full Screen / Present (the node menu offers only
  // Docs / Duplicate / Delete). It survives as the `fullViewBody` extension at
  // `$lib/ui/modules/backdraft/` — the first adopter of that slot in the repo,
  // and the first adopter of `face.xyPads` too.
  'backdraft',
  // THE SECOND VIDEO FACE, AND THE FIRST FACE THAT RANKS NOTHING (2026-08-18,
  // #1821) — `videoOut`, the OUTPUT monitor. Owner: *"video output face should
  // be prioritized next for face … that's the most important face work to do."*
  //
  // ⚠ `face.order` IS EMPTY, and every completeness gate therefore passes
  // VACUOUSLY over it. That is stated here rather than left to be discovered,
  // because it is exactly the shape `blind-gates.md` warns about: `module-face-
  // lint`'s completeness, the dock render-plan parity check and `faces-parity`
  // all enumerate `params`, and this def declares NONE — so a green run from any
  // of them says nothing whatever about this face. What actually covers it:
  //
  //   * `videoout-face-model.test.ts` — the permanent negative controls, and
  //     they are about the two things the declaration CANNOT show: that the lane
  //     tile still resolves a live video surface (`glyph: 'none'` plus a blank
  //     tile is indistinguishable from `'none'` plus a live thumb), and that the
  //     face never reaches the plate branch where #1785 evicts the picture.
  //   * `videoout-detach-display.spec.ts` — the affordances, on a real canvas.
  //   * `shell-extensions.test.ts` — the declared id ↔ the discovered module.
  //
  // ⚠ IT MERITS A FACE ON THE `node.data` CLAUSE, NOT THE PARAM ONE. STOP 1 in
  // `module-faceplates.md` refuses a face only when ALL of "≤2 params, no
  // families, no `node.data`-backed affordances, no derived quantity" hold.
  // OUTPUT has zero params and fails the refusal on the third: full frame is
  // `node.data.fullFrame`, and #1821 adds DETACH — a floating, resizable picture
  // with no patch wires, owned by `node.data.detached` so that deleting the card
  // takes the floating output with it by construction.
  //
  // The picture and all four ways of enlarging it live in the `fullViewBody`
  // extension at `$lib/ui/modules/videoOut/` — the second adopter of that slot.
  // For backdraft the slot AUGMENTS a faceplate; here it IS the faceplate.
  'videoOut',
  // THE FACEPLATE QUEUE · Q33 — the video sample-and-hold (2026-08-19), and the
  // THIRD video module to hold a face.
  //
  // ⚠ THE FACE SHIPS WITH A FIX, AND THE FIX IS WHY THE RANKING LEADS WHERE IT
  // DOES. `quant_luma` reaches the combined output through a different path
  // from R/G/B — a hue-preserving luma ratio rather than a per-channel
  // posterize — and #1861 lived in exactly that asymmetry: AT ITS OWN DECLARED
  // MINIMUM, which three separate doc strings called a passthrough, it was
  // moving 38.66 % of the 8-bit RGB cube (6,485,727 of 16,777,216 triplets,
  // worst 8 code values) and forcing 25 legitimate near-blacks to EXACTLY
  // black. So the knob the docs said did nothing was the one doing the most.
  // It ranks 1.
  //
  // ⚠ THE DEFECT'S CAUSE AND ITS INVISIBILITY ARE THE SAME FACT.
  // `posterizeChannel` is EXACTLY identity on the 8-bit grid (all 256 code
  // values verified), and it was tested there. Nothing joined that grid
  // assumption to the LUMA call site, whose input is a weighted sum of three
  // 8-bit values and therefore off-grid by construction — one side of a
  // two-sided contract, gated; the other side, not. The fix adds the missing
  // side: `quantizeCombined`, the JS mirror of the shader's combined branch
  // that did not previously exist, walked over the WHOLE cube rather than a
  // sample, because "38.66 % of colours move" is not a property any sample can
  // establish.
  //
  // ⚠ NO GATE READOUT, DELIBERATELY. A `FaceReadoutValue` receives only a param
  // reader, and `gateLevel` reads 0 both when NOTHING is patched (live
  // passthrough) and when a gate IS patched and low (frozen). Those are the two
  // states this module exists to distinguish, they are opposites, and no input
  // a readout can see separates them. This is the `sidecar` precedent — the
  // finding is carried by the band labels and by `docs`, never by a caption
  // that would be confidently wrong half the time.
  //
  // `gateLevel` itself is the first `noUserControl` declaration outside
  // backdraft: the cv jack renders, the knob never did, and #1726's mechanism
  // is what lets a face say so instead of painting a rotary over a gate swing.
  'freezeframe',
  // B3NTB0X (2026-08-19, queue Q24) — the composite-video destroyer, and the
  // most control-heavy video face in the set at 20 painted params.
  //
  // ⚠ ITS TWO READOUTS ARE THE MERIT CASE AND BOTH ARE JOINS THE PAGES SPLIT.
  // The bend circuit's ripple gain is `sync_crush · (1 + 2·enhance) ·
  // (1 + 0.8·bend_d)` — verified against a numeric replay of the shader to
  // 1.776e-15 over 972 points — and the face puts those three on two different
  // pages. It carries a real `1.6·d·E` cross term, so at both full it is ×5.40
  // where independent controls would give ×3.80, which is why no pair of dials
  // recovers it. And `bias` is deliberately NOT in it.
  //
  // ⚠ `enhance` AND `bend_d` ARE TWO STAGES, NOT ONE (#1940 corrected). ENHANCE
  // lands before the sync_crush multiply and the bias add, BEND D after both,
  // so ENHANCE is purely a ripple-gain control while BEND D also multiplies the
  // bias term by `(1+0.8d)`. The face ranks them adjacent (5 and 6) so no tier
  // shows one without the other and hides the interaction.
  //
  // ⚠ `line shift` STATES A LIVE DEFECT WITHOUT MOVING A PIXEL (#1946). `tbc`
  // defaults to 1 and `recoverLineOffset` returns `(rawOffset + wobble) *
  // (1 - tbc)`, so at the shipped settings the picture cannot tear or roll
  // however hard the sync tip is crushed — which is exactly what the module's
  // own docs instruct a player to do. The readout prints `locked` there, and
  // TBC is ranked third, into the same tier as the pair it gates.
  //
  // SIX pages, which does NOT reach `DOCK_TAB_MIN_BANDS = 7`, and no page is
  // padded to make it: FEEDBACK groups with the CRT controls because it is
  // literally a `crtProgram` uniform. The threshold question is raised, not
  // settled, in the PR.
  'b3ntb0x',
  // THE FACEPLATE QUEUE · Q5 — the Buchla-259-style complex oscillator
  // (2026-08-19). The full ranking argument is a comment on the def itself;
  // what belongs HERE is the one finding that made it worth building and the
  // one instrument bug that nearly wrote the wrong face.
  //
  // ⚠ TWO OF ITS EIGHT KNOBS ARE BIT-EXACTLY INERT IN THE STATE A RACK SPAWNS
  // IN. At the shipped default `ratio = 1`, sweeping `mod_tune` or `mod_fine`
  // across its FULL declared range (±36 st, ±100 ¢) gives
  // `max|x − x_ref| = 0.000e+0` on ALL THREE audio outputs — the modulator's
  // free-run leg is gated off and those two dials reach nothing. `docs.controls`
  // has always said so in prose; NOTHING on the panel did, and the
  // pre-promotion surface rendered them as two ordinary faders identical to the
  // six live ones. The
  // face answers it three ways at once: they rank 7 and 8 (dock-only, since
  // `faceTierCap('full')` is 6), the LOCK readout names the live mode, and the
  // sidebar says what they would do in the other one. Positive control, so the
  // probe is not blind: at `ratio = 0` the same sweep moves `mod_out` from
  // 33 Hz to 2093 Hz.
  //
  // ⚠ THE INSTRUMENT WAS WRONG FIRST, AND IT LOOKED AUTHORITATIVE. The whole
  // ranking rests on spectral centroid, and the first pass measured it with a
  // RECTANGULAR window — which read this module's own `mod_out`, a pure
  // 261.626 Hz sine, as 2904 Hz. A frequency-weighted centroid is dominated by
  // 1/f leakage sidelobes, so every number was inflated and FOLD and TIMBRE
  // came out nearly equal. What caught it was a POSITIVE control that the
  // module hands you for free — a known pure sine must read as itself — not a
  // negative one. With a Hann window the same tap reads 261.8 Hz and the
  // ranking separates cleanly: FOLD +412 % of centroid across its travel
  // against TIMBRE's +23 %.
  //
  // ⚠ IT IS THE THIRD FREE-RUNNING MODULE TO HOLD A FACE (after `analogVco` and
  // `macrooscillator`), so its `scope` glyph is live from spawn and its lane
  // baseline is REAL roster coverage for #1420's pre-frame AudioContext freeze.
  // That is why this face keeps the glyph instead of suppressing it with a
  // `hero.cell` picture: a hero cell would have made the tile silent-by-
  // construction and bought nothing the readouts do not already say.
  //
  // Two claims in the banked spec are REFUTED here rather than carried
  // forward, and both failed the same way — a measurement window shorter than
  // the thing measured. There is no DC rail at low `ratio` (at 0.005 the
  // modulator is a 1.3082 Hz sine at full scale, exactly the locked
  // prediction; the "+0.574 DC" is a 0.25 s window over a 0.76 s period, and
  // reads −0.052 over 2 s), and the 15.2 dB `sum_out` swing with TUNE is not a
  // beat — measured by interpolated zero-crossing over 4 s, the modulator sits
  // at EXACTLY the primary's frequency at `ratio = 1`, detune 0.000000 Hz.
  'swolevco',
  // THE FACEPLATE QUEUE · Q42 — the stereo VCA / ring modulator (2026-08-19).
  //
  // A TWO-PARAM MODULE, so STOP 1 is the whole question and the answer is
  // narrow enough to write down. `noise` is the refusal precedent (one param,
  // every tier renders the identical control, nothing to rank). This module
  // clears that bar on ONE fact, measured off the shipping worklet rather than
  // argued: with nothing patched into `strength_*` the multiplier is `0 +
  // offset`, so at the shipped defaults every output sample is a multiply by a
  // literal zero. `level` is therefore bit-exactly INERT at spawn and `offset`
  // is the only control that can un-mute the module — which is a ranking
  // argument that WOULD BE WRONG for a different module, and it inverts
  // declaration order. A face is also the only surface that can say so: the
  // two plain faders can render neither a landmark tick nor a state name, so
  // `MUTE at the centre, UNITY at both ends` had nowhere to appear.
  //
  // ⚠ THE MERIT ARGUMENT MOVED, AND THIS COMMENT RECORDS THE MOVE RATHER THAN
  // HIDING IT. The Q42 spec staked the merit on a DERIVED READOUT (a quiescent
  // `MUTE` / dB line) and said outright that cutting it flips the verdict to NO
  // FACE ON MERIT. The owner then ruled that legibility onto the CONTROL
  // instead (#1962, verbatim *"2 - b"*), so the readout is gone and a landmark
  // roster carries it. That is a NARROWER claim — a name on `offset` cannot see
  // `level` — and it is the half worth keeping: a level fader at zero is
  // self-evidently silent, an OFFSET at centre is not.
  //
  // NOT CONTROL-HEAVY (2026-08-18 tabbed ruling): two controls, one honest
  // page, no rail. See the def for the tier ladder and the fader/knob split.
  'stereovca',
  // THE FACEPLATE QUEUE · Q47 — the stereo wavetable oscillator (2026-08-20).
  //
  // ⚠ THE RECORDED BLOCKER WAS STALE IN BOTH HALVES, and the def had already
  // said so. The inventory rejected this module because wavetable selection
  // lives in `node.data`, which `FaceReadoutValue` cannot see. True, and
  // irrelevant: that type is a PARAM READER and is correctly blind to
  // node.data — while `shell-cells` specs are NODE-TAKING CLOSURES, by design
  // and by their own comments ("a dropdown over a NAMED roster that lives in
  // node.data"). The precedent is this def's own header, which describes the
  // wavetable pattern as the "same shape as the DX7 preset pattern" — and dx7
  // is a registered adopter of BOTH a `selector` and a `file` cell today.
  // #2010 reached the same conclusion from the documentation side in the same
  // week, which is the measure of how much of the remaining pool is gated on
  // prose rather than on platform.
  //
  // ⚠ NOT THE FIRST `toggle` CELL ADOPTER, WHICH IS WHERE THE BUILD ESTIMATE
  // WAS WRONG. The viz toggle looked like it needed the data-backed `toggle`
  // cell (zero adopters, real first-adopter cost) because the card reads
  // "from node.data so the choice persists across page reloads + multiplayer"
  // right beside it. That sentence is about `wavetableSource`.
  // `WavecelCard.svelte:54` holds the toggle as `$state<'scope'|'3d'>`, and
  // both video OUTPUTS render their own view regardless of it — so it is a
  // private view preference over the on-card picture, and it belongs INSIDE
  // the panel. Read the line before pricing the cell.
  //
  // ⚠ THE PICTURE IS A PANEL, NOT AN EXTENSION — `analogVco`'s shape, not
  // `rasterize`'s. Both of those are audio defs the shell cannot draw
  // generically, but rasterize's raster is PRODUCED inside `read('imageData')`
  // (its surface must carry a per-frame push, and has no probe of its own),
  // while this picture is DERIVED from `node.data` + params + CV taps. The
  // panel's probe reads the view toggle that lives INSIDE it, so it observes
  // its own subject rather than a neighbour's caption.
  //
  // GLYPH `'waveform'`, with the rejected option recorded because the next
  // module with an ADSR will ask: this is the only def in its cohort that can
  // resolve `'envelope'` (that arm is checked before the audio-out
  // short-circuit and needs literal A/D/S/R, which this has). Declined — the
  // contour would draw a control set that is bit-exactly INERT in the default
  // ungated state. `out_l` free-runs at 0.9999845624 peak, so the trace shows
  // what is actually being heard. Deterministic under the harness's audio
  // freeze, the `swolevco` case, and this makes a third free-running module
  // covering that freeze.
  //
  // NOT CONTROL-HEAVY (2026-08-18 tabbed ruling): ten params in three genuine
  // groups — tone / amp env / table. Three bands, well under the rail's seven.
  //
  // ⚠ #1999 IS LEFT OPEN (owner ears) and the face is built AROUND it rather
  // than over it: SPREAD ships bit-exactly MONO (side energy 0.00000000, and
  // −34.08 dB even at maximum), FOLD moves −0.0017 dB at the shipped MORPH,
  // and five of ten params are bit-inert at spawn. The rank says so; no audio
  // behaviour changed here.
  'wavecel',
  'ridgeline',
  // THE FACEPLATE QUEUE · Q46 — the audio→video raster mapper (2026-08-20).
  //
  // ⚠ THE STOP-2 FINDING IS A PICTURE, AND NO GENERIC SEAM REACHES IT. Every
  // previous "the shell can draw this" argument leaned on `hasVideoSurface`,
  // which is literally `def.domain === 'video'`. This module is
  // `domain: 'audio'` with a `mono-video` OUT and a frame painted in JS by
  // `RasterPainter` — a case that predicate's own doc-comment names as
  // deliberately excluded, because there is no VideoEngine surface FBO to
  // blit. So promoting it would have swapped a live raster for four knobs on
  // the one module whose entire job is to make a picture. The committed
  // face-migration inventory had already called this: "the scan preview is a
  // read-only picture with no glyph kind — it needs a registered panel or it
  // is a look loss". Resolved through `fullViewBody` (#1726), the slot
  // `videoOut` and `backdraft` use — a declaration, not a carve-out.
  //
  // ⚠ AND THE COLLAPSE RULE INVERTS ON THIS MODULE, which is the detail most
  // likely to be copied wrongly from the other adopters. Their producer is the
  // VIDEO ENGINE and the body only reads it, so SCREEN OFF stops a blit.
  // RASTERIZE's painter is advanced INSIDE `read('imageData')`, so with nothing
  // patched downstream the preview loop is the ONLY thing advancing the raster
  // — stopping it on collapse would freeze the module, the #1720/#1721 class.
  // The body therefore skips the BLIT and never the advance.
  //
  // ⚠ NO GLYPH IS A CHOICE HERE, NOT A FORCED ONE, unlike `moog921a` /
  // `fourplexer` where every output is `cv` and the dead-glyph clause decides
  // it. This def HAS an `audio` output, so a `scope` trace would resolve
  // legally — but THRU is the untouched passthrough, so the trace would draw
  // the INPUT while the module's real output is a picture it cannot draw, and
  // a live moving trace in a compact baseline is what got `analogVco` dropped
  // from batch 3. Asserted in the face-model test with a negative control
  // rather than trusted to this comment.
  //
  // ⚠ THE RANK INVERTS DECLARATION ORDER, and the reason is a live defect.
  // SCAN is declared first and ranks LAST: it is a CHANGE DETECTOR, not a
  // position control (#2000) — re-selecting a value it already displays is a
  // no-op, the knob diverges permanently from the real cursor (measured: knob
  // 1000, cursor 49 800), and the finest gesture moves ~39 px of a 786 432 px
  // range, so it cannot address its own declared `px` unit. #2000 and #2002
  // are LEFT OPEN deliberately: both propose behaviour changes to a
  // performance control and both say in their own bodies that they want a
  // decision before a build. This PR carries only #2001, which is a factual
  // docs error with no behaviour attached.
  //
  // NOT CONTROL-HEAVY (2026-08-18 tabbed ruling): four params, one honest
  // idea, one unlabelled band, no rail.
  'rasterize',
  // 4PLEXVID (queue Q44) — the 4-in / 4-out video cross-point switch, and the
  // video sibling of the already-faced audio `fourplexer`.
  //
  // ⚠ THE MERIT IS NOT THE RANKING — THERE ISN'T ONE — IT IS THAT PROMOTION
  // REPAIRS A CONTROL THAT WAS SHOWING THE WRONG ANSWER. The four selectors are
  // bit-identically symmetric, so the rank IS declaration order and the def's
  // own comment says so rather than inventing a priority. What earns the face is
  // measured: the factory took `{ ...DEFAULTS, ...node.params }` — a FRESH
  // OBJECT — and the gate path advanced only that copy, so after two rising
  // edges `handle.readParam('sel1')` was 2 while `node.params.sel1` was
  // untouched, and `FourPlexVidCard` reads the latter with no `readLive`. The
  // card showed IN 1 while OUT 1 carried IN 3, permanently, and a reload snapped
  // the router back — i.e. the module's headline feature neither displayed nor
  // persisted (#1959, fixed at the seam in the commit below this one).
  //
  // ⚠ AND THE FACE COULD NOT BE AUTHORED UNTIL FOUR "PARAMS" STOPPED BEING
  // OFFERED AS KNOBS (#1958). `gate1..4` are `linear 0..1` synthetic params
  // holding the edge detector's last level; `listExposableControls` returned all
  // eight, so a collapsed rack offered four dials where a drag past
  // `GATE_RISE = 0.6` rotates the router. They are declared `noUserControl`
  // (`writer: 'cv-port'`, anchored to the four `paramTarget` jacks), which is
  // both the live fix and the reason face completeness has something to satisfy.
  //
  // ⚠ THE INPUT NAMES EXISTED ONLY IN THE CARD, AND PROMOTION DELETES THE CARD.
  // `IN1…IN4` came from a card-local formatter, so a face authored without an
  // `options` roster would paint a four-position ANONYMOUS dial on a module
  // whose whole job is naming which input reaches which output. The roster now
  // lives on the def, which is also the one edit in this PR that MOVES THE WEBGL
  // ATTEST HASH — `face` and `noUserControl` are hash-transparent, `params` is
  // not. It is batched here so the re-attest is paid once.
  //
  // NO READOUT, NO SIDEBAR, NO HERO: the 2026-08-19 ruling removed the fields,
  // and the routing state is each selector's own named position plus
  // `aria-valuetext`. NOT CONTROL-HEAVY — four controls, one idea, one
  // unlabelled band, no rail.
  '4plexvid',
  // BENTBOX — 16 params (14 controls + 2 synthetic gates), 6 pages, no rail.
  // A virtual CRT fed a hand-bent NTSC composite line: resample to 240 lines,
  // encode to YIQ, abuse the "voltage" (wavefold → soft-clip), decode, blend
  // against the previous frame, then paint through a phosphor pipeline. The
  // pages ARE that chain — sync / chroma / bend / feedback / crt / mirror.
  //
  // ⚠ IT IS THE SIBLING OF `b3ntb0x`, NOT A SUBSET OF IT. The two share exactly
  // FOUR param ids (`mirrorX`, `mirrorY` + their two gates); `b3ntb0x.ts:51`
  // states outright that NOTHING is imported from bentbox, and the shared mirror
  // logic is duplicated rather than shared. Their two identically-labelled "Hue"
  // dials are not even interchangeable — bentbox's spans a FULL TURN (so both
  // ends return to the centre colour and 0.5 is the real maximum shift) while
  // b3ntb0x's tops out at 0.9π and never wraps.
  //
  // ⚠ WHAT PROMOTION WOULD HAVE DELETED, and it is the largest STOP-2 inventory
  // in the video pool so far: `BentboxCard.svelte` is the SOLE home of the live
  // CRT picture, fullscreen, in-app full-frame, present-on-a-second-display and
  // the resize handle. On a module whose entire output IS a screen, that is not
  // a lost preview — it is losing every way to watch the television. All five
  // move to `face.extension: 'bentbox'` → `fullViewBody`.
  //
  // ⚠ TWO PARAM-SHAPE CORRECTIONS LAND WITH THE FACE, and only one is free.
  // `mirrorX`/`mirrorY` were declared `curve: 'linear'` while the shader
  // hard-thresholds both at `>= 0.5`, so a def-driven face would have painted
  // two continuous rotaries over a switch (the card renders BUTTONS — the
  // def-vs-card divergence class). Corrected to `discrete`, which is what
  // `looksLikeToggle` keys on: pixel-neutral, because the READ is a threshold
  // either way, but a `params` edit and therefore a real-GPU re-attest. The two
  // synthetic `mirror*Gate` params are declared `noUserControl` in the same
  // diff and cost NOTHING — measured both ways on this branch.
  //
  // ⚠ NO `freeze` PARAM, unlike b3ntb0x: bentbox returns early when nothing is
  // patched (a static gradient with no time term), so its face VRT scenes are
  // deterministic by construction rather than by a flag.
  //
  // NO READOUT, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the fields.
  // NOT CONTROL-HEAVY: six honest stages against DOCK_TAB_MIN_BANDS = 7, not
  // padded to reach it.
  'bentbox',
  // WARREN'S VISIONS — 12 params, 4 pages, no rail. The 2D spectral video
  // resynthesizer: FFT a 128² luma plane, track the strongest wavevector peaks
  // as gratings, replay everything unclaimed as 16 log-spaced residual rings,
  // and sum it back through an inverse FFT against the source.
  //
  // ⚠ WHAT EARNS THE FACE IS MEASURED, AND IT IS TWO LIVE DEFECTS IN ITS CARD,
  // both of which promotion closes structurally rather than by editing the card.
  //
  // 1. ELEVEN KNOBS DEAD TO CV, AGAINST SEVEN CV INPUTS.
  //    `WarrensvisionsCard.svelte` passes `readLive` on NONE of its eleven
  //    `<Knob>`s, while the def declares seven `cv` inputs each with a
  //    `paramTarget` and a working `cvScale`. Patch a modulator into
  //    `coherence_cv` — the module's own main gesture, per its docs — and the
  //    card shows the stored value while the engine renders a different one.
  //    `ModuleShell` passes `readLive={params.live(pd.id)}` at every param call
  //    site, so the face is live by construction.
  //
  // 2. A DECLARED VOCABULARY NOTHING READ. This is the only module in the
  //    unfaced pool declaring BOTH `options[]` and `landmarks`, and the card
  //    consumed neither: it RE-TYPED `'FREEZE'`/`'LIVE'` as string literals in
  //    its own button and never passed the SINE/SAW/SQUARE landmarks to its
  //    Knob at all. The face reads both off the def — `engineFreeze` resolves
  //    to a SEGMENTED cell from its own `options` roster, and SHAPE paints its
  //    nearest landmark NAME. ⚠ Note `contract-lock.txt` records neither
  //    `options` nor `landmarks`, so a pool derived from the lock alone is
  //    structurally blind to this whole class.
  //
  // The SCREEN ON/OFF switch reaches the dock through `face.extension:
  // 'warrensvisions'` (#1928/#1935), and its SCREEN OFF renews the watch mark:
  // this module's bank TRACKS, ramps over STABILITY commits and slews per drawn
  // frame, so dropping it out of the pull set would stop the bank rather than
  // just the copy (#2015's stateful case).
  //
  // NO READOUT, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the fields.
  // NOT CONTROL-HEAVY: four honest pages against DOCK_TAB_MIN_BANDS = 7, and
  // per the 2026-08-18 ruling they are not padded to reach it.
  'warrensvisions',
  // MANDELBULB — 13 params, 3 pages, no rail. A ray-marched 3D fractal that
  // DOUBLES AS AN OSCILLATOR: turn SLICE on and a plane is marched through the
  // bulb's distance field, its cross-section played on `audio_out` as a
  // 256-sample wavetable. Pages are the three ideas: camera / shape / slice.
  //
  // ⚠ THE GLYPH IS THE REASON THIS MODULE IS INTERESTING, and it is already
  // proven permanently in `mandelbulb-glyph-tap.test.ts`. This is the ONE video
  // def in the fleet with a `type: 'audio'` output, so `primaryAudioOutPortId`
  // RESOLVES and the video rule's stated mechanism ("a video def has no audio
  // output, so any glyph goes static") does not fire. A `meter`/`waveform`
  // glyph here binds `{kind:'live-audio'}` — not static, so the dead-glyph
  // clause stays GREEN — through a tap that searches only the AUDIO engine's
  // node map, which a `domain:'video'` node never enters. A live-looking
  // readout of nothing that EVERY def-reading gate passes. Hence `'none'`.
  //
  // ⚠ WHAT PROMOTION WOULD HAVE DELETED: TWO pictures, not one.
  // `MandelbulbCard.svelte` owns the ray-marched preview AND the slice waveform
  // readout — the module's audio half made visible. Both move to
  // `face.extension: 'mandelbulb'`, and the waveform is READ from the engine
  // (`read('sliceWave')`, a seam added with this face) rather than re-derived:
  // `mbSampleSlice` is 16,384 distance-estimate calls on the MAIN THREAD, the
  // card already runs it a second time, and a third pass would have made a
  // slice move cost 3x. Retaining the array the engine already computes takes
  // it the other way — 2x to 1x.
  //
  // ⚠ TWO SCREEN CONTROLS, DELIBERATELY, AND NOT DUPLICATES. `screen_on` is a
  // PARAM and product behaviour: at 0 the factory skips the raymarch, but only
  // while `video_out` is unpatched, so it can never starve a downstream
  // consumer (the faced `cube` ships identical semantics, and it is NOT the
  // #2015 producer-kill class). The preview's switch is
  // `node.data.previewCollapsed` — pure view layer, fleet-standard corner
  // chrome. One asks whether to compute a picture at all; the other whether to
  // look at it now.
  //
  // ⚠ `detail` IS RANKED LOW ON MEASUREMENT, not taste: the GLSL loop caps at
  // MAX_ITER = 16 while the param is declared 4..30, so 15 of its 27 positions
  // render bit-identically and the shipped default of 20 sits in that dead band
  // (#2036). It still moves `audio_out`, so it stays a real control.
  //
  // NO READOUTS, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the
  // fields; the slice trace survives as a live PICTURE, not as text.
  'mandelbulb',
  // THE FACEPLATE QUEUE · Q49 — the self-building wavetable oscillator
  // (2026-08-20). THE POOL'S ONE HONESTLY CONTROL-HEAVY MODULE: 33 params in
  // seven genuine groups, which is roughly triple the faced median.
  //
  // ⚠ CONTROL-HEAVY, AND THE RAIL ENGAGES ON ITS OWN. Seven honest pages reach
  // `DOCK_TAB_MIN_BANDS = 7`, so the tab rail turns on through the ordinary
  // threshold and there is NO `face.tabbed` here. That field is
  // OWNER-INSTRUCTION-ONLY and its gate's own failure message says to author
  // honest pages and let the rail engage instead; no owner instruction exists
  // for foxy, so declaring it would mean inventing one. The seven are five
  // WAVECEL surface params, three SEPARATE sources, the XYZ combination, the
  // two generator modes and the four freezes — nothing padded to reach seven,
  // nothing crammed to avoid it. foxy is the FOURTH module to reach the rail
  // (cloudseed 8, pentemelodica 8, backdraft 7), i.e. a user of a settled
  // mechanism rather than a first anything.
  //
  // ⚠ THE STOP-2 FINDING IS FIVE PICTURES, and it is `rasterize`'s argument
  // multiplied. `hasVideoSurface` is `def.domain === 'video'`; foxy is
  // `domain: 'audio'` with three video OUTs painted in JS, so no generic seam
  // reaches the three rasters, the XYZ field or the animated wavetable.
  // Promotion without a surface would delete the module's entire proposition —
  // that you WATCH the table being built — and leave 33 knobs. Resolved through
  // `face.extension: 'foxy'` → `fullViewBody`, which also carries the two
  // affordances no param cell can reach (the SCOPE/3D flip and EXPORT TABLE).
  // ⚠ The committed inventory predicted "a registered panel (cube is the
  // precedent)"; that half is DELIBERATELY NOT TAKEN, for the blind-gate reason
  // rasterize wrote down — a panel REQUIRES a probe, and a read-only picture's
  // only probe watches a DIFFERENT control.
  //
  // ⚠ AND THE COLLAPSE RULE INVERTS HERE TOO, for the same mechanical reason
  // and NOT by inheritance: `bridgeTick()` runs inside the engine handle's
  // `read()` seam, so with nothing patched downstream the preview loop is the
  // only thing advancing the rasters AND the table. SCREEN OFF skips the five
  // BLITS and never the `read('tick')`.
  //
  // ⚠ THE GLYPH IS SUPPRESSED AT THE DOCK, NOT ABSENT. `'waveform'` resolves
  // `{kind:'live-audio'}` on `out_l` — a real trace of the real output, unlike
  // rasterize's THRU — so it is the lane's identity mark, and
  // `dockFullViewHeadPlan` hands the dock head to the extension body so the two
  // pictures never paint at once.
  //
  // NO READOUT, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the
  // fields, and this module's two mode NAMES arrive as `options[]` rosters
  // (#2007), which is the declared-name route rather than derived text.
  'foxy',

  // FACE BATCH 16 · gatemaiden (2026-08-20) — the gate↔trigger converter, and
  // the cheapest promotion the programme has made: two params, eleven lines of
  // card markup, and BOTH of the silent build bugs batch 13's reconciliation
  // caught sitting on it at once (#2025).
  //
  // It is promoted on the defects rather than on the tier ladder, and the
  // difference is worth stating because two params is where STOP 1 says to
  // refuse. The ladder here is genuinely trivial — glyph `'none'` caps compact
  // at 3, there are 2 controls, so every tier shows everything. What the face
  // changes is that both controls were rendered WRONG:
  //
  //   · `trigShape` declared no roster, so `looksLikeToggle` resolved an
  //     anonymous two-state switch and the only names for its states — card
  //     literals — had no faced home. It now declares `options`, so the dock
  //     paints a SEGMENTED pair (both states visible, one click away, where the
  //     card needed a click to discover the second) and the lane paints the
  //     NAME through `paintsReadout`. ⚠ Those names are load-bearing, not
  //     cosmetic: TRI carries half SQR's area and clears the 0.5 threshold for
  //     half as long (re-measured on the pure DSP core, 120 vs 240 sample-units
  //     and 2.5 ms vs 5.0 ms at 48 kHz), which is a difference a player must be
  //     able to see the two ends of. The docs claim that it was "display/feel
  //     only" is corrected in the same diff; whether the BEHAVIOUR should
  //     change is #2008 and stays open.
  //   · `gateLen` is a `NeonFader` on the card and no `ParamDef` field says so,
  //     so the shell would have substituted a dial. `face.paramCells`.
  //
  // And the promotion pays a ledgered raw write rather than only re-skinning:
  // the card's shape button poked the store directly, so the gesture was
  // neither undoable nor synced. ⚠ That was paid by EDITING THE CARD, not by
  // facing the module — see the note left in `raw-write-ledger.ts`, where #2025
  // had the mechanism backwards.
  'gatemaiden',
  // BATCH 18 (2026-08-20) — the THIN AUDIO TAIL, the attenuator pair. Owner:
  // *"if there are a lot of audio modules with <4 params can't we just fly
  // through them really quickly? they still need to be done, <4 params or
  // not."*
  //
  // These two close the batch and they are its cleanest statement of the
  // one-port-meter rule, because they differ ONLY in that respect. `moog995`
  // has a live meter available (`out1` is audio) and REFUSES it: three
  // independent channels, so a meter on channel 1 is a false silence for anyone
  // patched through 2 or 3. `moog992` SUMS its four channels into one `cv_out`,
  // so it has no independence problem at all — it simply has no audio output,
  // and its `none` is forced.
  'moog992',
  'moog995',
  // BATCH 18 (2026-08-20) — the THIN AUDIO TAIL, the Moog cluster. Owner: *"if
  // there are a lot of audio modules with <4 params can't we just fly through
  // them really quickly? they still need to be done, <4 params or not."*
  //
  // `moog904b` is the batch's POSITIVE case of the naming rule: its card drew
  // LOW / HIGH radiogroup buttons while the def declared a bare `1..2 discrete`
  // param, so every shared surface could only paint an anonymous two-position
  // control. The names are promoted into `options` and the CARD now imports
  // that roster instead of keeping its own copy.
  //
  // `moog961` is the batch's clearest FORCED `glyph: 'none'`: it has an audio
  // INPUT and an audio domain, and every one of its four outputs is a `gate` —
  // so "it deals with audio, give it a meter" is exactly the wrong inference
  // and the resolver has to be run.
  'moog904b',
  'moog904c',
  'moog905',
  'moog961',
  // BATCH 18 (2026-08-20) — the THIN AUDIO TAIL. Owner: *"if there are a lot of
  // audio modules with <4 params can't we just fly through them really quickly?
  // they still need to be done, <4 params or not."* Utilities whose entire
  // control surface is one knob. Thin is not sloppy: each ships an honest band
  // count (never padded), a glyph RUN through `glyphBinding` rather than argued
  // from the module's description, and a model test.
  //
  // The pair worth reading together is `sampleHold` and `moog962`. Both have a
  // single DISCRETE param; only one gains a named picker. sampleHold's ten
  // scale names already existed and the shell could not reach them, so they are
  // PROMOTED into `options`. moog962's STAGES has no names at all — its values
  // are their own labels — so it stays a knob. Promote names that exist; never
  // invent them to justify a nicer cell.
  'moog903a',
  'moog962',
  'sampleHold',
  // holidayCheer: a carol player whose SONG roster is real names (the song
  // book titles), so it resolves a named picker like sampleHold's scales.
  'holidayCheer',
  // ⚠ SAMSLOOP WAS RECORDED AS UNPROMOTABLE, and the record was two claims of
  // which only one survived re-measurement. `module-faceplates.md` said the
  // shell had no cell for the file import (FIXED by #2010) and none for the
  // RECORDER — the second half is now wrong too. The recorder's press resolves a
  // callable off the live engine handle and drives it, which is precisely what
  // an `engine-message` audition witnesses; the ledger records `delivered:
  // false` for a press that reached nothing, so a dead REC button cannot pass.
  //
  // The affordance that genuinely had no home was the WAVEFORM — a picture with
  // no interactive element, and `ShellPanelProbe` requires one. It rides the
  // `fullViewBody` extension slot instead, which needs no probe because it is a
  // slot rather than a cell. Every other card affordance maps: the loader to a
  // file cell, TRIGGER to the canonical manual-strike audition, CHAN/BITS/RATE
  // to node.data selectors, and the window to two param cells over a range that
  // is finally the same on both sides of the contract.
  'samsloop',
  'scaler',
  // control surface is one knob or nothing at all. Thin is not sloppy: each
  // still ships an honest band count (never padded to look substantial), a
  // glyph RUN through `glyphBinding` rather than argued from the module's
  // description, and a face-model test.
  //
  // The two zero-param entries are the first faces in the registry to rank
  // NOTHING and carry no shell extension, and they are why `dockFacePlan` now
  // refuses to emit an empty `__all` band — see the note there.
  'depolarizer',
  'flipper',
  'moog994',
  'polarizer',
  // RUTTETRA (`label: 'xyz'`) — 12 params, 4 pages, no rail. The authentic
  // forward-scatter Rutt/Etra scan processor: a 320x180 grid walks the Z
  // source, reads luma at each point, lays it along an internally generated
  // H/V ramp and displaces it by `(lum - 0.5) * disp`, then joins adjacent
  // points within each row into 57,420 additive LINE segments over black. The
  // verb is TILT — you are sculpting relief out of a flat image.
  //
  // ⚠ THIS FACE EXISTS TO PROVE A PLATFORM SEAM, and that is why it is the
  // module that landed it. #2009 filed the gap: `hideControls` — "hide the
  // controls and it becomes a resizable monitor" — is a `node.data` affordance
  // five modules carried before their faces (`ruttetra`, `monoglitch`,
  // `milkdrop`, `reshaper`, `graphicEq`) with NO shell representation, and
  // `migrated(type)` deletes it. `fullViewBody` paints ABOVE the bands and by
  // contract cannot suppress them, so there was no seam to promote through.
  //
  // ⚠ AND ON THIS MODULE THE LOSS WOULD HAVE BEEN A DOCUMENTED ONE. The def's
  // own `docs.explanation` has advertised the gesture in the player's words
  // since it shipped — "hiding the controls turns it into a resizable monitor
  // (drag the bottom-right corner, double-click to restore)". Promoting
  // without a home for it would have shipped documentation describing a control
  // that no longer exists, and NO def-reading gate can see that, because every
  // one of them reads the same def that tells the lie. Resolved by MONITOR MODE
  // (`face.monitor` → `faceMonitorPlan` → the shell suppresses hero + bands),
  // with the toggle on the module's own `fullViewBody` so the button that turns
  // it on is always still on screen to turn it off — which fixes the card's
  // pointer-only trap rather than porting it.
  //
  // ⚠ `editorSurface` WAS THE NOMINATED ROUTE AND IS THE WRONG ONE. It is
  // specced for "controls that are not cell-shaped at all" and is a STATIC
  // structural choice; ruttetra's twelve params are ordinary scalars and monitor
  // mode is a TOGGLE. It stays UNWIRED, and this face is not a fake first
  // adopter of it.
  //
  // ⚠ UNTABBED BY OWNER RULING ("2 - a"), and the arithmetic agrees rather than
  // merely permitting it: four honest DSP-derived pages against
  // `DOCK_TAB_MIN_BANDS = 7`, packing to TWO rows under `DOCK_ROW_MAX_CONTROLS`.
  // Reaching the rail would have meant padding pages to hit a threshold. The
  // module the tabbed ruling first NAMED is the weakest tab candidate in the
  // video bank, and the ruling settled the TAB question, not STOP 2.
  //
  // ⚠ TWO SHAPE PARAMS STAY DIALS WHILE THE OTHER TEN ARE FADERS, and the
  // asymmetry is load-bearing. `xShape`/`yShape` gain `landmarks` at the
  // shader's own morph arms so the linear/triangle/soft/radial name survives
  // without re-typing the card's seven thresholds — and `landmarks` is read by
  // `KnobConic` ALONE (`NeonFader` is passed `options`, not `landmarks`), so
  // declaring `paramCells: 'fader'` for them, which card fidelity would
  // otherwise argue for, would have silently deleted every name while the
  // declaration still looked honoured.
  //
  // ⚠ NO `freeze` PARAM, and it is structural rather than a judgement: there is
  // no `uTime` uniform anywhere in `VERT_SRC`/`FRAG_SRC`, no ping-pong and no
  // accumulator — `draw` clears to black and redraws from the input texture and
  // params every frame. Unpatched, `z` binds a constant 1x1 grey sentinel, so
  // the face scenes are deterministic at rest by construction (the `fourplexer`
  // argument). Its SCREEN OFF still renews the watch mark, but for the OUTPUT
  // rather than for an accumulator — see the body's own note.
  //
  // ⚠ ITS RE-ATTEST WAS PAID AT PROMOTION, and `face`/`docs` were not why. Both
  // cost nothing (hash-transparent). What moved the hash was real code in a
  // video def — the `landmarks` roster, the `R`/`G`/`B` label shortening and
  // (then) `RUTTETRA_MONITOR_BOX`; the entire shell seam (ModuleShell,
  // module-shell-model, graph/types, the extension) is outside the basis.
  //
  // ⚠ THE MONITOR BOX IS NO LONGER ONE OF THEM. It moved to
  // `$lib/ui/modules/ruttetra/monitor-box.ts` on 2026-08-21, in the monoglitch
  // face PR, which already owed a window — so the marginal GPU cost of taking
  // it out of the basis was ZERO. The one-source rule is untouched (card and
  // faced body both import it); only the address changed, and the basis sheds
  // six layout numbers that a probe proved cannot change a rendered GL pixel.
  // `ruttetra-face-model.test.ts` asserts the def stays clean of it, because a
  // move back would be silent.
  //
  // ⚠ ITS LANE VRT BASELINE DID NOT MOVE — this paragraph USED to claim it did,
  // and that claim was already known to be false when it merged. CORRECTED
  // 2026-08-21 (#2078): the author expected `ruttetra.png` to move because that
  // scene captured `.svelte-flow__node-ruttetra`, and it did not — the scene
  // rendered the module's own card, which the promotion did not touch. (Scene
  // and baseline were both deleted in S3, so the question can no longer be
  // asked.)
  // The commit bears that out — `a2b982bd0` committed `face-ruttetra-compact.png`
  // and `face-ruttetra-dock.png` and did NOT touch `ruttetra.png`. The
  // correction reached the PR body and never reached this line, so the tree
  // asserted the opposite of the measurement for three days. Re-measured on the
  // monoglitch branch, where the same claim about `monoglitch.png` was drafted
  // from this text and then falsified by an actual run.
  //
  // NO READOUT, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the fields.
  // The finding that lost its surface is named in the def's `face` comment.
  'ruttetra',

  // FACE BATCH 16 · colourofmagic (2026-08-20) — the largest module in the
  // unfaced pool by a wide margin (37 params, 31 in, 22 out) and the FIRST
  // ADOPTER of the `'color'` cell kind, which had a type, a documented contract
  // and a live `<ColorField>` renderer and zero modules declaring it.
  //
  // THREE DEFECTS FIXED BY THE PROMOTION (#2022), and two of them were
  // invisible to every gate in the tree:
  //
  //   · `pal_r/g/b` are packed `0xRRGGBB` integers. Undeclared they resolve to
  //     a KNOB SWEEPING 16.7 MILLION VALUES — and `faces-parity` PASSES that,
  //     because it drags the knob and the param moves. The platform's own
  //     `ModuleFace.paramCells` doc-comment names this exact situation as the
  //     reason `'color'` is DECLARED rather than sniffed: a packed RGB differs
  //     from any other discrete param only in MAGNITUDE, and nothing in the
  //     repo reads magnitude.
  //   · `preview` chooses WHICH of the 22 outputs you are looking at and its
  //     names lived in the card, so a face painted a 22-position ANONYMOUS
  //     dial. Now a declared roster; ⚠ 22 > SEGMENTED_MAX_OPTIONS so the dock
  //     resolves `selector` where the card paints pills — a deliberate look
  //     change, argued in the def.
  //   · `freeze` is a VRT harness switch with no card control, and face
  //     completeness would have PAINTED IT — putting "hold the last frame" on
  //     the player's faceplate, where a frozen picture reads as a broken
  //     module. Now `noUserControl`, `writer: 'internal'`.
  //
  // NOT CONTROL-HEAVY, and this is the counter-intuitive part: 37 params is not
  // 37 bands. `DOCK_TAB_MIN_BANDS = 7` counts BANDS, and the honest count is
  // FIVE — one per colorspace block. Reaching 7 would mean splitting each
  // block's biases from its OVER toggles, which is padding, and the owner
  // ruling forbids padding pages to force the rail.
  //
  // SCREEN ON/OFF ships through `face.extension: 'colourofmagic'`
  // (`fullViewBody`), not the card — the card is unreachable after promotion,
  // which is the bug spirographs shipped (#1928). OFF stops the preview COPY
  // and never the engine (#2015).
  //
  // ⚠ REAR CARD IS CURATED ON A MEASUREMENT. At 31x22 — the second-largest
  // port field the programme has met — the DERIVED plan drops all fifteen
  // mono-override inputs into one undifferentiated 16-hole `signal` section,
  // because only the `_cv` ports carry a `paramTarget` that projects onto a
  // page. Curated, each block owns its six holes. 53 holes is past
  // `REAR_DENSE_ROWS` (40), so it renders dense by design.
  'colourofmagic',
  // THE FACEPLATE QUEUE · Q52 — CV BUDDY + CV BUDDY MINI (2026-08-21), the pair
  // that had to move TOGETHER and the first face whose blocker was not a
  // control at all.
  //
  // ⚠ ONE FACE OBJECT FOR TWO ENTRIES. Both defs reference the SAME
  // `CV_BUDDY_FACE`, asserted by IDENTITY in `cv-buddy-face-model.test.ts`.
  // They differ only in ports (the mini has no velocity jack), and `face.order`
  // names params — so a second literal would buy nothing and could drift, the
  // argument their shared card body and their shared PPQN roster already make.
  //
  // ⚠ THE INTERESTING PART IS WHAT ALMOST BLOCKED IT. #2024 measured that
  // nearly everything the card showed was RACK-GLOBAL derived text — the ES-9
  // slots this instance owns (a function of every CV Buddy on the rack, of
  // either kind), an ES-9 presence prompt, and a late-tick counter whose own
  // card comment argued a ZERO must always render. None of it is a param, so no
  // resolver could produce it and no def-reading gate could see it go; and all
  // of it is text a resting faceplate may not paint. The resolution is
  // `face.rackStatus` plus the `StatusLed` primitive, and it did NOT relax the
  // rulings — it re-shaped each item into a permitted form:
  //
  //   * the SLOT NAME paints, as a NAME — the owner's own disambiguation test,
  //     since two CV Buddies are otherwise identical plates;
  //   * the CLOCK BAND is REMOVED on a non-primary instance rather than
  //     explained by a sentence, which is STRUCTURE and therefore free;
  //   * `clockSkips` becomes a dark/lit LAMP with the count in `title` /
  //     `aria-label` — strictly more informative at rest than the card's `0
  //     skipped`, because a present-and-dark lamp is what "healthy, and
  //     instrumented" looks like;
  //   * the two ES-9 prose sentences collapse into the ROUTED lamp on an
  //     ACTION-IDENTITY argument, stated where the collapse happens.
  //
  // ⚠ `pages: 1` AND THAT ONE BAND IS THE WHOLE CONTROL SURFACE — both params
  // are clock params. So the non-primary plate is the status body ALONE, which
  // is why `rackStatusPlan` refuses to suppress anything unless that body is
  // painting (`faceMonitorPlan`'s never-a-blank-plate precondition, sharper
  // here). The lane tile is the named blind spot: it has no body, so it hides
  // nothing.
  'cvBuddy',
  'cvBuddyMini',

  // FACE BATCH 19 · monoglitch (2026-08-21) — 8 params, 4 pages, no rail. The
  // luma-driven scanline-displacement glitch: the picture is quantised into a
  // stack of horizontal lines and each line is LIFTED by the luma it samples at
  // its own row centre, so bright rows bow upward out of the flat stack. The
  // verb is LIFT. Not to be confused with either neighbour — `ruttetra` scatters
  // a 320x180 GRID into 3D relief, `reshaper` remaps coordinates; this one bends
  // a stack of 2D lines and tints them like a phosphor.
  //
  // ⚠ THE FIRST INHERITOR OF MONITOR MODE, and the reason this module was next.
  // #2009 named FIVE modules that carried `hideControls` (`ruttetra`,
  // `monoglitch`, `milkdrop`, `reshaper`, `graphicEq`) with no shell
  // representation, and `migrated(type)` deletes the affordance with the
  // surface that mounted it. `ruttetra` (#2053) built the seam — `face.monitor` →
  // `faceMonitorPlan` → the shell suppresses hero + bands, with the toggle on
  // the module's own `fullViewBody` so the button that turns the mode on is
  // always still on screen to turn it off. This face is the second adopter and
  // changes NOTHING about the platform: it declares, it does not extend.
  //
  // ⚠ AND THE LOSS WOULD HAVE BEEN A DOCUMENTED ONE HERE TOO. This def's
  // `docs.explanation` has advertised the gesture since it shipped — "in
  // hide-controls mode the preview is resizable by dragging the corner handle".
  // ⚠ THAT SENTENCE IS NOT WHAT ESTABLISHED THE AFFORDANCE EXISTS, and the
  // distinction is the whole #2009 lesson: prose on a def is the thing that
  // lies. `MonoglitchCard.svelte` was read line by line and genuinely mounts
  // the key (the toggle, the resizable canvas branch, the dblclick escape), so
  // monitor mode is HONEST here rather than invented to match the docs.
  //
  // ⚠ IT GAINS A SCREEN SWITCH ITS CARD NEVER HAD. Unlike ruttetra's, the
  // monoglitch card has no `previewCollapsed` control at all. The 2026-08-18
  // ruling is that every video FACE ships one, and
  // `video-face-screen-source.test.ts` denies a faced video module without one
  // — so this is an ADDITION, not a port, recorded so nobody later "restores
  // parity" by deleting it. OFF stops the preview COPY and keeps renewing the
  // watch mark, never the engine (#2015).
  //
  // ⚠ UNTABBED, and the arithmetic is not close: four honest pages — one per
  // TERM of the fragment shader (lift / raster / pan / tint) — against
  // `DOCK_TAB_MIN_BANDS = 7`. Eight controls total is under
  // `DOCK_ROW_MAX_CONTROLS = 10`, so PF-21 packs all four bands into ONE row.
  //
  // ⚠ THIS ENTRY CLAIMED "THE PLATE TIER SHOWS ONE TINT CHANNEL OF THREE" AND
  // THAT WAS FALSE (corrected 2026-08-21, #2085). It reasoned from
  // `LANE_PLATE_MAX_CELLS = 6` against five geometry params. But `faceTierCap`
  // does not return that constant — it runs `laneBodyPlan`, fitting CELLS INTO
  // GEOMETRY, and a `fader` is a TALL cell. Measured through `curatedFace`, this
  // face resolves mini 1 · compact 2 · plate 2 · dock 8, so NO tint reaches any
  // lane tier and the "split triple" it worried about does not exist. Same
  // result on `reshaper` and `ruttetra`: every video fader face is plate = 2.
  //
  // ⚠ NO `freeze` PARAM, and it is structural rather than a judgement — the
  // ruttetra argument, holding for the same mechanical reason. There is no
  // `uTime` uniform in `FRAG_SRC`, no ping-pong and no accumulator; the shader
  // is a pure function of (input texture, params). With nothing patched
  // `uHasInput` is 0 and it paints a fixed dark-navy gradient, so the face
  // scenes are deterministic at rest by construction. Do NOT add one: that is a
  // `params` edit on a def inside the WebGL attest basis, i.e. a real-GPU
  // re-attest, to buy an assertion that already holds.
  //
  // ⚠ ITS LANE VRT CARD BASELINE DOES **NOT** MOVE, AND THE SIBLING COMMENT
  // ABOVE SAYING RUTTETRA'S DID IS WRONG — corrected in this diff (#2078).
  // `vrt.spec.ts/monoglitch.png` is a LIVE card scene (masked canvas) rather
  // than an `EXEMPT_FROM_VRT` entry, so the obvious inference is that promotion
  // re-renders it as the faced lane tile and moves the pixels. It does not:
  // that scene rendered the module's own card, which promotion did not touch.
  // MEASURED at the time — `task vrt:one -- monoglitch` PASSED with the face
  // merged. ⚠ THE SCENE AND ITS BASELINE ARE BOTH DELETED (S3), so this records
  // why the promotion was safe rather than a check anyone can re-run.
  //
  // ⚠ THE RUTTETRA PR ALREADY FOUND THIS AND THE FIX DID NOT REACH THE TREE,
  // which is why it is worth this many lines. `a2b982bd0`'s body says it plainly
  // ("I expected `ruttetra.png` … to move … It will NOT"), and that commit
  // committed only its two NEW face baselines — `ruttetra.png` is untouched by
  // it. But the prose beside `'ruttetra'` above kept the pre-correction claim,
  // so the tree asserts the opposite of what the author measured. A stale TEST
  // goes red and gets fixed; a stale CLAIM goes quietly green forever, and this
  // one was about to propagate — the first draft of THIS comment repeated it,
  // and only a local VRT run caught it.
  //
  // ⚠ SO THAT BASELINE COULD NOT BE USED AS A PROMOTION SIGNAL AT ALL, for any
  // of the three modules still queued (`milkdrop`, `reshaper`, `graphicEq`).
  // What WOULD have moved one is an edit the photographed surface actually
  // renders — and it HARDCODED its fader captions (`label="R"`), exactly as
  // ruttetra's did, so even a def label change did not reach those pixels. This
  // face moved no photographed pixel: the edit is the monitor-box
  // constants, which are the same six numbers it already had.
  //
  // NO READOUT, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the fields.
  // The finding that lost its surface is named in the def's `face` comment (the
  // band height, which depends on BOTH `lines` and `spacing` and so cannot be
  // read off either dial).
  'monoglitch',

  // FACE BATCH 19 · reshaper (2026-08-21) — 6 params, 2 pages, no rail. The
  // coordinate-remap processor: a CRT raster whose two SWEEPS ARE CABLES. Each
  // output pixel reads its source u from the X field and its v from the Y field
  // and samples Z there, so a shaped ramp patched into X or Y rebuilds the
  // picture inside a deformed coordinate space. The verb is REMAP. Its siblings
  // do neighbouring things with INTERNAL generators — `ruttetra` scatters a grid
  // into 3D relief, `monoglitch` bends a stack of drawn scanlines — and the
  // thing only this one does is take its sampling grid from outside.
  //
  // ⚠ THE HEADLINE FEATURE HAS NO CONTROL ON THE FACE, and that is correct
  // rather than an omission worth fixing. X and Y are `mono-video` INPUTS with
  // no `ParamDef` behind them, so the entire warp gesture is a PATCHING act and
  // lives on the rear card; every ranked control on the front is downstream of
  // it. A face cannot rank what a def does not declare.
  //
  // ⚠ ITS TIER LADDER IS mini 1 · compact 2 · plate 2 · dock 6, MEASURED through
  // `curatedFace` — and the plate tier being the same two as compact is the
  // thing worth knowing. `faceTierCap` does not return `LANE_PLATE_MAX_CELLS`;
  // it runs `laneBodyPlan`, fitting CELLS INTO GEOMETRY, and a `fader` is a TALL
  // cell. Every video fader face measures the same way (monoglitch 8 params,
  // ruttetra 12 — both plate = 2), so no tint channel reaches any lane tier on
  // any of them. This corrected a wrong claim in two already-merged faces
  // (#2085); it is pinned in `reshaper-face-model.test.ts` as a RELATIONSHIP
  // (plate === compact) rather than as a number.
  //
  // ⚠ THE RANK-1 TIE IS BROKEN BY THE SHADER. `xDisp` and `yDisp` are symmetric
  // in everything the def can express — same range, same default, same
  // expression — so there is no signal of the kind `ruttetra` has (its `yDisp`
  // is the one param it ships off identity). The tie-break is evaluation order:
  // `finalU` before `finalV`, matching the declaration order. That invents
  // nothing, which is the whole bar for a rank argument.
  //
  // ⚠ MONITOR MODE — the THIRD of the five cards #2009 named, after `ruttetra`
  // proved the seam (#2053) and `monoglitch` inherited it (#2081). Verified
  // against `ReshaperCard.svelte`, which mounts `hideControls`, the corner
  // resize and the double-click restore, and carries the same
  // `a11y_no_static_element_interactions` suppression calling the dblclick "a
  // real pointer-only trap … tracked as #1572". The faced body fixes that trap
  // rather than porting it: the body always paints, so the button that turns the
  // mode on is the button that turns it off.
  //
  // ⚠ IT GAINS A SCREEN SWITCH ITS CARD NEVER HAD, exactly as `monoglitch` did —
  // `previewCollapsed` appears nowhere in `ReshaperCard.svelte`. The 2026-08-18
  // ruling requires every video FACE to carry one, so this is an ADDITION rather
  // than a port. Recorded so nobody later "restores parity" by deleting it.
  //
  // ⚠ ZERO ATTEST, and this is the first face to prove the #2081 relocation pays
  // off. Only `face` and `docs` change in `reshaper.ts`, both stripped by
  // `scripts/attest-code-basis.ts`; the monitor box lives at
  // `$lib/ui/modules/reshaper/monitor-box.ts`, outside the WebGL basis. Verified
  // empirically by normalising the def before and after, not assumed.
  //
  // ⚠ ITS LANE VRT BASELINE DID NOT MOVE — the #2078 correction, applied rather
  // than re-derived: that scene rendered the module's own card, which the
  // promotion did not touch. The edit here is the monitor-box constants, the
  // same six numbers it already had. (Scene and baseline deleted in S3.)
  //
  // ⚠ NO `freeze` PARAM AND NO `simPin`, and unlike its siblings that is true
  // with sources PATCHED too. `FRAG_SRC` declares no time uniform, no
  // ping-pong, no accumulator and no RNG: the output is a pure function of
  // (X, Y, Z, params). `vrt-live-surfaces.ts` records reshaper measured at
  // "10/10 processes PASS — no mask". Unpatched, all three samplers take their
  // mid-grey branch and the identity ramps apply, so the face scenes paint a
  // flat field that is byte-stable by construction.
  //
  // NO READOUT, NO SIDEBAR, NO HERO — the 2026-08-19 rulings removed the fields.
  // The finding that lost its surface is named in the def's `face` comment: the
  // module is a PASS-THROUGH at its shipped defaults, which is a real derived
  // state that no longer has anywhere to be shown.
  'reshaper',

  // FACE BATCH 19 · milkdrop (2026-08-21) — 8 params (4 of them CV-only), 2
  // pages, no rail. The Winamp-era preset visualizer as a CV-instrumented video
  // SOURCE: butterchurn drives nearly all preset motion from three audio
  // scalars, and the thing only this module does is let a CABLE REPLACE any of
  // them, so a patched LFO becomes "the bass" while it is connected.
  //
  // ⚠ THIS FACE REQUIRED A PLATFORM CHANGE, AND IT IS THE ONLY ONE IN THE WAVE
  // THAT DID. `workflow-shell-faces.spec.ts` asserts SET EQUALITY between
  // `STRICT_FACES` and the `FACES` VRT roster, so before this PR a module could
  // be promoted only if two pixel-stable scenes could be captured for it.
  // butterchurn cannot produce them — MEASURED, not asserted: it is
  // frame-count dependent (mean 41.69 at 16 steps vs 59.61 eight steps later)
  // AND not reproducible across boots at an IDENTICAL frame count (framesDelta
  // 16 both times; means 41.690592 vs 42.132087, with boot 1 itself moving
  // between probe runs). `simPin` pins a CLOCK and cannot reach either cause:
  // the warp mesh samples the previous frame (intrinsic to the Milkdrop format)
  // and the RNG lives inside the library, which `project_milkdrop_module`
  // forbids vendoring under `lib/video/`. So the roster gained a NAMED, ANCHORED
  // exemption — `FACES_WITHOUT_SCENES` — carrying that measurement in its `why`.
  // #2083.
  //
  // ⚠ THE EXEMPTION IS NOT A DISCOUNT, AND THE COST IS REAL: this face's PIXELS
  // ARE NEVER COMPARED, at either tier. A layout regression here reaches a human
  // before it reaches a gate. That is why the exemption type demands
  // `coveredBy`, why those paths are asserted to exist, and why the entry is
  // re-validated four ways (still faced · still absent from FACES · no baseline
  // on disk · no determinism seam on the def) rather than being a permission
  // that outlives its argument.
  //
  // ⚠ AND IT EXTENDS AN OWNER-ACCEPTED PATTERN RATHER THAN INVENTING POLICY. The
  // CARD roster reached this exact verdict about this exact renderer long ago —
  // `EXEMPT_FROM_VRT` in `vrt-exemptions.ts` carries milkdrop with a written why
  // ("continuously-animating multi-pass butterchurn visualizer … defeats
  // deterministic single-frame capture"). The FACE roster simply lacked the
  // concept, which is what made an otherwise parity-clean module unpromotable.
  //
  // ⚠ FOUR PARAMS GET `noUserControl` (#1726) — `bass`/`mid`/`treb` are CV-only
  // band overrides the card has never drawn ("no panel knob; the MID jack writes
  // it"), and `nextTrig` is the synthetic param the NEXT gate writes so the CV
  // bridge has somewhere to land a rising edge. Painted, they would invite a
  // player to drag a value a cable overwrites every frame, and to "turn up" a
  // trigger. `writer: 'cv-port'` for all four, checked against this def's ports.
  //
  // ⚠ THE PRESET PICKER IS A FAMILY SELECTOR, NOT AN `options` ROSTER ON THE
  // PARAM, and that is a truth argument before it is an attest one. A static
  // roster would name only the ~20 CURATED presets, while the card's picker also
  // lists whatever `.milk` files were imported this session and the engine
  // clamps to the LIVE list — so a roster would be wrong the moment anyone used
  // the loader. It also happens to be free: `controlFamilies` is
  // hash-transparent and `params` is not. The dx7 pair
  // (`dx7-preset-select-{n}` + `dx7-syx-input-{n}`) is the precedent, verbatim,
  // down to the `ShellFileCell` for the importer.
  //
  // ⚠ THE PRESET NAME MOVES FROM A READOUT TO A CONTROL. The card prints a live
  // name/index line; the 2026-08-19 rulings deleted that shape. The name is now
  // the picker's SELECTED OPTION LABEL — permitted resting text precisely
  // because it disambiguates the control's own position rather than restating a
  // value. That is the finding that lost its surface, and where it went.
  //
  // ⚠ ZERO ATTEST, verified empirically before/after despite this module's
  // dependency pin: `face`, `docs`, `controlFamilies` and `noUserControl` are all
  // stripped by `scripts/attest-code-basis.ts`, the monitor box lives under
  // `ui/` per #2081, and nothing else in `milkdrop.ts` changes.
  //
  // ⚠ SCREEN OFF KEEPS THE WATCH MARK FOR A DIFFERENT REASON THAN ITS SIBLINGS,
  // and the body says so: `ruttetra` and `monoglitch` argue from having NO
  // accumulator, so a stalled pull costs them only the OUTPUT. MILKDROP IS the
  // accumulator case — the warp mesh samples the previous frame — so a stalled
  // pull loses the evolution the player was watching. Do not copy their comment.
  'milkdrop',

  // ── BATCH 22 · GROUP 1 — THE VIDEO THIN TAIL, FADER BANKS ─────────────────
  //
  // Four video modules with 2-4 params each, promoted together because they are
  // the SAME SHAPE: one honest band of faders, one live picture, one SCREEN
  // switch. None declares `pages`, none declares `hero`, none declares
  // `bareCells`, and none is a MONITOR-mode module — `hideControls` belongs to
  // five modules (`ruttetra`, `monoglitch`, `milkdrop`, `reshaper`,
  // `graphicEq`) and none of these four is among them, so inventing it here
  // would be adding an affordance rather than preserving one.
  //
  // ⚠ THEY WERE SCOPED AS "KNOB BANKS" AND THEY ARE NOT — every one of the
  // twelve params is a `NeonFader` on its card. That is the whole reason each
  // face declares `paramCells: {... 'fader'}`: nothing in a ParamDef separates
  // "a level" from any other continuous scalar, so an UNDECLARED face resolves
  // a fader to a KNOB and the promotion silently substitutes a dial for a
  // throw. ⚠ NO DEF-READING GATE CAN SEE THAT — `contract-lock`,
  // `module-docs-lint` and the range assertions all read the def, and the def
  // says nothing about the primitive. It is the backdraft class in a different
  // field, and the mitigation is the same: declare it, do not infer it.
  //
  // ⚠ AND ON COLORIZER THE SILENT SWAP WOULD ALSO HAVE FALSIFIED SHIPPED PROSE
  // — its `docs.explanation` tells the player to "dial the three faders". A
  // promotion that turned them into knobs would have left the documentation
  // describing a control that no longer exists, with every def-reading gate
  // green, which is the #2009 lesson restated.
  //
  // ⚠ SCREEN OFF KEEPS THE WATCH MARK ON ALL FOUR, FOR THREE DIFFERENT REASONS.
  // Do not flatten these into one comment:
  //   * `edges` / `colorizer` are STATELESS — pure per-pixel functions of their
  //     input and params — so a stalled pull costs only the OUTPUT. They are
  //     chainable mid-graph effects (edges' `mono-video` out is exactly what
  //     colorizer consumes), which is what makes the output argument bite.
  //   * `inwards` is a SOURCE with no input at all, so a stalled pull would
  //     mute the generator every downstream node samples — the switch would
  //     read SCREEN and behave as MUTE.
  //   * `vdelay` IS the accumulator case, like `milkdrop` above: a 32-slot ring
  //     advanced by every draw. A stalled pull lets the echo chain decay OUT of
  //     the ring, so the picture returns with its trails missing.
  //
  // ⚠ ZERO ATTEST for all four: `face` and `paramCells` are stripped by
  // `scripts/attest-code-basis.ts`, and the four bodies + extensions live under
  // `ui/`. `inwards` ANIMATES (`uTime`, Speed defaults to 0.5) and still costs
  // no attest, because its VRT determinism is bought with the engine-level
  // `__videoEngineFreezeTime` pin through `simPin` rather than with a new
  // `freeze` ParamDef — a param would have been a contract change to solve a
  // problem the engine already solves. Verified empirically before/after.
  'edges',
  'colorizer',
  'inwards',
  'vdelay',
  // ── BATCH 22 · GROUP 2a — the video thin tail, CARD-CHECKED CELLS ─────────
  //
  // Two video modules whose faces could NOT have been derived from their defs
  // alone — the group exists because each needs a cell the def gets wrong on
  // its own, and the CARD is what establishes the right answer.
  //
  // ⚠ THE PRIMITIVES DIFFER BETWEEN THESE TWO, WHICH IS THE WHOLE POINT.
  // `lumakey` draws its two continuous controls with `NeonFader`, so its face
  // DECLARES `paramCells: {threshold:'fader', softness:'fader'}` — nothing in a
  // ParamDef separates "a level" from any other continuous scalar, so an
  // undeclared face silently substitutes a KNOB for a throw and no def-reading
  // gate can see it. `shapegen` draws SIZE and ROT with `Knob`, the shell's
  // DEFAULT primitive, so its face declares NOTHING — copying lumakey's
  // declaration onto it would have been a silent regression in the opposite
  // direction. The rule is "declare the primitive the CARD established, and
  // only when the def cannot imply it", not "declare faders everywhere".
  //
  // ⚠ BOTH TOGGLES NEEDED NO DECLARATION AT ALL, and that was worth checking
  // rather than assuming: `lumakey.invert` and `shapegen.solids` are each
  // declared `min: 0, max: 1, curve: 'discrete'` — the genuine 2-state shape —
  // so `looksLikeToggle` resolves them and both cards agree (each draws a
  // `<button>`). Had either been declared `linear`, the face would have given a
  // 2-state param a KNOB, which is the moog962 defect: such a control is INERT,
  // because a dial cannot reliably land on two values. That is the same
  // declared-vs-rendered class as #2090; here the defs happen to be right.
  //
  // ⚠ `shapegen`'s CLK PARAM IS DELIBERATELY UNRANKED. It is a synthetic gate,
  // hidden from the card by design and surfaced as the `clock_in` cv jack
  // (SCOREBOARD's `scoreTrig` is the precedent the def itself names). Ranking
  // it would INVENT an affordance the card does not have — which the parity
  // rule forbids in the same breath as dropping one.
  //
  // SCREEN OFF keeps the watch mark on both, for the OUTPUT rather than for an
  // accumulator: neither carries a time uniform, a ping-pong or any history, so
  // both would resume instantly. `lumakey` is a KEYER that exists to be
  // composited downstream and `shapegen` is a GENERATOR whose `out` is the
  // reason to patch it — on either, a lapsed mark turns a control labelled
  // SCREEN into a MUTE for everything downstream.
  //
  // ⚠ ZERO ATTEST, and deliberately so: `face` and `paramCells` are stripped by
  // `scripts/attest-code-basis.ts`, both bodies live under `ui/`, and NO def's
  // `params` are touched. The other half of this group (`tempest`, `fader`)
  // needs `options` rosters to keep its named selectors, which IS a `params`
  // change — so it is split out rather than dragging an attest window onto
  // these two.
  'lumakey',
  'shapegen',
  // QUADRALOGICAL (2026-08-22, owner design #2102) — the first face in the repo
  // where THE PICTURE IS THE CONTROL, and the first adopter of
  // `face.xyPads[].surface: 'body'`.
  //
  // Its joystick sits ON TOP of a live 2×2 preview of the four inputs it is
  // mixing, so the pad cannot be a band cell beside a picture — the picture and
  // the gesture are one surface. `surface: 'body'` hands both axes to the
  // module's own `fullViewBody` and the dock renders no band cell for either.
  //
  // ⚠ IT IS NOT THE `joystick` (#1974) REFUSAL IN A NEW COSTUME, and the reason
  // is NOT that the lane keeps a pad — no lane tier has ever painted one
  // (`laneOrder` makes every declared pad's anchor dock-only; a lane knob
  // column is 46 px and a pad is square). It is that `joystick`'s pad is its
  // ONLY control, so its lane resolves to ZERO; this module has eighteen other
  // ranked params, and its lane shows DIAMOND, then DIAMOND + SHARP.
  //
  // ⚠ THE PROMOTION IS ALSO THE FIX FOR AN UNREACHABLE CONTROL. `invert` is
  // declared, documented, and read by the shader in BOTH keyed branches — and
  // `QuadralogicalCard.svelte` renders nothing for it, with no CV input
  // targeting it either. It has been unreachable since it shipped, and no gate
  // could see it: completeness only runs over THIS SET, `contract-lock` pins
  // that the param exists rather than that it is operable, and
  // `module-docs-lint` REQUIRES the docs entry describing the control that does
  // not exist. Adding the name here is what arms all three.
  //
  // ⚠ AND THIS ENTRY COSTS AN ATTEST, unlike `lumakey`/`shapegen` above. Four
  // `options` rosters (the eight effect names, which reached the player only
  // through the card's hand-rolled `<select>`) and one `curve` correction on
  // `invert` are `params` changes, and `params` is not hash-transparent.
  'quadralogical',

  // ── BATCH 22 · GROUP 2b — the two faces that COST AN ATTEST ───────────────
  //
  // Split out of group 2 for exactly one reason: both need `options` rosters on
  // their DEFS to survive promotion, and `params` is in the WebGL content basis
  // where `face`, `docs`, `paramCells` and `noUserControl` are not. G1 and G2a
  // were deliberately zero-attest; these two are not, so they ride together and
  // pay one attest window between them instead of dragging it onto the others.
  //
  // ⚠ THE ROSTERS ARE FUNCTIONAL PARITY, NOT DECORATION — this is the whole
  // argument for spending the attest:
  //
  //   `fader.abTransition` / `fader.dwTransition` were declared `0..4` with
  //   `curve: 'linear'` and rendered as 5-option NAMED `<select>`s. Faced
  //   as-declared, each resolves to a KNOB sweeping a continuous range and the
  //   FX names (fade / wipe / dissolve / star / checkerboard) simply VANISH.
  //   `coerceMode` has always rounded and clamped, so every value between the
  //   integers was already a lie — the curve correction and the roster are two
  //   halves of one fix.
  //
  //   `tempest.shape` was `0..2 discrete` with no roster, while its card cycles
  //   and PRINTS the live shape name. Without `options` the face shows a bare
  //   3-step stepper and "circle / square / star" is lost. A number is not a
  //   name: "2" does not tell you the tube is a star.
  //
  // ⚠ BOTH ROSTERS ARE DERIVED FROM ARRAYS THAT ALREADY EXIST — `TUBE_SHAPES`
  // (which the factory indexes) and `TRANSITION_NAMES` (which the card renders
  // and `coerceMode` indexes). Nothing is invented and nothing is re-typed, so
  // a face cannot disagree with the engine about which mode is which, and
  // `max` now derives from the roster length instead of a hand-typed `4`.
  //
  // ⚠ TEMPEST WAS ALSO BOY-SCOUTED. It shipped (#935) with NO `docs` block and
  // no `STRICT_DOCS` entry; the living-docs ratchet says the module you touch
  // is the module you bring up to the bar, so that debt is paid here rather
  // than noticed a fourth time. Its prose is written from the def's own header
  // and factory, not from its plan document.
  //
  // SCREEN OFF keeps the watch mark on both, for the OUTPUT: neither carries an
  // accumulator (tempest rebuilds its vertex set per frame from (rim, shape);
  // fader blends fresh every frame). ⚠ `fader` is the batch's strongest case
  // anyway, because it has TWO outputs — `out` and the `send` that feeds an
  // external FX loop — so a lapsed mark stalls an output the switch does not
  // even show, and can empty the wet path the player is mixing against.
  'tempest',
  'fader',
  // EDGEFADER (2026-10-01): the two-source crossfader that fades THROUGH the
  // edges — born faced. One unlabelled band of four cells (A/B, MELT, THRESH,
  // THICK); the three continuous params are DECLARED faders (the FADER and
  // EDGES precedents, whose operators it composes), MELT infers to a toggle and
  // is ACKNOWLEDGED_LATCHING (read as a level in draw(), OR'd with its gate).
  // SCREEN arrives through its own fullViewBody extension; stateless, so the
  // mark protects the OUTPUT only.
  'edgefader',

  // ── BATCH 22 · GROUP 3 — THE SCREENS ──────────────────────────────────────
  //
  // Four video modules that BLIT LIVE VIDEO, so the SCREEN switch is
  // load-bearing here rather than ceremonial: on three of them it hides the
  // module's own picture, and on `onetonine` it hides a DIAGNOSTIC surface
  // while nine outputs keep running behind it.
  //
  // ⚠ THREE OF THE FOUR MOVE THE ATTEST HASH, which is why this group pays one
  // window rather than pretending to be zero-attest like G1/G2a:
  //
  //   `posterbox.depth` and `tiler.tile` are DISCRETE params their cards draw
  //   as faders with NAMED tick rails. Without `options` the faces show bare
  //   stepped sliders and the step names go — "3" does not tell you the palette
  //   is 256 colours, and index 3 does not tell you the grid is 4x3. On `tiler`
  //   that is the ENTIRE face, since it has exactly one control.
  //
  //   `onetonine.showGrid` was retyped `linear` -> `discrete`. See #2090 and the
  //   note on the param: that issue REFUSED this retype on the grounds that no
  //   consumer reads `curve`, and it was right while the module was card-only.
  //   FACING IT CREATES THE CONSUMER — a latching toggle resolves ONLY through
  //   `looksLikeToggle`, and `ModuleFace` has no toggle field of its own — so
  //   left `linear` this face would have drawn a 2-state param as a KNOB, the
  //   moog962 inert-control defect. The retype is now load-bearing, not
  //   gate-greening, which is exactly the condition #2090 said must change
  //   first. Behaviour is preserved: `gridOn()` thresholds at `>= 0.5` and
  //   discrete snapping rounds to nearest, and `node.data.showGrid` (a boolean)
  //   takes precedence anyway.
  //
  // ⚠ `sourcery` IS THE ONE FREE FACE, and it is also the one that proves the
  // primitive rule is not "declare faders everywhere": its card draws four
  // KNOBS, so it declares NO `paramCells` at all, while its three batch-mates
  // declare faders. Copying either onto the other would be a silent regression
  // in one direction or the other.
  //
  // ⚠ BOTH ROSTERS DERIVE from arrays that already exist —
  // `POSTERBOX_DEPTH_STEPS` (the quantiser's own level table) and `TILER_STEPS`
  // (which the CV snap and the card's rail read) — so a face cannot disagree
  // with the engine, and a step added to either cannot leave a face naming a
  // subset. Nothing is invented and no count is hand-typed.
  'posterbox',
  'tiler',
  'sourcery',
  'onetonine',

  // ── BATCH 21 · CELLSHADE — the cel-shader, rebuilt on current main ────────
  //
  // Six controls, all drawn with `NeonFader` on the card, so five of them are
  // declared `fader`. The sixth — `bits` (labelled BANDS) — is DISCRETE and
  // carries an `options` roster instead, because module-face-lint refuses
  // `fader` on a discrete param AND on any param with a roster: a fader cannot
  // show names, so the states would render as unlabelled detents. That lesson
  // came from `posterbox.depth` / `tiler.tile` in batch-22 G3.
  //
  // ⚠ THE ROSTER IS REQUIRED, NOT DECORATIVE, AND THE REASON IS ACCESSIBILITY
  // RATHER THAN POLISH. `bits` stores an INDEX 0..4 while the player is
  // choosing a BAND COUNT 2/3/4/6/8. The CARD bridges that with a `formatValue`
  // prop and a labelled tick rail — card-side props `ModuleShell` does not
  // pass. Verified at the read site: `NeonFader`'s `readoutText` is
  // `formatValue ? formatValue(v) : format(v, units)`, and it feeds
  // `aria-valuetext`. So an undeclared `bits` would make the face ANNOUNCE THE
  // INDEX — saying "2" while the picture shows FOUR bands. That is a WRONG
  // value, not a missing one, which is what flips this from optional to
  // required.
  //
  // ⚠ THE LABELS ARE PROMOTED, NOT INVENTED — they are `CELLSHADE_BAND_STEPS`,
  // the array the shader's quantiser indexes. Invention would be naming these
  // "coarse"/"fine", words that appear nowhere in the code. This is the same
  // move `tiler` makes with `${cols}×${rows}`: existing structured data
  // rendered as a label. And it survives the no-resting-text ruling for the
  // same reason — the dial's position is the INDEX, the label is the BAND
  // COUNT, so the label says something the control does not.
  //
  // ⚠ REBUILT, NOT RESUMED. A parked branch carried a cellshade face from
  // 2026-08-11 based on `a216ff243`; it predates the readout, width,
  // EXTENSION_BODY_ROLES and latching gates, and its own commit marked itself
  // UNVERIFIED. Everything here was re-derived against current main.
  //
  // ⚠ COSTS AN ATTEST — `params` is in the WebGL content basis. Nothing else in
  // this face is: `face`, `paramCells` and `docs` are all stripped.
  'cellshade',

  // SCOREBOARD (2026-08-22, #2089) — split out of batch-22 by owner order, and
  // the THINNEST face in the video fleet: ONE ranked control.
  //
  // That is the honest shape rather than a shortfall. The module is a counter
  // you can see — two gates in, four neon digits out, no video input and no
  // audio path — so its surface IS the display and the only thing to set by
  // hand is what colour it glows. Thinness never refuses a face (owner,
  // 2026-08-20), and one honest cell with nothing padded is the correct outcome
  // of "compact is the default and width must be earned".
  //
  // ⚠ ITS ONE CONTROL IS A HUE, AND THE CARD DRAWS IT AS A KNOB. `color` is a
  // continuous 0..1 angle onto 0-360 degrees — it WRAPS, so a dial's end stops
  // fall mid-space and the player travels the long way round between two
  // neighbouring reds. The face declares `paramCells: { color: 'hue' }`, the
  // conic ring, which is the platform's named answer for exactly this shape.
  // A deliberate primitive divergence from the card, not a range divergence.
  //
  // ⚠ AND IT IS BASELINABLE, unlike the other video face this lane shipped.
  // The picture is a pure function of (score, hue) — no time term, no RNG, no
  // accumulator in the RENDER (the counter only moves on a gate edge) — and the
  // module already carries a `__scoreboardVrtSeed` construction hook, which is
  // exactly `simPin`'s shape. It is also main-thread BECAUSE of that hook
  // (`worker-eligibility` excludes it: a worker realm has no `window`), which
  // is the precise inverse of acidwarp, where worker locus is what put simPin
  // out of reach. So this face takes real scenes.
  //
  // ZERO ATTEST: `face`, `paramCells` and `noUserControl` are all
  // hash-transparent, and no `params` field is touched — no options, no
  // landmarks, no curve, no default.
  'scoreboard',

  // ACIDWARP (2026-08-22, #2111) — the batch-23 module that RODE ALONE, on the
  // complex-module half of the owner's split: five params but FOUR distinct
  // control shapes over one 320x240 display.
  //
  // ⚠ IT IS THE FIRST FACED MODULE WHOSE `freeze` IS A FEATURE, NOT A HOOK, and
  // that has a consequence no other entry in this set has: it CANNOT take a
  // face VRT scene. `freezeFaceVideo` freezes a video face by writing
  // `params.freeze = 1`; on acidwarp that halts only the automatic scene
  // cycler while THE PALETTE KEEPS ROTATING, so the picture keeps moving and
  // the harness's one mechanism does not bite. It is therefore in
  // `FACES_WITHOUT_SCENES` with a measured argument rather than in `FACES` —
  // the milkdrop precedent, reached independently. The CARD roster had already
  // reached the same verdict (`EXEMPT_FROM_VRT`).
  //
  // ⚠ THE PROMOTION ALSO DELETES TWO RESTING READOUTS, one of which the batch
  // derivation missed: `SCENE n/41` AND the live speed multiplier. The second
  // could not simply be dropped — `speedKnobToMultiplier` puts NATIVE 1x at the
  // knob's MIDPOINT and nothing in the ParamDef said so — so the fact moved
  // onto `speed` as two LANDMARKS (`STILL` / `NATIVE`), which are names rather
  // than measurements and cost no NUMERIC_LABEL_EXEMPTIONS.
  //
  // ⚠ AND IT COSTS AN ATTEST: `paletteType` gains an `options` roster and
  // `speed` gains `landmarks`, both `params` changes, and this is a video def.
  'acidwarp',

  // ── BATCH 23a · THE ZERO-ATTEST PAIR ──────────────────────────────────────
  //
  // The first batch of the ≤5-param video cut. Batch 22 exhausted the ≤4 tail
  // entirely — after it, the only ≤4 generic-face video module left was
  // `scoreboard`, which rides alone (#2089) — so the cut moved to ≤5 by
  // coordinator decision, on the reasoning that the owner's "<4 controls get
  // batched" line divides SIMPLE from NEEDS-DESIGN and the number was a proxy.
  // The half that did NOT move is the half that sent `acidwarp` above here
  // alone: complex modules never batch.
  //
  // ⚠ THESE TWO ARE PAIRED BY WHAT THEY COST, NOT BY WHAT THEY DO —
  // SPLIT-ON-THE-ATTEST-LINE, the standing pattern batch 22 established when it
  // split G2a from G2b. Neither touches `params`, so neither moves
  // `contract-lock` or the WebGL basis, and they ride together rather than
  // dragging an attest window behind a module that does not need one.
  //
  // ⚠ AND THEY DISAGREE ON THE PRIMITIVE, WHICH IS THE WHOLE REASON THEY ARE
  // WORTH READING TOGETHER. `lines` draws four `NeonFader`s, so its face
  // DECLARES `paramCells: {...'fader'}` — nothing in a ParamDef separates "a
  // level" from any other continuous scalar, so an undeclared face silently
  // swaps a KNOB in for a throw and no def-reading gate can see it.
  // `peakstate` draws five `Knob`s, the shell's DEFAULT primitive, so its face
  // declares NOTHING — copying lines' declaration onto it would be a silent
  // regression in the opposite direction. This is the lumakey/shapegen lesson
  // from G2a, restated because it is the mistake that looks like consistency.
  //
  // ⚠ TWO FINDINGS, one per module, neither previously written down:
  //
  //   * `peakstate.oblong` IS BIT-EXACTLY INERT AT SPAWN. `orbitCenter()` opens
  //     `if (move <= 0) return { cx: baseCx, cy: baseCy };` — a short-circuit
  //     whose own comment says it exists so the degeneracy is EXACT rather than
  //     subject to float drift — and `move` defaults to 0. So on a fresh node
  //     the OBLONG knob is never even READ. That is the rank argument for
  //     MOVE > OBLONG: one is the orbit, the other squashes an orbit that must
  //     already exist.
  //
  //   * `lines.fmDepth` IS DELIBERATELY INERT — Phase-0 forward compatibility,
  //     documented on the def ("multiplied by 0.0 in this Phase 0 shader"), NOT
  //     a bug. It takes `noUserControl` with `writer: 'internal'`, which is the
  //     mechanically correct arm: nothing on the patch surface targets it, and
  //     the field is anchored in both directions so wiring the Phase-3 CV port
  //     reddens the entry.
  //
  // ⚠ AND A THIRD THAT THIS PR DELIBERATELY DID NOT FIX, which is the more
  // useful record: `peakstate.complexity` is a THREE-WAY disagreement — def
  // `discrete`, card `curve="linear"`, CV port `cvScale: 'linear'`, renderer
  // `Math.round(...)`. The one-word card "fix" was written, then REVERTED after
  // checking the consumer: `Knob.svelte` maps only `'log'` and `'exp'` and has
  // no `discrete` arm, so writing `discrete` there greens a gate and moves no
  // pixel — CLAUDE.md's "green gate certifying a live bug", exactly. ⚠ The
  // near-miss came from reading `knob-conic-model.ts`, which DOES have the
  // branch, and assuming the component used it. The card keeps `linear`, keeps
  // its `card-def-debt` entry, and the real repair (teaching the primitive a
  // discrete branch, which changes the drag feel of every discrete knob in the
  // rack) stays the separate reviewed PR that ledger already scoped.
  //
  // SCREEN OFF keeps the watch mark on both, for DIFFERENT reasons — do not
  // flatten them: `peakstate` is the ACCUMULATOR case (a pen ring whose state
  // advance is unconditional precisely so a re-patched output resumes with the
  // trail intact), while `lines` has no accumulator but DOES read a time term
  // and auto-scrolls at rest, so a stalled pull freezes a moving picture rather
  // than merely pausing a preview.
  //
  // ⚠ ONE IS A PORT AND ONE IS AN ADDITION. `PeakstateCard.svelte` already
  // draws a 144x144 preview, so its `fullViewBody` preserves a picture the
  // promotion would otherwise delete; `LinesCard.svelte` has none, so its body
  // is new. Recorded so neither is "corrected" toward the other.
  'peakstate',
  'lines',
  // ── BATCH 22 · GROUP 4 — the video thin tail, THE REMAINDER ───────────────
  //
  // Four video processors with 1-4 params, promoted together. Every one of the
  // thirteen params is a `NeonFader` on its card, so all four declare
  // `paramCells: {... 'fader'}` — the same parity-critical declaration group 1
  // established, for the same reason: nothing in a ParamDef separates "a level"
  // from any other continuous scalar, so an UNDECLARED face resolves a fader to
  // a KNOB and the promotion silently substitutes a dial for a throw, with
  // `contract-lock`, `module-docs-lint` and the range assertions all blind
  // because they read the def and the def says nothing about the primitive.
  //
  // ⚠ ON `luma` AND `videoMixer` THE SILENT SWAP WOULD ALSO HAVE FALSIFIED
  // SHIPPED PROSE. Every entry in both defs' `docs.controls` NAMES the
  // primitive in its first two words — "Gamma fader — …", "A1 fader (linear
  // 0..1, default 1.0) …" — so a promotion that turned them into knobs would
  // have left the shipped documentation describing controls that no longer
  // exist, with every def-reading gate green. That is the #2009 lesson, and it
  // is the second time this batch has hit it (colorizer, group 1).
  //
  // ⚠ NONE OF THESE FOUR CARDS DRAWS A PREVIEW — and that makes this group
  // different from every video face before it. `MapperCard` / `DestructorCard`
  // / `LumaCard` / `VideoMixerCard` are each a title, a PatchPanel and a fader
  // row: no canvas anywhere. So each new `fullViewBody` is a pure ADDITION
  // rather than the usual port-a-card-affordance, and on all four the PICTURE —
  // not the control layout — is the reason the promotion is worth doing:
  //   * `mapper` has ONE param and would otherwise fail the merit test. Its
  //     whole output is a MATTE DECISION and "did the key cut where I wanted?"
  //     is unanswerable from a fader reading 0.5.
  //   * `destructor`'s four faders are DEGRADATION AMOUNTS whose only
  //     description is a look.
  //   * `luma` ships a BIT-EXACT IDENTITY (see below), so the frame is the only
  //     thing that distinguishes graded from untouched.
  //   * `videoMixer` SUMS — four faders with no per-channel observable at all.
  // Recorded so nobody later "restores parity" by deleting them.
  //
  // ⚠ TWO REAL FINDINGS, one per module, neither previously written down:
  //
  //   * `videoMixer` SHIPS THREE OF FOUR CHANNELS BIT-EXACTLY DEAD. `amount1`
  //     defaults to 1.0 and `amount2/3/4` to 0.0, and the shader multiplies each
  //     sampled input by its amount — so patching a source into in2/in3/in4 on a
  //     fresh node produces EXACTLY the previous frame. It is a defensible
  //     default (opening all four sums to 4x and clips to white on contact) but
  //     nothing in the product said so. It is also the rank-1 argument: A1 is
  //     the only fader that does anything before the player touches something.
  //
  //   * `luma` SHIPS AS A BIT-EXACT IDENTITY. All four defaults are their own
  //     no-ops, including the deliberate `levels >= 16.0` TRUE BYPASS branch
  //     (F-L2). Documented on the def; now it has a surface that can show it.
  //
  // ⚠ AND A THIRD, IN A COMMENT RATHER THAN A CONTROL: `destructor.ts`'s FILE
  // HEADER said `mangle` "scales all three" effects and described `posterize`
  // as "0 = none, 1 = harshest". Both are backwards. `FRAG_SRC` scales only
  // `uShift`/`uScanline` by `k`, and `levels = mix(2, 32, uPosterize)` makes 0
  // the HARSHEST. The shipped `docs` were already correct on both counts, so
  // the two prose surfaces contradicted each other. Corrected with this face —
  // comments, so no attest and no contract move.
  //
  // ⚠ `luma.posterizeLevels` IS THE #2090 CLASS WITH THE POLARITY REVERSED. The
  // def says `curve: 'discrete'` (2..16) and `LumaCard.svelte` passes
  // `curve="linear"`. On #2090 the DEF was the wrong side and the fix was
  // REFUSED because no consumer read the field; here the CARD is the wrong side
  // and the faceplate's consumer DOES read the def — the shader itself floors
  // the uniform, so fifteen positions with nothing between them is the truth.
  // Promotion resolves it in the def's favour with no def edit and no
  // contract-lock move.
  //
  // NO `pages`, NO `hero`, NO `bareCells`, NO readout and NO sidebar on any of
  // the four: each is one honest band, and the 2026-08-19 rulings removed the
  // other fields. None is a MONITOR-mode module: grepped at authoring time,
  // `hideControls` appears on `RuttetraCard`, `MonoglitchCard`, `MilkdropCard`,
  // `ReshaperCard` and `GraphicEqCard` (plus `ModuleShell`, its consumer), and
  // in NONE of these four cards — so inventing it here would be adding an
  // affordance rather than preserving one.
  //
  // ⚠ SCREEN OFF KEEPS THE WATCH MARK ON ALL FOUR, AND ALL FOUR ARE STATELESS —
  // so unlike group 1, the reason is the OUTPUT every time and there is no
  // accumulator case in this group. Do not copy `vdelay`'s or `milkdrop`'s
  // comment onto any of them. What differs is HOW WIDE a stalled pull reaches:
  // `mapper` produces a matte something else composites, `luma` and
  // `destructor` sit mid-chain, and `videoMixer` is the JOIN — a stalled sum
  // blacks out up to FOUR upstream chains' visible result at once.
  //
  // ⚠ ZERO ATTEST for all four: `face` and `paramCells` are stripped by
  // `scripts/attest-code-basis.ts`, comments are stripped with them, no def's
  // `params` are touched, and the four bodies + extensions live under `ui/`.
  'mapper',
  'destructor',
  'luma',
  'videoMixer',

  // ── BATCH 23b · THE ATTEST HALF ───────────────────────────────────────────
  //
  // `shapes` rides alone because it is the one module of the <=5 cut whose face
  // cannot be authored without changing `params` — SPLIT-ON-THE-ATTEST-LINE, the
  // pattern batch 22 established when it split G2a from G2b, applied again so
  // 23a's zero-attest pair did not inherit a window it did not need.
  //
  // ⚠ TWO DEF CORRECTIONS, BOTH #2090-CLASS, BOTH VERIFIED AT THE SHADER'S READ
  // SITE rather than argued from the range:
  //
  //   * `shape` was `0..2 linear` and is a THREE-STATE SELECTOR: `FRAG_SRC` does
  //     `int shape = int(floor(uShape + 0.5))`. Now `discrete` with an `options`
  //     roster promoted from the names the CARD already painted
  //     (`['CIRCLE','SQUARE','TRI']`) — never invented. Without it the faceplate
  //     would have rendered this module's most visible decision as a dial
  //     reading 0/1/2, because promotion deletes the only surface those names
  //     ever lived on. The roster now lives on the DEF and the card IMPORTS it,
  //     so a card can no longer disagree with its def about the state names.
  //
  //   * `tile` was `0..1 linear` and is a 2-STATE SWITCH: the shader reads
  //     `uTile >= 0.5 ? ... : 1.0`. Declared `linear`, `looksLikeToggle` returns
  //     false and the face resolves it to a KNOB — the moog962 defect, where a
  //     dial cannot reliably land on two values, so the control is INERT in
  //     practice. Now `discrete`, and classified LATCHING in
  //     `ACKNOWLEDGED_LATCHING` from that same read site: a LEVEL compared every
  //     frame, and a momentary render would un-tile the frame on release.
  //
  // ⚠ BOTH ARE PIXEL-NEUTRAL BY CONSTRUCTION — every value the card or a CV
  // could already write was rounded/thresholded by the shader to the same
  // result, so no baseline moves. What changes is what the CONTROL can express.
  //
  // ⚠ TWO OF THE FIVE CONTROLS ARE INERT AT SPAWN, for DIFFERENT reasons, which
  // is the rank argument rather than trivia: `rotate` is invisible because the
  // default `shape` is a CIRCLE (rotationally symmetric), and `tileN` is
  // invisible because `tile` defaults off and the shader collapses the grid to
  // `n = 1.0`, never reading the uniform. Symmetry versus a gate.
  //
  // SCREEN OFF keeps the watch mark, and on a SOURCE that is the sharpest form
  // of the argument: SHAPES has no input, so it is the ORIGIN of everything
  // downstream — a lapsed mark would not stall a preview, it would MUTE the
  // generator every consumer samples.
  'shapes',

  // ── CUT A · BATCH 2 (2026-08-23) ──────────────────────────────────────────
  //
  // Two faces, and the batch is TWO rather than four because the re-derivation
  // moved two of its four assigned modules OUT of the plain set. Both
  // reclassifications are recorded in
  // `evidence/archive/2026/2026-08-23-cut-a-batch2-derivation.md` with the read
  // sites; the short form is that `samsloop`'s
  // recording switches are `node.data` and not params, and `joystick` could
  // not paint a lane tile with the pad-only shape it was then assumed to need.
  // (⚠ RESOLVED 2026-09-01: the owner's two-ordinary-cells fallback ranks the
  // axes as plain knob cells and joystick is promoted — see its own entry at
  // the end of this set. The refusal itself still stands, on the SHAPE.)

  // SHAPEDRAMPS — a sync-locked parametric ramp generator, and the FIRST module
  // in this programme to gain a picture rather than carry one forward.
  //
  // ⚠ IT HAD NO PREVIEW TO PORT. Every other video face's `fullViewBody` ports
  // a canvas the module already owned; this one had eight faders and two
  // section labels, and the exemption roster listed it among the surfaces
  // "confirmed 0 canvases each". So the SCREEN switch is an ADDITION, and
  // the promotion is the first time a player can see what this module emits
  // without patching it into an OUTPUT first.
  //
  // ⚠ EIGHT FADER-DRAWN PARAMS AND NO `paramCells`, WHICH IS THE DELIBERATE
  // CHOICE AND NOT THE LAZY ONE. Every control on the card is a `NeonFader`, so
  // "declare the primitive the card established" read literally would declare
  // `fader` eight times. `shell-control-kind.ts` records the measurement that
  // says otherwise: TWENTY-THREE faced modules rank ONE HUNDRED AND TWENTY-ONE
  // fader-drawn params as knobs, `noise` is the only declarer, and converting
  // them is a LOOK RULING WITH REAL COST that is WITH THE OWNER. Declaring it
  // here would also halve this face's lane plate (`LANE_CELL_H.fader` 96 px
  // against a 42 px row), spending the whole budget the ranking is built
  // around. This face follows the twenty-three and says so on the def.
  //
  // ⚠ H/V SHAPE ARE NOT SELECTORS. They read like four-position switches —
  // linear / triangle / soft-fold / radial — and the shader blends LINEARLY
  // between adjacent shapes, so those are landmarks on a continuous morph. No
  // `options` roster: naming them would tell the player the in-between values
  // are unreachable when they are the entire point.
  //
  // SCREEN OFF keeps the watch mark, and this is the widest-tap form of that
  // argument in the fleet: six outputs, four of them drawn from `vUv` with no
  // input at all, AND THE PREVIEW SHOWS ONLY `h_out` — five of the six are
  // invisible on the very surface whose switch would mute them. The two
  // identity ramps (`h_lin`/`v_lin`) are invariant to every knob and CV, so if
  // they went dark nothing on the faceplate would move to say why.
  //
  // ZERO ATTEST: `face` and `docs` are hash-transparent and no `params` field
  // is touched — no options, no landmarks, no curve, no default.
  'shapedramps',

  // DOCKSCOPE — a single-channel time-domain scope, and the face that had to
  // REFUSE the glyph its own inventory note recommended.
  //
  // ⚠ THE `scope` GLYPH WOULD HAVE PAINTED A FAKE TRACE. The Cut A note reads
  // "the trace IS the `scope` glyph (analogVco is the precedent)". It is not:
  // `glyphBinding` resolves any glyph plus a PRIMARY AUDIO OUTPUT to
  // `live-audio`, and dockscope declares `outputs: []` — it is a terminal
  // monitor. With no audio output the binding falls to `{ kind: 'static' }`,
  // the deterministic placeholder trace. `glyph: 'scope'` would have compiled,
  // passed `VALID_GLYPHS`, and shipped a picture that is not this module's
  // signal — a green gate certifying a dead display. analogVco reaches the live
  // branch only because it declares audio outputs.
  //
  // So the trace comes through `fullViewBody` instead, where the body can read
  // the engine handle's own `read('snapshot')` key — the only seam that
  // actually reaches these samples. `dockscope-draw.ts` was already a pure
  // function of (samples, sampleRate, params), so the body is a thin canvas
  // host over the drawing the card has always used, and the two surfaces cannot
  // disagree about what the trace looks like.
  //
  // ⚠ THE TRACE IS THE WIDTH-EARNER, and it is one of the named ones — "a live
  // picture, a scope trace" is the ruling's own example. This face claims width
  // for the display and nothing else.
  //
  // ⚠ `range` IS LATCHING, classified at the READ SITE: `dockscope-draw.ts`
  // compares `params.range >= 0.5` on EVERY FRAME to pick the volts-per-division
  // ceiling. There is no edge detector anywhere in the chain, so it is a level,
  // not a trigger — `ACKNOWLEDGED_LATCHING`, never `face.momentary`.
  //
  // `range` gains an `options` roster so the two states are named AUDIO and CV.
  // Unnamed, a 2-state toggle announces pressed/unpressed — enable-and-absence
  // semantics — while the display is showing two MODES with different
  // volts-per-division. The names are PROMOTED, not invented: they are the
  // strings the card's own button has always painted, and the read site already
  // labels the trace `±1.0` / `±5V` from the same branch.
  //
  // ⚠ AND IT COSTS NO ATTEST, WHICH IS NOT THE OBVIOUS ANSWER. A new `options`
  // roster is a `params` change, and "params is in the WebGL content basis" is
  // the rule every recent face entry cites — `graphicEq` below pays exactly that
  // cost for exactly this kind of roster. It does not apply here, and the
  // difference is the DOMAIN rather than the field: `webgl-attest-lib.ts`
  // auto-sweeps `packages/web/src/lib/video/**` plus exactly TWO named audio
  // files (`cube.ts`, `wavesculpt.ts`). `dockscope.ts` is an AUDIO def and
  // neither of those, so it is not in the basis at all. Measured, not reasoned:
  // `task webgl:attest:check` reports the hash unchanged with a matching
  // attestation already on disk.
  'dockscope',
  // ── GRAPHIC EQ — the meter, and the LAST of the five MONITOR cards ────────
  //
  // Five controls. Two of them carry a NEW `options` roster and that is where
  // the attest cost comes from — `params` is in the WebGL content basis while
  // `face`, `paramCells` and `docs` are stripped from it.
  //
  // ⚠ THE ROSTERS ARE REQUIRED, NOT DECORATIVE, and the reason is not the same
  // as posterbox/tiler's. Those two had a roster already and the question was
  // which PRIMITIVE to draw it on. Here the params are bare `discrete` 0..1,
  // which the shell resolves as an unlabelled TOGGLE with no declaration at
  // all — and that resolution is wrong in a way worse than missing. Neither
  // param is an ON/OFF: `style` picks BARS *or* BOXES, `display` picks MONO *or*
  // STEREO. Two named alternatives with no "off" between them. An undeclared
  // toggle renders pressed/unpressed and announces that a FEATURE is being
  // enabled and that one of the two looks is its ABSENCE. The labels are
  // PROMOTED, not invented — they are the words the def's own `docs.controls`
  // already uses.
  //
  // ⚠ `hue` IS A CORRECTION, NOT PARITY, and the only place this face
  // deliberately departs from its card. The card draws hue as a NeonFader, but
  // the param is a continuous 0..1 ANGLE THAT WRAPS: 0 and 1 are the SAME
  // colour. On a linear throw those sit at opposite extremes of the control
  // while being the identical result, so the one crossing a player most wants
  // is the one the fader cannot make. The conic ring has no end stops.
  //
  // ⚠ SCREEN OFF KEEPS THE WATCH MARK FOR AN ACCUMULATOR REASON, which makes
  // this the odd one out among the MONITOR five. ruttetra / monoglitch /
  // reshaper all argue they have NO accumulator, so only the OUTPUT is at
  // stake. That is FALSE here and was checked in the def rather than assumed:
  // `peakL[]`/`peakR[]` are per-band peak-hold state advanced once per draw by
  // `decayPeak(prev, current, params.peak)`, and both AnalyserNodes carry
  // `smoothingTimeConstant = 0.7`. A lapsed mark does not pause a picture that
  // resumes identically — it freezes the caps, staleness the smoothing history,
  // and the returning frame asserts peaks belonging to whenever the mark
  // expired. The OUTPUT argument holds on top of that, and more pointedly for a
  // chainable `output`-category module whose whole point is feeding downstream.
  'graphicEq',
  // ── BATCH 24 — CUT A, batch 1: the four plain video faces ─────────────────
  //
  // "Plain" is a measured claim, not a vibe: each of the four needs only cells
  // that already ship, and none needed a registered panel, a tab rail or a
  // snowflake accommodation. All four are six params in ONE band.
  //
  // CHROMA — the single-input COLOUR GRADE (NOT a keyer; the name is historical
  // and `chromakey` below took that job). `tintMix` ranks ABOVE the three tint
  // channels because it DEFAULTS TO 0 and gates them: reach a channel first and
  // nothing happens. Its `hue` param is `-180..180` DEGREES, so it is emphatically
  // NOT the `hue` CELL, which is the conic ring for a continuous `0..1` angle.
  'chroma',
  // CHROMAKEY — the two-input COMPOSITOR. Its key colour ranks LAST precisely
  // because it is already correct at spawn: `keyR/keyG/keyB` default to pure
  // green, the colour the module exists to key, so the common session never
  // touches them. SCREEN OFF keeping the watch mark matters more here than
  // anywhere else in the batch — this node is the pull root for TWO upstream
  // chains (`fg` and `bg`), so a lapsed mark idles both branches of the composite.
  'chromakey',
  // FEEDBACK — the video-feedback LOOP, and the batch's ACCUMULATOR case. It
  // re-samples its OWN previous output from a ping-pong framebuffer, so the pull
  // is not merely how the picture stays fresh, it is how the trail EXISTS: a
  // lapsed watch mark would decay the accumulated image out of the patch and
  // SCREEN would become a history eraser. Do not copy its three batch-mates'
  // "it would resume identically" argument onto it.
  'feedback',
  // MANDLEBLOT — the Mandelbrot EXPLORER. Two things separate it from the other
  // three. It is TIME-ANIMATED (`uTime * 0.1 * uColorCycle` drives the hue and
  // `color_cycle` ships at 1, so the palette cycles at rest — the VRT clock pin
  // is load-bearing here, not a formality). And its promotion DELETES a real
  // derived readout: the card painted the live magnification, which the resting
  // faceplate may not. That finding — knob position is a LOG map onto roughly
  // 1x..1e6x, not a linear one — now lives in `docs.controls.zoom` and on the
  // control's `aria-valuetext`.
  'mandleblot',

  // ── CAMERA — the FIRST card-owned-source promotion ────────────────────────
  //
  // ⚠ EVERY OTHER MEMBER OF `DOM_SOURCE_LANE_TYPES` IS STILL UNFACED, and that
  // was not neglect: on those modules the card is not a skin over params, it is
  // where the SOURCE lives. cameraInput is the first one out, so it is the first
  // to exercise `<HeadlessSourceHost>` on a promoted module for real — the lane
  // paints this face while the REAL card runs off-screen, keeping getUserMedia,
  // the MediaStream and the permission machine alive. The `<video>` is
  // node-owned, so the swap re-parents it rather than tearing it down.
  //
  // ⚠ AND KEEPING THE SOURCE ALIVE IS NOT THE SAME AS KEEPING THE MODULE
  // USABLE, which is the distinction this promotion turns on. An off-screen host
  // is `pointer-events: none`, so the card's "Request access" — the only route
  // to getUserMedia for a visitor this origin has not granted before — and its
  // recovery text are unclickable in the default shell. Promoting without
  // answering that would have shipped a first-run dead end behind a green gate
  // set, because every existing gate reads the SOURCE. The affordances were
  // rebuilt first (`$lib/ui/media/camera-status-registry` + the extension body),
  // and the promotion followed.
  //
  // ⚠ ZERO ATTEST AND ZERO CONTRACT: `params` is untouched. Device selection is
  // `node.data.deviceId`, enumerated at runtime — it CANNOT be an `options`
  // roster, because a roster is a fixed set known at authoring time and this one
  // differs per machine. That is also why the picker lives in the extension
  // body rather than in a face cell.
  //
  // ⚠ NONE OF ITS THREE TWO-STATE PARAMS NEEDS A LATCHING CLASSIFICATION, which
  // is worth recording because every other faced two-state param did:
  // `looksLikeSwitch` is `looksLikeToggle(p) && p.defaultValue === 0`, and
  // `enabled` / `mirror` / `fillMode` all default to **1**. A camera arrives on,
  // mirrored and filling.
  //
  // SCREEN OFF keeps the watch mark, and this is the widest case in the fleet:
  // CAMERA has no video input, so it is the ORIGIN of everything downstream — a
  // lapsed mark would turn a preview control into a MUTE for every consumer.
  'cameraInput',

  // ── LUSH GARDEN (2026-08-23) ──────────────────────────────────────────────
  //
  // A generative botanical garden, and the promotion is a STRICT GAIN at every
  // lane tier: today its tile is a ModuleShellPlaceholder with no picture at all,
  // and `hasVideoSurface` gives the faced tile a live one.
  //
  // ⚠ THE PROMOTION IS ALSO A P1 FIX. With no PUSH_CARD_CONTROLS override and no
  // face, the module fell to Push 2's GENERIC tier, which skips only params that
  // are momentary/non-turnable/declared `noUserControl` — and this def declared
  // none. All SEVEN params got an encoder, including three synthetic ones, and
  // turning `cv_grow` latches gated mode PERMANENTLY (the RATE knob dies with no
  // badge, because the badge reads gate edges and an encoder produces none). The
  // face moves it to the FACE tier at four controls, and the `noUserControl`
  // block declared alongside it is what makes the other three unreachable.
  //
  // ⚠ Its rank is driven by ONE fact: the output ACCUMULATES. `rate` is the only
  // control over the generator; the other three are a camera over a scene that
  // already exists. That argument would be wrong for a filter, where rank 1 is a
  // level.
  'lushgarden',

  // ── PONG (2026-08-23) ─────────────────────────────────────────────────────
  //
  // ⚠ THE PROMOTION IS THE FIX. Today the lane tile is a ModuleShellPlaceholder
  // — no court, no score, no faders — WHILE THE GAME RUNS on the shared
  // scheduler clock and pulses its score gates into whatever is patched. No
  // pong e2e exercised the lane tile, so nothing in the suite had ever seen it.
  //
  // ⚠ THE COURT MOVES TO THE DOCK BODY AND NOWHERE ELSE. `drawPong` is a pure
  // function the pre-promotion surface called, and promotion stops that surface
  // rendering. And the lane STILL gets no picture — pong is domain audio so
  // there is no VideoTileThumb, and both outputs are 'gate' so every glyph
  // literal except 'none' reddens the dead-glyph clause. That is a platform gap
  // affecting five modules, not a choice made here.
  'pong',

  // ── CUT B (2026-08-23) — the "screen-panel" cut, which wanted no panels ────
  //
  // SPECTROGRAPH — the cheapest face in the fleet, and the one that had to
  // CREATE a param to keep an affordance.
  //
  // ⚠ THE CUT PRESCRIBED A REGISTERED PANEL FOR ITS SCREEN. It is a BODY, and
  // the discriminator is mechanical rather than aesthetic — stated on `wavecel`
  // in `shell-cells.ts`: a PANEL is right when the picture is DERIVED from
  // params and `node.data` with no analyser, a BODY when the surface carries a
  // per-frame ENGINE READ. Every column of this sonogram comes from
  // `analyser.getFloatFrequencyData`, and the 256-column scroll buffer lives in
  // the module's FACTORY CLOSURE reachable only through `drawFrame`. There is
  // nothing on the node for a panel to derive.
  //
  // ⚠ THE `view` PARAM IS NEW, AND CREATING IT IS THE POINT. COLOR/B-W was
  // `let viewBw = $state(false)` — component state, which promotion DELETES
  // along with the card. Functional parity is not negotiable, so the switch
  // moved onto the contract. It is display-only (both video outputs always
  // render both colormaps; this picks which port a PREVIEW pulls), so no
  // downstream consumer can observe it and not one rendered frame changes.
  // It carries an `options` roster for the dockscope reason: unnamed, a 2-state
  // toggle announces pressed/unpressed while what this picks is one of two
  // COLORMAPS, neither of which is the other's "off".
  //
  // ⚠ `glyph: 'none'` IS FORCED TWICE OVER, which is unusual and worth stating.
  // No LIVE glyph: `glyphBinding` needs a primary AUDIO output and both of this
  // module's outputs are `mono-video`, so any literal resolves `static` — the
  // dead-glyph clause refuses it. And no PICTURE glyph either: `hasVideoSurface`
  // is `domain === 'video'` and this def is `domain: 'audio'` despite emitting
  // video. So its LANE tile paints two ranked cells and nothing else, and the
  // sonogram is a DOCK surface by construction — the only face in the programme
  // whose module emits video and whose tile shows none.
  //
  // ⚠ DETERMINISM IS FREE. `__spectrographVrtFreeze` is read INSIDE the module,
  // not in the card, so the body inherits the frozen fill without mirroring a
  // global — the opposite of dockscope, where the seed lived in the card and
  // had to be duplicated or the face would have been unbaselinable.
  //
  // ZERO ATTEST despite adding a param: `webgl-attest-lib.ts` admits
  // `lib/video/**`, any `lib/ui/modules/*.svelte` that greps as creating a real
  // WebGL context, and exactly two audio defs (`cube.ts`, `wavesculpt.ts`).
  // This def is none of those, and both surfaces are Canvas2D.
  'spectrograph',
  // FRAMETABLE (2026-08-23) — the first of the two ONE-SHOT INGEST modules #2154
  // reclassified out of `needs-media-controller`, and the entry whose interest is
  // that it was never actually blocked.
  //
  // ⚠ IT SAT ON THE BLOCKED LIST FOR A PREDICATE THAT WAS ABOUT THE WRONG FILE.
  // `DOM_SOURCE_LANE_TYPES` decided which modules need an off-screen
  // `HeadlessSourceHost` mount, and its membership came from ONE question: does
  // the card's subtree call `attachExternalSource(`? FRAMETABLE does — but it
  // does not RETAIN what it is handed. The element goes into a `pendingAtlas`
  // STAGING slot and the next `draw()` detiles it into GL and sets
  // `pendingAtlas = null`. It is a FILE IMPORT, not a source; the live picture
  // comes from the `video_in` CABLE, which no card mount affects. So the module
  // needed no media lifecycle and this face costs no platform work.
  //
  // FIVE THINGS THIS PROMOTION HAD TO BUILD OR FIX, none of them cosmetic:
  //
  //  1. FOUR SWITCHES SAID `curve: 'linear'` while being read as `>= 0.5`
  //     two-state levels and drawn as BUTTONS on the card. `looksLikeToggle` is
  //     `curve === 'discrete' && min === 0 && max === 1`, so the faceplate would
  //     have painted each as a rotary over a continuum, and `face.momentary`
  //     could not have been declared on `chaos` or `saveTrig` at all.
  //  2. `mode` HAD NO `options` ROSTER — the moog962 trap. SMOOTH / MORPH /
  //     CHAOS existed only in `FrametableCard.svelte`'s `MODES` array, so
  //     promotion would have deleted the names and left a 0..2 dial. The roster
  //     is a PROMOTION of shipped strings, never an invention.
  //  3. THE `.frametable.png` FILE WORKFLOW lived entirely on the card, and the
  //     def's own `explanation` advertises it at length. Both halves are now
  //     shell cells over one shared action module.
  //  4. THE RE-HYDRATE WAS ATTACHED TO A VIEW. A `$effect` on the card restored
  //     a saved table into the ring after a reload; promotion stops the card
  //     rendering, so the table would have been silently gone. It moved into the
  //     FACTORY, whose lifetime is the node's (#1531).
  //  5. NO SCREEN SWITCH COULD EXIST. The card draws a 176x92 `video_out`
  //     preview and promotion deletes it; the `fullViewBody` extension is the
  //     only route to both the picture and the #1928 toggle.
  //
  // ⚠ THIS FACE COSTS A REAL-GPU RE-ATTEST, and items 1 and 2 are why. `params`
  // is real code to `attest-code-basis.ts` — only `docs`, `controlFamilies`,
  // `face` and `noUserControl` are stripped — and this def is in the WebGL basis
  // (`resolveWebglBasis` sweeps `lib/video/`). Item 4 touches the factory, which
  // is in the hash for the ordinary reason. Paid ONCE, in one PR, because the
  // face itself is hash-transparent. `tempest` and `fader` made the same trade
  // in batch 22 G2b.
  'frametable',
  // VIDEOCUBE (2026-08-23) — the second of the two ONE-SHOT INGEST modules #2154
  // reclassified, and the entry that is the OWNER'S CONTROL-HEAVY TABBED CASE
  // (ruling 2026-08-18) on the stated test rather than by assertion: THIRTY
  // params across six different KINDS of control — three 2-D pads, five named
  // rosters, three switches, sixteen dials and six ingest cells — plus EIGHT
  // outputs, one of them audio. Seven honest pages, and the rail engages at
  // `DOCK_TAB_MIN_BANDS` on its own: no `face.tabbed` opt-in, and none needed.
  // ⚠ Nothing was padded to reach seven; the honest grouping landed there, which
  // is the only way the ruling permits a rail.
  //
  // It repeats FRAMETABLE's findings, which is the point of doing the pair
  // together — the same defects were present, in the same shapes, and neither
  // was visible until a faceplate resolved a primitive from a declaration:
  //
  //  1. `freeze` and `live` declared `curve: 'linear'` while being read as
  //     `>= 0.5` two-state levels and drawn as BUTTONS by the card.
  //  2. FIVE discrete params had NO `options` roster — `wrap`, `material`,
  //     `reader_mode`, `slice_view`, `hue_mode`. Every name lived only in
  //     `VideocubeCard.svelte`'s `MODES` / `SLICE_VIEWS` arrays and its own
  //     button captions, so promotion would have left five anonymous dials.
  //  3. The SIX per-slot INGEST controls were card-only, and they decide the
  //     entire CONTENT of the solid. A faceplate without them is thirty knobs
  //     over a cube whose three surfaces cannot be chosen.
  //  4. The card's THREE pictures — the ray-march, the SLICE cross-section and
  //     the derived WAVE — are deleted by promotion, and the last of those is
  //     the only place this module's SOUND is visible at all.
  //
  // ⚠ AND ONE FINDING THAT IS ITS OWN, not a repeat: `screen_on`. The def
  // already shipped a param captioned `screen`, and it is very nearly the
  // OPPOSITE of the 2026-08-18 SCREEN switch — it skips the RAY-MARCH ITSELF,
  // where the ruling's switch stops the BLIT and keeps the engine running. Both
  // now ship, because both are real, but the param is relabelled `ray-march` so
  // one faceplate does not carry two differently-behaved controls under one
  // word. Only the LABEL moved; the id, range, default and semantics did not,
  // and `label` is not projected into contract-lock.
  //
  // ⚠ THIS FACE COSTS A REAL-GPU RE-ATTEST, for FRAMETABLE's reason: `params` is
  // real code to `attest-code-basis.ts` and this def is in the WebGL basis, so
  // the five rosters, the two `curve` corrections and the one label all move
  // `computeWebglHash`. Unlike frametable the FACTORY is untouched — VIDEOCUBE's
  // slot loads are session-only, so there is no re-hydrate to move.
  'videocube',
  // SCOPE (2026-08-23) — the rack's PROBE, and the face whose central decision
  // is a glyph REFUSAL that no gate would have made for it.
  //
  // ⚠ IT IS THE INVERSE OF DOCKSCOPE'S REFUSAL, AND THAT IS THE ENTRY. Read the
  // dockscope entry above first: it declares `outputs: []`, so
  // `primaryAudioOutPortId` returns null, every glyph literal falls to
  // `{kind:'static'}`, and the unconditional dead-glyph clause catches it. That
  // refusal is MECHANICAL — the platform makes it for you and an author who
  // never thought about it still ships the right thing.
  //
  // SCOPE HAS NO SUCH PROTECTION. `scope.ts` declares `ch1_out` and `ch2_out`
  // as `type: 'audio'`, so `primaryAudioOutPortId(scopeDef)` returns
  // `'ch1_out'` and `glyphBinding` short-circuits to `{ kind: 'live-audio',
  // portId: 'ch1_out' }`. That binding is LIVE. The dead-glyph clause is green.
  // `VALID_GLYPHS` is satisfied. NOTHING ANYWHERE REDDENS.
  //
  // And the picture would be wrong in the one way that matters most here.
  // `ch1_out` IS `gain1`: the factory creates it, connects it to `analyser1`,
  // publishes it, and NOTHING ever writes `gain1.gain` — `setParam` writes the
  // nine CV shadows instead. So `ch1_out` is bit-exactly the module's CH1
  // INPUT, and a `live-audio` glyph on it paints a raw 2048-sample analyser
  // dump invariant to `timeMs`, to `ch1Scale`/`ch1Offset`/`ch1Range`, to
  // `mode`, to `intensity`, and to `ch2*` entirely. EVERY ONE OF THIS MODULE'S
  // NINE CONTROLS.
  //
  // ⚠ THE `rasterize` NOTE ALREADY NAMED THIS CLASS — "resolves LIVE AND IS
  // STILL BLIND, which no gate looks for" — and it is worse on scope for a
  // reason specific to what the module IS. On a raster module a passthrough
  // waveform is merely uninformative; nobody expects that tile to be a trace.
  // ON A SCOPE, A WAVEFORM TRACE IS EXACTLY WHAT A PLAYER WILL BELIEVE IS THE
  // SCOPE'S TRACE. It would not fail to inform, it would MISINFORM. So the face
  // declares `glyph: 'none'` — not because nothing fits, but because the thing
  // that fits is FALSE — and `scope-face-model.test.ts` asserts the mechanism
  // as a PERMANENT NEGATIVE LEG, because the argument's whole premise is that
  // no gate records it.
  //
  // ⚠ AND THE #2160 WIDENING IS NOT THE ESCAPE HATCH. A layout-source
  // `glyph: 'algorithm'` would now resolve live-kind despite the audio outputs,
  // and it was evaluated and refused on measurement: `ShellExtensionGlyphProps`
  // is `{ num, numbers?, testid? }` with no `nodeId`, and `ModuleShell`
  // hardcodes `topologyValue` to 0 — so every instance of scope would draw a
  // BYTE-IDENTICAL SVG that cannot vary per node or over time, in the tile
  // remainder that the three ranked cells want. The widening removed the
  // refusal; it did not add a data path.
  //
  // THREE `options` ROSTERS, every name PROMOTED. `AUDIO`/`CV` come word for
  // word from `dockscope.range` and from `ScopeCard`'s own button, which is the
  // point of a fleet vocabulary rather than laziness. `SPLIT` is the one new
  // word and it is a CORRECTION: the card paints `⇆` — a glyph that reads as
  // "swap" — while the def's own comment and `scope-draw.ts`'s `drawSplit` have
  // always called it split. The `mode` label moved `XY` → `Mode` in the same
  // edit, because a cell captioned `XY` whose two positions read `SPLIT` and
  // `XY` collides with itself.
  //
  // THE TUNER IS THE ONE OWNER-VISIBLE CALL. `read('pitch')` is an engine seam
  // no other module has and nothing else consumes, and the card carries it as a
  // labelled DOM row of derived values under the picture — structurally the
  // HERO READOUT STRIP deleted fleet-wide on 2026-08-19. It is neither dropped
  // nor hidden: the METER moves INTO the instrument as a graticule strip
  // `drawScope` paints along the screen's bottom edge (the same class of
  // annotation as its existing `±1.0`/`±5V` corner label), and the Hz, cents
  // and confidence move to `aria-label` — speakable, assertable, unpainted.
  //
  // ⚠ ZERO ATTEST, MEASURED RATHER THAN REASONED.
  // `bash scripts/webgl-attest-hash.sh --list | grep -i scope` returns exactly
  // ONE path, `lib/video/toybox-scope-draw.ts` — a DIFFERENT module. `scope.ts`,
  // `scope-draw.ts` and `ScopeCard.svelte` are absent from the basis, because
  // the sweep is `lib/video/**` plus any `ui/modules` `.svelte` that creates a
  // WebGL CONTEXT plus two named audio defs (`cube.ts`, `wavesculpt.ts`). So
  // the three rosters — which would cost a GPU re-attest on `wavesculpt` — are
  // free here. ⚠ Basis rule (2) is derived from CONTENT, so a body written
  // against a WebGL context would enter the basis automatically and make every
  // future edit to it cost a re-attest. `ScopeScreenBody.svelte` is 2D, and
  // `drawScope` is a `CanvasRenderingContext2D` function, so there is no reason
  // to reach for GL and a measured reason not to.
  //
  // ⚠ THE CARD DEBT IS PAID IN THE SAME PR, and NOT by promotion.
  // `ScopeCard.svelte`'s XY toggle was a bare proxy assignment — not undoable,
  // not origin-tagged — beside a range toggle three lines down that was both.
  // #2025 argued a face pays that by construction; `raw-write-ledger.ts`
  // refutes it by name: a face does not pay another file's recorded debt —
  // editing that file does. Both happened in one diff.
  'scope',

  // ── TIMELORDE (2026-08-23) ────────────────────────────────────────────────
  //
  // The rack's SINGLETON master clock — `maxInstances: 1`, `undeletable`, and a
  // rack that opens without one gets one dropped in. So the verb a player
  // performs here is not "set a tempo", it is DECIDE WHETHER THE RACK IS MOVING,
  // and when it is not, FIND OUT WHICH OF TWO INDISTINGUISHABLE REASONS IS WHY.
  //
  // ⚠ THE PROMOTION IS A STRICT GAIN AT THE LANE. timelorde is un-migrated
  // today, so its lane tile is a `ModuleShellPlaceholder`: the owl, the
  // transport, TAP and all three knobs are ALREADY absent there. A face is the
  // first time any of it reaches a lane tile at all.
  //
  // ⚠ AND THE DEBT RUNS THE OTHER WAY, AT THE DOCK, WHERE FIVE AFFORDANCES LIVE
  // ONLY ON THE CARD. Each has a route, and two of them are the interesting
  // ones:
  //  1. The 220×220 DISPLAY (the owl painting, or the live `video_in` monitor)
  //     → the `fullViewBody` extension, which BLITS `video_out`'s own drawFrame
  //     rather than re-rendering the owl. One renderer, two surfaces.
  //  2. TAP TEMPO → a `ShellActionCell` with the first PARAM probe and the first
  //     MULTI-PRESS probe in the tree. Both fields were added for it, because a
  //     one-press probe on a control that delivers nothing until the second
  //     press is the sixstrum defect with a green tick.
  //  3. The RUN button's SELF-HIDING under an external transport is LOST — and
  //     that is a GAIN. The card hid it so it could not fight a MIDICLOCK, which
  //     is exactly the case where a hardware stop leaves the rack silent and the
  //     card said nothing. A faceplate has no conditional cell, so the toggle is
  //     always present; the write was always idempotent.
  //  4. TAP's `disabled={hasExternalClock}` is a genuine DEBIT: `ShellActionCell`
  //     has no `disabled` predicate, so the face paints an always-enabled TAP
  //     that is a no-op under an external clock. Behaviour unchanged, affordance
  //     SIGNAL lost; it survives in the accessible name and nowhere else.
  //  5. The TRANSPORT STRIP and the FOOTER are deleted by the resting-text
  //     ruling. What the strip published that no single control can — WHICH of
  //     STOP and MUTE is silencing your rack — is why both params now carry
  //     `options` rosters: an option NAME is the one resting text the ruling
  //     permits, and `STOPPED` beside `MUTED` is the whole answer. ⚠ The finding
  //     that genuinely lapses is named in timelorde-face-model.test.ts.
  //
  // ⚠ `glyph: 'none'` IS FORCED. Audio domain ⇒ no VideoTileThumb; thirteen
  // `gate` outs and one `video` out ⇒ no `primaryAudioOutPortId` ⇒ every glyph
  // literal but 'none' reddens the dead-glyph clause. Same five-module platform
  // gap pong's entry names.
  //
  // ⚠ ZERO ATTEST. `webgl-attest-hash.sh --list` contains no timelorde file
  // (audio registry; the card is 2D-context only), verified rather than assumed
  // — and the `fullViewBody` must STAY 2D for that to remain true.
  'timelorde',

  // ── LOOPBACK (2026-08-23) — the LAST `blocked` disposition in the inventory ─
  //
  // The browser VIEWPORT as a video source: `getDisplayMedia` captures this tab,
  // a crop step windows it down to the canvas pane, and OUT carries "what I
  // see". Two params — `crop` and `gain` — so the FACE is small. Everything
  // interesting is in what could not be a face cell.
  //
  // ⚠ IT WAS DISPOSITIONED `blocked` ON `needs-media-controller`, AND THE HALF
  // THAT MATTERED HAD ALREADY SHIPPED. The `<video>` and the getDisplayMedia
  // MediaStream have been NODE-owned since #1583 (`node-media-registry`); the
  // card adopts a lease and its `onDestroy` releases the lease ONLY — no
  // `stopStream`, no detach — precisely so a collapse cannot end a capture that
  // needs a fresh user gesture to restart. What was still card-driven was
  // narrower than the blocker's headline: the ACQUISITION GESTURE and the
  // per-frame CROP PUMP. Both are addressed here, and the blocker's own probe
  // is UNMOVED by that — see the inventory entry.
  //
  // ⚠ THE ACQUIRE CASE IS STRICTLY HARDER THAN CAMERA'S, which is the one thing
  // a reader should not carry over by analogy. cameraInput's card auto-acquires
  // when `enumerateDevices()` already returns real labels, so its faceplate
  // button is "the route for a FIRST-TIME visitor". `getDisplayMedia` has no
  // already-granted state at all: every capture, for every user, forever, needs
  // a fresh gesture and a fresh trip through the browser's picker. So the
  // extension body is not a first-run convenience here — it is the only way a
  // promoted LOOPBACK can ever be started, and a promotion without it would
  // have shipped a module that cannot run, behind a fully green gate set that
  // reads only the SOURCE.
  //
  // ⚠ STOP IS AN ACTION AND CANNOT BE MADE A PARAM, which is the second thing
  // that does not transfer from CAMERA. CAMERA gets pause/resume free as an
  // `enabled` toggle cell. LOOPBACK has no such param and must not grow one:
  // `loopback.ts` IS in the WebGL attest basis (`webgl-attest-hash.sh --list`,
  // verified), so a new param costs a real-GPU re-attest window — and a synced
  // param would let one collaborator stop a capture living in someone else's
  // browser. Both gestures therefore ride the command seam,
  // `$lib/ui/media/loopback-status-registry`.
  //
  // ⚠ THE CROP PUMP MOVED OFF THE CARD, and that is a NODE-LIFETIME fix rather
  // than a face concern (#1531). It was a card `$effect`, so a collapse froze
  // `_cropU0.._cropV1` at the last mounted frame while the capture went on
  // running — the stuck-value shape, invisible because the picture stayed live.
  // It now lives in `$lib/ui/media/loopback-crop-pump`, node-keyed and swept
  // from Canvas beside every other node registry.
  //
  // ⚠ ZERO ATTEST, MEASURED NOT ASSUMED. `loopback.ts` is in the basis, so this
  // is the case where the usual "a face is free" reflex is exactly wrong to
  // assume. `params` and `factory` are untouched and `attest-code-basis.ts`
  // strips a def's own top-level `face` and `docs`, so the hash is unmoved:
  // 1c49e951c4836ef4… before and after, checked at both ends of the branch.
  // Everything new lives under `lib/ui/**`, which is not in the basis at all.
  //
  // ⚠ THE CARD'S VRT EXEMPTION STAYS AND THE FACE IS STILL CAPTURED — the same
  // split cameraInput's entry records. A live tab capture defeats deterministic
  // capture of the CARD scene forever; the FACE scenes pin `__loopbackTestFrame`
  // through `simPin`, which uploads a fixed synthetic frame and derives the crop
  // from the PARAM, so they have no getDisplayMedia in them at all.
  'loopback',

  // ── kria ──────────────────────────────────────────────────────────────────
  //
  // THE FIRST FACED SEQUENCER, and the one member of that class the
  // `needs-note-entry-cell` blocker never gated: its steps are CLICKED, not
  // typed.
  //
  // ⚠ THIS PARAGRAPH USED TO NAME SEVEN MODULES THE BLOCKER "STILL BLOCKS", AND
  // THE LIST WAS STALE IN BOTH DIRECTIONS. Five of them — `sequencer`,
  // `drumseqz`, `polyseqz`, `macseq`, `writeseq` — were DELETED in `cef7c16c0`
  // (deprecated by CLIP PLAYER), and the blocker itself is gone: #1509 shipped
  // the typed-entry cell, `cartesian` is faced two entries down, and `midiLane`
  // answers its typed field with a 128-entry roster rather than a text box. A
  // list of names in a comment is the construct that goes quietly wrong — it
  // has no gate — so this one is replaced by the fact rather than re-typed.
  // kria's step
  // roster is a pointer handler on a <button>, so it is buildable today — and
  // it turned out to need NO platform seam at all: no shell extension, no new
  // wired slot, one PF-14 panel plus seven generic cells.
  //
  // ⚠ IT IS ALSO PF-22's FIRST REAL ADOPTER. `curated-face.ts` names kria as
  // one of two modules that "cannot have a faceplate AT ALL" — two params plus
  // one control family is three rankable keys, and a PANEL's first legal rank
  // was seven. PF-22 stopped a dock-only hero picture from consuming a LANE
  // rank, which is what makes the honest ranking (the grid FIRST) expressible.
  //
  // ⚠ THE PROMOTION IS WHAT MAKES THE MANIFEST TRUE. `module-manifest.ts` said
  // this module was "fully usable from the card with a mouse" while ratchet,
  // probability, glide, loop start/length, time division, direction, mute and
  // root were reachable from exactly one place — an attached monome grid over
  // WebSerial — and `scale` was PRINTED as a read-only tag. The face reaches
  // all of them; so, now, does the card.
  //
  // ⚠ ZERO ATTEST. `webgl-attest-hash.sh --list` contains no kria file, and the
  // grid body is deliberately DOM rather than canvas so it stays that way —
  // basis rule (2) is derived from CONTENT, so a WebGL grid would enrol the
  // module and make every later edit cost a real-GPU re-attest window.
  'kria',

  // ── audioOut ──────────────────────────────────────────────────────────────
  //
  // THE RACK'S TERMINAL. One param (`master`), one bespoke body, no lane
  // picture — the narrowest face in its wave and the one with the shortest
  // argument about ranking.
  //
  // ⚠ ITS PROMOTION HAD A PRECONDITION THAT WAS NOT ABOUT IT. One instance of
  // this module is PINNED into every rackspace (`workflow-pins.ts`), and that
  // instance is canvas-hidden: no lane tile, no EXPAND pill, no route to
  // `DockFullView`. Its ONLY surface is the 🎧 topbar panel — and
  // `AudioIoSurface.svelte` never called `dockRailRendersFace`, so promoting
  // this module alone would have given the face to user-ADDED instances and
  // left the instance every user has in every session on the old one. That
  // was fixed first, in its own PR, precisely because it moves a second module
  // (`audioIn`) on a surface everyone sees.
  //
  // ⚠ THE DISPOSITION SAID `bespoke-surface`, AND THE BODY IS WHAT THAT ENTRY
  // WAS ASKING FOR. It read: "a live enumerateDevices roster plus the setSinkId
  // support/error states, which are neither params nor node data and have no
  // cell kind that reads them." True — so the picker went where `cameraInput`'s
  // went, into the faceplate's EXTENSION BODY, which `legacy-fallback.ts`
  // records as "the one slot that can hold a control no `ParamDef` can
  // express". The body carries a TERMINAL STEREO METER beside it: three
  // analyser taps already hang off the node feeding `ctx.destination` and were
  // read by nothing in the UI, so until now the module every patch terminates
  // at could not tell you whether it was clipping.
  //
  // ⚠ AND PROMOTION MOVED A REAL OWNERSHIP BUG, not just a renderer. The card
  // was the sole caller of `setSinkId` and re-applied the saved device from a
  // 100 ms retry loop in its own `onMount`. audioOut is in neither
  // `DOM_SOURCE_LANE_TYPES` nor `CARD_PRODUCER_LANE_TYPES`, so
  // `needsHeadlessSourceMount` is false for it and no headless host would have
  // kept a copy alive: facing the module would have silently stopped the saved
  // output device being restored on load. The apply moved into the audio-out
  // handle, where the engine's own boot is the event the loop was polling for.
  //
  // ⚠ ZERO ATTEST, MEASURED. `webgl-attest-hash.sh --list` (218 files) contains
  // no `audio-out`, `AudioOutCard` or `AudioIoSurface` file, and the meter body
  // is deliberately a 2D canvas so it stays that way — basis rule (2) is
  // derived from CONTENT, so a WebGL body would enrol the module and make every
  // later edit cost a real-GPU re-attest window. There is no reason to use
  // WebGL for two bars.
  //
  // ⚠ NO ART PIN TO MOVE, ALSO MEASURED. `audioOut` sits in `ART_EXCLUDED`
  // ("terminal sink — no audio-family OUTPUT port to capture") and there is no
  // `art/baselines/audio-out/`, so the three property tests under
  // `art/scenarios/audio-out/` are the whole ART surface and they are untouched.
  // Note that the exclusion's reason is the SAME structural fact as the glyph
  // refusal: `outputs: []`.
  'audioOut',
  // WAVESCULPT — the 4-voice 3-D video synth, and the largest param order in
  // the fleet after mixmstrs (79 params + three control families).
  //
  // ⚠ IT NEEDED A PRECURSOR PR, AND THAT IS THE INTERESTING PART. Unusually
  // for a module this size, every mechanism the face wanted already shipped —
  // and one of them, `paramCells: 'color'`, was written FOR this module and
  // names its `red_color`/`grn_color`/`blu_color` in the platform's own type
  // doc. What blocked promotion was that the picture was a WebGL2 renderer
  // welded into a 3 644-line card, and no faceplate body can mount that. The
  // renderer was extracted first into `wavesculpt/WavesculptVizSurface.svelte`
  // (behaviour-neutral, VRT-proved, its own PR) so every surface is a mount of
  // ONE renderer rather than two renderers
  // drifting against one DSP — the shape `cube` already established.
  //
  // ⚠ THE BAND STRUCTURE DEVIATES FROM THE REVIEWED MOCKS, PLATFORM-FORCED.
  // The spec placed each oscillator's wavetable strip inside that oscillator's
  // band. That key form cannot exist: a control-family key is the TEMPLATE
  // `<familyId>-{n}` and resolves to ONE cell standing for ALL instances, so
  // the strips cannot be distributed per-band. They share a WAVETABLES band
  // ranked second instead. The four oscillator bands remain four, which is
  // what engages the tab rail on genuine count with no padding.
  //
  // ⚠ ZERO ATTEST ON THE FACE ITSELF, MEASURED not reasoned: `face`, `docs` and
  // `controlFamilies` are stripped by `attest-code-basis.ts`, and the card left
  // the WebGL basis when the renderer moved out of it — so authoring the face,
  // splitting the families and renaming the card's testids all held the hash at
  // 136a02a3, confirmed by recompute. The `chord_quality` roster, which is a
  // `params` edit and therefore NOT free, deliberately rode the extraction PR
  // so the two hash-moving edits paid ONE GPU run between them instead of two.
  'wavesculpt',
  // ── twotracks ─────────────────────────────────────────────────────────────
  //
  // THE WAVE'S CONTROL-HEAVY MODULE, and the only one whose promotion had to
  // fix the module before it could describe it. Two tape decks in one box:
  // twenty-nine params plus eight non-param affordances, which is why it is
  // also the fleet's second SEVEN-BAND face and reaches the tab rail through
  // the ORDINARY threshold rather than an opt-in.
  //
  // ⚠ PROMOTION REQUIRED A CONTRACT CHANGE, AND THAT IS THE INTERESTING PART.
  // `playhead_a` / `playhead_b` were DECLARED PARAMS THAT NOTHING WROTE AND
  // NOTHING READ — present in the def and in `contract-lock.txt` and nowhere
  // else in the tree. The card never mounted a control for them, so their
  // inertness was invisible; a face is the first surface OBLIGED to rank every
  // param, so completeness would have put two dead cells on the plate. They
  // were DELETED rather than hidden behind `noUserControl`: that hatch means
  // "the engine drives this, a user does not", and nothing drove these at all,
  // so declaring it would have been a green gate certifying a live defect —
  // chosen on purpose, and strictly more work to reverse later than a deletion
  // was now.
  //
  // ⚠ THE SAME NAME WAS DEAD TWICE, which is how it hid. `TwoTracksData` also
  // carried `playhead_a` / `playhead_b` fields, so a reader grepping the name
  // found a plausible-looking data key and moved on — but the message handler
  // routes the playhead to a module-scope volatile that the UI polls through
  // `engine.read`, and says in its own comment that ONLY transport state and
  // bufLen reach the Y.Doc. Both were deleted. The playhead stays transient on
  // purpose: it moves at frame rate, so a param would put it on the undo stack
  // and in the Y.Doc every frame.
  //
  // ⚠ ZERO ATTEST, MEASURED: `webgl-attest-hash.sh --list` names no twotracks
  // file, so the reel picture had to stay a 2D canvas — the basis is derived
  // from CONTENT, and a WebGL waveform would have enrolled the module and made
  // every later edit cost a GPU re-attest. Zero ART too: there is no
  // `art/baselines/twotracks/`, and the module sits in `ART_BACKLOG`.
  //
  // ⚠ AND THE FACE'S SPARE SURFACE IS UNPROTECTED IN TWO PLACES, both asserted
  // in `twotracks-face-model.test.ts` because no gate can see either: a
  // live-audio glyph literal would be LEGAL here (`out_l` is `type: 'audio'`,
  // so the binding resolves and the dead-glyph clause stays green) and merely
  // uninformative — a stopped reel holding a full take reads FLAT — and the
  // SCREEN switch sits outside the video-screen ruling's population by domain.
  'twotracks',

  // ── PICTUREBOX — the image SLOT BANK, and the promotion that FIXES a defect
  //
  // ONE ranked control (`gain`) and one picture. That is not a thin face, it is
  // the module: picturebox is the fleet's cheap image-on-a-wire, and its idea is
  // the seven-slot bank a clip player selects by PITCH CLASS, not a control
  // surface.
  //
  // ⚠ THE PROMOTION IS A BUG FIX, WHICH IS UNUSUAL FOR A FACE. On the card,
  // slots 2-7 are reachable ONLY through an `oncontextmenu` handler on the card
  // root that toggles a "Load multiple…" overlay. Nothing on the card's visible
  // surface advertises it; the gesture is documented only on the docs site. So
  // the module has been shipping a seven-slot instrument with six slots behind
  // an undiscoverable right-click. The dock body puts the bank on screen
  // permanently and binds no `oncontextmenu` at all, which also hands the node
  // its normal right-click menu back — on the card BOTH fired, which is why the
  // (now retired) `varispeed-panel-layout` spec had to press Escape to dismiss
  // the node menu its own right-click summoned. videovarispeed's wave-4
  // promotion made the same move for the same reason and retired that spec with
  // it: right-click is claimed PER-CONTROL by `ControlContextMenu`, so an
  // affordance whose only opener is a whole-surface `oncontextmenu` has no
  // opener on a faceplate.
  //
  // ⚠ THE INPUT PATH IS THE STOP-2 QUESTION AND IT IS ANSWERED BY THE
  // EXTENSION, NOT BY THE FACE. Eight `<input type="file">` elements live on the
  // card and no `ParamCellKind` mounts one, so a promotion without a
  // `fullViewBody` would leave a picture source that can never be given a
  // picture — the exact refusal the skill records for `samsloop`. The body
  // carries the pickers, the bank, and the SCREEN switch.
  //
  // ⚠ WHAT PROMOTION DOES **NOT** COST HERE, and it is the reason this module
  // was safe to take: the two halves that normally break when a card stops
  // mounting were moved off it long ago (#1720). The texture upload and the
  // ASSET GATE / ASSET PITCH poll both live in `extras-producers.ts` on GRAPH
  // lifetime, so picturebox is absent from `CARD_PRODUCER_LANE_TYPES` — a set
  // that is DERIVED by grepping every card for those seams, not hand-kept. Its
  // absence is therefore a gate-anchored statement that the seam is gone.
  'picturebox',

  // ── matrixMix — THE FIRST META-DOMAIN FACE (bespoke wave 4) ────────────────
  //
  // ⚠ IT IS THE FIRST MEMBER OF THIS SET FROM A DOMAIN THAT COULD NOT HAVE ONE,
  // and that is the interesting part of the entry. Until this PR
  // `MetaModuleDef` declared no `face` field at all, so `svelte-check` refused
  // the property outright and no meta module could be promoted however good its
  // design — while the promotion anchor read `def.face && !STRICT_FACES.has(…)`,
  // permanently `undefined &&` for a meta def, and stayed green about the whole
  // domain. The field beside the hole (`noUserControl`) had been added "so the
  // face lints can read it uniformly across all three registries": the registry
  // was already extended for the face system's benefit and stopped one line
  // short. `module-face-lint.test.ts` now carries the two-direction negative
  // control that keeps the fields from being decorative.
  //
  // ⚠ AND IT NEEDED TWO FIELDS, NOT ONE. A meta def declares `params: []` BY
  // CONSTRUCTION, so every key its `face.order` can hold is a non-param key —
  // and `keyResolves` legitimizes one only via a DECLARED family prefix or a
  // committed `.legend.json`. Without `controlFamilies?` the face could rank
  // NOTHING. The gap was never "matrixMix has no face field"; it was "no meta
  // module can rank any control at all".
  //
  // THE FACE: two ranked `selector` cells (X axis / Y axis) over a roster
  // derived from the live patch, plus a dock-only `fullViewBody` carrying the
  // cross-point grid. No tab rail (two cells is one band against
  // DOCK_TAB_MIN_BANDS=7), no width hatch, `glyph:'none'` (no outputs at all, so
  // any other literal is a dead glyph the lint reddens unconditionally).
  //
  // ⚠ ZERO ATTEST, MEASURED: `webgl-attest-hash.sh --list` names no matrixmix
  // file, nothing under `lib/meta/`, and `meta/module-registry.ts` is NOT in the
  // basis (only `video/module-registry.ts` is). The grid body is a `<table>` and
  // must stay one — basis membership is derived from CONTENT, so a WebGL body
  // would enrol the module automatically. Zero ART: the audio-profile gate
  // enumerates audio-domain ids only and the contract golden records
  // `matrixMix meta domain=meta`, so it never sees this module.
  'matrixMix',

  // ── MIDICLOCK — the transport bridge, and the first BINDER promoted ───────
  //
  // Its job is letting something outside the browser be the boss: MIDI's fixed
  // 24-PPQN tick stream plus Start / Stop / Continue, divided down to a `clock`
  // gate, a `run` level and two one-shots. Patch `clock` into TIMELORDE and the
  // whole rack follows a hardware sequencer.
  //
  // ⚠ THE PROMOTION FIXES THE MODULE'S WORST PRACTICAL DEFECT, which is not a
  // look problem. `connect()` was reachable ONLY from a mounted bespoke
  // surface, and an un-migrated module rendered a lane PLACEHOLDER —
  // so on a module that is completely inert until MIDI access is granted, the
  // grant required first discovering that the dock full view exists. CONNECT is
  // an `action` cell here, and an action cell is not dock-restricted (only
  // `panel` is), so the gesture is on the lane tile.
  //
  // ⚠ AND IT ARRIVES CARRYING THE MODULE'S FIRST PARAM. The clock DIVISION was
  // a `node.data` key on the def's own stated reasoning that it "is a discrete
  // choice … not a continuous AudioParam" — right about AudioParams, wrong
  // about `ParamDef`s, and written before faces existed. As a param it becomes
  // automatable, MIDI-learnable, group-exposable, Push-2-reachable and — the
  // half that is a bug fix — UNDOABLE, since the card's `writeData` was a bare
  // proxy write that never reached the UndoManager.
  //
  // ⚠ THE PINNED INSTANCE IS A NAMED NON-GOAL. `workflow-pins.ts` spawns a
  // canvas-hidden `pinned-midiclock` in every workflow rackspace whose surface
  // is a TOPBAR MENU (`MidiDinSurface.svelte`), not a faceplate — that file has
  // no `DockCardHost`, no `dockRailRendersFace` and no `face` prop to thread.
  // So this face reaches user-added instances only, which is already the
  // shipped state of the product next door: `ClockSurface.svelte` calls itself
  // "TIMELORDE's face for workflow racks" and timelorde IS promoted. Unifying
  // the three topbar surfaces with the faceplate system is real work and does
  // not belong on a module PR; #2173 repaired one of the three.
  'midiclock',

  // ── PTZ CAM — the SECOND binder, and the first face whose module's whole
  //    output leaves the browser ───────────────────────────────────────────────
  //
  // It drives a physical PTZ camera: CV and knobs in, MIDI sysex out to the
  // native PT-PTZ helper on the same machine, which turns them into USB camera
  // control. `outputs: []` — the camera's picture comes back through an ordinary
  // camera input, not through this module.
  //
  // ⚠ IT INHERITS midiclock's PROMOTION ARGUMENT WITH A STRONGER PREMISE. This
  // module is inert TWICE over before its CONNECT gesture: Web MIDI publishes no
  // port until the browser consents, and the helper is what publishes the
  // virtual `PT-PTZ-<CAMERA>` pair at all. Under the default shell an un-migrated
  // module renders a lane PLACEHOLDER, so reaching that gesture meant first
  // discovering the dock full view — on a module that until then is four knobs
  // sending nothing. CONNECT is an `action` cell here and ranks FIRST, so it is
  // on the lane tile within the glyph-less compact cap of 3.
  //
  // ⚠ WHAT PROMOTION DOES NOT TOUCH, and the reason it is safe: the sysex SEND
  // LOOP is in the FACTORY, subscribed to the scheduler clock, and it has always
  // run with no card mounted. Collapsing a pane, closing the dock, or scrolling
  // the lane never stopped the camera before and does not now — and the helper's
  // own ~250 ms velocity watchdog, not any surface, is what halts a moving head
  // when the page dies. There is no producer here for a screen switch to kill,
  // which is why this face has none.
  //
  // ⚠ THE ONE READOUT DELETED IS THE AXIS-MODE LINE, and it is deleted into
  // three lamps rather than into nothing, because it is not decoration: it is
  // the SEMANTICS OF EVERY OTHER CONTROL. An absolute axis reads knob+CV as a
  // position and obeys SLEW; a velocity axis reads the same number as a rate,
  // treats zero as an explicit stop, and ignores SLEW entirely. PAN / TILT /
  // ZOOM lamps light on VELOCITY, with the sentence on `aria-label` — and the
  // block renders only inside `{#if caps}`, so pre-handshake "unknown" is the
  // ABSENCE of the indicator rather than three dark lamps that would be
  // pixel-identical to a bound all-absolute NexiGo P610.
  //
  // ⚠ ZERO GPU ATTEST, and zero risk of acquiring one: `domain: 'audio'`, no
  // canvas anywhere on the surface, and nothing under `lib/video/**` is touched.
  // Basis membership is derived from CONTENT, so the device body must stay DOM —
  // it is a `<select>` and four `StatusLed`s and must not grow a drawing
  // surface. Zero ART: no audio output, so the audio-profile gate never reaches
  // it. The contract DOES move — `controlFamilies` is projected into
  // `serializeModuleContract` as one `family` line — which is a `docs:accept`,
  // not an attest.
  //
  // ⚠ WHAT NO GATE IN THIS TREE CAN SEE, stated rather than implied: no CI
  // runner has a PT-PTZ camera, a running helper, or a granted sysex MIDI
  // origin. Everything past `status().kind === 'idle'` — the roster, the nine
  // status sentences, the caps handshake, the axis lamps — ships on argument
  // plus the unit model tests plus the mocked-port e2e, and the owner's hardware
  // is the only instrument that closes it.
  'ptzcam',

  // ── CHROMA CONSOLE — the THIRD binder, and the DEVICE-MODULE template ─────
  //
  // A control surface for the Hologram Chroma Console guitar pedal: it sends
  // MIDI CC and carries no audio (the pedal's audio is patched through the ES-9
  // by hand, an owner decision). The module calls itself "the first device
  // module", and the shape it establishes — N fixed assignable slots over a
  // named control roster — is what every device module after it will have, so
  // this face is a template rather than a one-off.
  //
  // ⚠ THE PROMOTION'S CENTRAL DECISION IS OWNER-RULED AND SHOULD NOT BE
  // RE-LITIGATED FROM THE TREE ALONE. `deviceSlotParams` mints EIGHT IDENTICAL
  // `0..127 linear` params labelled `slot 1`..`slot 8`, because a ParamDef id is
  // public and permanent (contract-lock, saved patches, peers' Y.Docs, Electra
  // tables, clip-automation targets) while what each slot DRIVES is per-NODE
  // `node.data.assign`. A face cell's caption is `ParamDef.label`: `shellCellFor`
  // takes the module TYPE, and every param arm in ModuleShell passes
  // `label={pd.label}`. So the band can only say `slot 1`..`slot 8`, and the
  // NAMES live on the device body's slot board directly above it — owner
  // decisions 2026-08-31, item 7: "accept two operable surfaces per slot — a
  // generic band knob plus the body's real Segmented", with per-node cell
  // derivation named there as platform work the same ruling declines.
  //
  // ⚠ IT IS NOT A PARITY LOSS, WHICH IS THE THING TO CHECK RATHER THAN ASSUME.
  // Every affordance the module had is on the faceplate: the connect gesture
  // and PUSH ALL are ranked `action` cells (so both reach the LANE TILE, which
  // it never did — the lane painted this module as a placeholder), the eight
  // slot values are knob cells, and the output picker,
  // the channel, the eight assignment selects, the enum slots' `Segmented`, the
  // stale-slot warning and the five pedal commands are the `fullViewBody`. Two
  // readouts are deleted under the 2026-08-17 ruling — the per-slot value and
  // the stale-slot COUNT — and the second is replaced by a per-chip mark that
  // says WHICH slot rather than how many.
  //
  // ⚠ RANK: TWO GESTURES ABOVE EIGHT KNOBS, on this module's own argument. The
  // pedal is `readBack: 'none'`, so PUSH ALL is the only reconciliation that
  // exists in either direction, and neither it nor CONNECT has a second surface;
  // the eight slot VALUES have four (MIDI learn, clip automation, the Electra,
  // the Push 2 card). That would be the wrong ranking on a module whose knobs
  // are its only route to its own state.
  //
  // ⚠ THE RESTING SURFACE STAYS BYTE-STABLE, INHERITED FROM THE CARD AS A
  // REQUIREMENT RATHER THAN A HABIT. `ChromaconsoleCard.svelte`'s header records
  // that its determinism (no counters, no activity blink, no elapsed times, no
  // "last CC sent") is load-bearing for a committed VRT baseline, is what the
  // resting-text ruling independently demands, and is what stops the surface
  // implying it knows what the pedal holds — three unrelated pressures selecting
  // one set of deletions. The face keeps all three: BINDERS §2.1 would permit a
  // non-text activity dot and it is refused here.
  //
  // ⚠ ZERO GPU ATTEST, and the def already argued why: it chose `domain: audio`
  // partly because `video` "would additionally have dragged the module into the
  // WebGL attest basis and forced a GPU re-attest for a module with no pixels in
  // it". No canvas on the body, nothing under `lib/video/**`. Zero ART: no audio
  // output at all, so the audio-profile gate never reaches it. Zero Push 2
  // movement: `PUSH_CARD_CONTROLS` pins all eight slots explicitly and an
  // override REPLACES rather than merges, so a face cannot re-rank that card.
  // The contract DOES move — two `controlFamilies` lines, projected by
  // `serializeModuleContract` — which is a `docs:accept`, not an attest.
  //
  // ⚠ WHAT NO GATE IN THIS TREE CAN SEE: no CI runner has a Chroma Console or a
  // granted MIDI origin. Everything past "a port is selected" — the auto-detect
  // hint match against real hardware names, the channel, the pedal's response to
  // any of it — ships on argument plus the unit models plus the mocked-port e2e,
  // and the owner's hardware is the only instrument that closes it.
  'chromaconsole',

  // ── LAUNCHPAD CONTROL — the SECOND meta-domain face, and the first
  //    promotion that is a DELETION ──────────────────────────────────────────
  //
  // Every other entry in this set was ADDITIVE: author a `face`, add the name,
  // and the lane swaps a placeholder for a faceplate. This module was in
  // `NON_SHELL_LANE_TYPES`, and that set short-circuits `laneRenderKind` two
  // lines BEFORE `migrated` is consulted (`legacy-fallback.ts`) — so adding the
  // name here while the carve-out stood would have promoted a module whose lane
  // still rendered its verbatim card. The carve-out entry is deleted in the
  // same commit, and that deletion IS the promotion.
  //
  // ⚠ THE CARVE-OUT WAS RIGHT TO EXIST, FOR A REASON ITS OWN TEXT DID NOT GIVE,
  // and the distinction is why it can retire now. Its stated reason was "a lane
  // face that is a grid / launcher / mapper, not a ranked-knob skeleton". That
  // is FALSE of this module and has been since the LEFT+RIGHT consolidation:
  // the card is four buttons, a status line and a docs hint — there is no
  // canvas, no pad matrix and no colour legend anywhere in it (the legend moved
  // to `LaunchpadDocs.svelte`). What the entry actually protected was the
  // second half of its sentence — that a PLACEHOLDER tile would be lossy, since
  // `ModuleShellPlaceholder` offers no route to the four gestures. True, and
  // discharged rather than argued away: two of the gestures are ranked cells
  // that reach the lane tile, and the other two are in the extension body.
  // This is cameraInput's shape exactly (its picker clause was true and was
  // ANSWERED by building the surface that carries it).
  //
  // ⚠ THE ALTERNATIVE — keep the carve-out, author a DOCK-ONLY face — was
  // measured and refused. `DockFullView` gates on `migrated` alone, so it
  // works; what it ships is TWO DESIGNS for one module. The lane would keep the
  // 320-340 px pre-promotion surface and its nine-branch status line while the
  // dock painted a compact faceplate with neither, on the same node at the same
  // moment; the tile would keep that native box in a rack of RACKLINE
  // tiles forever (`Canvas.svelte`'s two sizing sites also key off
  // NON_SHELL_LANE_TYPES); and the resting-text ruling — which is about
  // faceplates, and left every other surface alone — would then apply to half a
  // module. #1739's owner ruling on the `m` tray is the same complaint one
  // surface earlier, and its fix was to make the surfaces AGREE.
  //
  // THE FACE: two ranked `action` cells (SINGLE, then PAIR — see the def for
  // why that asymmetry is measured rather than preferred) plus a dock-only
  // `fullViewBody` carrying the three things that cannot be cells: a BIND
  // control whose two presses do opposite things, a four-role segment that
  // exists only in single-unit mode, and the hardware/permission errors. ONE
  // band, no rail, `glyph: 'none'` (no outputs at all, so every other literal
  // is a dead glyph).
  //
  // ⚠ ZERO ATTEST, ZERO ART, ZERO DOCS — all three structural. `lib/meta/**`
  // appears in no clause of the WebGL basis (only `video/module-registry.ts` is
  // in it, not `meta/`); there is no audio path to fingerprint; and
  // `MetaModuleDef` has no `docs` field at all, so `STRICT_DOCS` cannot contain
  // this module however well documented it is — and it is the best-documented
  // module in its cohort, with a hand-authored route page at
  // /docs/modules/launchpadControlLeft. That gap is real and is NOT this PR's
  // to close: `strict-docs.ts` is explicit that whoever adds `docs?` to
  // `MetaModuleDef` must re-point `module-annotate.spec.ts` in the same diff.
  'launchpadControlLeft',
  // moog960 — the System 55 step sequencer, and the FIRST GRID face: 24 step
  // pots in 3 rows × 8 columns, plus a per-row RANGE and a per-column MODE.
  //
  // ⚠ ITS TWO SWITCH FAMILIES WOULD HAVE SHIPPED INERT. `range*` and `mode*`
  // are `0..2 discrete` — three states across a whole dial — which is the
  // moog962 SELECTABILITY TRAP: a drag quantises straight back to where it
  // started, so eleven of this module's controls would have been unusable while
  // every def-reading gate stayed green. Both families now carry an `options`
  // roster so `paramCellKind` derives a segmented cell, and the labels are the
  // hardware's own (×1/×2/×4, NORM/SKIP/STOP) taken from this def's existing
  // `docs`, not invented for the face.
  //
  // SIX bands, deliberately one under `DOCK_TAB_MIN_BANDS = 7`: the three row
  // banks are one idea three times and a player reads them together, so a tab
  // rail would hide two thirds of the sequence at all times. Not padded to
  // reach the rail, per the owner's own instruction about that threshold.
  'moog960',
  // ── synesthesia ───────────────────────────────────────────────────────────
  //
  // THE RACK'S LISTENER — two independent copies of a 4-band analyser, 22
  // params, 4 inputs and FORTY-EIGHT output jacks, the largest output roster on
  // any faced module. Four bands (`input` / `band gain` / `env out` /
  // `cv polarity`), each holding the same stage of BOTH copies with the copies
  // as CLUSTERS, because two copies of one circuit are the "same idea, twice"
  // that a ~14 px sub-header exists for and a ~81 px band each does not.
  //
  // ⚠ THE FOURTH BAND IS A MEASUREMENT, NOT A PREFERENCE. Polarity was first
  // authored INSIDE the `env out` clusters on scope's `ch1Range` argument — it
  // shapes the same two cables DEPTH scales. The dock scene's width assertion
  // falsified the arrangement: content 591 CSS px against a `.faceplate-body` of
  // 686, i.e. 95 px of empty plate on a 40 px ceiling. Ablated in the live DOM
  // one element at a time, hiding the VU wall / the title row / the badge row /
  // `input` / `band gain` moved it NOT AT ALL, hiding `env out` dropped it to
  // 537, and hiding JUST ITS TWO SEGMENTED CELLS dropped it to 537 as well. A
  // segmented cell in a cluster of four knobs was the whole 149 px while drawing
  // 70 each. Splitting it out costs one band and buys back the grey space.
  //
  // ⚠ IT IS THE FIFTH PROMOTED `CARD_PRODUCER_LANE_TYPES` MEMBER, AND THE
  // FIRST WHOSE PRODUCER AND WHOSE PICTURE ARE DIFFERENT THINGS. cube's hero
  // cell IS its renderer; rasterize's body ADVANCES its painter; timelorde's
  // and scope's bodies show what their own card produces. Here the card's rAF
  // produces something the face never shows — the VIDEO-mode
  // `write(node,'video_levels_a'/'_b')` pump that turns a patched frame into
  // four channel levels — while the face shows something the card merely also
  // draws, the VU wall. So the two halves of the rule are satisfied by two
  // different mechanisms: the headless source host keeps the real card mounted
  // for the PUMP (synesthesia is deliberately NOT in `FACE_MOUNTS_PRODUCER`),
  // and `$lib/ui/modules/synesthesia/shell-extension.ts` mounts a
  // `fullViewBody` for the PICTURE. Taking the `FACE_MOUNTS_PRODUCER`
  // exemption would have killed VIDEO mode the moment the dock opened.
  //
  // ⚠ THE GLYPH IS REFUSED FOR SCOPE'S REASON, NOT DOCKSCOPE'S, and it is the
  // sharpest instance of that class in the fleet. `a_band1_audio` is a declared
  // audio output, so every glyph literal resolves LIVE and reddens nothing —
  // while painting copy A's BASS BAND as though it were the analysis, invariant
  // to the other seven band/copy pairs. `glyph: 'none'` plus the body; the
  // assertion lives in `synesthesia-face-model.test.ts` because no gate makes it.
  //
  // ⚠ PROMOTION ALSO FIXED A LIVE DEFECT IT WAS BLIND TO. The card's eight
  // ENV-DEPTH knobs passed literal `min={0} max={4}` against a def (and a
  // worklet `AudioParam`) declaring `0..2`, so the top half of every one of
  // those dials wrote values the contract forbids and the engine clamped them
  // silently. `card-def-agreement` could not see it: that card names its param
  // through a template literal (`paramId={\`a_envdepth${b}\`}`), and the scanner
  // only reads a double-quoted `paramId="…"`, so all eight controls were
  // skipped. Both ranges now come from `paramSpec(synesthesiaDef, …)` and the
  // card is in `RANGE_BOUND_CARDS`.
  'synesthesia',
  // VFPGA-RUNNER (2026-08-24) — the fleet's only RECONFIGURABLE module, and the
  // entry whose ranking argument is that its identity is not a param at all.
  //
  // Every other video module IS one effect: its params are the effect. This one
  // is a HOST that runs whichever `.vfpga` bitstream is loaded into it, and
  // swapping that disposes the running GL pipeline and builds a different one.
  // So the picker ranks FIRST — not as chrome above the controls, but because
  // it is the control that decides what the other eleven mean — then the eight
  // generic slot knobs in slot order (a spec maps its own params onto p1 upward,
  // so slot order IS that program's priority), then the modulation rack.
  //
  // ⚠ EIGHT OF ITS SIXTEEN PARAMS DECLARE `noUserControl`. `cv1..4_val` and
  // `g1..4_evt` exist so the CV bridge has somewhere to write; the def has said
  // so in prose since it shipped and its card renders a knob for none of them.
  // Both arms are anchored to the def's own ports (`writer: 'cv-port'`), and
  // module-face-lint INVERTS its render-parity assertion for them — they must
  // render exactly ZERO dock cells where every other param renders exactly one.
  //
  // ⚠ THREE AFFORDANCES WOULD HAVE BEEN DELETED BY THIS PROMOTION, and all
  // three are recovered rather than exempted: the "load preset…" `<select>`
  // (now the `vfpga-preset-{n}` selector cell), the per-CV SCALE/OFFSET
  // attenuverters + traces and the gate lamps (now the `vfpga-cv-{n}`
  // PF-14 panel — none of them are ParamDefs, and the roster is dynamic), and
  // the `fabric` floorplan button (now in the extension body beside the SCREEN
  // switch, which is where an alternate view of the picture belongs).
  //
  // ⚠ THE MODULATION PANEL'S PROBE DRIVES **OFFSET**, NOT SCALE, and the reason
  // is measured: faces-parity always drags UPWARD, and `DEFAULT_INPUT_SCALE` is
  // +1 — the TOP of the attenuverter's -1..+1 range. A SCALE probe would drag a
  // control already at its ceiling and fail on a live panel.
  'vfpgaRunner',

  // ── cartesian ─────────────────────────────────────────────────────────────
  //
  // THE SECOND FACED SEQUENCER, and the module that PROVES the typed-entry cell
  // (#1509). Its pads are TYPED, not clicked — which is the half of the
  // sequencer cohort `kria` explicitly did not cover ("kria's steps are CLICKED,
  // not typed"), and the reason `needs-note-entry-cell` existed at all.
  //
  // ⚠ THE GRID IS A PANEL, AND THAT IS NOT A CONCESSION. The first build ranked
  // sixteen pads as forty-eight generic band cells. It cannot exist: a face key
  // is a PARAM, a family TEMPLATE (one cell — `FAMILY_TEMPLATE` needs a literal
  // `-{n}`, so there is no per-member index) or a legend STATIC (cartesian has
  // no committed legend). Forty-eight family ids would need forty-eight
  // `testidPrefix`es present in real UI source, and MEASURED, twelve face-only
  // families already fail `module-docs-lint`'s card-drift leg. Adding dead
  // testids to the card to satisfy it is *fixing a declaration to satisfy a
  // gate*; widening the gate is new machinery. So the grid took rung 2 of the
  // bespoke ladder — one picture-you-edit — which is where this module's own
  // migration `why` had pointed all along ("the grid is the module").
  //
  // ⚠ WIDTH, MEASURED, because the numbers are reusable. Dock, 1220 px pane,
  // CSS px: `selector` 168 · `entry` 72 · `action` 58 · `toggle` 52 · `knob` 40.
  // The generic-cell attempt put four selectors in one band — 49% of 1374 px —
  // and pushed 220 px of the faceplate outside the capture box.
  //
  // ⚠ ZERO ATTEST. No cartesian file is in `webgl-attest-hash.sh --list`, and
  // the grid panel is deliberately DOM rather than canvas so it stays that way:
  // basis rule (2) is derived from CONTENT, and a WebGL grid would make every
  // later edit here cost a real-GPU re-attest window.
  'cartesian',

  // GAMEPAD (2026-08-24) — the bespoke-surface cohort's POLL-WITH-NO-GRANT
  // member, and the only one in it whose device picker is an ordinary param.
  //
  // ⚠ IT IS A THIRD DEVICE LIFECYCLE, and that is what makes it cheap where its
  // cohort-mates were expensive. The MIDI binders need `requestMIDIAccess()`
  // and get back a live per-machine roster; cameraInput needs `getUserMedia()`
  // and `enumerateDevices()`. The Gamepad API has NEITHER — no permission
  // prompt, no events, and no roster at all. Its gate is a PHYSICAL BUTTON
  // PRESS ON THE HARDWARE ("a 'gesture' gate to prevent fingerprinting", this
  // def's own header), which no in-page affordance can perform, and its
  // "roster" is four numbered slots known when the def was authored. That is
  // precisely the condition `legacy-fallback` says a runtime roster fails, so
  // `padIndex` is a `ParamDef` with an `options` roster and a SEGMENTED cell —
  // this cohort's only picker that reaches the lane tile.
  //
  // ⚠ THE INVENTORY'S `why` WAS WRONG ON TWO COUNTS AND BOTH ARE FIXED IN THIS
  // PR. It claimed "a live device roster" (there is none — four blind buttons
  // labelled 0 1 2 3 and one `pad.id` read back from whichever slot you picked)
  // and "none of it is a param" (`padIndex` is one, and it is the face's only
  // ranked cell). A stale claim in a field agents read as current fact is the
  // `recorderbox` class; it is rewritten alongside the disposition flip.
  //
  // ONE ranked cell, and the mapping board — twelve button LEDs, two trigger
  // rows, two stick pads, both calibrations, four inverts, save/load/preset —
  // is a `control-grid` `fullViewBody`. Not padded, not split: every one of
  // those gestures is "move the physical control and watch what lights up", so
  // they belong where the echo is and the echo cannot fit in 192 px.
  //
  // ⚠ AND THE PROMOTION LOSES NOTHING, which is the STOP-1 answer rather than a
  // hope: `gamepad` is not in `NON_SHELL_LANE_TYPES`, so its lane render is
  // 'placeholder' TODAY — a uniform rackline tile with zero ranked controls.
  // There is no tier to lose.
  'gamepad',
  // PUSH 2 CONTROL (2026-08-25) — the THIRD meta-domain face, and the fleet's
  // only faceplate whose picture is a BYTE-ACCURATE REPLICA of a physical
  // object that is not on the screen.
  //
  // ⚠ THE PROMOTION LOSES NOTHING, and that is the STOP-1 answer rather than a
  // hope. `push2Control` is NOT in `NON_SHELL_LANE_TYPES` — the set is `group`,
  // `sticky`, `cadillac` (⚠ this sentence has now named `electraControl`,
  // `controlSurface` and `clipplayer` in turn, and EVERY one of those
  // memberships ended with that module's own promotion; a hand-transcribed copy
  // of another module's set is exactly the thing that goes quietly stale, so it
  // is corrected here — for the third time — rather than left to read as
  // current fact, and the set now holds no module card at all) — so
  // `laneRenderKind` returns `'placeholder'` TODAY: a uniform rackline tile
  // with ZERO ranked controls, on a module that also declares `inputs: []` and
  // `outputs: []`, so its jack rail is empty too. A name and a badge. Its
  // entire surface was reachable only through the dock, on a module that does
  // NOTHING until Web MIDI is granted and has no cable to hint that it exists.
  // That is `midiclock` #2187 with a stronger premise, and there is no tier to
  // lose.
  //
  // ⚠ A CLAIM IN THE BUILD SPEC AND IN THE INVENTORY THAT IS FALSE, corrected
  // here because both are fields agents read as current fact. Neither this
  // module nor `launchpadControlLeft` paints a PAD GRID: the pads are on the
  // hardware and nothing in the app has ever drawn them. What the card actually
  // renders — and what the face keeps — is the 960×160 DISPLAY, mirrored
  // through the shared `pushDisplayOps()` seam. Same `recorderbox` stale-`why`
  // class the `launchpadControlLeft` and `gamepad` promotions each hit.
  //
  // ONE ranked cell (CONNECT), because it is the only unconditional,
  // always-meaningful gesture; the replica, the eight-lane select, the card
  // flip, the four-role view segment, BIND and the WebUSB display permission
  // are a `picture` `fullViewBody`. The lane select is a BODY control for a
  // reason that reads backwards until you check it: a `ShellSelectorCell` COULD
  // ignore its `node` and read a module-scope rune, but ModuleShell re-projects
  // a cell only on `nodeVersion(id)`, and this module writes `node.data` ZERO
  // times — so the cell would never notice the hardware's own lane buttons
  // moving it. See the extension for the full argument.
  'push2Control',

  // ── MIDI LANE — the per-channel instrument bus, and the FIRST face to
  //    register a TYPED-ENTRY cell ─────────────────────────────────────────
  //
  // One track of a hardware sequencer, demuxed into everything the rack needs
  // to play it: pitch, gate, velocity, two learn-assignable CC taps, a
  // by-note-number drum gate and an always-live poly chord. The workflow it
  // exists for is DAW-style — one MIDI channel is one instrument — so you drop
  // one lane per instrument and point each at its track's channel.
  //
  // ⚠ IT IS A ZERO-PARAM FACE. `params: []`, so all ten controls arrive as
  // `controlFamilies` + `SHELL_CELLS` entries over `node.data`, which is where
  // this module has always kept them. `order: []` would have been legal and
  // would have painted a blank tile, which is worse than the placeholder it
  // replaces — the matrixMix lesson.
  //
  // ⚠ THE PROMOTION FIXES THE SAME PRACTICAL DEFECT midiclock HAD, for the same
  // mechanical reason. `laneRenderKind` returns 'placeholder' here today — a
  // tile with no ranked controls at all — and `connect()` is reachable only
  // from a mounted bespoke surface. On a module that is completely inert until
  // Web
  // MIDI is granted, the grant required first discovering the dock full view.
  // CONNECT is `face.order[0]` and an `action` cell is not dock-restricted, so
  // the gesture lands on the lane tile.
  //
  // ⚠ AND IT IS THE FIRST ADOPTER OF `ShellEntryCell` (#1509). That cell kind,
  // its `TextEntry` primitive, its `ModuleShell` render branch and its
  // pure-lane probe check all shipped together, and until this face NOTHING
  // REGISTERED ONE — the branch is reachable only through `SHELL_CELLS`. The
  // by-note gate's note number is what it was built for. The alternative — a
  // 128-option roster — was measured and refused three ways: 168 px against
  // 72 px per cell; 31 of its 128 labels would have been BLANK, since
  // `noteNameForMidi` returns '' outside MIDI 12..108 while the card's field
  // reaches all of 0..127; and it would have left the face-migration
  // inventory's TYPED-ENTRY parity leg RED, because that leg reads
  // `shellCellKindsFor(type)`, which would have disagreed with what the face
  // actually ranks.
  'midiLane',

  // ── ES-9 — a REAL Eurorack system patched into the rack, and the
  //    bespoke-surface disposition that was wrong in four of five clauses ────
  //
  // Sixteen hardware inputs and sixteen USB output channels through an Expert
  // Sleepers ES-9 and the es9-bridge companion app. The browser cannot do this
  // alone — getUserMedia caps the device at its first stereo pair and setSinkId
  // picks whole devices, never channel ranges — so a native process owns
  // CoreAudio and serves a localhost WebSocket, and this module is its in-graph
  // face.
  //
  // ⚠ THE INVENTORY CALLED IT `bespoke-surface`, AND FOUR OF THE FIVE THINGS
  // IT NAMED ARE THINGS THE RESTING-TEXT RULING DELETES. "Connection state
  // machine" was a seven-way string switch painted as one `<span>`; "device
  // rate and channel-count detail" was three derived numbers; "xrun/rtt
  // telemetry" was a count and a measurement with a decimal. All three are
  // lamps now, with the sentences on `aria-label`. "Sectioned routing across
  // many jacks" was twenty-two ordinary `ParamDef`s plus a `PatchPanel`, which
  // on a face is the REAR CARD. Only "connect/disconnect gestures" survived
  // contact, and two gestures are two `action` cells. So this needed strictly
  // LESS bespoke machinery than `kria`, which was re-dispositioned while still
  // needing a real PF-14 panel component.
  //
  // ⚠ AND THE PROMOTION IS THE COHORT'S BIGGEST LANE CHANGE, because es9 is the
  // only member with real params. `laneRenderKind` returned 'placeholder' here
  // — a rackline tile with ZERO ranked controls — so both gestures AND all 22
  // routing params were reachable only by discovering the dock full view
  // first. An `action` cell is not dock-restricted, so CONNECT and DISCONNECT
  // land on the tile.
  //
  // ⚠ IT SHIPS WITH A SAFETY FIX IT DID NOT CAUSE. `updateEs9Config` — the
  // message that carries the bridge's per-jack UNDERRUN POLICY — had exactly
  // one caller, on a card the default shell has not mounted in a lane since
  // ownership moved to the engine node. So a class change did not move the
  // policy for anyone, and the CV-Buddy janitor's `out{N}_class` writes never
  // could, since they go straight through the store and touch no view. The
  // push now lives on the engine handle's `setParam`, which is the one place
  // that sees a class change with no UI involved. A jack left on HOLD freezes
  // its last voltage on a hiccup, and for a gate that is a stuck note or a
  // stopped clock — the module's own def says so at length.
  'es9',
  // ── ELECTRA CONTROL — the FOURTH meta-domain face, the LAST module to leave
  //    NON_SHELL_LANE_TYPES, and the first face whose primary surface is the
  //    workflow DRAWER rather than a lane tile or a dock pane ─────────────────
  //
  // The only module in the fleet whose subject is OTHER MODULES: a fixed 6×6
  // board of thirty-six holes you fill by right-clicking any knob anywhere in
  // the rack. It stores POINTERS, not values, so a filled slot is a live proxy —
  // and the board IS the preset a physical Electra One gets flashed with, which
  // is why the geometry is positional and fixed.
  //
  // ⚠ THE PROMOTION IS A DELETION, and unlike launchpadControlLeft's the
  // deletion is a PRECONDITION rather than a tidy-up. `electraControl` was the
  // last meta module in `NON_SHELL_LANE_TYPES`, which short-circuits
  // `laneRenderKind` BEFORE `migrated` is read. Two further mechanisms make the
  // two states mutually exclusive: `FACES` is asserted EQUAL to this set in both
  // directions, so a promoted module MUST have VRT scenes, and `bootWithFace`
  // waits on a `module-shell` testid inside the lane flow node, which a
  // carved-out type never renders. There was no configuration in which this
  // module could be both promoted and carved out.
  //
  // ⚠ THE STOP-1 ANSWER IS DIFFERENT FROM EVERY OTHER MODULE IN THIS BATCH, and
  // it is worth being exact because the surface arithmetic looks like the one
  // that REFUSED `controlSurface` (⚠ a refusal since OVERTURNED by that
  // module's own promotion — the measurement predated `tileBody`; see its
  // entry below). gamepad, push2Control and launchpadControlLeft
  // each argued "there is no tier to lose" — they rendered `'placeholder'`
  // already. That is NOT true here: this module rendered `'legacy'`, so it had a
  // real tier. What makes the promotion a gain anyway is WHERE THE MODULE LIVES.
  // It is the `E` of the M/E/C pin trio, spawned into every workflow rackspace
  // with `data.pinned` and CANVAS-HIDDEN — so its always-on instance has no
  // lane tile at all, and the only place it is drawn is its dock surface.
  // `dockFullViewHeadPlan` gates the extension body on `isFaceplateView(view)`
  // = `view !== 'lane'`, so the board paints there at full width and the 192 px
  // tile arithmetic that refused controlSurface never applies to the instance
  // every user has. (That refusal is itself now history — controlSurface
  // promoted onto a `tileBody` + Expand, see its entry below — but the argument
  // here never needed it.)
  //
  // ⚠ CORRECTED 2026-12-21: that dock surface was a pinned TRAY
  // (`surface: 'drawer'`, `<ModuleShell view='drawer'>`) when this was
  // written. Owner ruling 4 of that date moved `e` to an ordinary pane —
  // `<ModuleShell view='dock-full'>` in `DockFullView` — the same as the
  // mixer's `m`. The reasoning above is unchanged by the move: `'dock-full'`
  // is a faceplate view exactly as `'drawer'` is.
  //
  // The residual is a SECOND, user-spawned canvas instance, which IS reachable
  // (`graph/cap.ts` excludes the pin from `maxInstances` counting, so the palette
  // offers exactly one). Its board moves from inline-on-the-tile to one click
  // away in the dock full view. No affordance is lost — every one of the card's
  // twelve is on the face — and that is the ordinary semantic-zoom contract, not
  // a parity loss.
  //
  // ⚠ TWO CLAUSES OF THE INVENTORY `why` WERE FALSE, corrected in the inventory
  // note and repeated here because this is the field agents read as current
  // fact. It said slots are what "other modules params are dropped into": there
  // is NO drag-and-drop and no affordance on the board at all — assignment is a
  // three-level cascade on the SOURCE control's context menu, and an empty cell
  // cannot solicit one. And it said "the matrix is the interaction": the matrix
  // is the LAYOUT, and the interaction that makes the module do anything is SEND
  // TO ELECTRA. Same stale-`why` class as recorderbox, launchpadControlLeft,
  // gamepad and push2Control — the seventh consecutive face to find it.
  //
  // ONE ranked cell (SEND TO ELECTRA), and it is the one ranked cell because it
  // is the only ADDRESSABLE one rather than because the others lost a ranking
  // argument: every other control here proxies a param on a DIFFERENT node, and
  // a face key resolves only to a param on THIS def, a `<familyId>-{n}` template
  // (ONE cell, no per-member index — #1509), or a legend static. Thirty-six
  // proxies and thirty-six rename fields are unaddressable at any rank, which is
  // the definitional reason this module needs a `control-grid` body.
  'electraControl',

  // MASCHINE CONTROL — electraControl's sibling for a Maschine+ running our
  // firmware: eight encoder pointers and two screen pointers. ONE ranked cell
  // (CONNECT) for electraControl's addressability reason — every other control
  // proxies a param on a DIFFERENT node, which no face key can address — so the
  // board is a `control-grid` body.
  'maschineControl',

  // OUT TO LAUNCH — the fourth device BINDER in this block, and the first that
  // is also a VIDEO module. Its lane render was `'placeholder'` today: a uniform
  // rackline tile with ZERO ranked controls, on a module whose card only ever
  // existed inside the dock full view. Promotion replaces that with a real tile
  // — the live thumbnail, CONNECT and BRIGHT — and replaces the card with the
  // same surface, gesture for gesture.
  //
  // ⚠ THE INVENTORY `why` WAS RIGHT ABOUT THE BINDER AND WRONG BY OMISSION. It
  // read "device pick, bind/unbind, and a warning … The two knobs are incidental
  // to the binding flow", and never mentioned the 9×9 PREVIEW — the module's own
  // docs call it the thing that lets you dial the picture in without hardware,
  // and it is the only surface the module has on a machine with no Launchpad
  // attached. Reading the CARD rather than the field found it, which is now the
  // eighth consecutive face where that has been the difference.
  //
  // ⚠ IT IS ALSO THE ONE VIDEO DEF IN THE FLEET WITH `texture: null` — a SINK
  // whose output is 81 LEDs — and that turned out to be a live defect rather
  // than a curiosity: `VideoTileThumb` blits a node's texture into the shared
  // drawing buffer and then snapshots that buffer, so a node with no texture
  // snapshots whatever the LAST node blitted. Measured before the fix: this
  // module's tile was byte-identical to a `videoOut` tile in the same rack
  // (mean 710.891875, max 765 on both) while nothing at all was patched into
  // it. Fixed in `VideoTileThumb.svelte`; see `outtolaunch-face-model.test.ts`
  // and the lane-tile leg of `out-to-launch-face.spec.ts`.
  'outToLaunch',

  // ── MIDI-CV-BUDDY — the FIFTH binder, and the one whose promotion found a
  //    live CHANNEL-KEY COLLISION with the workflow lanes ────────────────────
  //
  // The mono workhorse that lets you PLAY the rack from a keyboard: one winning
  // note out of whatever is held, as pitch + gate + velocity CV. MIDI LANE is
  // its channel-aware successor and says so on its own def; this one is what
  // you reach for when a keyboard should drive one VCO and one envelope.
  //
  // ⚠ IT IS A ZERO-PARAM FACE. `params: []`, so all four controls arrive as
  // `controlFamilies` + `SHELL_CELLS` entries over `node.data`. `order: []`
  // would have been legal and would have painted a blank tile, which is worse
  // than the placeholder it replaces — the matrixMix lesson.
  //
  // ⚠ THE PROMOTION FIXES THE SAME PRACTICAL DEFECT midiclock AND midiLane HAD,
  // for the same mechanical reason: `laneRenderKind` returned 'placeholder'
  // here, and `connect()` was reachable only from a mounted bespoke surface. On
  // a
  // module that is completely inert until Web MIDI is granted, the grant
  // required first discovering the dock full view. CONNECT is `face.order[0]`
  // and an `action` cell is not dock-restricted, so the gesture lands on the
  // lane tile where the module is met.
  //
  // ⚠ AND IT FIXES A DEFECT THE OTHER FOUR DID NOT HAVE, which is the reason
  // this entry is long. `channel-columns.ts` declares `data.channel: 1..8` to be
  // workflow COLUMN MEMBERSHIP TRUTH; this module's card wrote a 0..15 MIDI
  // channel FILTER into that same key and its factory read the key back as one.
  // Both directions were live:
  //
  //   * picking a channel ejected the module from its lane (values 0 and 9..15
  //     match no column) or TELEPORTED it into another lane's stack, re-planning
  //     that lane's clip note-taps on the way;
  //   * and because lane membership is POSITIONAL — drop position decides, not
  //     port shape — dropping a fresh module into channel column 5 made the
  //     workflow write `channel: 5`, after which the module listened to MIDI
  //     channel 6 ONLY. That one needs no user action at all.
  //
  // `MidiOutBuddyCard.svelte` has carried a header about exactly this since
  // #1168 and gained its own `midiOutChannel` key for it. The INPUT side was
  // never checked, which is the shape this repo keeps meeting: a fix argued and
  // applied on one module, and the sibling it was obviously also true of left
  // alone. The filter is now `midiInChannel`; `midiInChannelOf` in the def
  // carries the measurement and the argument for why the legacy key gets no
  // fallback read.
  'midiCvBuddy',

  // ── MIDI-OUT-BUDDY — the SIXTH binder, and the only module in the fleet that
  //    points OUTWARDS ────────────────────────────────────────────────────────
  //
  // A gate and a pitch from anywhere inside the rack become MIDI notes on a
  // hardware synth in the room. Every other note-sink makes sound in the
  // browser; this one makes something else make sound.
  //
  // ⚠ ZERO PARAMS AGAIN, so both controls are `controlFamilies` + `SHELL_CELLS`
  // entries. Two cells is ONE band and nothing is padded toward more.
  //
  // ⚠ ITS GLYPH IS FORCED BY THE STRONGEST FORM OF THE ARGUMENT IN THE FLEET.
  // `glyphBinding` reaches a live trace through `primaryAudioOutPortId`, which
  // matches `type === 'audio'` exactly — and this def declares `outputs: []`. It
  // is a terminal MIDI sink, so there is not merely no audio port, there is no
  // port at all, and any glyph other than `'none'` resolves to the dead
  // `{kind:'static'}` binding module-face-lint reddens. push2Control was forced
  // the same way.
  //
  // ⚠ THE AFFORDANCE MOST AT RISK HERE WAS THE CH-vs-LANE WARNING, not the
  // permission gesture. The card outlined itself violet and painted a
  // `CH n != LANE m` badge whenever the module routed off its lane — a real
  // divergence with a real consequence, since the clip lane drives it while a
  // different synth hears it. Both the badge and the colour are derived state,
  // which a resting faceplate may not paint in any shape, so it is the LANE
  // lamp: `tone="warn"`, lit on divergence, with the badge's own sentence —
  // including how to undo it — as the `detail`. `midi-out-buddy-status-model.ts`
  // argues why the violet specifically is not ported.
  'midiOutBuddy',
  // ── THE CODE-BUFFER PAIR (bespoke wave, 2026-08-25) ─────────────────────
  //
  // LIVECODE and the CLOCKED RUNNER it spawns, promoted together because they
  // are ONE instrument in two pieces: the parent writes the child into
  // existence, they share a runtime, an api-surface and a CodeMirror factory,
  // and their faces differ only in which single affordance is not a document.
  //
  // ⚠ BOTH INVENTORY `why`s WERE TRUE AND BOTH DREW THE WRONG CONCLUSION,
  // which is now the tenth consecutive face where that has been the case.
  // "Text editing has no cell kind and no glyph" is exactly right on both
  // counts — `resolveFaceControl` resolves a key to a param, a `-{n}` family
  // or a legend static and a buffer is none of them; and `glyphBinding` falls
  // to `{kind:'static'}` for a def with no audio output, so `glyph: 'none'` is
  // the correct declaration rather than a missing feature. Neither is a
  // blocker: a `fullViewBody` hosts arbitrary markup, which is the whole
  // premise electraControl's thirty-six rename fields established one wave
  // earlier. "Nothing a ranked cell list can carry" was the half that was
  // simply false — LIVECODE's RUN and the runner's DIVISION are both ordinary
  // cells over `node.data`, and both testid prefixes already existed.
  //
  // ⚠ AND ON LIVECODE THE PROMOTION FIXED A DEFECT IT WOULD OTHERWISE HAVE
  // CAUSED, which is the finding worth carrying out of this pair.
  // `livecodeDef.factory` returns a NO-OP handle — no node, no timer, no
  // subscription — so `runScript()` on `LivecodeCard.svelte` was, literally,
  // everything the module did. `migrated(type)` stops BOTH surfaces rendering
  // a promoted module's card, so a promotion that left the gesture on the card
  // would have shipped a module that cannot do anything, with every
  // def-reading gate green because the def has nothing to read. The evaluation
  // moved to `$lib/ui/modules/livecode-cell-actions.ts`, which the ranked RUN
  // cell and the faceplate body both call rather than either owning.
  //
  // ⚠ THE CHILD IS THE OPPOSITE CASE AND THE CONTRAST IS THE POINT.
  // `clockedRunner`'s tick loop is `clock.subscribe(tick)` inside its FACTORY
  // closure, so it is materialised from the GRAPH by the reconciler and keeps
  // evaluating with no card, no faceplate and no lane tile mounted anywhere.
  // Its card only ever POLLED it. Two modules, one file apart, on opposite
  // sides of the ES-9 card-only-side-effect question — and only one of them
  // needed anything moved.
  //
  // ⚠ THE RESTING STATUS TEXT IS GONE ON BOTH. The runner painted
  // `fired {n}× (every {division})` and LIVECODE painted
  // `OK — {n} mutations applied`; a COUNT and a state sentence, outside any
  // control, which is the deleted-readout shape verbatim. Both are now
  // `StatusLed` lamps whose sentence reaches `aria-label` and `title` only.
  // LIVECODE's run outcome additionally moved from component `$state` onto
  // `node.data.lastRun`, which fixes a live #1531-class loss: collapsing the
  // pane used to discard the log and the error you were reading.
  'clockedRunner',
  'livecode',
  // ── THE VST BRIDGE PAIR — promoted TOGETHER, because their control plane is
  //    literally one component ────────────────────────────────────────────────
  //
  // `VstInstrumentCard` and `VstFxCard` are both a `PatchPanel` wrapped around
  // the SAME `VstBridgePanel`, differing only in their port sets and in which
  // plugin kinds the picker lists. Splitting them would have meant two PRs
  // authoring one surface twice.
  //
  // ⚠ THE INVENTORY `why` WAS THE MOST ACCURATE IN THIS WHOLE MIGRATION, AND
  // STILL HAD TWO FALSE CLAUSES — which is worth recording precisely because the
  // preceding ten were wrong in bulk and this one is not. "Zero params — the
  // surface IS the bridge control plane" is exactly right, and it is the reason
  // these faces are two cells rather than es9's per-jack class + reference
  // selectors. What it got wrong:
  //
  //   * "plugin picker with text filter (THE TYPED ENTRY)" — the filter is NOT
  //     a `ShellEntryCell`. That cell's probe requires a `node.data` observable,
  //     and `node.data` rides the Y.Doc: persisting a search box would sync one
  //     player's keystrokes to every collaborator and dirty the patch. It is a
  //     private view setting and belongs beside the picker it narrows.
  //   * "nothing to rank into a generic face" — false. CONNECT and DISCONNECT
  //     are unconditional gestures with an audition-ledger observable, and they
  //     rank exactly as es9's do. Ranking them is what puts them on the LANE
  //     TILE, where the extension body cannot go.
  //
  // ⚠ AND THE CARD-ONLY SIDE-EFFECT AUDIT CAME BACK CLEAN, which is NOT what
  // the es9 promotion found one commit earlier and is the reason it was run.
  // es9's `updateEs9Config` — the per-jack underrun policy — reached the native
  // app from exactly ONE call site on a card the default shell no longer mounts.
  // Neither VST module is in `DOM_SOURCE_LANE_TYPES` or
  // `CARD_PRODUCER_LANE_TYPES`, so promotion genuinely does delete their cards
  // from both surfaces — but every push that must survive that already runs from
  // the ENGINE FACTORY: `acquireVstBridge` (the socket and its hello),
  // the `rings`/`mode` postMessage, the live-state relay, `detach` on dispose,
  // and the whole `VstPersistenceDriver` (auto-remount and setState) are all
  // constructed in `createVstHandle`. The only card-only sends are the GESTURES,
  // and those are what this promotion turns into cells and a body.
  'vstFx',
  'vstInstrument',
  // ── FROGGER — the promotion that DISCHARGES ITS OWN NAMED RATCHET ─────────
  //
  // Its `EXEMPT_FROM_VRT` entry stated the exit condition verbatim — "Promote
  // to a real VRT baseline once a deterministic-time test hook is added so the
  // scene can freeze the game at a known tick" — and this PR builds that hook,
  // so frogger leaves BOTH exemption lists in the same commit.
  //
  // ⚠ THE INVENTORY `why` WAS FACTUALLY WRONG AND IS CORRECTED IN THIS DIFF:
  // "a GAME viewport driven by the keyboard" describes a module that does not
  // exist. `FroggerCard.svelte` has NO keyboard handler of any kind and the def
  // never had one — frogger is driven ENTIRELY by gate CV, which is the whole
  // point of the port and is spelled out at length in its own header and in the
  // public module manifest ("FULL CV-gate control with NO keyboard exposure").
  // The `why` was refuting an affordance the module never had.
  //
  // ⚠ AND THE THING PROMOTION ACTUALLY REPLACES IS A BLANK TILE, NOT A CARD.
  // frogger is not in NON_SHELL_LANE_TYPES, is not a CARD_PRODUCER and is not
  // in HEADLESS_MOUNT_LANE_TYPES, so `laneRenderKind` already returned
  // 'placeholder' and the shipping shell mounted no frogger surface at all
  // while the game ran and fired gates underneath. No frogger e2e exercised
  // that surface, so nothing in the suite had ever observed it. That is the
  // REASON to promote, not a cost of promoting.
  //
  // The board moves to a `fullViewBody` extension (the `rasterize` shape — an
  // audio-domain module with a JS-painted picture the shell has no generic
  // route to, since `hasVideoSurface` is `domain === 'video'`).
  'frogger',

  // ── MODTRIS — frogger's topology, one harder pin, and a DEAD CONTROL that
  //    had to be answered before the rank could be honest ──────────────────
  //
  // ⚠ HALF THIS MODULE'S CONTROL SURFACE DID NOTHING, AND THE FACE IS WHAT
  // FORCED THE ISSUE. `levelStep` was declared, faded, contract-locked, ranked
  // on the Push card and documented as "how many cleared lines it takes to
  // advance a level and ramp the difficulty (gravity speeds up each level)" —
  // and read by NOTHING: `modtris-state.ts`'s own type comment said "unused in
  // v1 stepper", `grep "params\." modtris-state.ts` returned one consumer
  // (`gravitySecondsPerDrop(params.gravityBpm)`), and `ModtrisState` had no
  // `level` field for a threshold to threshold. A face cannot rank a control it
  // knows is inert without baking the defect into the UI, so this PR WIRES the
  // ramp (`level = floor(lines / levelStep)`, seconds-per-drop x 0.85 per level,
  // floored at 50 ms) and the docs become true. Deleting was the other honest
  // answer and is the LARGER contract change: a param row, a docs entry, a Push
  // slot and an orphan key in every saved patch.
  //
  // ⚠ AND THE THING PROMOTION REPLACES IS A BLANK TILE, NOT A CARD. modtris is
  // not in `NON_SHELL_LANE_TYPES`, is not a `CARD_PRODUCER` and is not in
  // `HEADLESS_MOUNT_LANE_TYPES`, so `laneRenderKind` already returned
  // 'placeholder' and the shipping shell mounted NO modtris surface at all
  // while the game ran and fired gates underneath. No modtris e2e exercised
  // that surface — the shared `rack` fixture did not reach it either — so
  // nothing in the suite had ever observed it. That is the
  // REASON to promote, not a cost of promoting. The inventory `why` that called
  // it "a falling-block viewport played on the keyboard, with two faders beside
  // it" was wrong on BOTH clauses — `ModtrisCard.svelte` registers no key
  // handler of any kind (five gate inputs are the whole input surface) and the
  // comparison was never face-vs-card but face-vs-grey. Corrected in this diff.
  //
  // The well moves to a `fullViewBody` extension (the `rasterize` / `frogger`
  // shape — an audio-domain module with a JS-painted picture the shell has no
  // generic route to, since `hasVideoSurface` is `domain === 'video'`).
  //
  // ⚠ ITS VRT EXEMPTION STATED NO EXIT CONDITION, unlike frogger's, so leaving
  // both exemption lists here is a JUDGEMENT rather than a discharge — and it is
  // made on a seam that is strictly HARDER than frogger's. frogger has no RNG at
  // all, so a tick count alone made its board a pure function of (ticks,
  // params); modtris has a 7-bag Fisher-Yates shuffle, so the pin is a SEED
  // (`__modtrisVrtSeed`) *and* a tick budget (`__modtrisVrtTicks`), stepped at
  // construction and then never ticked again.
  //
  // ⚠ THIS PROMOTION EMPTIES `AUDIO_OPERABLE_FIXTURE`, AND THAT IS THE DESIGNED
  // END STATE RATHER THAN A COVERAGE GAP. modtris is its only remaining member
  // (audioIn, the one other candidate, is DENIED for getUserMedia), so
  // `deriveFixture` now returns `migration-complete` and
  // `workflow-shell.spec.ts`'s "the verbatim pre-promotion surface is OPERABLE
  // in the dock full view" leg SKIPS BY NAME — green, and no longer running.
  // Named in the PR
  // body because skips are not passes.
  //
  // ⚠ AND IT IS DELIBERATELY NOT REPAIRED. `deriveFixture`'s own
  // `migration-complete` text offers "re-point it at a purpose-built fixture
  // module that is deliberately never promoted"; the owner ruled that branch out
  // on 2026-08-31 — every module gets migrated, `toybox` and DOOM included, and
  // then the legacy-card path goes away entirely. So this leg is not something to
  // keep alive with a durable un-migrated subject or a widened `mountsAFader`
  // predicate: it tests the placeholder/legacy-card machinery, and it is deleted
  // along with that machinery in LEG-08/09. Nothing is added here to postpone it.
  'modtris',

  // ── GIBRIBBON — the REWRITE-CLASS promotion (owner ruling 2026-08-28) ─────
  //
  // Not a face over a working module: the module itself was rewritten to the
  // face-specs/gibribbon.html rev-3 spec ("gibribbon has never really worked
  // so that one should be done as a full rewrite ... a cv-controlled fair-use
  // approximation of the game vib ribbon"). The rewrite ships WITH its
  // surface: the game screen is a `fullViewBody` extension, the lane tile is
  // the free `hasVideoSurface` VideoTileThumb (video domain — the LIVE GAME
  // is the tile picture), and determinism is designed in (__gibribbonVrtSeed
  // + __gibribbonVrtTicks + the module-side __videoEngineFreezeTime early
  // return), so gibribbon leaves EXEMPT_FROM_VRT and ALLOWED_PERMANENT_EXEMPT
  // in the same commit — FACES_WITHOUT_SCENES is explicitly NOT claimable for
  // it (its bar is "simPin AND freeze cannot reach this renderer", and here
  // both can BY CONSTRUCTION).
  'gibribbon',

  // ── score ─────────────────────────────────────────────────────────────────
  //
  // THE SHEET-MUSIC SEQUENCER. Every other sequencer in this repo asks you to
  // think in STEPS — a grid of on/off cells, a piano roll, an X/Y field. SCORE
  // asks you to think in NOTATION: a treble staff in 4/4 with note VALUES,
  // accidentals, a key signature, ties, dynamics from pp to ff and a
  // stop-music double bar. The verb is WRITE, not PROGRAM, and the unit is a
  // NOTE WITH A DURATION rather than a step with a gate.
  //
  // ⚠ NOT ONE OF ITS SIX PARAMS IS THE MUSIC. Five are a built-in ADSR — a
  // VOICE bolted to the side of a SEQUENCER — and the sixth is `isPlaying`.
  // The music (every note, tie, dynamic, the key, the page count, the loop
  // flag, the stop bar and four quicksave slots) is `node.data`. That is the
  // same inversion kria has and the reason both sat in `bespoke-surface`.
  //
  // ⚠ THE ENTRY THAT KEPT IT THERE SAID "the staff is the interaction", AND
  // THAT WAS TRUE AND NOT DISQUALIFYING. A staff is one picture-you-edit,
  // which is a PF-14 PANEL's own description, and PF-22 lets that panel rank
  // FIRST as the dock hero. Everything else — note value, accidental, key,
  // dynamic, tie, stop bar, loop, page count — is a generic selector or toggle
  // over a roster the module already had. Nothing here is bespoke except the
  // two pictures.
  //
  // ⚠ THE FACE IS NOT THE CARD WITH A NEW SKIN. The card is MODAL: fifteen
  // toolbar buttons arm fifteen TOOLS and the staff then interprets a click
  // differently in each. The face SELECTS instead, and that is forced rather
  // than chosen — fifteen mutually-exclusive arming controls drawn as cells
  // would be five controls claiming one single-valued state, so four of the
  // five would be lying whatever they showed. Three live defects close as a
  // CONSEQUENCE: a note becomes deletable by pointer at all, a tie becomes
  // removable at all, and the def's own `docs.controls` stops promising a
  // select/remove the module did not have. `score.spec.ts` gates the modal.
  //
  // ⚠ AND WITH NOTHING SELECTED THE MARK CELLS ARM THE NEXT NOTE, which is one
  // control with one value rather than a second mode — the shape every notation
  // editor has. It is also what keeps them LIVE: cells that acted ONLY on a
  // selection are inert on a fresh score, because `notes: []` means there is
  // nothing to select, and `faces-parity` drives every cell on a fresh spawn and
  // caught exactly that. The fix belonged in the design, not in an exemption.
  //
  // ⚠ FOUR DECLARED INPUT PORTS GATED THIS PROMOTION. `queue1_cv … queue4_cv`
  // resolve through `data.slots`, which is written by exactly one widget in the
  // repo — the one the pre-promotion surface alone mounted. The face carries it
  // as a
  // SECOND panel; without that, four documented inputs would have been
  // permanently inert with every registry test green.
  //
  // ⚠ ZERO ATTEST AND ZERO ART. `webgl-attest-hash.sh --list` contains no
  // `audio/modules/score.ts`, no `score-data.ts` and no score card or panel
  // (its two `score`-ish hits are `scoreboard`, a different, video module); and
  // `art/baselines/` holds no score `.f32` — the ART scenario computes against
  // a reference, and `score` is in `ART_BACKLOG`. The staff is an <svg> for the
  // same reason kria's grid is DOM: basis rule (2) is derived from CONTENT.
  'score',
  // ── TV LIBRARIAN — one ranked control, one picture, and a browse surface
  //    that is a body BY NECESSITY rather than by preference ──────────────────
  //
  // A television in the video graph: pick a country off an equirectangular world
  // map (or a dropdown), pick a station from that country's roster, and the node
  // tunes its HLS stream. `video` is a real downstream texture, the stream's
  // audio splits to `audio_l`/`audio_r`, and two gate inputs channel-surf
  // hands-free.
  //
  // ⚠ THE FACE IS ONE KEY (`gain`) AND THAT IS THE HONEST COUNT, not a thin
  // face. The module has exactly one control a player turns; everything else it
  // does is a BROWSE, and compact-is-the-default means a face with one control
  // should look like a face with one control.
  //
  // ⚠ THE SPEC'S PRECURSOR HAD ALREADY LANDED, AND CHECKING THAT IS THE ONLY
  // REASON THIS PR IS CHEAP. `evidence/archive/2026/2026-08-24-bespoke-wave6/tvLibrarian/`
  // is a PROMOTE-WITH-PRECURSOR: face completeness is unconditional, so a face
  // must rank `gain`, and `gain` was declared, exposed nowhere and read by
  // nothing — the def's own docs said so. #2189 wired the `uGain` uniform for
  // four modules in one attest window. So the ranked cell is honest on arrival
  // and this promotion moves no attest hash at all (`face` is stripped from the
  // attest basis by `attest-code-basis.ts`).
  //
  // ⚠ AND THREE OF THAT SPEC'S LOAD-BEARING CLAIMS HAD EXPIRED, all in the same
  // direction and all because LEG-02 P3 (#2209) landed after it was written:
  //   * it says tvLibrarian is in `DOM_SOURCE_LANE_TYPES` and "pays the
  //     headless-host tax". It LEFT that set — its stream is node-owned now — so
  //     there is no headless host, and under the shell NO CARD IS MOUNTED
  //     ANYWHERE. That makes the body load-bearing rather than a nicety: without
  //     it a promoted tvLibrarian could not be tuned at all.
  //   * it treats adopting the node-owned `<video>` into the body as the design,
  //     with a double-mount hazard to be verified. The body blits the module's
  //     OUTPUT texture instead (the loopback shape), so the hazard cannot arise
  //     — and the picture then shows what `gain` actually does, which the card's
  //     raw-element preview structurally cannot.
  //   * its "correction to the brief" says `EXTENSION_BODY_ROLES` has two roles.
  //     It has three; `control-grid` arrived with matrixMix. The role here is
  //     `picture` either way.
  //
  // ⚠ THE GLYPH IS A REAL DECISION, NOT A FORCED ONE — the one place this module
  // differs from every other video face. `glyphBinding()` short-circuits on the
  // first `type: 'audio'` OUTPUT and this def HAS two, so a glyph literal would
  // resolve to a LIVE binding and the dead-glyph clause would NOT catch it. It
  // is `'none'` because for a video module the picture IS the module's identity
  // in a rack (#1785) and a meter would compete with it for the tile.
  //
  // ⚠ THE ROSTER CANNOT BE A `selector` CELL, and the reason is the cell's own
  // signature rather than taste: `ShellSelectorCell.options` is a pure
  // synchronous `(node) => SelectorOption[]`, and both rosters here are runtime
  // network fetches against a third-party dataset with their own loading, error
  // and empty states. Persisting that payload into `node.data` to make it
  // expressible would sync a volatile third-party blob into every saved rack.
  //
  // ⚠ ONE THING IN THE BODY HAS NO DECLARED RESTING-TEXT ROLE AND STAYS ANYWAY:
  // the legal disclaimer and the famelack / iptv-org attribution. It is the only
  // text in the fleet whose justification is licensing rather than design, and
  // body text is `face-resting-text-source.test.ts`'s stated blind spot, so it
  // would ship green either way. Named here and in the roster `why` so a future
  // literal reading of the ruling does not quietly delete it. peertube carries
  // the same shape — routed to the owner as a cohort question.
  'tvLibrarian',
  // ── NUMPAD+ (2026-08-26) — the KEYPAD PERFORMANCE SEQUENCER ───────────────
  //
  // The only module in the fleet where PLAYING it and WRITING it are the same
  // gesture: the twelve keys of a numeric keypad are its keyboard, and with ARM
  // or OVERDUB lit the same press also lands on the nearest step of one of four
  // layers. Its siblings (`sequencer`, `kria`, `drumseqz`, `cartesian`) give
  // you a grid and ask you to place events in it; this one records what you
  // PLAY.
  //
  // ⚠ THE OBVIOUS WORRY ABOUT THIS MODULE TURNS OUT TO BE FREE, and it is worth
  // stating so nobody spends a review round on it. Promotion stops rendering
  // the old surface, and for a module whose headline feature is STEALING THE
  // KEYBOARD the fear is that promotion silently unplugs the keys. It does not,
  // for a structural reason rather than a lucky one: the `keydown`/`keyup`
  // capture listener is installed inside the FACTORY and torn down in
  // `dispose()`, never on the card — confirmed against the derived sets, where
  // numpadPlus is absent from `DOM_SOURCE_LANE_TYPES`, from
  // `CARD_PRODUCER_LANE_TYPES` and therefore from their union
  // `HEADLESS_MOUNT_LANE_TYPES`. The card was a pure view plus four editors.
  //
  // ⚠ AND THE PARITY WORK WAS NOT ON THE FACE — IT WAS UNDER IT. The two things
  // a player MAKES on this module both live in `node.data` and neither had a
  // ParamDef, a rank or a docs key: the 4 x 16 recorded steps and the player's
  // own `code → semitone` keyboard layout. Both become PF-14 panels (the steps
  // as `face.hero.cell`), which is the kria shape exactly and needs no
  // `face.extension`, no lazy chunk and no platform seam.
  //
  // ⚠ THREE LIVE DEFECTS FIXED UNDER THE PROMOTION, all in `node.data` where no
  // gate could see them (`mutate.guard.test.ts` anchors its regex on the
  // literal token `.params`):
  //   * arming REC and pressing PLAY called `clearLayer`, which erased sixteen
  //     steps through a BARE SyncedStore proxy write — data loss on the
  //     module's headline workflow, and Cmd-Z could not bring it back;
  //   * every step edit and every remap went through `ydoc.transact(fn)` with
  //     NO ORIGIN argument, which the UndoManager does not track. ⚠ A bare
  //     proxy write reads as sloppy; a `transact` reads as careful. They are
  //     equally un-undoable and only one survives a review;
  //   * one cell click — and every recorded keypress, i.e. several times a
  //     second during OVERDUB — rewrote ALL FOUR LAYERS as one whole-structure
  //     assignment, so two collaborators recording into different layers
  //     overwrote each other by last-writer-wins.
  // All three route `numpad-plus-writes.ts` now, and the recorded write and the
  // clicked write take the same path by construction.
  //
  // ⚠ AND ONE DOCUMENTED AFFORDANCE THAT DID NOT EXIST. The def's own
  // `docs.controls['numpad-cell-{n}']` promised "click-and-dragging up/down on
  // the cell changes its note by hand"; the cell had `onclick` and nothing else,
  // so the only way to set a step's pitch was to record it. `module-docs-lint`
  // reads the DEF, which is structurally blind in exactly that direction. The
  // hero panel implements the drag — ADDED, not restored.
  //
  // TWO ROSTERS, for the two questions that look like one. `activeLayer` is
  // `0..3 discrete` and was FOUR reachable positions across a whole dial (the
  // moog962 shape `faces-parity` failed twice), and its names already existed
  // in card markup; `octave` is `0..8` and the card painted its value as a bare
  // NUMBER, which the resting-text ruling deletes — so without names the dock
  // would show an anonymous nine-position dial and the player could no longer
  // tell what octave they were in. `c0..c8` is DERIVED from `midiForKey`'s own
  // arithmetic, so it costs zero NUMERIC_LABEL_EXEMPTIONS entries.
  'numpadPlus',

  // ── TEMPOLOCK (2026-08-29) — the beat-tracking clock, BORN FACED ─────────
  //
  // A new module, so there is no earlier surface to reach parity with: the
  // face
  // IS the surface. One ranked control (the BAND selector — three named
  // options, total by construction over its 0..2 discrete range, so
  // `paramCellKind` resolves segmented at the dock and a named knob in the
  // lane) over a `status-primitive` extension body carrying the LOCK and
  // BEAT lamps (EXTENSION_BODY_ROLES in face-rack-status-source.test.ts has
  // the full text-role argument).
  //
  // ⚠ THE TRACKED BPM IS DELIBERATELY NOT PAINTED. It is derived state — the
  // exact shape the resting-text rulings deleted fleet-wide, and TIMELORDE's
  // own face dropped its BPM footer under the same rulings — so the value
  // lives on the LOCK lamp's detail (aria-label/title), decided in the pure
  // tempolock-status-model and unit-tested there.
  //
  // `glyph: 'none'` is FORCED (the gatemaiden situation port for port):
  // outputs are gate/cv/gate, `primaryAudioOutPortId` matches only
  // `type === 'audio'`, so every other literal is a dead static binding.
  //
  // ZERO ATTEST: an audio def — `face`, `docs` and `options` never enter the
  // WebGL basis, and no video module moves.
  'tempolock',

  // ── BLOOD (2026-08-31) — the first GAME on the faceplate ─────────────────
  //
  // ⚠ THE INVENTORY SAID `bespoke-surface` AND BOTH OF ITS CLAUSES WERE FALSE.
  // It read: "a GAME: the card claims the keyboard while focused and its body is
  // the viewport. The knobs are incidental; the interaction is play, which no
  // ranked cell list expresses." The KEYBOARD half is true and is carried below.
  // The other two are not. `BloodCard.svelte` contains NO `<canvas>` in its
  // ~380 lines — that sentence describes DoomCard — so "its body is the
  // viewport" was about a different module; and "the knobs" is a plural for ONE
  // knob (GAIN), with `fillMode` painted by NOTHING at all. So the face does not
  // reduce this module's controls, it INCREASES them, and it adds the picture
  // the card never had. See the inventory entry, rewritten in this diff.
  //
  // ⚠ THE PROMOTION'S ONE REAL HAZARD IS THE BOOT, and it is the sharpest
  // instance of STOP 2 in the program. `extras.ensureLoaded()` — the call that
  // turns a BLOOD node from a dark scanline field into a running Build engine —
  // had EXACTLY ONE CALLER IN THE TREE and it was `BloodCard.svelte`. blood is
  // in neither half of `HEADLESS_MOUNT_LANE_TYPES` (no card-owned media element,
  // not a CARD_PRODUCER), so nothing keeps that card mounted off-screen after
  // promotion. A body that forgot to boot would ship a module that is DARK
  // FOREVER while the def, the registry, the shader and every face gate stayed
  // green. The boot is therefore extracted to `$lib/blood/blood-boot.ts` and
  // called by both surfaces, and it is proved THROUGH the face by
  // `blood-face-screen.spec.ts` and by `blood-audio-output.spec.ts`, which this
  // PR re-points onto the faceplate so the whole boot → keyboard → PCM → SCOPE
  // chain runs on the surface a player actually meets.
  //
  // ⚠ WHEN IT BOOTS IS UNCHANGED. The lane tile was a `ModuleShellPlaceholder`
  // and the card mounted only in the DOCK, so BLOOD has always started when the
  // dock full view opened. The body mounts in the same place.
  //
  // ⚠ NO `options[]` FOR `fillMode`, DELIBERATELY. LETTERBOX/FILL captions would
  // be a `params` edit on a def inside the WebGL attest basis — a real-GPU
  // re-attest plus a contract re-pin for two words — and `discrete 0..1` already
  // derives a toggle for free through `paramCellKind`. `face` and
  // `noUserControl` are both hash-transparent, so this promotion costs NO
  // attest and NO contract movement.
  //
  // ⚠ IT IS UNBASELINABLE, WITH A MEASURED ARGUMENT rather than "it's a game":
  // `FACES_WITHOUT_SCENES` in e2e/vrt/_shell-faces.ts carries it, and NOT a
  // `freezeIsNotASeam` — this def has no `freeze` param at all, and the gate
  // refuses that field when there is none.
  'blood',

  // ── TEXTMARQUEE (2026-08-31) — the roster's first RICH-TEXT EDITOR ───────
  //
  // ⚠ THE INVENTORY SAID `bespoke-surface` AND ITS FACTS WERE TRUE. It read:
  // "a RICH TEXT EDITOR: a contenteditable marquee with per-run colour and
  // formatting. Typing the text IS the module, and it is beyond a short-text
  // field." Every clause of that is accurate — and the CONCLUSION it drew is
  // the picturebox/painter/score shape, invalidated by a slot that did not
  // exist when it was written. A `fullViewBody` is not a CELL; it does not have
  // to be short, scalar or parseable. `ShellEntryCell` (#1509) is real and
  // shipped, and it is emphatically NOT the seam here — it parses one scalar
  // per cell, which a styled multi-paragraph document is not. The face does not
  // squeeze the editor into a field; it hands the editor the faceplate's full
  // width.
  //
  // ⚠ THE PROMOTION'S ONE REAL HAZARD IS THE MODEL WRITER. All four params
  // (ScrlX/ScrlY/PosX/PosY) only MOVE the ribbon; what it SAYS is
  // `node.data.richText`, and the only affordance in the tree that could write
  // it was `TextmarqueeCard.svelte`, which promotion stops the shipping shell
  // rendering. Thirteen of the card's fifteen `data-testid`s are that writer —
  // a live DOM Selection (align/B/I/U), three colour inputs, a twelve-entry
  // font `<select>`, a size range and the `contenteditable` itself — and ZERO
  // of them are expressible as a face cell. All thirteen move to the body.
  //
  // ⚠ AND THE RE-HOST IS NOT A MOVE, IT IS A SEMANTIC CHANGE UNLESS YOU STOP
  // IT. `serializeEditor` reads `getComputedStyle`, so the editor's CASCADE is
  // part of the persisted document: the card's `.editor` rule set
  // `color:#ffffff` and `white-space:pre-wrap`, and `.dock-ext-body` sets
  // neither and inherits the faceplate's `var(--text, #eef1f5)`. A body that
  // simply copied the markup would have written `#eef1f5` into every untouched
  // run of every rack anyone opened the dock on — Y.Doc-persisted, synced to
  // collaborators, and read back by every other reader of that run. The
  // serializer
  // is therefore extracted to `$lib/graph/textmarquee-editor` (OUTSIDE
  // `lib/video/**`, so it costs no attest) and both surfaces stamp
  // `EDITOR_BASE_STYLE` on the element explicitly instead of inheriting it.
  //
  // ⚠ NOT A PRODUCER, AND THAT IS ALREADY TRUE. The rasterize-and-push half
  // moved to `$lib/ui/media/extras-producers` on NODE lifetime in #1720, so
  // textmarquee is correctly absent from `CARD_PRODUCER_LANE_TYPES` and stays
  // absent. This body writes the MODEL and blits a preview.
  //
  // ⚠ NO `xyPads` FOR posX/posY, DELIBERATELY: a pad is dock-only and costs no
  // lane rank, so folding posY into posX would halve what the LANE paints, to
  // buy a gesture for the one pair the def's own docs calibrate for LFO sweep.
  //
  // ⚠ ZERO ATTEST AND ZERO CONTRACT MOVEMENT, MEASURED not assumed: `face` is
  // hash-transparent and comments are stripped by `attest-code-basis`, and
  // `scripts/webgl-attest-hash.sh` returns the SAME hash with this diff applied
  // as without it. No `params` field is touched, so contract-lock does not move
  // either.
  'textmarquee',
  // ── SKIFREE (2026-08-31) — the promotion whose VALUE IS TWO SHIPPING BUG
  //    FIXES, and the face is what makes them reachable ────────────────────
  //
  // ⚠ TWO LIVE DEFECTS, BOTH FOUND BY READING AND BOTH INVISIBLE TO EVERY GATE
  // IN THIS REPO, are repaired in the same diff. Neither is a cost of
  // promoting; both were what a player got on `main`.
  //
  //   1. THE PICTURE WAS CROPPED ON EVERY RETINA DISPLAY. `SkiFree.create()`
  //      overwrites the canvas it is handed — `canvas.width = width * dpr` —
  //      so the source is 640x640 at DPR 2 while `SkifreeCard`'s visible canvas
  //      is 320x320, and its three-argument `drawImage(src, 0, 0)` painted the
  //      source at NATIVE size into a quarter of the area. The player saw the
  //      TOP-LEFT QUADRANT with the skier in the corner. ⚠ NO GATE CAN SEE
  //      THIS: Playwright and VRT both run at `deviceScaleFactor: 1`, where the
  //      two numbers coincide and the bug does not exist. Fixed on BOTH
  //      surfaces with a nine-argument draw whose destination is derived from
  //      `src.width/height`, plus a named `EXEMPT_CALLS` entry.
  //   2. STEERING HAS BEEN BROKEN SINCE #2192. `controller.enableMouse(el)`
  //      attaches its listeners to `el` but computes
  //      `canvas.getBoundingClientRect()` against the FACTORY's canvas — which
  //      that PR made DETACHED, by design — so every field is 0 and
  //      `e.clientX - rect.left` fed raw VIEWPORT coordinates into a 0..320
  //      space. The skier pinned itself to an edge. Both surfaces now map their
  //      OWN element's rect through the def's pure `pointerToCanvasCoord`;
  //      `enableMouse` has no caller left in the tree.
  //
  // ⚠ `order: []` IS LEGAL AND IS THE FLIPPER SHAPE, NOT THE JOYSTICK ONE. The
  // #1974 clause refuses a face that RANKS controls and then resolves to zero
  // cells at the tier the player is looking at; its own exclusion names
  // `flipper` (`params: []`) and `videoOut` (`order: []` with a picture) as the
  // honest case, and skifree — `params: []`, contract-lock has zero `param`
  // rows — is the third. ⚠ THE CONSEQUENCE IS THAT THE CLAUSE `continue`s PAST
  // THIS FACE BEFORE MEASURING ANYTHING, so nothing else in CI would notice the
  // lane regressing to a title bar and a jack rail. `skifree-face-model.test.ts`
  // pins the `tileBody`'s EXISTENCE for exactly that reason.
  //
  // ⚠ THE STANDING REFUSE-SPEC'S LEAD BLOCKER WAS ALREADY DEAD.
  // `evidence/archive/2026/2026-08-24-bespoke-wave5/skifree/spec.md` refused
  // this face on three legs, and B1 ("promotion DELETES THE GAME — the engine
  // lives on the card") was TRUE WHEN WRITTEN and was retired by #2192
  // (868ddb9ee), which
  // moved the bundle load, the controller and its disposal into the FACTORY on
  // node lifetime. B3 (no determinism seam) survives and is discharged
  // honestly, as a `FACES_WITHOUT_SCENES` entry with the measurement in it
  // rather than a VRT mask. B2 is the `order: []` question above.
  //
  // TWO EXTENSION SLOTS, because the shell has nothing of its own to paint for
  // this module on either surface: `glyph: 'none'` is FORCED (no `type: 'audio'`
  // output, so every live glyph literal resolves `{kind:'static'}`; and
  // `hasVideoSurface` is `domain === 'video'` while this is an audio def with a
  // video PORT). `fullViewBody` is the steerable slope — the module's only
  // direct-manipulation instrument; `tileBody` is the read-only lane picture,
  // without which the tile is strictly worse than the placeholder it replaces.
  //
  // ⚠ AND THE THING PROMOTION REPLACES IS A BLANK TILE, NOT A CARD. skifree is
  // not in `NON_SHELL_LANE_TYPES`, is not a `CARD_PRODUCER` and is not in
  // `HEADLESS_MOUNT_LANE_TYPES`, so `laneRenderKind` already returned
  // 'placeholder' and the shipping shell mounted no skifree surface at all
  // while the game ran and fired its gate underneath.
  //
  // THE CARD'S HUD ROW IS DELETED, NOT MOVED: `{distance}m · lives {n} ·
  // CV|MOUSE|IDLE · GAME OVER` is a measurement, a count, a state word and a
  // status banner in DOM chrome beside the picture — none of the four permitted
  // resting-text roles. The numbers survive as the bundle's own in-canvas
  // InfoBox (the game's artwork) and on the frame's `aria-label`; the control
  // mode survives as two `StatusLed` lamps with STATIC captions.
  //
  // ZERO ATTEST: an audio def, and no skifree file is in `WEBGL_PATHS`.
  // ZERO ART: `ART_EXCLUDED`, and the module has no audio output at all.
  // CONTRACT UNCHANGED: `face` is not in contract-lock and no port or param
  // moves; the `docs` re-authoring is the only reason `docs:accept` runs.
  'skifree',
  // ── AUDIO IN (2026-08-31) — the rack's SOURCE FROM OUTSIDE ───────────────
  //
  // `audioOut`'s twin, one wire earlier, and built to the same narrow shape:
  // one ranked param (`gain`, a fader), one extension, no pages. What it does
  // NOT share with its twin is the interesting part.
  //
  // ⚠ THE INVENTORY'S THIRD CLAUSE WAS ALREADY FALSE WHEN THIS PR OPENED. The
  // entry read: "a hardware CAPTURE BINDER: a live enumerateDevices roster
  // (service state, not node state, so no selector cell projects it), a
  // permission/status flow with five failure states, and a getUserMedia stream
  // THE CARD STARTS AND STOPS WITH ITS OWN LIFETIME." The first two clauses are
  // true and are what the extension body answers. The third had been false since
  // #1590 — `node-audio-input-registry.svelte.ts` says in its own header that
  // "the card ADOPTS and READS; it never CREATES or DESTROYS", and
  // `AudioinCard.svelte` carried the matching "⚠ NO `stopStream()` HERE" banner.
  // It is corrected in the inventory in this diff rather than left to be
  // re-derived by whoever reads it next.
  //
  // ⚠ AND THE PROMOTION STILL HAD TO MOVE THREE THINGS, which is why the false
  // clause mattered: it named the ONE thing that had already moved and was
  // silent about the three that had not. All three lived in
  // `AudioinCard.svelte`'s own `onMount` and would have died with it —
  // `audioIn` is in neither `DOM_SOURCE_LANE_TYPES` nor
  // `CARD_PRODUCER_LANE_TYPES`, so `needsHeadlessSourceMount` is FALSE and no
  // `<HeadlessSourceHost>` keeps a copy alive the way it does for `cameraInput`:
  //
  //   1. `nodeAudioInput.adopt(id, engineCtx)` — without it `request()` returns
  //      IDLE and `view()` reads idle forever, so the module would have been
  //      inert AND silent;
  //   2. the initial `enumerateDevices()` + the `no-inputs-found` status + the
  //      returning-visitor auto-acquire;
  //   3. the `devicechange` subscription.
  //
  //   (1) and (3) are now `$lib/audio/input-device.svelte.ts` (the input-side
  //   twin of the `output-device` seam `audioOut`'s promotion authored) plus
  //   `$lib/ui/modules/audioIn/audio-in-actions.ts`, and every surface was
  //   moved onto them in the same diff.
  //
  // ⚠ THE IRREVERSIBLE HAZARD IS THE SECOND SURFACE, and it is why this face
  // ships `beginAutoAcquire`. Before promotion exactly one component ever ran
  // the unattended acquire. A faced AUDIO IN has three, two of which can be
  // mounted simultaneously — and `request()` calls `#releaseTracks` FIRST, so
  // two auto-acquiring surfaces would stop each other's tracks mid-performance.
  // `MediaStreamTrack.stop()` cannot be undone. The claim is atomic, on the
  // REGISTRY (node lifetime), and it is once-per-node rather than once-per-mount
  // so a re-expand cannot re-open an input the player deliberately STOPPED.
  //
  // ⚠ A `tileBody` IS NOT OPTIONAL HERE, and `cameraInput` is the evidence: it
  // shipped `fullViewBody` alone, and the lane tile could neither pick a device
  // nor START one — which reached the owner as "no video until it's expanded".
  // ENABLE is the ONLY route to a first `getUserMedia` grant, so on this module
  // the same omission would put a rack's microphone one expand away from
  // existing at all.
  //
  // ⚠ IT KEEPS A LANE PICTURE, and it is the only device binder in its wave that
  // can. Two real `audio` outputs ⇒ `primaryAudioOutPortId` resolves
  // `audio_l_out` ⇒ `glyphBinding` returns a live `live-audio` binding, so the
  // tile paints what is actually arriving. Its twin cannot: `audioOut` declares
  // `outputs: []`, which is the same structural fact that forces `glyph: 'none'`
  // there.
  //
  // ⚠ TWO RESTING READOUTS ARE DELETED FROM THE FACE, NOT HIDDEN: the card's
  // eight-word STATE LABEL (`idle`/`active`/`permission denied`/…) and its
  // `stereo`/`mono` CHANNEL BADGE. Both are derived values painted outside a
  // control. They survive as `StatusLed` `detail` — one sentence, on
  // `aria-label` and `title` — through the pure `audio-in-status.ts`, which is
  // where the eight-state machine now lives and where it is negative-controlled.
  // (The resting-text rulings govern FACES, which is why the state machine had
  // to move out of a template and into a pure module to survive the promotion.)
  //
  // ⚠ ITS BLAST RADIUS IS EVERY USER AT ONCE. `pinned-audioIn` is canvas-hidden
  // and the 🎧 topbar tray is its ONLY surface; `Canvas.svelte` already wires
  // `workflowAudioInFace` through `dockRailRendersFace`, so this name flips that
  // tray from the verbatim card to the faceplate for everybody in the same
  // commit. `workflow-audio-io-face.spec.ts` is written to flip WITH it (it
  // reads `strictFace` off the manifest rather than typing an expectation), and
  // its `audioin-device-select` legacy-only marker is why neither body may reuse
  // that testid.
  //
  // ⚠ CHROME CAPS THIS DEVICE AT TWO CHANNELS (measured against a real ES-9:
  // `getCapabilities().channelCount` → `{max: 2}`, and `channelCount:{exact:4}`
  // throws `OverconstrainedError`). Nothing in this face implies more — there is
  // no channel picker, no per-channel trim and no third lamp.
  //
  // ⚠ ZERO ATTEST, and no contract movement. An audio def; `face` is
  // hash-transparent by construction and never enters the WebGL basis; both
  // bodies are DOM with no drawing surface at all, so nothing enrols. `docs`
  // moved (three sentences that described the card as the owner), which is a
  // `docs:accept` re-pin and not a port or param change.
  'audioIn',
  // ── CONTROL SURFACE (2026-09-01) — the FIFTH meta-domain face, the
  //    second-to-last module to leave NON_SHELL_LANE_TYPES, and the first
  //    promotion that is an OWNER-APPROVED LANE-TIER CHANGE rather than a
  //    lateral move ───────────────────────────────────────────────────────────
  //
  // electraControl's dynamic sibling: a free-form panel of POINTERS to other
  // modules' controls, grouped per source module, filled by right-clicking any
  // MIDI-assignable knob anywhere in the rack. A binding is {moduleId,
  // paramId} — never a copy — so a proxied knob reads and writes the SOURCE
  // node's live param and shares its MIDI key.
  //
  // ⚠ THE PROMOTION IS A DELETION AND A PRECONDITION, exactly as for
  // electraControl: `NON_SHELL_LANE_TYPES` short-circuits `laneRenderKind`
  // BEFORE `migrated` is read, `FACES` is asserted EQUAL to this set in both
  // directions, and `bootWithFace` waits on a `module-shell` testid a
  // carved-out type never renders. Membership and promotion cannot coexist.
  //
  // ⚠ THE STOP-1 ANSWER IS THE ONE THIS SET PREVIOUSLY RECORDED AS A REFUSAL,
  // and the refusal expired on a platform fact: the 360–760 px free-growing
  // board cannot be a 192 px lane tile, controlSurface is NOT pinned (no
  // drawer escape), and that measurement was taken BEFORE `tileBody` existed
  // (#2242). The lane tile now carries the LOCK — the module's one OWN
  // control, `node.data.locked`, a ranked toggle cell — plus a `tileBody`
  // strip of live bound-source colours, and the board is one Expand away in
  // the dock full view. OWNER-APPROVED 2026-08-31 (owner-decisions item 10, on
  // the electraControl / semantic-zoom precedent), with a mandatory owner
  // preview of the COMPACT tier before merge. This flips the lane for every
  // existing controlSurface in every saved patch at once.
  //
  // ⚠ THE INVENTORY `why` WAS FALSE IN ITS LOAD-BEARING CLAUSE — "it has no
  // params of its own to rank". The LOCK is a node-data-backed control of its
  // own, and matrixMix/electraControl had already refuted the zero-rankable
  // framing. Same stale-`why` class as the seven promotions before it;
  // corrected in the inventory note in this diff.
  //
  // ⚠ THE STOP-2 IS THE PRUNE, and it is the ES-9 shape one seam later:
  // `pruneSurfaceDangling` had exactly ONE production caller — the card's
  // `$effect` — and controlSurface is in neither half of
  // `HEADLESS_MOUNT_LANE_TYPES`, so a promotion that only built the board
  // would have stopped it silently with every registry test green (a dangling
  // binding lingers in node.data; the next Electra flash emits a dead
  // control). It rides the `tileBody` — mounted whenever the node is on
  // canvas, dock open or not — and the e2e asserts it WITH THE DOCK CLOSED.
  //
  // ⚠ EVERY PROXIED KNOB IN THE BODY PASSES AN EXPLICIT `testid`. `Knob.svelte`
  // emits `control-<paramId>` whenever `paramId` is passed (and `paramId` is
  // the MIDI-learn key, so it must be passed), and faces-parity asserts exact
  // multiset equality against this def's params — `[]` — so ONE bound proxy
  // without the override fails the whole face. The same latent failure existed
  // in the shipped `ElectraGridBody` (green only because the sweep never binds
  // a slot) and is fixed in the same diff.
  //
  // ⚠ THE USER-DOCKED RESIDUAL THIS ENTRY RECORDED IS CLOSED. It read: "a
  // user-docked controlSurface keeps mounting its verbatim pre-promotion
  // surface in the dock rail (the tray rule requires `pinned`), and that
  // surface is `DYNAMIC_SIZED`, so the free-growing board survives promotion
  // unmodified there." The owner reported that residual as a P0 on 2026-09-03
  // (on
  // cameraInput, the same shape): a docked promoted module painting its
  // pre-promotion card. `pinned` is no longer part of the rule, so a docked
  // node's rail occupant is the face and the board is one Expand away, exactly
  // as it is from the lane. (This used to add that with 3+ surfaces the
  // boards evicted each other, because the dock held two panes at most. The
  // limit is gone — owner request 2026-12-21 — so every board can be open at
  // once and the dock scrolls sideways.)
  //
  // ZERO ATTEST: a meta def — no engine node, no basis file, and both bodies
  // are DOM with no drawing surface. CONTRACT MOVED: `controlFamilies` ARE
  // projected into the contract signature, so the one-member LOCK family is a
  // `docs:accept` + contract-lock re-pin (the ptzcam-class cost the wave plan
  // budgeted).
  'controlSurface',

  // ── JOYSTICK (2026-09-01, face-program wave 3) — the #1974 refusal's own
  // module, promoted WITHOUT weakening the gate that carries the refusal ─────
  //
  // For two years of program history this module WAS the zero-lane-controls
  // counterexample: two params, both axes of one pad, so a face declaring
  // `xyPads` resolves to ZERO lane controls (`laneOrder` drops the anchor,
  // `foldedOrder` drops the partner) and `module-face-lint`'s
  // lane-paints-something clause denies it — with a fixture of exactly that
  // shape as its permanent negative control.
  //
  // ⚠ THE PROMOTION IS THE OWNER'S TWO-ORDINARY-CELLS FALLBACK (2026-08-31,
  // owner-decisions item 2), chosen over teaching the lint to credit a
  // `tileBody` (a gate edit the 2026-08-25 ruling reserves to the owner). The
  // face declares NO `xyPads`: `pos_x`/`pos_y` rank as two plain bipolar knob
  // cells, so the lane clause is satisfied honestly — the tile really paints
  // both — and the real pad (jump-to-point, capture, Y flip, tracked
  // rAF-coalesced commits, double-click re-centre, #1963 no-snap-back) is the
  // `joystick` extension's `fullViewBody` at the head of the dock.
  //
  // ⚠ THE STATED COST (the twotracks redundancy): the dock shows the pad AND
  // the two knobs beneath it — two operable surfaces over one pair of params.
  // The knobs are the parity-credited cells and the MIDI-learn / Electra /
  // control-surface anchors (a per-axis assign the hand-rolled card never
  // had); the pad carries NO `control-*` anchor and NO `data-control-params`,
  // or faces-parity would count each axis twice and `face-xy-body-source`'s
  // inverse leg would refuse the undeclared pad. Pinned both ways in
  // `joystick-face-model.test.ts`.
  //
  // ⚠ THE NEGATIVE CONTROL SURVIVES THIS PROMOTION BY CONSTRUCTION: the lint's
  // fixture (`joystick-shaped-fixture`) is a synthetic literal of the OLD
  // pad-only shape, not a read of this def, so promoting the real module
  // changes nothing about what the gate denies. The deleted readout is the
  // card's `x: 0.00 / y: 0.00` row (owner-decisions item 11): the face paints
  // no decimals anywhere — values live on the pad's `aria-label` and the knob
  // cells' `aria-valuetext`.
  //
  // ⚠ ZERO ATTEST, and no contract movement: an audio def, `face` is
  // hash-transparent by construction, the body is DOM with no drawing surface,
  // and no docs sentence moved.
  'joystick',
  // ── VIDEOBOX (wave 3, 2026-09-01) — the FILE PLAYER ──────────────────────
  //
  // tvLibrarian's exact face shape on the def its audio plumbing was copied
  // from: ONE ranked param (`gain`, a fader — unity at the midpoint of a 0..2
  // throw), `glyph: 'none'` (a REAL choice: two `audio` outputs mean any other
  // literal binds a LIVE VU of the film's soundtrack where the module's own
  // picture belongs), one `noUserControl` bridge cache (`cv_play_trigger`,
  // writer 'cv-port' — the only legal value, `play_trigger` declares
  // `paramTarget`), no pages, and a `fullViewBody` extension carrying
  // everything gesture-shaped.
  //
  // ⚠ THE INVENTORY'S BLOCKER WAS ALREADY DISCHARGED WHEN THIS PR OPENED. The
  // entry read `needs-media-controller` and "the card still creates and
  // attaches the source" — false since LEG-02 P1 (#1511): `attachExternalSource`
  // does not appear in `VideoboxCard.svelte`, and the attach, audio wire,
  // saved-handle restore, 500 ms drift loop, 33 ms gate loop and sync→element
  // application are all `node-video-source-registry`'s, on NODE lifetime. The
  // second stale fact is the one that decided the old disposition: `gain` used
  // to be a param nothing wrote and nothing read; #2189 wired `uGain`, so the
  // module now has exactly one honest control to rank. Both corrected in the
  // inventory in this diff.
  //
  // ⚠ THE STOP-2 IS THE FILE SYSTEM ACCESS HANDLE ACQUISITION, ported VERBATIM
  // into the body. `showOpenFilePicker` / `getAsFileSystemHandle` are honoured
  // only inside a real user gesture and the native `<input type=file>` cannot
  // hand back a `FileSystemFileHandle` — so a body built on the input alone
  // would never persist a handle, never restore a file on rack reload (the
  // card header calls that restore "the headline of this conversion"), never
  // set `pendingHandleName`, and would ship the re-allow overlay as
  // permanently unreachable dead code while `docs.explanation` promises it
  // works. `videobox-face-model.test.ts` pins the port at source.
  //
  // ⚠ THE BODY BLITS AND NEVER ADOPTS. The node-owned `<video>` has ONE parent
  // and an owner that is not this body; the blit is also strictly more honest,
  // because the engine output is what `gain` scales and what downstream
  // receives. The engine frame's anamorphic 16:9-into-4:3
  // upload is blitted AS-IS per the 2026-08-31 owner decision (§3): consistent
  // with the fleet, and the upload aspect is a separate, already-reported
  // platform defect — not letterboxed around here.
  //
  // ⚠ THIS PR ALSO CARRIES THE `collapse-keeps-playing.spec.ts` REPAIR (the
  // wave-3/wave-4 pairing constraint): a blitting body means the node-owned
  // `<video>` never enters the dock pane, so the sweep's dock-scoped queries
  // are re-pointed document-wide with a negative leg (a FACED member's element
  // is NOT in the dock). Without the repair the sweep reports a green SKIP and
  // an owner-P0 regression guard silently disappears.
  //
  // ⚠ ONE RESTING READOUT IS DELETED, NOT HIDDEN: the card's `0:04 / 2:00`
  // time line (a derived value painted outside a control). Position survives
  // on the seek slider itself and on its `aria-valuetext`. The rack-tile
  // corner resize also does not carry to the lane (dock-only now), and
  // fullscreen becomes an engine-resolution readback rather than the
  // native-res element — named at owner preview.
  //
  // ZERO ATTEST: `face` / `noUserControl` / `docs` are hash-transparent by
  // construction (attest-code-basis) and no param, port or factory code moves.
  // CONTRACT UNCHANGED: no controlFamilies, no new params. `docs:accept` runs
  // because the explanation's card-ownership prose was stale (LEG-02).
  'videobox',
  // ── PEERTUBE (wave 4, 2026-09-01) — the FEDIVERSE SEARCH BROWSER ─────────
  //
  // tvLibrarian's face shape on the def that SHARES ITS CONTROLLER: ONE ranked
  // param (`gain`, a fader — unity at the midpoint of a 0..2 throw),
  // `glyph: 'none'` (a REAL choice, not a forced one: two `audio` outputs mean
  // any other literal resolves to a LIVE binding and the dead-glyph clause
  // stays silent while a VU of the film's soundtrack competes with the module's
  // own picture for the tile), two `noUserControl` bridge caches
  // (`cv_play_trigger` / `cv_next_trigger`, writer 'cv-port' — the only legal
  // value, since both gate inputs declare `paramTarget`), no pages, and a
  // `fullViewBody` extension carrying the browse surface.
  //
  // ⚠ THE INVENTORY'S BLOCKER WAS ALREADY DISCHARGED AND THE ENTRY SAID SO
  // ITSELF. It read `needs-media-controller` plus "⚠ ITS SOURCE IS NO LONGER
  // CARD-OWNED (LEG-02 P3, #1511) … The blocker stays because it is
  // ALL-OR-NOTHING: its probe is HEADLESS_MOUNT_LANE_TYPES being EMPTY, and
  // archivist, cameraInput and loopback are still in it." That is a category
  // error: a registry-wide probe is not a fact about THIS module, and
  // `cameraInput` and `loopback` are both `generic-face` TODAY with that same
  // blocker outstanding. peertube does not even pay the headless-host tax it
  // was being charged for — it left `DOM_SOURCE_LANE_TYPES` in the same phase.
  // Corrected in the inventory in this diff.
  //
  // ⚠ THE BODY IS LOAD-BEARING, NOT ADDITIVE, AND MORE SO THAN VIDEOBOX'S.
  // videobox's body rescues a file picker; this one rescues the ONLY WAY TO
  // NAME A VIDEO. peertube is in neither half of `HEADLESS_MOUNT_LANE_TYPES`,
  // so under the shell no card is mounted anywhere: without this file a
  // promoted peertube would be a search browser with no search box.
  //
  // ⚠ THE ROSTER CANNOT BE A `selector` CELL, for the tvLibrarian reason:
  // `ShellSelectorCell.options` is a pure synchronous `(node) => Option[]` and
  // this roster is a runtime Sepia Search fetch with its own loading, error and
  // empty states. Persisting it into `node.data` to make it expressible would
  // sync a volatile third-party payload into every saved rack.
  //
  // ⚠ ONE DEAD CONTROL IS DELETED RATHER THAN CARRIED FORWARD: the card's
  // "instance (optional)" input wrote `node.data.instanceHost` and NOTHING read
  // it — `buildSearchUrl(query, { count, start })` takes no host and
  // `fetchCatalogue` never looks at `data`. The def's `docs.explanation` and
  // `module-manifest.ts` both claimed it scoped/biased the search; both are
  // corrected here. ⚠ THE `PeerTubeData.instanceHost` FIELD ITSELF IS KEPT: it
  // is a TYPE declaration in `peertube-query.ts`, which is in the WebGL attest
  // basis and where type declarations are deliberately NOT hash-transparent —
  // deleting it would buy a real-GPU re-attest window for a dead field that
  // still sits in saved racks. Named rather than silently paid.
  //
  // ⚠ ONE RESTING READOUT IS DELETED ON EVERY SURFACE, NOT HIDDEN: the
  // `peertube-now-playing` line (the selected video's name, restated outside
  // every control). It moves to the picture's `aria-label`. ⚠ ITS SOURCE IS
  // `selectionLabel`, NOT THE ROSTER, and
  // that is the one place this differs from tvLibrarian's identical deletion:
  // `PEERTUBE_PROFILE.autoLoadCatalogue` is FALSE, so a reloaded rack restores
  // the selection with an EMPTY catalogue and no highlighted row to be the
  // painted answer. The controller publishes `selectionLabel` from `node.data`,
  // which survives that state.
  //
  // ⚠ THE ATTRIBUTION ANCHOR IS KEPT (owner question §5.7 of the wave plan,
  // recommended default): `https://<host>/w/<uuid>` is a navigational CONTROL,
  // not a readout — the only route from a playing federated video to the
  // creator's page, and now the only place the instance host is named at all.
  // The PeerTube / Sepia Search legal disclaimer is kept for the same reason
  // tvLibrarian's is, and this is the cohort question that entry named.
  //
  // ZERO ATTEST: `face` / `noUserControl` / `docs` are hash-transparent by
  // construction (`attest-code-basis.ts`), no param, port or factory code
  // moves, and the two new Svelte files are not in the basis (only
  // CubeVizSurface and WavesculptVizSurface are). Verified by measuring
  // `webgl-attest-hash.sh` before and after. CONTRACT UNCHANGED: no
  // controlFamilies, no new params. `docs:accept` runs because the
  // explanation's instance-host and card-ownership prose was false.
  'peertube',
  // ── MAPPY (wave 4, 2026-09-01) — THE PROJECTION MAPPER ───────────────────
  //
  // Two ranked params (`showGrid`, a Toggle; `surfaceCount`, a six-state
  // roster), two ranked control families (import map / export map), two bands,
  // `glyph: 'none'` (FORCED — mappy declares no audio output, so every other
  // literal resolves a dead `{kind:'static'}`; the tile picture comes from
  // `hasVideoSurface`), and a `fullViewBody` carrying the module itself.
  //
  // ⚠ THE INVENTORY'S CONCLUSION WAS FALSE AND THE FALSE CONCLUSION HAD
  // PROPAGATED INTO A GATE. The entry read "direct geometry manipulation is the
  // entire module", and `dock-tray-shrink-to-content.spec.ts` quoted it to pin
  // mappy's un-migrated status as a DURABLE PROPERTY rather than a queue
  // position. The first clause is a fair description of the corner pin and is
  // exactly what the `fullViewBody` slot is for; what it is NOT is a statement
  // that the module has nothing rankable — mappy declares TWO real params the
  // card paints as a GRID button and a +/− stepper. That spec is re-pointed in
  // this diff onto the #2299 forced-placeholder seam, which asks for the
  // un-migrated RENDER PATH instead of depending on any module still being on
  // it (the owner's ruling: everything migrates, so a durable un-migrated
  // subject may not exist).
  //
  // ⚠ THE INERT-CONTROL TRAP, and it would have shipped GREEN AND BROKEN. The
  // factory PREFERRED a `node.data` mirror over the param for BOTH of these,
  // while every generic shell cell writes the param alone. On a fresh node the
  // faceplate would have worked; on any node a map import or a collaborator
  // had touched, the mirror was present and the
  // GRID toggle and SURFACES control would have been DEAD — with the params
  // declared, the cells rendered and faces-parity's `readParam` oracle watching
  // the param move. The mirror is deleted in both directions and every reader
  // (factory, card, MAP editor, map export) now reads the param;
  // `SHELL_PARAM_WRITES.mappy` makes the count's write the same write the
  // card's `+` makes, so a newly-live surface still drops in as a staggered
  // inset quad rather than a full-frame duplicate nobody can grab.
  //
  // ⚠ THIS IS THE PROGRAM'S ONE GPU RE-ATTEST, and it is spent on two `curve`
  // corrections that are FUNCTIONAL (the `frametable.ts` precedent):
  // `showGrid` and `surfaceCount` were declared `linear`, so `looksLikeToggle`
  // was false and the faceplate would have painted a continuous 200 px drag
  // over a two-state override and a fractional surface count. `curve` IS in the
  // contract signature, so this is `docs:accept` + contract-lock review as well.
  // No gate could have caught the mis-declaration: module-face-lint's
  // switch-classification leg only reaches params that are ALREADY
  // `0..1 discrete`. `showGrid` is registered in `ACKNOWLEDGED_LATCHING` — it
  // is a persistent re-alignment override, not a press-pad.
  //
  // ⚠ ONE ADDITION BEYOND THE PLAN, ARGUED: `surfaceCount` gains a 1..6
  // `options` roster. The card paints the live count as a number
  // (`mappy-count-n`), and a param earns a painted readout only when it
  // declares `options` or `landmarks` (`paintsReadout`), so a bare discrete
  // param would have left the LANE tile with a numberless dial — a parity
  // deletion the dock-only body cannot repair. The roster is NOT projected into
  // the contract (only `id min..max curve default units` is), so it adds no
  // contract-lock line, and it rides the attest window the curve fix already
  // opened.
  'mappy',
  // ── VIDEOVARISPEED (wave 4, 2026-09-01) — the VARISPEED FILE PLAYER ──────
  //
  // The videobox shape one module along, on a def that shares its audio
  // plumbing: `glyph: 'none'` (again a REAL choice — two `audio` outputs mean
  // any other literal binds a LIVE VU of the clip's soundtrack where the
  // module's own picture belongs), NINE `noUserControl` bridge caches, no
  // pages, and a `fullViewBody` extension carrying everything gesture-shaped.
  //
  // THREE ranked keys rather than videobox's one, because a player genuinely
  // turns three things: SPEED, and the two ends of the window. START and END
  // are `fader`s — the card has always drawn them as horizontal ranges, so the
  // primitive is preserved rather than substituted. SPEED is deliberately NOT
  // a fader: its law is an asymmetric analog-clock face (full-left −4×, twelve
  // o'clock +1×, full-right +4×) that a rotary reads and a linear throw does
  // not, and swapping the primitive on the headline control is a look change,
  // not parity.
  //
  // ⚠ NO `pages`, AND THE PLAN THAT SCOPED THIS PROMOTION ASKED FOR TWO. Three
  // cells is not control-heavy; the 2026-08-19 ruling forbids padding pages to
  // manufacture a tab rail, so the split is dropped and this is the correction.
  //
  // ⚠ THE INVENTORY'S BLOCKER WAS STALE IN ITS FIRST CLAUSE AND ALIVE IN ITS
  // SECOND, WHICH IS WHY THIS PR IS BIGGER THAN VIDEOBOX'S. "Over a card-owned
  // video source" has been false since LEG-02 P2 (#1511): the elements, the
  // attach, the audio wire, the transport, the 33 ms CV poll, the gate-driven
  // slot switch, the seven virtual playheads and the crop push are all
  // `node-varispeed-registry`'s. But that registry imported neither
  // `video-file-store` nor `video-export-registry` and could not load bytes at
  // all — the LOADER, the slot-0 and per-slot saved-handle restores, the
  // multi-slot export resolver and the crop ASPECT RE-FIT were still card
  // `$effect`s. So this PR moves those four as well, and the module's own
  // registry header (which claimed two of them a wave early) is corrected.
  //
  // ⚠ THAT MOVE IS A REPAIR, NOT A PROMOTION COST. videovarispeed is in
  // NEITHER `DOM_SOURCE_LANE_TYPES` NOR `CARD_PRODUCER_LANE_TYPES`, so it gets
  // no `<HeadlessSourceHost>` and the default shell mounts no card anywhere —
  // `node-source-videovarispeed.spec.ts` says so outright ("an ordinary rack
  // has no videovarispeed card mounted anywhere at all"). The card's `$effect`
  // on `fileMeta.handleId` is nevertheless the DOCUMENTED delivery mechanism
  // for three writers outside the module: the Loaded-Assets picker spawn
  // (`asset-spawn.ts` — videovarispeed is the module spawned for EVERY video
  // asset), `runAssetRebindSweep`, and the perf-zip restore in `Canvas.svelte`.
  // All three were already dock-gated on `main`: drop a video into the asset
  // picker, never open the dock, and nothing loads. Same for the EXPORT half —
  // a rack whose varispeed was never docked exported none of its seven slots'
  // bytes. Four regression legs in `node-varispeed-registry.test.ts` pin it,
  // positive-controlled (removing the move reddens seven).
  //
  // ⚠ THE STOP-2 IS THE FILE SYSTEM ACCESS HANDLE ACQUISITION, ported VERBATIM
  // into the body, exactly as videobox's was. `showOpenFilePicker` /
  // `getAsFileSystemHandle` are honoured only inside a real user gesture and
  // the native `<input type=file>` cannot hand back a `FileSystemFileHandle` —
  // a body built on the input alone would never persist a handle, never
  // restore a clip on reload, never set `pendingHandleName`, and would ship the
  // re-allow overlay as unreachable dead code.
  //
  // ⚠ THE BODY BLITS AND NEVER ADOPTS. The node-owned `<video>` has ONE parent
  // and an owner that is not this body; the blit is also more honest, because
  // the engine output is what the CROP output windows and what downstream
  // receives, letterboxed exactly as they see it.
  //
  // ⚠ THE 7-SLOT BANK IS AN ALWAYS-VISIBLE SECTION, NOT A RIGHT-CLICK SHEET.
  // On the card "Load multiple…" was opened by a whole-card `oncontextmenu`,
  // which a faceplate cannot reuse: right-click is claimed PER-CONTROL by
  // `ControlContextMenu` (MIDI-learn / automation). An affordance whose only
  // opener belongs to another owner has no opener.
  //
  // ⚠ ONE RESTING READOUT IS DELETED, NOT HIDDEN: the card's `0:04 / 2:00`
  // time line — a derived value painted outside every control, the same one
  // videobox deleted. Position survives on the seek slider and its
  // `aria-valuetext`. The SPEED multiplier is KEPT and moves body-side beside
  // the scrubber (owner decision 2026-08-31 §8): it is the reading of the
  // asymmetric clock-face law that the knob's angle alone cannot give, and
  // painting it through a `ParamDef.format` would edit an in-basis `params`
  // array and cost a real-GPU re-attest for a readout.
  //
  // ZERO ATTEST: `face` / `noUserControl` / `docs` are hash-transparent by
  // construction (attest-code-basis) and no param, port or factory code moves;
  // the controller lives under `lib/ui/**`, outside the basis. CONTRACT
  // UNCHANGED: no controlFamilies, no new params. `docs:accept` runs because
  // the explanation's card-ownership prose was stale.
  'videovarispeed',

  // ── MOOG 956 RIBBON (2026-09-02) — the ONE-POINTER GESTURE, and the first
  // face whose extension body exists for an ARITY the cell grid cannot
  // express ────────────────────────────────────────────────────────────────
  //
  // The inventory refused this module with "the playable strip — press position
  // and gate — IS the module, and a 1-D touch surface is not a knob". The
  // second clause is TRUE and the conclusion was wrong, which is now the
  // recurring shape of these refusals. What a knob cannot express is not the
  // POSITION — a 0..1 throw is a fader, exactly — but the GESTURE: one pointer
  // stroke that writes `pos` AND raises `gate`, slides with the gate standing,
  // and on release drops the gate while LEAVING the pitch. Two cells reach
  // every value that gesture reaches; what they cannot do is reach them
  // TOGETHER, which is the same distinction `ModuleFace.xyPads` records for a
  // 2-D pad one arity up. So the gesture is the module's own surface and every
  // param still ranks as an ordinary cell beneath it — the joystick shape
  // (owner decision 2026-08-31 item 2) applied to a 1-D instrument.
  //
  // ⚠ IT IS THE FIRST PROMOTION IN THIS PROGRAM TO SHIP `tileBody` FOR A
  // PARITY HOLE RATHER THAN A PICTURE, and the hole is arithmetic:
  // `faceTierCap('compact', 'none')` is 3, so the compact lane tile paints
  // `pos`/`scale`/`offset` and `gate` — one of the module's two OUTPUTS —
  // would be reachable only by zooming to `full` or opening the dock. A tile
  // that can set a pitch and not sound it is not the module. Ranking `gate`
  // into the top three instead would trade `offset` away AND still split one
  // stroke into two gestures. Same finding skifree and audioIn record: a
  // module whose only non-param control lives in the full view is unusable
  // from the lane.
  //
  // ⚠ THE STOP-2 IS AN ORDERING BUG THAT DID NOT EXIST BEFORE THE PROMOTION
  // AND WOULD HAVE SHIPPED SILENT. `setNodeParam` reaches the engine on a
  // LATER MICROTASK (reconciler.ts `schedule` → `queueMicrotask`) while
  // `setMomentaryParam` reaches it on THIS instruction, so the naive press
  // raises the gate BEFORE the pitch moves — every note attacking at the
  // previous note's pitch and gliding, on the one module whose stated promise
  // is that the ribbon holds its last pitch. All three surfaces therefore go
  // through ONE seam (`ui/modules/moog956/ribbon-actions.ts`) that pushes the
  // pitch at the engine first, synchronously, and only then raises the gate.
  //
  // ⚠ THE CONTRACT MOVED, AND THE MOVE IS THE CORRECTION OF A LIE: `gate` was
  // declared `curve: 'linear'` while the factory has read it as
  // `value > 0.5 ? 1 : 0` since the module shipped. `looksLikeSwitch` reaches
  // only params that are ALREADY `0..1 discrete`, so the mis-declaration made
  // this param invisible to module-face-lint's switch-classification ratchet
  // and made `face.momentary` refuse it outright — a mis-declared switch is
  // not merely rendered wrong, it is UNCLASSIFIED and no gate says so. Moved
  // `linear → discrete` in this diff (`mappy:showGrid`'s call one wave
  // earlier), NEUTRAL BY CONSTRUCTION — every value either side of the
  // threshold still resolves to the same 0 or 1 — and re-pinned through
  // `docs:accept`.
  //
  // ⚠ AND THE SAME EDIT CLOSES A DATA-INTEGRITY BUG THE CARD SHIPPED WITH:
  // `gate` was written into the Y.Doc, so a press whose release never arrived
  // (the card unmounting mid-hold — pointer capture protects a MOVING pointer,
  // not a DELETED element) persisted a HIGH gate that then synced to every
  // peer and survived reload as a drone. `face.momentary` routes it through
  // `setMomentaryParam` (engine only, panic-latched) and `restedParams`
  // repairs racks already saved that way. The card's `pos` raw-write DEBT is
  // paid in the same diff (`createDragCommit`) and its ledger entry deleted.
  //
  // ⚠ THE STATED REDUNDANCY (twotracks/joystick): at the dock the strip AND
  // the four cells are live over the same params. The CELLS are the
  // parity-credited controls and the MIDI-learn / Electra / control-surface
  // anchors the hand-rolled card never had; the strip emits NO `control-*`
  // anchor and no cell attributes, or faces-parity counts `pos` twice — a
  // multiset failure that only surfaces in the browser lane, half an hour
  // late. `moog956-face-model.test.ts` pins the absences.
  //
  // ⚠ ONE RESTING READOUT IS DELETED, NOT HIDDEN: the card's `{n} st` pitch
  // line (owner-decisions 2026-08-31 item 11). The value is the strip's
  // `aria-valuetext` — and `role="slider"` genuinely HAS one, so unlike the
  // joystick pad one seam over this surface needs no `aria-label` fallback.
  // The gate LED survives as a colour mark: the wiper burns while the finger
  // is down.
  //
  // ⚠ IT EMPTIES `workflow-rear-card`'s `LEGACY_DOCK_CANDIDATES` POOL
  // (`moog960` and `cartesian` were already spent), so that case now reaches
  // `migration-complete` and SKIPS — the designed end state, named here
  // because a skip is not a pass. #2295 already replaced the throw that used
  // to make this an unrelated PR's hard RED.
  //
  // ZERO ATTEST: an audio def, `face`/`docs` are hash-transparent by
  // construction, both bodies are DOM with no drawing surface, and no factory
  // code moves. No ART fingerprint moves either — moog956 is on `ART_BACKLOG`
  // and has no committed profile, and nothing about the DSP changed.
  'moog956',

  // ── RECORDERBOX (wave 5, 2026-09-02) — THE RECORDER ──────────────────────
  //
  // `order: []` + `glyph: 'none'` + an extension filling BOTH wired body slots.
  // The `videoOut` shape, arrived at from the same place: `recorderboxDef`
  // declares `params: []`, so there is nothing for the generic bands to rank
  // and the extension IS the faceplate rather than an addition to one.
  //
  // ⚠ THE INVENTORY ENTRY WAS FALSE IN EVERY CLAUSE AFTER THE DASH, AND
  // #1574/#1584 (bdef392f6) IS WHAT MADE IT FALSE — eight months of prose
  // describing a card that had already been rewritten. It read: "the capture
  // canvas plus its per-frame encode loop live on the card, so the recording
  // exists only while it is mounted." The capture canvas is created by
  // `node-recorder-registry`, NEVER enters the document, and is pumped by the
  // registry under its own `acquireRenderLease`; the card's own line 257 says
  // "CAPTURE IS NOT HERE" in capitals. The recording survives card unmount BY
  // CONSTRUCTION — that is the entire point of the registry, and the registry
  // exposes no teardown precisely so a future card cannot undo it. "A take
  // list" was wrong too: that block is a crash-RECOVERY list read from OPFS
  // manifests, empty after a clean boot.
  //
  // ⚠ AND `needs-media-controller` NEVER APPLIED. recorderbox is a SINK — it
  // consumes the engine's FBO through `blitOutputForPreview` and owns no
  // `<video>`, no `MediaStream` source and no element to adopt — so it is in
  // neither half of `HEADLESS_MOUNT_LANE_TYPES`, neither `DOM_SOURCE_LANE_TYPES`
  // nor `CARD_PRODUCER_LANE_TYPES`. The blocker described the module the
  // inventory thought it was.
  //
  // ⚠ THE STOP-2 IS THE WHOLE TRANSPORT, and it is why this PR carries a
  // precursor commit. Because recorderbox is in none of those sets, promotion
  // stops `RecorderboxCard.svelte` being mounted ANYWHERE — no headless host,
  // no lane card, nothing. Six things lived only in that component and would
  // have gone with it: the `probeEncoders` support probe (its ONLY caller in
  // the tree), the `listRecoverable` crash scan (likewise), the ~120-line start
  // orchestration, the folder re-pick, the `<a download>` fallback, and the
  // `$effect` that reacts to `node.data.recording`. All six moved to
  // `$lib/ui/modules/recorderbox-transport.ts` — `lib/ui`, never `lib/video`,
  // which is hashed wholesale for the GPU attest (nine recorderbox files wide).
  //
  // ⚠ THE `$effect` IS PORTED, NOT PARAPHRASED, and that is load-bearing:
  // `data.recording` is Y.Doc-SYNCED, so it also flips when a RACK-MATE presses
  // RECORD and when a saved patch LOADS with `recording: true` still on it.
  // Neither passes through a click handler, so re-writing the start call at each
  // surface would have dropped both paths while every hand test still passed.
  // The reactive reads live inside `reconcileRecorderboxTransport`; each surface
  // is one line that cannot track less.
  //
  // ⚠ RECORD IS NOT A `ShellToggleCell` AND SIZE IS NOT A `ShellSelectorCell`.
  // Neither cell kind can express `disabled` (`Toggle.svelte` has no such prop
  // at all), and SIZE's `disabled` is the SOLE guard on a mid-take quality
  // change; and `faces-parity` CLICKS every toggle cell, which on a real
  // recorderbox means a folder prompt, an encoder probe, `nodeRecorder.start`,
  // a render lease and a full-canvas capture pump that NOTHING ever stops
  // (the registry exposes no teardown by design). Both live in the extension's
  // own markup, with their own disabled state — which also drops the contract
  // diff to zero.
  //
  // ⚠ BOTH BODY SLOTS, AND THE TILE IS THE LOAD-BEARING HALF.
  // `Canvas.svelte:1759-1795` auto-spawns a recorderbox into the video zone of
  // every fresh workflow rack, wired to the master buses, so a `fullViewBody`
  // alone would have made the first module of every new session a live
  // thumbnail with no way to start a take under it — cameraInput's lesson, one
  // module worse.
  //
  // ⚠ SCREEN OFF CANNOT REACH THE ENCODE, which is a STRONGER guarantee than
  // the fleet's correctly-ordered `markWatched`: a take runs on the registry's
  // own pump under a render lease that bypasses BOTH preview gates. The
  // `markWatched` in the collapsed branch is still load-bearing for the case
  // with no take running, where it is what keeps the upstream chain feeding
  // `in` and the `out` pass-through alive.
  //
  // ⚠ THREE RESTING READOUTS ARE DELETED, NOT HIDDEN: the card's `REC 00:12`
  // overlay (a ticking measurement painted over the picture), its `SAVING…`
  // state word, and its `saved <chunk>` line. All three are now `StatusLed`
  // `detail`, reaching aria-label and title and never a text node. The two
  // capability BADGES became lamps for the same reason. What is KEPT and
  // painted: the FILE field (an `<input type="text">`, NOT a `ShellEntryCell` —
  // that kind forbids clamping and the save path SANITIZES, so its rejections
  // would disagree with the name written to disk), the `.mp4` caption, the DIR
  // row's folder NAME (an option name inside its own control, and the #1583
  // bug was a silently-redirected destination — hiding it would re-open exactly
  // that), the PICK/CHANGE button (the folder handle is deliberately kept OUT
  // of `node.data`, so no `ShellActionProbe` could observe it), the SIZE
  // roster's option names, and the transient folder hint.
  //
  // ⚠ WHAT SHIPS ON ARGUMENT PLUS AN AUDITION LEDGER RATHER THAN MEASUREMENT:
  // the ENCODER INTERLOCK's negative half. No CI runner has an H.264 encoder
  // that emits chunks — the headless software runner reports `avc` as
  // config-supported and then emits ZERO chunks for real frames — so CI can
  // prove the switch is DISABLED and a take is REFUSED, and cannot prove a
  // file is written. The e2e's transport experiment therefore asserts that a
  // press reaches `nodeRecorder.start` with no card mounted; whether the bytes
  // are good is the owner's hardware check, and this module already carries an
  // outstanding one from the capture-wiring fix.
  //
  // ZERO ATTEST: `face` / `docs` are hash-transparent by construction
  // (attest-code-basis strips both), no param, port or factory code moves, and
  // the transport plus both bodies live under `lib/ui/**`, outside the basis.
  // CONTRACT UNCHANGED: no params, no controlFamilies, no `PortDef.label` (the
  // rail derives AUDIO L / AUDIO R where the card wrote `A·L` / `A·R`; a label
  // is NOT hash-transparent on a video def and prose is not worth a GPU
  // window). `docs:accept` runs because the explanation's card-ownership prose
  // was stale.
  'recorderbox',

  // ── SEQTRIS — a GAME plus a HARDWARE BINDER, promoted with BOTH body slots ─
  //
  // ⚠ THE THING PROMOTION REPLACES IS A BLANK PLACEHOLDER, NOT A CARD. seqtris
  // is not in NON_SHELL_LANE_TYPES, not a CARD_PRODUCER (the card only READS
  // `engine.read(node,'card-api')`; nothing engine-side depends on it being
  // mounted) and not in HEADLESS_MOUNT_LANE_TYPES — so under the shipping
  // default shell the card is NOT MOUNTED AT ALL today, and the lane paints
  // `ModuleShellPlaceholder` while the game runs, the pads stay lit and PIECE /
  // LINE / SPAWN keep firing into whatever is patched. The whole seqtris suite
  // reached the module only through the shared `rack` fixture, which never
  // exercised that surface, so the existing suite stays green either way and
  // GREEN DOES NOT MEAN COVERED HERE — `e2e/tests/seqtris-face.spec.ts` is the
  // default-shell half, added in this same diff.
  //
  // TWO PARAMS ARE ALL A GENERIC FACE COULD RANK, and the module is a well plus
  // the LAUNCHPAD'S OWN SCENE COLUMN. Ranking the eight buttons is impossible
  // twice over — `face.order` is a PRIORITY ranking, so it would reorder the
  // one thing that must not move, and the two dead buttons have no `ParamDef`
  // to rank at all — while the CONNECT gesture and the bound / no-device /
  // claimed status are WebMIDI SERVICE state rather than params (the
  // outToLaunch + chromaconsole + ptzcam argument). No `ParamCellKind` mounts a
  // live 8x8 grid and a PF-14 `panel` cell's first legal rank is 7 against a
  // two-param module, so `fullViewBody` + `tileBody` are the only route rather
  // than a preference. `skifree` is the precedent for filling both.
  //
  // ⚠ THE WELL STAYS DOM. It is a CSS grid of 64 `<span>`s, not a canvas, and
  // the modtris/skifree DPR lessons DO NOT APPLY — both are canvas-BLIT hazards
  // and a `1fr` grid with `aspect-ratio: 1/1` has neither. Converting it to
  // "follow the precedent" would delete 64 testids and the `data-piece`
  // attribute (the only machine-readable read of the board that is not a
  // `page.evaluate` into engine internals) and IMPORT a bug class this module
  // is immune to.
  //
  // ⚠ AND THE BODIES SUBSCRIBE RATHER THAN rAF, which is the sharpest
  // divergence from those two siblings. seqtris' factory PUSHES — `changed()`
  // fires a listener set on every state change — so an rAF poll would burn a
  // frame's work per node per frame to re-read a board that moves at most once
  // per clock pulse, and would make an idle, unclocked seqtris (the resting
  // state a VRT scene captures) do work forever.
  //
  // ⚠ NO simPin, AND THE ABSENCE IS THE POINT. Unlike modtris, pong, frogger
  // and skifree, seqtris was NEVER in EXEMPT_FROM_VRT: `createSeqtrisState`
  // seeds from the fixed `SEQTRIS_DEFAULT_SEED` (not `Math.random`) and
  // `tick()` returns early on `edges <= 0`, so with nothing patched into
  // `clock` the board is TIME-INVARIANT at rest by construction. Both halves of
  // modtris' pin have no counterpart here, and adding one would be machinery
  // pinning a thing that does not move.
  //
  // NIL CONTRACT, NIL ART, NIL ATTEST. No param, port or domain change (the
  // `params` array is untouched, so both knobs were already live and there was
  // no dead control to wire); `seqtris` is ART_EXCLUDED with a reasoned entry
  // and no poly width, chord voicing or note derivation moves; and `face` is in
  // HASH_TRANSPARENT_PROPS while no seqtris spec matches `webgl-heavy-globs.ts`.
  //
  // ⚠ `workflow-shell.spec.ts` IS NOT AT RISK, unlike the modtris precursor:
  // `AUDIO_OPERABLE_FIXTURE`'s predicate is `mountsAFader` and this card draws
  // `KnobConic`, so seqtris is not that pool's pick and cannot become one.
  //
  // ⚠ THE FLAKE-PARKED per-port row STAYS PARKED. `per-module-per-port-inputs.spec.ts`
  // `test.fixme`s seqtris' inputs-accept row (#1847, mount FRAME budget) and
  // this promotion neither un-parks it nor widens it — but it DOES change what
  // mounts, so if that park is ever re-opened it must be re-opened against the
  // post-promotion mount rather than against the card.
  'seqtris',
  // ── NIBBLES (2026-09-02) — the last of the wave-5 GAMES, and the only one
  //    that is VIDEO domain ────────────────────────────────────────────────
  //
  // Its three siblings (frogger, modtris, skifree) are AUDIO defs carrying gate
  // outputs, so `hasVideoSurface` is false for all three and each had to solve
  // the lane picture for itself — skifree by authoring a whole second
  // `tileBody`. nibbles is `domain: 'video'`, and `laneGlyphFor` returns
  // 'picture' on that alone, BEFORE it reads `face.glyph`: so promotion gives
  // this module a LIVE PER-NODE `VideoTileThumb` on the lane tile for free,
  // where the shipping shell painted a blank placeholder (nibbles is not in
  // NON_SHELL_LANE_TYPES, is not a CARD_PRODUCER and is not in
  // HEADLESS_MOUNT_LANE_TYPES, so the game ran and fired gates under a grey
  // square). That is the strongest single argument for doing it, and it is
  // measured rather than hoped: `face.glyph: 'none'` is MANDATORY here and
  // "'none' + blank tile" and "'none' + live thumb" are indistinguishable from
  // the declaration, so `nibbles-face-model.test.ts` asserts `hasVideoSurface`
  // DIRECTLY.
  //
  // TWO ranked params (TICK, AUTO) in ONE band; the picture, its SCREEN, SCALE
  // and RESET controls and the ARROW KEYS in a `fullViewBody` extension.
  //
  // ⚠ RESET IS A BODY BUTTON RATHER THAN A RANKED `ShellActionCell`, AND THAT
  // IS A MEASUREMENT RATHER THAN A TASTE CALL — the build spec argued for the
  // cell and the measurement overruled it. An action cell's probe here would
  // have to be an AUDITION (reset writes no param and no `node.data`; a
  // `data-rev` probe is outlawed as "a revision-only probe passes on a dead
  // button that bumps the counter"). But `faces-parity` spawns EVERY module
  // with `spawnPatch({ id, type, position })` and NO `domain`, which
  // `_helpers.ts` defaults to `'audio'` — so a VIDEO module's factory is never
  // constructed in that sweep at all and `engine.read(node, 'extras')` returns
  // `undefined`. MEASURED on this module on the default shell, both ways:
  // spawned `domain: 'video'` the ledger records `delivered: true`; spawned the
  // sweep's way, `delivered: false`. ⚠ THE PROBE IS NOT LOST, IT MOVED
  // SOMEWHERE STRICTLY STRONGER: `face-nibbles.spec.ts` presses the body's
  // RESET on a REAL constructed nibbles and asserts the ledger, which is what
  // the sweep's probe was trying to be. The harness gap is reported to the
  // owner rather than fixed here — changing that spawn would construct real
  // video nodes for every video face in a required sweep.
  //
  // ⚠ THE ARROW KEYS ARE THE MODULE'S INSTRUMENT, NOT KEYBOARD-A11Y WORK, and
  // the distinction is made explicitly because it is easy to conflate. a11y
  // keyboard nav is reaching and operating a CONTROL without a mouse: none is
  // proposed and no control's key handling is touched. `pushDirection` is the
  // only manual steering nibbles has, exactly as a ribbon is moog956's and a
  // mouse is skifree's, so a promoted face without it would be a game with no
  // way to play it. The body takes `tabindex="-1"` rather than the card's `"0"`
  // — focusable by CLICK, absent from the tab order — so Tab remains the
  // faceplate FLIP gesture and this promotion adds no tab stop inside the plate.
  //
  // ⚠ TWO DELETIONS BY THE RESTING-TEXT RULING, and one of them is EXPENSIVE.
  // The card's `LEN {n} †` row is a labelled derived value with a state glyph
  // sitting beside the picture — none of the four permitted roles — and unlike
  // frogger and modtris there is NOTHING PAINTED IN THIS CANVAS to fall back
  // on: `paintFrame` draws a background, a border ring, the food cell, the
  // snake and a scanline darken, with no `fillText`, no glyph table and no
  // font. So the ruling does not RELOCATE the score here, it DELETES it; the
  // value survives on the screen's `aria-label`, and `nibbles.spec.ts` already
  // reads it through `eng.read(node,'score')` rather than off the DOM, so no
  // assertion had to be weakened. Restoring a painted score would be a
  // `paintFrame` edit on a file IN the WebGL attest basis — a separate, priced,
  // owner-facing change, deliberately not folded in here. The `.tip` sentence
  // ("Click to focus → arrow keys drive snake") is deleted as prose and its
  // content folded into `docs.explanation`, where right-click ANNOTATE can
  // carry it.
  //
  // ⚠ ZERO ATTEST, MEASURED IN BOTH DIRECTIONS RATHER THAN INHERITED.
  // `nibbles.ts`, `nibbles-game.ts` and `nibbles-bot.ts` are all IN the WebGL
  // attest basis (`webgl-attest-hash.sh --list`). This PR touches `nibbles.ts`
  // with `face` and `docs` and NOTHING else — both are in
  // `HASH_TRANSPARENT_PROPS` — and the hash is unchanged
  // (2f505b4230…3f56b073 before and after, which is main's own hash and has a
  // matching attestation on main), while a control edit to
  // `NIBBLES_MAX_LENGTH` moves it. That discipline is the whole
  // reason this PR refuses a `freeze` param, refuses `units: 'ms'` on
  // `tick_ms`, refuses to make SCALE a ParamDef, and refuses to paint the
  // score.
  // ⚠ IT DOES NOT EXTEND TO THE CARD'S RANGE LITERAL, and an earlier draft of
  // this paragraph said it did — wrongly. It argued that the card's re-typed
  // `min={40} max={200}` had to stay because "the correct fix exports a range
  // accessor FROM the def, which is a `nibbles.ts` edit". `paramSpec(def, id)`
  // lives in `card-kit` and takes the def as an ARGUMENT: the conversion is a
  // CARD-ONLY edit and moves no hash. The card is bound and enrolled in
  // `card-range-source.test.ts` in this same PR. An attest cost defers a DEF
  // edit; it is never a reason to leave a second copy of a range in a card.
  // ⚠ CONTRACT: NOTHING. No param, no port, and no `controlFamilies` line —
  // `nibbles-face-model.test.ts` asserts `controlFamilies ?? [] === []` three
  // times over, so an earlier draft of this paragraph that claimed one was
  // contradicted by its own PR's tests. `docs:accept` produces an empty
  // `contract-lock.txt` diff.
  //
  // ⚠ TWO LIVE DEFECTS ARE FIXED IN THE SAME DIFF, both on the CARD as well as
  // the face, because the gestures now share one seam: SCALE was component
  // `$state` (so a dock collapse or an LRU eviction reset a 4x zoom to 1x — the
  // #1531/#1574/#1583 class), and AUTO was a ledgered raw `params` write
  // (`raw-write-ledger.ts`, `kind: 'debt'`) that promotion would have made
  // unreachable-without-paying rather than paid. The ledger entry is deleted in
  // this commit.
  'nibbles',

  // ── PAINTER (2026-09-02) — the roster's first DRAWING SURFACE ────────────
  //
  // ⚠ THE INVENTORY ENTRY WAS FACTUALLY TRUE AND DREW THE TEXTMARQUEE
  // CONCLUSION. It read: "a DRAWING SURFACE: freehand strokes on a canvas plus
  // a typed text stamp. Direct pointer painting is the module and it declares
  // no params at all." Both clauses are exactly right, and neither is a reason
  // not to promote — what changed is the LADDER, not the module. A
  // `fullViewBody` is a SLOT, not a cell: it does not have to be scalar,
  // rankable or short. `videoOut` is the shipped zero-param precedent and
  // `flipper` is the shipped ranks-nothing one; painter is both at once.
  //
  // ⚠ THE BODY IS THE WHOLE MODULE, WHICH IS RARER THAN IT SOUNDS. Most
  // `fullViewBody` adopters rescue a preview or a picker beside a plate full of
  // knobs. This def has `params: []` AND `inputs: []`, so the faceplate carries
  // ZERO bands and the extension IS the plate: nine tools, the 28-colour Win95
  // palette, SIZE, FILL, the text stamp, UNDO/CLEAR and the drawing canvas.
  // painter is in none of `DOM_SOURCE_LANE_TYPES`, `CARD_PRODUCER_LANE_TYPES`
  // or `HEADLESS_MOUNT_LANE_TYPES`, so after promotion no card mounts anywhere
  // and a body that failed to mount would ship a module nobody can draw on.
  //
  // ⚠ THE PICTURE ALREADY SURVIVES WITH NO SURFACE MOUNTED, and that half is
  // NOT this PR's work — #1720 moved the op-log replay onto NODE lifetime in
  // `$lib/ui/media/extras-producers`, which is why a saved rack renders the
  // drawing rather than the white placeholder. The face spec
  // (evidence/archive/2026/face-specs/painter.html) predicted
  // this PR would have to port it; the tree had already done so, verified
  // against `extras-producers.ts` before writing a line. What this PR adds is
  // the EDITOR, and the lease handshake that lets the body push its own live
  // canvas while it is mounted (an in-progress stroke must reach OUT before the
  // op commits) and hand the binding straight back on unmount.
  //
  // ⚠ ONE SEAM, TWO MOUNTS: every pointer -> `PaintOp` conversion lives in
  // `$lib/ui/modules/painter/paint-surface.ts`, imported by the face body AND
  // by `PainterCard.svelte`. This is not tidiness — a stroke drawn on the face
  // and the same stroke drawn on any second surface must serialise identically,
  // and the op log is VALID either way, so a divergence would sync
  // two different pictures to two peers with every gate green.
  //
  // ⚠ THE TYPED-ENTRY LEG IS SATISFIED BY THE BODY, NOT BY DELETING ANYTHING.
  // `PainterCard.svelte` mounts `<input type="text">` (the TEXT tool's stamp
  // string), so `face-migration-inventory`'s typed-entry clause arms the moment
  // the disposition flips. Its escape is CARRYING the affordance, which is the
  // outcome wanted anyway: the body renders the same field. ⚠ It must stay in
  // the body FILE — that leg reads the directly-named `fullViewBody` source, so
  // an `<input>` hidden inside an imported child would read as "the face
  // carries none".
  //
  // ⚠ SCREEN ON/OFF PUTS THE WHOLE PAINT SET AWAY, not just a preview well, and
  // that is the honest reading rather than a shortcut: here the picture IS the
  // instrument, so leaving a toolbar behind with nothing to draw on would be
  // chrome for a surface that is gone. The output is untouched — the release
  // hands the binding back to the node-lifetime producer and the body goes on
  // renewing the watch mark. The recorded objection (`previewCollapsed` is
  // Y.Doc-synced, so a peer can collapse the only input device for everyone) is
  // real and SELF-UNDOING: the toggle renders outside the collapse, so any peer
  // restores it with one click. That is why painter is NOT added to
  // `NO_SCREEN_SWITCH`, whose one entry (videoOut) is exempt because collapsing
  // it would delete the module's reason to exist rather than reclaim space.
  //
  // ⚠ ZERO ATTEST, MEASURED not asserted: `face` and `docs` are stripped at
  // module scope by `attest-code-basis`, comments are stripped, and every new
  // file is outside the basis (`lib/ui/modules/**/*.svelte` is swept BY CONTENT
  // for a GL context and neither new file creates one). No `params`, no port
  // and no factory code moves, so contract-lock does not move either.
  'painter',

  // ── TRAILS (bespoke surface, 2026-09-02) — the FOURTH MIDI binder promoted,
  //    and the first whose second surface is a PICTURE ────────────────────────
  //
  // ⚠ THE DEFECT PROMOTION FIXES IS THE SAME ONE midiclock's, ptzcam's and
  // chromaconsole's did, on a module that is inert for one reason rather than
  // two. The Bela Trails is
  // class-compliant USB-MIDI, so a granted origin with the device attached binds
  // with no driver and no helper — but a browser publishes NO port until a click
  // asks it to, and until then this module's twenty-one jacks emit a flat zero
  // however many gestures the hardware is looping. Under the default shell an
  // un-migrated module renders a lane PLACEHOLDER, so reaching that grant meant
  // first discovering the dock full view. `trails-connect-{n}` is an `action`
  // cell and ranks FIRST, so it is on the lane tile inside the glyph-less
  // compact cap of 3.
  //
  // ⚠ BOTH BODY SLOTS ARE FILLED, and the tile one is not a courtesy. The dock
  // body carries the pad mirror at the card's own 140 px, the bar caption, the
  // LINK lamp, MON and its reset, the counters line and the monitor summary; the
  // TILE carries the same mirror at 40 px with the lamp beside it. Without the
  // tile body the promoted lane tile is three control cells over a jack rail,
  // and the module's one live picture — the thing that answers "did my hardware
  // just do something" — would exist only behind the dock, on a module whose
  // whole claim is that you can see what the rack is receiving without looking
  // down at the panel. Both slots mount ONE `TrailsPadMirror.svelte`, which is
  // also what carries `face-rack-status-source`'s `picture` proof to the tile
  // that roster is structurally blind to.
  //
  // ⚠ THE ONE READOUT DELETED IS THE BOUND SENTENCE — `Bound to Bela Trails —
  // streaming X / Y / gate.` — and it is deleted onto `StatusLed.detail`, so it
  // still reaches `aria-label` and `title` and is still assertable. The other
  // four status kinds are ERRORS and survive as painted `role="alert"` text
  // verbatim, including the only instruction in the product for the failure a
  // player will actually hit ("…Connect the module's USB-C port to this
  // computer…", which `trails.spec.ts` already asserts by substring).
  //
  // ⚠ AND `lit` IS NOT `bound`, WHICH IS WHERE A NAIVE PORT WOULD HAVE LOST A
  // STATE SILENTLY. `StatusLed`'s `tone` styles only the LIT lamp, so
  // `lit={bound} tone={problem ? 'warn' : 'accent'}` renders a fault
  // pixel-identically to a module nobody has pressed CONNECT on. The card had
  // THREE LED states (grey / amber / green) and all three survive:
  // `lit = bound || problem`, `tone = problem ? 'warn' : 'accent'`. Pinned in
  // `trails-status-model.test.ts`, because no gate in this tree reads a colour.
  //
  // ⚠ WHAT PROMOTION DOES NOT TOUCH, and the reason it is safe: the MIDI
  // subscription, the 14-bit decoder, the monitor and all twenty-one
  // `ConstantSource`s are in the FACTORY and have always run with no card
  // mounted. `trails` is in no `NON_SHELL_LANE_TYPES`, `CARD_PRODUCER_LANE_TYPES`,
  // `DOM_SOURCE_LANE_TYPES` or `HEADLESS_MOUNT_LANE_TYPES` set, so promotion
  // parks no live card off-screen and there is no status registry to coordinate
  // through. There is likewise no producer for a SCREEN switch to stop — the
  // video-screen ruling runs over `STRICT_FACES ∩ video defs` and this is
  // `domain: 'audio'` with no video port (skifree has one and therefore has a
  // switch; dockscope, spectrograph and samsloop do not and therefore do not) —
  // and the paint loop already self-suppresses on its own dirty check, which is
  // the saving a switch would otherwise buy.
  //
  // ⚠ THE MODULE MAKES NO `node.data` WRITES AT ALL and the promotion keeps that
  // true. A live gesture is 100-250 messages a second; the surfaces READ
  // (`read(node,'state')` on the frame loop) and never write, which is the
  // cv-modulation live-store-write-storm discipline. `monOpen` is component
  // state for the same reason: persisting it would be this module's first
  // `node.data` key, and a diagnostic panel that reopened itself on every
  // collaborator's screen is not what "remember my layout" means.
  //
  // ⚠ ZERO GPU ATTEST, and zero risk of acquiring one: `domain: 'audio'`, both
  // bodies are `getContext('2d')`, and nothing under `lib/video/**` is touched.
  // Basis membership is derived from CONTENT over `lib/ui/modules/**/*.svelte`,
  // so a GL context in the mirror would enrol an AUDIO def in the GPU attest for
  // a rectangle, a cross, a hatch and four dots. Zero ART: no DSP, no port, no
  // param and no voicing move. The contract DOES move — `controlFamilies` is
  // projected as one `family` line — which is a `docs:accept`, not an attest.
  //
  // ⚠ WHAT NO GATE IN THIS TREE CAN SEE, stated rather than implied: no CI
  // runner has a Bela Trails on USB or a granted MIDI origin, so every
  // behavioural gate on the BINDING stops at `idle` (or `no-port`, through the
  // mock). The bound sentence, a streaming mirror and a populated MON panel ship
  // on the unit models plus the simulated-device legs in `trails.spec.ts`, and
  // the owner's hardware is the only instrument that closes the rest.
  'trails',
  // ── LINNSTRUMENT (2026-09-14) — the FIFTH MIDI binder, and the first whose
  //    second surface is THREE PADS ───────────────────────────────────────────
  //
  // Promoted WITH its face in the same diff (owner face-loop instruction:
  // fix + face, one PR). The joystick shape, three times: NO `xyPads`, the
  // six retained axes rank as ordinary knob cells, and the extension's
  // `fullViewBody` paints the three DOM pads above them — every pad drag is a
  // reducer intent through `linnstrument-cell-actions.ts`, never a second
  // writer. CONNECT ranks first for the trails/midiclock reason (inert until
  // Web MIDI consents; compact cap of 3). CENTER and PANIC are reducer intents
  // probed as engine-message auditions — a `param` probe would fail on a
  // correct CENTER of a fresh node.
  //
  // ⚠ WHAT PROMOTION DOES NOT TOUCH: the source subscription, the selection
  // reducer, the six ConstantSources, the two poly buses, the MPE voice tables
  // and both arp transports are in the FACTORY (`linnstrument-runtime.ts`)
  // and run with no surface mounted. No `node.data` write is made from a
  // gesture — the pads and the hardware finger reach `node.params` through
  // coalesced `createCcCommit` pumps (the write-storm rule). The only
  // `node.data` key is the OPT-IN D15 `targets` map, written from the target
  // picker through `mutateNode`.
  //
  // ⚠ ZERO GPU ATTEST: `domain: 'audio'`, the body is DOM (no canvas), and
  // nothing under `lib/video/**` moves. The contract DOES move — a new def,
  // eight ports, twenty-six params and three families — which is a
  // `docs:accept`, not an attest.
  //
  // ⚠ WHAT NO GATE IN THIS TREE CAN SEE: no CI runner has a LinnStrument on
  // USB or a granted MIDI origin, and no LinnStrument was connected while this
  // was built (the design record's own limit). Every vector the unit layer
  // proves is SYNTHETIC; the audible proof is WP-D's e2e on the simulated
  // device; the hardware audition is the owner's.
  'linnstrument',
  // ── ARCHIVIST (2026-09-02) — THE INTERNET ARCHIVE SEARCH BROWSER ─────────
  //
  // One ranked param (`gain`, a fader — unity at the midpoint of a 0..2
  // throw), `glyph: 'none'` (a REAL choice, not a forced one: two `audio`
  // outputs mean any other literal resolves to a LIVE binding, so a glyph
  // would paint a VU of a found recording where the module's own picture
  // belongs), one `noUserControl` bridge cache (`cv_play_trigger`, writer
  // 'cv-port' — the only legal value, since `play_trigger` declares
  // `paramTarget`), no pages, and an extension carrying BOTH body slots.
  //
  // ⚠ THE THIRD AND LAST MEMBER OF `DOM_SOURCE_LANE_TYPES` TO BE PROMOTED, AND
  // THE BLOCKER IS REAL HERE IN A WAY IT WAS NOT FOR ITS TWO PREDECESSORS.
  // peertube's entry (#2305) retired `needs-media-controller` by showing the
  // blocker was a CATEGORY ERROR for that module — it had already LEFT the set
  // — and recorderbox's (#2314) by showing the module was never in it at all.
  // Neither argument transfers: archivist IS in `DOM_SOURCE_LANE_TYPES`, its
  // three media elements ARE card-attached, and `needsHeadlessSourceMount`
  // genuinely returns true for it. The blocker is therefore NOT retired by
  // reclassification — it is DISCHARGED the way cameraInput and loopback
  // discharged it: the card keeps sole ownership of the elements and of the
  // fetch/attach chain, and every affordance it draws is carried to the
  // faceplate through a status/command registry. The inventory records that
  // with a named `CARD_SOURCE_FACED` entry, which is the gate that refuses a
  // DOM-source `generic-face` without one.
  //
  // ⚠ WHY THAT MATTERS MORE HERE THAN ON EITHER PREDECESSOR.
  // `<HeadlessSourceHost>` parks the real card at `left:-9999px` with
  // `pointer-events: none`, so the card is MOUNTED (the elements stay
  // attached, a loaded item goes on playing) but nothing on it is CLICKABLE —
  // and archivist's card is ALL controls. A fresh archivist has NO item:
  // `node.data.item` is null until a search writes one, and the factory
  // searches nothing on its own. So a promotion without these bodies would
  // ship a media source that can never be given any media — cameraInput's "a
  // live source with no way to START it" in its strongest form.
  //
  // ⚠ BOTH BODY SLOTS, AND THE TILE IS NOT A NICETY — cameraInput's lesson
  // applied to the module it applies to hardest. A `fullViewBody`-only
  // extension would paint the idle gradient in the lane with no way to fill
  // it, and a player would have to already know to open the dock. The tile
  // body does NO mount-time work (one non-reactive `onMount` read and one
  // registry subscribe; no fetch, no probe) — recorderbox's 60-scene VRT
  // regression came from exactly the opposite. `EXTENSION_BODY_ROLES` is
  // structurally unable to see a `tileBody`, so it is pinned in
  // `archivist-face-model.test.ts`.
  //
  // ⚠ ONE COMPONENT, THREE MOUNTS: `ArchivistBrowseControls.svelte` is
  // imported by the card AND both bodies. Not tidiness — this module has a
  // documented case of the two halves of one surface disagreeing
  // (`updateDuration`'s comment records the seek `max` and the time readout
  // stuck at 0 after metadata landed), so no-drift is made structural rather
  // than conventional: the property `PeerTubePicker` was introduced for next
  // door.
  //
  // ⚠ A SHIPPED DEFECT IS FIXED RATHER THAN INHERITED: the card WROTE
  // searchTerm/mediaType/yearFrom/yearTo to the Y.Doc for multiplayer and then
  // NEVER READ THEM AGAIN — the mirror was write-only, so a rack-mate's typing
  // (or a patch loaded into an already-mounted card) left this card searching
  // its own stale local copy. The query is now read from the GRAPH at the
  // moment a search runs, which is also what lets ONE command seam serve three
  // surfaces without a fourth opinion about what the query is.
  //
  // ⚠ TWO RESTING READOUTS DELETED ON EVERY SURFACE, NOT HIDDEN: the
  // `0:04 / 2:00` time line (position lives on the scrubber and its
  // `aria-valuetext` — the deletion videobox and videovarispeed already made)
  // and the `Internet Archive · {type}` line (the type restated the picker two
  // rows up; the source is the module's whole identity). What they carried is
  // on the picture's `aria-label`. The `play-only (no clean output)` warning
  // becomes a `CLEAN OUT` StatusLed — kept, not deleted, because it is the
  // ONLY account a player has of a patched `video` jack delivering the idle
  // pattern (the videovarispeed START-past-END argument).
  //
  // ZERO ATTEST: `face` / `noUserControl` / `docs` are hash-transparent by
  // construction (`attest-code-basis.ts`), no param, port or factory code
  // moves, and every new file is under `lib/ui/**` rather than `lib/video/**`.
  // Measured before and after, not asserted. CONTRACT UNCHANGED: no
  // controlFamilies, no new params. `docs:accept` runs because the
  // explanation's card-ownership and card-resize prose was made false by the
  // promotion.
  //
  // ⚠ TWO VRT FACE SCENES, AND THE FIRST DRAFT OF THIS ENTRY GOT IT WRONG —
  // recorded rather than quietly corrected. It reasoned that archivist sits in
  // `EXEMPT_FROM_VRT` and in the anchored `ALLOWED_PERMANENT_EXEMPT` list, so a
  // face scene would mean draining that exemption. That is a CONFLATION of two
  // different rosters: the exemption governs the module's own CARD scene, and
  // `FACES` in e2e/vrt/_shell-faces.ts is a separate list. 61 of the 66 exempt
  // modules are face-rostered today, cameraInput, loopback, videobox,
  // tvLibrarian and peertube among them. `vrt-meta.test.ts` caught it, which is
  // the gate doing exactly its job.
  //
  // The scenes are capturable on the STRONGEST form of the peertube argument:
  // the card's exemption names a live source, a live element and a ticking
  // playhead, and a FACE scene has NONE of the three — `node.data.item` is null
  // at spawn, the factory loads nothing on its own, so the shader's idle branch
  // runs (a pure function of vUv.y), no element is attached, and the transport
  // that would tick is behind `isTimeMedia` and does not render at all. No
  // simPin and no network: unlike peertube there is not even an
  // `autoLoadCatalogue` flag to be false — a search is reachable ONLY through a
  // user gesture. Baselines come from Linux CI through the vrt-update bot, as
  // always; none is captured locally.
  'archivist',

  // ── DOOM (2026-09-02) — THE MODULE THIS FILE'S NEIGHBOURS EXCLUDED BY NAME ─
  //
  // Promoted under a SPECIFIC owner authorisation given on 2026-09-02 ("doom and
  // toybox can be built and join the queue"). The standing 2026-08-17 ruling —
  // never touch DOOM without specific approval — is NOT overturned by this
  // entry; it is satisfied for this one change and stays in force for the next.
  // Everything the ruling protects is untouched here: the WASM, the WAD, the
  // netcode, the lockstep barrier, the consistency digest, the collab-attest
  // workflow, and every DOOM spec's waits, budgets and ledger entries.
  //
  // ⚠ THE PROMOTION IS A MOVE OF ONE COMPONENT, AND THAT IS THE WHOLE RISK.
  // `migrated('doom')` makes the default shell mount `<ModuleShell>` instead of
  // `DoomCard.svelte`, and DOOM's card is not a control panel — it is the
  // module's RUNTIME OWNER. Its `onMount` adopts the node-keyed multiplayer
  // session (`nodeDoomSession.adopt`), attaches the awareness / nodes / edges
  // observers, installs the window-level capture-phase keyboard listeners,
  // starts the framebuffer blit, and publishes the `__doomCards` hook that every
  // DOOM e2e reads. A faceplate that did not carry all of that would have
  // shipped a promoted DOOM that is a black tile with no game, no keyboard and
  // no netgame — while `face-migration-inventory`, `faces-parity` and every
  // def-reading gate stayed green. That is the exact failure the module-surfaces
  // skill names, and the reason the diff moves the surface into one SHARED
  // `doom/DoomSurface.svelte` mounted by the card (`variant="card"`) and by the
  // faceplate body (`variant="face"`) rather than authoring a second one.
  // gibribbon (`gibribbon/GibribbonScreen.svelte`) and nibbles
  // (`nibbles-game-actions.ts`) made the same move for the same reason.
  //
  // ⚠ THE GAME CLOCK IS THE FRAME CLOCK, AND NOTHING HERE TOUCHES IT.
  // `runtime.runTic()` runs inside `surface.draw` in `video/modules/doom.ts` —
  // one rendered frame is one game tic — so the face introduces NO second clock,
  // declares NO `freeze` param and pins NO ticks. SCREEN OFF collapses the
  // card-style 2-D `putImageData` copy and nothing else: the engine goes on
  // drawing (DOOM is a pull ROOT unconditionally — `VideoEngine.isPullExempt`
  // names it, via a non-empty `audioSources` map), so a lockstep peer cannot
  // stop ticking and starve every other peer's barrier (#345 semantics).
  //
  // ⚠ NO VRT SCENES, AND THE ARGUMENT IS RE-DERIVED RATHER THAN INHERITED — see
  // the `FACES_WITHOUT_SCENES` entry in `e2e/vrt/_shell-faces.ts`, which
  // measures both mechanisms at the source (`freezeFaceVideo` writes a param
  // this def does not declare, so the factory's `if (paramId in params)` guard
  // makes it a no-op; `simPin` installs page globals and DOOM's tic delta is
  // `performance.now()` read inside `surface.draw`, with the sim state inside
  // the WASM, so there is no global on the path). The card roster's
  // `EXEMPT_FROM_VRT` entry reached the same verdict about the same renderer and
  // stays standing — the promotion changed nothing about the engine.
  //
  // ⚠ TWO DEBTS PAID IN THE SAME DIFF, both forced by the move rather than
  // opportunistic. `raw-write-ledger.ts` carried `DoomCard.svelte` as DEBT for
  // writing `fillMode` / `audioGain` straight into the store — not undoable, not
  // LOCAL_ORIGIN-tagged — and that ledger is keyed by CARD PATH, so moving the
  // writes would have left a stale entry rather than a paid one. Its own note is
  // the rule ("a face does not pay a card's debt; editing the card does"), so
  // both now go through `setNodeParam`. And the Volume knob's `min`/`max`/
  // `defaultValue` were re-typed literals beside the def; they now bind through
  // `paramSpec(doomDef, 'audioGain')`, which is the accessor that does NOT move
  // the attest hash.
  //
  // ⚠ ZERO ATTEST, MEASURED not asserted: `face` and `noUserControl` are stripped
  // at module scope by `attest-code-basis` (HASH_TRANSPARENT_PROPS), comments are
  // stripped, and the new `lib/ui/modules/doom/**` files are outside the basis —
  // that tree is swept BY CONTENT for `getContext('webgl')` and none of the three
  // creates a GL context (the preview is a 2-D blit, exactly as the card's was).
  // No `params`, no port and no factory code moves, so `contract-lock.txt` does
  // not move either.
  'doom',
  // ── CLIP PLAYER — the launcher the snowflake list was built around ────────
  //
  // ⚠ THIS PROMOTION EMPTIES `NON_SHELL_LANE_TYPES` OF ITS LAST MODULE CARD,
  // and the removal is in this same diff because it HAS to be: `laneRenderKind`
  // consults that set while `DockFullView` switches on bare membership HERE, so
  // promoting without removing paints the verbatim card on the canvas and the
  // faceplate in the dock — two different instruments for one node, and no gate
  // in the repo reads both sides (`module-face-lint` reads the def,
  // `faces-parity` drives the dock, neither reads the lane set). The prior
  // spec's §2 called that "a split-brain no gate would catch" and it was right;
  // what it could not know is that `tileBody` (#2242) and the owner's 2026-08-31
  // lane-tier ruling would make the honest half of the fix cheap.
  //
  // ⚠ WHAT THE OLD SPEC PRICED AS THE BLOCKER, MEASURED AGAINST THE TREE. It
  // argued the module needs "ten shell cells … there is no arrangement of shell
  // cells that is a clip launcher", and that panels rank 8-17 so the lane tile
  // "can only ever be seven knobs". Both premises moved: PF-22's `laneOrder`
  // drops `face.hero.cell` from the LANE roster, so the launch grid ranks FIRST
  // as a panel (kria's route, and kria is named in PF-22's own comment as a
  // module the old arithmetic locked out of having a faceplate at all); and the
  // lane tile is not seven knobs but three plus a `tileBody` strip of the eight
  // lanes' live state. The count is also not ten: FOUR of the declared families
  // are pure or conditional READOUTS with no gesture a probe could drive, and
  // they are deleted from the def here (a contract change) and painted as
  // `StatusLed` lamps in the module's own body.
  //
  // SIX PANELS, and the shape is the module's rather than a compromise: the
  // launch grid (the hero), the piano roll, and four EIGHT-WIDE rows — mono,
  // rate, arm, scene repeats. All eight members of each row paint at once,
  // because comparing the eight lanes is what a launcher is looked at for; a
  // kria-style "selected lane" cell would have shown one and hidden seven.
  //
  // ⚠ THE STOP-2 SWEEP FOUND ONE ONGOING BEHAVIOUR AND IT NEEDED NO MOVE. The
  // card runs `pruneAutoAssignDangling` in a `$effect`, which is the exact
  // shape promotion deletes silently — but `pruneAllAutoAssignDangling()`
  // already sweeps EVERY clip player from the Canvas graph-change seam, whose
  // own comment says it exists so an assignment is dropped "even when no
  // clipplayer CARD is mounted". The behaviour was already outside the UI. The
  // card's remaining component-only work is its rAF poll (moved to the
  // `fullViewBody`) and the right-click clip menu, which is EXTRACTED to a
  // shared component all three surfaces now render — the card's own comment
  // records that having two copies of that menu is how a restructure once
  // landed on one surface with every test green.
  //
  // ⚠ TWO PRODUCT DELTAS, BOTH NAMED RATHER THAN DISCOVERED. The face's
  // per-lane RATE is a CYCLING BUTTON where the card draws a `<select>`: a
  // panel declares an operability probe and the sweep's only gestures are click
  // and drag, so a native select is a cell nothing can prove alive — and the
  // gesture it becomes is the one the def's docs already describe for the
  // Launchpad deck's RATE row ("tap to cycle up"). And the editor band draws a
  // DEFAULT clip's grid for an empty slot, committing it on the first edit,
  // because a faceplate has no views: the band is on screen from the moment the
  // dock opens, where the card only ever entered its editor through a
  // double-click that had already created the clip.
  //
  // CONTRACT: four controlFamilies REMOVED (families are in the signature).
  // DOCS: `docs:accept` runs — the shipped restrict-range window is THREE
  // octaves and two doc blobs said four (`restrictedRowWindow`'s own default is
  // 3 and the card passes 3; only the tooltips were right, because they
  // interpolate the constant), and the scene-repeat blob still called the flair
  // read-only after the card grew its click gesture. ZERO ATTEST: no param,
  // port or factory code moves and every new file is under `lib/ui/**`.
  'clipplayer',

  // ── TOYBOX (2026-09-02) — THE FOUR-LAYER COMPOSITOR, "A WHOLE SUB-RACK IN A
  //    CARD", AND THE LAST MODULE THE MEDIA-CONTROLLER BLOCKER WAS WAITING ON
  //
  // `order: []`, `glyph: 'none'`, one `fullViewBody`, no `tileBody`, no `rear`
  // groups. The empty order is FORCED, not chosen: `toyboxDef.params` is `[]`,
  // so there is not one ParamDef in this module for a cell to rank — the
  // videoOut / recorderbox / painter shape.
  //
  // ⚠ THE `needs-media-controller` BLOCKER IS DROPPED AS FALSE, ON
  // RECORDERBOX'S ARGUMENT RATHER THAN ARCHIVIST'S — and picking the wrong
  // neighbour to copy is the mistake worth naming, because all three shipped in
  // one week. archivist IS in `DOM_SOURCE_LANE_TYPES`, its elements ARE
  // card-attached, and it needed a whole status/command registry so a PARKED
  // card could stay the sole owner. None of that transfers. toybox is in
  // NEITHER half of `HEADLESS_MOUNT_LANE_TYPES`: it never calls
  // `attachExternalSource` (its per-layer elements reach the engine through the
  // module's OWN handle extras, `attachLayerVideo`), and it is not a card
  // producer (the factory renders every layer from `node.data` with no UI
  // mounted anywhere). The blocker's probe is a property of the TREE —
  // "`HEADLESS_MOUNT_LANE_TYPES` is empty" — and toybox's membership in the set
  // of modules WAITING on it is the part that was false.
  //
  // ⚠ AND THE TAX IT DESCRIBED WAS ALREADY PAID, in this module's own history
  // rather than in this PR: #1589 moved every per-layer `<video>`, object-URL
  // and camera MediaStream into `$lib/ui/media/node-media-registry`, swept from
  // Canvas on GRAPH lifetime, and `card-media-lifetime.test.ts` fails the build
  // if a revoke/stop/detach ever returns to an unmount path. The IMAGE half is
  // a node-lifetime `extras-producers` entry (`EXTRAS_PRODUCER_TYPES`), so an
  // image layer is reconstructed from `node.data` with no surface at all. The
  // spec package that recorded the blocker (evidence/archive/2026/face-specs/toybox.html
  // rev 2) still describes the pre-#1589 card in the PRESENT TENSE and calls
  // the registry port "the face PR's precondition"; it had already shipped a
  // fortnight earlier. Read the card, never the why.
  //
  // ⚠ WHAT WAS ACTUALLY LOAD-BEARING is what no def-reading gate could see, and
  // it is the opposite of a media problem: because toybox is in none of those
  // sets there is no `<HeadlessSourceHost>`, so promotion stops
  // `ToyboxCard.svelte` mounting ANYWHERE — and that card was this module's
  // only surface. Everything in it had to MOVE, not be duplicated:
  // `$lib/ui/modules/toybox/ToyboxConsole.svelte` is ONE component with a
  // `layout` prop each host mounts it with. A
  // fork would have been two consoles over one Y.Doc drifting apart one fix at
  // a time; `toybox-face-model.test.ts` pins the single-tree property in both
  // directions, and every zone is a SNIPPET, so a control cannot exist on one
  // surface and be missing from the other without being deleted outright.
  //
  // ⚠ THE OWNER SPECIFIED THIS LAYOUT (2026-08-28): "i'd want to generally keep
  // what we have while migrating to our new look&feel. and putting cv-mod,
  // combine graph, preset controls on 3 tabs, all below a screen that turns on
  // and off." So the body is SCREEN → a persistent LAYER band → a three-tab
  // rail: a restyle plus a rail, not a redesign. The band is persistent rather
  // than a fourth tab because every tab REFERENCES layers and none OWNS them —
  // the graph's L1–L4 source nodes emit what the band configures, the CV rail
  // addresses layer params by the graph's own display names, and a preset
  // captures and locks them. Inside any one tab, the other two would be
  // pointing at something off screen.
  //
  // ⚠ THE TAB RAIL IS THE TWO SECTION COLLAPSES, RESTYLED. The card carries a
  // ▸/▾ toggle for COMBINE GRAPH and one for CV / MOD; a tab does that job with
  // one control instead of two, and `editorVisible` / `cvVisible` are the one
  // predicate both hosts answer. It is BODY-INTERNAL chrome and invokes no
  // shell arithmetic: `dockTabPlan`'s `DOCK_TAB_MIN_BANDS` governs param BANDS,
  // and this face declares zero.
  //
  // ⚠ THE KNOB TESTIDS ARE HOST-DEPENDENT, which is a gate fact and not a
  // preference. `Knob.svelte` derives `control-<paramId>` from the MIDI-learn
  // key, and `faces-parity` asserts exact multiset equality between the dock's
  // `[data-testid^="control-"]` elements and the def's ParamDef ids — the EMPTY
  // set here. Twenty knobs would each have read as an unbacked extra. Dropping
  // `paramId` would have "fixed" that by making twenty controls un-learnable,
  // so the face passes Knob's own `testid` override instead (`toybox-dial-*`):
  // the NAME changes and the MIDI binding does not, so every saved binding
  // still addresses the same key.
  //
  // ⚠ SCREEN OFF KEEPS RENDERING AND RENEWS THE WATCH MARK. On the blit path
  // that mark is a side effect of PAINTING (`blitOutputForPreview` calls
  // `markWatched` only when it decides to blit), so a face whose screen is off
  // would let it lapse and `computePullActiveSet` would drop the node. That is
  // not merely "no picture while it is off": the combine roster carries
  // FEEDBACK, FRAMEDELAY, EXQUISITE and DATAMOSH, each accumulating history
  // between frames, and `out` is a real cable other modules sample. The
  // console's `renewWatchMark` runs every rAF on the face regardless, so OFF
  // changes what is PAINTED and never what is PRODUCED.
  //
  // ⚠ NO `tileBody`, decided rather than defaulted: every control here is
  // layer-scoped or graph-node-scoped, so choosing WHICH one to operate is
  // already a dock task, and a lone control on a 192 px tile would be operating
  // something the player cannot see they selected. The lane keeps the generic
  // `VideoTileThumb` — for a compositor the picture IS the identity.
  //
  // ⚠ ZERO ATTEST, MEASURED not asserted: `face` is stripped at module scope by
  // `attest-code-basis`, every new file is under `lib/ui` (and that sweep of
  // `lib/ui/modules/**/*.svelte` looks for a GL context BY CONTENT — none of
  // these creates one), and no param, port or factory code moves, so
  // contract-lock does not move either.
  'toybox',
  // TUBESET — the virtual CRT television (composite encode → tape/RF transport →
  // receiver → phosphor raster → glass). Ten pages that follow the signal from
  // input to glass, so the face renders a TAB RAIL (10 ≥ DOCK_TAB_MIN_BANDS).
  // Lane tier is `preset` then `dryWet`. An ACCUMULATOR like `feedback`:
  // phosphor persistence and the receiver's sync / colour-lock / AGC state are
  // carried frame to frame, so SCREEN OFF keeping the watch mark is load-bearing.
  'tubeset',
  // VIRTUAL CRT — TUBESET, BENTBOX and B3NTB0X in one module (owner rulings
  // 2026-12-25). Thirteen pages (LIVE, then the circuit and receiver, the
  // signal groups, OUTPUT, the tube groups, MOD), so the face renders a TAB
  // RAIL. Lane tier is Mix, Tear, Fold. The same ACCUMULATOR argument as
  // TUBESET: receiver lock, tape dropouts and phosphor are carried frame to
  // frame, so SCREEN OFF keeping the watch mark is load-bearing. The screen
  // body is BENTBOX's (fullscreen, full-frame, present, resize).
  'virtualcrt',
  // METAMODULE — eight Out jacks on a real 4ms MetaModule, over USB MIDI.
  // Connect and Push all rank first because nothing leaves the module until the
  // player presses Connect; the output picker is the body, since the port list
  // is behind the browser's MIDI permission. One row per jack: class, range.
  'mmbridge',
]);

/**
 * The MIGRATION derivation: is this module type MIGRATED to a curated
 * ModuleShell face? Drives the workflow `flowNodes` swap. The bridge and the
 * face-lint gate read the SAME set, so a module is
 * "migrated" exactly when it's on the curation bar.
 *
 * A module is only truly migrated once it is BOTH faced AND promoted, so this
 * keys off STRICT_FACES membership (an authored-but-unpromoted `face` is a
 * draft-in-progress, not a shipped face). Pure — no registry read; the caller
 * already has the type. The bridge itself is wired in a later phase (P0.3 / P1).
 */
export function migrated(type: string): boolean {
  return STRICT_FACES.has(type);
}
