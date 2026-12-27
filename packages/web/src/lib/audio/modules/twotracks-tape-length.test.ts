// What a recording reel writes into the shared rack.
import { describe, expect, it } from 'vitest';
import { shouldSaveTapeLength } from './twotracks';

/** Feed the reports of one take through the rule, as the module does. */
function take(reports: Array<[state: string, length: number]>, saved?: number): { writes: number; saved?: number } {
  let writes = 0;
  for (const [state, length] of reports) {
    if (!shouldSaveTapeLength(state, length, saved)) continue;
    saved = length;
    writes++;
  }
  return { writes, saved };
}
const growing = (state: string): Array<[string, number]> =>
  Array.from({ length: 900 }, (_, i) => [state, (i + 1) * 512]);

describe('shouldSaveTapeLength', () => {
  it('a ten second take is two writes: there is tape, and how much', () => {
    expect(take([...growing('rec'), ['idle', 460_900]])).toEqual({ writes: 2, saved: 460_900 });
  });

  it('punching out into playback writes the full length too', () => {
    expect(take([...growing('overdub'), ['play', 460_800]])).toEqual({ writes: 2, saved: 460_800 });
  });

  it('a second take over an old one writes only when it ends', () => {
    expect(take([...growing('rec'), ['idle', 460_800]], 100)).toEqual({ writes: 1, saved: 460_800 });
  });

  it('a tape that is loaded or unchanged', () => {
    expect(take([['idle', 48_000], ['play', 48_000], ['idle', 48_000]])).toEqual({ writes: 1, saved: 48_000 });
  });
});
