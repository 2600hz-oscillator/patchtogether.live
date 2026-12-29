// The committed patch files against the wire format, two ways:
//   1. The file is exactly what the generator writes.
//   2. The file, read the way 4ms's firmware reads it, turns the sender's own
//      bytes into the right volts on the right jacks.
//
// The second one is a small model of the firmware, typed from its source at
// v2.4.3 (each part names its file). It does not use the generator, so a wrong
// id or a wrong knob in the generator fails here even though leg 1 is happy.
//
// WHAT IT CANNOT SEE: whether a real MetaModule loads the file. Bench step 2.1.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { createFakeMetaModule } from './fake-metamodule';
import {
  BENCH_PATCH_FILE,
  BRIDGE_PATCH_FILE,
  CC_SOURCE_BASE,
  SCOPE_PATCH_FILE,
  SYNC_JACKS_PATCH_FILE,
  SYNC_PATCH_FILE,
  SYNC_RAMP_PANEL_IN,
  benchPatch,
  bridgePatch,
  scopePatch,
  syncJacksPatch,
  syncPatch,
} from './patch-file';
import { createMmSender } from './sender';
import {
  MM_FEEDBACK_PING_CC,
  MM_FINE_CC_OFFSET,
  MM_JACK_COUNT,
  MM_N_ZERO,
  MM_PING_CC,
  MM_STEP_V,
  MM_SYNC_CONTROLS,
  MM_SYNC_JACKS_CC,
  MM_SYNC_MARK_CC,
  MM_SYNC_OUTPUTS,
  MM_SYNC_RAMP_CC,
  MM_WIRE_VERSION,
  MM_ZERO_CC,
  jackCc,
  packMessages,
  plainCc,
  readCcs,
  slotMessages,
  syncCc,
  voltsToNumber,
} from './wire';

const DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../static/metamodule');
const read = (file: string): string => readFileSync(resolve(DIR, file), 'utf8');

interface JackRef {
  module_id: number;
  jack_id: number;
}
interface KnobMapRef {
  panel_knob_id: number;
  module_id: number;
  param_id: number;
  curve_type: number;
  min: number;
  max: number;
}
interface PatchData {
  patch_name: string;
  description: string;
  module_slugs: Record<string, string>;
  int_cables: { out: JackRef; ins: JackRef[] }[];
  mapped_ins: { panel_jack_id: number; ins: JackRef[] }[];
  mapped_outs: { panel_jack_id: number; out: JackRef }[];
  static_knobs: { module_id: number; param_id: number; value: number }[];
  mapped_knobs: { name: string; set: KnobMapRef[] }[];
  midi_maps: { name: string; set: KnobMapRef[] };
  vcvModuleStates: { module_id: number; data: string }[];
  suggested_samplerate: number;
  suggested_blocksize: number;
}

beforeAll(() => {
  if (process.env.UPDATE_METAMODULE_PATCHES !== '1') return;
  mkdirSync(DIR, { recursive: true });
  writeFileSync(resolve(DIR, BRIDGE_PATCH_FILE), bridgePatch());
  writeFileSync(resolve(DIR, BENCH_PATCH_FILE), benchPatch());
  writeFileSync(resolve(DIR, SYNC_PATCH_FILE), syncPatch());
  writeFileSync(resolve(DIR, SYNC_JACKS_PATCH_FILE), syncJacksPatch());
  writeFileSync(resolve(DIR, SCOPE_PATCH_FILE), scopePatch());
});

/** The parts of the firmware these patches touch. Settled values only: the Slew
 *  is a 1 ms smoother, so at rest it passes its input on. */
function runPatch(text: string, opts: { fourteenBit?: boolean } = {}) {
  const { fourteenBit = true } = opts;
  const pd = (parse(text) as { PatchData: PatchData }).PatchData;
  const slugs = Object.values(pd.module_slugs);
  const ins = slugs.map(() => new Map<number, number>());
  const params = slugs.map(() => new Map<number, number>());
  const cells = new Map<number, number[]>();
  const lastSent = new Map<number, number>();
  const coarse = new Array<number>(32).fill(0);

  // patch_player_load.cc: states first, then static knobs.
  for (const s of pd.vcvModuleStates) {
    const state = JSON.parse(s.data) as { ccs: number[]; midi: { deviceName: string } };
    expect(state.midi.deviceName).toBe('USB'); // midi_output.cpp getDeviceName
    cells.set(s.module_id, state.ccs);
  }
  for (const k of pd.static_knobs) params[k.module_id]!.set(k.param_id, k.value);

  const setSource = (id: number, volts: number | null): void => {
    for (const map of pd.mapped_ins) {
      if (map.panel_jack_id !== id) continue;
      for (const j of map.ins) {
        if (volts === null) ins[j.module_id]!.delete(j.jack_id);
        else ins[j.module_id]!.set(j.jack_id, volts);
      }
    }
  };

  /** SISMCore.cc: channel 2 normals to 1 and 4 to 3, but only when unpatched;
   *  an unset knob is 0, which is full left. */
  const sismOut = (m: number, out: number): number => {
    const jack = (i: number): number | undefined => ins[m]!.get(i);
    const v = [jack(0) ?? 0, jack(1) ?? jack(0) ?? 0, jack(2) ?? 0, jack(3) ?? jack(2) ?? 0];
    const knob = (i: number): number => 2 * (params[m]!.get(i) ?? 0) - 1;
    const ch = v.map((x, i) => x * knob(i * 2) + knob(i * 2 + 1) * 9.5);
    const held = (x: number): number => Math.max(-10, Math.min(10, x));
    if (out < 4) return held(ch[out]!);
    if (out === 7) return held(ch.reduce((a, b) => a + b, 0));
    throw new Error(`the model has no SISM output ${out}`);
  };

  const output = (j: JackRef): number => {
    const slug = slugs[j.module_id];
    if (slug === '4msCompany:SISM') return sismOut(j.module_id, j.jack_id);
    if (slug === '4msCompany:Slew') return input({ module_id: j.module_id, jack_id: 0 });
    throw new Error(`the model has no module ${slug}`);
  };
  const input = (j: JackRef): number => {
    const cable = pd.int_cables.find((c) =>
      c.ins.some((i) => i.module_id === j.module_id && i.jack_id === j.jack_id),
    );
    return cable ? output(cable.out) : (ins[j.module_id]!.get(j.jack_id) ?? 0);
  };

  return {
    pd,
    /** midi_controls.hh parse(), then patch_player.hh set_midi_cc(). */
    receive(bytes: ArrayLike<number>): void {
      for (const { cc, value } of readCcs(bytes)) {
        let target = cc;
        let n = value << 7;
        if (fourteenBit && cc < 32) coarse[cc] = value;
        else if (fourteenBit && cc < 64) {
          target = cc - 32;
          n = (coarse[target]! << 7) | value;
        }
        const volts = Math.max(0, Math.min(10, (n * 10) / (127 * 128)));
        setSource(0x200 + target, volts);
        for (const m of pd.midi_maps.set) {
          if (m.panel_knob_id !== 0x200 + target) continue;
          params[m.module_id]!.set(m.param_id, m.min + (m.max - m.min) * (volts / 10));
        }
      }
    },
    /** set_midi_disconnected(): MIDI-driven inputs become unpatched, at 0 V. */
    unplugUsb(): void {
      for (const map of pd.mapped_ins) if (map.panel_jack_id >= 0x100) setSource(map.panel_jack_id, null);
    },
    panelIn: setSource,
    turnKnob(id: number, value: number): void {
      for (const m of pd.mapped_knobs[0]!.set) {
        if (m.panel_knob_id !== id) continue;
        params[m.module_id]!.set(m.param_id, m.min + (m.max - m.min) * value);
      }
    },
    volts(panelOut: number): number {
      const map = pd.mapped_outs.find((m) => m.panel_jack_id === panelOut);
      if (!map) throw new Error(`Out ${panelOut + 1} is not mapped`);
      return output(map.out);
    },
    /** CV_MIDICC.cpp process(): each cell with a CC speaks when its value moves. */
    replies(): Map<number, number> {
      const sent = new Map<number, number>();
      for (const [m, ccs] of cells) {
        ccs.forEach((cc, cell) => {
          if (cc < 0) return;
          const v = input({ module_id: m, jack_id: cell });
          const value = Math.max(0, Math.min(127, Math.round((v / 10) * 127)));
          if (lastSent.get(cc) === value) return;
          lastSent.set(cc, value);
          sent.set(cc, value);
        });
      }
      return sent;
    },
  };
}

const zeroLine = (): Uint8Array => packMessages(slotMessages('zero', MM_N_ZERO, null));
const setVolts = (jack: number, v: number): Uint8Array =>
  packMessages(slotMessages(jack, voltsToNumber(v), null));

describe('the committed files', () => {
  it.each([
    [BRIDGE_PATCH_FILE, bridgePatch],
    [BENCH_PATCH_FILE, benchPatch],
    [SYNC_PATCH_FILE, syncPatch],
    [SYNC_JACKS_PATCH_FILE, syncJacksPatch],
    [SCOPE_PATCH_FILE, scopePatch],
  ])('%s is what the generator writes', (file, make) => {
    expect(read(file), 'run UPDATE_METAMODULE_PATCHES=1 task test:one -- patch-file').toBe(make());
  });

  it('carry the wire version in the file name and in the name on the screen', () => {
    expect(BRIDGE_PATCH_FILE).toBe(`pt-bridge-${MM_WIRE_VERSION}.yml`);
    expect(runPatch(read(BRIDGE_PATCH_FILE)).pd.patch_name).toBe(`PT Bridge ${MM_WIRE_VERSION}`);
  });

  it.each([BRIDGE_PATCH_FILE, BENCH_PATCH_FILE, SYNC_PATCH_FILE, SYNC_JACKS_PATCH_FILE, SCOPE_PATCH_FILE])('%s asks only for what the firmware allows', (file) => {
    const { pd } = runPatch(read(file));
    // audio_settings.hh ValidSampleRates and ValidBlockSizes.
    expect([24000, 32000, 48000, 96000]).toContain(pd.suggested_samplerate);
    expect([16, 32, 64, 128, 256, 512]).toContain(pd.suggested_blocksize);
    expect(pd.description.length).toBeLessThan(255);
    expect(Object.keys(pd.module_slugs)).toEqual(
      Object.keys(pd.module_slugs).map((_, i) => String(i)),
    );
    expect(pd.module_slugs['0']).toBe('HubMedium');
    // Every id points at a module that is there.
    const count = Object.keys(pd.module_slugs).length;
    const refs = [
      ...pd.int_cables.flatMap((c) => [c.out, ...c.ins]),
      ...pd.mapped_ins.flatMap((m) => m.ins),
      ...pd.mapped_outs.map((m) => m.out),
      ...pd.static_knobs,
    ];
    for (const r of refs) expect(r.module_id).toBeLessThan(count);
  });
});

describe('the bridge patch', () => {
  const text = (): string => read(BRIDGE_PATCH_FILE);

  it('listens to exactly the CCs the sender uses', () => {
    const { pd } = runPatch(text());
    const ids = pd.mapped_ins.map((m) => m.panel_jack_id).sort((a, b) => a - b);
    const wanted = [...Array.from({ length: MM_JACK_COUNT }, (_, j) => jackCc(j)), MM_ZERO_CC, MM_PING_CC];
    expect(ids).toEqual(wanted.map((cc) => CC_SOURCE_BASE + cc).sort((a, b) => a - b));
    // Written out once, so a change to the constants cannot carry both along.
    expect(ids).toEqual([532, 533, 534, 535, 536, 537, 538, 539, 540, 614]);
  });

  it('does not listen to anything meant for the sync patch', () => {
    const { pd } = runPatch(text());
    const used = new Set([
      ...pd.mapped_ins.map((m) => m.panel_jack_id),
      ...pd.midi_maps.set.map((m) => m.panel_knob_id),
    ]);
    const syncCcs = Array.from({ length: MM_SYNC_OUTPUTS }, (_, o) =>
      MM_SYNC_CONTROLS.map((control) => syncCc(control, o)),
    ).flat();
    for (const cc of [
      ...syncCcs,
      ...syncCcs.map((c) => c + MM_FINE_CC_OFFSET),
      MM_SYNC_RAMP_CC,
      MM_SYNC_MARK_CC,
      MM_SYNC_JACKS_CC,
    ]) {
      expect(used.has(CC_SOURCE_BASE + cc)).toBe(false);
    }
    expect(used.has(SYNC_RAMP_PANEL_IN)).toBe(false);
  });

  it('puts the asked-for volts on each jack, and on no other', () => {
    for (let jack = 0; jack < MM_JACK_COUNT; jack++) {
      for (const v of [-5, -0.4, 0, 0.5, 1, 5]) {
        const mm = runPatch(text());
        mm.receive(zeroLine());
        for (let j = 0; j < MM_JACK_COUNT; j++) mm.receive(setVolts(j, 0));
        mm.receive(setVolts(jack, v));
        for (let j = 0; j < MM_JACK_COUNT; j++) {
          expect(Math.abs(mm.volts(j) - (j === jack ? v : 0))).toBeLessThanOrEqual(MM_STEP_V);
        }
      }
    }
  });

  it('rests at 0 V when it loads, and again when the USB cable is pulled', () => {
    const mm = runPatch(text());
    for (let j = 0; j < MM_JACK_COUNT; j++) expect(mm.volts(j)).toBeCloseTo(0, 9);
    mm.receive(zeroLine());
    for (let j = 0; j < MM_JACK_COUNT; j++) mm.receive(setVolts(j, 5));
    expect(mm.volts(4)).toBeCloseTo(5, 6);
    mm.unplugUsb();
    for (let j = 0; j < MM_JACK_COUNT; j++) expect(mm.volts(j)).toBeCloseTo(0, 9);
  });

  it('a fixed -5 V shift would not: the reason for the zero line', () => {
    // The control. Turn every jack's channel-1 Shift to -5 V, as first drawn.
    const shifted = text().replace(/param_id: 1\n(\s+)value: 0\.5\n/g, 'param_id: 1\n$1value: 0.236842\n');
    expect(shifted).not.toBe(text());
    expect(runPatch(shifted).volts(0)).toBeCloseTo(-5, 3);
  });

  it('agrees with the fake MetaModule on every jack, 14-bit CC on or off', () => {
    for (const fourteenBit of [true, false]) {
      const mm = runPatch(text(), { fourteenBit });
      const fake = createFakeMetaModule({ fourteenBit });
      const both = (bytes: Uint8Array): void => {
        mm.receive(bytes);
        fake.receive(bytes);
      };
      both(zeroLine());
      for (let i = 0; i < 200; i++) {
        both(setVolts(i % MM_JACK_COUNT, -5 + ((i * 0.731) % 10)));
        for (let j = 0; j < MM_JACK_COUNT; j++) expect(mm.volts(j)).toBeCloseTo(fake.volts(j), 6);
      }
    }
  });

  it('follows the real sender', () => {
    const mm = runPatch(text());
    let now = 1000;
    const sender = createMmSender({
      nowMs: () => now,
      ctxTimeS: () => now / 1000,
      sampleRate: 48000,
      outputDelayS: () => 0,
      delayMs: () => 0,
      setTimer: () => 0,
      clearTimer: () => {},
    });
    sender.setPort({ id: 'p', send: (bytes) => mm.receive(bytes) });
    sender.pushAll();
    for (let i = 0; i <= 100; i++) {
      now += 5;
      sender.changes({ frames: [now * 48], jacks: [6], numbers: [voltsToNumber(i / 100)] });
      expect(Math.abs(mm.volts(6) - i / 100)).toBeLessThanOrEqual(MM_STEP_V);
    }
  });

  it('answers all 128 pings with the value it was sent, and says nothing else', () => {
    const mm = runPatch(text());
    mm.replies();
    for (let v = 1; v <= 128; v++) {
      mm.receive(plainCc(MM_PING_CC, v % 128));
      expect([...mm.replies()]).toEqual([[103, v % 128]]);
    }
  });

  it('the spare control for the other kind of ping moves no jack', () => {
    const mm = runPatch(text());
    mm.receive(zeroLine());
    mm.receive(setVolts(0, 1));
    const before = mm.volts(0);
    for (const v of [0, 64, 127]) {
      mm.receive(plainCc(MM_FEEDBACK_PING_CC, v));
      expect(mm.volts(0)).toBeCloseTo(before, 9);
    }
  });
});

describe('the bench patch', () => {
  it('sends knob A on CC 105 and In 1 on CC 106', () => {
    const mm = runPatch(read(BENCH_PATCH_FILE));
    mm.turnKnob(0, 0);
    mm.panelIn(0, -5);
    const low = mm.replies();
    expect(low.get(105)).toBe(0);
    expect(low.get(106)).toBe(0);
    mm.turnKnob(0, 1);
    mm.panelIn(0, 5);
    const high = mm.replies();
    expect(high.get(105)).toBe(121); // 9.5 V of 10
    expect(high.get(106)).toBe(127);
    mm.panelIn(0, 0);
    expect(mm.replies().get(106)).toBe(64);
  });

  it('answers a ping, and drives no jack', () => {
    const mm = runPatch(read(BENCH_PATCH_FILE));
    mm.receive(plainCc(MM_PING_CC, 5));
    expect(mm.replies().get(103)).toBe(5);
    expect(mm.pd.mapped_outs).toEqual([]);
  });
});

describe('the sync patch (what it draws is in sync-patch.test.ts)', () => {
  it('listens to the ramp, the ping and its own controls, and to nothing else', () => {
    const { pd } = runPatch(read(SYNC_PATCH_FILE));
    const ids = pd.mapped_ins.map((m) => m.panel_jack_id).sort((a, b) => a - b);
    // In 2, then CCs 14 to 19, 29 to 31, 102 and 107 to 109. Written out on purpose.
    expect(ids).toEqual([1, 526, 527, 528, 529, 530, 531, 541, 542, 543, 614, 619, 620, 621]);
    expect(pd.mapped_outs.map((m) => m.panel_jack_id)).toEqual([0, 1, 2]);
    expect([pd.suggested_samplerate, pd.suggested_blocksize]).toEqual([96000, 16]);
  });
});

describe('the sync patch with jacks', () => {
  it('is the sync patch, module for module and cable for cable, with more after it', () => {
    const small = runPatch(read(SYNC_PATCH_FILE)).pd;
    const big = runPatch(read(SYNC_JACKS_PATCH_FILE)).pd;
    const count = Object.keys(small.module_slugs).length;
    expect(Object.values(big.module_slugs).slice(0, count)).toEqual(Object.values(small.module_slugs));
    expect(big.int_cables.slice(0, small.int_cables.length)).toEqual(small.int_cables);
    expect(big.static_knobs.slice(0, small.static_knobs.length)).toEqual(small.static_knobs);
    expect(big.mapped_outs.slice(0, 3)).toEqual(small.mapped_outs);
    expect(big.midi_maps).toEqual(small.midi_maps);
    // Nothing added reaches back into the part that draws.
    const ping = 20;
    for (const c of big.int_cables.slice(small.int_cables.length)) {
      for (const i of c.ins) expect(i.module_id).toBeGreaterThanOrEqual(count);
    }
    for (const map of big.mapped_ins) {
      const before = small.mapped_ins.find((m) => m.panel_jack_id === map.panel_jack_id)?.ins ?? [];
      for (const i of map.ins) {
        const known = before.some((b) => b.module_id === i.module_id && b.jack_id === i.jack_id);
        expect(known || i.module_id >= count || i.module_id === ping).toBe(true);
      }
    }
  });

  it('also listens to jacks 4 to 8 and the zero line, and to no other jack', () => {
    const ids = (file: string): number[] =>
      runPatch(read(file)).pd.mapped_ins.map((m) => m.panel_jack_id);
    const extra = ids(SYNC_JACKS_PATCH_FILE).filter((id) => !ids(SYNC_PATCH_FILE).includes(id));
    // CCs 23 to 28. Written out on purpose.
    expect(extra).toEqual([535, 536, 537, 538, 539, 540]);
  });

  it('puts the asked-for volts on Out 4 to 8, each on its own, and 0 V before that', () => {
    const jacks = [3, 4, 5, 6, 7];
    for (const jack of jacks) {
      for (const v of [-5, -0.4, 0, 0.5, 1, 5]) {
        const mm = runPatch(read(SYNC_JACKS_PATCH_FILE));
        for (const j of jacks) expect(mm.volts(j)).toBeCloseTo(0, 9);
        mm.receive(zeroLine());
        for (let j = 0; j < MM_JACK_COUNT; j++) mm.receive(setVolts(j, j < 3 ? 5 : 0));
        mm.receive(setVolts(jack, v));
        for (const j of jacks) {
          expect(Math.abs(mm.volts(j) - (j === jack ? v : 0))).toBeLessThanOrEqual(MM_STEP_V);
        }
        mm.unplugUsb();
        for (const j of jacks) expect(mm.volts(j)).toBeCloseTo(0, 9);
      }
    }
  });
});

describe('the scope patch', () => {
  /** What each Out is, worked back through the file by the modules' own maths:
   *  PhasorGen.cpp, PhasorToWaveforms.cpp and SISMCore.cc. */
  function outs(text: string) {
    const { pd } = runPatch(text);
    const knob = (module: number, param: number): number =>
      pd.static_knobs.find((k) => k.module_id === module && k.param_id === param)!.value;
    const into = (module: number, jack: number): JackRef | undefined =>
      pd.int_cables.find((c) => c.ins.some((i) => i.module_id === module && i.jack_id === jack))?.out;
    return pd.mapped_outs.map(({ panel_jack_id: panel, out }) => {
      const slug = pd.module_slugs[String(out.module_id)];
      if (slug === '4msCompany:SISM') {
        const [gain, shift] = [0, 1].map((p) => 2 * knob(out.module_id, out.jack_id * 2 + p) - 1);
        return { panel, kind: 'through', gain, shift };
      }
      expect(slug).toBe('HetrickCV:PhasorToWaveforms');
      const phasor = into(out.module_id, 0)!;
      expect(pd.module_slugs[String(phasor.module_id)]).toBe('HetrickCV:PhasorGen');
      const freq = 2 * knob(phasor.module_id, 0) - 1;
      const octaves = into(phasor.module_id, 5);
      const volts = octaves ? 9.5 * (2 * knob(octaves.module_id, octaves.jack_id * 2 + 1) - 1) : 0;
      const hz = knob(phasor.module_id, 10) === 1
        ? 261.6256 * 2 ** (freq * 4.5 + volts)
        : 2 ** (freq * 9 + 1 + volts);
      return { panel, kind: out.jack_id === 5 ? 'sine' : out.jack_id === 9 ? 'square' : '?', hz };
    });
  }

  it('plays each tone within a hertz, the square, and In 1 as it is', () => {
    const got = outs(read(SCOPE_PATCH_FILE));
    // Written out on purpose: these are the jacks and tones on the checklist.
    const wanted = [
      ['sine', 1000], ['sine', 15734], ['sine', 31469], ['sine', 40000], ['sine', 45000], ['square', 60],
    ] as const;
    wanted.forEach(([kind, hz], i) => {
      expect(got[i]).toMatchObject({ panel: i, kind });
      expect(Math.abs(got[i]!.hz! - hz)).toBeLessThan(1);
    });
    expect(got.slice(6)).toEqual([{ panel: 6, kind: 'through', gain: 1, shift: 0 }]);
  });

  it('needs no knob, no MIDI and no app', () => {
    const { pd } = runPatch(read(SCOPE_PATCH_FILE));
    expect(pd.mapped_ins.map((m) => m.panel_jack_id)).toEqual([0]);
    expect(pd.mapped_knobs[0]!.set).toEqual([]);
    expect([pd.suggested_samplerate, pd.suggested_blocksize]).toEqual([96000, 16]);
  });
});
