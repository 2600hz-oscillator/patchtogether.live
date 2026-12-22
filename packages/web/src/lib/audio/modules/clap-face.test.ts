// The PIN for CLAP's face — the design decisions, run through the same pure
// selectors the shell renders from (`curatedFace`, `dockFacePlan`,
// `heroFacePlan`, `rearFieldPlan`, `paramCellKind`, `shellCellFor`), so a
// later edit that undoes one of them fails HERE rather than in a screenshot.
//
// The registry-wide gates (module-face-lint, faces-parity) prove the face is
// WELL-FORMED: every param ranked, every cell operable, nothing drawn twice.
// They cannot tell whether it is the RIGHT shape. That is what this file
// holds: the lane tile a saved rack already shows, the band story, the order
// the bus band teaches, and where each jack sits on the back.
//
// ⚠ NOT a restatement of the def. Every assertion runs the def through a
// selector and checks the RESULT, so it fails on a change to the face OR to
// the selector's rules.
//
// WHAT THIS CANNOT SEE: pixels. Whether the dock faceplate actually fits and
// reads well is the VRT baseline's job (face-clap-dock), captured on CI.

import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { clapDef } from './clap';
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
import { consoleGridCols } from '$lib/ui/workflow/console-grid';
import { rearFieldPlan } from '$lib/ui/workflow/rear-card-model';

const def = clapDef as unknown as FaceDefLike;

/** The control KEYS a tier shows, in rank order. */
function keysAt(tier: 'mini' | 'compact' | 'full' | 'dock'): string[] {
  return (curatedFace(def, tier)?.controls ?? []).map((c) => c.key);
}

/** The first clap's ten param ids. */
const FIRST_TEN = clapDef.params.slice(0, 10).map((p) => p.id);
/** The sixteen the rework added. */
const ADDED = clapDef.params.slice(10).map((p) => p.id);

describe('clap face — the lane tile is the one old racks already show', () => {
  it('mini is SPREAD alone; compact adds PULSES', () => {
    expect(keysAt('mini')).toEqual(['spread']);
    expect(faceTierCap('compact', 'trace')).toBe(2);
    expect(keysAt('compact')).toEqual(['spread', 'pulses']);
    expect(curatedFace(def, 'compact')!.glyph).toBe('scope');
  });

  it('the full tile is the same six knobs as before the rework, in the same order', () => {
    // A rack on screen must not rearrange itself because the module grew. All
    // six are first-clap controls; nothing the rework added reaches a lane.
    const full = keysAt('full');
    expect(full).toEqual(['spread', 'pulses', 'snap', 'tone', 'width', 'tail']);
    expect(full.length).toBe(PLATE_COLS * 2);
    for (const key of full) expect(FIRST_TEN, key).toContain(key);

    // Checked against the FIT PLAN: the plate paints every selected cell.
    const plan = laneBodyPlan(curatedFace(def, 'full')!.cellHeights, 'trace', 'full');
    expect(plan.cellCount).toBe(6);
    expect(plan.rowTracks).toEqual([42, 42]);
  });

  it('nothing ranked 7th or later reaches any lane tier — including every added control', () => {
    const tail = (clapDef.face!.order as readonly string[]).slice(LANE_PLATE_MAX_CELLS);
    for (const id of ADDED) expect(tail, `${id} is dock-only`).toContain(id);
    for (const tier of ['mini', 'compact', 'full'] as const) {
      const shown = new Set(keysAt(tier));
      for (const key of tail) expect(shown.has(key), `${key} at '${tier}'`).toBe(false);
    }
  });

  it('the pad and the picture are the first two dock-only ranks', () => {
    const order = clapDef.face!.order as readonly string[];
    expect(order[LANE_PLATE_MAX_CELLS]).toBe('strike');
    // A panel selected at a lane tier fails module-face-lint; rank 8 keeps it out.
    expect(order[LANE_PLATE_MAX_CELLS + 1]).toBe('clap-hero-{n}');
  });
});

describe('clap face — the dock bands follow the sound', () => {
  const plan = dockFacePlan(def)!;

  it('five bands: three layers in the order the sound is made, then the bus in two', () => {
    expect(plan.map((b) => b.id)).toEqual(['burst', 'noise', 'room', 'drive', 'dynamics']);
    expect(plan.map((b) => b.label)).toEqual([
      '1 · burst — the hands',
      '2 · noise — the material',
      '3 · room — the tail',
      'bus · drive · tone',
      'bus · dynamics · out',
    ]);
  });

  it('stays one scrolling column — a seventh band would turn it into a tab rail', () => {
    expect(plan.length).toBeLessThan(DOCK_TAB_MIN_BANDS);
    expect(dockTabPlan(plan)).toBeNull();
  });

  it('every param is on the faceplate exactly once, plus the one picture', () => {
    const flat = dockPlanControls(plan);
    expect(flat).toHaveLength(clapDef.params.length + clapDef.controlFamilies!.length);
    expect(new Set(flat.map((c) => c.key)).size).toBe(flat.length);
    expect(flat.filter((c) => c.kind === 'param').map((c) => c.key).sort()).toEqual(
      clapDef.params.map((p) => p.id).sort(),
    );
    const panels = flat.filter((c) => shellCellFor('clap', c)?.kind === 'panel');
    expect(panels.map((c) => c.key)).toEqual(['clap-hero-{n}']);
  });

  it('each control sits with the LAYER it shapes', () => {
    const bandOf = (key: string) =>
      plan.find((b) => dockPlanControls([b]).some((c) => c.key === key))?.id;
    // The hands: how many, how far apart, how even, how long each rings.
    for (const k of ['spread', 'pulses', 'loose', 'burst_decay', 'build']) expect(bandOf(k), k).toBe('burst');
    // What a hand is made of.
    for (const k of ['color', 'tone', 'width', 'body', 'air']) expect(bandOf(k), k).toBe('noise');
    // What follows. SNAP is here because it is how much ROOM you hear.
    for (const k of ['tail', 'snap', 'room_tone', 'room_gate', 'room_early']) expect(bandOf(k), k).toBe('room');
    for (const k of ['drive', 'crush', 'low_cut', 'tilt']) expect(bandOf(k), k).toBe('drive');
    for (const k of ['attack', 'sustain', 'glue', 'level', 'stereo', 'ceiling']) expect(bandOf(k), k).toBe('dynamics');
  });

  it('the dynamics band is two equal clusters, so it lays out as an aligned grid like the kick\'s', () => {
    const dyn = plan[4]!;
    expect(dyn.controls, 'every cell is claimed by a cluster').toEqual([]);
    expect(dyn.clusters.map((c) => c.label)).toEqual(['transient · glue', 'level · stereo · ceiling']);
    expect(dyn.clusters[0]!.controls.map((c) => c.key)).toEqual(['attack', 'sustain', 'glue']);
    expect(dyn.clusters[1]!.controls.map((c) => c.key)).toEqual(['level', 'stereo', 'ceiling']);
    expect(consoleGridCols(dyn)).toBe(3);
    // No other band is a grid.
    for (const b of plan.slice(0, 4)) expect(consoleGridCols(b), b.id).toBeNull();
  });

  it('…and the two bus bands teach the DSP\'s real order, read from the DSP source', () => {
    // The assertion above pins whatever the def says. A wrong def would pass
    // it. So read the other side: the order the stages are applied in the
    // step function must be the order the faceplate lists them.
    const src = readFileSync(
      fileURLToPath(new URL('../../../../../dsp/src/lib/clap-dsp.ts', import.meta.url)),
      'utf8',
    );
    const body = src.slice(src.indexOf('export function clapStepStereo('));
    expect(body.length, 'clapStepStereo moved — re-anchor this gate').toBeGreaterThan(1000);
    // One anchor per stage: the first place the step function reads that
    // stage's own param.
    const anchors: ReadonlyArray<readonly [string, string]> = [
      ['drive', 'p.drive'],
      ['crush', 'p.crush'],
      ['low_cut', 'p.lowCut'],
      ['tilt', 'p.tilt'],
      ['attack', 'p.attack'],
      ['sustain', 'p.sustain'],
      ['glue', 'p.glue'],
      ['level', 'p.level'],
      ['ceiling', 'p.ceiling'],
    ];
    const at = anchors.map(([id, needle]) => {
      const i = body.indexOf(needle);
      expect(i, `${needle} is not read in clapStepStereo — re-anchor this gate`).toBeGreaterThan(0);
      return [id, i] as const;
    });
    const dspOrder = [...at].sort((a, b) => a[1] - b[1]).map(([id]) => id);

    // The faceplate's order for the same stages (STEREO is not a stage with a
    // position of its own: it scales the side signal that runs through all of
    // them, so it is left out of the comparison).
    const faceOrder = [...plan[3]!.controls, ...plan[4]!.clusters.flatMap((c) => c.controls)]
      .map((c) => c.key)
      .filter((k) => k !== 'stereo');
    expect(faceOrder).toEqual(dspOrder);
  });
});

describe('clap face — the hero', () => {
  const plan = dockFacePlan(def)!;
  const split = heroFacePlan(clapDef as unknown as FaceplateDefLike, plan);

  it('the picture, SPREAD and the pad leave band 1 and land in the hero, once each', () => {
    expect(split.hero?.cell?.key).toBe('clap-hero-{n}');
    expect(split.hero?.control?.key).toBe('spread');
    expect(split.hero?.action?.key).toBe('strike');
    const inBands = dockPlanControls(split.bands).map((c) => c.key);
    for (const k of ['clap-hero-{n}', 'spread', 'strike']) expect(inBands, k).not.toContain(k);
    expect(heroFacePlanIsTotal(plan, split), 'nothing dropped, nothing drawn twice').toBe(true);
  });

  it('band 1 keeps the rest of the hands — it is not left as an empty header', () => {
    const burst = split.bands.find((b) => b.id === 'burst')!;
    expect(burst.controls.map((c) => c.key)).toEqual(['pulses', 'loose', 'burst_decay', 'build']);
    // All five bands survive the split (the VRT roster counts them).
    expect(split.bands.map((b) => b.id)).toEqual(['burst', 'noise', 'room', 'drive', 'dynamics']);
  });

  it('the pad is a press-and-release pad; every other param is a knob', () => {
    const momentary = momentaryParamIds(clapDef);
    expect([...momentary]).toEqual(['strike']);
    for (const p of clapDef.params) {
      expect(paramCellKind(p, momentary, 'dock'), p.id).toBe(p.id === 'strike' ? 'momentary' : 'knob');
    }
  });
});

describe('clap face — the words on it', () => {
  it('the header is annotation: written on the def, not painted at rest', () => {
    const head = facePageHeader(clapDef as unknown as FaceplateDefLike, true)!;
    expect(head.title).toBe('Voice');
    expect(head.hint).toMatch(/the hands/);
    expect(head.hint).toMatch(/the room/);
    expect(facePageHeader(clapDef as unknown as FaceplateDefLike)).toBeNull();
    expect(faceAnnotationTally(clapDef as unknown as FaceplateDefLike)).toEqual({
      title: 1, pageHint: 1, bandHints: 5, total: 7,
    });
  });

  it('every band says what it does, separately from its name', () => {
    for (const page of clapDef.face!.pages ?? []) {
      expect(page.hint?.length ?? 0, `${page.id} has a hint`).toBeGreaterThan(20);
      expect(page.label, `${page.id}: the hint is not fused onto the label`).not.toContain(page.hint!);
    }
  });

  it('the drive band\'s hint lists its stages in the order the band shows them', () => {
    const drive = (clapDef.face!.pages ?? []).find((p) => p.id === 'drive')!;
    expect(drive.hint).toBe('Dirt and tone for the whole clap, in this order: drive, crush, low cut, tilt.');
    expect(drive.controls).toEqual(['drive', 'crush', 'low_cut', 'tilt']);
  });
});

describe('clap face — the back of the module', () => {
  const rear = rearFieldPlan(clapDef as never);

  it('every input jack is on the back exactly once', () => {
    const holes = rear.inputs.flatMap((b) => [
      ...b.holes.map((h) => h.portId),
      ...(b.clusters ?? []).flatMap((c) => c.holes.map((h) => h.portId)),
    ]);
    expect(holes.slice().sort()).toEqual(clapDef.inputs.map((p) => p.id).sort());
    expect(new Set(holes).size).toBe(holes.length);
  });

  it('the first band is the three jacks that PLAY the clap', () => {
    const lead = rear.inputs[0]!;
    expect(lead.id).toBe('voice');
    expect(lead.label).toBe('strike · accent · choke');
    expect(lead.holes.map((h) => h.portId)).toEqual(['trigger_in', 'accent_in', 'choke_in']);
  });

  it('the CV bands mirror the front bands, and no heading is the start of another', () => {
    const ids = rear.inputs.map((b) => b.id);
    expect(ids).toEqual(['voice', 'burst', 'noise', 'room', 'drive', 'dynamics']);
    expect(new Set(ids).size, 'a band drawn twice').toBe(ids.length);
    // The first clap's three direct CVs sit with the layer they move.
    const bandOf = (port: string) =>
      rear.inputs.find((b) => b.holes.some((h) => h.portId === port))?.id;
    expect(bandOf('spread_cv')).toBe('burst');
    expect(bandOf('tone_cv')).toBe('noise');
    expect(bandOf('tail_cv')).toBe('room');
    const labels = rear.inputs.map((b) => (b.label ?? '').toLowerCase());
    for (const a of labels) {
      for (const b of labels) {
        if (a !== b) expect(b.startsWith(a), `'${a}' heads '${b}'`).toBe(false);
      }
    }
  });

  it('the dynamics CVs split the way the front clusters do', () => {
    const dyn = rear.inputs.find((b) => b.id === 'dynamics')!;
    expect((dyn.clusters ?? []).map((c) => [c.label, c.holes.map((h) => h.portId)])).toEqual([
      ['transient · glue', ['attack_cv', 'sustain_cv', 'glue_cv']],
      ['level · stereo · ceiling', ['level_cv', 'stereo_cv', 'ceiling_cv']],
    ]);
  });

  it('two output jacks with two different names: AUDIO (the mono jack, as before) and STEREO', () => {
    // The pair is drawn as ONE jack named from the stem its two ids share. Had
    // it been `audio_l` + `audio_r` like the kick's, that jack would read
    // AUDIO — the same as the mono jack beside it. Two jacks with one name is
    // the mispatch, and it is why the pair is `stereo_l` + `stereo_r`.
    const out = rear.outputs.flatMap((b) => b.holes);
    expect(out.map((h) => h.portId)).toEqual(['audio_out', 'stereo_l']);
    const names = out.map((h) => (h as { label?: string }).label);
    expect(names).toEqual(['AUDIO', 'STEREO']);
  });
});
