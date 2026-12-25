// NOTE VELOCITY in the voices (owner ruling 2026-12-23: velocity sets each
// note's loudness in the voice, fixed when the note starts). Pins the law in
// lib/note-velocity.ts and that tidyVco and treeohvox both follow it:
//   - nothing patched is BYTE-EXACT today's render (gain exactly 1),
//   - velocity 100 (the clip player's default) is today's level,
//   - a softer note is quieter in proportion,
//   - a ringing note keeps its velocity when the CV moves on.

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { NOTE_VEL_UNITY, noteVelocityGain } from './lib/note-velocity';
import {
  TIDY_VCO_DEFAULTS,
  makeTidyVcoState,
  renderTidyVco,
  type TidyVcoBus,
} from './lib/tidy-vco-dsp';

const SR = 48000;
const BLOCK = 128;

function rms(buf: Float32Array, s0: number, s1: number): number {
  let s = 0;
  for (let i = s0; i < s1; i++) s += (buf[i] ?? 0) ** 2;
  return Math.sqrt(s / Math.max(1, s1 - s0));
}

describe('noteVelocityGain', () => {
  it('is exactly 1 with nothing patched and at velocity 100, and scales linearly', () => {
    expect(noteVelocityGain(undefined)).toBe(1);
    expect(noteVelocityGain(Number.NaN)).toBe(1);
    expect(noteVelocityGain(NOTE_VEL_UNITY)).toBe(1);
    expect(noteVelocityGain(Math.fround(NOTE_VEL_UNITY))).toBe(1); // as a float32 CV
    expect(noteVelocityGain(99 / 127)).toBeLessThan(1);
    expect(noteVelocityGain(101 / 127)).toBeGreaterThan(1);
    expect(noteVelocityGain(0)).toBe(0);
    expect(noteVelocityGain(1)).toBeCloseTo(127 / 100, 12);
    expect(noteVelocityGain(2)).toBeCloseTo(127 / 100, 12); // clamped
    expect(noteVelocityGain(-1)).toBe(0);
    expect(noteVelocityGain(50 / 127)).toBeCloseTo(0.5, 12);
  });
});

// ── tidyVco: the poly bus, one lane, block-rate gate and velocity ──

/** One poly lane at C4, rendered block by block; `velAt(block)` is the
 *  velocity CV for that block (undefined = nothing patched). */
function tidy(velAt: (block: number) => number | undefined, blocks = 120, gateBlocks = 80): Float32Array {
  const p = { ...TIDY_VCO_DEFAULTS, sus: 1, atk: 0.001, rel: 0.05 };
  const st = makeTidyVcoState();
  const l = new Float32Array(blocks * BLOCK);
  const r = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    const poly = new Float32Array(10);
    poly[1] = b < gateBlocks ? 1 : 0;
    const bus: TidyVcoBus = { poly, monoPitch: 0, monoGate: 0, resCv: 0, driveCv: 0 };
    const v = velAt(b);
    if (v !== undefined) bus.vel = v;
    renderTidyVco(p, bus, l, r, b * BLOCK, (b + 1) * BLOCK, SR, st);
  }
  return l;
}

describe('tidyVco velocity', () => {
  it('nothing patched and velocity 100 are byte-exact the same render', () => {
    const none = tidy(() => undefined);
    const unity = tidy(() => NOTE_VEL_UNITY);
    expect(rms(none, 2000, 9000)).toBeGreaterThan(0.01);
    expect(Buffer.from(unity.buffer).equals(Buffer.from(none.buffer))).toBe(true);
  });

  it('a soft note is quieter in proportion to its velocity', () => {
    const full = rms(tidy(() => NOTE_VEL_UNITY), 2000, 9000);
    const soft = rms(tidy(() => 30 / 127), 2000, 9000);
    // 30 vs 100: 0.3 of the level. The output's soft clip bends this a little.
    expect(soft / full).toBeGreaterThan(0.25);
    expect(soft / full).toBeLessThan(0.36);
  });

  it('a ringing note keeps the velocity it started with', () => {
    // The CV jumps to full one block after the note starts (the next note's
    // velocity arriving): this note must not get louder.
    const latched = tidy((b) => (b === 0 ? 30 / 127 : 1));
    const steady = tidy(() => 30 / 127);
    expect(Buffer.from(latched.buffer).equals(Buffer.from(steady.buffer))).toBe(true);
  });
});

// ── treeohvox: the worklet processor, per-sample gate and velocity ──

interface Proc {
  process(i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>): boolean;
}
let Treeoh: new () => Proc;

beforeAll(async () => {
  vi.stubGlobal('sampleRate', SR);
  vi.stubGlobal('AudioWorkletProcessor', class {});
  vi.stubGlobal('registerProcessor', (name: string, ctor: new () => Proc) => {
    if (name === 'treeohvox') Treeoh = ctor;
  });
  await import('./treeohvox');
});
afterAll(() => vi.unstubAllGlobals());

/** A gated C4 note into a fresh processor; `vel` per block, or nothing
 *  patched (the input has no channel). */
function treeoh(velAt: ((block: number) => number) | null, blocks = 60, gateBlocks = 40): Float32Array {
  const proc = new Treeoh();
  const out = new Float32Array(blocks * BLOCK);
  for (let b = 0; b < blocks; b++) {
    const pitch = new Float32Array(BLOCK);
    const gate = new Float32Array(BLOCK).fill(b < gateBlocks ? 1 : 0);
    const acc = new Float32Array(BLOCK);
    const inputs: Float32Array[][] = [[pitch], [gate], [acc], velAt ? [new Float32Array(BLOCK).fill(velAt(b))] : []];
    const o = [[new Float32Array(BLOCK)]];
    proc.process(inputs, o, {});
    out.set(o[0]![0]!, b * BLOCK);
  }
  return out;
}

describe('treeohvox velocity', () => {
  it('nothing patched and velocity 100 are byte-exact the same render', () => {
    const none = treeoh(null);
    const unity = treeoh(() => NOTE_VEL_UNITY);
    expect(rms(none, 500, 4000)).toBeGreaterThan(0.01);
    expect(Buffer.from(unity.buffer).equals(Buffer.from(none.buffer))).toBe(true);
  });

  it('a soft note is quieter in proportion, and keeps its velocity while it rings', () => {
    const full = rms(treeoh(() => NOTE_VEL_UNITY), 500, 4000);
    const soft = rms(treeoh(() => 30 / 127), 500, 4000);
    expect(soft / full).toBeCloseTo(0.3, 2);
    const latched = treeoh((b) => (b === 0 ? 30 / 127 : 1));
    const steady = treeoh(() => 30 / 127);
    expect(Buffer.from(latched.buffer).equals(Buffer.from(steady.buffer))).toBe(true);
  });
});
