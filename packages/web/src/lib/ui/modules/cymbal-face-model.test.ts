// cymbal-face-model — the numbers behind the CYMBAL faceplate's picture.
//
// The hero panel draws three decay curves. A picture like that is only worth
// having if it is TRUE, so this file does two things:
//
//   1. holds the pure model to its own laws (the warp, the dB scale, the
//      fallbacks, which sound is selected), and
//   2. renders the REAL processor and checks that the ring time the picture
//      shows is the ring time you hear.
//
// (2) is the part a mirror cannot fake: the model imports the worklet core's
// laws, but nothing forces the core's per-sample loop to obey them except a
// test that listens.

import { describe, it, expect, beforeAll } from 'vitest';
import { cymbalDef } from '$lib/audio/modules/cymbal';
import { CYMBAL_DEFAULTS, type CymbalParams } from '../../../../../dsp/src/lib/cymbal-dsp';
import {
  CYMBAL_GRAPH_FLOOR_DB,
  CYMBAL_GRAPH_WINDOWS_MS,
  CYMBAL_PARAM_FIELDS,
  CYMBAL_VOICE_NAMES,
  cymbalFaceParams,
  cymbalGraph,
  cymbalGraphTicks,
  cymbalLevelAt,
  cymbalRingMs,
  levelToY,
  unwarpX,
  warpX,
  type CymbalVoiceName,
} from './cymbal-face-model';

const defaults = (): CymbalParams => cymbalFaceParams(() => undefined).core;
const withParams = (over: Record<string, number>) => cymbalFaceParams((id) => over[id]);

describe('cymbal-face-model — the def and the core describe the same voice', () => {
  it('maps every def param except VOICE onto a core field, one to one', () => {
    const mapped = Object.keys(CYMBAL_PARAM_FIELDS).sort();
    expect(mapped).toEqual(cymbalDef.params.map((p) => p.id).filter((id) => id !== 'voice').sort());
    const fields = Object.values(CYMBAL_PARAM_FIELDS);
    expect(new Set(fields).size, 'two params feeding one core field').toBe(fields.length);
    // …and the only core field no knob feeds is the pitch CV.
    const unfed = Object.keys(CYMBAL_DEFAULTS).filter((f) => !fields.includes(f as never));
    expect(unfed).toEqual(['pitchCv']);
  });

  it('the def’s defaults ARE the core’s defaults', () => {
    // Three places state these numbers: the def, the worklet's param table
    // (held to the def in cymbal.test.ts) and the core. This closes the loop.
    const core = defaults();
    for (const [id, field] of Object.entries(CYMBAL_PARAM_FIELDS)) {
      expect(core[field], `${id} → ${field}`).toBe(CYMBAL_DEFAULTS[field]);
    }
    expect(core.pitchCv).toBe(0);
  });

  it('reads live values, and falls back to the default for anything unset or not finite', () => {
    const live = withParams({ color: 3000, open_decay: Number.NaN }).core;
    expect(live.color).toBe(3000);
    expect(live.openDecay).toBe(CYMBAL_DEFAULTS.openDecay);
  });

  it('selects the sound at the same thresholds the worklet uses', () => {
    const pick = (voice: number): CymbalVoiceName => withParams({ voice }).selected;
    expect(pick(0)).toBe('closed');
    expect(pick(0.49)).toBe('closed');
    expect(pick(0.5)).toBe('open');
    expect(pick(1)).toBe('open');
    expect(pick(1.49)).toBe('open');
    expect(pick(1.5)).toBe('crash');
    expect(pick(2)).toBe('crash');
    expect(cymbalFaceParams(() => undefined).selected, 'a fresh cymbal').toBe('closed');
  });
});

describe('cymbal-face-model — the level curves', () => {
  it('a hat starts at full level; a crash with BLOOM swells up to it', () => {
    const p = defaults();
    expect(cymbalLevelAt('closed', 0, p)).toBeCloseTo(1, 6);
    expect(cymbalLevelAt('open', 0, p)).toBeCloseTo(1, 6);
    expect(cymbalLevelAt('crash', 0, p), 'BLOOM is 25 ms at the defaults').toBeLessThan(0.05);
    const peak = Math.max(...[10, 20, 30, 40, 60, 80].map((t) => cymbalLevelAt('crash', t, p)));
    expect(peak).toBeGreaterThan(0.7);
    // No bloom → the crash starts at full level like the hats.
    expect(cymbalLevelAt('crash', 0, { ...p, bloom: 0 })).toBeCloseTo(1, 6);
  });

  it('every curve falls once it has peaked, and never rises again', () => {
    const p = defaults();
    for (const voice of CYMBAL_VOICE_NAMES) {
      let prev = Infinity;
      let peaked = false;
      for (let t = 0; t <= 4000; t += 2) {
        const v = cymbalLevelAt(voice, t, p);
        if (peaked) expect(v, `${voice} rose again at ${t} ms`).toBeLessThanOrEqual(prev + 1e-12);
        else if (v < prev && prev !== Infinity) peaked = true;
        prev = v;
      }
    }
  });

  it('with DAMP at 0 a sound rings for exactly the time on its decay knob', () => {
    // DAMP 0 → all three bands share the knob's time, and the knob is defined
    // as the time to −60 dB, which is the graph's floor.
    const p = { ...defaults(), damp: 0, bloom: 0 };
    expect(cymbalRingMs('closed', p)).toBeCloseTo(p.closedDecay, 3);
    expect(cymbalRingMs('open', p)).toBeCloseTo(p.openDecay, 3);
    expect(cymbalRingMs('crash', p)).toBeCloseTo(p.crashDecay, 2);
  });

  it('DAMP shortens what you hear, never lengthens it, and the three stay in order', () => {
    const p = defaults();
    const dry = { ...p, damp: 0 };
    for (const voice of CYMBAL_VOICE_NAMES) {
      expect(cymbalRingMs(voice, p)).toBeLessThan(cymbalRingMs(voice, dry));
      expect(cymbalRingMs(voice, { ...p, damp: 1 })).toBeLessThan(cymbalRingMs(voice, p));
    }
    expect(cymbalRingMs('closed', p)).toBeLessThan(cymbalRingMs('open', p));
    expect(cymbalRingMs('open', p)).toBeLessThan(cymbalRingMs('crash', p));
  });

  it('each decay knob moves its own curve and leaves the other two alone', () => {
    const base = defaults();
    const cases: [keyof CymbalParams, CymbalVoiceName][] = [
      ['closedDecay', 'closed'],
      ['openDecay', 'open'],
      ['crashDecay', 'crash'],
    ];
    for (const [field, voice] of cases) {
      const longer = { ...base, [field]: base[field] * 2 };
      for (const other of CYMBAL_VOICE_NAMES) {
        const ratio = cymbalRingMs(other, longer) / cymbalRingMs(other, base);
        if (other === voice) expect(ratio, `${field} on ${other}`).toBeGreaterThan(1.7);
        else expect(ratio, `${field} leaked onto ${other}`).toBe(1);
      }
    }
  });

  it('the crash-only controls move the crash curve and never a hat curve', () => {
    const base = defaults();
    const moved = { ...base, bloom: 120, wash: 1, crashTune: 5 };
    for (const t of [0, 10, 50, 200, 800]) {
      expect(cymbalLevelAt('closed', t, moved)).toBe(cymbalLevelAt('closed', t, base));
      expect(cymbalLevelAt('open', t, moved)).toBe(cymbalLevelAt('open', t, base));
    }
    expect(cymbalLevelAt('crash', 30, moved)).not.toBe(cymbalLevelAt('crash', 30, base));
  });
});

describe('cymbal-face-model — the plot', () => {
  it('the time warp and its inverse agree, and the warp gives the first tenth of the time a third of the width', () => {
    for (const w of CYMBAL_GRAPH_WINDOWS_MS) {
      for (const x of [0, 0.1, 0.25, 0.5, 0.9, 1]) expect(warpX(unwarpX(x, w), w)).toBeCloseTo(x, 12);
      expect(warpX(w / 10, w)).toBeCloseTo(Math.sqrt(0.1), 12);
      expect(warpX(w * 3, w), 'clamped past the window').toBe(1);
      expect(warpX(-5, w)).toBe(0);
    }
  });

  it('the level scale is dB: full level at the top, the floor at the bottom, half way at half the dB', () => {
    expect(levelToY(1)).toBe(1);
    expect(levelToY(0)).toBe(0);
    expect(levelToY(Math.pow(10, CYMBAL_GRAPH_FLOOR_DB / 20))).toBeCloseTo(0, 12);
    expect(levelToY(Math.pow(10, CYMBAL_GRAPH_FLOOR_DB / 40))).toBeCloseTo(0.5, 12);
    expect(levelToY(1e-9), 'below the floor clamps').toBe(0);
    expect(levelToY(3), 'above full level clamps').toBe(1);
  });

  it('the axis ticks print the time that really falls under them', () => {
    expect(cymbalGraphTicks(2000)).toEqual([
      { x: 0.25, ms: 125 },
      { x: 0.5, ms: 500 },
      { x: 0.75, ms: 1125 },
    ]);
    // The window button's probe relies on this: a different window prints
    // different labels.
    expect(cymbalGraphTicks(8000).map((t) => t.ms)).toEqual([500, 2000, 4500]);
  });

  it('the graph is the three curves on one x axis, inside the plot', () => {
    const g = cymbalGraph(cymbalFaceParams(() => undefined), 2000, 80);
    expect(g.points).toHaveLength(81);
    expect(g.points[0]!.x).toBe(0);
    expect(g.points.at(-1)!.x).toBe(1);
    for (const p of g.points) {
      for (const name of CYMBAL_VOICE_NAMES) {
        expect(p[name]).toBeGreaterThanOrEqual(0);
        expect(p[name]).toBeLessThanOrEqual(1);
      }
    }
    // At a quarter of the width (125 ms) the closed hat is gone, the open hat
    // is fading and the crash is near full.
    const quarter = g.points[20]!;
    expect(quarter.closed).toBe(0);
    expect(quarter.open).toBeGreaterThan(0.3);
    expect(quarter.crash).toBeGreaterThan(quarter.open);
  });

  it('marks where the SELECTED sound reaches silence, and omits the mark when that is off the plot', () => {
    const closed = cymbalGraph(withParams({ voice: 0 }), 2000);
    expect(closed.selected).toBe('closed');
    expect(closed.ringX).toBeCloseTo(warpX(cymbalRingMs('closed', defaults()), 2000), 9);

    const crash = cymbalGraph(withParams({ voice: 2 }), 2000);
    expect(crash.selected).toBe('crash');
    expect(crash.ringX).not.toBeNull();

    // The longest crash the knob allows: off a 2 s plot, on the 8 s one.
    const longest = { voice: 2, crash_decay: 8000 };
    expect(cymbalGraph(withParams(longest), 2000).ringX, 'ends beyond a 2 s window').toBeNull();
    expect(cymbalGraph(withParams(longest), 8000).ringX, 'the long window exists to show it').not.toBeNull();
  });

  it('moving a decay knob moves the drawn curve (the picture is live, not a stock image)', () => {
    const a = cymbalGraph(withParams({}), 2000, 40);
    const b = cymbalGraph(withParams({ open_decay: 2000 }), 2000, 40);
    expect(b.points.map((p) => p.open)).not.toEqual(a.points.map((p) => p.open));
    expect(b.points.map((p) => p.closed)).toEqual(a.points.map((p) => p.closed));
  });
});

// ── THE PICTURE AGAINST THE SOUND ────────────────────────────────────────────

const SR = 48000;
const BLOCK = 128;
type Proc = {
  process: (i: Float32Array[][], o: Float32Array[][], p: Record<string, Float32Array>) => boolean;
};

describe('cymbal-face-model ↔ the real processor — the drawn ring time is the heard ring time', () => {
  let Ctor: new () => Proc;

  beforeAll(async () => {
    (globalThis as unknown as { sampleRate: number }).sampleRate = SR;
    const g = globalThis as unknown as { registerProcessor?: (n: string, c: new () => Proc) => void };
    const prev = g.registerProcessor;
    let registered: (new () => Proc) | null = null;
    g.registerProcessor = (_n, ctor) => {
      registered = ctor;
    };
    await import('../../../../../dsp/src/cymbal');
    g.registerProcessor = prev;
    if (!registered) throw new Error('cymbal processor did not register');
    Ctor = registered;
  });

  const INPUT: Record<CymbalVoiceName, number> = { closed: 1, open: 2, crash: 3 };
  const AT = Math.round(0.05 * SR);
  const PULSE_N = Math.round(0.005 * SR);

  const HOP_MS = 5;

  /** How long one hit stays above the graph's floor: the last 5 ms RMS hop of
   *  the two-channel power that is still within 60 dB of the loudest hop. */
  function heardRingMs(voice: CymbalVoiceName, over: Record<string, number>, seconds: number): number {
    const proc = new Ctor();
    const total = Math.round(SR * seconds);
    const power = new Float32Array(total);
    const params: Record<string, Float32Array> = {};
    for (const p of cymbalDef.params) params[p.id] = new Float32Array([over[p.id] ?? p.defaultValue]);
    for (let g = 0; g < total; g += BLOCK) {
      const len = Math.min(BLOCK, total - g);
      const inputs: Float32Array[][] = [];
      for (let k = 0; k < 7; k++) inputs.push([new Float32Array(len)]);
      const trig = inputs[INPUT[voice]]![0]!;
      for (let i = 0; i < len; i++) trig[i] = g + i >= AT && g + i < AT + PULSE_N ? 1 : 0;
      const l = new Float32Array(len);
      const r = new Float32Array(len);
      proc.process(inputs, [[l, r]], params);
      for (let i = 0; i < len; i++) power[g + i] = (l[i]! * l[i]! + r[i]! * r[i]!) / 2;
    }
    const hop = Math.round((HOP_MS / 1000) * SR);
    const env: number[] = [];
    for (let s = AT; s + hop <= total; s += hop) {
      let x = 0;
      for (let i = s; i < s + hop; i++) x += power[i]!;
      env.push(Math.sqrt(x / hop));
    }
    const peak = Math.max(...env);
    const floor = peak * Math.pow(10, CYMBAL_GRAPH_FLOOR_DB / 20);
    for (let i = env.length - 1; i >= 0; i--) if (env[i]! > floor) return (i + 1) * HOP_MS;
    return 0;
  }

  // The picture models the band envelopes. It leaves out what sits around
  // them (the click, the drive, the output bound), so those are turned off
  // here: this checks the envelope law, which is what the picture claims.
  const PLAIN = { snap: 0, drive: 0, level: -6 };

  const cases: { voice: CymbalVoiceName; over: Record<string, number>; seconds: number }[] = [
    { voice: 'closed', over: {}, seconds: 0.6 },
    { voice: 'open', over: {}, seconds: 1.5 },
    { voice: 'crash', over: {}, seconds: 4 },
    { voice: 'closed', over: { closed_decay: 300, damp: 0 }, seconds: 1 },
    { voice: 'open', over: { open_decay: 1500, damp: 1 }, seconds: 3 },
    { voice: 'crash', over: { crash_decay: 900, bloom: 100, wash: 1 }, seconds: 3 },
  ];

  for (const c of cases) {
    const label = Object.entries(c.over).map(([k, v]) => `${k}=${v}`).join(' ') || 'defaults';
    it(`${c.voice} (${label}): heard within 8 % of drawn`, () => {
      const over = { ...PLAIN, ...c.over };
      const drawn = cymbalRingMs(c.voice, cymbalFaceParams((id) => over[id as keyof typeof over]).core);
      const heard = heardRingMs(c.voice, over, c.seconds);
      expect(heard, 'the render must be long enough to contain the whole tail').toBeLessThan(c.seconds * 1000 - 100);
      // Measured on this branch: the six cases land within 6 % (the closed hat
      // is the widest, and most of that is the 5 ms hop against a 47 ms ring,
      // which is why the tolerance has a one-hop floor).
      const tolerance = Math.max(HOP_MS + 1, drawn * 0.08);
      expect(Math.abs(heard - drawn), `drawn ${drawn.toFixed(0)} ms, heard ${heard} ms`).toBeLessThan(tolerance);
    });
  }

  it('NEGATIVE CONTROL: the comparison can fail (a wrong knob does not match)', () => {
    // Without this, the tolerance could be a window so loose that anything
    // passes. Draw the default open hat, listen to one four times longer.
    const drawn = cymbalRingMs('open', defaults());
    const heard = heardRingMs('open', { ...PLAIN, open_decay: 2000 }, 3.5);
    expect(heard / drawn).toBeGreaterThan(2.5);
  });
});
