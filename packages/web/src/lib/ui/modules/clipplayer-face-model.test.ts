// THE CLIP PLAYER FACE — its model, its promotion, and the legs the shared
// gates cannot carry on this module.
//
// ⚠ WHAT THE SHARED GATES DO AND DO NOT SEE HERE. `module-face-lint` reads the
// DEF, so it holds the ranks, the pages and the family completeness; the
// `faces-parity` sweep drives the DOCK and proves each of the six panels is
// operable. Neither can see: which surface a gesture came from (the extraction
// of the clip menu), whether the panels write through the shared seams or
// re-implement them, whether the tile body stayed cheap, or whether the four
// DELETED families still paint somewhere. That is this file's subject.
//
// PURE. The projections under test take a plain object; the source-level legs
// read files. No Y.Doc, no browser, no engine — which is the whole reason the
// reads were split out of the 3,652-line card in the first place.

import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { clipplayerDef } from '$lib/audio/modules/clipplayer';
import {
  CLIP_LANES,
  CLIP_SLOTS,
  clipIndex,
  defaultNoteClip,
  type ClipPlayerData,
} from '$lib/audio/modules/clip-types';
import { RATE_DEFAULT_INDEX, RATE_LABELS } from '$lib/audio/modules/clip-clock';
import {
  SCENE_REPEAT_CYCLE,
  clipplayerHasAnyClip,
  clipplayerLaneViews,
  clipplayerPadState,
  clipplayerPadViews,
  clipplayerPlayingLaneCount,
  clipplayerSceneViews,
  nextSceneRepeat,
} from './clipplayer/clipplayer-face-model';
import { curatedFace, laneOrder, type FaceDefLike } from '$lib/ui/workflow/curated-face';
import { panelCellKeys } from '$lib/ui/workflow/shell-cells';
import { STRICT_FACES, migrated } from '$lib/ui/workflow/strict-faces';
import { NON_SHELL_LANE_TYPES, laneRenderKind } from '$lib/ui/workflow/legacy-fallback';

const DEF = clipplayerDef as unknown as FaceDefLike;
const LANE_TIERS = ['mini', 'compact', 'full'] as const;

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = resolve(HERE, 'clipplayer');
const read = (f: string) => readFileSync(resolve(DIR, f), 'utf8');
const PANELS = [
  'ClipplayerLaunchPanel.svelte',
  'ClipplayerNotePanel.svelte',
  'ClipplayerMonoPanel.svelte',
  'ClipplayerRatePanel.svelte',
  'ClipplayerArmPanel.svelte',
  'ClipplayerScenePanel.svelte',
] as const;

/** A player with one loaded clip in lane 0 slot 0 and lane 1 playing slot 2. */
function loadedData(): ClipPlayerData {
  return {
    clips: { [String(clipIndex(0, 0))]: defaultNoteClip(), [String(clipIndex(2, 1))]: defaultNoteClip() },
    playing: [null, 2, null, null, null, null, null, null],
  } as unknown as ClipPlayerData;
}

describe('clipplayer face — the promotion', () => {
  it('declares a face and is in STRICT_FACES', () => {
    expect(clipplayerDef.face, 'the def declares a face').toBeTruthy();
    expect(STRICT_FACES.has('clipplayer')).toBe(true);
    expect(migrated('clipplayer')).toBe(true);
  });

  // ⚠ THE SPLIT-BRAIN LEG, and it is the one that matters most on this module.
  // `NON_SHELL_LANE_TYPES` short-circuits `laneRenderKind` BEFORE `migrated` is
  // read, while `DockFullView` switches on bare `STRICT_FACES` — so membership
  // plus promotion means the CANVAS paints the verbatim card and the DOCK
  // paints the faceplate, two different instruments for one node. No other gate
  // reads both sides. Both directions, so re-adding the entry is RED.
  it('is NOT in NON_SHELL_LANE_TYPES — the carve-out and the promotion cannot coexist', () => {
    expect(NON_SHELL_LANE_TYPES.has('clipplayer')).toBe(false);
    expect(
      laneRenderKind({ userDocked: false, type: 'clipplayer', laneNative: false }),
      'the lane renders the shell, not the verbatim card',
    ).toBe('shell');
  });

    // ⚠ A SECOND LEG STOOD HERE AND ITS SUBJECT IS GONE. It asserted that a
    // second renderer still painted the verbatim pre-promotion instrument,
    // "which is what keeps the existing specs meaningful rather than merely
    // passing". Those specs were re-pointed at the shipping surface during the
    // e2e inversion, and there is no second arm to return: the kind is now
    // `'shell' | 'native' | 'stub'`. The promotion assertion above is the whole
    // claim, and it no longer needs a companion to be non-vacuous — the
    // carve-out leg is what keeps it honest.
});

describe('clipplayer face — the ranking', () => {
  it('ranks every param and every declared family exactly once', () => {
    const order = clipplayerDef.face!.order;
    const want = [
      ...clipplayerDef.params.map((p) => p.id),
      ...(clipplayerDef.controlFamilies ?? []).map((f) => `${f.id}-{n}`),
    ];
    expect([...order].sort()).toEqual([...want].sort());
    expect(new Set(order).size, 'no duplicate rank').toBe(order.length);
  });

  // ⚠ SIX FAMILIES, AND THE COUNT IS THE POINT. It was TEN; four are deleted in
  // the promotion because a pure or conditional READOUT has no gesture a
  // faces-parity probe can drive, and a family that cannot be probed is a cell
  // nothing can prove is alive. Naming them here means re-adding one without a
  // cell is red rather than discovered in a sweep.
  it('declares SIX families, and the four deleted ones are gone', () => {
    expect((clipplayerDef.controlFamilies ?? []).map((f) => f.id).sort()).toEqual([
      'clipplayer-auto-arm',
      'clipplayer-cell',
      'clipplayer-mono',
      'clipplayer-pad',
      'clipplayer-rate',
      'clipplayer-scene-repeat',
    ]);
  });

  // ⚠ AND THE DELETED FOUR MUST NOT LEAVE AN ORPHANED DOC KEY BEHIND. The docs
  // lint catches that too; this leg states the intent at the source, so a
  // half-revert (family back, docs still gone, or vice versa) is red here.
  it('no docs.controls key survives for a deleted family', () => {
    const keys = Object.keys(clipplayerDef.docs?.controls ?? {});
    for (const gone of ['auto-assigned', 'auto-cap', 'auto-override', 'clear-auto']) {
      expect(keys, `docs for the deleted family ${gone}`).not.toContain(`clipplayer-${gone}-{n}`);
    }
  });

  // ⚠ THERE IS NO HERO, AND THAT IS THE OWNER'S P0 EXPRESSED AS A DECLARATION
  // (2026-09-04: "we do NOT want the clip viewer always visible … at which
  // point, we do not see the grid"). `heroFacePlan` promotes the hero cell OUT
  // of its band and ModuleShell paints it ABOVE `.dock-pages`, outside every
  // tab panel — so a hero launch grid stays on screen on the EDITOR tab no
  // matter what the rail says, and the instruction becomes undeliverable. The
  // grid is an ordinary panel on the `play` page instead, and `play` is
  // `pages[0]` and therefore the DEFAULT tab: a freshly opened faceplate paints
  // the launch grid. (The page was `session` until the 2026-12-19 redesign.)
  it('declares NO hero — the launch grid is a hideable band, not a promoted picture', () => {
    expect(clipplayerDef.face!.hero, 'a hero cannot be hidden by the rail').toBeUndefined();
    expect(panelCellKeys('clipplayer'), 'the grid is still a PF-14 panel').toContain(
      'clipplayer-pad-{n}',
    );
    const pages = clipplayerDef.face!.pages ?? [];
    expect(pages[0]!.id, 'the launch grid is the default tab').toBe('play');
    expect(pages[0]!.controls).toContain('clipplayer-pad-{n}');
  });

  // ⚠ THE PANEL/LANE-TIER RULE, ASSERTED AS ARITHMETIC RATHER THAN TRUSTED.
  // `module-face-lint` refuses a panel SELECTED at a lane tier, and the 'full'
  // plate holds six cells — so every panel must sit at index >= 6 of
  // `laneOrder`. It used to DROP the hero cell and now drops nothing, which is
  // exactly why the launch grid had to be ranked eighth rather than first:
  // seven params hold ranks 0..6 and the grid takes 7.
  it('no panel is reachable at a lane tier — every one ranks past the plate', () => {
    const lane = laneOrder(clipplayerDef.face!);
    const panels = new Set(panelCellKeys('clipplayer'));
    for (const [i, key] of lane.entries()) {
      if (!panels.has(key)) continue;
      expect(i, `${key} must rank past the six-cell plate`).toBeGreaterThanOrEqual(6);
    }
    // …and the positive half: there ARE panels in the lane order, so the loop
    // above is not vacuously green.
    expect(lane.filter((k) => panels.has(k)).length).toBeGreaterThan(0);
  });

  it('every lane tier paints only PARAM cells — the launcher is dock-only', () => {
    for (const tier of LANE_TIERS) {
      const controls = curatedFace(DEF, tier)!.controls;
      expect(controls.length, `${tier} paints something`).toBeGreaterThan(0);
      for (const c of controls) {
        expect(c.kind, `${tier}: ${c.key} is a param cell`).toBe('param');
      }
    }
    // …and the DOCK is where the launcher lives: every family reaches it.
    const dock = curatedFace(DEF, 'dock')!.controls;
    expect(dock.filter((c) => c.kind === 'family')).toHaveLength(
      (clipplayerDef.controlFamilies ?? []).length,
    );
  });

  // ⚠ FIVE HONEST PAGES **AND** AN OWNER-INSTRUCTED RAIL. The face has five
  // bands, UNDER `DOCK_TAB_MIN_BANDS`, and it is still railed, because the rail
  // is not being taken for density: it is the only mechanism that hides a band,
  // and hiding the grid while the editor shows is the owner's 2026-09-04 P0
  // verbatim. The pages are NOT padded to reach seven — the ruttetra ruling
  // stands.
  //
  // THE FIVE ARE THE OWNER-ACCEPTED REDESIGN (2026-12-19, verbatim: "i accept
  // all your proposals on that we can build it."). They were four —
  // session / channels / editor / playback — and each new tab is one job: play
  // clips, edit one, record audio, arrange, set up. The owner also asked, of the
  // third: "make sure the audio recording tab is clearly labeled Audio
  // Recorder."
  it('five honest pages, an owner-instructed rail, and every ranked key is on one', () => {
    const pages = clipplayerDef.face!.pages ?? [];
    expect(pages.map((p) => p.id)).toEqual(['play', 'edit', 'rec', 'arrange', 'setup']);
    expect(pages.map((p) => p.label)).toEqual(['play', 'edit', 'audio recorder', 'arrange', 'setup']);
    const claimed = new Set(pages.flatMap((p) => p.controls));
    expect([...clipplayerDef.face!.order].sort()).toEqual([...claimed].sort());
    expect(pages.length, 'unpadded — the rail is NOT earned by band count').toBeLessThan(7);
    expect(clipplayerDef.face!.tabbed, 'the owner-instructed rail opt-in').toBe(true);
    // One fitted row of tabs, and no shell caption under a panel whose tab
    // already names it (accepted decision 2).
    expect(clipplayerDef.face!.tabRail).toBe('fit');
    expect(clipplayerDef.face!.panelCaptions).toBe(false);
  });

  // ⚠ THE GRID AND THE EDITOR ARE ON DIFFERENT PAGES, WHICH IS THE WHOLE FIX.
  // On a railed face exactly one band renders (`dockBandVisible`), so two
  // controls on two pages can never be on screen together — that is the legacy
  // card's mutually exclusive `cardView` branches, expressed as declaration.
  // Asserted here rather than left to the e2e because the e2e can only observe
  // one arrangement of a declaration that could quietly merge the two pages.
  it('the launch grid and the piano roll live on DIFFERENT pages', () => {
    const pages = clipplayerDef.face!.pages ?? [];
    const gridPage = pages.find((p) => p.controls.includes('clipplayer-pad-{n}'))!;
    const rollPage = pages.find((p) => p.controls.includes('clipplayer-cell-{n}'))!;
    expect(gridPage.id).toBe('play');
    expect(rollPage.id).toBe('edit');
    expect(gridPage.id, 'one band renders at a time — same page = both visible').not.toBe(
      rollPage.id,
    );
  });

  // ⚠ ONE JOB PER TAB, SO EACH FAMILY HAS ONE HOME. This used to assert that
  // the grid's page ALSO carried the scene-repeat band ("a row of the grid IS a
  // scene"). The 2026-12-19 redesign moves the repeat counts to ARRANGE, where
  // the chain they form is edited, and keeps the link on the grid as paint: a
  // row's launch button shows that scene's repeat count.
  it('each family is on exactly one page, and Play is the grid alone', () => {
    const pages = clipplayerDef.face!.pages ?? [];
    const pageOf = (key: string) => pages.filter((p) => p.controls.includes(key)).map((p) => p.id);
    expect(pageOf('clipplayer-pad-{n}')).toEqual(['play']);
    expect(pageOf('clipplayer-cell-{n}')).toEqual(['edit']);
    expect(pageOf('clipplayer-auto-arm-{n}')).toEqual(['rec']);
    expect(pageOf('clipplayer-scene-repeat-{n}')).toEqual(['arrange']);
    expect(pageOf('clipplayer-mono-{n}')).toEqual(['setup']);
    expect(pageOf('clipplayer-rate-{n}')).toEqual(['setup']);
    // …and that list is every family the def declares, so none is homeless.
    const families = panelCellKeys('clipplayer');
    expect(families).toHaveLength((clipplayerDef.controlFamilies ?? []).length);
    for (const f of families) expect(pageOf(f), f).toHaveLength(1);

    const play = pages.find((p) => p.id === 'play')!;
    expect(play.controls).toEqual(['clipplayer-pad-{n}']);
    expect(play.hint, 'the band has a hint to paint').toBeTruthy();
    // The row-is-a-scene link, kept as paint on the row's own launch button.
    const grid = read('ClipplayerLaunchPanel.svelte');
    expect(grid).toContain('clipplayer-scene-launch-');
    expect(grid).toContain('data-repeat=');
  });

  it("glyph is 'none' — a per-lane module refuses the lane-1 meter", () => {
    expect(clipplayerDef.face!.glyph).toBe('none');
    // Since slice 5 the def DOES declare audio outputs (audio{N}L/R, the
    // per-lane clip returns), so a live meter glyph WOULD resolve — onto lane
    // 1's output, which is silent whenever lane 1 holds no audio clip and says
    // nothing about the other seven. 'none' is now a decision, not the only
    // literal that compiles; the tileBody strip is the per-lane glance.
    expect(clipplayerDef.outputs.filter((o) => o.type === 'audio').length).toBe(16);
  });

  // ⚠ ALL SIX ARE PANELS, and each one's PROBE is what `shell-cells.test.ts`
  // then checks for usability — an unregistered key renders `data-cell-inert`
  // and fails both that gate and the parity sweep.
  it('every ranked family resolves to a registered PANEL cell', () => {
    const panels = new Set(panelCellKeys('clipplayer'));
    for (const f of clipplayerDef.controlFamilies ?? []) {
      expect(panels, `${f.id} resolves to a panel cell`).toContain(`${f.id}-{n}`);
    }
    expect(panels.size, 'and the module registers no cell nothing ranks').toBe(
      (clipplayerDef.controlFamilies ?? []).length,
    );
  });
});

describe('clipplayer face — the pure projections', () => {
  it('an empty player projects 64 empty pads and eight default lanes', () => {
    const pads = clipplayerPadViews(undefined);
    expect(pads).toHaveLength(CLIP_LANES * CLIP_SLOTS);
    expect(pads.every((p) => p.state === 'empty' && !p.hasClip && !p.hasAuto)).toBe(true);

    const lanes = clipplayerLaneViews(undefined);
    expect(lanes).toHaveLength(CLIP_LANES);
    for (const l of lanes) {
      expect(l.mono, 'POLY is the default').toBe(false);
      expect(l.rate).toBe(RATE_DEFAULT_INDEX);
      expect(l.rateLabel).toBe(RATE_LABELS[RATE_DEFAULT_INDEX]);
      expect(l.armed).toBe(false);
      expect(l.playing).toBeNull();
      // A CONCRETE hex on every lane, never null — a caller cannot paint a lane
      // with no colour at all.
      expect(l.color).toMatch(/^#[0-9a-f]{6}$/);
    }
    // Eight DISTINCT default hues, which is what makes a column identifiable.
    expect(new Set(lanes.map((l) => l.color)).size).toBe(CLIP_LANES);
  });

  it('a loaded player projects loaded and playing pads', () => {
    const d = loadedData();
    expect(clipplayerPadState(d, clipIndex(0, 0))).toBe('loaded');
    expect(clipplayerPadState(d, clipIndex(2, 1))).toBe('playing');
    expect(clipplayerPadState(d, clipIndex(3, 3))).toBe('empty');
    expect(clipplayerHasAnyClip(d)).toBe(true);
    expect(clipplayerHasAnyClip(undefined)).toBe(false);
    expect(clipplayerPlayingLaneCount(d)).toBe(1);
    expect(clipplayerPlayingLaneCount(undefined)).toBe(0);
  });

  // ⚠ THE PRECEDENCE IS LOAD-BEARING AND IT IS NOT ALPHABETICAL. A pending STOP
  // on the pad that is currently sounding is the single most important thing
  // the grid can say, and `lanePlaying === slot` is true throughout it — so
  // QUEUED must win over PLAYING or the change coming is invisible.
  it('QUEUED wins over PLAYING, including a pending stop on the playing pad', () => {
    const d = { ...loadedData(), queued: [null, 'stop', null, null, null, null, null, null] } as unknown as ClipPlayerData;
    expect(clipplayerPadState(d, clipIndex(2, 1))).toBe('queued');

    const switching = {
      ...loadedData(),
      clips: { ...(loadedData().clips as object), [String(clipIndex(5, 1))]: defaultNoteClip() },
      queued: [null, 5, null, null, null, null, null, null],
    } as unknown as ClipPlayerData;
    expect(clipplayerPadState(switching, clipIndex(5, 1)), 'the incoming pad').toBe('queued');
    expect(clipplayerPadState(switching, clipIndex(2, 1)), 'the outgoing pad still sounds').toBe('playing');
  });

  it('scene views default to infinite and read a set count', () => {
    const none = clipplayerSceneViews(undefined);
    expect(none).toHaveLength(CLIP_SLOTS);
    expect(none.every((s) => s.count === 0 && s.label === '∞')).toBe(true);

    const set = clipplayerSceneViews({ sceneRepeats: { '3': 4 } } as unknown as ClipPlayerData);
    expect(set[3]!.count).toBe(4);
    expect(set[3]!.label).toBe('×4');
    expect(set[0]!.label).toBe('∞');
  });

  it('the repeat cycle wraps, and an off-ring count falls back to infinite', () => {
    // The card's gesture, and the face's: ∞ → 2 → 3 → 4 → 8 → ∞.
    expect(SCENE_REPEAT_CYCLE[0], 'the cycle starts at the quiet default').toBe(0);
    let cur = 0;
    const seen: number[] = [];
    for (let i = 0; i < SCENE_REPEAT_CYCLE.length; i++) {
      cur = nextSceneRepeat(cur);
      seen.push(cur);
    }
    expect(seen).toEqual([2, 3, 4, 8, 0]);
    // A Launchpad-set count that is not on the ring (1..63 are all legal there)
    // must not make the gesture a NO-OP: it falls to the ring's first entry.
    expect(nextSceneRepeat(37)).toBe(0);
    expect(nextSceneRepeat(37)).not.toBe(37);
  });

  it('a dangling automation assignment is not counted', () => {
    const d = { autoAssign: { alive: 0, deleted: 0 } } as unknown as ClipPlayerData;
    expect(clipplayerLaneViews(d)[0]!.assigned, 'no filter: both counted').toBe(2);
    expect(
      clipplayerLaneViews(d, (id) => id === 'alive')[0]!.assigned,
      'the ghost is filtered while the prune catches up',
    ).toBe(1);
  });

  // ── THE RECORDER'S REFUSAL, PROJECTED PER LANE ───────────────────────────
  //
  // ⚠ THE DEFECT (owner, 2026-09-09): arm a lane, start the transport, and the
  // toggle "just stays red and keeps playing". The registry had refused the
  // arm and said so ONLY to console.warn and to `lastRefusal(nodeId)`, which
  // nothing but its own test read. The registry now keys a refusal PER LANE
  // (`laneRefusals(nodeId)`, one sentence or null per lane), so this
  // projection does no attribution — it applies the staleness rule and
  // nothing else. These legs pin that rule, and, as load-bearing, the cases
  // where it must NOT paint.
  const NOTE_REFUSAL = 'lane 3 slot 2 holds a note clip with notes in it — clear it or pick another slot';
  const RACK_REFUSAL = 'this browser has no OPFS clip media store (worker sync access required)';
  const armed = (...lanes: number[]): ClipPlayerData =>
    ({ recArm: Object.fromEntries(lanes.map((l) => [String(l), true])) }) as unknown as ClipPlayerData;
  /** The registry's shape: eight entries, a sentence where a lane is refused. */
  const refusals = (at: Record<number, string>): readonly (string | null)[] =>
    Array.from({ length: 8 }, (_, l) => at[l] ?? null);

  it('no refusal → every lane null, whether or not one is armed', () => {
    expect(clipplayerLaneViews(undefined).every((l) => l.recRefusal === null)).toBe(true);
    expect(clipplayerLaneViews(armed(0, 4)).every((l) => l.recRefusal === null)).toBe(true);
    expect(clipplayerLaneViews(armed(0), undefined, refusals({})).every((l) => l.recRefusal === null)).toBe(true);
    // A short or empty array (a registry with no entry for this node) is no refusal.
    expect(clipplayerLaneViews(armed(0, 7), undefined, []).every((l) => l.recRefusal === null)).toBe(true);
  });

  // ⚠ THE STALE CASE. The registry retires a lane's refusal on its toggle
  // being OFF, but only on its next pump; the Y.Doc toggle repaints this
  // surface first. In that tick the sentence is still there, describing a
  // press nobody is making — and it must not paint.
  it('STALE: a refusal on a lane that is not armed paints nowhere', () => {
    for (const reason of [NOTE_REFUSAL, RACK_REFUSAL]) {
      const lanes = clipplayerLaneViews(undefined, undefined, refusals({ 2: reason }));
      expect(lanes.every((l) => l.recRefusal === null), reason).toBe(true);
      // …including a player whose OTHER fields are busy.
      const busy = clipplayerLaneViews(loadedData(), undefined, refusals({ 2: reason }));
      expect(busy.every((l) => l.recRefusal === null), reason).toBe(true);
      // …and with a DIFFERENT lane armed: the sentence is lane 3's, not lane 5's.
      const other = clipplayerLaneViews(armed(4), undefined, refusals({ 2: reason }));
      expect(other.every((l) => l.recRefusal === null), reason).toBe(true);
    }
  });

  it('a refusal lands on ITS armed lane and no other', () => {
    // Lanes 3 and 5 (indices 2 and 4) armed; only lane 3 is refused.
    const lanes = clipplayerLaneViews(armed(2, 4), undefined, refusals({ 2: NOTE_REFUSAL }));
    expect(lanes[2]!.recRefusal).toBe(NOTE_REFUSAL);
    expect(lanes[4]!.recRefusal, 'armed, but not refused').toBeNull();
    expect(lanes.filter((l) => l.recRefusal !== null)).toHaveLength(1);
  });

  // ⚠ TWO REFUSED LANES AT ONCE — the hole the node-keyed refusal had: lanes
  // 1 and 3 both armed on note-clip slots overwrote each other every tick and
  // the first sat plain red. Per-lane, each carries its own.
  it('two refused lanes each carry their OWN sentence', () => {
    const one = 'lane 1 slot 1 holds a note clip with notes in it — clear it or pick another slot';
    const lanes = clipplayerLaneViews(armed(0, 2, 5), undefined, refusals({ 0: one, 2: NOTE_REFUSAL }));
    expect(lanes[0]!.recRefusal).toBe(one);
    expect(lanes[2]!.recRefusal).toBe(NOTE_REFUSAL);
    expect(lanes[5]!.recRefusal, 'armed, waiting, not refused').toBeNull();
    expect(lanes.filter((l) => l.recRefusal !== null).map((l) => l.lane)).toEqual([0, 2]);
  });

  it('a rack-level sentence paints on each armed lane the registry raised it for', () => {
    const lanes = clipplayerLaneViews(
      armed(0, 5, 6),
      undefined,
      refusals({ 0: RACK_REFUSAL, 5: RACK_REFUSAL }),
    );
    expect(lanes[0]!.recRefusal).toBe(RACK_REFUSAL);
    expect(lanes[5]!.recRefusal).toBe(RACK_REFUSAL);
    expect(lanes[6]!.recRefusal, 'armed but not (yet) evaluated').toBeNull();
    expect(lanes.filter((l) => l.recRefusal !== null).map((l) => l.lane)).toEqual([0, 5]);
  });

  // ⚠ AN ACCEPTED LANE NEVER CARRIES ONE. The accept retires the refusal and
  // the prepare projection sets the phase in the same pump — but the phase
  // reaches this surface through the Y.Doc and the refusal through the
  // registry's version, so the guard is what makes the tick between them
  // paint nothing on a lane that is taking.
  it('a lane the recorder already TOOK shows no refusal', () => {
    const rec = (phase: 'armed' | 'recording' | 'stopping') =>
      ({
        recArm: { '0': true, '1': true },
        audioRec: {
          '0': { lane: 0, slot: 0, mode: 'single', phase, startFrame: null, stopFrame: null, unitFrames: 96000, recorderId: 1 },
        },
      }) as unknown as ClipPlayerData;
    for (const phase of ['armed', 'recording', 'stopping'] as const) {
      const lanes = clipplayerLaneViews(
        rec(phase),
        undefined,
        refusals({ 0: RACK_REFUSAL, 1: RACK_REFUSAL }),
      );
      expect(lanes[0]!.recPhase).toBe(phase);
      expect(lanes[0]!.recRefusal, `phase ${phase}: the take was accepted`).toBeNull();
      // The lane still WAITING gets it — that is the one it is stopping.
      expect(lanes[1]!.recPhase).toBe('idle');
      expect(lanes[1]!.recRefusal).toBe(RACK_REFUSAL);
    }
  });
});

describe('clipplayer face — what a def-reading gate cannot see', () => {
  // ⚠ THE EXTRACTION LEG. The card's own comment records that two copies of the
  // clip menu is how a restructure once landed on ONE surface with every test
  // green. Promotion would have made that four copies (card, launch panel, note
  // panel). This asserts there is exactly one definition and that all three
  // surfaces render it.
  it('ONE clip-menu definition, rendered by all three surfaces', () => {
    const menu = read('ClipplayerClipMenu.svelte');
    // The option lists live in the shared component, not in any consumer.
    expect(menu).toContain('probMenuLevels()');
    expect(menu).toContain('pitchProbMenuLevels()');
    for (const consumer of ['ClipplayerLaunchPanel.svelte', 'ClipplayerNotePanel.svelte']) {
      expect(read(consumer), `${consumer} mounts the shared menu`).toContain('<ClipplayerClipMenu');
    }
    // …and NOBODY re-implements the option list.
    for (const f of PANELS) {
      expect(read(f), `${f} does not re-list the probability levels`).not.toContain('probMenuLevels(');
    }
  });

  // ⚠ RULE 1 OF THE PANEL CONTRACT: `faces-parity` asserts EXACT MULTISET
  // EQUALITY between the dock's `control-*` testids and the def's param ids. A
  // panel edits `node.data`, so any `control-` testid inside one reads as an
  // extra control with no def backing and fails the whole face. This is the
  // latent shape #2302 found on ElectraGridBody — a bound Knob emitting
  // `control-<paramId>` — so it is asserted here rather than trusted.
  it('no panel or body emits a `control-` testid', () => {
    for (const f of [...PANELS, 'ClipplayerDeckBody.svelte', 'ClipplayerTileBody.svelte', 'ClipplayerClipMenu.svelte']) {
      expect(read(f), `${f} emits no control- testid`).not.toMatch(/data-testid=["'{`][^\n]*control-/);
    }
  });

  // ⚠ THE #2314 RULE, AT THE SOURCE. The tile body mounts for EVERY clip player
  // on EVERY rack boot. #2314 shipped a 60-scene VRT regression because a tile
  // `$effect` ran a real encoder probe per mount. Nothing here may poll, read
  // the engine, or subscribe.
  it('the tile body does no work: no rAF, no engine read, no effect', () => {
    const tile = read('ClipplayerTileBody.svelte');
    expect(tile).not.toContain('requestAnimationFrame');
    expect(tile).not.toContain('useEngine');
    expect(tile).not.toContain('$effect');
    expect(tile).not.toContain('setInterval');
    // …and the positive half: it DOES project the lanes, so the leg above is
    // not green because the file is empty.
    expect(tile).toContain('clipplayerLaneViews');
  });

  // ── THE INTERRUPTED-TAKE RECOVERY PROMPT ─────────────────────────────────
  //
  // ⚠ THE HOLE THIS CLOSES, AND WHY NOTHING COULD SEE IT.
  // `clip-media-recovery.ts` was imported by `ClipplayerCard.svelte` and BY
  // NOTHING ELSE, and `clipplayer` is not in `HEADLESS_MOUNT_LANE_TYPES` — so on
  // the default shell the scan for interrupted takes ran NOWHERE. The loss is
  // silent in both directions: an Arm-Endless take whose tab died is
  // permanently unrecoverable, AND its manifest keeps `status: 'recording'`, so
  // the media GC's live set SPARES its bytes forever — a file nobody can reach
  // and nothing will ever collect. Every registry gate stayed green, because
  // this is the component-only behaviour the module-surfaces skill says
  // promotion deletes.
  it('the DECK body is the recovery seam\'s second importer — the face home', () => {
    const deck = read('ClipplayerDeckBody.svelte');
    expect(deck).toContain('clip-media-recovery');
    for (const id of [
      'clipplayer-face-recover',
      'clipplayer-face-recover-save',
      'clipplayer-face-recover-discard',
    ]) {
      expect(deck, `${id} is on the faceplate`).toContain(`data-testid="${id}"`);
    }
    // ⚠ ALL THREE ENTRY POINTS, not merely the render. A prompt wired to the
    // scan and nothing else is a question with no answer; a prompt wired to
    // Discard only would free the bytes and never restore a take.
    for (const fn of ['scanClipRecoveries', 'recoverClipTake', 'discardClipTake']) {
      expect(deck, `${fn} is reached from the face`).toContain(fn);
    }
  });

  // ⚠ AND THE SCAN IS DOCK-ONLY, deliberately — recorderbox's own answer, whose
  // face-model test states the cost half outright ("the recovery scan is
  // deliberately dock-only too, which also keeps an IndexedDB read off every
  // rack boot"). This module's scan is strictly worse on that axis:
  // `scanClipRecoveries` walks the manifests AND opens each candidate's OPFS
  // file to measure it, while the tile mounts for EVERY clip player in EVERY
  // rack boot — the #2314 shape exactly.
  it('the recovery scan never reaches the lane tile — the #2314 rule', () => {
    const tile = read('ClipplayerTileBody.svelte');
    expect(tile, 'no OPFS/IndexedDB scan on a surface every rack boot mounts').not.toContain(
      'scanClipRecoveries',
    );
    expect(tile).not.toContain('clip-media-recovery');
  });

  // ⚠ AND THE POLL THE CARD OWNED IS IN THE DOCK BODY, which exists only while
  // the full view is open — exactly the cost the legacy card had while IT was
  // open, and no more.
  it('the one rAF poll lives in the fullViewBody', () => {
    expect(read('ClipplayerDeckBody.svelte')).toContain('requestAnimationFrame');
  });

  // ⚠ THE NOTE PANEL MUST NOT WRITE ON MOUNT. It draws a DEFAULT clip's grid
  // for an empty slot and commits on the first EDIT; a band that committed a
  // clip to the Y.Doc for being rendered would put a write in every rack boot
  // and in every VRT capture.
  it('the note panel creates a clip only from a click, never from an effect', () => {
    const src = read('ClipplayerNotePanel.svelte');
    expect(src).toContain('ensureThenEdit');
    // The only call site is the helper; the helper is only called from onclick.
    const calls = [...src.matchAll(/ensureClipplayerClip\(/g)];
    expect(calls, 'exactly one ensure call site').toHaveLength(1);
    // `\n {2}\}` rather than two literal spaces: `no-regex-spaces` is enforced,
    // and a counted quantifier is what the rule asks for.
    for (const m of src.matchAll(/\$effect\(([\s\S]{0,400}?)\n {2}\}\);/g)) {
      expect(m[1], 'no $effect writes a clip').not.toContain('ensureClipplayerClip');
    }
  });

  // ⚠ THE FOUR DELETED FAMILIES STILL PAINT, which is the difference between
  // "not a cell" and "gone". Three are lamps beside the automation arms on the
  // AUDIO RECORDER tab (they were StatusLeds in the header until the
  // 2026-12-19 redesign); CLR AUTO is a button in the note panel, where the
  // clip it clears is open.
  //
  // ⚠ THE LAMPS MOVED BUT THEIR ENGINE READS DID NOT. Two of those reads
  // CONSUME a flag, so they may run in exactly one place: the header's frame
  // poll, which is mounted on every tab. It publishes what it read and the
  // recorder tab paints from that. A second poll in the recorder tab would
  // steal the flag from the first on alternate frames.
  it('every deleted family still has a surface', () => {
    const recorder = read('ClipplayerArmPanel.svelte');
    expect(recorder).toContain('clipplayer-auto-assigned-');
    expect(recorder).toContain('clipplayer-auto-cap-');
    expect(recorder).toContain('clipplayer-auto-override-');
    expect(recorder, 'paints from the published read').toContain('clipplayerDeckLive(nodeId)');
    expect(recorder, 'and runs no poll of its own').not.toMatch(/requestAnimationFrame|onMeterFrame/);
    expect(read('ClipplayerDeckBody.svelte'), 'the one poll publishes').toContain(
      'publishClipplayerDeckLive(',
    );
    // From any tab, the header says how many lanes are armed.
    expect(read('ClipplayerDeckBody.svelte')).toContain('clipplayer-lamp-auto-');
    expect(read('ClipplayerNotePanel.svelte')).toContain('clipplayer-clear-auto-');
  });

  // ⚠ THE AFFORDANCE DIFF'S ONE REAL GAP, CLOSED. Enumerating the card's
  // data-testids against the face's found exactly one CONTROL with no home:
  // the sticky NOW toggle. (The other absences are not controls: keys/buttons
  // 2-5 of the control strip SELECTED a view, and the faceplate paints all four
  // at once; `clipplayer-back` left the same way; the inline arranger timeline
  // is a subset of the ARR pop-out the deck opens; and the `clipplayer-range`
  // span was a derived readout, now the editor group's accessible name.)
  it('sticky NOW is on the grid panel, with the pads that read it', () => {
    const panel = read('ClipplayerLaunchPanel.svelte');
    expect(panel).toContain('clipplayer-now-');
    // It must actually MODIFY the launch, not merely paint: both the pad click
    // and the scene launch read it.
    expect(panel).toMatch(/heldFor\('clip-now', ev\) \|\| nowSticky/);
    expect(panel).toMatch(/heldFor\('clip-now', e\) \|\| nowSticky/);
    // …and it is VIEW-LOCAL, like the card's: a performance modifier is not
    // patch content and must not reach a collaborator's screen.
    expect(panel).not.toMatch(/nowSticky[^\n]*writeClipplayer/);
  });

  // ⚠ EVERY CELL THAT LAUNCHES READS THE SAME NOW. `launchClipplayerScene` used
  // to have TWO callers on the faceplate — the grid's per-row ▶ and the scenes
  // band's ▶ — in separate PF-14 cells, so a NOW held as component state in the
  // grid reached one and not the other: pressing NOW then launching a scene
  // from the scenes band quantized anyway.
  //
  // The 2026-12-19 redesign removed the scenes band's ▶ (a scene is launched
  // from its row on the grid, and nowhere else), so there is ONE launching
  // panel. Both halves are asserted: the grid still reads the node-keyed NOW,
  // and no other panel launches, which is what keeps the old bug unbuildable.
  it('the one launching panel reads the node-keyed NOW, and no other panel launches', () => {
    const store = readFileSync(
      resolve(HERE, 'clipplayer', 'clipplayer-face-selection.svelte.ts'),
      'utf8',
    );
    // The flag is node-keyed and view-local — never node.data, never synced.
    expect(store, 'NOW is node-keyed').toMatch(/nowSticky\s*=\s*new SvelteMap<string, boolean>/);
    expect(store, 'and pruned with the selection').toMatch(/nowSticky\.keys\(\)/);
    const grid = read('ClipplayerLaunchPanel.svelte');
    expect(grid, 'the grid reads the shared NOW').toContain('clipplayerNowSticky(nodeId)');
    // …and every launch call in it passes it, never a bare shiftKey.
    const launches = [...grid.matchAll(/launchClipplayer(?:Scene|Pad)\([^)]*\)/g)];
    expect(launches.length, 'the grid launches pads and scenes').toBeGreaterThanOrEqual(2);
    for (const m of launches) expect(m[0], `${m[0]} must honour sticky NOW`).toMatch(/nowSticky|\bnow\b/);
    // No other panel launches a scene or a pad, and only the grid owns the toggle.
    for (const f of PANELS.filter((x) => x !== 'ClipplayerLaunchPanel.svelte')) {
      const src = read(f);
      expect(src, `${f} does not launch`).not.toMatch(/launchClipplayer(?:Scene|Pad)\(/);
      expect(src, `${f} does not own NOW`).not.toContain('clipplayerSetNowSticky');
    }
  });

  it('keeps velocity editing on the VEL latch and Alt-click alongside Shift-click ties', () => {
    const src = read('ClipplayerNotePanel.svelte');
    expect(src).toContain("${shortcutLabel('clip-velocity')}: cycle velocity");
    expect(src).toMatch(/velMode \|\| heldFor\('clip-velocity', e\)/);
    expect(src).toContain('tieClipplayerNote(nodeId, selectedClip, anchor.step, step, midi)');
  });

  // ⚠ THE MIDI BINDING ON RESET IS DOCUMENTED AND PERSISTED (its keys live in
  // localStorage as `${moduleId}:reset` and the def advertises it), and a bare
  // <Button> would have dropped it. RESET moved from the header to the SETUP
  // tab's Devices card in the 2026-12-19 redesign; it is wrapped in the same
  // MidiAssignButton on the same paramId, so a pad bound before the move still
  // fires it.
  it('RESET keeps its MIDI-assign binding on the face', () => {
    const setup = read('ClipplayerRatePanel.svelte');
    expect(setup).toContain('MidiAssignButton');
    expect(setup).toMatch(/paramId="reset"/);
    // One RESET on the face, not one per place it has lived.
    expect(read('ClipplayerDeckBody.svelte')).not.toMatch(/paramId="reset"/);
  });

  // ⚠ THE ONE ONGOING BEHAVIOUR, AND WHY IT NEEDED NO MOVE. The card's
  // `pruneAutoAssignDangling` $effect is the shape promotion deletes silently —
  // but `pruneAllAutoAssignDangling()` already sweeps every clip player from
  // the Canvas graph-change seam. Re-mounting it on a face surface would add a
  // second janitor for a finished job.
  it('the platform prune is what covers the card effect — no duplicate on the face', () => {
    const canvas = readFileSync(resolve(HERE, '..', 'Canvas.svelte'), 'utf8');
    expect(canvas, 'the platform sweep exists and is called').toContain('pruneAllAutoAssignDangling()');
    for (const f of ['ClipplayerDeckBody.svelte', 'ClipplayerTileBody.svelte']) {
      // THE IMPORT, not a mention: the deck body's header explains the decision
      // by naming the function, so a substring check would fail on the prose
      // that documents the very thing it asserts. A janitor it cannot import is
      // a janitor it cannot run.
      expect(read(f), `${f} adds no second janitor`).not.toMatch(
        /import[^;]*pruneAutoAssignDangling/,
      );
    }
  });

  // ⚠ THE REFUSAL REACHES THE BUTTON, and only from the one surface that has
  // the button. `lastRefusal(nodeId)` existed and was read by nothing but the
  // registry's own test — the owner's "stays red" report is what a field with
  // no reader looks like. The panel with the arm button hands it to the
  // projection and paints all three channels (tooltip, accessible name, test
  // attribute); the lane TILE, which mounts on every rack boot, does not touch
  // the registry.
  //
  // The arm button moved from the launch grid to the AUDIO RECORDER tab in the
  // 2026-12-19 redesign, and the refusal moved with it.
  it('the audio recorder paints the recorder refusal; the tile and the grid never read the registry', () => {
    const panel = read('ClipplayerArmPanel.svelte');
    expect(panel, 'reads the registry').toContain("from '../node-clip-recorder-registry.svelte'");
    expect(panel, 'the reactive PER-LANE read').toContain('nodeClipRecorder.laneRefusals(nodeId)');
    expect(panel, 'hands it to the projection, never attributes it itself').toMatch(
      /clipplayerLaneViews\(live\.d, [^\n]*, recRefusals\)/,
    );
    expect(panel, 'the painted state').toContain('class:refused={l.recRefusal !== null}');
    expect(panel, 'the test attribute').toContain('data-rec-refusal={l.recRefusal ?? undefined}');
    expect(panel, 'the screen reader hears it').toMatch(
      /aria-label=\{`channel \$\{l\.lane \+ 1\} audio record\$\{[\s\S]*?l\.recRefusal/,
    );
    // A resting glyph — the empty 10 px button the owner could not identify.
    expect(panel, 'the record dot').toMatch(/\.rec-arm::before\s*\{[\s\S]*?border-radius: 50%/);
    expect(read('ClipplayerTileBody.svelte')).not.toContain('node-clip-recorder-registry');
    expect(read('ClipplayerLaunchPanel.svelte')).not.toContain('node-clip-recorder-registry');
  });

  // ⚠ THE PANELS WRITE THROUGH THE SHARED SEAMS, never their own arithmetic.
  // Two copies of a per-lane array rebuild is how the card and the face come to
  // disagree about what a gesture does, on data that is already synced.
  it('no panel writes node.data directly', () => {
    for (const f of PANELS) {
      const src = read(f);
      expect(src, `${f} does not open its own transaction`).not.toContain('ydoc.transact');
      expect(src, `${f} imports its writes`).toContain('./clipplayer-face-actions');
    }
  });

  // ⚠ THE SELECTION IS NODE-KEYED AND NOT SYNCED. The card's spec calls the
  // equivalent card-local state "a personal authoring lens"; putting it in
  // node.data would drag a collaborator's editor to your clip mid-edit, and
  // putting it in component state would reset it every time the dock collapsed
  // (#1531/#1574/#1583).
  it('the editor selection is node-keyed component-free state, never node.data', () => {
    const sel = read('clipplayer-face-selection.svelte.ts');
    expect(sel).toContain('SvelteMap');
    expect(sel, 'not synced').not.toContain('ydoc');
    expect(sel, 'and it is bounded — an unwired cleanup export is a leak').toContain('pruneDeletedNodes');
    // ⚠ THE RANGE GUARD BOUNDS ON THE FLAT-KEY DOMAIN (lane*SCENE_STRIDE+slot,
    // stride 64), never the visible 8×8 CLIP_COUNT — a CLIP_COUNT bound
    // silently rejected every pad outside lane 0 (dblclick created the clip,
    // the editor stayed on lane 0; the card had its own selection path, so
    // only the promoted face showed it). Caught by the S2 e2e inversion's
    // custom-scale per-lane leg; pinned here at the source.
    expect(sel, 'guard spans the whole flat-key domain').toContain('CLIP_LANES * SCENE_STRIDE');
    expect(sel, 'and never imports the visible-grid count').not.toMatch(/import[^;]*CLIP_COUNT/);
  });
});

describe('clipplayer — the docs corrections this promotion carried', () => {
  // ⚠ THE SHIPPED WINDOW IS THREE OCTAVES AND SEVEN AUTHORED SURFACES SAID
  // FOUR. `restrictedRowWindow(root, scale, floor, octaves = 3)` is the law and
  // the card passes 3. Nothing caught it because every one of the seven is
  // PROSE; the tooltips that state the number to a player INTERPOLATE the
  // constant and were right the whole time.
  it('no surface says "4-octave" any more, and the law is still three', () => {
    const clipTypes = readFileSync(
      resolve(HERE, '..', '..', 'audio', 'modules', 'clip-types.ts'),
      'utf8',
    );
    expect(clipTypes, 'the shipped default').toMatch(/octaves\s*=\s*3/);
    const defSrc = readFileSync(resolve(HERE, '..', '..', 'audio', 'modules', 'clipplayer.ts'), 'utf8');
    expect(defSrc).not.toContain('4-octave');
    // ⚠ THE NOTE PANEL IS ASSERTED POSITIVELY, not by a negative grep: its own
    // header names the drift it is not repeating (the string "4-octave" appears
    // there on purpose), so the property worth pinning is that it declares the
    // constant and hands it to `restrictedRowWindow` rather than spelling any
    // number into a player-visible string. That is exactly what kept the card's
    // tooltips right while seven prose surfaces went wrong.
    const panel = read('ClipplayerNotePanel.svelte');
    expect(panel).toMatch(/const RESTRICT_OCTAVES = 3;/);
    expect(panel).toMatch(/restrictedRowWindow\([^)]*RESTRICT_OCTAVES\)/);
    expect(clipplayerDef.docs!.controls!.restrictRange).toContain('3-octave');
    expect(clipplayerDef.docs!.controls!.rangeFloor).toContain('3-octave');
  });

  // ⚠ AND THIS CORRECTION IS WHAT LET THE FAMILY KEEP A CELL. The blob called
  // the flair "read-only" and card editing "a follow-up"; the card has carried
  // `cycleSceneRepeat` on a click long enough to say so in its own comment. A
  // read-only family has no honest probe and would have joined the four
  // deleted ones.
  it('the scene-repeat docs describe the click gesture the SURFACE actually has', () => {
    const blob = clipplayerDef.docs!.controls!['clipplayer-scene-repeat-{n}']!;
    expect(blob).not.toContain('read-only');
    expect(blob).not.toContain('card-side editing is a follow-up');
    expect(blob.toUpperCase()).toContain('CLICK');
  });

  // ⚠ THE SAME STALE CLAIM WAS IN THE EXPLANATION TOO — a THIRD surface, found
  // only by grepping the def for the sentence rather than trusting that fixing
  // the control blob had fixed the module's prose. It also said "nothing shown
  // for infinite", which the card contradicts in its own markup: at rest it
  // renders `sceneRepeatLabel`, which returns "∞" for a count of 0, and only
  // swaps to the progress flair WHILE a scene is counting.
  it('the EXPLANATION carries the same correction, not just the control blob', () => {
    const explanation = clipplayerDef.docs!.explanation;
    expect(explanation).not.toContain('read-only');
    expect(explanation).not.toContain('editing the count from the card is a follow-up');
    expect(explanation).not.toContain('nothing shown for infinite');
    expect(explanation, 'and it states the gesture both surfaces perform').toContain(
      '∞ → 2 → 3 → 4 → 8 → ∞',
    );
    // ⚠ THE CARD'S OWN RESTING LABEL used to be read here — `return c === 0 ?
    // '∞'` — because it is what made "∞" the honest word in the prose rather
    // than a symbol the docs chose. The surviving surface renders the cycle
    // through the shared `clipplayer-scene` cell, so the label lives with the
    // cell rather than on a per-surface line.
    expect(
      read('clipplayer-face-model.ts'),
      'the face model still owns the repeat cycle the prose describes',
    ).toContain('sceneRepeat');
  });
});
