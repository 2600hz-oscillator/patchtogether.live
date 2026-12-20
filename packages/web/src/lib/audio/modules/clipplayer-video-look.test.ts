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
//   - a repeat auto-advance carries the next scene's look, on its boundary.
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
import { saveVideoLook } from '$lib/graph/video-looks-store';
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
