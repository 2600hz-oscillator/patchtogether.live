// VIDEO LOOKS through the REAL clipplayer engine tick — the launch path of the
// purple column. Drives the factory against the fake AudioContext + the live
// graph store (same harness as clipplayer-scene-repeats.test.ts) and asserts
// WHEN a queued look is applied to the live modules:
//   - right away when there is no bar to wait for (transport stopped, nothing
//     playing, QNT off) or NOW was held;
//   - otherwise at the next wrap of the longest playing clip — the same moment
//     a queued clip launches — and NOT before it;
//   - a whole-scene launch changes clips and look together;
//   - a scene with no look leaves the picture alone;
//   - a repeat auto-advance carries the next scene's look, on its boundary;
//   - ARRANGEMENT playback brings each scene's look on as it moves into that
//     scene, in the same tick as the lane switch and after its audio is
//     scheduled (the bottom half of this file).
//
// "Applied" is read off the live module's knob, never off the queue fields
// alone: a look that is marked on while the module still holds the old value
// is the failure this file exists to catch.
//
// Timing: TIMELORDE 120 bpm, stepDiv 2 (4 steps/beat) → step = 0.125 s. A
// 16-step clip loops every 2.0 s; started at ~0.01 it wraps at ~2.01.

import { describe, it, expect, beforeEach, vi } from 'vitest';

const hoisted = vi.hoisted(() => ({ tick: null as null | (() => void) }));
vi.mock('$lib/audio/scheduler-clock', () => ({
  SCHEDULER_TICK_MS: 25,
  getSchedulerClock: () => ({
    subscribe: (fn: () => void) => {
      hoisted.tick = fn;
      return () => {
        hoisted.tick = null;
      };
    },
    usingWorker: false,
    dispose: () => {},
  }),
}));

import { patch as livePatch } from '$lib/graph/store';

// ---- Minimal fake AudioContext (same shape as clipplayer.test.ts) ----
interface SchedEvent {
  value: number;
  time: number;
}
class FakeParam {
  value = 0;
  events: SchedEvent[] = [];
  setValueAtTime(value: number, time: number) {
    this.events.push({ value, time });
    this.value = value;
    return this;
  }
  cancelScheduledValues(fromTime: number) {
    this.events = this.events.filter((e) => e.time < fromTime);
    return this;
  }
}
class FakeConstantSource {
  offset = new FakeParam();
  start() {}
  stop() {}
  connect(target?: unknown, _output?: number, input?: number) {
    const t = target as { _inputs?: Record<number, FakeConstantSource> } | undefined;
    if (t && t._inputs && typeof input === 'number') t._inputs[input] = this;
  }
  disconnect() {}
}
class FakeGain {
  gain = new FakeParam();
  injected: Float32Array | null = null;
  _inputs: Record<number, FakeConstantSource> = {};
  connect(node: unknown) {
    if (node instanceof FakeAnalyser) node._source = this;
  }
  disconnect() {}
}
class FakeAnalyser {
  fftSize = 2048;
  _source: FakeGain | null = null;
  connect() {}
  disconnect() {}
  getFloatTimeDomainData(out: Float32Array) {
    const buf = this._source?.injected;
    if (buf) out.set(buf.subarray(0, out.length));
    else out.fill(0);
  }
}
class FakeAudioContext {
  currentTime = 0;
  sampleRate = 48000;
  createConstantSource() {
    return new FakeConstantSource() as unknown as ConstantSourceNode;
  }
  createGain() {
    return new FakeGain() as unknown as GainNode;
  }
  createAnalyser() {
    return new FakeAnalyser() as unknown as AnalyserNode;
  }
  createChannelMerger() {
    return new FakeGain() as unknown as ChannelMergerNode;
  }
}

import { clipplayerDef } from './clipplayer';
import { clipIndex, type ClipPlayerData, type NoteClipRecord } from './clip-types';
import { applySceneLaunchWrite } from './clip-scene-repeats';
import { applyVideoLaunchWrite, readVideoApplied, readVideoPlaying, readVideoQueued } from './clip-video';
import { COLUMN_BASELINE_Y } from '$lib/graph/channel-columns';
import { saveVideoLook, VIDEO_LOOK_RECALL_ORIGIN } from '$lib/graph/video-looks-store';
import { ydoc } from '$lib/graph/store';
import type { ArrangeEvent } from './clip-arrange';
import { __test_resetClipUndo } from '$lib/control/clip-undo';

const NODE_ID = 'cp1';
const FX = 'fx1';

function clearPatch() {
  for (const k of Object.keys(livePatch.nodes)) delete livePatch.nodes[k];
  for (const k of Object.keys(livePatch.edges)) delete livePatch.edges[k];
}
function noteClip(lengthSteps = 4, midi = 60): NoteClipRecord {
  return {
    kind: 'note',
    steps: [{ step: 0, midi, velocity: 127, lengthSteps: 1 }],
    lengthSteps,
    root: 48,
    loop: true,
  };
}
function seed(
  data: Record<string, unknown>,
  opts: { params?: Record<string, number>; running?: number } = {},
) {
  clearPatch();
  livePatch.nodes[NODE_ID] = {
    id: NODE_ID,
    type: 'clipplayer',
    domain: 'audio',
    position: { x: 0, y: 0 },
    params: { stepDiv: 2, quantize: 1, octave: 0, gateLength: 0.9, snh: 1, ...(opts.params ?? {}) },
    data,
  } as never;
  livePatch.nodes['tl'] = {
    id: 'tl', type: 'timelorde', domain: 'audio', position: { x: 0, y: 0 },
    params: { running: opts.running ?? 1, bpm: 120 }, data: {},
  } as never;
  // One video module inside the purple area: the thing a look changes.
  livePatch.nodes[FX] = {
    id: FX, type: 'backdraft', domain: 'video', position: { x: 100, y: COLUMN_BASELINE_Y + 100 },
    params: { feedback: 0 }, data: {},
  } as never;
}
function liveData(): ClipPlayerData {
  return livePatch.nodes[NODE_ID]!.data as ClipPlayerData;
}
/** The knob the looks differ in — what "the picture changed" means here. */
function knob(): number {
  return livePatch.nodes[FX]!.params.feedback as number;
}
function setKnob(v: number): void {
  livePatch.nodes[FX]!.params.feedback = v;
}
/** Save a look on `slot` with the knob at `value`. */
function saveLook(slot: number, value: number): void {
  setKnob(value);
  expect(saveVideoLook(NODE_ID, slot)).toEqual({ modules: 1 });
}
function playing(): (number | null)[] {
  return (liveData().playing ?? []) as (number | null)[];
}
async function build(ctx: FakeAudioContext) {
  return clipplayerDef.factory(
    ctx as unknown as AudioContext,
    { id: NODE_ID, type: 'clipplayer', params: livePatch.nodes[NODE_ID]!.params } as never,
  );
}
function run(ctx: FakeAudioContext, fromS: number, toS: number, tickMs = 0.025) {
  for (let t = fromS; t < toS; t += tickMs) {
    ctx.currentTime = t;
    hoisted.tick!();
  }
}

/** Two looks: slot 0 → knob 0.2, slot 1 → knob 0.8. Leaves look 1 on. */
function saveTwoLooks(): void {
  saveLook(0, 0.2);
  saveLook(1, 0.8);
  expect(readVideoPlaying(liveData())).toBe(1);
}

beforeEach(() => {
  hoisted.tick = null;
  __test_resetClipUndo();
  clearPatch();
});

describe('a queued look with no bar to wait for is applied right away', () => {
  it('transport STOPPED: the next tick applies it to the live module', async () => {
    seed({ clips: {} }, { running: 0 });
    const ctx = new FakeAudioContext();
    await build(ctx);
    run(ctx, 0, 0.06);
    saveTwoLooks();
    expect(knob()).toBe(0.8);

    applyVideoLaunchWrite(liveData(), 0, false);
    expect(knob(), 'queueing alone changes nothing').toBe(0.8);
    run(ctx, 0.06, 0.1);
    expect(knob(), 'the module holds look 0').toBe(0.2);
    expect(readVideoPlaying(liveData())).toBe(0);
    expect(readVideoQueued(liveData())).toBeNull();
    expect(readVideoApplied(liveData())).toEqual({ slot: 0, n: 1 });
  });

  it('transport running but NOTHING playing: immediate (start the picture now)', async () => {
    seed({ clips: {} });
    const ctx = new FakeAudioContext();
    await build(ctx);
    run(ctx, 0, 0.06);
    saveTwoLooks();
    applyVideoLaunchWrite(liveData(), 0, false);
    run(ctx, 0.06, 0.1);
    expect(knob()).toBe(0.2);
  });

  it('QNT off: immediate even while a clip plays', async () => {
    seed({ clips: { [clipIndex(0, 0)]: noteClip(16) }, queued: [0, null, null, null, null, null, null, null] }, { params: { quantize: 0 } });
    const ctx = new FakeAudioContext();
    await build(ctx);
    run(ctx, 0, 0.3);
    expect(playing()[0]).toBe(0);
    saveTwoLooks();
    applyVideoLaunchWrite(liveData(), 0, false);
    run(ctx, 0.3, 0.36);
    expect(knob()).toBe(0.2);
  });

  it('NOW: immediate even with QNT on and a clip playing', async () => {
    seed({ clips: { [clipIndex(0, 0)]: noteClip(16) }, queued: [0, null, null, null, null, null, null, null] });
    const ctx = new FakeAudioContext();
    await build(ctx);
    run(ctx, 0, 0.3);
    saveTwoLooks();
    applyVideoLaunchWrite(liveData(), 0, true);
    run(ctx, 0.3, 0.36);
    expect(knob()).toBe(0.2);
    expect(liveData().videoQueuedImmediate).toBe(false);
  });
});

describe('with QNT on and a clip playing, a look waits for the bar line', () => {
  async function playingLongClip() {
    // LONG clip on lane 0 slot 0 (16 steps = 2.0 s, wraps at ~2.01); a second
    // clip on slot 1 for the scene tests.
    seed({
      clips: { [clipIndex(0, 0)]: noteClip(16), [clipIndex(1, 0)]: noteClip(16, 48) },
      queued: [0, null, null, null, null, null, null, null],
    });
    const ctx = new FakeAudioContext();
    const handle = await build(ctx);
    run(ctx, 0, 0.3);
    expect(playing()[0]).toBe(0);
    saveTwoLooks();
    return { ctx, handle };
  }

  it('a click on a purple cell: not applied before the long clip wraps, applied right after', async () => {
    const { ctx } = await playingLongClip();
    applyVideoLaunchWrite(liveData(), 0, false);
    run(ctx, 0.3, 1.99);
    expect(knob(), 'still the old look just before the bar line').toBe(0.8);
    expect(readVideoQueued(liveData()), 'still waiting').toBe(0);
    expect(readVideoPlaying(liveData())).toBe(1);
    run(ctx, 1.99, 2.08);
    expect(knob(), 'look 0 came on at the bar line').toBe(0.2);
    expect(readVideoPlaying(liveData())).toBe(0);
    expect(readVideoQueued(liveData())).toBeNull();
    // …and it is applied ONCE: nothing re-applies it on later bars.
    setKnob(0.5);
    run(ctx, 2.08, 4.3);
    expect(knob(), 'a tweak made after the launch is left alone').toBe(0.5);
    expect(readVideoApplied(liveData())?.n).toBe(1);
  });

  it('changing your mind before the bar line: the last cell clicked is the one that comes on', async () => {
    const { ctx } = await playingLongClip();
    saveLook(2, 0.6); // a third look; it is on now
    applyVideoLaunchWrite(liveData(), 0, false);
    run(ctx, 0.3, 1.0);
    applyVideoLaunchWrite(liveData(), 1, false);
    run(ctx, 1.0, 1.99);
    expect(knob()).toBe(0.6);
    run(ctx, 1.99, 2.08);
    expect(knob()).toBe(0.8);
    expect(readVideoPlaying(liveData())).toBe(1);
  });

  it('a WHOLE-SCENE launch changes the clip and the look together, on the same bar line', async () => {
    const { ctx, handle } = await playingLongClip();
    // look 1 is on; go back to look 0 first so the scene launch has a change to make
    applyVideoLaunchWrite(liveData(), 0, true);
    run(ctx, 0.3, 0.36);
    expect(knob()).toBe(0.2);

    applySceneLaunchWrite(liveData(), 1, false); // scene 1 = clip on lane 0 + look 1
    run(ctx, 0.36, 1.7);
    expect(handle.read!('activeLane:0'), 'the clip has not switched yet').toBe(0);
    expect(knob(), 'neither has the look').toBe(0.2);
    run(ctx, 1.7, 1.99);
    expect(knob(), 'the look does not come on early with the scheduling lookahead').toBe(0.2);
    run(ctx, 1.99, 2.08);
    expect(handle.read!('activeLane:0'), 'the clip switched').toBe(1);
    expect(knob(), 'and the look came on with it').toBe(0.8);
    expect(readVideoPlaying(liveData())).toBe(1);
  });

  it('a scene with NO look leaves the picture alone', async () => {
    const { ctx, handle } = await playingLongClip();
    // Scene 3 has a clip and no look.
    liveData().clips![String(clipIndex(3, 0))] = noteClip(16, 52);
    setKnob(0.33); // a hand tweak on top of look 1
    applySceneLaunchWrite(liveData(), 3, false);
    expect(readVideoQueued(liveData())).toBeNull();
    run(ctx, 0.3, 2.3);
    expect(handle.read!('activeLane:0')).toBe(3);
    expect(knob(), 'the picture was not touched').toBe(0.33);
    expect(readVideoPlaying(liveData()), 'look 1 is still the one that is on').toBe(1);
  });
});

describe('the repeat auto-advance carries the next scene\'s look', () => {
  it('after N passes the next scene launches and its look comes on at that boundary, not before', async () => {
    // Scene 0 = a 4-step clip (0.5 s a pass), ×2 → advances at ~1.01 into scene
    // 1, which holds a clip and a look.
    seed({
      clips: { [clipIndex(0, 0)]: noteClip(4), [clipIndex(1, 0)]: noteClip(4, 48) },
      sceneRepeats: { '0': 2 },
    });
    const ctx = new FakeAudioContext();
    const handle = await build(ctx);
    run(ctx, 0, 0.06);
    saveLook(1, 0.8);
    saveLook(0, 0.2); // look 0 is on, the knob reads 0.2
    applySceneLaunchWrite(liveData(), 0, false); // nothing playing → immediate
    run(ctx, 0.06, 0.6);
    expect(playing()[0]).toBe(0);
    expect(knob()).toBe(0.2);
    run(ctx, 0.6, 0.99);
    expect(knob(), 'not before the section boundary').toBe(0.2);
    run(ctx, 0.99, 1.2);
    expect(handle.read!('activeLane:0'), 'scene 1 is playing').toBe(1);
    expect(knob(), 'and its look is on').toBe(0.8);
    expect(readVideoPlaying(liveData())).toBe(1);
  });
});

// ─────────────────────────── ARRANGEMENT PLAYBACK ───────────────────────────
//
// The Arrange tab plays a recorded log of clip launches. When playback moves
// into another scene, that scene's look comes on (owner, 2026-12-20: "do the
// approved follow-ups", question 12 of the video scene clips design). The log
// holds no scenes, so the engine reads the scene off what the arrangement is
// playing (`arrangeSceneOf`): the row most of its playing lanes come from.
//
// Timing here: 120 bpm → one beat = 0.5 s. Events at beat 0 / 4 / 8 land at
// t ≈ 0 / 2 / 4 s after the transport starts.

/** One launch of the log. */
const ev = (beat: number, lane: number, slot: number | 'stop'): ArrangeEvent => ({ beat, lane, slot });

function setRunning(on: boolean): void {
  livePatch.nodes['tl']!.params.running = on ? 1 : 0;
}

/** Tick by tick, and what each tick left behind. */
interface TickSample {
  t: number;
  lane0: number;
  knob: number;
  /** The scene whose look is on. */
  look: number | null;
}
function sample(ctx: FakeAudioContext, handle: { read?: (k: string) => unknown }, fromS: number, toS: number): TickSample[] {
  const out: TickSample[] = [];
  for (let t = fromS; t < toS; t += 0.025) {
    ctx.currentTime = t;
    hoisted.tick!();
    out.push({ t, lane0: handle.read!('activeLane:0') as number, knob: knob(), look: readVideoPlaying(liveData()) });
  }
  return out;
}
/** The first tick at which lane 0 plays `slot`. */
function firstTickOn(samples: TickSample[], slot: number, after = -1): number {
  const i = samples.findIndex((s, k) => k > after && s.lane0 === slot);
  expect(i, `lane 0 reached slot ${slot}`).toBeGreaterThan(0);
  return i;
}

/** Three scenes on two lanes: scene 1 (slot 0) and scene 2 (slot 1) have looks
 *  (knob 0.2 and 0.8), scene 3 (slot 2) has clips and NO look. The log: scene 1
 *  at beat 0, scene 2 at beat 4, scene 3 at beat 8, loop at beat 12. The
 *  transport starts STOPPED, so the looks are saved before anything plays, and
 *  the knob is left at 0.5, a hand tweak that is in no look. */
async function threeSceneArrangement(opts: { loop?: boolean } = {}) {
  seed(
    {
      // clipIndex(slot, lane)
      clips: {
        [clipIndex(0, 0)]: noteClip(16),
        [clipIndex(0, 1)]: noteClip(16, 48),
        [clipIndex(1, 0)]: noteClip(16, 50),
        [clipIndex(1, 1)]: noteClip(16, 53),
        [clipIndex(2, 0)]: noteClip(16, 55),
      },
      clipMode: 'arrangement',
      arrangement: {
        events: [ev(0, 0, 0), ev(0, 1, 0), ev(4, 0, 1), ev(4, 1, 1), ev(8, 0, 2), ev(8, 1, 'stop')],
        lengthBeats: 12,
        loop: opts.loop !== false,
      },
    },
    { running: 0 },
  );
  const ctx = new FakeAudioContext();
  const handle = await build(ctx);
  run(ctx, 0, 0.06);
  saveLook(0, 0.2);
  saveLook(1, 0.8);
  setKnob(0.5);
  return { ctx, handle };
}

describe('arrangement playback brings each scene\'s look on as it moves into that scene', () => {
  it('scene 1, scene 2, a scene with no look, and round the loop: each look in the SAME tick as its lane switch', async () => {
    const { ctx, handle } = await threeSceneArrangement();
    setRunning(true);
    const s = sample(ctx, handle, 0.06, 6.6);

    // Scene 1 starts on the first tick: its look replaces the hand tweak.
    const i0 = firstTickOn(s, 0);
    expect(s[i0]!.knob, 'scene 1\'s look is on in the tick its lanes start').toBe(0.2);
    expect(handle.read!('arrangeScene'), 'the engine says it is in scene 1').toBe(0);

    // Scene 2 at beat 4 (~2.06 s). Not a tick early, not a tick late.
    const i1 = firstTickOn(s, 1);
    expect(s[i1 - 1]!.knob, 'one tick before the switch: still scene 1\'s look').toBe(0.2);
    expect(s[i1]!.knob, 'the tick lane 0 switches to scene 2: scene 2\'s look').toBe(0.8);
    expect(s[i1]!.t).toBeGreaterThan(2.0);
    expect(s[i1]!.t).toBeLessThan(2.1);

    // Scene 3 at beat 8 has no look: the picture stays as it is.
    const i2 = firstTickOn(s, 2);
    expect(s[i2]!.t).toBeGreaterThan(4.0);
    for (let k = i2; k < s.length && s[k]!.lane0 === 2; k++) {
      expect(s[k]!.knob, `t=${s[k]!.t.toFixed(3)}: a scene with no look leaves scene 2\'s look on`).toBe(0.8);
      expect(s[k]!.look, 'and scene 2\'s look is still the one that is on').toBe(1);
    }

    // Round the loop (beat 12, ~6.06 s): back into scene 1, and its look.
    const iWrap = firstTickOn(s, 0, i2);
    expect(s[iWrap]!.t).toBeGreaterThan(6.0);
    expect(s[iWrap - 1]!.knob).toBe(0.8);
    expect(s[iWrap]!.knob, 'the loop comes round to scene 1: its look, in the same tick').toBe(0.2);
    expect(readVideoPlaying(liveData())).toBe(0);
  });

  it('the scene\'s first step is already scheduled when the look is written (the look never holds up the audio)', async () => {
    const { ctx, handle } = await threeSceneArrangement();
    const gate = (handle.outputs.get('gate1')!.node as unknown as FakeConstantSource).offset;
    const seen: { at: number; lane0: number; gateAhead: boolean }[] = [];
    const onTx = (tr: { origin: unknown }) => {
      if (tr.origin !== VIDEO_LOOK_RECALL_ORIGIN) return;
      const now = ctx.currentTime;
      seen.push({
        at: now,
        lane0: handle.read!('activeLane:0') as number,
        // setLaneActive starts the new clip 10 ms ahead; its first step opens
        // the gate there. It must be on the param before the look is written.
        gateAhead: gate.events.some((e) => e.value > 0 && Math.abs(e.time - (now + 0.01)) < 1e-9),
      });
    };
    ydoc.on('afterTransaction', onTx);
    try {
      setRunning(true);
      run(ctx, 0.06, 4.5);
    } finally {
      ydoc.off('afterTransaction', onTx);
    }
    expect(seen.map((x) => x.lane0), 'two recalls: scene 1, then scene 2 (scene 3 has no look)').toEqual([0, 1]);
    for (const x of seen) {
      expect(x.gateAhead, `t=${x.at.toFixed(3)}: the new scene's first gate was scheduled before the look`).toBe(true);
    }
  });

  it('a look tweaked by hand stays while the arrangement stays in its scene, even round the loop', async () => {
    // One scene, looping every bar: the loop re-launches the same clips.
    seed(
      {
        clips: { [clipIndex(0, 0)]: noteClip(16) },
        clipMode: 'arrangement',
        arrangement: { events: [ev(0, 0, 0)], lengthBeats: 4, loop: true },
      },
      { running: 0 },
    );
    const ctx = new FakeAudioContext();
    const handle = await build(ctx);
    run(ctx, 0, 0.06);
    saveLook(0, 0.2);
    setKnob(0.5);
    setRunning(true);
    run(ctx, 0.06, 0.3);
    expect(knob(), 'the scene\'s look came on').toBe(0.2);
    setKnob(0.45);
    run(ctx, 0.3, 6.3); // three passes of the loop
    expect(handle.read!('activeLane:0')).toBe(0);
    expect(knob(), 'the loop came round three times and left the tweak alone').toBe(0.45);
    expect(readVideoApplied(liveData())?.n, 'the look was applied once').toBe(1);
  });

  it('one block from another scene does not change the look; the scene changes when most of the lanes have', async () => {
    seed(
      {
        // clipIndex(slot, lane): scenes 1 and 2 on lanes 0..2.
        clips: {
          [clipIndex(0, 0)]: noteClip(16), [clipIndex(0, 1)]: noteClip(16), [clipIndex(0, 2)]: noteClip(16),
          [clipIndex(1, 0)]: noteClip(16), [clipIndex(1, 1)]: noteClip(16), [clipIndex(1, 2)]: noteClip(16),
        },
        clipMode: 'arrangement',
        arrangement: {
          // Scene 1 on three lanes; at beat 4 lane 0 alone moves to scene 2's
          // clip; at beat 8 the other two follow.
          events: [ev(0, 0, 0), ev(0, 1, 0), ev(0, 2, 0), ev(4, 0, 1), ev(8, 1, 1), ev(8, 2, 1)],
          lengthBeats: 12,
          loop: false,
        },
      },
      { running: 0 },
    );
    const ctx = new FakeAudioContext();
    const handle = await build(ctx);
    run(ctx, 0, 0.06);
    saveLook(0, 0.2);
    saveLook(1, 0.8);
    setRunning(true);
    run(ctx, 0.06, 0.3);
    expect(knob()).toBe(0.2);
    run(ctx, 0.3, 3.0);
    expect(handle.read!('activeLane:0'), 'lane 0 plays scene 2\'s clip').toBe(1);
    expect(knob(), 'one lane of three is not a scene change').toBe(0.2);
    run(ctx, 3.0, 4.3);
    expect(handle.read!('activeLane:2')).toBe(1);
    expect(knob(), 'all three lanes on scene 2: its look').toBe(0.8);
  });

  it('a lane the arrangement has not started yet has no say', async () => {
    // Lanes 3, 4 and 5 play scene 2's clips from the launcher; then the
    // arrangement takes over and starts scene 1 on lane 0 only.
    seed({
      // clipIndex(slot, lane): scene 1 on lane 0, scene 2 on lanes 3..5.
      clips: {
        [clipIndex(0, 0)]: noteClip(16),
        [clipIndex(1, 3)]: noteClip(16), [clipIndex(1, 4)]: noteClip(16), [clipIndex(1, 5)]: noteClip(16),
      },
      queued: [null, null, null, 1, 1, 1, null, null],
      arrangement: { events: [ev(1, 0, 0)], lengthBeats: 8, loop: false },
    });
    const ctx = new FakeAudioContext();
    const handle = await build(ctx);
    run(ctx, 0, 0.3);
    expect(handle.read!('activeLane:3'), 'a clip launched by hand plays').toBe(1);
    saveLook(0, 0.2);
    saveLook(1, 0.8);
    liveData().clipMode = 'arrangement';
    run(ctx, 0.3, 1.2);
    expect(handle.read!('activeLane:0'), 'the arrangement started lane 0').toBe(0);
    expect(handle.read!('activeLane:3'), 'lane 3 still plays what was on before').toBe(1);
    expect(knob(), 'scene 1\'s look, though three lanes still play scene 2').toBe(0.2);
  });

  it('a look picked by hand during playback stays until the arrangement moves to another scene', async () => {
    const { ctx } = await threeSceneArrangement();
    setRunning(true);
    run(ctx, 0.06, 0.5);
    expect(knob()).toBe(0.2);
    applyVideoLaunchWrite(liveData(), 1, false); // a click on scene 2's purple cell
    run(ctx, 0.5, 0.6);
    expect(knob(), 'the click brings scene 2\'s look on at once').toBe(0.8);
    run(ctx, 0.6, 1.9);
    expect(knob(), 'the arrangement is still in scene 1 and leaves it alone').toBe(0.8);
  });
});

describe('stopping and starting the arrangement', () => {
  it('stop: the picture stays; start: playback is from the top, so the first scene\'s look comes on again', async () => {
    const { ctx, handle } = await threeSceneArrangement({ loop: false });
    setRunning(true);
    run(ctx, 0.06, 2.5);
    expect(handle.read!('activeLane:0')).toBe(1);
    expect(knob(), 'scene 2\'s look').toBe(0.8);
    setKnob(0.6); // a hand tweak on top of it

    setRunning(false);
    run(ctx, 2.5, 4.5);
    expect(knob(), 'stopped: nothing moves the picture').toBe(0.6);
    expect(readVideoPlaying(liveData())).toBe(1);

    setRunning(true);
    const s = sample(ctx, handle, 4.5, 7.0);
    // The restart replays the log from beat 0. Lane 0 was on slot 1 and the
    // first event sends it to slot 0: scene 1's look comes on in that tick.
    const i0 = firstTickOn(s, 0);
    expect(s[i0]!.t, 'at the top, on the first tick').toBeLessThan(4.6);
    expect(s[i0]!.knob).toBe(0.2);
    const i1 = firstTickOn(s, 1, i0);
    expect(s[i1]!.knob, 'and scene 2 again at beat 4').toBe(0.8);
  });

  it('start from the top re-applies the first scene\'s look even when it is the one on (a tweak made while stopped is dropped)', async () => {
    seed(
      {
        clips: { [clipIndex(0, 0)]: noteClip(16) },
        clipMode: 'arrangement',
        arrangement: { events: [ev(0, 0, 0)], lengthBeats: 4, loop: true },
      },
      { running: 0 },
    );
    const ctx = new FakeAudioContext();
    await build(ctx);
    run(ctx, 0, 0.06);
    saveLook(0, 0.2);
    setRunning(true);
    run(ctx, 0.06, 1.0);
    setRunning(false);
    run(ctx, 1.0, 1.2);
    setKnob(0.45);
    setRunning(true);
    run(ctx, 1.2, 1.4);
    expect(knob(), 'played from the top, the arrangement shows its first look again').toBe(0.2);
  });
});

describe('a performance recorded with scene launches plays its looks back', () => {
  it('record scene 1, scene 2, a scene with no look; play the arrangement: the looks follow the scenes', async () => {
    seed({
      // clipIndex(slot, lane): lane 0 loops every bar (8 steps), lane 1
      // every two bars (16). Scene 3 (slot 2) is on lane 0 only.
      clips: {
        [clipIndex(0, 0)]: noteClip(8), [clipIndex(0, 1)]: noteClip(16, 48),
        [clipIndex(1, 0)]: noteClip(8, 50), [clipIndex(1, 1)]: noteClip(16, 53),
        [clipIndex(2, 0)]: noteClip(8, 55),
      },
    });
    const ctx = new FakeAudioContext();
    const handle = await build(ctx);
    run(ctx, 0, 0.06);
    saveLook(0, 0.2);
    saveLook(1, 0.8);
    // Record: arm, launch scene 1 (nothing plays → at once), scene 2 and
    // scene 3 on the bar line, as a person would on the launcher.
    liveData().recording = true;
    run(ctx, 0.06, 0.1);
    applySceneLaunchWrite(liveData(), 0, false);
    run(ctx, 0.1, 1.0);
    applySceneLaunchWrite(liveData(), 1, false);
    run(ctx, 1.0, 3.0);
    expect(handle.read!('activeLane:1')).toBe(1);
    applySceneLaunchWrite(liveData(), 2, false);
    run(ctx, 3.0, 5.0);
    expect(handle.read!('activeLane:0')).toBe(2);
    expect(handle.read!('activeLane:1'), 'scene 3 has no clip on lane 1: stopped').toBe(-1);
    liveData().recording = false;
    run(ctx, 5.0, 5.1);
    const events = (liveData().arrangement as { events: ArrangeEvent[] }).events;
    expect(events.length, 'the launches were recorded').toBeGreaterThanOrEqual(5);

    // Tweak, then play the take back.
    setKnob(0.5);
    liveData().clipMode = 'arrangement';
    const s = sample(ctx, handle, 5.1, 10.5);
    const i0 = firstTickOn(s, 0);
    expect(s[i0]!.knob, 'scene 1: its look').toBe(0.2);
    const i1 = firstTickOn(s, 1, i0);
    expect(s[i1 - 1]!.knob, 'not before scene 2 starts').toBe(0.2);
    const look2 = s.findIndex((x) => x.knob === 0.8);
    expect(look2, 'scene 2\'s look came on').toBeGreaterThanOrEqual(i1);
    const i2 = firstTickOn(s, 2, i1);
    expect(look2, 'and before scene 3').toBeLessThan(i2);
    for (let k = i2; k < s.length && s[k]!.lane0 === 2; k++) {
      expect(s[k]!.knob, 'scene 3 has no look: scene 2\'s stays').toBe(0.8);
    }
  });
});
