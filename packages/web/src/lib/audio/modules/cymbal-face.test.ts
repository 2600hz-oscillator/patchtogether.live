// CYMBAL face — what the faceplate DECLARES, read through the same selectors
// the shell reads.
//
// module-face-lint proves this face is WELL-FORMED: every key ranked, every
// page legal, the hero split total. It cannot know whether the declarations
// are TRUE about this instrument: that the lane shows the controls a player
// reaches for, that the hero is the sound selector and its audition, that the
// crash-only controls really are crash-only. That is what follows.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { cymbalDef } from './cymbal';
import {
  curatedFace,
  dockFacePlan,
  dockPlanControls,
  faceTierCap,
  LANE_PLATE_MAX_CELLS,
  type FaceDefLike,
} from '$lib/ui/workflow/curated-face';
import { paramCellKind, momentaryParamIds } from '$lib/ui/workflow/shell-control-kind';
import { shellCellFor } from '$lib/ui/workflow/shell-cells';
import { PLATE_COLS, laneBodyPlan } from '$lib/ui/workflow/module-shell-model';
import { DOCK_TAB_MIN_BANDS, dockTabPlan } from '$lib/ui/workflow/dock-tabs-model';
import {
  faceAnnotationTally,
  facePageHeader,
  heroFacePlan,
  heroFacePlanIsTotal,
  type FaceplateDefLike,
} from '$lib/ui/workflow/dock-faceplate-model';
import { STRICT_FACES } from '$lib/ui/workflow/strict-faces';

const def = cymbalDef as unknown as FaceDefLike;

/** The control KEYS a tier surfaces, in rank order. */
function keysAt(tier: 'mini' | 'compact' | 'full' | 'dock'): string[] {
  return (curatedFace(def, tier)?.controls ?? []).map((c) => c.key);
}

const HERO = 'cymbal-hero-{n}';
const STRIKE = 'cymbal-strike-{n}';

describe('cymbal face — promoted', () => {
  it('is in STRICT_FACES, so module-face-lint holds it to the full contract', () => {
    expect(STRICT_FACES.has('cymbal')).toBe(true);
  });
});

describe('cymbal face — the tier ladder (order = PRIORITY)', () => {
  it('mini shows COLOR alone: dark-to-bright is the first thing to set on a cymbal', () => {
    expect(keysAt('mini')).toEqual(['color']);
  });

  it('compact adds the CLOSED decay beside the glyph', () => {
    const face = curatedFace(def, 'compact')!;
    expect(face.glyph, 'the compact tile keeps its live trace').toBe('scope');
    expect(keysAt('compact')).toEqual(keysAt('full').slice(0, faceTierCap('compact', 'trace')));
    expect(keysAt('compact')).toEqual(['color', 'closed_decay']);
  });

  it('the lane plate is two full rows: brightness, the three ring times, pitch and noise', () => {
    const full = keysAt('full');
    expect(full).toEqual(['color', 'closed_decay', 'open_decay', 'crash_decay', 'tune', 'noise']);
    expect(full.length, 'two full rows of the plate').toBe(PLATE_COLS * 2);
    expect(full.length).toBe(LANE_PLATE_MAX_CELLS);

    // Checked against the FIT PLAN, not restated: the plate renders exactly
    // what the cap selects.
    const plan = laneBodyPlan(curatedFace(def, 'full')!.cellHeights, 'trace', 'full');
    expect(plan.cellCount, 'the plate paints every selected cell (no silent truncation)').toBe(6);
    expect(plan.rowTracks).toHaveLength(2);
  });

  it('all three ring times reach the lane: the three sounds are equal citizens', () => {
    const full = keysAt('full');
    for (const id of ['closed_decay', 'open_decay', 'crash_decay']) expect(full).toContain(id);
  });

  it('nothing ranked past the plate reaches any lane tier', () => {
    const tail = (cymbalDef.face!.order as readonly string[]).slice(LANE_PLATE_MAX_CELLS);
    expect(tail[0], 'the audition is the first dock-only rank: a button has no lane form').toBe(STRIKE);
    for (const tier of ['mini', 'compact', 'full'] as const) {
      const shown = new Set(keysAt(tier));
      for (const key of tail) expect(shown.has(key), `${key} reached the '${tier}' tier`).toBe(false);
    }
  });

  it('the ranking names every param and both cells exactly once', () => {
    const order = cymbalDef.face!.order as readonly string[];
    expect(new Set(order).size).toBe(order.length);
    expect(order.slice().sort()).toEqual([...cymbalDef.params.map((p) => p.id), HERO, STRIKE].sort());
  });
});

describe('cymbal face — the dock bands (pages = FUNCTION)', () => {
  const plan = dockFacePlan(def)!;

  it('renders FIVE bands in signal order', () => {
    expect(plan.map((b) => b.id)).toEqual(['metal', 'tone', 'decay', 'crash', 'out']);
    expect(plan.map((b) => b.label)).toEqual(['1 · metal', '2 · tone', '3 · decay', 'crash only', 'out']);
  });

  it('stays UNTABBED: one scrolling column, so every band hint paints', () => {
    expect(plan.length).toBeLessThan(DOCK_TAB_MIN_BANDS);
    expect(dockTabPlan(plan), 'cymbal reads as ONE scrolling column').toBeNull();
  });

  it('the dock paints every param and both cells, each exactly once', () => {
    const flat = dockPlanControls(plan);
    expect(flat).toHaveLength(cymbalDef.params.length + cymbalDef.controlFamilies!.length);
    expect(new Set(flat.map((c) => c.key)).size).toBe(flat.length);
    expect(flat.filter((c) => c.kind === 'param')).toHaveLength(cymbalDef.params.length);
    for (const ctl of flat.filter((c) => c.kind === 'family')) {
      expect(shellCellFor('cymbal', ctl), `no shell cell for '${ctl.key}'`).toBeDefined();
    }
  });

  it('the OUT band lists its controls in the worklet’s ACTUAL chain order', () => {
    // The band hint says "drive, then the high-pass, then width, then level,
    // in that order". Read that order out of the core's per-sample output
    // stage rather than trusting the sentence.
    const src = readFileSync(
      fileURLToPath(new URL('../../../../../dsp/src/lib/cymbal-dsp.ts', import.meta.url)),
      'utf8',
    );
    const step = src.slice(src.indexOf('export function cymbalStep('));
    expect(step.length, 'cymbalStep not found in the core').toBeGreaterThan(100);
    const at = (needle: string): number => {
      const i = step.indexOf(needle);
      expect(i, `'${needle}' not found in cymbalStep`).toBeGreaterThan(-1);
      return i;
    };
    const order = [at('s.drivePre'), at('s.hA1'), at('s.wa'), at('s.outGain')];
    expect(order, 'drive → high-pass → width → level').toEqual(order.slice().sort((a, b) => a - b));
    expect(plan.find((b) => b.id === 'out')!.controls.map((c) => c.key)).toEqual(['drive', 'hpf', 'width', 'level']);
  });

  it('the CRASH ONLY band holds exactly the controls that leave the hats untouched', () => {
    // The claim "these change the crash and leave the hats alone" is proven
    // against the processor in packages/dsp/src/cymbal.test.ts. Here: the band
    // is those three and nothing else, and the crash's own decay is filed with
    // the other two decays where a player compares them.
    expect(plan.find((b) => b.id === 'crash')!.controls.map((c) => c.key)).toEqual(['crash_tune', 'bloom', 'wash']);
    expect(plan.find((b) => b.id === 'decay')!.controls.map((c) => c.key)).toEqual([
      'closed_decay',
      'open_decay',
      'crash_decay',
      'snap',
    ]);
  });

  it('the REAR renders every band exactly once, and no page claims the LEADING slot', async () => {
    const { rearFieldPlan } = await import('$lib/ui/workflow/rear-card-model');
    const bands = rearFieldPlan(cymbalDef as never).inputs;
    const ids = bands.map((b) => b.id);
    expect(new Set(ids).size, `a band rendered twice: ${ids.join(', ')}`).toBe(ids.length);
    for (const b of plan) {
      expect(['voice', 'signal'], `page '${b.id}' would claim the leading derived band`).not.toContain(b.id);
    }
  });

  it('the REAR leads with the seven performance jacks and the voice CV, headed STRIKE', async () => {
    const { rearFieldPlan } = await import('$lib/ui/workflow/rear-card-model');
    const bands = rearFieldPlan(cymbalDef as never).inputs;
    expect(bands[0]!.id).toBe('voice');
    expect(bands[0]!.label).toBe('strike');
    expect(bands[0]!.holes.map((h) => h.portId)).toEqual([
      'trigger_in',
      'voice_cv',
      'closed_in',
      'open_in',
      'crash_in',
      'accent_in',
      'choke_in',
      'pitch_cv',
    ]);
    // Every input has exactly one hole somewhere on the rear.
    const holes = bands.flatMap((b) => b.holes.map((h) => h.portId));
    expect(holes.slice().sort()).toEqual(cymbalDef.inputs.map((p) => p.id).sort());
  });
});

describe('cymbal face — the primitives each cell resolves to', () => {
  const momentary = momentaryParamIds(cymbalDef);

  it('VOICE paints a three-way switch at the dock, not a rotary printing 0, 1, 2', () => {
    const voice = cymbalDef.params.find((p) => p.id === 'voice')!;
    expect(paramCellKind(voice, momentary, 'dock')).toBe('segmented');
    // It never has to render in a lane, where a switch has no room.
    expect(keysAt('full')).not.toContain('voice');
  });

  it('every other param is a knob: no press-pad param and no grid', () => {
    expect(cymbalDef.face!.momentary ?? []).toEqual([]);
    expect(cymbalDef.face!.paramCells ?? {}).toEqual({});
    for (const p of cymbalDef.params) {
      if (p.id === 'voice') continue;
      expect(paramCellKind(p, momentary, 'dock'), `${p.id} renders as a knob`).toBe('knob');
    }
  });

  it('STRIKE is a live ACTION cell and is NOT a param: it writes nothing to the patch', () => {
    const ctl = curatedFace(def, 'dock')!.controls.find((c) => c.key === STRIKE)!;
    const cell = shellCellFor('cymbal', ctl);
    expect(cell, 'an unregistered family key renders an INERT cell').not.toBeNull();
    expect(cell!.kind).toBe('action');
    expect(cymbalDef.params.some((p) => /strike|trigger/i.test(p.id))).toBe(false);
  });
});

describe('cymbal faceplate structure — the hero PROMOTES, it does not copy', () => {
  const heroPlan = dockFacePlan(def)!;
  const split = heroFacePlan(cymbalDef as unknown as FaceplateDefLike, heroPlan);

  it('the picture, the VOICE switch and STRIKE leave band 1 and land in the hero, once each', () => {
    expect(split.hero?.cell?.key).toBe(HERO);
    expect(split.hero?.control?.key).toBe('voice');
    expect(split.hero?.action?.key).toBe(STRIKE);
    const stillInBands = dockPlanControls(split.bands).map((c) => c.key);
    expect(stillInBands, 'the picture is not rendered twice').not.toContain(HERO);
    expect(stillInBands, 'VOICE is not rendered twice').not.toContain('voice');
    expect(stillInBands, 'the audition is not rendered twice').not.toContain(STRIKE);
    expect(heroFacePlanIsTotal(heroPlan, split), 'nothing dropped, nothing duplicated').toBe(true);
  });

  it('the hero’s control is the SELECTOR for what its button plays', () => {
    // The pairing is the point: STRIKE and trigger_in play whatever VOICE
    // selects, so the two sit side by side. A hero built on any other control
    // would put the audition next to a knob it has nothing to do with.
    expect(cymbalDef.face!.hero).toEqual({ cell: HERO, control: 'voice', action: STRIKE });
    expect(cymbalDef.params.find((p) => p.id === 'voice')!.options).toHaveLength(3);
  });

  it('band 1 survives the promotion with the four source controls', () => {
    const metal = split.bands.find((b) => b.id === 'metal')!;
    expect(metal.controls.map((c) => c.key)).toEqual(['tune', 'spread', 'ring', 'noise']);
  });

  it('the promoted picture is a PANEL cell', () => {
    expect(shellCellFor('cymbal', split.hero!.cell!)?.kind).toBe('panel');
  });
});

describe('cymbal faceplate structure — the page header + band hints', () => {
  it('title and sentence are authored, and the resting faceplate paints neither', () => {
    const head = facePageHeader(cymbalDef as unknown as FaceplateDefLike, true)!;
    expect(head.title).toBe('Voice');
    expect(head.hint).toMatch(/one metal model/i);
    expect(head.hint).toMatch(/closed cuts off open/i);
    expect(facePageHeader(cymbalDef as unknown as FaceplateDefLike), 'at rest: no header').toBeNull();
  });

  it('all five bands describe themselves, and the toggle can reach every line', () => {
    const hints = Object.fromEntries((cymbalDef.face!.pages ?? []).map((p) => [p.id, p.hint ?? '']));
    expect(Object.values(hints).every((h) => h.length > 0)).toBe(true);
    expect(hints.metal).toMatch(/six square oscillators/i);
    expect(hints.tone).toMatch(/three resonant bands/i);
    expect(hints.decay).toMatch(/how long each sound rings/i);
    expect(hints.crash).toMatch(/leave the hats alone/i);
    expect(hints.out).toMatch(/in that order/i);
    expect(faceAnnotationTally(cymbalDef as unknown as FaceplateDefLike)).toEqual({
      title: 1,
      pageHint: 1,
      bandHints: 5,
      total: 7,
    });
  });
});
