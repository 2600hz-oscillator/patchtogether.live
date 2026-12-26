import { describe, expect, it } from 'vitest';
import { listModuleDefs } from '$lib/audio/module-registry';
import { listVideoModuleDefs } from '$lib/video/module-registry';
import '$lib/audio/modules';
import '$lib/video/modules';
import type { ParamDef } from '$lib/graph/types';
import { knobFracToValue } from './knob-conic-model';
import { knobValueReadout } from './knob-vocabulary-model';
import { parseTypedValue, typedValueRange, typedValueSeed, type TypedValueSpec } from './typed-value';

const defs = [...listModuleDefs(), ...listVideoModuleDefs()];

/** A real param, as the control hands it over. */
function param(type: string, id: string, value?: number): TypedValueSpec {
  const p = (defs.find((d) => d.type === type)!.params as ParamDef[]).find((q) => q.id === id)!;
  return specOf(p, value ?? p.defaultValue);
}
function specOf(p: ParamDef, value: number): TypedValueSpec {
  return {
    min: p.min, max: p.max, curve: p.curve, units: p.units, label: p.label,
    format: p.format, options: p.options, landmarks: p.landmarks, value,
  };
}

describe('typed values: a plain number', () => {
  it('sets a tempo exactly, and clamps', () => {
    for (const type of ['timelorde', 'kria', 'score']) {
      const bpm = param(type, 'bpm');
      expect(parseTypedValue('128', bpm)).toBe(128);
      expect(parseTypedValue(' 97.5 ', bpm)).toBe(97.5);
      expect(parseTypedValue('128 bpm', bpm)).toBe(128);
      expect(parseTypedValue('9000', bpm)).toBe(300);
      expect(parseTypedValue('-4', bpm)).toBe(bpm.min);
    }
  });

  it('refuses what it cannot read', () => {
    const bpm = param('timelorde', 'bpm');
    for (const text of ['', 'fast', '1/4', '12 dB', '1,5', '1.2.3']) {
      expect(parseTypedValue(text, bpm), text).toBeNull();
    }
  });

  it('converts a unit that was typed out', () => {
    const attack = param('score', 'attack');
    expect(parseTypedValue('0.25', attack)).toBe(0.25);
    expect(parseTypedValue('250 ms', attack)).toBe(0.25);
    const hz: TypedValueSpec = { min: 20, max: 20000, curve: 'log', units: 'Hz', value: 440 };
    expect(parseTypedValue('1.5k', hz)).toBe(1500);
    expect(parseTypedValue('1.5 kHz', hz)).toBe(1500);
    expect(parseTypedValue('880', hz)).toBe(880);
    // Reading `2.80k`, a bare 3 can only mean 3000.
    expect(parseTypedValue('3', { ...hz, value: 2800 })).toBe(3000);
    expect(parseTypedValue('3', hz)).toBe(20);
  });

  it('rounds on a stepped control, and takes the name of a state', () => {
    const wave: TypedValueSpec = {
      min: 0, max: 2, curve: 'discrete', value: 0,
      options: [{ value: 0, label: 'Sine' }, { value: 1, label: 'Tri' }, { value: 2, label: 'Saw' }],
    };
    expect(parseTypedValue('1.4', wave)).toBe(1);
    expect(parseTypedValue('saw', wave)).toBe(2);
    expect(typedValueSeed(wave)).toBe('Sine');
    expect(typedValueRange(wave)).toBe('A name, or 0 to 2');
  });
});

describe('typed values: the number the module shows', () => {
  const shows = (s: TypedValueSpec, v: number | null): string => knobValueReadout(v!, s, s.units);

  it('DELAY feedback takes repeats', () => {
    const fb = param('delay', 'feedback');
    expect(shows(fb, fb.value)).toBe('8 REP');
    for (const text of ['12', '12 rep', '12 REP']) {
      expect(shows(fb, parseTypedValue(text, fb)), text).toBe('12 REP');
    }
    expect(parseTypedValue('99999', fb)).toBe(fb.max);
  });

  it('DELAY time takes the unit on screen, or the one typed', () => {
    const time = param('delay', 'time');
    expect(parseTypedValue('300', time)).toBeCloseTo(0.3, 6);
    expect(parseTypedValue('0.3 s', time)).toBeCloseTo(0.3, 6);
    expect(parseTypedValue('1', { ...time, value: 1.5 })).toBeCloseTo(1, 6);
  });

  it('a percentage lands on the plain fraction, words name the ends, and finer than shown works', () => {
    const mix = param('delay', 'mix');
    expect(parseTypedValue('50', mix)).toBe(0.5);
    expect(parseTypedValue('33.3', mix)).toBeCloseTo(0.333, 3);
    expect(parseTypedValue('dry', mix)).toBe(0);
    expect(parseTypedValue('wet', mix)).toBe(1);
    expect(parseTypedValue('100', mix)).toBe(1);
    expect(parseTypedValue('0', mix)).toBe(0);
    expect(parseTypedValue('banana', mix)).toBeNull();
  });

  // THE SWEEP. Every readout any module prints has to be accepted back, and
  // land on a value that prints the same thing.
  it('every module: typing what the control shows gives back what it shows', () => {
    const wrong: string[] = [];
    let checked = 0;
    for (const d of defs) {
      for (const p of (d.params ?? []) as ParamDef[]) {
        if (!p.format) continue;
        for (const f of [0, 0.13, 0.37, 0.5, 0.71, 0.94, 1]) {
          const v = knobFracToValue(f, p.min, p.max, p.curve);
          const s = specOf(p, v);
          const text = shows(s, v);
          const back = parseTypedValue(text, s);
          checked++;
          if (back === null || shows(s, back) !== text) {
            wrong.push(`${d.type}.${p.id} @${v}: "${text}" -> ${back} "${back === null ? '' : shows(s, back)}"`);
          }
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
    expect(wrong).toEqual([]);
  });
});
