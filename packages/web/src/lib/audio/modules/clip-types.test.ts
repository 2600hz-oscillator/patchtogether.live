import { describe, it, expect } from 'vitest';
import { syncedStore } from '@syncedstore/core';
import { mulberry32 } from '$lib/sync/prng';
import { midiToVOct, C3_MIDI, MIN_MIDI, MAX_MIDI } from '$lib/audio/note-entry';
import { POLY_CHANNEL_PAIRS } from '$lib/audio/poly';
import {
  CLIP_COUNT,
  CLIP_LANES,
  SCENE_STRIDE,
  CLIP_SCHEMA_VERSION,
  migrateLegacyClipKey,
  migrateClipPlayerData,
  clipPlayerDataNeedsLoadSeam,
  DEFAULT_CLIP_STEPS,
  clipIndex,
  laneOf,
  slotOf,
  lanePlaying,
  laneQueued,
  playingSet,
  defaultNoteClip,
  coerceNoteEvent,
  coerceClipRecord,
  clampStepCount,
  readClip,
  notesStartingAt,
  lanesForStep,
  notesFiringAt,
  lanesFromFiring,
  assignPolyLanes,
  createPolyLaneBook,
  freePolyLanesAt,
  resetPolyLaneBook,
  setNoteProb,
  setClipDefaultProb,
  clipDefaultProbEff,
  noteEffProb,
  probSource,
  probColorBucket,
  probEff,
  probLevelToValue,
  valueToProbLevel,
  PROB_STEP,
  PROB_LEVELS,
  scaleSteps,
  rowToMidi,
  midiToRow,
  editableRowRange,
  restrictedRowWindow,
  coerceCustomScale,
  laneCustomScale,
  laneCustomScaleOn,
  toggleCustomScaleNote,
  visibleNoteRows,
  maxRowOffsetFor,
  toggleNoteAt,
  cycleVelocity,
  noteAt,
  noteCovering,
  setNoteSpan,
  nextScale,
  velLevelIndex,
  velBucket,
  laneMono,
  laneMuted,
  coerceLaneColor,
  coerceLaneColors,
  laneColor,
  VEL_DEFAULT,
  VEL_LEVELS,
  MAX_CLIP_STEPS,
  STEPS_PER_PAGE,
  MAX_EDIT_PAGES,
  doubleNoteClip,
  halveNoteClip,
  reverseClipSteps,
  copyClip,
  lengthEndBlock,
  lengthEndStep,
  lengthFromBlockTap,
  lengthFromStepTap,
  readNoteRec,
  SCALE_NAMES,
  SCALE_CYCLE,
  coerceScaleName,
  laneSwing,
  clampSwing,
  isSwingCentered,
  swingStepOffset,
  MAX_SWING,
  MAX_AUTOMATION_TRACKS,
  MAX_AUTOMATION_EVENTS,
  isAutomationArmed,
  laneAutomationArmed,
  armedAutomationLanes,
  isLaneAutomationRecorder,
  toggleLaneAutomationArm,
  migrateAutomationLanesShape,
  scrubClipPlayerTransientData,
  clipLengthSteps,
  CLIP_PLAYER_TRANSIENT_DATA_FIELDS,
  CLIP_PLAYER_ARM_DATA_FIELDS,
  type AudioClipRecord,
  readClipAudio,
  clipPlaybackIsRecorded,
  readSceneAudios,
  type ClipRecord,
  coerceAutomationEvent,
  coerceAutoTrack,
  coerceAutoClipRecord,
  readAutoClip,
  autoTrackViews,
  automationTargetKey,
  parseAutomationTargetKey,
  coerceAutoAssign,
  assignedLaneOfModule,
  laneAssignedModules,
  autoAssignCounts,
  plainCloneAutoClip,
  reverseAutoClipRecord,
  autoClipHasTracks,
  readSceneAutos,
  autoPlaybackOwners,
  ensureLaneArmAutoShell,
  sameAutomationTarget,
  mergeAutomationOverdub,
  automationValueAt,
  automationLinearAt,
  automationNextAfter,
  pasteApplies,
  readScene,
  sceneWritePlan,
  type NoteClipRecord,
  type NoteEvent,
  type ClipPlayerData,
  type AutomationEvent,
  type AutomationTrack,
} from './clip-types';

describe('dimensions', () => {
  it('has 8 lanes + 8 visible card slots (64 visible cells) at a FIXED stride of 64', () => {
    expect(CLIP_COUNT).toBe(64); // the VISIBLE 8×8 card grid
    expect(CLIP_LANES).toBe(8);
    expect(SCENE_STRIDE).toBe(64); // fixed flat-key stride (decoupled from CLIP_SLOTS)
  });
  it('clipIndex keys the sparse map at lane*SCENE_STRIDE + slot', () => {
    expect(clipIndex(0, 0)).toBe(0);
    expect(clipIndex(7, 0)).toBe(7); // lane 0: slot == key (stride-invariant)
    expect(clipIndex(0, 1)).toBe(SCENE_STRIDE); // lane 1, slot 0 = 64
    expect(clipIndex(0, 7)).toBe(7 * SCENE_STRIDE); // 448
    expect(clipIndex(7, 7)).toBe(7 * SCENE_STRIDE + 7); // 455
    // slot can grow past the visible CLIP_SLOTS (scenes ≥ 8) with unique keys.
    expect(clipIndex(8, 0)).toBe(8);
    expect(clipIndex(63, 7)).toBe(7 * SCENE_STRIDE + 63); // 511 — the max cell
  });
  it('laneOf/slotOf round-trip clipIndex for every (slot 0..63, lane 0..7)', () => {
    const seen = new Set<number>();
    for (let lane = 0; lane < CLIP_LANES; lane++) {
      for (let slot = 0; slot < SCENE_STRIDE; slot++) {
        const idx = clipIndex(slot, lane);
        expect(laneOf(idx)).toBe(lane);
        expect(slotOf(idx)).toBe(slot);
        expect(seen.has(idx)).toBe(false); // every (slot,lane) → a UNIQUE key
        seen.add(idx);
      }
    }
    expect(seen.size).toBe(CLIP_LANES * SCENE_STRIDE); // 512 distinct keys, no collisions
  });
});

describe('clip-key schema migration (v1 stride-8 → v2 stride-64)', () => {
  it('migrateLegacyClipKey re-keys every legacy key to its identical (lane, slot)', () => {
    for (let legacy = 0; legacy < CLIP_LANES * 8; legacy++) {
      const lane = Math.floor(legacy / 8);
      const slot = legacy % 8;
      // the new key must equal clipIndex(slot, lane) — i.e. the SAME (lane, slot).
      expect(migrateLegacyClipKey(legacy)).toBe(clipIndex(slot, lane));
      expect(laneOf(migrateLegacyClipKey(legacy))).toBe(lane);
      expect(slotOf(migrateLegacyClipKey(legacy))).toBe(slot);
    }
    // lane-0 legacy keys are stride-invariant (unchanged).
    for (let slot = 0; slot < 8; slot++) expect(migrateLegacyClipKey(slot)).toBe(slot);
    // lane 1 slot 0 legacy key 8 → 64; lane 7 slot 7 legacy key 63 → 455.
    expect(migrateLegacyClipKey(8)).toBe(64);
    expect(migrateLegacyClipKey(63)).toBe(455);
  });

  it('save-compat: a LEGACY player (stride-8 keys, no sv) loads with every clip at its identical (lane, slot)', () => {
    // Distinct clips in KNOWN (lane, slot) cells, keyed the OLD way (lane*8+slot).
    const cells: [number, number, string][] = [
      [0, 0, 'a'], // lane 0 slot 0 → legacy key 0
      [3, 0, 'b'], // lane 0 slot 3 → legacy key 3  (lane-0, invariant)
      [0, 1, 'c'], // lane 1 slot 0 → legacy key 8  → new key 64
      [5, 2, 'd'], // lane 2 slot 5 → legacy key 21 → new key 133
      [7, 7, 'e'], // lane 7 slot 7 → legacy key 63 → new key 455
    ];
    const mk = (name: string): NoteClipRecord => ({ ...defaultNoteClip(), name });
    const legacyClips: Record<string, NoteClipRecord> = {};
    for (const [slot, lane, name] of cells) legacyClips[String(lane * 8 + slot)] = mk(name);
    const data = { clips: legacyClips } as unknown as ClipPlayerData; // NO sv = legacy v1

    expect(migrateClipPlayerData(data)).toBe(true); // it migrated
    expect(data.sv).toBe(CLIP_SCHEMA_VERSION);
    // EVERY clip is now retrievable at the IDENTICAL (lane, slot) via the new key.
    for (const [slot, lane, name] of cells) {
      const rec = readClip(data, clipIndex(slot, lane)) as NoteClipRecord | null;
      expect(rec, `clip at (lane ${lane}, slot ${slot})`).not.toBeNull();
      expect(rec!.name).toBe(name);
    }
    // No legacy stride-8 key survives for a moved lane (lane 1's clip left key "8").
    expect(data.clips!['8']).toBeUndefined();
    // …but lane-0 keys are byte-identical in place (never moved/cloned).
    expect(data.clips!['0']).toBe(legacyClips['0']);
  });

  it('idempotent: re-running the migration is a no-op (returns false, data unchanged)', () => {
    const data = {
      clips: { [String(1 * 8 + 2)]: { ...defaultNoteClip(), name: 'x' } },
    } as unknown as ClipPlayerData;
    expect(migrateClipPlayerData(data)).toBe(true);
    const snapshot = JSON.stringify(data);
    expect(migrateClipPlayerData(data)).toBe(false); // already sv=2 → no-op
    expect(JSON.stringify(data)).toBe(snapshot); // byte-identical, no double re-key
    // clip is at (lane 1, slot 2), NOT re-keyed a second time.
    expect((readClip(data, clipIndex(2, 1)) as NoteClipRecord).name).toBe('x');
  });

  it('safe on empty / absent clips + on already-stride-64 data', () => {
    const empty = {} as ClipPlayerData;
    expect(migrateClipPlayerData(empty)).toBe(true); // stamps sv even with no clips
    expect(empty.sv).toBe(CLIP_SCHEMA_VERSION);
    const withEmptyMap = { clips: {} } as ClipPlayerData;
    expect(migrateClipPlayerData(withEmptyMap)).toBe(true);
    expect(withEmptyMap.sv).toBe(CLIP_SCHEMA_VERSION);
    // A player already stamped sv=2 (new stride-64 data) is left untouched.
    const already = { sv: CLIP_SCHEMA_VERSION, clips: { [String(clipIndex(8, 1))]: defaultNoteClip() } } as unknown as ClipPlayerData;
    expect(migrateClipPlayerData(already)).toBe(false);
    expect((readClip(already, clipIndex(8, 1)) as NoteClipRecord).kind).toBe('note');
    // nullish input is a no-op.
    expect(migrateClipPlayerData(undefined)).toBe(false);
    expect(migrateClipPlayerData(null)).toBe(false);
  });

  it('save-compat over a REAL @syncedstore/core Y.Doc: re-keys live clips without re-parenting', () => {
    const store = syncedStore<{ nodes: Record<string, { data?: ClipPlayerData }> }>({ nodes: {} });
    store.nodes['n'] = { data: { clips: {} } };
    const d = store.nodes['n']!.data!;
    // Seed legacy stride-8 clips on the LIVE store (lane 0 slot 1 + lane 2 slot 3).
    d.clips![String(0 * 8 + 1)] = { ...defaultNoteClip(), name: 'p' };
    d.clips![String(2 * 8 + 3)] = { ...defaultNoteClip(), name: 'q' };
    // Migrate in place, cloning each moved value to a PLAIN object (coerce) so a
    // live Y child is never re-parented ("Type already integrated").
    expect(() => migrateClipPlayerData(d, coerceClipRecord)).not.toThrow();
    expect(d.sv).toBe(CLIP_SCHEMA_VERSION);
    expect((readClip(d, clipIndex(1, 0)) as NoteClipRecord).name).toBe('p'); // lane 0 slot 1
    expect((readClip(d, clipIndex(3, 2)) as NoteClipRecord).name).toBe('q'); // lane 2 slot 3
    expect(d.clips![String(2 * 8 + 3)]).toBeUndefined(); // legacy key gone
  });
});

describe('clipPlayerDataNeedsLoadSeam (fleet-audit #5 — the tick re-arm)', () => {
  /** Data the way the load seam leaves it: current schema + every container. */
  const seamed = () => ({
    sv: CLIP_SCHEMA_VERSION,
    auto: {},
    audio: {},
    autoAssign: {},
    automation: { lanes: {} },
    sceneRepeats: {},
    song: { v: 1, notes: {}, auto: {}, arrangerAuto: { tracks: {} }, arrangerAssign: {} },
    videoLooks: {},
    videoMedia: {},
  });

  it('fires on a pre-`sv` (legacy stride-8) data object — the audited case', () => {
    expect(clipPlayerDataNeedsLoadSeam({ clips: { '9': defaultNoteClip() } })).toBe(true);
  });

  it('fires when an LWW-hardening container is missing on stamped v2 data', () => {
    for (const missing of [
      'auto', 'audio', 'autoAssign', 'automation', 'sceneRepeats', 'song', 'videoLooks', 'videoMedia',
    ] as const) {
      const d = seamed() as Record<string, unknown>;
      delete d[missing];
      expect(clipPlayerDataNeedsLoadSeam(d), `missing ${missing}`).toBe(true);
    }
  });

  it('is QUIET on data the seam has run against — the storm-safety clause', () => {
    // ⚠ Every write the seam performs must satisfy this predicate, or the tick
    // would re-run the seam forever (a per-tick Y.Doc write storm). Mirror the
    // seam: migrate + create the containers, then assert quiet.
    const d = { clips: { '9': defaultNoteClip() } } as Record<string, unknown>;
    migrateClipPlayerData(d as never);
    Object.assign(d, {
      audio: {}, auto: {}, autoAssign: {}, automation: {}, sceneRepeats: {}, song: {},
      videoLooks: {}, videoMedia: {},
    });
    expect(clipPlayerDataNeedsLoadSeam(d)).toBe(false);
  });

  it('is quiet on nullish data — an absent node is not a migration candidate', () => {
    expect(clipPlayerDataNeedsLoadSeam(undefined)).toBe(false);
    expect(clipPlayerDataNeedsLoadSeam(null)).toBe(false);
  });
});

describe('defaultNoteClip', () => {
  it('is an empty in-key major clip rooted at C3', () => {
    const c = defaultNoteClip();
    expect(c.kind).toBe('note');
    expect(c.steps).toEqual([]);
    expect(c.lengthSteps).toBe(DEFAULT_CLIP_STEPS);
    expect(c.root).toBe(C3_MIDI);
    expect(c.scale).toBe('major');
    expect(c.loop).toBe(true);
  });
});

describe('coerceNoteEvent', () => {
  it('accepts a valid event and clamps optional fields', () => {
    expect(coerceNoteEvent({ step: 2, midi: 60 })).toEqual({ step: 2, midi: 60 });
    expect(coerceNoteEvent({ step: 0, midi: 60, velocity: 200, lengthSteps: 0, prob: 2 })).toEqual({
      step: 0,
      midi: 60,
      velocity: 127,
      lengthSteps: 1,
      prob: 1,
    });
  });
  it('rejects garbage / out-of-range', () => {
    expect(coerceNoteEvent(null)).toBeNull();
    expect(coerceNoteEvent({ step: -1, midi: 60 })).toBeNull();
    expect(coerceNoteEvent({ step: 0, midi: 9999 })).toBeNull();
    expect(coerceNoteEvent({ step: 0 })).toBeNull();
  });
});

describe('coerceClipRecord', () => {
  it('normalizes a note clip and drops bad events', () => {
    const c = coerceClipRecord({
      kind: 'note',
      steps: [{ step: 0, midi: 60 }, { step: 1, midi: 'x' }],
      lengthSteps: 8,
      root: 48,
      scale: 'minor',
    });
    expect(c?.kind).toBe('note');
    expect((c as NoteClipRecord).steps).toEqual([{ step: 0, midi: 60 }]);
    expect((c as NoteClipRecord).lengthSteps).toBe(8);
    expect((c as NoteClipRecord).scale).toBe('minor');
  });
  it('returns null for unknown / empty', () => {
    expect(coerceClipRecord(null)).toBeNull();
    expect(coerceClipRecord({ kind: 'bogus' })).toBeNull();
  });
});

describe('clampStepCount', () => {
  it('clamps to [1, MAX_CLIP_STEPS=128] and defaults bad input', () => {
    expect(MAX_CLIP_STEPS).toBe(128);
    expect(clampStepCount(0)).toBe(1);
    expect(clampStepCount(16)).toBe(16);
    expect(clampStepCount(128)).toBe(128);
    expect(clampStepCount(999)).toBe(MAX_CLIP_STEPS);
    expect(clampStepCount(NaN)).toBe(DEFAULT_CLIP_STEPS);
  });
});

// AUTOMATION lane (task #183) — the fork-independent record layer

const tgt = (nodeId: string, paramId: string) => ({ nodeId, paramId });

describe('automation: coerceAutomationEvent', () => {
  it('accepts finite step≥0 and clamps value to 0..1', () => {
    expect(coerceAutomationEvent({ step: 0, value: 0.5 })).toEqual({ step: 0, value: 0.5 });
    expect(coerceAutomationEvent({ step: 3.5, value: 2 })).toEqual({ step: 3.5, value: 1 });
    expect(coerceAutomationEvent({ step: 1, value: -1 })).toEqual({ step: 1, value: 0 });
  });
  it('rejects negative/NaN step or non-finite value', () => {
    expect(coerceAutomationEvent({ step: -1, value: 0.5 })).toBeNull();
    expect(coerceAutomationEvent({ step: NaN, value: 0.5 })).toBeNull();
    expect(coerceAutomationEvent({ step: 0, value: NaN })).toBeNull();
    expect(coerceAutomationEvent(null)).toBeNull();
  });
});

describe('automation: coerceAutoTrack (keyed track value — no MIDI identity, no target)', () => {
  it('normalizes a track value: step-sorts + filters events, carries interp', () => {
    const t = coerceAutoTrack({
      interp: 'hold',
      events: [
        { step: 2, value: 0.2 },
        { step: 0, value: 0.9 },
        { step: 1, value: 'bad' }, // dropped
      ],
    });
    expect(t).not.toBeNull();
    expect(t!.interp).toBe('hold');
    expect((t as unknown as Record<string, unknown>).channel).toBeUndefined(); // no MIDI identity
    expect(t!.events).toEqual([
      { step: 0, value: 0.9 },
      { step: 2, value: 0.2 },
    ]);
  });
  it('caps events at MAX_AUTOMATION_EVENTS (long-take guard)', () => {
    const events = Array.from({ length: MAX_AUTOMATION_EVENTS + 500 }, (_, i) => ({
      step: i,
      value: 0.5,
    }));
    const t = coerceAutoTrack({ events });
    expect(t!.events.length).toBe(MAX_AUTOMATION_EVENTS);
  });
  it('ignores a bad interp value; rejects a non-object', () => {
    expect(coerceAutoTrack({ interp: 'bogus', events: [] })!.interp).toBeUndefined();
    expect(coerceAutoTrack(null)).toBeNull();
    expect(coerceAutoTrack(3)).toBeNull();
  });
});

describe('automation: targetKey round-trip', () => {
  it('automationTargetKey ↔ parseAutomationTargetKey', () => {
    const t = tgt('nodeA', 'cutoff');
    expect(automationTargetKey(t)).toBe('nodeA::cutoff');
    expect(parseAutomationTargetKey('nodeA::cutoff')).toEqual(t);
  });
  it('rejects malformed keys', () => {
    expect(parseAutomationTargetKey('')).toBeNull();
    expect(parseAutomationTargetKey('nocolons')).toBeNull();
    expect(parseAutomationTargetKey('::param')).toBeNull();
    expect(parseAutomationTargetKey('node::')).toBeNull();
  });
});

describe('automation: coerceAutoClipRecord (the sibling auto[k] boundary)', () => {
  it('normalizes a record and enforces MAX_AUTOMATION_TRACKS', () => {
    expect(MAX_AUTOMATION_TRACKS).toBe(16);
    const tracks: Record<string, unknown> = {};
    for (let i = 0; i < 20; i++) tracks[`n${i}::p`] = { events: [{ step: 0, value: 0.5 }] };
    const rec = coerceAutoClipRecord({ tracks });
    expect(rec).not.toBeNull();
    expect(Object.keys(rec!.tracks).length).toBe(MAX_AUTOMATION_TRACKS);
  });
  it('drops malformed keys + unusable values, keeps the good tracks', () => {
    const rec = coerceAutoClipRecord({
      tracks: {
        'good::p': { events: [{ step: 0, value: 0.4 }] },
        'no-separator': { events: [] }, // malformed key → dropped
        '::param': { events: [] }, // empty nodeId → dropped
        'bad::value': 7, // unusable value → dropped
      },
    });
    expect(Object.keys(rec!.tracks)).toEqual(['good::p']);
    expect(rec!.tracks['good::p']!.events).toEqual([{ step: 0, value: 0.4 }]);
  });
  it('round-trips: coerce(coerce(x)) === coerce(x) (idempotent at the boundary)', () => {
    const raw = {
      tracks: {
        'a::x': { events: [{ step: 2, value: 0.2 }, { step: 0, value: 0.9 }], interp: 'hold' },
        'b::y': { events: [{ step: 1, value: 2 }] }, // clamps to 1
      },
    };
    const once = coerceAutoClipRecord(raw)!;
    const twice = coerceAutoClipRecord(once)!;
    expect(twice).toEqual(once);
    expect(once.tracks['a::x']!.events[0]).toEqual({ step: 0, value: 0.9 }); // sorted
    expect(once.tracks['b::y']!.events[0]).toEqual({ step: 1, value: 1 }); // clamped
  });
  it('readAutoClip returns null for absent / empty records', () => {
    expect(readAutoClip(undefined, 3)).toBeNull();
    expect(readAutoClip({}, 3)).toBeNull();
    expect(readAutoClip({ auto: {} }, 3)).toBeNull();
    expect(readAutoClip({ auto: { '3': { tracks: {} } } }, 3)).toBeNull(); // no tracks → null
    expect(
      readAutoClip({ auto: { '3': { tracks: { 'a::p': { events: [] } } } } }, 3),
    ).not.toBeNull();
  });
  it('autoTrackViews builds the runtime (target + events) views from the keyed record', () => {
    const rec = coerceAutoClipRecord({
      tracks: {
        'a::x': { events: [{ step: 0, value: 0.5 }], interp: 'linear' },
        'b::y': { events: [] },
      },
    });
    const views = autoTrackViews(rec);
    expect(views.length).toBe(2);
    const ax = views.find((v) => v.target.nodeId === 'a')!;
    expect(ax.target).toEqual(tgt('a', 'x'));
    expect(ax.interp).toBe('linear');
    expect(ax.events).toEqual([{ step: 0, value: 0.5 }]);
    expect(autoTrackViews(null)).toEqual([]);
  });
});

describe('automation: CLEAN BREAK — the retired stamped kind coerces away silently', () => {
  it('coerceClipRecord returns null for a legacy kind:"automation" clip (old saves load without crashing)', () => {
    const legacy = {
      kind: 'automation',
      lengthSteps: 64,
      loop: true,
      div: 1,
      tracks: [{ target: tgt('a', 'p'), events: [{ step: 0, value: 0.5 }] }],
    };
    expect(coerceClipRecord(legacy)).toBeNull(); // unknown kind → empty cell, no crash
    // …and reading it through readClip is equally safe.
    expect(readClip({ clips: { '448': legacy } }, 448)).toBeNull();
  });
  it('PER-LANE arm: laneAutomationArmed / armedAutomationLanes / isAutomationArmed(any)', () => {
    expect(isAutomationArmed(undefined)).toBe(false);
    expect(isAutomationArmed({})).toBe(false);
    // CLEAN BREAK: the retired GLOBAL {arm} shape reads as NOT armed.
    expect(isAutomationArmed({ automation: { arm: true } as never })).toBe(false);
    const d = { automation: { lanes: [null, { arm: true, recorderId: 7 }, null] } };
    expect(laneAutomationArmed(d, 1)).toBe(true);
    expect(laneAutomationArmed(d, 0)).toBe(false);
    expect(laneAutomationArmed(d, 5)).toBe(false); // short array → unarmed
    expect(armedAutomationLanes(d)).toEqual([false, true, false, false, false, false, false, false]);
    expect(isAutomationArmed(d)).toBe(true);
  });
  it('isLaneAutomationRecorder: per-lane single-writer gate (different peers, different lanes)', () => {
    const d = {
      automation: {
        lanes: [
          { arm: true, recorderId: 111 }, // peer A records lane 0
          { arm: true, recorderId: 222 }, // peer B records lane 1
          null,
        ],
      },
    };
    expect(isLaneAutomationRecorder(d, 0, 111)).toBe(true);
    expect(isLaneAutomationRecorder(d, 0, 222)).toBe(false);
    expect(isLaneAutomationRecorder(d, 1, 222)).toBe(true);
    expect(isLaneAutomationRecorder(d, 1, 111)).toBe(false);
    expect(isLaneAutomationRecorder(d, 2, 111)).toBe(false); // unarmed lane
    expect(isLaneAutomationRecorder(undefined, 0, 111)).toBe(false);
  });
  it('toggleLaneAutomationArm: PER-KEY record writes — arm stamps recorderId + shells; disarm deletes the key; other lanes untouched', () => {
    const d: ClipPlayerData = {
      clips: { [String(clipIndex(0, 2))]: { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true } },
      playing: [null, null, 0, null, null, null, null, null],
      autoAssign: { modA: 2 },
      automation: { lanes: { '1': { arm: true, recorderId: 999 } } }, // the canonical RECORD shape
    };
    expect(toggleLaneAutomationArm(d, 2, 42)).toBe(true); // armed
    expect(laneAutomationArmed(d, 2)).toBe(true);
    const lanes = d.automation!.lanes as Record<string, unknown>;
    expect(lanes['2']).toEqual({ arm: true, recorderId: 42 }); // single-KEY write
    expect(lanes['1']).toEqual({ arm: true, recorderId: 999 }); // untouched
    // Arm pre-created the lane's note-clip shell (container-LWW hardening).
    expect(d.auto?.[String(clipIndex(0, 2))]).toEqual({ tracks: {} });
    expect(toggleLaneAutomationArm(d, 2, 42)).toBe(false); // disarmed
    expect('2' in lanes, 'disarm DELETES the key (per-key merge discipline)').toBe(false);
    expect(laneAutomationArmed(d, 1)).toBe(true); // still armed
  });
  it('interim ARRAY lanes shape: readers accept it; the toggle + migrate helper convert it one-way to the record', () => {
    const d: ClipPlayerData = {
      automation: { lanes: [null, { arm: true, recorderId: 7 }, null] }, // 81084fe9 shape
    };
    // Readers accept the array as-is (one-way read).
    expect(laneAutomationArmed(d, 1)).toBe(true);
    expect(isLaneAutomationRecorder(d, 1, 7)).toBe(true);
    expect(armedAutomationLanes(d)[1]).toBe(true);
    // The toggle migrates to the RECORD first, then per-key writes.
    expect(toggleLaneAutomationArm(d, 3, 42)).toBe(true);
    expect(Array.isArray(d.automation!.lanes)).toBe(false);
    const lanes = d.automation!.lanes as Record<string, unknown>;
    expect(lanes['1']).toEqual({ arm: true, recorderId: 7 }); // carried over
    expect(lanes['3']).toEqual({ arm: true, recorderId: 42 });
    // The standalone migrate is idempotent on the record shape.
    expect(migrateAutomationLanesShape(d)).toBe(false);
  });
  it('scrubClipPlayerTransientData strips live-performance fields, keeps content + settings (the duplicate scrub)', () => {
    const data: Record<string, unknown> = {
      sv: 2,
      clips: { '0': { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true } },
      auto: { '0': { tracks: { 'm::p': { events: [{ step: 0, value: 0.5 }] } } } },
      mono: [true], muted: [false], rate: [3], swing: [0.1], laneColor: ['#112233'],
      arrangement: { events: [] }, clipMode: 'session', recordMode: 'overdub',
      sceneRepeats: { '2': 4 }, // SCENE-REPEAT counts are CONTENT — duplicated
      // LIVE-PERFORMANCE state — must NOT survive a duplicate:
      playing: [0, null, null, null, null, null, null, null],
      queued: [1, null, null, null, null, null, null, null],
      queuedImmediate: [true],
      recording: true,
      noteRec: { lane: 0, slot: 0, armed: true, recording: true, overdub: false },
      // AUDIO clip-record arm — a duplicate born with this would double-record
      // the lane AND double-claim the single-writer lease with a copied
      // recorderId. The one field slice 1 exists to get right before anything
      // can write it.
      audioRec: {
        '0': {
          lane: 0, slot: 0, mode: 'endless', phase: 'recording',
          startFrame: 48_000, stopFrame: null, unitFrames: 96_000, recorderId: 123,
        },
      },
      automation: { lanes: { '0': { arm: true, recorderId: 123 } } },
      autoAssign: { modA: 0 },
      resetNonce: 5,
      sceneLaunch: { slot: 0, n: 3 }, // scene-launch intent marker — live state
    };
    scrubClipPlayerTransientData(data);
    // Scrubbed (a duplicate is born disarmed, unassigned, stopped):
    for (const f of ['playing', 'queued', 'queuedImmediate', 'recording', 'noteRec', 'audioRec', 'automation', 'autoAssign', 'resetNonce', 'sceneLaunch']) {
      expect(f in data, `${f} scrubbed`).toBe(false);
    }
    // Content + settings survive:
    for (const f of ['sv', 'clips', 'auto', 'mono', 'muted', 'rate', 'swing', 'laneColor', 'arrangement', 'clipMode', 'recordMode', 'sceneRepeats']) {
      expect(f in data, `${f} kept`).toBe(true);
    }
    expect(() => scrubClipPlayerTransientData(undefined)).not.toThrow();
  });
});

// UI-CAN'T-LIE: the card's per-lane assigned-count chip row renders EXACTLY
// autoAssignCounts(data), and the record scope is EXACTLY laneAssignedModules —
// these pin the single source so the readout can never disagree with the stored
// autoAssign map (MODULE → lane, the owner-locked model).
describe('automation: autoAssign (MODULE → lane) reads', () => {
  it('coerceAutoAssign keeps only module-id keys with integer lanes 0..7 (retired :: keys dropped)', () => {
    expect(
      coerceAutoAssign({
        modA: 3,
        modB: 0,
        'legacy::paramKey': 2, // retired param-level key → dropped (clean break)
        '': 1, // empty key → dropped
        modC: 8, // lane out of range → dropped
        modD: 1.5, // non-integer → dropped
        modE: '2', // numeric string → forgiving coerce (house style: Number())
        modF: 'x', // non-numeric → dropped
      }),
    ).toEqual({ modA: 3, modB: 0, modE: 2 });
    expect(coerceAutoAssign(undefined)).toEqual({});
    expect(coerceAutoAssign(null)).toEqual({});
    expect(coerceAutoAssign('nope')).toEqual({});
  });
  it('assignedLaneOfModule finds the lane for a module (or null)', () => {
    const data = { autoAssign: { modA: 3 } };
    expect(assignedLaneOfModule(data, 'modA')).toBe(3);
    expect(assignedLaneOfModule(data, 'modB')).toBeNull();
    expect(assignedLaneOfModule(undefined, 'modA')).toBeNull();
  });
  it('laneAssignedModules groups module ids per lane (length CLIP_LANES)', () => {
    const data = {
      autoAssign: { modA: 3, modB: 3, modC: 0 },
    };
    const byLane = laneAssignedModules(data);
    expect(byLane.length).toBe(CLIP_LANES);
    expect(byLane[0]).toEqual(['modC']);
    expect(byLane[3]!.slice().sort()).toEqual(['modA', 'modB']);
    expect(byLane[5]).toEqual([]);
  });
  it('autoAssignCounts mirrors the map exactly (the chip-row source)', () => {
    expect(autoAssignCounts({ autoAssign: { modA: 3, modB: 3, modC: 0 } })).toEqual([
      1, 0, 0, 2, 0, 0, 0, 0,
    ]);
    expect(autoAssignCounts(undefined)).toEqual([0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('automation: mergeAutomationOverdub (punch-in)', () => {
  it('replaces only the [start,end) window, preserves events outside it', () => {
    const existing: AutomationEvent[] = [
      { step: 0, value: 0.1 },
      { step: 1, value: 0.2 },
      { step: 1.5, value: 0.25 },
      { step: 2, value: 0.3 },
      { step: 3, value: 0.4 },
    ];
    const incoming: AutomationEvent[] = [{ step: 1.2, value: 0.9 }];
    const merged = mergeAutomationOverdub(existing, incoming, 1, 2);
    expect(merged).toEqual([
      { step: 0, value: 0.1 },
      { step: 1.2, value: 0.9 },
      { step: 2, value: 0.3 }, // half-open: step 2 outside, kept
      { step: 3, value: 0.4 },
    ]);
  });
  it('WRAP window (start>end) keeps the middle [end,start), replaces the wrapped ends', () => {
    // 16-step clip; a punch from step 14 → 2 wraps: window = [14,16) ∪ [0,2).
    const existing: AutomationEvent[] = [
      { step: 0.5, value: 0.01 }, // in wrapped window → dropped
      { step: 4, value: 0.4 }, // middle → KEPT
      { step: 10, value: 0.6 }, // middle → KEPT
      { step: 15, value: 0.99 }, // in wrapped window → dropped
    ];
    const incoming: AutomationEvent[] = [
      { step: 15.5, value: 0.7 },
      { step: 1, value: 0.8 },
    ];
    const merged = mergeAutomationOverdub(existing, incoming, 14, 2);
    expect(merged).toEqual([
      { step: 1, value: 0.8 },
      { step: 4, value: 0.4 },
      { step: 10, value: 0.6 },
      { step: 15.5, value: 0.7 },
    ]);
  });
  it('clamps incoming values + caps at MAX_AUTOMATION_EVENTS', () => {
    const merged = mergeAutomationOverdub([], [{ step: 0.7, value: 3 }], 0, 16);
    expect(merged).toEqual([{ step: 0.7, value: 1 }]);
    const many = Array.from({ length: MAX_AUTOMATION_EVENTS + 10 }, (_, i) => ({ step: i, value: 0.5 }));
    expect(mergeAutomationOverdub([], many, 0, 99999).length).toBe(MAX_AUTOMATION_EVENTS);
  });
});

describe('automation lifecycle: clone / reverse / carrier probe (envelope-belongs-to-the-clip)', () => {
  const rec = () =>
    coerceAutoClipRecord({
      tracks: {
        'a::x': { events: [{ step: 0, value: 0.2 }, { step: 6, value: 0.9 }], interp: 'hold' },
        'b::y': { events: [{ step: 2, value: 0.5 }] },
      },
    })!;
  it('plainCloneAutoClip deep-clones (no shared refs) and nulls empties', () => {
    const src = rec();
    const clone = plainCloneAutoClip(src)!;
    expect(clone).toEqual(src);
    expect(clone).not.toBe(src);
    expect(clone.tracks['a::x']).not.toBe(src.tracks['a::x']);
    expect(clone.tracks['a::x']!.events[0]).not.toBe(src.tracks['a::x']!.events[0]);
    clone.tracks['a::x']!.events[0]!.value = 0.99;
    expect(src.tracks['a::x']!.events[0]!.value).toBe(0.2); // source untouched
    expect(plainCloneAutoClip(null)).toBeNull();
    expect(plainCloneAutoClip({ tracks: {} })).toBeNull(); // nothing to carry
  });
  it('reverseAutoClipRecord mirrors each event in time (step → len − step), re-sorted', () => {
    const out = reverseAutoClipRecord(rec(), 8);
    expect(out.tracks['a::x']!.events).toEqual([
      { step: 2, value: 0.9 }, // 8-6
      { step: 8, value: 0.2 }, // 8-0
    ]);
    expect(out.tracks['a::x']!.interp).toBe('hold'); // interp carried
    expect(out.tracks['b::y']!.events).toEqual([{ step: 6, value: 0.5 }]);
  });
  it('autoClipHasTracks: cheap raw probe (valid keys only)', () => {
    expect(autoClipHasTracks(rec())).toBe(true);
    expect(autoClipHasTracks({ tracks: {} })).toBe(false);
    expect(autoClipHasTracks({ tracks: { 'bad-key': { events: [] } } })).toBe(false);
    expect(autoClipHasTracks(null)).toBe(false);
    expect(autoClipHasTracks(7)).toBe(false);
  });
  it('readSceneAutos + sceneWritePlan carry each lane’s automation with its clip', () => {
    const data = {
      clips: { [String(clipIndex(2, 0))]: { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true } },
      auto: { [String(clipIndex(2, 0))]: rec() },
    };
    const autos = readSceneAutos(data as never, 2);
    expect(autos[0]).toEqual(rec());
    expect(autos[1]).toBeNull();
    const clips = readScene(data as never, 2);
    const plan = sceneWritePlan(5, clips, autos);
    // Lane 0: clip + its automation land at slot 5 (re-cloned, not shared).
    expect(plan[0]!.index).toBe(clipIndex(5, 0));
    expect(plan[0]!.value).not.toBeNull();
    expect(plan[0]!.auto).toEqual(rec());
    expect(plan[0]!.auto).not.toBe(autos[0]); // re-cloned per paste
    // Lane 1: no clip → BOTH keys delete (no ghost envelope under an empty cell).
    expect(plan[1]!.value).toBeNull();
    expect(plan[1]!.auto).toBeNull();
  });
});

describe('automation: single-driver playback ownership (autoPlaybackOwners)', () => {
  const set = (...keys: string[]) => new Set(keys);
  it('unassigned → the LOWEST active carrier lane owns the key', () => {
    const owners = autoPlaybackOwners({}, [null, set('a::x'), set('a::x', 'b::y'), null]);
    expect(owners.get('a::x')).toBe(1);
    expect(owners.get('b::y')).toBe(2);
  });
  it('the MODULE-assigned lane wins when it is an active carrier', () => {
    // assign is MODULE → lane: module 'a' assigned to lane 2 pulls its params.
    const owners = autoPlaybackOwners({ a: 2 }, [null, set('a::x'), set('a::x'), null]);
    expect(owners.get('a::x')).toBe(2);
  });
  it('an assigned lane that is NOT carrying falls back to the lowest carrier', () => {
    const owners = autoPlaybackOwners({ a: 5 }, [null, set('a::x'), set('a::x'), null]);
    expect(owners.get('a::x')).toBe(1); // lane 5 inactive/not carrying → lowest carrier
  });
  it('a key carried by ONE lane is owned by it regardless of assignment', () => {
    const owners = autoPlaybackOwners({ a: 0 }, [null, null, set('a::x')]);
    expect(owners.get('a::x')).toBe(2);
  });
});

describe('automation: ensureLaneArmAutoShell (per-lane arm-time container pre-creation)', () => {
  it('shells EVERY note clip of an assigned lane (arm-then-LAUNCH covered); unassigned lanes get none', () => {
    const d: ClipPlayerData = {
      clips: {
        [String(clipIndex(0, 0))]: { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true },
        [String(clipIndex(3, 0))]: { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true }, // NOT playing — shelled anyway (launch-after-arm flow)
        [String(clipIndex(1, 2))]: { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true },
        [String(clipIndex(0, 3))]: { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true },
      },
      playing: [0, null, 1, null, null, null, null, null],
      autoAssign: { modA: 0, modB: 3 }, // lanes 0 + 3 assigned; lane 2 not
    };
    ensureLaneArmAutoShell(d, 0);
    ensureLaneArmAutoShell(d, 2);
    ensureLaneArmAutoShell(d, 3);
    expect(d.auto?.[String(clipIndex(0, 0))]).toEqual({ tracks: {} }); // lane 0 → shell
    // The WHOLE assigned lane is shelled — a clip LAUNCHED after arming
    // already has its container (closes the commit-side creation LWW window).
    expect(d.auto?.[String(clipIndex(3, 0))]).toEqual({ tracks: {} });
    expect(d.auto?.[String(clipIndex(1, 2))]).toBeUndefined(); // lane 2 playing but unassigned
    // Lane 3 assigned + STOPPED: its note clips shell too (arm-before-launch).
    expect(d.auto?.[String(clipIndex(0, 3))]).toEqual({ tracks: {} });
    // Empty shells are INERT: no carrier dot, no playback view.
    expect(autoClipHasTracks(d.auto?.[String(clipIndex(3, 0))])).toBe(false);
    expect(readAutoClip(d as never, clipIndex(3, 0))).toBeNull();
  });
  it('never replaces an EXISTING record (idempotent)', () => {
    const existing = { tracks: { 'a::x': { events: [{ step: 0, value: 0.5 }] } } };
    const d: ClipPlayerData = {
      clips: { '0': { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true } },
      playing: [0, null, null, null, null, null, null, null],
      autoAssign: { a: 0 },
      auto: { '0': existing },
    };
    ensureLaneArmAutoShell(d, 0);
    expect(d.auto!['0']).toBe(existing); // untouched
  });
});

describe('automation: autoAssignCounts exists-filter (dangling modules not counted)', () => {
  it('filters out modules that are gone', () => {
    const data = { autoAssign: { alive: 2, gone: 2 } };
    expect(autoAssignCounts(data)).toEqual([0, 0, 2, 0, 0, 0, 0, 0]);
    expect(autoAssignCounts(data, (moduleId) => moduleId === 'alive')).toEqual([
      0, 0, 1, 0, 0, 0, 0, 0,
    ]);
  });
});

describe('automation: sameAutomationTarget', () => {
  it('matches by (nodeId, paramId)', () => {
    expect(sameAutomationTarget(tgt('a', 'x'), tgt('a', 'x'))).toBe(true);
    expect(sameAutomationTarget(tgt('a', 'x'), tgt('a', 'y'))).toBe(false);
    expect(sameAutomationTarget(tgt('a', 'x'), tgt('b', 'x'))).toBe(false);
  });
});

describe('automation: playback reads (hold-last, linear, next-after)', () => {
  const events: AutomationEvent[] = [
    { step: 0, value: 0.1 },
    { step: 2, value: 0.5 },
    { step: 4, value: 0.9 },
  ];
  it('automationValueAt holds the last breakpoint at or before the step', () => {
    expect(automationValueAt(events, 0)).toBe(0.1);
    expect(automationValueAt(events, 1.9)).toBe(0.1);
    expect(automationValueAt(events, 2)).toBe(0.5);
    expect(automationValueAt(events, 100)).toBe(0.9);
  });
  it('automationValueAt returns null before the first breakpoint', () => {
    expect(automationValueAt([{ step: 2, value: 0.5 }], 1)).toBeNull();
    expect(automationValueAt([], 5)).toBeNull();
  });
  it('automationLinearAt interpolates between breakpoints', () => {
    expect(automationLinearAt(events, 0)).toBe(0.1);
    expect(automationLinearAt(events, 1)).toBeCloseTo(0.3, 9); // halfway 0.1→0.5
    expect(automationLinearAt(events, 3)).toBeCloseTo(0.7, 9); // halfway 0.5→0.9
    expect(automationLinearAt(events, 100)).toBe(0.9); // holds past last
    expect(automationLinearAt(events, -1)).toBeNull(); // before first
    expect(automationLinearAt([], 0)).toBeNull();
  });
  it('automationNextAfter finds the first breakpoint strictly after step', () => {
    expect(automationNextAfter(events, 0)).toEqual({ step: 2, value: 0.5 });
    expect(automationNextAfter(events, 2)).toEqual({ step: 4, value: 0.9 });
    expect(automationNextAfter(events, 4)).toBeNull();
    expect(automationNextAfter(events, 3.9)).toEqual({ step: 4, value: 0.9 });
  });
});

describe('readClip', () => {
  it('reads + coerces a slot, null when empty/absent', () => {
    const data = { clips: { '5': { kind: 'note', steps: [], lengthSteps: 16, root: 48 } } };
    expect(readClip(data, 5)?.kind).toBe('note');
    expect(readClip(data, 6)).toBeNull();
    expect(readClip(undefined, 0)).toBeNull();
  });
});

describe('lanesForStep', () => {
  const clip: NoteClipRecord = {
    kind: 'note',
    lengthSteps: 16,
    root: C3_MIDI,
    loop: true,
    steps: [
      { step: 0, midi: 60, velocity: 127, lengthSteps: 2 },
      { step: 0, midi: 64 }, // chord with above
      { step: 4, midi: 67, velocity: 64 },
    ],
  };
  it('returns chord lanes + max velocity + max gate width on a step with notes', () => {
    const r = lanesForStep(clip, 0);
    expect(r.any).toBe(true);
    expect(r.lanes).toEqual([
      { pitch: midiToVOct(60), gate: 1 },
      { pitch: midiToVOct(64), gate: 1 },
    ]);
    expect(r.velocity).toBeCloseTo(1, 5); // 127/127
    expect(r.gateSteps).toBe(2);
  });
  it('maps velocity to 0..1', () => {
    const r = lanesForStep(clip, 4);
    expect(r.velocity).toBeCloseTo(64 / 127, 5);
  });
  it('is empty on a silent step', () => {
    const r = lanesForStep(clip, 1);
    expect(r.any).toBe(false);
    expect(r.lanes).toEqual([]);
  });
  it('finds notes starting at a step', () => {
    expect(notesStartingAt(clip, 0)).toHaveLength(2);
    expect(notesStartingAt(clip, 9)).toHaveLength(0);
  });
});

describe('note-editor row math', () => {
  it('chromatic rows are +1 semitone from root', () => {
    expect(scaleSteps(undefined)).toHaveLength(12);
    expect(rowToMidi(0, 48)).toBe(48);
    expect(rowToMidi(1, 48)).toBe(49);
    expect(rowToMidi(12, 48)).toBe(60);
    expect(rowToMidi(-1, 48)).toBe(47);
  });
  it('in-key major rows are scale degrees (7 rows per octave)', () => {
    // C major from C3 (48): C D E F G A B C → 48 50 52 53 55 57 59 60
    expect(rowToMidi(0, 48, 'major')).toBe(48);
    expect(rowToMidi(1, 48, 'major')).toBe(50);
    expect(rowToMidi(2, 48, 'major')).toBe(52);
    expect(rowToMidi(6, 48, 'major')).toBe(59);
    expect(rowToMidi(7, 48, 'major')).toBe(60); // next octave's root
  });
  it('midiToRow inverts rowToMidi and rejects out-of-scale notes', () => {
    for (const row of [0, 1, 2, 6, 7, 13]) {
      const m = rowToMidi(row, 48, 'major');
      expect(midiToRow(m, 48, 'major')).toBe(row);
    }
    // C#3 (49) is not in C major → no row.
    expect(midiToRow(49, 48, 'major')).toBeNull();
    // chromatic accepts everything.
    expect(midiToRow(49, 48)).toBe(1);
  });
});

describe('editableRowRange (clip-view full editable pitch span)', () => {
  it('spans exactly the in-range rows, top-to-bottom, for a chromatic clip', () => {
    // Chromatic from C3 (48): rowToMidi(row) = 48 + row, so the range is
    // MIN_MIDI(12)..MAX_MIDI(108) ⇒ rows -36..60 ⇒ 97 rows.
    const r = editableRowRange(48, undefined);
    expect(r.lo).toBe(MIN_MIDI - 48); // -36
    expect(r.hi).toBe(MAX_MIDI - 48); // 60
    expect(r.count).toBe(97);
    expect(r.count).toBe(r.hi - r.lo + 1);
  });

  it('spans the in-range scale degrees for an in-key (major) clip', () => {
    // C major from C3 (48): 7 degrees/octave; the full 12..108 span is 57 rows.
    const r = editableRowRange(48, 'major');
    expect(r.count).toBe(57);
    expect(rowToMidi(r.hi, 48, 'major')).toBe(108); // top row = C8
    expect(rowToMidi(r.lo, 48, 'major')).toBe(12); // bottom row = C0
  });

  it('every returned row is inside [MIN_MIDI, MAX_MIDI] and the ends are tight', () => {
    for (const scale of [undefined, 'major', 'minor', 'pentatonic', 'dorian'] as const) {
      const r = editableRowRange(C3_MIDI, scale);
      // count ≥ 1 and every in-range row maps inside the playable range.
      expect(r.count).toBeGreaterThanOrEqual(1);
      expect(rowToMidi(r.lo, C3_MIDI, scale)).toBeGreaterThanOrEqual(MIN_MIDI);
      expect(rowToMidi(r.hi, C3_MIDI, scale)).toBeLessThanOrEqual(MAX_MIDI);
      // One row past either end falls OUT of the playable range (tight bounds).
      expect(rowToMidi(r.lo - 1, C3_MIDI, scale)).toBeLessThan(MIN_MIDI);
      expect(rowToMidi(r.hi + 1, C3_MIDI, scale)).toBeGreaterThan(MAX_MIDI);
    }
  });

  it('shows more rows for chromatic than for a 7-note scale (denser pitch grid)', () => {
    expect(editableRowRange(C3_MIDI, undefined).count).toBeGreaterThan(
      editableRowRange(C3_MIDI, 'major').count,
    );
  });
});

describe('restrictedRowWindow (clip-view 4-octave display window)', () => {
  // Helper: every row in the window maps inside the FULL editable range and the
  // window is a contiguous sub-block of it.
  function assertInsideFull(
    win: { lo: number; hi: number; count: number },
    root: number,
    scale: Parameters<typeof editableRowRange>[1],
  ) {
    const full = editableRowRange(root, scale);
    expect(win.lo).toBeGreaterThanOrEqual(full.lo);
    expect(win.hi).toBeLessThanOrEqual(full.hi);
    expect(win.count).toBe(win.hi - win.lo + 1);
    expect(win.count).toBeGreaterThanOrEqual(1);
  }

  it('a MID floor that fits shows exactly N octaves of rows (in-key)', () => {
    // C major from C3 (48): 7 rows/octave. Floor octave 3 (C3) fits fully →
    // [row 0, row 28) = 28 rows, from C3 (48) up to just below C7.
    const w = restrictedRowWindow(48, 'major', 3, 4);
    expect(w.count).toBe(4 * 7); // 28 rows = 4 octaves × 7 degrees
    expect(rowToMidi(w.lo, 48, 'major')).toBe(48); // lowest row = C3 (the floor's C)
    // The window is strictly narrower than the full range (restriction happened).
    expect(w.count).toBeLessThan(editableRowRange(48, 'major').count);
    assertInsideFull(w, 48, 'major');
  });

  it('a MID floor that fits shows exactly N octaves of rows (chromatic = 12/oct)', () => {
    const w = restrictedRowWindow(48, undefined, 3, 4);
    expect(w.count).toBe(4 * 12); // 48 rows = 4 octaves × 12 semitones
    expect(rowToMidi(w.lo, 48, undefined)).toBe(48); // C3
    assertInsideFull(w, 48, undefined);
  });

  it('CLAMPS at the BOTTOM edge — a floor at/below the range floor pins lo to the range bottom', () => {
    const full = editableRowRange(48, 'major');
    const w = restrictedRowWindow(48, 'major', 0, 4); // C0 floor = the editable bottom
    expect(w.lo).toBe(full.lo); // pinned to the very bottom row
    expect(rowToMidi(w.lo, 48, 'major')).toBe(12); // C0 (MIN_MIDI)
    expect(w.count).toBe(4 * 7); // still a full 4-octave window (fits above the floor)
    assertInsideFull(w, 48, 'major');
    // A floor BELOW the editable range (defensive; the picker clamps to >=0)
    // still pins to the bottom, never below it.
    const below = restrictedRowWindow(48, 'major', -5, 4);
    expect(below.lo).toBe(full.lo);
    assertInsideFull(below, 48, 'major');
  });

  it('CLAMPS at the TOP edge — a high floor TRUNCATES at the ceiling and never inverts', () => {
    const full = editableRowRange(48, 'major');
    // Floor C5 leaves fewer than 4 octaves above → truncated at C8 (the top).
    const w = restrictedRowWindow(48, 'major', 5, 4);
    expect(w.hi).toBe(full.hi); // top row = the editable ceiling
    expect(rowToMidi(w.hi, 48, 'major')).toBe(108); // C8 (MAX_MIDI)
    expect(rowToMidi(w.lo, 48, 'major')).toBe(72); // floor stays C5 (lowest shown, not shifted up)
    expect(w.count).toBeLessThan(4 * 7); // fewer than a full 4-octave window fits
    assertInsideFull(w, 48, 'major');
    // Floor ABOVE the whole range → degenerate single-row window, never inverted.
    const top = restrictedRowWindow(48, 'major', 8, 4);
    expect(top.count).toBeGreaterThanOrEqual(1);
    expect(top.hi).toBeGreaterThanOrEqual(top.lo);
    assertInsideFull(top, 48, 'major');
  });

  it('the floor row is the LOWEST row at/above the floor octave C (non-C root)', () => {
    // Root D3 (50): the C rows fall on interior rows. Floor C4 (octave 4) →
    // lowest shown row is the first scale-degree row whose note is >= C4 (60).
    const w = restrictedRowWindow(50, 'major', 4, 4);
    expect(rowToMidi(w.lo, 50, 'major')).toBeGreaterThanOrEqual(60); // >= C4
    expect(rowToMidi(w.lo - 1, 50, 'major')).toBeLessThan(60); // one below is under C4
    assertInsideFull(w, 50, 'major');
  });

  it('restrict OFF is the FULL range; ON narrows it (the card OFF path uses editableRowRange verbatim)', () => {
    // The card returns editableRowRange when restrictRange is OFF (byte-
    // identical), and restrictedRowWindow only when ON — this asserts the two
    // are distinct so turning the feature on actually changes the row set.
    const full = editableRowRange(48, 'major');
    const on = restrictedRowWindow(48, 'major', 3, 4);
    expect(full.count).toBe(57); // full editable range (unchanged from before the feature)
    expect(on.count).toBeLessThan(full.count); // ON shows fewer rows
  });

  it('the DEFAULT window (no octaves arg) is 3 octaves — the card constant (owner: 3-octave)', () => {
    // major = 7 rows/octave; a mid floor that fits fully → exactly 3 octave-blocks.
    const def = restrictedRowWindow(48, 'major', 3);
    expect(def.count).toBe(3 * 7);
    // chromatic: 12 rows/octave → 3*12.
    expect(restrictedRowWindow(48, undefined, 3).count).toBe(3 * 12);
  });
});

describe('CUSTOM SCALE — the per-lane note-row filter (pure model)', () => {
  const chromClip = (): NoteClipRecord => ({
    kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true,
  });
  const keyClip = (): NoteClipRecord => ({
    kind: 'note', steps: [], lengthSteps: 8, root: 48, scale: 'major', loop: true,
  });
  // The owner's rig: four drum notes on one lane (chromatic, NOT a musical scale).
  const DRUMS = [36, 38, 42, 46];
  const on = (lane: number, notes: number[]): ClipPlayerData => {
    const customScale: (number[] | null)[] = new Array(CLIP_LANES).fill(null);
    const customScaleOn: boolean[] = new Array(CLIP_LANES).fill(false);
    customScale[lane] = notes;
    customScaleOn[lane] = true;
    return { customScale, customScaleOn };
  };

  it('coerceCustomScale normalizes: sorted, de-duplicated, in-range, junk dropped', () => {
    expect(coerceCustomScale([46, 36, 38, 36, 42])).toEqual([36, 38, 42, 46]);
    expect(coerceCustomScale([MIN_MIDI - 1, MAX_MIDI + 1, 60])).toEqual([60]);
    expect(coerceCustomScale(['x', null, undefined, NaN, {}, 60])).toEqual([60]);
    expect(coerceCustomScale(60)).toEqual([]); // not an array
    expect(coerceCustomScale(undefined)).toEqual([]);
  });

  it('laneCustomScale / laneCustomScaleOn are per-LANE and back-compat on load', () => {
    const d = on(2, DRUMS);
    expect(laneCustomScale(d, 2)).toEqual(DRUMS);
    expect(laneCustomScaleOn(d, 2)).toBe(true);
    // Every OTHER lane is untouched — the filter is per-lane, not per-card.
    for (const other of [0, 1, 3, 7]) {
      expect(laneCustomScale(d, other)).toEqual([]);
      expect(laneCustomScaleOn(d, other)).toBe(false);
    }
    // An OLD save has neither key at all: reads as OFF, never throws.
    expect(laneCustomScale({}, 0)).toEqual([]);
    expect(laneCustomScaleOn({}, 0)).toBe(false);
    expect(laneCustomScaleOn(undefined, 0)).toBe(false);
  });

  it('an EMPTY membership set reads as OFF even with the flag ON (no zero-row grid)', () => {
    const d: ClipPlayerData = { customScale: [[]], customScaleOn: [true] };
    expect(laneCustomScaleOn(d, 0)).toBe(false);
    expect(visibleNoteRows(chromClip(), d, 0)).toEqual(
      visibleNoteRows(chromClip(), undefined, 0),
    );
  });

  it('toggleCustomScaleNote adds, removes, and re-normalizes', () => {
    expect(toggleCustomScaleNote([], 38)).toEqual([38]);
    expect(toggleCustomScaleNote([38, 36], 42)).toEqual([36, 38, 42]); // added + sorted
    expect(toggleCustomScaleNote([36, 38, 42], 38)).toEqual([36, 42]); // removed
    expect(toggleCustomScaleNote([36], 36)).toEqual([]); // back to empty = OFF
  });

  it('OFF ⇒ IDENTICAL to the pre-feature full row list (the no-op proof)', () => {
    for (const clip of [chromClip(), keyClip()]) {
      const r = editableRowRange(clip.root, clip.scale);
      const expected: number[] = [];
      for (let row = r.hi; row >= r.lo; row--) expected.push(rowToMidi(row, clip.root, clip.scale));
      // No data at all, and data whose flag is off but whose set is populated.
      expect(visibleNoteRows(clip, undefined, 0)).toEqual(expected);
      expect(visibleNoteRows(clip, { customScale: [DRUMS] }, 0)).toEqual(expected);
      expect(visibleNoteRows(clip, undefined, 0).length).toBe(r.count);
    }
  });

  it('ON with 4 notes ⇒ EXACTLY those 4 rows, ordered HIGH → LOW', () => {
    expect(visibleNoteRows(chromClip(), on(0, DRUMS), 0)).toEqual([46, 42, 38, 36]);
    // Order in ⇒ irrelevant; order out is always descending (index 0 = top row).
    expect(visibleNoteRows(chromClip(), on(0, [42, 36, 46, 38]), 0)).toEqual([46, 42, 38, 36]);
  });

  it('a member OFF the clip’s scale still gets a row — drum rows are CHROMATIC', () => {
    // C major from C3: C#/D#/F# are NOT scale degrees, so rowToMidi can never
    // produce them. The filter returns MIDI directly, so the drum rows survive.
    const clip = keyClip();
    const offKey = [37, 39, 42]; // C#1, D#1, F#1
    for (const m of offKey) expect(midiToRow(m, clip.root, clip.scale)).toBeNull();
    expect(visibleNoteRows(clip, on(0, offKey), 0)).toEqual([42, 39, 37]);
  });

  it('a member OUTSIDE the shown range is DROPPED — no phantom row', () => {
    const clip = chromClip();
    const win = restrictedRowWindow(clip.root, clip.scale, 3, 1); // 1 octave from C3: 48..59
    expect(rowToMidi(win.lo, clip.root, clip.scale)).toBe(48);
    expect(rowToMidi(win.hi, clip.root, clip.scale)).toBe(59);
    // 36 and 46 sit below/inside: only the in-window members survive.
    const rows = visibleNoteRows(clip, on(0, [36, 50, 55, 90]), 0, win);
    expect(rows).toEqual([55, 50]);
    expect(rows).not.toContain(36); // below the window
    expect(rows).not.toContain(90); // above the window
  });

  it('INTERSECTS with restrictedRowWindow rather than overriding it', () => {
    const clip = chromClip();
    const win = restrictedRowWindow(clip.root, clip.scale, 3, 1); // 48..59
    const full = visibleNoteRows(clip, on(0, DRUMS), 0); // unrestricted: all 4 drums
    expect(full).toEqual([46, 42, 38, 36]);
    // Same membership, restricted range → only what the window can show. Every
    // returned row is inside the window's pitch span (the intersection property).
    const inWin = visibleNoteRows(clip, on(0, [...DRUMS, 50]), 0, win);
    expect(inWin).toEqual([50]);
    for (const m of inWin) expect(m).toBeGreaterThanOrEqual(48);
    for (const m of inWin) expect(m).toBeLessThanOrEqual(59);
  });

  it('NEVER returns zero rows — an all-out-of-range set falls back to the full list', () => {
    const clip = chromClip();
    const win = restrictedRowWindow(clip.root, clip.scale, 3, 1); // 48..59
    const rows = visibleNoteRows(clip, on(0, DRUMS), 0, win); // every drum is < 48
    expect(rows.length).toBeGreaterThan(0);
    expect(rows).toEqual(visibleNoteRows(clip, undefined, 0, win)); // = the unfiltered window
  });

  it('NEGATIVE CONTROL — the row list actually MOVES when the filter engages', () => {
    // Guards the instrument: if visibleNoteRows were blind to `data`, every
    // assertion above could still pass by returning the full list each time.
    const clip = chromClip();
    const off = visibleNoteRows(clip, undefined, 0);
    const applied = visibleNoteRows(clip, on(0, DRUMS), 0);
    expect(applied).not.toEqual(off);
    expect(applied.length).toBeLessThan(off.length);
    // …and turning it back OFF restores the original list exactly.
    const removed = visibleNoteRows(clip, { customScale: [DRUMS], customScaleOn: [false] }, 0);
    expect(removed).toEqual(off);
  });

  it('D1 — the filter is a VIEW: it never touches what the clip PLAYS', () => {
    // A note on a row the filter HIDES stays in the clip and still fires. The
    // scheduler reads `clip.steps` / notesFiringAt, which know nothing about
    // customScale — hiding a row must never be data loss by UI state.
    const clip: NoteClipRecord = {
      kind: 'note', steps: [{ step: 0, midi: 60, velocity: VEL_DEFAULT, lengthSteps: 1 }],
      lengthSteps: 8, root: 48, loop: true,
    };
    const d = on(0, DRUMS); // 60 is NOT a member → its row is hidden
    expect(visibleNoteRows(clip, d, 0)).not.toContain(60);
    expect(notesStartingAt(clip, 0)).toEqual(notesStartingAt(clip, 0));
    expect(notesStartingAt(clip, 0).map((n) => n.midi)).toEqual([60]); // still fires
    expect(clip.steps).toHaveLength(1); // and the note was not removed
  });

  it('maxRowOffsetFor — 4 rows fit an 8-row grid (no scroll); 10 rows scroll by 2', () => {
    expect(maxRowOffsetFor(4, 8)).toBe(0);
    expect(maxRowOffsetFor(8, 8)).toBe(0);
    expect(maxRowOffsetFor(10, 8)).toBe(2);
    expect(maxRowOffsetFor(0, 8)).toBe(0); // never negative
  });
});

describe('clip-view C/F octave-guide row detection (midi % 12)', () => {
  // The card highlights a rendered grid row by its MIDI note class: C rows
  // (midi % 12 === 0) get the prominent tint, F rows (midi % 12 === 5) a plain
  // gray, everything else the base tint. This pins that mapping on real rows.
  it('detects a C row, an F row and an "other" row (chromatic, C3 root)', () => {
    expect(rowToMidi(0, 48) % 12).toBe(0); // row 0 = C3 → C row
    expect(rowToMidi(5, 48) % 12).toBe(5); // row 5 = F3 → F row
    expect(rowToMidi(2, 48) % 12).toBe(2); // row 2 = D3 → other
    expect(rowToMidi(12, 48) % 12).toBe(0); // an octave up is a C row again
  });
  it('in-key rows only light C/F when a degree lands EXACTLY on them', () => {
    // C major from C3: degrees C D E F G A B. Row 0 = C (C row),
    // row 3 = F (F row); D/E/G/A/B rows are "other".
    expect(rowToMidi(0, 48, 'major') % 12).toBe(0); // C
    expect(rowToMidi(3, 48, 'major') % 12).toBe(5); // F
    for (const other of [1, 2, 4, 5, 6]) {
      const cls = rowToMidi(other, 48, 'major') % 12;
      expect(cls === 0 || cls === 5).toBe(false); // D/E/G/A/B → other
    }
  });
});

describe('toggleNoteAt', () => {
  it('adds then removes a note immutably (default velocity)', () => {
    const c0 = defaultNoteClip();
    const c1 = toggleNoteAt(c0, 3, 60);
    expect(c1.steps).toEqual([{ step: 3, midi: 60, velocity: VEL_DEFAULT, lengthSteps: 1 }]);
    expect(c0.steps).toEqual([]); // original untouched
    const c2 = toggleNoteAt(c1, 3, 60);
    expect(c2.steps).toEqual([]);
  });

  it('MONO: adding a note in a column REPLACES the note already there', () => {
    // A note at (step 3, midi 60); placing a different pitch in column 3 replaces it.
    const c0 = { ...defaultNoteClip(), steps: [{ step: 3, midi: 60, velocity: 100, lengthSteps: 1 }] };
    const c1 = toggleNoteAt(c0, 3, 64, { mono: true });
    expect(c1.steps).toHaveLength(1);
    expect(c1.steps[0]).toMatchObject({ step: 3, midi: 64 });
  });

  it('MONO: replaces even a HELD note covering the column', () => {
    const c0 = { ...defaultNoteClip(), steps: [{ step: 2, midi: 60, velocity: 100, lengthSteps: 4 }] };
    const c1 = toggleNoteAt(c0, 4, 67, { mono: true }); // step 4 is inside the held span
    expect(c1.steps).toHaveLength(1);
    expect(c1.steps[0]).toMatchObject({ step: 4, midi: 67, lengthSteps: 1 });
  });

  it('POLY caps a column at maxVoices, re-using the OLDEST voice', () => {
    // Fill column 0 with POLY_CHANNEL_PAIRS voices (the poly width), then add
    // one more → the oldest (the first note added) is dropped.
    let c: NoteClipRecord = defaultNoteClip();
    const oldest = 48;
    for (let i = 0; i < POLY_CHANNEL_PAIRS; i++) c = toggleNoteAt(c, 0, oldest + i);
    expect(c.steps.filter((e) => e.step === 0)).toHaveLength(POLY_CHANNEL_PAIRS);
    const overflowMidi = oldest + POLY_CHANNEL_PAIRS;
    const cOver = toggleNoteAt(c, 0, overflowMidi); // one over → drop the oldest
    const col = cOver.steps.filter((e) => e.step === 0);
    expect(col).toHaveLength(POLY_CHANNEL_PAIRS);
    expect(col.some((e) => e.midi === oldest)).toBe(false); // oldest re-used
    expect(col.some((e) => e.midi === overflowMidi)).toBe(true); // newest present
  });

  it('POLY cap leaves OTHER columns untouched', () => {
    let c: NoteClipRecord = defaultNoteClip();
    for (const m of [60, 62, 64, 65, 67]) c = toggleNoteAt(c, 0, m);
    c = toggleNoteAt(c, 1, 72); // a different column
    expect(c.steps.filter((e) => e.step === 1)).toHaveLength(1);
    expect(c.steps.filter((e) => e.step === 0)).toHaveLength(5);
  });
});

describe('laneMono', () => {
  it('reads the per-lane mono flag (default poly)', () => {
    expect(laneMono(undefined, 0)).toBe(false);
    expect(laneMono({ mono: [true, false] }, 0)).toBe(true);
    expect(laneMono({ mono: [true, false] }, 1)).toBe(false);
    expect(laneMono({ mono: [true] }, 5)).toBe(false);
  });
});

describe('laneMuted (P3 — advance-but-silent)', () => {
  it('reads the per-lane mute flag; a missing/short array is back-compat all-live', () => {
    expect(laneMuted(undefined, 0)).toBe(false); // no field → live
    expect(laneMuted({}, 0)).toBe(false);
    expect(laneMuted({ muted: [true, false] }, 0)).toBe(true);
    expect(laneMuted({ muted: [true, false] }, 1)).toBe(false);
    expect(laneMuted({ muted: [true] }, 5)).toBe(false); // short array → live
  });
});

describe('per-lane CLIP COLOR helpers', () => {
  it('coerceLaneColor keeps a valid hex, lowercasing + expanding #rgb → #rrggbb', () => {
    expect(coerceLaneColor('#aabbcc')).toBe('#aabbcc');
    expect(coerceLaneColor('#AABBCC')).toBe('#aabbcc'); // lowercased
    expect(coerceLaneColor('#F0A')).toBe('#ff00aa'); // #rgb expanded
    expect(coerceLaneColor('  #FfEe00  ')).toBe('#ffee00'); // trimmed + lowercased
  });
  it('coerceLaneColor rejects non-hex / null / wrong-length ⇒ null', () => {
    expect(coerceLaneColor(null)).toBeNull();
    expect(coerceLaneColor(undefined)).toBeNull();
    expect(coerceLaneColor(0xff00aa)).toBeNull(); // a number, not a string
    expect(coerceLaneColor('red')).toBeNull(); // named colors not accepted
    expect(coerceLaneColor('#12')).toBeNull(); // too short (2 digits)
    expect(coerceLaneColor('#12345')).toBeNull(); // 5 digits
    expect(coerceLaneColor('#1234567')).toBeNull(); // 7 digits
    expect(coerceLaneColor('#gggggg')).toBeNull(); // non-hex digits
    expect(coerceLaneColor('aabbcc')).toBeNull(); // missing '#'
    expect(coerceLaneColor('')).toBeNull();
  });
  it('coerceLaneColors normalizes to exactly CLIP_LANES entries (missing/short ⇒ null)', () => {
    const out = coerceLaneColors(['#f00', 'nope', '#00FF00']);
    expect(out).toHaveLength(CLIP_LANES);
    expect(out[0]).toBe('#ff0000'); // #rgb expanded + kept
    expect(out[1]).toBeNull(); // invalid entry ⇒ null
    expect(out[2]).toBe('#00ff00'); // lowercased
    for (let i = 3; i < CLIP_LANES; i++) expect(out[i]).toBeNull(); // short ⇒ padded null
  });
  it('coerceLaneColors on a non-array (absent/corrupt) ⇒ all nulls, still length CLIP_LANES', () => {
    for (const raw of [undefined, null, 'nope', 42]) {
      const out = coerceLaneColors(raw);
      expect(out).toHaveLength(CLIP_LANES);
      expect(out.every((c) => c === null)).toBe(true);
    }
  });
  it('laneColor reads a per-lane entry, null when absent/short/corrupt', () => {
    expect(laneColor({ laneColor: ['#abcdef', '#123'] }, 0)).toBe('#abcdef');
    expect(laneColor({ laneColor: ['#abcdef', '#123'] }, 1)).toBe('#112233'); // #rgb expanded
    expect(laneColor({ laneColor: ['#abcdef'] }, 3)).toBeNull(); // short array
    expect(laneColor(undefined, 0)).toBeNull();
    expect(laneColor({}, 0)).toBeNull();
    expect(laneColor({ laneColor: 'nope' } as unknown as ClipPlayerData, 0)).toBeNull();
    expect(laneColor({ laneColor: ['bad'] }, 0)).toBeNull(); // corrupt entry ⇒ null
  });
});

describe('per-lane index + state helpers', () => {
  it('laneOf / slotOf split a flat index (lane*SCENE_STRIDE + slot)', () => {
    expect([laneOf(0), slotOf(0)]).toEqual([0, 0]);
    expect([laneOf(SCENE_STRIDE + 1), slotOf(SCENE_STRIDE + 1)]).toEqual([1, 1]); // lane 1 slot 1
    expect([laneOf(63), slotOf(63)]).toEqual([0, 63]); // stride-64: 63 is lane 0 slot 63
    expect([laneOf(clipIndex(7, 7)), slotOf(clipIndex(7, 7))]).toEqual([7, 7]);
  });
  it('lanePlaying / laneQueued read the per-lane arrays', () => {
    const data = {
      playing: [null, 3, null, null, null, null, null, null],
      queued: ['stop', 2, null, null, null, null, null, null] as (number | 'stop' | null)[],
    };
    expect(lanePlaying(data, 1)).toBe(3);
    expect(lanePlaying(data, 0)).toBeNull();
    expect(lanePlaying(undefined, 0)).toBeNull();
    expect(laneQueued(data, 0)).toBe('stop');
    expect(laneQueued(data, 1)).toBe(2);
    expect(laneQueued(data, 2)).toBeNull();
  });
  it('playingSet normalizes to exactly CLIP_LANES entries', () => {
    expect(playingSet({ playing: [1] })).toHaveLength(CLIP_LANES);
    expect(playingSet(undefined)).toEqual(new Array(CLIP_LANES).fill(null));
    expect(playingSet({ playing: [1] })[0]).toBe(1);
  });
});

describe('held notes (the hold-pad + tap-another tie gesture)', () => {
  it('setNoteSpan makes one held note across lo..hi, merging the row', () => {
    const c0 = defaultNoteClip();
    const c1 = setNoteSpan(c0, 2, 5, 60);
    expect(c1.steps).toHaveLength(1);
    expect(c1.steps[0]).toMatchObject({ step: 2, midi: 60, lengthSteps: 4 });
    expect(c0.steps).toEqual([]); // immutable
  });
  it('setNoteSpan normalizes order + removes overlapping notes in the row', () => {
    const c0 = { ...defaultNoteClip(), steps: [{ step: 4, midi: 60, lengthSteps: 1 }] };
    const c1 = setNoteSpan(c0, 5, 2, 60); // hi/lo swapped; covers the existing step-4 note
    expect(c1.steps).toHaveLength(1);
    expect(c1.steps[0]).toMatchObject({ step: 2, midi: 60, lengthSteps: 4 });
  });
  it('noteCovering reports a held note across its whole span (not just the start)', () => {
    const clip = { ...defaultNoteClip(), steps: [{ step: 2, midi: 60, lengthSteps: 3 }] };
    expect(noteCovering(clip, 2, 60)).toBeDefined(); // start
    expect(noteCovering(clip, 4, 60)).toBeDefined(); // held tail
    expect(noteCovering(clip, 5, 60)).toBeUndefined(); // past the span
    expect(noteCovering(clip, 3, 62)).toBeUndefined(); // wrong row
  });
  it('setNoteSpan MONO clears notes in OTHER rows across the span too', () => {
    const c0 = {
      ...defaultNoteClip(),
      steps: [
        { step: 3, midi: 64, lengthSteps: 1 }, // a note inside the span, different row
        { step: 9, midi: 67, lengthSteps: 1 }, // a note OUTSIDE the span — survives
      ],
    };
    const c1 = setNoteSpan(c0, 2, 5, 60, { mono: true });
    // Only the new held note + the out-of-span note remain.
    expect(c1.steps).toHaveLength(2);
    expect(c1.steps.some((e) => e.midi === 64)).toBe(false); // cleared (in span)
    expect(c1.steps.some((e) => e.step === 9 && e.midi === 67)).toBe(true); // kept
    expect(c1.steps.find((e) => e.midi === 60)).toMatchObject({ step: 2, lengthSteps: 4 });
  });
});

describe('nextScale (the grid SCALE pad / card scale cycle)', () => {
  it('cycles through all six named scales then chromatic, wrapping to major', () => {
    expect(nextScale('major')).toBe('minor');
    expect(nextScale('minor')).toBe('pentatonic');
    expect(nextScale('pentatonic')).toBe('dorian');
    expect(nextScale('dorian')).toBe('phrygian');
    expect(nextScale('phrygian')).toBe('mixolydian');
    expect(nextScale('mixolydian')).toBeUndefined(); // chromatic
    expect(nextScale(undefined)).toBe('major'); // wraps from chromatic
  });
  it('SCALE_CYCLE = the six named scales followed by undefined (chromatic)', () => {
    expect(SCALE_CYCLE).toEqual([
      'major', 'minor', 'pentatonic', 'dorian', 'phrygian', 'mixolydian', undefined,
    ]);
    expect(SCALE_NAMES).toEqual([
      'major', 'minor', 'pentatonic', 'dorian', 'phrygian', 'mixolydian',
    ]);
  });
});

describe('scaleSteps for the added modes', () => {
  it('returns the canonical semitone set for each new mode', () => {
    expect(scaleSteps('dorian')).toEqual([0, 2, 3, 5, 7, 9, 10]);
    expect(scaleSteps('phrygian')).toEqual([0, 1, 3, 5, 7, 8, 10]);
    expect(scaleSteps('mixolydian')).toEqual([0, 2, 4, 5, 7, 9, 10]);
  });
  it('in-key rows walk the mode degrees (dorian from C3=48)', () => {
    // C dorian: C D E♭ F G A B♭ C → 48 50 51 53 55 57 58 60
    expect(rowToMidi(0, 48, 'dorian')).toBe(48);
    expect(rowToMidi(2, 48, 'dorian')).toBe(51); // E♭ (the minor 3rd)
    expect(rowToMidi(5, 48, 'dorian')).toBe(57); // A (the raised 6th)
    expect(rowToMidi(7, 48, 'dorian')).toBe(60); // next octave's root
  });
});

describe('coerceScaleName + scale round-trip on load', () => {
  it('accepts every named scale (incl. the 3 new ones)', () => {
    for (const s of SCALE_NAMES) expect(coerceScaleName(s)).toBe(s);
  });
  it('unknown / legacy / absent ⇒ undefined (chromatic)', () => {
    expect(coerceScaleName('ionian')).toBeUndefined(); // dropped alias
    expect(coerceScaleName('aeolian')).toBeUndefined();
    expect(coerceScaleName('chromatic')).toBeUndefined(); // chromatic = absence
    expect(coerceScaleName('bogus')).toBeUndefined();
    expect(coerceScaleName(undefined)).toBeUndefined();
    expect(coerceScaleName(3)).toBeUndefined();
  });
  it('coerceClipRecord round-trips each new mode', () => {
    for (const scale of ['dorian', 'phrygian', 'mixolydian'] as const) {
      const c = coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, scale });
      expect((c as NoteClipRecord).scale).toBe(scale);
    }
  });
  it('coerceClipRecord drops an unknown scale (legacy → chromatic)', () => {
    const c = coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, scale: 'ionian' });
    expect('scale' in (c as NoteClipRecord)).toBe(false);
  });
});

describe('per-clip div coercion', () => {
  it('clamps a finite div to a valid RATE index, rounding', () => {
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: 0 }) as NoteClipRecord).div).toBe(0);
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: 5 }) as NoteClipRecord).div).toBe(5);
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: 2.4 }) as NoteClipRecord).div).toBe(2);
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: 99 }) as NoteClipRecord).div).toBe(5); // clamp high
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: -3 }) as NoteClipRecord).div).toBe(0); // clamp low
  });
  it('missing / non-numeric div ⇒ undefined (clip follows the lane rate)', () => {
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48 }) as NoteClipRecord).div).toBeUndefined();
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: 'x' }) as NoteClipRecord).div).toBeUndefined();
    expect((coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, div: NaN }) as NoteClipRecord).div).toBeUndefined();
  });
  it('copyClip preserves an explicit div (and omits it when absent)', () => {
    const withDiv: NoteClipRecord = { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true, div: 4 };
    expect(copyClip(withDiv).div).toBe(4);
    const noDiv: NoteClipRecord = { kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true };
    expect('div' in copyClip(noDiv)).toBe(false);
  });
});

describe('per-lane SWING helpers', () => {
  it('MAX_SWING matches the DRUMSEQZ range (0..0.75)', () => {
    expect(MAX_SWING).toBe(0.75);
  });
  it('clampSwing clamps to [0, MAX_SWING] and defaults garbage to 0', () => {
    expect(clampSwing(0)).toBe(0);
    expect(clampSwing(0.5)).toBe(0.5);
    expect(clampSwing(0.75)).toBe(0.75);
    expect(clampSwing(2)).toBe(0.75); // clamp high
    expect(clampSwing(-1)).toBe(0); // clamp low
    expect(clampSwing(NaN)).toBe(0);
    expect(clampSwing(undefined)).toBe(0);
    expect(clampSwing('nope')).toBe(0);
  });
  it('laneSwing reads a per-lane entry, 0 when absent/short/corrupt', () => {
    expect(laneSwing({ swing: [0.5, 0.25, 0] }, 0)).toBe(0.5);
    expect(laneSwing({ swing: [0.5, 0.25, 0] }, 1)).toBe(0.25);
    expect(laneSwing({ swing: [2] }, 0)).toBe(0.75); // clamped
    expect(laneSwing(undefined, 0)).toBe(0);
    expect(laneSwing({}, 0)).toBe(0);
    expect(laneSwing({ swing: 'nope' }, 0)).toBe(0);
    expect(laneSwing({ swing: [0.5] }, 3)).toBe(0); // short array
  });
  it('swingStepOffset delays ODD steps by swing*stepDur, EVEN steps stay on grid', () => {
    // stepDur 0.25, swing 0.5 → odd steps push late by 0.125, even steps 0.
    expect(swingStepOffset(0, 0.5, 0.25)).toBe(0);
    expect(swingStepOffset(1, 0.5, 0.25)).toBe(0.125);
    expect(swingStepOffset(2, 0.5, 0.25)).toBe(0);
    expect(swingStepOffset(3, 0.5, 0.25)).toBe(0.125);
    // a different amount + a clamp inside the helper
    expect(swingStepOffset(1, 0.25, 0.4)).toBeCloseTo(0.1, 10);
    expect(swingStepOffset(1, 2, 0.25)).toBe(0.1875); // clamped to 0.75 → 0.75*0.25
  });
  it('swing 0 ⇒ every step offset is 0 (the un-swung even grid)', () => {
    for (let i = 0; i < 8; i++) expect(swingStepOffset(i, 0, 0.25)).toBe(0);
  });
  it('isSwingCentered is true only at 0 (within epsilon)', () => {
    expect(isSwingCentered(0)).toBe(true);
    expect(isSwingCentered(1e-12)).toBe(true);
    expect(isSwingCentered(0.02)).toBe(false);
    expect(isSwingCentered(0.75)).toBe(false);
  });
});

describe('VELOCITY-hold velocity cycle (6 levels)', () => {
  it('six levels span 0..127 in ~20% steps', () => {
    expect(VEL_LEVELS).toEqual([0, 25, 51, 76, 102, 127]);
    expect(VEL_LEVELS[0] / 127).toBeCloseTo(0, 2);
    expect(VEL_LEVELS[5] / 127).toBeCloseTo(1, 2);
  });
  it('cycleVelocity: empty → default, then steps UP through all six, wrapping', () => {
    const c0 = defaultNoteClip();
    let c = cycleVelocity(c0, 3, 60); // places at VEL_DEFAULT
    expect(noteAt(c, 3, 60)?.velocity).toBe(VEL_DEFAULT);
    // From the default, cycling advances through the levels and wraps back to it.
    const startIdx = VEL_LEVELS.indexOf(VEL_DEFAULT);
    for (let i = 1; i <= VEL_LEVELS.length; i++) {
      c = cycleVelocity(c, 3, 60);
      const expected = VEL_LEVELS[(startIdx + i) % VEL_LEVELS.length];
      expect(noteAt(c, 3, 60)?.velocity).toBe(expected);
    }
    expect(noteAt(c, 3, 60)?.velocity).toBe(VEL_DEFAULT); // full wrap
    expect(c0.steps).toEqual([]); // immutable
  });
  it('cycleVelocity changes the COVERING held note (press anywhere in its span)', () => {
    const clip = { ...defaultNoteClip(), steps: [{ step: 2, midi: 60, velocity: VEL_LEVELS[0], lengthSteps: 3 }] };
    const next = cycleVelocity(clip, 4, 60); // press a held-tail cell → level 0 → level 1
    expect(noteAt(next, 2, 60)?.velocity).toBe(VEL_LEVELS[1]);
  });
  it('velLevelIndex snaps a raw velocity to the nearest of the 6 levels', () => {
    expect(velLevelIndex(0)).toBe(0);
    expect(velLevelIndex(127)).toBe(5);
    expect(velLevelIndex(76)).toBe(3);
    expect(velLevelIndex(100)).toBe(4); // nearest 102
    expect(velLevelIndex(undefined)).toBe(velLevelIndex(VEL_DEFAULT));
  });
  it('velBucket folds the 6 levels into 3 display colours (2 per colour)', () => {
    // levels {0,1}→0, {2,3}→1, {4,5}→2
    expect(VEL_LEVELS.map((v) => velBucket(v))).toEqual([0, 0, 1, 1, 2, 2]);
  });
});

// PER-NOTE PROBABILITY — pure model
describe('per-note probability: level ↔ value helpers', () => {
  it('probLevelToValue: level 1 = 2.5%, level 40 = exactly 1.0', () => {
    expect(probLevelToValue(1)).toBeCloseTo(0.025, 10);
    expect(probLevelToValue(40)).toBe(1);
    expect(probLevelToValue(20)).toBeCloseTo(0.5, 10);
    // clamps out-of-range
    expect(probLevelToValue(0)).toBeCloseTo(0.025, 10);
    expect(probLevelToValue(99)).toBe(1);
  });
  it('valueToProbLevel is the inverse (round-trips every level 1..40)', () => {
    for (let n = 1; n <= PROB_LEVELS; n++) {
      expect(valueToProbLevel(probLevelToValue(n))).toBe(n);
    }
    expect(valueToProbLevel(1)).toBe(40); // 100% → top level
    expect(valueToProbLevel(0)).toBe(1); // a 0% note still shows level 1 (visible)
    expect(PROB_STEP).toBe(0.025);
  });
  it('probEff: absent/invalid prob reads as 1 (always fires); present is clamped', () => {
    expect(probEff(undefined)).toBe(1);
    expect(probEff({})).toBe(1); // no prob key = default
    expect(probEff({ prob: 0.4 })).toBe(0.4);
    expect(probEff({ prob: 0 })).toBe(0);
    expect(probEff({ prob: 2 })).toBe(1); // clamped
    expect(probEff({ prob: -1 })).toBe(0);
  });
});

describe('setNoteProb (the shared write seam)', () => {
  const clipWith = (steps: NoteEvent[]): NoteClipRecord => ({ ...defaultNoteClip(), steps });
  it('sets a sub-100% probability on the covering note', () => {
    const c = clipWith([{ step: 2, midi: 60, lengthSteps: 1 }]);
    const next = setNoteProb(c, 2, 60, probLevelToValue(1)); // 2.5%
    expect(noteAt(next, 2, 60)?.prob).toBeCloseTo(0.025, 10);
    expect(c.steps[0]!.prob).toBeUndefined(); // immutable — original untouched
  });
  it('STORES the value at 100% (no delete, no special-casing) — the note pins at 1.0', () => {
    const c = clipWith([{ step: 0, midi: 60, lengthSteps: 1, prob: 0.3 }]);
    const next = setNoteProb(c, 0, 60, 1); // 100%
    expect(noteAt(next, 0, 60)?.prob, 'a 100% pick stores 1.0, does not delete').toBe(1);
    // a never-set (legacy-shaped) note stays unset UNTIL setNoteProb writes it —
    // then it stores exactly 1.0 (so it can sit above a lower clip default).
    const legacy = clipWith([{ step: 0, midi: 60, velocity: 100, lengthSteps: 1 }]);
    const set100 = setNoteProb(legacy, 0, 60, 1);
    expect(set100.steps[0]).toEqual({ step: 0, midi: 60, velocity: 100, lengthSteps: 1, prob: 1 });
  });
  it('a note set to 100% in a 95% clip → effective 1.0, WHITE, source note (pins over the default)', () => {
    const c: NoteClipRecord = { ...defaultNoteClip(), defaultProb: 0.95, steps: [{ step: 0, midi: 60, lengthSteps: 1 }] };
    const next = setNoteProb(c, 0, 60, 1); // pin this note at 100%
    const ev = noteAt(next, 0, 60)!;
    expect(ev.prob).toBe(1);
    expect(noteEffProb(next, ev), 'the stored 1.0 beats the 95% clip default').toBe(1);
    expect(probColorBucket(next, ev)).toBe('white');
    expect(probSource(next, ev)).toBe('note');
  });
  it('a note set to 95% in a 100% clip → 0.95, PURPLE (its own prob, below the clip)', () => {
    const c = clipWith([{ step: 0, midi: 60, lengthSteps: 1 }]); // no clip default = 100%
    const next = setNoteProb(c, 0, 60, 0.95);
    const ev = noteAt(next, 0, 60)!;
    expect(ev.prob).toBe(0.95);
    expect(noteEffProb(next, ev)).toBe(0.95);
    expect(probColorBucket(next, ev)).toBe('purple');
  });
  it('sets the COVERING held note (press anywhere in its span)', () => {
    const c = clipWith([{ step: 2, midi: 60, lengthSteps: 3 }]);
    const next = setNoteProb(c, 4, 60, 0.5); // press the held tail
    expect(noteAt(next, 2, 60)?.prob).toBe(0.5);
  });
  it('never CREATES or removes a note — an empty cell is a no-op (same reference)', () => {
    const c = clipWith([{ step: 0, midi: 60, lengthSteps: 1 }]);
    expect(setNoteProb(c, 5, 72, 0.5)).toBe(c); // identity → caller skips the write
    expect(setNoteProb(c, 0, 60, 0.5).steps.length).toBe(1); // never adds
  });
});

describe('save-compat: a legacy clip with no `prob` reads back at 1', () => {
  it('coerceNoteEvent keeps a valid prob and drops the key when absent; probEff = 1', () => {
    const legacy = { step: 0, midi: 60, velocity: 100, lengthSteps: 2 };
    const coerced = coerceNoteEvent(legacy)!;
    expect('prob' in coerced).toBe(false); // no phantom key added
    expect(probEff(coerced)).toBe(1);
    // a clamped prob survives the coerce
    expect(coerceNoteEvent({ step: 0, midi: 60, prob: 0.3 })?.prob).toBe(0.3);
    expect(coerceNoteEvent({ step: 0, midi: 60, prob: 5 })?.prob).toBe(1);
    // a STORED prob of exactly 1 is a VALID value (a pinned note), NOT a
    // to-be-deleted key — it round-trips faithfully.
    expect(coerceNoteEvent({ step: 0, midi: 60, prob: 1 })?.prob).toBe(1);
  });
});

// CLIP-DEFAULT PROBABILITY — the model (setClipDefaultProb / noteEffProb /
// probSource / probColorBucket / clipDefaultProbEff). The permutation TABLE
// (clip-prob-permutations.test.ts) covers the cross-product; this pins the
// individual helpers' edge cases.
describe('clipDefaultProbEff (the clip default reader)', () => {
  it('absent/invalid default reads as 1 (every un-overridden note fires)', () => {
    expect(clipDefaultProbEff(undefined)).toBe(1);
    expect(clipDefaultProbEff({})).toBe(1);
    expect(clipDefaultProbEff({ defaultProb: undefined })).toBe(1);
    expect(clipDefaultProbEff({ defaultProb: Number.NaN })).toBe(1);
  });
  it('a present default is clamped to 0..1', () => {
    expect(clipDefaultProbEff({ defaultProb: 0 })).toBe(0);
    expect(clipDefaultProbEff({ defaultProb: 0.5 })).toBe(0.5);
    expect(clipDefaultProbEff({ defaultProb: 2 })).toBe(1);
    expect(clipDefaultProbEff({ defaultProb: -3 })).toBe(0);
  });
});

describe('noteEffProb (precedence: note prob ?? clip default ?? 1)', () => {
  const clip = (defaultProb?: number): Pick<NoteClipRecord, 'defaultProb'> =>
    defaultProb === undefined ? {} : { defaultProb };
  it('a per-note prob WINS over the clip default (including 0)', () => {
    expect(noteEffProb(clip(0.9), { prob: 0.2 })).toBe(0.2);
    expect(noteEffProb(clip(0.9), { prob: 0 })).toBe(0); // a 0 own-prob wins, not skipped
  });
  it('no per-note prob → the clip default', () => {
    expect(noteEffProb(clip(0.4), {})).toBe(0.4);
    expect(noteEffProb(clip(0), {})).toBe(0);
  });
  it('neither → 1 (always fires)', () => {
    expect(noteEffProb(clip(undefined), {})).toBe(1);
    expect(noteEffProb(undefined, undefined)).toBe(1);
  });
});

describe('probSource (which layer supplies the effective prob)', () => {
  it("'note' when the event has its own prob key (even 0)", () => {
    expect(probSource({ defaultProb: 0.5 }, { prob: 0.3 })).toBe('note');
    expect(probSource({ defaultProb: 0.5 }, { prob: 0 })).toBe('note');
    expect(probSource({}, { prob: 0.3 })).toBe('note');
  });
  it("'clip' when only the clip default is set", () => {
    expect(probSource({ defaultProb: 0.5 }, {})).toBe('clip');
    expect(probSource({ defaultProb: 0 }, {})).toBe('clip');
  });
  it("'none' when neither is set", () => {
    expect(probSource({}, {})).toBe('none');
    expect(probSource(undefined, undefined)).toBe('none');
  });
});

describe('probColorBucket (white / purple / orange — shared by both surfaces)', () => {
  it('effective ≥1 → white regardless of source', () => {
    expect(probColorBucket({}, {})).toBe('white'); // none, eff 1
    expect(probColorBucket({ defaultProb: 1 }, {})).toBe('white'); // clip 1
    expect(probColorBucket({}, { prob: 1 })).toBe('white'); // note 1
  });
  it("a note's own prob < 1 → purple", () => {
    expect(probColorBucket({}, { prob: 0.5 })).toBe('purple');
    expect(probColorBucket({ defaultProb: 0.5 }, { prob: 0.2 })).toBe('purple');
  });
  it('clip default < 1 (note has no own prob) → orange', () => {
    expect(probColorBucket({ defaultProb: 0.5 }, {})).toBe('orange');
    expect(probColorBucket({ defaultProb: 0 }, {})).toBe('orange');
  });
});

describe('setClipDefaultProb (the shared write seam — delete-at-≥1)', () => {
  const clipWith = (defaultProb?: number): NoteClipRecord =>
    defaultProb === undefined ? defaultNoteClip() : { ...defaultNoteClip(), defaultProb };
  it('sets a sub-100% clip default', () => {
    const c = clipWith();
    const next = setClipDefaultProb(c, probLevelToValue(1)); // 2.5%
    expect(next.defaultProb).toBeCloseTo(0.025, 10);
    expect(c.defaultProb, 'immutable — original untouched').toBeUndefined();
  });
  it('DELETES the key at ≥100% (100% = the default, old clips byte-identical)', () => {
    const c = clipWith(0.3);
    const next = setClipDefaultProb(c, 1); // 100%
    expect('defaultProb' in (next as object)).toBe(false);
  });
  it('setting 100% on a clip with NO default returns the SAME reference (skip the write)', () => {
    const c = clipWith(); // no defaultProb
    expect(setClipDefaultProb(c, 1)).toBe(c); // identity → caller skips the write
    expect(setClipDefaultProb(c, 1.5)).toBe(c); // clamped ≥1 → same
  });
  it('clamps out-of-range values into 0..1', () => {
    expect(setClipDefaultProb(clipWith(), 0).defaultProb).toBe(0);
    expect(setClipDefaultProb(clipWith(), -2).defaultProb).toBe(0);
    // NaN → treated as 1 → deletes the key
    expect('defaultProb' in (setClipDefaultProb(clipWith(0.5), Number.NaN) as object)).toBe(false);
  });
  it('NEVER touches the note steps (a clip-level attribute only)', () => {
    const c: NoteClipRecord = { ...defaultNoteClip(), steps: [{ step: 0, midi: 60, prob: 0.4 }] };
    const next = setClipDefaultProb(c, 0.5);
    expect(next.steps).toBe(c.steps); // steps array reference unchanged (no clone)
    expect(next.steps[0]!.prob).toBe(0.4); // the note's own prob intact
  });
});

describe('save-compat: a legacy clip with no `defaultProb` (byte-identical)', () => {
  it('coerceClipRecord adds no defaultProb key; noteEffProb = note-or-1', () => {
    const legacy = { kind: 'note', lengthSteps: 4, root: 48, loop: true,
      steps: [{ step: 0, midi: 60, velocity: 100, lengthSteps: 1 }] };
    const coerced = coerceClipRecord(legacy) as NoteClipRecord;
    expect('defaultProb' in (coerced as object)).toBe(false); // no phantom key
    expect(noteEffProb(coerced, coerced.steps[0])).toBe(1); // reads as always-fires
    // a stored defaultProb survives the coerce (clamped)
    const withDef = coerceClipRecord({ ...legacy, defaultProb: 0.5 }) as NoteClipRecord;
    expect(withDef.defaultProb).toBe(0.5);
    const clamped = coerceClipRecord({ ...legacy, defaultProb: 9 }) as NoteClipRecord;
    expect(clamped.defaultProb).toBe(1);
    const badType = coerceClipRecord({ ...legacy, defaultProb: 'x' }) as NoteClipRecord;
    expect('defaultProb' in (badType as object)).toBe(false); // non-numeric dropped
  });
});

// PER-NOTE PROBABILITY — playback dice-roll (notesFiringAt), seeded-deterministic
describe('notesFiringAt (per-trigger dice-roll)', () => {
  const chord = (probs: (number | undefined)[]): NoteClipRecord => ({
    ...defaultNoteClip(),
    steps: probs.map((p, i) => (p === undefined ? { step: 0, midi: 60 + i } : { step: 0, midi: 60 + i, prob: p })),
  });
  it('prob >= 1 (or absent) ALWAYS fires — no-regression guard', () => {
    const c = chord([undefined, 1]);
    // Feed an rng that would FAIL any real roll (always returns ~1); both still fire.
    const fired = notesFiringAt(c, 0, () => 0.999999);
    expect(fired.map((e) => e.midi)).toEqual([60, 61]);
  });
  it('prob = 0 NEVER fires (even with rng → 0)', () => {
    const c = chord([0]);
    expect(notesFiringAt(c, 0, () => 0)).toEqual([]);
  });
  it('a seeded mulberry32 gives DETERMINISTIC pass/fail counts', () => {
    // 100 single-note trials at p=0.5; the same seed → the same survivor count.
    const p = 0.5;
    const countPasses = (seed: number) => {
      const rng = mulberry32(seed);
      let passes = 0;
      const c = chord([p]);
      for (let t = 0; t < 100; t++) if (notesFiringAt(c, 0, rng).length === 1) passes++;
      return passes;
    };
    const a = countPasses(12345);
    const b = countPasses(12345);
    expect(a).toBe(b); // deterministic
    expect(a).toBeGreaterThan(30); // ~50/100 — sane spread, not degenerate
    expect(a).toBeLessThan(70);
    // a DIFFERENT seed generally gives a different count (decorrelated)
    expect(countPasses(6789)).not.toBe(a);
  });
  it('a chord PARTIALLY fires (per-note roll, not all-or-nothing)', () => {
    // note A p=1 always; note B p=0.5 — with a seed where B fails, only A fires.
    const c = chord([1, 0.5]);
    // rng returns 0.9 (> 0.5) → B fails its roll; A (p=1) still fires.
    const fired = notesFiringAt(c, 0, () => 0.9);
    expect(fired.map((e) => e.midi)).toEqual([60]);
  });
  it('the roll NEVER mutates the clip', () => {
    const c = chord([0.5, 0.5]);
    const snapshot = JSON.stringify(c);
    for (let t = 0; t < 50; t++) notesFiringAt(c, 0, mulberry32(t));
    expect(JSON.stringify(c)).toBe(snapshot);
  });
  it('lanesForStep(rng) builds only from the survivors; lanesFromFiring is the seam', () => {
    const c = chord([1, 0]); // A always, B never
    const r = lanesForStep(c, 0, () => 0.5);
    expect(r.lanes.length).toBe(1); // only A sounded
    expect(r.lanes[0]!.pitch).toBe(midiToVOct(60));
    // lanesFromFiring on the same survivor set matches
    const fired = notesFiringAt(c, 0, () => 0.5);
    expect(lanesFromFiring(fired).lanes.length).toBe(1);
  });
  it('lanesForStep with default rng fires all prob-free notes (existing behaviour)', () => {
    const c = chord([undefined, undefined]);
    expect(lanesForStep(c, 0).lanes.length).toBe(2);
  });
});

describe('halveNoteClip (the Maschine x2 encoder, the other way)', () => {
  const base = (): NoteClipRecord => ({
    kind: 'note',
    lengthSteps: 16,
    root: 48,
    loop: true,
    steps: [
      { step: 0, midi: 60 },
      { step: 6, midi: 62, lengthSteps: 4 },
      { step: 8, midi: 64 },
    ],
  });

  it('keeps the first half: later notes go, a held note is cut at the new end', () => {
    const h = halveNoteClip(base());
    expect(h.lengthSteps).toBe(8);
    expect(h.steps).toEqual([
      { step: 0, midi: 60 },
      { step: 6, midi: 62, lengthSteps: 2 },
    ]);
  });

  it('is the way back from doubleNoteClip', () => {
    const c = base();
    expect(halveNoteClip(doubleNoteClip(c)).steps).toEqual(c.steps);
  });

  it('an odd length rounds down; one step cannot halve (same reference)', () => {
    expect(halveNoteClip({ ...base(), lengthSteps: 7, steps: [] }).lengthSteps).toBe(3);
    const one = { ...base(), lengthSteps: 1, steps: [] };
    expect(halveNoteClip(one)).toBe(one);
  });
});

describe('doubleNoteClip', () => {
  const c = (lengthSteps: number, steps: NoteEvent[]): NoteClipRecord => ({
    ...defaultNoteClip(),
    lengthSteps,
    steps,
  });
  it('16 → 32 with the first half duplicated into the second', () => {
    const c0 = c(16, [{ step: 0, midi: 60, lengthSteps: 1 }, { step: 4, midi: 64, lengthSteps: 2 }]);
    const d = doubleNoteClip(c0);
    expect(d.lengthSteps).toBe(32);
    // originals kept …
    expect(d.steps).toContainEqual({ step: 0, midi: 60, lengthSteps: 1 });
    expect(d.steps).toContainEqual({ step: 4, midi: 64, lengthSteps: 2 });
    // … plus their mirror at +16.
    expect(d.steps).toContainEqual({ step: 16, midi: 60, lengthSteps: 1 });
    expect(d.steps).toContainEqual({ step: 20, midi: 64, lengthSteps: 2 });
    expect(c0.steps).toHaveLength(2); // immutable
  });
  it('17 → 34, including a copy that lands in the second half (partial tail kept)', () => {
    const c0 = c(17, [{ step: 0, midi: 60, lengthSteps: 1 }, { step: 16, midi: 67, lengthSteps: 1 }]);
    const d = doubleNoteClip(c0);
    expect(d.lengthSteps).toBe(34);
    expect(d.steps).toContainEqual({ step: 0, midi: 60, lengthSteps: 1 });
    expect(d.steps).toContainEqual({ step: 16, midi: 67, lengthSteps: 1 }); // original
    expect(d.steps).toContainEqual({ step: 17, midi: 60, lengthSteps: 1 }); // mirror of step-0
    expect(d.steps).toContainEqual({ step: 33, midi: 67, lengthSteps: 1 }); // mirror of step-16 (33 < 34)
  });
  it('65 → 128 (capped), truncating copies that would start past 128', () => {
    const c0 = c(65, [
      { step: 0, midi: 60, lengthSteps: 1 },   // mirror → 65 (< 128, kept)
      { step: 63, midi: 62, lengthSteps: 1 },  // mirror → 128 (>= 128, DROPPED)
      { step: 64, midi: 64, lengthSteps: 1 },  // mirror → 129 (>= 128, DROPPED)
    ]);
    const d = doubleNoteClip(c0);
    expect(d.lengthSteps).toBe(128);
    expect(d.steps).toContainEqual({ step: 65, midi: 60, lengthSteps: 1 }); // kept
    expect(d.steps.some((e) => e.step === 128)).toBe(false); // dropped (at the cap)
    expect(d.steps.some((e) => e.step === 129)).toBe(false); // dropped (past the cap)
    // originals all survive
    expect(d.steps.filter((e) => e.step < 65)).toHaveLength(3);
  });
  it('at MAX_CLIP_STEPS (128) it is a no-op returning the SAME reference', () => {
    const c0 = c(128, [{ step: 0, midi: 60, lengthSteps: 1 }]);
    expect(doubleNoteClip(c0)).toBe(c0); // identity → caller skips the write
  });
  it('clamps a copied held note so it cannot bleed past the new length', () => {
    // length 65 → 128; a held note near the end whose mirror would overrun 128.
    const c0 = c(65, [{ step: 60, midi: 60, lengthSteps: 4 }]); // mirror at 125, span 4 → 129
    const d = doubleNoteClip(c0);
    const mirror = d.steps.find((e) => e.step === 125);
    expect(mirror).toBeDefined();
    expect(mirror!.step + (mirror!.lengthSteps ?? 1)).toBeLessThanOrEqual(128); // clamped, no bleed
    expect(mirror!.lengthSteps).toBe(3); // 128 - 125
  });
});

describe('reverseClipSteps', () => {
  const c = (lengthSteps: number, steps: NoteEvent[]): NoteClipRecord => ({
    ...defaultNoteClip(),
    lengthSteps,
    steps,
  });
  it('mirrors a single-step note across the clip length', () => {
    const r = reverseClipSteps(c(16, [{ step: 0, midi: 60, lengthSteps: 1 }]));
    // start 0, span 1 → mirroredStart = 16 - (0+1) = 15.
    expect(r.steps).toEqual([{ step: 15, midi: 60, lengthSteps: 1 }]);
  });
  it('re-anchors a MULTI-STEP held span to the mirrored END (not Array.reverse)', () => {
    // a 3-step held note at step 2 (covers 2,3,4) in a 16-step clip.
    const r = reverseClipSteps(c(16, [{ step: 2, midi: 60, lengthSteps: 3 }]));
    // mirroredStart = 16 - (2+3) = 11; still a 3-step note (covers 11,12,13).
    expect(r.steps).toEqual([{ step: 11, midi: 60, lengthSteps: 3 }]);
  });
  it('a span anchored at step 0 mirrors to the clip end', () => {
    const r = reverseClipSteps(c(16, [{ step: 0, midi: 60, lengthSteps: 4 }])); // covers 0..3
    // mirroredStart = 16 - (0+4) = 12; covers 12..15.
    expect(r.steps).toEqual([{ step: 12, midi: 60, lengthSteps: 4 }]);
  });
  it('preserves multiple notes (full forward→reverse symmetry)', () => {
    const fwd = c(8, [
      { step: 0, midi: 60, lengthSteps: 2 }, // → 8-(0+2)=6
      { step: 6, midi: 64, lengthSteps: 1 }, // → 8-(6+1)=1
    ]);
    const r = reverseClipSteps(fwd);
    expect(r.steps).toContainEqual({ step: 6, midi: 60, lengthSteps: 2 });
    expect(r.steps).toContainEqual({ step: 1, midi: 64, lengthSteps: 1 });
    // reversing twice round-trips back to the original positions.
    const back = reverseClipSteps(r);
    expect(back.steps).toContainEqual({ step: 0, midi: 60, lengthSteps: 2 });
    expect(back.steps).toContainEqual({ step: 6, midi: 64, lengthSteps: 1 });
    expect(fwd.steps).toHaveLength(2); // immutable
  });
  it('clamps a span that overran the clip end (mirroredStart < 0)', () => {
    // a note at step 6 with span 4 (covers 6..9) but length only 8 — span > end.
    const r = reverseClipSteps(c(8, [{ step: 6, midi: 60, lengthSteps: 4 }]));
    // mirroredStart = 8 - (6+4) = -2 → clamp to 0, trim len to 4 + (-2) = 2.
    expect(r.steps).toEqual([{ step: 0, midi: 60, lengthSteps: 2 }]);
  });
});

describe('copyClip', () => {
  it('structurally clones steps, length, root, scale (no shared refs)', () => {
    const c0: NoteClipRecord = {
      ...defaultNoteClip(),
      root: 50,
      scale: 'minor',
      lengthSteps: 24,
      steps: [{ step: 1, midi: 62, velocity: 100, lengthSteps: 2 }],
    };
    const c1 = copyClip(c0);
    expect(c1).toEqual({
      kind: 'note',
      root: 50,
      scale: 'minor',
      loop: true,
      lengthSteps: 24,
      steps: [{ step: 1, midi: 62, velocity: 100, lengthSteps: 2 }],
    });
    expect(c1.steps).not.toBe(c0.steps); // array cloned
    expect(c1.steps[0]).not.toBe(c0.steps[0]); // event cloned
    // mutating the copy never touches the original.
    c1.steps[0].midi = 99;
    expect(c0.steps[0].midi).toBe(62);
  });
  it('a chromatic (no-scale) clip clones without a scale key', () => {
    const c0: NoteClipRecord = { ...defaultNoteClip(), steps: [] };
    delete c0.scale;
    expect('scale' in copyClip(c0)).toBe(false);
  });

  // REGRESSION (2026-08-23). `copyClip` listed every optional clip field EXCEPT
  // `defaultProb`, so copying a clip whose CLIP-DEFAULT probability had been set
  // and pasting it produced a clip at 100% — every note in the pasted copy fired
  // MORE OFTEN than the one it came from, on the Launchpad, the pair deck and
  // (once the card's note menu got copy/paste) the card. It is content, exactly
  // like `div`/`gain`, so it travels with the clip.
  it('copyClip carries defaultProb — a copied clip fires at the SAME rate', () => {
    const c0: NoteClipRecord = { ...defaultNoteClip(), steps: [], defaultProb: 0.5 };
    expect(copyClip(c0).defaultProb).toBe(0.5);
  });
  it('the loss was AUDIBLE, not cosmetic: an unset note inherits the default', () => {
    // The negative control on the fix: assert the consequence through the
    // function playback actually consults, not just the key's presence. A note
    // with no `prob` of its own inherits the clip default, so dropping the key
    // silently promotes every such note from 50% to certain.
    const ev: NoteEvent = { step: 0, midi: 60 };
    const c0: NoteClipRecord = { ...defaultNoteClip(), steps: [ev], defaultProb: 0.5 };
    expect(noteEffProb(c0, ev)).toBe(0.5);
    expect(noteEffProb(copyClip(c0), ev)).toBe(0.5); // pre-fix this read 1
  });
  it('a clip with NO default clones without the key (no ghost 100% written)', () => {
    // The other direction: the fix must not START writing a key that was absent,
    // which would make every copied clip differ byte-wise from its source.
    const c0: NoteClipRecord = { ...defaultNoteClip(), steps: [] };
    expect('defaultProb' in c0).toBe(false);
    expect('defaultProb' in copyClip(c0)).toBe(false);
  });
});

describe('LENGTH-EDIT page math', () => {
  it('STEPS_PER_PAGE = 16, MAX_EDIT_PAGES = 8', () => {
    expect(STEPS_PER_PAGE).toBe(16);
    expect(MAX_EDIT_PAGES).toBe(8);
  });
  // endBlock / endStep for the documented lengths 1 / 16 / 17 / 113 / 128.
  it.each([
    [1, 1, 1],
    [16, 1, 16],
    [17, 2, 1],
    [113, 8, 1],
    [128, 8, 16],
  ])('L=%i → endBlock=%i, endStep=%i', (L, block, step) => {
    expect(lengthEndBlock(L)).toBe(block);
    expect(lengthEndStep(L)).toBe(step);
  });
  it('tap row-0 block C → C*16 (full block)', () => {
    expect(lengthFromBlockTap(1)).toBe(16);
    expect(lengthFromBlockTap(7)).toBe(112);
    expect(lengthFromBlockTap(8)).toBe(128);
    expect(lengthFromBlockTap(99)).toBe(128); // clamp
  });
  it('tap row-1 step N → (endBlock−1)*16 + N (length 113 = block 8 then step 1)', () => {
    // currently in block 8 (e.g. L=128) → tapping row-1 step 1 trims to 113.
    expect(lengthFromStepTap(128, 1)).toBe(113);
    expect(lengthFromStepTap(128, 16)).toBe(128);
    // in block 2 (e.g. L=17) → tapping step 5 → 16 + 5 = 21.
    expect(lengthFromStepTap(17, 5)).toBe(21);
    // in block 1 → tapping step 8 → 8.
    expect(lengthFromStepTap(16, 8)).toBe(8);
  });
});

describe('readNoteRec — KEYS note-record state normalization', () => {
  it('returns null when absent/null/non-object', () => {
    expect(readNoteRec(undefined)).toBeNull();
    expect(readNoteRec({} as ClipPlayerData)).toBeNull();
    expect(readNoteRec({ noteRec: null } as ClipPlayerData)).toBeNull();
  });
  it('coerces + clamps lane/slot and reads the boolean flags', () => {
    const r = readNoteRec({
      noteRec: { lane: 2, slot: 5, armed: true, recording: false, overdub: true },
    } as ClipPlayerData);
    expect(r).toEqual({ lane: 2, slot: 5, armed: true, recording: false, overdub: true });
    // out-of-range lane/slot clamp into the grid.
    const c = readNoteRec({ noteRec: { lane: 99, slot: -3 } } as unknown as ClipPlayerData);
    expect(c!.lane).toBe(7);
    expect(c!.slot).toBe(0);
    expect(c!.armed).toBe(false); // missing flags default false
  });
  it('rejects a non-numeric lane/slot', () => {
    expect(readNoteRec({ noteRec: { lane: 'x', slot: 1 } } as unknown as ClipPlayerData)).toBeNull();
  });
});

// SCENE copy/paste — the typed clipboard PURE core (pasteApplies + readScene +
// sceneWritePlan) used by the Launchpad scene copy/paste. See launchpad-control.
function clipWithNoteHelper(step: number, midi: number): NoteClipRecord {
  return { ...defaultNoteClip(), steps: [{ step, midi, velocity: 100, lengthSteps: 1 }] };
}
describe('scene copy/paste — pasteApplies (the 4-combo type gate)', () => {
  it('applies ONLY when the buffer kind matches the target kind', () => {
    expect(pasteApplies('scene', 'scene')).toBe(true); // scene→scene VALID
    expect(pasteApplies('clip', 'clip')).toBe(true); // clip→clip VALID
    expect(pasteApplies('scene', 'clip')).toBe(false); // scene→clip NO-OP
    expect(pasteApplies('clip', 'scene')).toBe(false); // clip→scene NO-OP
  });
});

describe('scene copy/paste — readScene (snapshot all 8 lanes at a slot)', () => {
  it('reads every lane at a slot as a plain clone; empty lanes are null', () => {
    const a = clipWithNoteHelper(1, 61);
    const b = clipWithNoteHelper(2, 62);
    const data = {
      clips: {
        [clipIndex(3, 0)]: a,
        [clipIndex(3, 2)]: b,
        [clipIndex(4, 1)]: clipWithNoteHelper(0, 60), // a DIFFERENT slot — must be ignored
      },
    };
    const scene = readScene(data, 3);
    expect(scene).toHaveLength(CLIP_LANES);
    expect(scene[0]).toMatchObject({ kind: 'note', steps: [{ step: 1, midi: 61 }] });
    expect(scene[1]).toBeNull(); // empty lane
    expect(scene[2]).toMatchObject({ kind: 'note', steps: [{ step: 2, midi: 62 }] });
    for (let lane = 3; lane < CLIP_LANES; lane++) expect(scene[lane]).toBeNull();
  });

  it('SEVERS live Y children (a plain clone, safe to re-parent)', () => {
    const store = syncedStore<{ nodes: Record<string, { data: ClipPlayerData }> }>({ nodes: {} });
    store.nodes['n'] = { data: { clips: { [clipIndex(0, 0)]: clipWithNoteHelper(0, 64) } } };
    const scene = readScene(store.nodes['n']!.data, 0);
    // A plain object — mutating it does not touch the live store.
    (scene[0] as NoteClipRecord).steps.push({ step: 9, midi: 70 });
    const live = (store.nodes['n']!.data.clips as Record<string, NoteClipRecord>)[String(clipIndex(0, 0))];
    expect(live.steps).toHaveLength(1); // untouched
  });

  it('an empty slot reads as all nulls', () => {
    expect(readScene({ clips: {} }, 5)).toEqual(new Array(CLIP_LANES).fill(null));
  });
});

describe('scene copy/paste — sceneWritePlan (full-replace plan incl. deletes)', () => {
  it('maps each lane to its target flat index + a plain-cloned value (null = delete)', () => {
    const src = readScene(
      { clips: { [clipIndex(2, 0)]: clipWithNoteHelper(1, 61), [clipIndex(2, 3)]: clipWithNoteHelper(2, 62) } },
      2,
    );
    const plan = sceneWritePlan(10, src); // paste scene 2 → target slot 10
    expect(plan).toHaveLength(CLIP_LANES);
    for (let lane = 0; lane < CLIP_LANES; lane++) {
      expect(plan[lane]!.index).toBe(clipIndex(10, lane));
    }
    expect(plan[0]!.value).toMatchObject({ kind: 'note', steps: [{ step: 1, midi: 61 }] });
    expect(plan[3]!.value).toMatchObject({ kind: 'note', steps: [{ step: 2, midi: 62 }] });
    expect(plan[1]!.value).toBeNull(); // empty source lane → delete target
    expect(plan[7]!.value).toBeNull();
  });

  it('re-clones so the plan never shares refs with the source array', () => {
    const src = readScene({ clips: { [clipIndex(0, 0)]: clipWithNoteHelper(0, 60) } }, 0);
    const plan = sceneWritePlan(0, src);
    expect(plan[0]!.value).not.toBe(src[0]); // a fresh clone
    expect(plan[0]!.value).toEqual(src[0]); // but equal by value
  });

  it('an all-empty scene plans 8 deletes (clears the target)', () => {
    const plan = sceneWritePlan(4, new Array(CLIP_LANES).fill(null));
    expect(plan.every((p) => p.value === null)).toBe(true);
    expect(plan.map((p) => p.index)).toEqual(
      Array.from({ length: CLIP_LANES }, (_, lane) => clipIndex(4, lane)),
    );
  });
});

// ── assignPolyLanes — A NOTE KEEPS ITS LANE UNTIL IT ENDS ───────────────────
//
// ⚠ THE DEFECT (owner report, 2026-09-02: "midi out on a poly lane to a poly
// synth isn't playing polyphony"). `lanesFromFiring` packs the notes STARTING
// on one step into lanes 0..n-1, and `PolySender.scheduleStep` then writes ALL
// sixteen lanes — so an onset both CLOSED every voice it did not fill and
// re-packed from lane 0 ON TOP of a note that was still sounding. Measured end
// to end (CLIPPLAYER lane 1 → MIDI-OUT-BUDDY `poly` → a capturing MIDIOutput)
// on a clip holding 60 from step 0, 64 from step 2 and 67 from step 4: peak
// concurrency ONE, and 60 was the only pitch ever transmitted.
//
// A chord whose notes all start on the SAME step was always fine — which is
// exactly why every existing test passed. `lanesFromFiring`'s own cases below
// are all co-onset, so this block deliberately drives the STAGGERED shape.
describe('assignPolyLanes — scheduled poly voice allocation', () => {
  const ev = (midi: number) => ({ midi });

  it('a co-onset chord takes lanes 0..n-1 — the shape that always worked', () => {
    const book = createPolyLaneBook();
    const w = assignPolyLanes(book, [ev(60), ev(64), ev(67)], 1, 0.5);
    expect(w.map((x) => x.lane)).toEqual([0, 1, 2]);
    expect(w.map((x) => x.midi)).toEqual([60, 64, 67]);
    expect(w.every((x) => x.onAt === 1 && x.offAt === 1.5)).toBe(true);
  });

  it('⚠ A NOTE STARTING UNDER A HELD ONE GETS ITS OWN LANE — the bug', () => {
    const book = createPolyLaneBook();
    // 60 sounds from t=0 to t=4 (a held pad).
    assignPolyLanes(book, [ev(60)], 0, 4);
    // 64 starts at t=1, while 60 is still down.
    const second = assignPolyLanes(book, [ev(64)], 1, 3);
    expect(second).toHaveLength(1);
    expect(second[0]!.lane, 'must NOT be lane 0 — that is the held note').toBe(1);
    // 67 at t=2, both still down.
    const third = assignPolyLanes(book, [ev(67)], 2, 2);
    expect(third[0]!.lane).toBe(2);
    // All three lanes are occupied by their own notes.
    expect(book.note.slice(0, 3)).toEqual([60, 64, 67]);
  });

  it('⚠ NEGATIVE CONTROL: the positional pack puts all three on lane 0', () => {
    // What `lanesFromFiring` returns for each of those three steps, since each
    // step's firing set has exactly one note. Lane 0, every time — on top of
    // whatever was still sounding there.
    expect(lanesFromFiring([{ step: 0, midi: 60 }]).lanes).toHaveLength(1);
    expect(lanesFromFiring([{ step: 2, midi: 64 }]).lanes).toHaveLength(1);
    expect(lanesFromFiring([{ step: 4, midi: 67 }]).lanes).toHaveLength(1);
    // …i.e. index 0 for all three, which is the collapse. The allocator
    // disagrees, which is the whole assertion.
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60)], 0, 4);
    assignPolyLanes(book, [ev(64)], 1, 3);
    expect(assignPolyLanes(book, [ev(67)], 2, 2)[0]!.lane).not.toBe(0);
  });

  it('a lane is REUSED once its note has ended', () => {
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60)], 0, 1); // ends at t=1
    const later = assignPolyLanes(book, [ev(72)], 2, 1); // t=2, 60 is long gone
    expect(later[0]!.lane, 'the freed lane comes back').toBe(0);
    expect(book.note[0]).toBe(72);
  });

  it('a lane frees exactly AT its end time, not a moment later', () => {
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60)], 0, 1); // ends at t=1
    expect(assignPolyLanes(book, [ev(72)], 1, 1)[0]!.lane).toBe(0);
  });

  it('a repeated pitch RE-ARMS its own lane instead of eating a second', () => {
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60)], 0, 4);
    const again = assignPolyLanes(book, [ev(60)], 1, 4);
    expect(again[0]!.lane).toBe(0);
    expect(again[0]!.offAt, 'and its release moves out with it').toBe(5);
    expect(book.note.filter((n) => n === 60)).toHaveLength(1);
  });

  it('past the cable width it STEALS the voice that ends soonest', () => {
    const book = createPolyLaneBook();
    // Fill every lane, each ending later than the last EXCEPT lane 3.
    for (let i = 0; i < POLY_CHANNEL_PAIRS; i++) {
      assignPolyLanes(book, [ev(40 + i)], 0, i === 3 ? 0.5 : 10);
    }
    const overflow = assignPolyLanes(book, [ev(90)], 0.1, 10);
    expect(overflow[0]!.lane, 'the soonest-ending voice is the cheapest to lose').toBe(3);
    expect(book.note[3]).toBe(90);
  });

  it('never returns more voices than the cable has lanes', () => {
    const book = createPolyLaneBook();
    const big = Array.from({ length: POLY_CHANNEL_PAIRS + 5 }, (_, i) => ev(40 + i));
    expect(assignPolyLanes(book, big, 0, 1)).toHaveLength(POLY_CHANNEL_PAIRS);
  });

  it('freePolyLanesAt names only the lanes that hold nothing', () => {
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60), ev(64)], 0, 2);
    const free = freePolyLanesAt(book, 1);
    expect(free, 'the two sounding lanes are excluded').not.toContain(0);
    expect(free).not.toContain(1);
    expect(free).toHaveLength(POLY_CHANNEL_PAIRS - 2);
    // Once both have ended, everything is free again.
    expect(freePolyLanesAt(book, 2)).toHaveLength(POLY_CHANNEL_PAIRS);
  });

  it('reset forgets every voice', () => {
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60), ev(64)], 0, 10);
    resetPolyLaneBook(book);
    expect(book.note.every((n) => n === null)).toBe(true);
    expect(assignPolyLanes(book, [ev(72)], 1, 1)[0]!.lane).toBe(0);
  });

  it('an empty firing set writes nothing and disturbs no voice', () => {
    const book = createPolyLaneBook();
    assignPolyLanes(book, [ev(60)], 0, 10);
    expect(assignPolyLanes(book, [], 1, 1)).toEqual([]);
    expect(book.note[0], 'the held voice is untouched').toBe(60);
    expect(book.busyUntil[0]).toBe(10);
  });
});

// AUDIO CLIPS — the data model that lets a recorded loop live in a slot.
//
// ⚠ NOTHING CAN CONSTRUCT ONE YET. The recorder lands in a later slice; these
// tests pin the SHAPE and the coerce boundary now, because everything after
// them assumes an audio clip that reaches the engine is schedulable. The old
// `AudioClipRecord` was a forward declaration with `fileBytesB64` and a
// pass-through in `coerceClipRecord`; it had zero constructors and zero
// readers, so this replaces it with NO migration.

/** A minimal VALID audio clip — the accept baseline every reject case mutates. */
function audioClipFixture(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    kind: 'audio',
    mediaId: 'media-abc',
    lengthSteps: 16,
    frames: 192_000,
    sampleRate: 48_000,
    channels: 2,
    format: 'pcm-f32',
    takeAt: 1_700_000_000_000,
    loop: true,
    ...over,
  };
}

describe('coerceClipRecord — the AUDIO arm (accept/reject matrix)', () => {
  it('accepts a complete record and returns it NORMALIZED, not the raw object', () => {
    const raw = audioClipFixture();
    const got = coerceClipRecord(raw) as AudioClipRecord;
    expect(got).not.toBe(raw); // the old branch handed the raw object straight back
    expect(got).toEqual({
      kind: 'audio',
      mediaId: 'media-abc',
      lengthSteps: 16,
      frames: 192_000,
      sampleRate: 48_000,
      channels: 2,
      format: 'pcm-f32',
      takeAt: 1_700_000_000_000,
      loop: true,
    });
  });

  it('accepts each declared format and BOTH channel counts', () => {
    for (const format of ['pcm-f32', 'pcm-i16', 'opus']) {
      expect((coerceClipRecord(audioClipFixture({ format })) as AudioClipRecord)?.format).toBe(format);
    }
    for (const channels of [1, 2]) {
      expect((coerceClipRecord(audioClipFixture({ channels })) as AudioClipRecord)?.channels).toBe(channels);
    }
  });

  it('REJECTS every record it could not schedule', () => {
    const rejects: [string, Record<string, unknown>][] = [
      ['no mediaId at all', audioClipFixture({ mediaId: undefined })],
      ['an EMPTY mediaId', audioClipFixture({ mediaId: '' })],
      ['a non-string mediaId', audioClipFixture({ mediaId: 42 })],
      ['no lengthSteps', audioClipFixture({ lengthSteps: undefined })],
      ['lengthSteps 0', audioClipFixture({ lengthSteps: 0 })],
      ['a negative lengthSteps', audioClipFixture({ lengthSteps: -4 })],
      ['a NaN lengthSteps', audioClipFixture({ lengthSteps: NaN })],
      ['no frames', audioClipFixture({ frames: undefined })],
      ['frames 0 — a take with no samples', audioClipFixture({ frames: 0 })],
      ['an Infinite frames', audioClipFixture({ frames: Infinity })],
      ['no sampleRate', audioClipFixture({ sampleRate: undefined })],
      ['sampleRate 0 — divides into an infinite duration', audioClipFixture({ sampleRate: 0 })],
      ['a negative sampleRate', audioClipFixture({ sampleRate: -48_000 })],
      ['channels 0', audioClipFixture({ channels: 0 })],
      ['channels 3 — no third leg exists', audioClipFixture({ channels: 3 })],
      ['a fractional channel count', audioClipFixture({ channels: 1.5 })],
      ['an UNKNOWN format', audioClipFixture({ format: 'flac' })],
      ['no format', audioClipFixture({ format: undefined })],
      ['the SUPERSEDED bytes-in-the-doc shape', { kind: 'audio', fileBytesB64: 'AAAA', fileSize: 4, loop: true }],
    ];
    for (const [why, raw] of rejects) {
      expect(coerceClipRecord(raw), why).toBeNull();
    }
  });

  it('a rejected audio clip reads as an EMPTY cell, never as a throw', () => {
    const data = { clips: { '0': { kind: 'audio', loop: true } } };
    expect(() => readClip(data, 0)).not.toThrow();
    expect(readClip(data, 0)).toBeNull();
  });

  it('OPTIONAL fields survive when well-formed and are dropped when not', () => {
    const withOpts = coerceClipRecord(
      audioClipFixture({
        src: { nodeId: 'mx1', channel: 3, tap: 'board-in' },
        peak: -0.8,
        videoMediaId: 'vid-1',
        name: 'take 2',
        color: 4,
        gain: 0.5,
      }),
    ) as AudioClipRecord;
    expect(withOpts.src).toEqual({ nodeId: 'mx1', channel: 3, tap: 'board-in' });
    expect(withOpts.peak).toBe(0.8); // |sample|, so a signed input is absolutised
    expect(withOpts.videoMediaId).toBe('vid-1');
    expect(withOpts.name).toBe('take 2');
    expect(withOpts.color).toBe(4);
    expect(withOpts.gain).toBe(0.5);

    // A malformed optional NEVER drops the record — only identity fields do.
    const badOpts = coerceClipRecord(
      audioClipFixture({
        src: { nodeId: 'mx1', channel: 3, tap: 'not-a-tap' },
        peak: 'loud',
        videoMediaId: '',
      }),
    ) as AudioClipRecord;
    expect(badOpts).not.toBeNull();
    expect(badOpts.src).toBeUndefined();
    expect(badOpts.peak).toBeUndefined();
    expect(badOpts.videoMediaId).toBeUndefined();
  });

  it('takeAt is REQUIRED by the type but never a reason to drop a record', () => {
    const noStamp = coerceClipRecord(audioClipFixture({ takeAt: undefined })) as AudioClipRecord;
    expect(noStamp).not.toBeNull();
    expect(noStamp.takeAt).toBe(0);
  });

  it('`loop: false` is honoured, like every other kind', () => {
    expect((coerceClipRecord(audioClipFixture({ loop: false })) as AudioClipRecord).loop).toBe(false);
  });

  it('does NOT clamp lengthSteps to MAX_CLIP_STEPS — that is the piano roll\'s bound', () => {
    // An Arm-Endless take runs to the per-take seconds cap: at 120 bpm on the
    // 1/16 grid that is thousands of steps. Clamping it to 128 would leave the
    // clip looping at a length that disagrees with its own bytes.
    const long = coerceClipRecord(
      audioClipFixture({ lengthSteps: MAX_CLIP_STEPS * 10, frames: 48_000 * 600 }),
    ) as AudioClipRecord;
    expect(long.lengthSteps).toBe(MAX_CLIP_STEPS * 10);
    // ...while a NOTE clip, which does have an editor to fit, still clamps.
    const note = coerceClipRecord({
      kind: 'note', steps: [], lengthSteps: MAX_CLIP_STEPS * 10, root: 48, loop: true,
    });
    expect((note as { lengthSteps: number }).lengthSteps).toBe(MAX_CLIP_STEPS);
  });

  it('rounds a fractional lengthSteps / frames rather than storing a fraction', () => {
    const got = coerceClipRecord(audioClipFixture({ lengthSteps: 15.6, frames: 191_999.4 })) as AudioClipRecord;
    expect(got.lengthSteps).toBe(16);
    expect(got.frames).toBe(191_999);
  });

  it('the OTHER kinds are untouched by the audio arm', () => {
    expect(coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 8, root: 48, loop: true })).toMatchObject({
      kind: 'note', lengthSteps: 8,
    });
    expect(coerceClipRecord({ kind: 'snapshot', snapshot: { a: 1 }, loop: true })).toMatchObject({ kind: 'snapshot' });
    expect(coerceClipRecord({ kind: 'automation', tracks: {} })).toBeNull();
  });
});

describe('clipLengthSteps — one loop length for every clip kind', () => {
  it('reads a NOTE clip\'s own length', () => {
    expect(clipLengthSteps(coerceClipRecord({ kind: 'note', steps: [], lengthSteps: 32, root: 48, loop: true }))).toBe(32);
  });

  it('reads an AUDIO clip\'s own length — the whole point of the helper', () => {
    // ⚠ THE REGRESSION. Four call sites carried
    // `kind === 'note' ? max(1, lengthSteps) : 1`, so a 16-step audio take
    // wrapped after ONE step, dragged the shared launch reference bar down with
    // it, and anchored a scene repeat at a 64th of its true unit.
    expect(clipLengthSteps(coerceClipRecord(audioClipFixture({ lengthSteps: 16 })))).toBe(16);
    expect(clipLengthSteps(coerceClipRecord(audioClipFixture({ lengthSteps: 512 })))).toBe(512);
  });

  it('a kind with NO length of its own reads ONE STEP', () => {
    expect(clipLengthSteps(coerceClipRecord({ kind: 'snapshot', snapshot: {}, loop: true }))).toBe(1);
    expect(clipLengthSteps(null)).toBe(1);
    expect(clipLengthSteps(undefined)).toBe(1);
  });

  it('is a PROPERTY test, not a kind list — a future kind with a length inherits it', () => {
    // Deliberately a shape no `ClipKind` names today: the rule is "carries a
    // usable lengthSteps", so a video clip added later needs no edit here.
    expect(clipLengthSteps({ kind: 'video', lengthSteps: 24 } as unknown as ClipRecord)).toBe(24);
  });

  it('floors at 1 and rounds, so no caller can divide or modulo by 0', () => {
    for (const bad of [0, -8, 0.4, NaN, Infinity, undefined, null, 'sixteen']) {
      const got = clipLengthSteps({ kind: 'note', lengthSteps: bad } as unknown as ClipRecord);
      expect(Number.isInteger(got), String(bad)).toBe(true);
      expect(got, String(bad)).toBeGreaterThanOrEqual(1);
    }
    expect(clipLengthSteps({ kind: 'note', lengthSteps: 15.6 } as unknown as ClipRecord)).toBe(16);
  });
});

describe('audioRec is TRANSIENT — a duplicate is never born recording', () => {
  it('is in the transient field list', () => {
    expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS).toContain('audioRec');
  });

  it('sits beside the other three record surfaces, which stay SEPARATE fields', () => {
    // Three record surfaces that look alike and are not: the KEYS note
    // recorder, the arranger launch-log, the per-lane automation arm — and now
    // the audio recorder. Folding any two together is how one arm silently
    // clears another's state.
    for (const f of ['noteRec', 'recording', 'automation', 'audioRec']) {
      expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS, f).toContain(f);
    }
  });
});

// THE ARM PROJECTION — the half `persistence.test.ts` structurally cannot see.
//
// The loader's test iterates CLIP_PLAYER_ARM_DATA_FIELDS, so it proves every
// field the constant NAMES is stripped and can never prove the constant names
// the right fields. That is this block's job, and it is a fixed enumeration on
// purpose: adding a `data` key without classifying it is a type error (the
// kinds record is `satisfies Record<string, 'arm' | 'live'>` and the field type
// is `keyof` it), and MIS-classifying one goes red right here.
describe('the ARM subset is DERIVED from the transient list, not restated beside it', () => {
  it('is a STRICT subset — every arm field is also a transient field', () => {
    expect(CLIP_PLAYER_ARM_DATA_FIELDS.length).toBeGreaterThan(0);
    expect(CLIP_PLAYER_ARM_DATA_FIELDS.length).toBeLessThan(
      CLIP_PLAYER_TRANSIENT_DATA_FIELDS.length,
    );
    for (const f of CLIP_PLAYER_ARM_DATA_FIELDS) {
      expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS, f).toContain(f);
    }
  });

  it('names only record-arm latches and pending recording requests', () => {
    // ⚠ EXACT, not `toContain`. A save/load scrub is a DELETE: a `live` field
    // that drifted into this set would start being erased from every saved
    // patch, which is the same class of silent damage in the other direction.
    // `autoAssign` is the near miss — it carries recorderId-shaped claims and is
    // NOT an arm: a player expects their module→lane assignments back after a
    // reload.
    //
    // ⚠ `recArm` (the per-lane AUDIO record toggle) joined on 2026-09-04 and
    // belongs here: a duplicate born toggled-on would start recording the
    // instant the transport rolled, and a patch saved mid-arm must not reload
    // armed. Its sibling `recMode` is deliberately NOT an arm — it is a SETTING
    // (CLIP vs ENDLESS), it survives save and duplicate on purpose, and a mode
    // cannot start a recording on its own.
    expect([...CLIP_PLAYER_ARM_DATA_FIELDS].sort()).toEqual(
      ['audioRec', 'automation', 'noteRec', 'recArm', 'recRequest', 'recording', 'songRec'].sort(),
    );
  });

  it('⚠ recMode is CONTENT, not an arm — a CLIP/ENDLESS setting survives save and duplicate', () => {
    // The other half of the classification, pinned from the outside: if
    // `recMode` ever drifts into the arm set it starts being deleted from every
    // saved patch, and a player loses a per-lane setting on every reload.
    expect(CLIP_PLAYER_ARM_DATA_FIELDS as readonly string[]).not.toContain('recMode');
    expect(CLIP_PLAYER_TRANSIENT_DATA_FIELDS as readonly string[]).not.toContain('recMode');
    const d: Record<string, unknown> = {
      recMode: ['endless', 'single', 'single', 'single', 'single', 'single', 'single', 'single'],
      recArm: { '0': true },
    };
    scrubClipPlayerTransientData(d);
    expect(d.recArm, 'the toggle is scrubbed from a duplicate').toBeUndefined();
    expect(d.recMode, 'the mode survives — it is a setting, not an arm').toEqual([
      'endless', 'single', 'single', 'single', 'single', 'single', 'single', 'single',
    ]);
  });

  it('the LIVE fields are absent from it — the save path still carries them', () => {
    for (const f of ['playing', 'queued', 'queuedImmediate', 'autoAssign', 'resetNonce', 'sceneLaunch']) {
      expect(CLIP_PLAYER_ARM_DATA_FIELDS as readonly string[], f).not.toContain(f);
    }
  });
});

describe('audio layers owned by note clips', () => {
  const take = () => coerceClipRecord(audioClipFixture()) as AudioClipRecord;
  it('reads an attached layer without changing the source notes, and retains legacy takes', () => {
    const notes = defaultNoteClip();
    const d: ClipPlayerData = { clips: { '0': notes, '1': take() }, audio: { '0': take() } };
    expect(readClip(d, 0)).toEqual(notes);
    expect(readClipAudio(d, 0)).toEqual(take());
    expect(readClipAudio(d, 1)).toEqual(take());
    expect(readClipAudio({ audio: d.audio }, 0)).toBeNull();
    expect(readClipAudio({ clips: d.clips, audio: { '0': { kind: 'audio' } } }, 0)).toBeNull();
  });
  it('uses Notes while capturing and finishing, but leaves other clips’ source choices alone', () => {
    const d: ClipPlayerData = { clips: { '0': defaultNoteClip(), '1': defaultNoteClip() }, audio: { '0': take(), '1': take() } };
    expect(clipPlaybackIsRecorded(d, 0)).toBe(true);
    d.recArm = { '0': true }; d.recRequest = { '0': { slot: 0, recorderId: 1 } };
    expect(clipPlaybackIsRecorded(d, 0)).toBe(false);
    expect(clipPlaybackIsRecorded(d, 1)).toBe(true);
    d.recArm['0'] = false;
    d.audioRec = { '0': { lane: 0, slot: 0, mode: 'endless', phase: 'stopping', startFrame: 0, stopFrame: 96000, unitFrames: 96000, recorderId: 1 } };
    expect(clipPlaybackIsRecorded(d, 0)).toBe(false);
    d.audioRec['0'] = null;
    expect(clipPlaybackIsRecorded(d, 0)).toBe(true);
    d.audio!['0']!.live = true;
    expect(clipPlaybackIsRecorded(d, 0)).toBe(false);
  });
  it('scene copy carries independent plain audio layers and clears absent destination layers', () => {
    const d: ClipPlayerData = { clips: { '0': defaultNoteClip() }, audio: { '0': take() } };
    const audios = readSceneAudios(d, 0);
    const plan = sceneWritePlan(3, readScene(d, 0), undefined, audios);
    expect(plan[0]!.audio).toEqual(take());
    expect(plan[1]!.audio).toBeNull();
    audios[0]!.live = true;
    expect(plan[0]!.audio?.live).not.toBe(true);
    expect(d.audio!['0']!.live).not.toBe(true);
  });
});
