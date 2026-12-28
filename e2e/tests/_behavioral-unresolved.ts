// Inputs the behavioral sweep cannot reliably detect yet, each with the reason.
//
// Being here does NOT mean the input works. It means nobody has shown that it
// does: a listed input that is really dead looks the same as one that is only
// hard to measure. Each reason names what a fix needs.
//
// Each reason says what the sweep cannot see and what would let it, so it can be
// checked. There were 132 rows here. 105 left once the sweep held still whatever hid the
// control: noise in place of a tone, a melody playing the voice, a moving test picture,
// random voltage on the neighbouring inputs (HOLD_STILL in the sweep). Suspect the sweep
// first, then the module.
//
// WHICH ROWS BELONG HERE. The two sides fail differently, so compare them:
//   * a row that is NOT listed turns a run red only if it misses on the first try AND on
//     the retry. One that misses 1 time in 10 does that about 1 time in 100;
//   * a listed row turns it red when it reads clearly ten times running, or does nothing
//     three times running (_behavioral-verdict.ts).
// So a row that misses now and then is left off. One missed first try in five passes is no
// reason to list it: `holidayCheer.clock` was listed for that and turned the next run red.
// List a row that misses often. The close call is `clouds.freeze_gate`: it missed 2 first
// tries of 13, and it has not read clearly more than four times running.
//
// This list rests on ten CI passes at nine captures (runs 52214823957 and 52224475116).
// Since #2557 the picture rows are measured one at a time, so older counts for them do not
// compare.
//
// Adding a row needs a reason, and never one of the six modules CI requires
// (behavioral-unresolved.test.ts).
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
};
