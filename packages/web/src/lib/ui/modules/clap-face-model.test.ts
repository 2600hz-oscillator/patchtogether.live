// THE PERMANENT NEGATIVE CONTROLS behind CLAP's hero graph.
//
// The headline leg: perturb SNAP and the voice's length must move 170 → 40 ms
// while TAIL still reads 150 at BOTH. That assertion is the difference between
// a picture of the voice and a relabelled knob.
//
// The rework added four controls to the picture (DECAY, BUILD, GATE, EARLY).
// Each has a leg here that moves ONLY the part of the picture it is named
// for, and the defaults are pinned to the first clap's numbers so the
// picture of an old rack is the picture it always had.

import { describe, expect, it } from 'vitest';

import {
  CLAP_VOICE_PARAM_IDS,
  clapBandwidthHz,
  clapBurstMs,
  clapGraph,
  clapQ,
  clapRoomLenMs,
  clapRoomOnsetMs,
  clapVoiceMs,
  clapVoiceParams,
  type ClapVoiceParams,
} from './clap-face-model';
import { clapDef } from '$lib/audio/modules/clap';

const DEFAULTS: ClapVoiceParams = clapVoiceParams(() => undefined);

function withParams(over: Partial<ClapVoiceParams>): (id: string) => number | undefined {
  const p = { ...DEFAULTS, ...over };
  return (id) => (p as unknown as Record<string, number>)[id];
}


describe('clap face model — the shipped defaults', () => {
  it('resolves the def defaults for an untouched node', () => {
    expect(DEFAULTS).toEqual({
      pulses: 3, spread: 10, tone: 1000, width: 0.5, tail: 150, snap: 0.5,
      burst_decay: 1, build: 0, room_gate: 0, room_early: 0,
    });
  });

  it('every id the model reads is a real clap param', () => {
    const ids = new Set(clapDef.params.map((p) => p.id));
    for (const id of CLAP_VOICE_PARAM_IDS) expect(ids.has(id), id).toBe(true);
    expect(Object.keys(DEFAULTS).sort()).toEqual([...CLAP_VOICE_PARAM_IDS].sort());
  });

  it('the defaults draw the first clap: 40 ms of hands, room at 20 ms, 170 ms in all', () => {
    expect(clapBurstMs(DEFAULTS)).toBeCloseTo(40, 6);
    expect(clapRoomOnsetMs(DEFAULTS)).toBeCloseTo(20, 6);
    expect(clapRoomLenMs(DEFAULTS)).toBeCloseTo(150, 6);
    expect(clapVoiceMs(DEFAULTS)).toBeCloseTo(170, 6);
  });
});

describe('clap face model — NEGATIVE CONTROLS', () => {
  // (a) THE HEADLINE. SNAP owns the voice's length; TAIL does not.

  it('SNAP 0 leaves only the room — the burst branch is gone', () => {
    expect(clapVoiceMs({ ...DEFAULTS, snap: 0 })).toBeCloseTo(170, 6);
  });

  it('SNAP 1 leaves only the hands — the voice is 40 ms while TAIL still reads 150', () => {
    const dry = { ...DEFAULTS, snap: 1 };
    expect(clapVoiceMs(dry)).toBeCloseTo(40, 6);
    expect(dry.tail).toBe(150);
  });

  // (b) THE BAND-PASS PAIR, in both directions at once.

  it('WIDTH moves Q and the bandwidth; TONE moves the bandwidth and NOT Q', () => {
    expect(clapQ({ ...DEFAULTS, width: 0 })).toBeGreaterThan(clapQ({ ...DEFAULTS, width: 1 }) * 5);
    expect(clapQ({ ...DEFAULTS, tone: 3000 })).toBe(clapQ(DEFAULTS));
    expect(clapBandwidthHz({ ...DEFAULTS, tone: 2000 })).toBeCloseTo(
      2 * clapBandwidthHz(DEFAULTS), 6,
    );
  });

  // (c) PULSES / SPREAD move the burst geometry while TAIL is untouched.

  it('SPREAD 10 → 25 stretches the whole burst train', () => {
    expect(clapBurstMs({ ...DEFAULTS, spread: 25 })).toBeCloseTo(100, 6);
    expect(clapRoomOnsetMs({ ...DEFAULTS, spread: 25 })).toBeCloseTo(50, 6);
  });
});

describe('clap face model — the hero graph', () => {
  it('the room fires at the LAST onset, not at the strike', () => {
    const g = clapGraph(DEFAULTS, 250);
    // Everything strictly before the room onset carries no room energy at all —
    // the silent pre-delay no control on the panel is named after.
    const onset = clapRoomOnsetMs(DEFAULTS) / 250;
    for (const p of g.points) {
      if (p.x < onset - 1e-9) expect(p.room, `room at x=${p.x}`).toBe(0);
    }
    expect(g.roomX).toBeCloseTo(onset, 6);
  });

  it('at SNAP 1 the room is gone from the picture entirely', () => {
    const g = clapGraph({ ...DEFAULTS, snap: 1 }, 250);
    expect(g.points.every((p) => p.room === 0)).toBe(true);
    expect(g.roomX).toBeNull();
  });

  it('the burst peaks at the strike and decays', () => {
    const g = clapGraph({ ...DEFAULTS, snap: 1 }, 250);
    expect(g.points[0]!.burst).toBeCloseTo(1, 6);
    expect(g.points[g.points.length - 1]!.burst).toBeLessThan(0.01);
  });
});

describe('clap face model — the controls the rework added to the picture', () => {
  /** The burst curve's height at `ms`, hands only (SNAP 1 ⇒ gain 1). */
  const burstAtMs = (over: Partial<ClapVoiceParams>, ms: number): number => {
    const g = clapGraph({ ...DEFAULTS, snap: 1, ...over }, 100, 1000);
    return g.points[Math.round(ms * 10)]!.burst;
  };
  /** The room curve's height at `ms`, room only (SNAP 0 ⇒ gain 1). */
  const roomAtMs = (over: Partial<ClapVoiceParams>, ms: number, windowMs = 1000): number => {
    const g = clapGraph({ ...DEFAULTS, snap: 0, ...over }, windowMs, 1000);
    return g.points[Math.round((ms / windowMs) * 1000)]!.room;
  };

  it('DECAY sets how far a hand has fallen when the next one lands', () => {
    // Just before the second hand (10 ms spacing): ×1 is −60 dB by then.
    expect(burstAtMs({ burst_decay: 1 }, 9.9)).toBeLessThan(0.002);
    expect(burstAtMs({ burst_decay: 4 }, 9.9)).toBeGreaterThan(0.15);
    expect(burstAtMs({ burst_decay: 0.25 }, 5)).toBeLessThan(1e-5);
    // …and it stretches the hands, and with them the dry voice. TAIL is not
    // touched.
    expect(clapBurstMs({ ...DEFAULTS, burst_decay: 2 })).toBeCloseTo(60, 6);
    expect(clapRoomLenMs({ ...DEFAULTS, burst_decay: 2 })).toBeCloseTo(150, 6);
  });

  it('BUILD sets the spike heights first to last and nothing about their timing', () => {
    // Three hands at 0 / 10 / 20 ms.
    expect(burstAtMs({ build: 0 }, 0)).toBeCloseTo(1, 6);
    expect(burstAtMs({ build: 0 }, 20)).toBeCloseTo(1, 6);
    expect(burstAtMs({ build: 1 }, 0)).toBeCloseTo(0.15, 6);
    expect(burstAtMs({ build: 1 }, 20)).toBeCloseTo(1, 6);
    expect(burstAtMs({ build: -1 }, 0)).toBeCloseTo(1, 6);
    expect(burstAtMs({ build: -1 }, 20)).toBeCloseTo(0.15, 6);
    expect(clapBurstMs({ ...DEFAULTS, build: 1 })).toBe(clapBurstMs(DEFAULTS));
    expect(clapRoomOnsetMs({ ...DEFAULTS, build: 1 })).toBe(clapRoomOnsetMs(DEFAULTS));
  });

  it('a quiet hand never pulls a louder ringing one down (the DSP rule)', () => {
    // BUILD −1 with a long DECAY: the first hand is still well above the
    // second hand's level when the second lands, so the curve must not drop.
    const before = burstAtMs({ build: -1, burst_decay: 4 }, 9.9);
    const after = burstAtMs({ build: -1, burst_decay: 4 }, 10);
    expect(after).toBeGreaterThanOrEqual(before * 0.95);
  });

  it('GATE holds the room up, then shuts it before TAIL is over', () => {
    const tail = { tail: 400 };
    // Halfway through the tail (room starts at 20 ms).
    expect(roomAtMs({ ...tail, room_gate: 1 }, 220)).toBeGreaterThan(
      roomAtMs({ ...tail, room_gate: 0 }, 220) * 10,
    );
    // Near the end the gated room is far below the natural one.
    expect(roomAtMs({ ...tail, room_gate: 1 }, 400)).toBeLessThan(
      roomAtMs({ ...tail, room_gate: 0 }, 400) * 0.01,
    );
    // So the gated room is shorter, and the voice with it.
    const natural = clapRoomLenMs({ ...DEFAULTS, ...tail, room_gate: 0 });
    const gated = clapRoomLenMs({ ...DEFAULTS, ...tail, room_gate: 1 });
    expect(natural).toBeCloseTo(400, 6);
    expect(gated).toBeGreaterThan(0.7 * 400);
    expect(gated).toBeLessThan(0.85 * 400);
    expect(clapVoiceMs({ ...DEFAULTS, ...tail, room_gate: 1 })).toBeLessThan(
      clapVoiceMs({ ...DEFAULTS, ...tail, room_gate: 0 }),
    );
  });

  it('EARLY moves where the room starts, from the last hand back to the first', () => {
    expect(clapRoomOnsetMs({ ...DEFAULTS, room_early: 0 })).toBeCloseTo(20, 6);
    expect(clapRoomOnsetMs({ ...DEFAULTS, room_early: 0.5 })).toBeCloseTo(10, 6);
    expect(clapRoomOnsetMs({ ...DEFAULTS, room_early: 1 })).toBeCloseTo(0, 6);
    expect(roomAtMs({ room_early: 0 }, 10)).toBe(0);
    expect(roomAtMs({ room_early: 1 }, 10)).toBeGreaterThan(0.5);
    // The marker follows it.
    expect(clapGraph({ ...DEFAULTS, room_early: 1 }, 250).roomX).toBeCloseTo(0, 6);
    // It moves the start and leaves the hands alone.
    expect(clapBurstMs({ ...DEFAULTS, room_early: 1 })).toBe(clapBurstMs(DEFAULTS));
  });
});
