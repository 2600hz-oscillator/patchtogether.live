// Inputs the behavioral sweep cannot reliably detect yet, each with the reason.
//
// Being here does NOT mean the input works. It means nobody has shown that it
// does: a listed input that is really dead looks the same as one that is only
// hard to measure. Each reason names what a fix needs.
//
// The reasons are a diagnosis for a GROUP of rows, not a proof for each one. Most of
// these rows resolve on some runs and not others; some never have. Suspect the sweep
// first: four CYMBAL rows sat here because it was playing the wrong voice.
//
// Taken from CI runs 52048485136, 52052050565, 52054848072 and 52074747516 (twenty
// passes, nine captures): a row is here if any pass failed to resolve it. One exception:
// warrensspectrum.partials_cv missed once in 25. Listed, it resolves often enough to
// turn a night red; off the list, the retry covers it. The rules are in
// _behavioral-verdict.ts and behavioral-unresolved.test.ts:
//   * adding a row needs a reason, and never one of the six modules CI requires;
//   * a listed row that resolves turns the nightly run red until it is deleted.
//
// DOOM is not here and must not be added: the sweep exempts it by name, and it is
// owner approval only.

const because = (reason: string, rows: string[]): Record<string, string> =>
  Object.fromEntries(rows.map((row) => [row, reason]));

export const UNRESOLVED_ROWS: Readonly<Record<string, string>> = {
  ...because('Detected on most runs, but too close to its own noise to hold a nightly run green. Needs a stronger stimulus or more captures.', [
    'beads.blend_cv', 'cymbal.choke_in', 'cymbal.level_cv', 'drummergirl.shape',
    'drummergirl.tone', 'karplus.burst_cv', 'karplus.level_cv', 'karplus.pitch',
    'luma.contrast', 'meowbox.morph', 'moog904b.cutoff_cv', 'moog960.clock', 'moog960.start',
    'ninelives.reset', 'peakstate.speed_cv', 'qbrt.L', 'rasterize.samplesPerFrame',
    'shapegen.raster_b', 'snaredrum.accent_in', 'snaredrum.ceiling_cv', 'snaredrum.drive_cv',
    'swolevco.fm',
  ]),
  ...because('A free-running sequencer strikes this voice, so captures land at different points of the decay and differ more than the control moves them. Needs captures locked to the strike.', [
    'cymbal.accent_in', 'cymbal.air_cv', 'cymbal.bloom_cv', 'cymbal.body_cv',
    'cymbal.closed_in', 'cymbal.drive_cv', 'cymbal.hpf_cv', 'cymbal.noise_cv', 'cymbal.reso_cv',
    'cymbal.ring_cv', 'cymbal.snap_cv', 'cymbal.spread_cv', 'cymbal.tune_cv', 'cymbal.width_cv',
    'karplus.position_cv', 'karplus.stiff_cv', 'macrooscillator.trig', 'meowbox.decay',
    'qbrt.pingDecay', 'qbrt.resonance', 'snaredrum.body_decay_cv', 'snaredrum.bounce_cv',
    'snaredrum.crack_cv', 'snaredrum.crack_tone_cv', 'snaredrum.damp_cv',
    'snaredrum.damping_cv', 'snaredrum.hard_cv', 'snaredrum.head_decay_cv',
    'snaredrum.humanize_cv', 'snaredrum.pitch_amt_cv', 'snaredrum.pitch_cv',
    'snaredrum.pitch_time_cv', 'snaredrum.spread_cv', 'snaredrum.tone_cv', 'snaredrum.tune_cv',
    'snaredrum.width_cv',
  ]),
  ...because('Random grains cut from white noise differ more from each other than this control moves them. Needs a tonal input and a fixed grain seed.', [
    'beads.density_cv', 'beads.feedback_cv', 'beads.freeze_gate', 'beads.pitch',
    'beads.pitch_cv', 'beads.reverb_cv', 'beads.seed', 'beads.shape_cv', 'beads.size_cv',
    'beads.time_cv', 'clouds.density_cv', 'clouds.freeze_gate', 'clouds.pitch',
    'clouds.pitch_cv', 'clouds.size_cv', 'clouds.texture_cv',
  ]),
  ...because('The sweep feeds this module a signal whose level and spectrum hide what this control changes. Needs a tonal input, or a measure of timing or pitch.', [
    'cofefve.drift_cv', 'cofefve.feedback_cv', 'cofefve.lfo_cv', 'cofefve.pan_cv',
    'cofefve.time_cv', 'ringback.size', 'sidecar.env_mag_cv', 'sidecar.sc_r_in',
    'warrensspectrum.gate', 'warrensspectrum.lock_cv', 'warrensspectrum.slice_cv',
  ]),
  ...because('Three frames of a moving test picture differ more from each other than this control moves them. Needs a still picture or more frames.', [
    'destructor.mangle', 'inwards.speed', 'luma.gamma', 'luma.posterizeLevels',
    'lushgarden.background', 'lushgarden.reset', 'peakstate.color_speed_cv',
    'peakstate.complexity_cv', 'rasterize.cursor', 'rasterize.gain', 'rasterize.wrap',
    'sourcery.b', 'sourcery.colorSkew', 'sourcery.rotate', 'sourcery.thresholdA',
    'sourcery.thresholdB', 'tiler.tile_cv', 'vdelay.feedback_cv', 'vdelay.mix_cv',
    'vdelay.time_cv', 'videoMixer.amount1', 'videoMixer.amount2', 'videoMixer.amount3',
    'videoMixer.amount4', 'videoMixer.in1', 'videoMixer.in2', 'videoMixer.in3',
    'videoMixer.in4', 'warrensvisions.center_cv', 'warrensvisions.coherence_cv',
    'warrensvisions.components_cv', 'warrensvisions.drift_cv', 'warrensvisions.gate',
    'warrensvisions.mix_cv', 'warrensvisions.residual_cv', 'warrensvisions.shape_cv',
  ]),
  ...because('The output moves in steps longer than one capture, so both arms read as random levels. Needs a capture across several steps, or an edge count.', [
    'holidayCheer.clock', 'holidayCheer.reset', 'illogic.in1', 'illogic.in2', 'illogic.in3',
    'illogic.in4', 'moog960.stop', 'phases.loop', 'phases.phase_trigger', 'phases.reverse',
  ]),
  ...because('The clock is used only with SYNC on, and the sweep leaves it off. Needs SYNC on and a tonal input.', [
    'cofefve.clock',
  ]),
};
