import { describe, expect, it } from 'vitest';
import { cableRefusalText, patchRefusalText } from './patch-refusal';
import { canConnect } from './types';

const TYPES = [
  'audio', 'pitch', 'gate', 'cv', 'modsignal', 'polyPitchGate',
  'keys', 'image', 'mono-video', 'video',
];

describe('patchRefusalText', () => {
  it('names the direction before the signal type', () => {
    expect(
      patchRefusalText({ direction: 'output', type: 'video' }, { direction: 'output', type: 'cv' }),
    ).toBe("An output can't go into another output");
    expect(
      patchRefusalText({ direction: 'input', type: 'audio' }, { direction: 'input', type: 'audio' }),
    ).toBe("An input can't go into another input");
  });

  it('reads the same whichever end the cable was picked up from', () => {
    const out = { direction: 'output', type: 'video' } as const;
    const input = { direction: 'input', type: 'audio' } as const;
    expect(patchRefusalText(out, input)).toBe("Video can't go into an audio jack");
    expect(patchRefusalText(input, out)).toBe("Video can't go into an audio jack");
  });

  it('says so when a jack has gone', () => {
    expect(patchRefusalText({ direction: 'output' }, { direction: 'input', type: 'cv' })).toBe(
      'That jack is no longer there',
    );
  });
});

describe('cableRefusalText', () => {
  it('has specific words for every pair the type rule refuses', () => {
    const vague: string[] = [];
    let refused = 0;
    for (const src of TYPES) {
      if (src === 'modsignal') continue; // an input-only type: nothing emits it
      for (const dst of TYPES) {
        if (canConnect(src, dst)) continue;
        refused++;
        if (cableRefusalText(src, dst) === cableRefusalText('nope', 'nope')) {
          vague.push(`${src} -> ${dst}`);
        }
      }
    }
    expect(refused).toBeGreaterThan(20);
    expect(vague).toEqual([]);
  });

  it('explains a refusal between two video jacks by what is different', () => {
    expect(cableRefusalText('video', 'mono-video')).toMatch(/black and white/);
    expect(cableRefusalText('video', 'image')).toMatch(/still/);
  });

  it('never prints a type id it does not know', () => {
    expect(cableRefusalText('someNewType', 'audio')).not.toContain('someNewType');
  });
});
