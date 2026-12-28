// Inputs the behavioral sweep cannot reliably detect yet, each with the reason.
//
// Being here does NOT mean the input works. It means nobody has shown that it
// does: a listed input that is really dead looks the same as one that is only
// hard to measure. Each reason names what a fix needs.
//
// Each reason says what the sweep cannot see and what would let it, so it can be
// checked. There were 132 rows here. 102 left once the sweep held still whatever hid the
// control: noise in place of a tone, a melody playing the voice, a moving test picture,
// random voltage on the neighbouring inputs (HOLD_STILL in the sweep). Suspect the sweep
// first, then the module.
//
// A row that needs its retry belongs here too: it stays off only if it passes on the first
// try in all five passes of a behavioral-purge run. The other rules are
// in _behavioral-verdict.ts and behavioral-unresolved.test.ts:
//   * adding a row needs a reason, and never one of the six modules CI requires;
//   * a listed row that resolves turns the nightly run red until it is deleted.
//
// DOOM is not here and must not be added: the sweep exempts it by name, and it is
// owner approval only.

const because = (reason: string, rows: string[]): Record<string, string> =>
  Object.fromEntries(rows.map((row) => [row, reason]));

export const UNRESOLVED_ROWS: Readonly<Record<string, string>> = {
  ...because('The grains overlap at random, so the level of a steady tone already swings by half between captures. Needs a run that starts from the same random state in both arms.', [
    'beads.density_cv', 'beads.feedback_cv', 'beads.pitch_cv', 'beads.shape_cv',
    'beads.size_cv', 'clouds.density_cv', 'clouds.freeze_gate', 'clouds.size_cv', 'clouds.texture_cv',
  ]),
  ...because('TIME picks where in the buffer a grain starts, and a steady tone sounds the same from every point of it. Needs an input that changes while it is recorded.', [
    'beads.time_cv',
  ]),
  ...because('FREEZE keeps playing what it last heard, and the input goes on sounding the same, so frozen and live match. Needs an input that changes after the freeze.', [
    'beads.freeze_gate', 'warrensspectrum.gate', 'warrensvisions.gate',
  ]),
  ...because('White noise has no partials to lock or slice. Needs an input made of a few steady, inharmonic tones.', [
    'warrensspectrum.lock_cv', 'warrensspectrum.slice_cv',
  ]),
  ...because('BLOOM is how fast the crash swells in, and the sweep never looks at the start of a hit. Needs a capture locked to the strike.', [
    'cymbal.bloom_cv',
  ]),
  ...because('AIR lifts only the very top of a sound that is mostly top already, which sits right at the sweep\'s threshold: it passed on the first try in 3 of 5 passes. Needs the level of the top octave alone.', [
    'cymbal.air_cv',
  ]),
  ...because('WIDTH changes how much left and right differ, and the sweep hears one side. Needs a left-right comparison.', [
    'cymbal.width_cv',
  ]),
  ...because('It shapes the timing or strength of single strokes in a roll, and a capture averages several strokes. Needs the strokes measured one by one.', [
    'snaredrum.bounce_cv', 'snaredrum.humanize_cv', 'snaredrum.spread_cv',
  ]),
  ...because('It changes only colour, and the sweep measures only brightness. Needs a colour measure.', [
    'peakstate.color_speed_cv',
  ]),
  ...because('The picture is still being drawn while it is measured (the garden fills, the figure grows), so the unpatched arm swings as much as the control moves it. Needs captures after the picture is complete.', [
    'lushgarden.reset', 'peakstate.complexity_cv',
  ]),
  ...because('CURSOR moves where the next samples are painted, not how much is painted. Needs a measure of position.', [
    'rasterize.cursor',
  ]),
  ...because('GAIN spreads the samples around mid-grey, and the picture is averaged down before it is measured, which cancels that out. Needs full-size pixels.', [
    'rasterize.gain',
  ]),
  ...because('WRAP matters only once the paint reaches the bottom of the picture, after about a hundred frames. The sweep looks at the first thirty-three.', [
    'rasterize.wrap',
  ]),
  // These read clearly nearly every time. The counts are first tries in CI run 52224475116.
  ...because('Passed on the first try in 4 of 5 passes: the grains overlap at random, and now and then a capture catches the level mid-swing. Needs a run that starts from the same random state in both arms.', [
    'clouds.pitch_cv',
  ]),
  ...because('Passed on the first try in 4 of 5 passes: gates are short and far apart, so some passes catch almost none in either arm. Needs a count of gates over a longer time.', [
    'holidayCheer.clock',
  ]),
  ...because('Passed on the first try in 4 of 5 passes: all four channels carry white noise, whose level wanders by nearly as much as one channel changes it. Needs steady tones.', [
    'attenumix.cv3',
  ]),
  ...because('Passed on the first try in 4 of 5 passes: noise plays the resonator between strikes, so its brightness jumps from capture to capture. Needs a clean strike and nothing else playing.', [
    'rings.pitch',
  ]),
};
