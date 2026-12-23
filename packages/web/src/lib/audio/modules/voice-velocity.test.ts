// NOTE VELOCITY in the voices (owner ruling 2026-12-23): a clip lane's velocity
// output patches itself into a voice's velocity input, and the voice plays
// velocity 100 (the clip player's own default) at today's level. The DSP law
// and the voices' renders are pinned in packages/dsp/src/note-velocity.test.ts;
// this pins the two facts that live on the web side of that line.

import { describe, expect, it } from 'vitest';
import { DEFAULT_VELOCITY } from './clip-types';
import { NOTE_VEL_UNITY } from '../../../../../dsp/src/lib/note-velocity';
import { planClipControl } from '$lib/graph/patch-convenience';
import { tidyVcoDef } from './tidy-vco';
import { treeohvoxDef } from './treeohvox';

describe('voice velocity', () => {
  it("plays the clip player's default velocity at today's level", () => {
    expect(NOTE_VEL_UNITY).toBe(DEFAULT_VELOCITY / 127);
  });

  it.each([
    ['tidyVco', tidyVcoDef, 'vel'],
    ['treeohvox', treeohvoxDef, 'vel_in'],
  ] as const)("a clip lane patches its velocity into %s's velocity input", (_name, def, port) => {
    const edges = planClipControl(def as never, 3) ?? [];
    expect(edges).toContainEqual({ fromPortId: 'vel3', toPortId: port, sourceType: 'cv', targetType: 'cv' });
  });
});
