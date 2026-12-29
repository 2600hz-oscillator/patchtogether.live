// The committed sync patch, run one sample at a time.
//
// `playPatch` is a small model of 4ms's firmware and of the seven kinds of module
// the patch uses, typed from their source at firmware v2.4.3 (each part names its
// file). It reads only the .yml, never the generator, so a wrong jack or knob in
// the generator fails here. A cable passes a value on one sample later, as 4ms
// describe it.
//
// The same runs also hold the pretend sync patch (fake-sync-patch.ts), which the
// browser tests use, to the real file.
//
// CANNOT SEE: whether a real MetaModule loads the file or keeps up with it, how
// clean a real ramp is, or where the picture lands. Those are bench steps.

import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createFakeSyncPatch } from './fake-sync-patch';
import { SYNC_JACKS_PATCH_FILE, SYNC_PATCH_FILE } from './patch-file';
import { MM_SYNC_CONTROLS, syncCc, syncNumber, type MmSyncControl } from './wire';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../static/metamodule');
const SR = 96000;
const FIELD = 1600; // 60 fields a second

interface Ref { module_id: number; jack_id: number }
interface PatchData {
  module_slugs: Record<string, string>;
  int_cables: { out: Ref; ins: Ref[] }[];
  mapped_ins: { panel_jack_id: number; ins: Ref[] }[];
  mapped_outs: { panel_jack_id: number; out: Ref }[];
  static_knobs: { module_id: number; param_id: number; value: number }[];
  vcvModuleStates: { module_id: number; data: string }[];
}

type Jacks = Map<number, number>;
type Process = (ins: Jacks, outs: number[]) => void;
const clamp = (x: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, x));
const wrap = (x: number): number => x - Math.floor(x);
const at = (ins: Jacks, jack: number): number => ins.get(jack) ?? 0;

/** A VCV knob: VCV_module_wrapper.cc set_param scales 0..1 to the knob's range. */
const vcv = (knobs: Map<number, number>, id: number, lo: number, hi: number, fallback: number): number =>
  knobs.has(id) ? lo + knobs.get(id)! * (hi - lo) : fallback;

function makeModule(
  slug: string,
  knobs: Map<number, number>,
  patchedOuts: Set<number>,
  onCc: (cell: number, value: number) => void,
): Process {
  switch (slug) {
    case 'HubMedium':
      return () => {};
    case '4msCompany:SISM': // SISMCore.cc
      return (ins, outs) => {
        const v = [at(ins, 0), ins.get(1) ?? at(ins, 0), at(ins, 2), ins.get(3) ?? at(ins, 2)];
        const turn = (id: number): number => 2 * (knobs.get(id) ?? 0) - 1;
        const ch = v.map((x, i) => x * turn(2 * i) + turn(2 * i + 1) * 9.5);
        ch.forEach((x, i) => (outs[i] = clamp(x, -10, 10)));
        const sum = (xs: number[]): number => clamp(xs.reduce((a, b) => a + b, 0), -10, 10);
        outs[6] = sum(ch.filter((_, i) => !patchedOuts.has(i)));
        outs[7] = sum(ch);
      };
    case '4msCompany:SH': { // SHCore.cc, FlipFlop.h, EdgeDetector.h
      const high = [false, false];
      const held = [0, 0];
      return (ins, outs) => {
        for (const side of [0, 1]) {
          const trigger = at(ins, side * 2);
          const was = high[side]!;
          if (trigger >= 0.2) high[side] = true;
          else if (trigger <= 0.1) high[side] = false;
          if (high[side] && !was) held[side] = at(ins, side * 2 + 1);
          outs[side] = held[side]!;
        }
      };
    }
    case '4msCompany:Slew': { // SlewCore.cc, expDecay.h
      const ms = (id: number): number => 1 + ((knobs.get(id) ?? 0) / 5) * 1999;
      let last = 0;
      let out = 0;
      let rising = false;
      return (ins, outs) => {
        const x = at(ins, 0);
        if (x > last) rising = true;
        else if (x < last) rising = false;
        last = x;
        out += (x - out) * (1000 / ms(rising ? 0 : 1) / SR);
        outs[0] = out;
      };
    }
    case 'HetrickCV:Comparator': { // Comparator.cpp, HCVTiming.h (a 1 ms pulse)
      const amount = vcv(knobs, 0, -5, 5, 0);
      const depth = vcv(knobs, 1, -1, 1, 1);
      let was = false;
      let pulse = 0;
      return (ins, outs) => {
        const above = at(ins, 0) > clamp(amount + at(ins, 1) * depth, -5, 5);
        if (above && !was) pulse = 0.001;
        was = above;
        outs[0] = above ? 10 : 0;
        outs[1] = pulse > 0 ? 10 : 0;
        pulse -= 1 / SR;
      };
    }
    case 'HetrickCV:PhasorSubstepShape': { // PhasorSubstepShape.cpp, HCVPhasorAnalyzers.cpp
      const steps = Math.round(vcv(knobs, 0, 1, 64, 1));
      const stepsDepth = vcv(knobs, 1, -1, 1, 1) * 12.8;
      const shape = vcv(knobs, 2, -5, 5, 0);
      const shapeDepth = vcv(knobs, 3, -1, 1, 1);
      const mode = Math.round(vcv(knobs, 4, 0, 9, 0));
      if (mode !== 4) throw new Error(`the model only knows the Shift mode, not ${mode}`);
      return (ins, outs) => {
        const n = Math.floor(clamp(steps + stepsDepth * at(ins, 1), 1, 64));
        const within = wrap(at(ins, 0) * 0.1) * n;
        const slide = clamp(shape + shapeDepth * at(ins, 2), -5, 5) * 0.2;
        outs[1] = wrap(within - Math.floor(within) + slide) * 10;
      };
    }
    case 'HetrickCV:PhasorToLFO': { // PhasorToLFO.cpp, HCVPhasorEffects.h HCVPhasorLFO
      const cv = (id: number, jack: number, ins: Jacks): number =>
        clamp(vcv(knobs, id, -5, 5, 0) + vcv(knobs, id + 1, -1, 1, 1) * at(ins, jack), -5, 5);
      const bipolar = vcv(knobs, 8, 0, 1, 0);
      return (ins, outs) => {
        const p = wrap(at(ins, 0) * 0.1);
        const skew = clamp((cv(0, 1, ins) * 0.2 + 1) / 2, 0.0001, 0.9999);
        const width = 1 - (cv(2, 2, ins) * 0.1 + 0.5);
        const hard = cv(4, 3, ins) * 0.1 + 0.5;
        const sine = cv(6, 4, ins) * 0.1 + 0.5;
        const offset = 1 - Math.min(p / skew, (1 - p) / (1 - skew)) - width;
        let y: number;
        if (hard > 0.999) y = offset > 0 ? 1 : 0;
        else {
          const t = clamp(offset / (1 - hard) + width, 0, 1);
          y = sine * (1 - Math.cos(t * Math.PI)) * 0.5 + (1 - sine) * t;
        }
        outs[0] = y * 10 - 5 * bipolar;
      };
    }
    case 'AudibleInstruments:Blinds': // Blinds.cpp
      return (ins, outs) => {
        let out = 0;
        for (let i = 0; i < 4; i++) {
          const g = vcv(knobs, i, -1, 1, 0) + (vcv(knobs, 4 + i, -1, 1, 0) * at(ins, 4 + i)) / 5;
          out += clamp(g, -2, 2) * (ins.get(i) ?? 5);
          if (!patchedOuts.has(i)) continue;
          outs[i] = out;
          out = 0;
        }
      };
    case 'RackCore:CV-CC': { // CV_MIDICC.cpp: 200 times a second
      let t = 0;
      return (ins) => {
        t += 1 / SR;
        if (t < 1 / 200) return;
        t -= 1 / 200;
        for (let cell = 0; cell < 16; cell++) {
          onCc(cell, clamp(Math.round((at(ins, cell) / 10) * 127), 0, 127));
        }
      };
    }
    default:
      throw new Error(`the model has no module ${slug}`);
  }
}

function playPatch(text: string) {
  const pd = (parse(text) as { PatchData: PatchData }).PatchData;
  const slugs = Object.values(pd.module_slugs);
  const ins: Jacks[] = slugs.map(() => new Map());
  const outs: number[][] = slugs.map(() => []);
  const knobs = slugs.map(() => new Map<number, number>());
  for (const k of pd.static_knobs) knobs[k.module_id]!.set(k.param_id, k.value);
  const patched = slugs.map(() => new Set<number>());
  for (const c of pd.int_cables) patched[c.out.module_id]!.add(c.out.jack_id);
  for (const o of pd.mapped_outs) patched[o.out.module_id]!.add(o.out.jack_id);

  const cells = new Map(
    pd.vcvModuleStates.map((s) => [s.module_id, (JSON.parse(s.data) as { ccs: number[] }).ccs]),
  );
  const sent: [number, number][] = [];
  const lastSent = new Map<number, number>();
  const run = slugs.map((slug, m) =>
    makeModule(slug, knobs[m]!, patched[m]!, (cell, value) => {
      const cc = cells.get(m)![cell]!;
      if (cc < 0 || lastSent.get(cc) === value) return;
      lastSent.set(cc, value);
      sent.push([cc, value]);
    }),
  );
  const drive = (panel: number, volts: number): void => {
    for (const map of pd.mapped_ins) {
      if (map.panel_jack_id === panel) {
        for (const j of map.ins) ins[j.module_id]!.set(j.jack_id, volts);
      }
    }
  };
  // Mapped jacks count as patched, at 0 V, until something arrives.
  for (const map of pd.mapped_ins) drive(map.panel_jack_id, 0);

  const ccVolts = new Array<number>(128).fill(0);
  return {
    pd,
    knobs,
    volts: (cc: number): number => ccVolts[cc]!,
    setCc(cc: number, n: number): void {
      ccVolts[cc] = Math.min(10, (n * 10) / 16256);
      drive(0x200 + cc, ccVolts[cc]!);
    },
    step(ramp: number): number[] {
      drive(1, ramp);
      for (const c of pd.int_cables) {
        const v = outs[c.out.module_id]![c.out.jack_id] ?? 0;
        for (const j of c.ins) ins[j.module_id]!.set(j.jack_id, v);
      }
      run.forEach((process, m) => process(ins[m]!, outs[m]!));
      return [0, 1, 2].map((panel) => {
        const map = pd.mapped_outs.find((o) => o.panel_jack_id === panel)!;
        return outs[map.out.module_id]![map.out.jack_id]!;
      });
    },
    takeSent: (): [number, number][] => sent.splice(0),
  };
}

type Player = ReturnType<typeof playPatch>;
const load = (edit: (text: string) => string = (t) => t, file = SYNC_PATCH_FILE): Player =>
  playPatch(edit(readFileSync(resolve(DIR, file), 'utf8')));

function set(p: Player, output: number, values: Partial<Record<MmSyncControl, number>>): void {
  for (const [control, x] of Object.entries(values) as [MmSyncControl, number][]) {
    const n = syncNumber(control, x);
    p.setCc(syncCc(control, output), control === 'bars' ? n * 128 : n);
  }
}

const rampAt = (t: number, field = FIELD): number => (t % field) / field;

/** Play whole fields. Returns each output's samples, field by field. */
function fields(p: Player, count: number, ramp: (t: number) => number = rampAt): number[][][] {
  return Array.from({ length: count }, (_, f) => {
    const out: number[][] = [[], [], []];
    for (let t = 0; t < FIELD; t++) p.step(ramp(f * FIELD + t)).forEach((v, o) => out[o]!.push(v));
    return out;
  });
}

const BRIGHT = { bars: 4, phase: 0, shape: 1, level: 1 };
/** How many separate bright bars there are in one field. */
const barsIn = (field: number[]): number =>
  field.filter((v, i) => v > 0.5 && (field[i - 1] ?? 0) <= 0.5).length;

describe('what the sync patch draws', () => {
  it('draws the asked-for number of bars, for every number', () => {
    for (let bars = 1; bars <= 32; bars++) {
      const p = load();
      set(p, 0, { ...BRIGHT, bars });
      expect(barsIn(fields(p, 3).at(-1)![0]!), `${bars} bars`).toBe(bars);
    }
  });

  it('is the same in every field, on all three outputs at once', () => {
    const p = load();
    set(p, 0, { bars: 3, phase: 0.2, shape: 0, level: 1 });
    set(p, 1, { bars: 7, phase: 0.61, shape: 0.5, level: 0.7 });
    set(p, 2, { bars: 32, phase: 0.9, shape: 1, level: 0.3 });
    const played = fields(p, 60).slice(2);
    for (const field of played) expect(field).toEqual(played[0]);
    expect(Math.max(...played[0]![1]!)).toBeCloseTo(0.7, 3);
  });

  it('stays inside 0 to 1 V whatever the controls and the ramp do', () => {
    const p = load();
    let seed = 7;
    const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
    for (let t = 0; t < 40 * FIELD; t++) {
      if (t % 97 === 0) {
        const control = MM_SYNC_CONTROLS[Math.floor(random() * 4)]!;
        set(p, Math.floor(random() * 3), { [control]: random() * 40 - 4 });
      }
      for (const v of p.step(rampAt(t) * 1.3 - 0.1 + random() * 0.05)) {
        if (!(v >= 0 && v <= 1 + 1e-6)) throw new Error(`${v} V at sample ${t}`);
      }
    }
  });

  it('phase slides the bars, and one whole turn is no change', () => {
    const picture = (phase: number): number[] => {
      const p = load();
      set(p, 0, { ...BRIGHT, bars: 2, shape: 0, phase });
      return fields(p, 3).at(-1)![0]!;
    };
    const still = picture(0);
    const half = picture(0.5);
    // Half a bar of two bars is a quarter of the field.
    for (let t = 10; t < FIELD - FIELD / 4; t += 50) {
      expect(half[t]!).toBeCloseTo(still[t + FIELD / 4]!, 1);
    }
    picture(1).forEach((v, t) => expect(v).toBeCloseTo(still[t]!, 2));
  });

  it('shape goes from a soft ramp up and down to a hard edge', () => {
    const soft = load();
    set(soft, 0, { ...BRIGHT, bars: 1, shape: 0 });
    const steps = (field: number[]): number =>
      Math.max(...field.slice(20, -20).map((v, i, all) => Math.abs(v - (all[i - 1] ?? v))));
    expect(steps(fields(soft, 3).at(-1)![0]!)).toBeLessThan(0.002);
    const hard = load();
    set(hard, 0, { ...BRIGHT, bars: 1 });
    expect(steps(fields(hard, 3).at(-1)![0]!)).toBeCloseTo(1, 3);
  });

  it('meets itself at the seam when the ramp is full size, and not when it is short', () => {
    const jump = (size: number): number => {
      const p = load();
      set(p, 0, { bars: 5, phase: 0.3, shape: 0, level: 1 });
      const [a, b] = fields(p, 4, (t) => rampAt(t) * size).slice(-2);
      const joined = [...a![0]!, ...b![0]!].slice(FIELD - 20, FIELD + 20);
      return Math.max(...joined.slice(1).map((v, i) => Math.abs(v - joined[i]!)));
    };
    expect(jump(1)).toBeLessThan(0.02);
    expect(jump(0.95)).toBeGreaterThan(0.2);
  });

  it('knob A can make up for a ramp from 0.84 to 1.19 V', () => {
    const { pd } = load();
    const knob = (pd as unknown as {
      mapped_knobs: { set: { panel_knob_id: number; module_id: number; param_id: number; min: number; max: number }[] }[];
    }).mapped_knobs[0]!.set[0]!;
    expect([knob.panel_knob_id, knob.module_id, knob.param_id]).toEqual([0, 1, 6]);
    const gain = (at: number): number => (3 + 2 * at - 1) * 3;
    expect(10 / gain(knob.min)).toBeCloseTo(1.19, 2);
    expect(10 / gain(knob.max)).toBeCloseTo(0.83, 2);
  });
});

describe('controls take effect at the top of a field and nowhere else', () => {
  /** Change every control partway down a field; say where the picture changed. */
  function changedAt(p: Player, when: number): number {
    set(p, 0, { bars: 3, phase: 0.1, shape: 0.2, level: 0.9 });
    const before = fields(p, 3).at(-1)![0]!;
    for (let t = 0; t < 2 * FIELD; t++) {
      if (t === when) set(p, 0, { bars: 9, phase: 0.6, shape: 1, level: 0.4 });
      if (Math.abs(p.step(rampAt(t))[0]! - before[t % FIELD]!) > 1e-9) return t;
    }
    return Infinity;
  }

  it.each([10, 400, 800, 1590])('changed at sample %d of 1600', (when) => {
    const t = changedAt(load(), when);
    expect(t).toBeGreaterThanOrEqual(FIELD);
    expect(t).toBeLessThan(FIELD + 10);
  });

  it('NEGATIVE CONTROL: with the holds wired backwards the frame tears', () => {
    // The hold's jacks are named the other way round on its panel (patch-file.ts).
    const p = load((text) =>
      text.replace(/module_id: (7|8|9|1[0-2])\n(\s+)jack_id: ([0-3])/g, (_, m, gap, j) =>
        `module_id: ${m}\n${gap}jack_id: ${Number(j) ^ 1}`,
      ),
    );
    const t = changedAt(p, 800);
    expect(t < FIELD || t === Infinity).toBe(true);
  });

  it('noise on the ramp does not start a field early', () => {
    const p = load();
    set(p, 0, BRIGHT);
    let seed = 3;
    const noise = (): number => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 0.02;
    fields(p, 3, (t) => rampAt(t) + noise());
    // Change once the ramp is past the top, then watch the bars to the bottom.
    for (let t = 0; t < FIELD; t++) {
      if (t === 100) set(p, 0, { level: 0 });
      const [v] = p.step(rampAt(t) + noise());
      if (Math.round(rampAt(t) * 8) === 5 && t % 200 === 100) expect(v).toBeGreaterThan(0.5);
    }
    expect(Math.max(...fields(p, 1)[0]![0]!.slice(20))).toBe(0);
  });
});

describe('no ramp', () => {
  it.each([
    ['nothing patched', () => 0],
    ['stuck high', () => 1],
    ['stuck halfway', () => 0.5],
  ])('%s: the outputs are at 0 V', (_, ramp) => {
    const p = load();
    set(p, 0, BRIGHT);
    fields(p, 30, ramp);
    expect(fields(p, 5, ramp).flat(2).every((v) => Math.abs(v) < 1e-9)).toBe(true);
  });

  it('a ramp that stops leaves 0 V within a quarter of a second, and comes back by itself', () => {
    const p = load();
    set(p, 0, { ...BRIGHT, shape: 0, bars: 1 });
    fields(p, 5);
    let lastLit = 0;
    for (let t = 0; t < SR / 2; t++) if (p.step(0.5)[0]! > 1e-9) lastLit = t;
    expect(lastLit / SR).toBeGreaterThan(0.1);
    expect(lastLit / SR).toBeLessThan(0.25);
    expect(Math.max(...fields(p, 3).at(-1)![0]!)).toBeGreaterThan(0.9);
  });

  it('24 fields a second is still a running ramp', () => {
    const p = load();
    set(p, 0, BRIGHT);
    const field = SR / 24;
    for (let t = 0; t < 4 * field; t++) p.step(rampAt(t, field));
    let lit = 0;
    for (let t = 0; t < field; t++) if (p.step(rampAt(t, field))[0]! > 0.9) lit += 1;
    expect(lit / field).toBeCloseTo(0.5, 1);
  });

  it('rests at 0 V when it loads, before the app has said anything', () => {
    expect(fields(load(), 5).flat(2).every((v) => v === 0)).toBe(true);
  });

  it('answers a ping, signs it, and says whether a ramp is running', () => {
    const p = load();
    fields(p, 30, () => 0);
    p.takeSent();
    p.setCc(102, 5 * 128);
    fields(p, 2, () => 0);
    expect(p.takeSent()).toEqual([[103, 5], [111, 5]]);
    fields(p, 3);
    expect(p.takeSent()).toEqual([[110, 5]]);
    p.setCc(102, 6 * 128);
    fields(p, 2);
    expect(p.takeSent().sort()).toEqual([[103, 6], [110, 6], [111, 6]]);
    fields(p, 30, () => 0.5);
    expect(p.takeSent()).toEqual([[110, 0]]);
  });
});

it('the patch with jacks draws exactly what the smaller one draws', () => {
  const both = [load(), load(undefined, SYNC_JACKS_PATCH_FILE)];
  let seed = 5;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let lit = 0;
  for (let t = 0; t < 60 * FIELD; t++) {
    if (t % 1130 === 0) {
      const control = MM_SYNC_CONTROLS[Math.floor(random() * 4)]!;
      const output = Math.floor(random() * 3);
      const x = control === 'bars' ? 1 + Math.floor(random() * 32) : random();
      for (const p of both) set(p, output, { [control]: x });
      // Jacks that move all the while.
      for (let cc = 20; cc < 28; cc++) both[1]!.setCc(cc, Math.floor(random() * 16256));
      both[1]!.setCc(28, 8128);
    }
    const ramp = t > 30 * FIELD && t < 45 * FIELD ? 0.4 : rampAt(t);
    const [a, b] = both.map((p) => p.step(ramp));
    if (a!.some((v, o) => v !== b![o])) throw new Error(`apart at sample ${t}`);
    if (a!.some((v) => v > 0.1)) lit += 1;
  }
  expect(lit).toBeGreaterThan(20_000);
});

it('the patch with jacks says so just before it signs the ping', () => {
  const p = load(undefined, SYNC_JACKS_PATCH_FILE);
  fields(p, 30, () => 0);
  p.takeSent();
  p.setCc(102, 5 * 128);
  fields(p, 2, () => 0);
  expect(p.takeSent()).toEqual([[103, 5], [112, 5], [111, 5]]);
});

it('the pretend sync patch draws the same picture', () => {
  const p = load();
  const fake = createFakeSyncPatch(SR);
  /** Samples from In 2 to Out 1, one for each cable between modules. */
  const LAG = 4;
  const real: number[][] = [];
  const pretend: number[][] = [];
  let seed = 11;
  const random = (): number => (seed = (seed * 16807) % 2147483647) / 2147483647;
  let changes = 0;
  for (let t = 0; t < 90 * FIELD; t++) {
    // Once a field, never within a few samples of its start: there the cables'
    // delay decides whether the old or the new value is caught, and either is right.
    if (t % FIELD === 100 + ((131 * changes) % 1400)) {
      changes += 1;
      set(p, changes % 3, {
        bars: 1 + Math.floor(random() * 32),
        phase: random(),
        shape: random(),
        level: random(),
      });
    }
    // The ramp stops for half a second in the middle.
    const stopped = t > 40 * FIELD && t < 70 * FIELD;
    const ramp = stopped ? 0.6 : rampAt(t);
    real.push(p.step(ramp));
    pretend.push(fake.step(ramp, p.volts));
  }
  let apart = 0;
  let lit = 0;
  for (let t = 0; t + LAG < real.length; t++) {
    // They need not agree on the moment the outputs go quiet.
    if (t > 48 * FIELD && t < 55 * FIELD) continue;
    for (let o = 0; o < 3; o++) {
      if (real[t + LAG]![o]! > 0.1) lit += 1;
      if (Math.abs(real[t + LAG]![o]! - pretend[t]![o]!) > 0.002) apart += 1;
    }
  }
  expect(lit).toBeGreaterThan(50_000);
  // A sample or two at each change and at a bar's edge, where rounding decides.
  expect(apart / lit).toBeLessThan(0.002);
});
