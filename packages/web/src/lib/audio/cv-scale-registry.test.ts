// Belt-and-suspenders pin: confirm that every module's CV-typed input port
// EITHER carries a `cvScale` hint OR is an intentional "passthrough" case
// (i.e. the destination DSP scales internally — filter.dsp). This catches
// regressions where a new CV port lands without scaling and a future LFO
// connection touches only ~10% of the slider's range.

import { describe, it, expect } from 'vitest';
import '$lib/audio/modules'; // side-effect: register all modules
import { listModuleDefs } from '$lib/audio/module-registry';
import { buildCvCurve, sampleCvCurve, scaleCv } from '$lib/audio/cv-scale';

// Modules whose CV input(s) intentionally omit cvScale because the
// destination DSP (Faust .dsp source) implements its own ±1-cv-sweeps-
// full-musical-range mapping. New entries here MUST be justified in
// docs/adr/004-cv-range-convention.md.
const PASSTHROUGH_BY_DESIGN: Record<string, string[]> = {
  // mmbridge: each input is the VOLTAGE being sent to one MetaModule jack, read
  // sample by sample in the mm-tap worklet. No knob is modulated, so there is
  // no param to scale onto; the jack's class and range decide the volts.
  // The nine sync inputs do move a knob, by the usual rule (-1 to +1 spans the
  // whole range around it), but there is no AudioParam to land on: the tap reads
  // the cable and the sender adds it to the knob (mm-wire syncMixNumber), because
  // the sum leaves as MIDI.
  mmbridge: [
    'out1', 'out2', 'out3', 'out4', 'out5', 'out6', 'out7', 'out8',
    'sync1_phase_cv', 'sync1_shape_cv', 'sync1_level_cv',
    'sync2_phase_cv', 'sync2_shape_cv', 'sync2_level_cv',
    'sync3_phase_cv', 'sync3_shape_cv', 'sync3_level_cv',
  ],
  // Phases reads raw normalized CV at worklet input 4 and maps 0..1 to
  // 0.05..30 seconds per sample. Presence OVERRIDES (never sums with) the
  // manual knob, including patched zero; AudioParam scaling would defeat
  // that contract. See ADR-004's Phases addendum and phases.spec.ts.
  phases: ['length_cv'],
  // polarizer/depolarizer: 1-in/1-out CV-math UTILITIES — `in` is the
  // signal being transformed directly (out = f(in): polarizer 2·in−1, depolarizer
  // in/2+0.5), NOT a knob modulator routed onto an AudioParam (the
  // DEPTH knob, where present, is a separate control). So cvScale doesn't apply —
  // same shape as moog992's passive CV panel.
  polarizer: ['in'],
  depolarizer: ['in'],
  // moog992 cv1..cv4: a passive CV PANEL — these inputs are the signals being
  // attenuated + summed into cv_out (no paramTarget, not modulating a knob), so
  // cvScale doesn't apply. The per-channel attenuator knobs scale them.
  moog992: ['cv1', 'cv2', 'cv3', 'cv4'],
  // moog993 env_in1/env_in2: a passive routing panel — envelope CV passes
  // straight through to env_out1/2 (no paramTarget); not scaled.
  moog993: ['env_in1', 'env_in2'],
  // moog962 in1..in3: a sequential SWITCH — the inputs are the signals being
  // routed to `out` (no paramTarget, not modulating a knob), so cvScale doesn't
  // apply. The shift gate advances which one passes.
  moog962: ['in1', 'in2', 'in3'],
  // filter.dsp: cutoffCv → pow(2, 5*cv) ±5 octaves; resCv: additive clamp.
  filter: ['cutoff', 'res'],
  // wavetableVco.wavePos: ⚠ THE STATED REASON WAS WRONG UNTIL 2026-08-15 (#1681) — it
  // read "audio-rate input (no paramTarget)", and the def has declared
  // `paramTarget: 'wavePos'` all along. The EXEMPTION is right; the reason is
  // that the port is not summed onto an AudioParam, so `cvScale` would have
  // nothing to scale: the handle publishes `{ node, input: 2 }` with NO `param`,
  // and the worklet does `wp = wpKnob + wpCv` per sample, clamped 0..1 (so a ±1
  // CV sweeps the whole table from the knob's position). Verified live —
  // `art/scenarios/wavetable-vco/cv-path.test.ts` derives the terminal off the
  // handle and asserts this is the module's ONLY port-terminal paramTarget.
  wavetableVco: ['wavePos'],
  // moog921Vco.width_cv: same shape as wavetableVco.wavePos — the worklet
  // sums the WIDTH knob + this CV per-sample (audio-rate), NOT through the
  // CV→AudioParam fast-path, so cvScale wouldn't apply. The width param is
  // already bounded 0.02..0.98 and the per-sample sum is clamped to that
  // range in the worklet, so a ±1 CV sweeps the full duty-cycle range.
  moog921Vco: ['width_cv'],
  // moogCp3.ext4: the 4th-input EXTERNAL jack — a raw signal (audio or cv)
  // summed with in4 then attenuated by the attenuator4 knob, all at audio-
  // rate inside the worklet. It's the SIGNAL being mixed, not a knob
  // modulator routed onto an AudioParam, so cvScale doesn't apply. Same
  // shape as slewSwitch.in1..in4 / fourplexer.in1..in4 (raw signal inputs
  // the module itself shapes).
  moogCp3: ['ext4'],
  // moog904a.{cutoff_cv,reso_cv}: audio-rate summing CONTROL INPUTS. The
  // worklet sums knob + CV per-sample (cutoff_cv via a 1V/oct exponential
  // map, reso_cv additively, both clamped to range) — NOT through the
  // CV→AudioParam fast-path, so cvScale wouldn't apply (same shape as the
  // 921's width_cv).
  moog904a: ['cutoff_cv', 'reso_cv'],
  // moog902.{cv,fcv}: audio-rate summing CONTROL INPUTS. The worklet builds
  // the control sum (gain knob + cvAmount*cv + fcv) per-sample and applies
  // the LIN/EXP gain-law map + x3 clamp itself — NOT through the CV→AudioParam
  // fast-path, so cvScale wouldn't apply (same shape as the 921's width_cv +
  // the 904A's cutoff_cv/reso_cv).
  moog902: ['cv', 'fcv'],
  // moog904b.cutoff_cv: audio-rate summing 1 V/oct CONTROL INPUT. The worklet
  // sums knob + CV per-sample, applying the 1 V/oct exponential map itself
  // (cutoffHz *= 2^cutoff_cv, then clamped 4..20000 Hz) — NOT through the
  // CV→AudioParam fast-path, so cvScale wouldn't apply (same shape as the
  // 904A's cutoff_cv: a 1 V/oct jack mapped inside the DSP).
  moog904b: ['cutoff_cv'],
  // moog921a.width_cv: audio-rate summing WIDTH CONTROL INPUT. The worklet
  // sums the WIDTH knob + this CV per-sample (clamped 0..1) onto width_bus —
  // NOT through the CV→AudioParam fast-path, so cvScale wouldn't apply (same
  // shape as the 921 VCO's width_cv). (freq_cv is `pitch`-typed → not checked.)
  moog921a: ['width_cv'],
  // moog921b.{freq_bus,width_bus}: audio-rate CONTROL INPUTS from a 921A driver
  // — the slave VCO reads them per-sample as ITS pitch (freq_bus, V/oct) and
  // pulse width (width_bus). They have NO paramTarget by design (no matching
  // knob — they ARE the slaved pitch/width supplied by the master driver), so
  // there's no AudioParam fast-path to scale. Same passthrough shape as the
  // 921 VCO's width_cv / dx7.pitch_cv (a raw control signal mapped in the DSP).
  moog921b: ['freq_bus', 'width_bus'],
  // dx7.pitch_cv: V/oct (audio-rate), not a knob param.
  dx7: ['pitch_cv'],
  // illogic in1..in4: passthrough attenuverter inputs (the module IS the attenuverter).
  illogic: ['in1', 'in2', 'in3', 'in4'],
  // unityscalemathematik u_in / a_in / b_in: signal inputs that the module
  // ITSELF shapes via attenuvert + (for A/B) curve. These are audio-rate
  // node connections to the worklet, not CV->AudioParam routings, so
  // cvScale doesn't apply. The atten/curve CV ports do carry cvScale.
  unityscalemathematik: ['u_in', 'a_in', 'b_in'],
  // cartesian x_cv/y_cv: address-selector signals (-1..+1 = full grid select).
  cartesian: ['x_cv', 'y_cv'],
  // VCA.cv: audio-rate gain control. base + cvAmount * cv with cvAmount knob
  // already implementing per-edge depth control. Not a CV→AudioParam case.
  vca: ['cv'],
  // (SCOPE and RASTERIZE were listed here with the architectural defect that
  //  justified the omission — a shared stub AudioParam nobody read, so
  //  scaling it would have scaled the wrong thing. #1664 fixed that: each of
  //  their 13 ports now owns a real shadow AudioParam, so both modules carry
  //  ordinary cvScale hints and no longer belong in this list.)
  // BUGGLES: clock_cv / chaos_cv have NO paramTarget — they're sampled into
  // a JS shadow on each woggle event (setTimeout-driven), not routed onto
  // an AudioParam. The CV's -1..+1 range is summed onto the rate/chaos
  // shadow values in the woggle scheduler itself, so the wogglebug semantic
  // (CV pushes the knob ±half-its-natural-range) is implemented inside the
  // module rather than by interposing a WaveShaperNode. Adding cvScale would
  // do nothing — there's no AudioParam fast path to scale.
  buggles: ['clock_cv', 'chaos_cv'],
  // STEREOVCA strength_l/r: raw bipolar carrier consumed directly in the
  // per-sample multiply (out = in * (strength + offset) * level). No
  // scaling — slow CV gives tremolo, audio-rate CV gives ring modulation.
  stereovca: ['strength_l', 'strength_r'],
  // ATTENUMIX cv1..cv4: per-channel attenuator CV summed with the knob
  // inside the worklet's per-sample multiply (then clamp 0..1). The
  // attenuator's natural range is [0, 1], so a ±1V LFO at knob=0 already
  // sweeps full range (clamp drops the negative half, the positive half
  // opens the channel). A `linear` cvScale would compute (1-0)/2 = 0.5
  // and HALVE the LFO's reach — strictly worse than passthrough.
  attenumix: ['cv1', 'cv2', 'cv3', 'cv4'],
  // PONG paddle_left / paddle_right: CV is sampled per scheduler-tick into
  // a JS-side stepper (paddleCvToY maps -1..+1 → 0..1 paddle Y). No
  // AudioParam fast path — the CV doesn't modulate any knob, it IS the
  // paddle position. Same shape as BUGGLES.clock_cv / chaos_cv above.
  pong: ['paddle_left', 'paddle_right'],
  // SKIFREE x / y: bipolar CV sampled per scheduler-tick into the bundle
  // controller's setCursor (cvToCanvasCoord maps -1..+1 → 0..canvas-px). No
  // AudioParam fast path — the CV doesn't modulate any knob, it IS the mouse-
  // cursor position the skier steers toward. Same shape as PONG's paddle CVs.
  skifree: ['x', 'y'],
  // MIDI-OUT-BUDDY pitch / velocity: CV sampled at the gate rising edge in a
  // JS-side scheduler-tick (AnalyserNode tap), then converted to a MIDI note
  // number (V/oct → nearest semitone) / velocity (0..1 → 1..127). No
  // AudioParam fast path — the CV doesn't modulate a knob, it IS the outgoing
  // MIDI note/velocity. Same shape as PONG's stepper CVs above.
  midiOutBuddy: ['pitch', 'velocity'],
  // PTZCAM pan_cv / tilt_cv / zoom_cv: CV sampled per scheduler-tick from an
  // AnalyserNode tap, summed with the trim knob in JS, then sent as sysex to
  // the PT-PTZ camera helper. No AudioParam fast path — the CV doesn't
  // modulate a knob, it IS the camera position. Same shape as MIDI-OUT-BUDDY
  // above; justified in docs/adr/004-cv-range-convention.md.
  ptzcam: ['pan_cv', 'tilt_cv', 'zoom_cv'],
  // CV BUDDY — pitch / velocity are UNITY PASSTHROUGHS to the ES-9 note jacks,
  // not knob modulation: the CV is the note pitch/velocity itself, scaled to
  // volts by the ES-9 jack's class (pitch → 1 V/oct), not by a cvScale knob.
  // Same shape as midiOutBuddy above.
  cvBuddy: ['pitch', 'velocity'],
  // MINI has no velocity input — same passthrough rationale, one fewer port.
  cvBuddyMini: ['pitch'],
  // ANALOGLOGICMATHS a / b: raw bipolar signal inputs consumed directly by
  // the worklet's per-sample MIN/MAX/DIFF/SUM/PRODUCT. The module IS the
  // shaper — the user attenuverts via the attA / attB knobs (which DO carry
  // cvScale on their respective _cv ports). No AudioParam fast path on
  // a / b themselves, and the math is amplitude-preserving by design.
  analogLogicMaths: ['a', 'b'],
  // WAVESCULPT pitch_cv1..4: per-oscillator V/oct inputs that the module IS
  // the oscillator for — pitch is consumed directly in the per-voice osc
  // graph (oscillator.frequency.value = midiToHz(60 + cv*60)). No AudioParam
  // fast path / WaveShaperNode interposition would apply meaningfully — the
  // V/oct mapping is intrinsic to the module. Same shape as DX7.pitch_cv.
  wavesculpt: ["pitch_cv1", "pitch_cv2", "pitch_cv3", "pitch_cv4"],
  // NUMPAD+ layer: CV value 0..1 selects the active layer (0..3) via
  // round(cv*4). Consumed directly in the module's tick() — not
  // routed onto an AudioParam, so cvScale doesn't apply. Same shape
  // as cartesian's address-selector inputs.
  numpadPlus: ['layer'],
  // SLEWSWITCH in1..in4: raw CV signals routed through the worklet's
  // per-channel one-pole slewer. The module IS the smoother — no
  // AudioParam fast path / cvScale would apply. The slew*_cv ports
  // (which DO target the slew{N} AudioParam) carry cvScale.
  slewSwitch: ['in1', 'in2', 'in3', 'in4'],
  // SAMPLE & HOLD cv_in: the raw signal being sampled / quantized — consumed
  // directly by the worklet (latched on the gate edge, snapped to the scale
  // grid for cv_quant). It's NOT a knob modulator and has no paramTarget, so
  // there is no AudioParam fast path / WaveShaperNode interposition that would
  // apply. As a 1V/oct value any scaling would also corrupt the pitch
  // quantization. Same shape as SLEWSWITCH.in1..in4 + CUBE.pitch.
  sampleHold: ['cv_in'],
  // 4PLEXER in1..in4: raw signal inputs (audio OR cv) routed straight to
  // the selected output by the worklet's per-output select — they are the
  // signal being switched, NOT a knob modulator, so there is no AudioParam
  // fast path and cvScale doesn't apply. Same shape as SLEWSWITCH.in1..in4.
  // The gate1..gate4 advance inputs are `gate`-typed and so aren't checked.
  fourplexer: ['in1', 'in2', 'in3', 'in4'],
  // KICKDRUM pitch_cv: V/oct consumed directly by the worklet as its own
  // audio-rate node input (tune × 2^pitch_cv per-sample — an additive
  // AudioParam cvScale would NOT be 1V/oct). Same shape as
  // dx7.pitch_cv. accent_in: a raw per-hit 0..1 value SAMPLED at the
  // trigger edge inside the worklet (a latch input, not a knob modulator —
  // no paramTarget), so cvScale doesn't apply.
  kickdrum: ['pitch_cv', 'accent_in'],
  // CYMBAL pitch_cv: V/oct consumed directly by the worklet as its own node
  // input (it transposes the oscillators AND the filter bank as a frequency
  // multiplier, which an additive AudioParam cvScale could not do).
  // accent_in: a raw per-hit 0..1 value read once at the strike inside the
  // worklet (a latch input, not a knob modulator). Same shape as kickdrum.
  cymbal: ['pitch_cv', 'accent_in'],
  // SAMSLOOP pitch_cv: V/oct consumed directly by the worklet as its own
  // audio-rate node input 1 (step = rate × 2^pitch_cv per-sample — an additive
  // AudioParam cvScale would NOT be 1V/oct: knob 1 + (−1 V) would FREEZE the
  // cursor instead of playing an octave down). Same shape as kickdrum.pitch_cv
  // / dx7.pitch_cv; it is the jack a clip-launcher lane auto-patches PITCH to
  // (ADR 004's "1V/oct is a signal, never a scaled param" addendum lives in
  // this comment — the drum rows above are the precedent).
  samsloop: ['pitch_cv'],
  // SNARE DRUM pitch_cv / accent_in / roll_speed_cv: all consumed DIRECTLY by
  // the worklet as its own audio-rate node inputs, not AudioParams — pitch_cv is
  // V/oct (tune × 2^pitch_cv per-sample; an additive AudioParam cvScale would
  // NOT be 1V/oct), accent_in is a raw 0..1 value SAMPLED at each strike (a latch
  // input, no paramTarget), and roll_speed_cv is a 1V/oct multiply on the roll
  // rate consumed per-sample inside the roll engine. Same shape as
  // kickdrum.pitch_cv / accent_in and dx7.pitch_cv.
  snaredrum: ['pitch_cv', 'accent_in', 'roll_speed_cv'],
  // TOM DRUM: ALL six cv inputs are consumed DIRECTLY by the worklet as its
  // own audio-rate node inputs, not AudioParams — pitch_cv is V/oct (tune ×
  // 2^pitch_cv per-sample; an additive AudioParam cvScale would NOT be
  // 1V/oct), accent_in is a raw 0..1 value SAMPLED at the strike edge (a
  // latch input, no paramTarget), and bend_cv / decay_cv / tone_cv /
  // noise_cv carry their full-swing laws INSIDE the core (±24 st/V bend,
  // 2 oct/V decay time, ±1 sums on the tone/noise balances — see
  // tomtom-dsp.ts), satisfying the cv-range full-swing standard at the DSP
  // level. Same shape as kickdrum / snaredrum. The new per-knob CVs
  // (tune_cv, bend_time_cv, drive_cv, level_cv) likewise carry their full-swing
  // laws in tomtom-dsp.ts — one worklet node input each, no paramTarget.
  tomtom: [
    'pitch_cv', 'accent_in', 'bend_cv', 'decay_cv', 'tone_cv', 'noise_cv',
    'tune_cv', 'bend_time_cv', 'drive_cv', 'level_cv',
  ],
  // KARPLUS accent_in: a raw per-hit 0..1 value SAMPLED (latched) at the
  // trigger edge inside the worklet — a latch input consumed as an
  // audio-rate node input, not a knob modulator (no paramTarget), so
  // cvScale doesn't apply. Same shape as kickdrum/snaredrum.accent_in.
  // (The five *_cv knob modulators all declare cvScale; the `pitch` input
  // is the V/oct cable consumed per-sample as tune × 2^V, like CUBE.pitch.)
  karplus: ['accent_in'],
  // SIX STRUM: `accent` is a shared 0..1 per-hit velocity SAMPLED at each pluck
  // inside the worklet (a latch input, no paramTarget), scaled in the core like
  // karplus/clap accent_in — not an AudioParam modulator, so cvScale doesn't
  // apply. (Its 19 knobs are plain AudioParams with no CV inputs in v1.)
  sixstrum: ['accent'],
  // CLAP: ALL four cv inputs are consumed DIRECTLY by the worklet as its
  // own audio-rate node inputs, not AudioParams — accent_in is a raw 0..1
  // value SAMPLED at the strike edge (a latch input, no paramTarget), and
  // tone_cv / tail_cv / spread_cv carry their full-swing octave laws
  // INSIDE the core (±1.5 oct/V band center, 2 oct/V tail time, ±1.3 oct/V
  // burst spacing latched per hit — see clap-dsp.ts), satisfying the
  // cv-range full-swing standard at the DSP level. Same shape as
  // kickdrum / snaredrum.
  clap: ['accent_in', 'tone_cv', 'tail_cv', 'spread_cv'],
  // TIDY VCO: all seven cv inputs are consumed DIRECTLY by the worklet as
  // its own audio-rate node inputs, not AudioParams. `pitch` is the mono
  // V/oct cable (freq = C4·2^V per voice, the CUBE.pitch V/oct-fallback
  // shape), and cutoff_cv / res_cv / pwm_cv / drive_cv / fold_cv / sym_cv
  // carry their full-swing laws INSIDE the core (4 oct/V cutoff at audio
  // rate, ±1 V = whole RES / DRIVE / FOLD range, ±0.45 duty/V PWM and
  // ±1 V = whole SYMMETRY range each way at audio rate — see
  // tidy-vco-dsp.ts), satisfying the cv-range full-swing standard at the
  // DSP level. Same shape as kickdrum / snaredrum / clap. The 18 new per-knob
  // CVs (shape/detune/oct2/mix/sub/env/track + the two EG banks + width/level)
  // likewise carry their full-swing laws in tidy-vco-dsp.ts — one worklet node
  // input each, no paramTarget.
  tidyVco: [
    'pitch', 'cutoff_cv', 'res_cv', 'pwm_cv', 'drive_cv', 'fold_cv', 'sym_cv',
    'shape1_cv', 'shape2_cv', 'detune_cv', 'oct2_cv', 'mix_cv', 'sub_cv', 'env_cv', 'track_cv',
    'fatk_cv', 'fdec_cv', 'fsus_cv', 'frel_cv', 'atk_cv', 'dec_cv', 'sus_cv', 'rel_cv',
    'width_cv', 'level_cv',
    // Note velocity: read raw by the worklet and fixed per note when its gate
    // rises (packages/dsp/src/lib/note-velocity.ts), no knob to modulate.
    'vel',
  ],
  // treeohvox vel_in: the same note-velocity input, read raw at worklet input
  // 3 at the gate's rising edge; no paramTarget, no knob to modulate.
  treeohvox: ['vel_in'],
  // vstInstrument pitch/vel: performance inputs consumed DIRECTLY by the
  // vst-bridge worklet's CV→MIDI converter (pitch = V/oct fallback quantized
  // to MIDI notes, vel = 0..1 → MIDI velocity 1..127 sampled at gate rise) —
  // one worklet node input each, no paramTarget, no knob to modulate. The
  // `vel` id shape is also what enrols it for the clip's vel{n} auto-wiring.
  vstInstrument: ['pitch', 'vel'],
  // CUBE pitch: V/oct input consumed directly by the worklet as its own
  // audio-rate node input (freq = C4·2^(pitch + tune/12 + fine/1200), applied
  // per-sample). No paramTarget — same V/oct-fallback shape as dx7.pitch_cv. CUBE's OTHER cv inputs (slice_y/rx/ry/rz, morph_fc,
  // connect, crush, tune) DO have paramTarget + cvScale:linear; only the raw
  // V/oct pitch is passthrough-by-design.
  cube: ['pitch'],
};

describe('cv-scale / registry coverage', () => {
  it('every module CV input either has cvScale or is in PASSTHROUGH_BY_DESIGN', () => {
    const offenders: Array<{ module: string; port: string; reason: string }> = [];
    for (const def of listModuleDefs()) {
      if (def.domain !== 'audio') continue;
      for (const port of def.inputs) {
        if (port.type !== 'cv') continue;
        if (port.cvScale) continue; // explicit hint present
        const passthroughOk = PASSTHROUGH_BY_DESIGN[def.type as string] ?? [];
        if (passthroughOk.includes(port.id)) continue;
        offenders.push({
          module: def.type as string,
          port: port.id,
          reason: port.paramTarget
            ? `cv → AudioParam (${port.paramTarget}) without cvScale; LFO ±1 will sum directly into param.value, sweeping only the param's "intrinsic ± 1" slice rather than its full natural range. Either add cvScale: { mode: 'linear'|'log'|'discrete' } or document as PASSTHROUGH_BY_DESIGN with a justification.`
            : 'cv input without paramTarget; if it modulates a knob, add paramTarget + cvScale. Otherwise add to PASSTHROUGH_BY_DESIGN with the rationale.',
        });
      }
    }
    expect(
      offenders,
      `Modules with CV inputs lacking cvScale (and not in PASSTHROUGH_BY_DESIGN):\n` +
        offenders.map((o) => `  - ${o.module}.${o.port}: ${o.reason}`).join('\n'),
    ).toEqual([]);
  });

  // EVERY curve-backed port: a cable sitting at cv=0 adds EXACTLY nothing.
  //
  // The per-mode gate lives in cv-scale.test.ts on hand-picked shapes. This is
  // the artifact-anchored half: it sweeps the LIVE registry, so a module added
  // later with a range/knob combination nobody thought of is enrolled without
  // anyone editing a list. It reads the curve through `sampleCvCurve` (the Web
  // Audio transfer function) because a nearest-index read measures something
  // the audio thread never emits — see cv-scale.ts.
  //
  // At CURVE_LEN=4096 this found 130 of 317 ports biased at cv=0: 74 clamped
  // linear (≈0.0061 % of range), 39 log (≤1.1e-5 %), and 17 discrete, of which
  // 16 returned a half-integer that is not a valid bucket at all.
  it('every curve-backed cvScale port emits its unmodulated delta at cv=0', () => {
    interface Off { id: string; mode: string; range: string; knob: number; got: number; want: number }
    const offenders: Off[] = [];
    let checked = 0;
    for (const def of listModuleDefs()) {
      for (const port of def.inputs) {
        if (!port.cvScale || !port.paramTarget) continue;
        // passthrough never gets a shaper — engine.addEdge connects direct.
        if (port.cvScale.mode === 'passthrough') continue;
        const param = def.params.find((p) => p.id === port.paramTarget);
        if (!param) continue; // covered by the paramTarget test below
        // The engine bakes the LIVE knob in; defaultValue is the shipped one.
        const knob = param.defaultValue;
        const curve = buildCvCurve(param.min, param.max, knob, port.cvScale);
        const got = sampleCvCurve(curve, 0);
        const want = Math.fround(scaleCv(0, knob, param.min, param.max, port.cvScale) - knob);
        checked++;
        if (!Object.is(got, want) && got !== want) {
          offenders.push({
            id: `${String(def.type)}.${port.id}`,
            mode: port.cvScale.mode,
            range: `[${param.min}, ${param.max}]`,
            knob,
            got,
            want,
          });
        }
      }
    }
    // Scope, asserted rather than assumed: if the sweep ever stops finding
    // ports, an empty offender list would read as success.
    expect(checked, 'the sweep found no curve-backed cvScale ports at all').toBeGreaterThan(250);
    expect(
      offenders,
      `Ports where a patched-but-idle CV cable (cv=0) shifts the param:\n` +
        offenders
          .map(
            (o) =>
              `  - ${o.id} (${o.mode}, range ${o.range}, knob ${o.knob}): ` +
              `emits ${o.got}, should emit ${o.want}`,
          )
          .join('\n'),
    ).toEqual([]);
  });

  it('every cvScale.paramTarget points at a real param', () => {
    const broken: Array<{ module: string; port: string; paramTarget: string }> = [];
    for (const def of listModuleDefs()) {
      if (def.domain !== 'audio') continue;
      for (const port of def.inputs) {
        if (!port.cvScale || !port.paramTarget) continue;
        const param = def.params.find((p) => p.id === port.paramTarget);
        if (!param) {
          broken.push({
            module: def.type as string,
            port: port.id,
            paramTarget: port.paramTarget,
          });
        }
      }
    }
    expect(broken).toEqual([]);
  });
});
