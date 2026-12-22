// CYMBAL core — the control laws and the body state machine.
//
// What the voice SOUNDS like (every knob at min / mid / max, the three
// articulations, the choke) is proven against the real processor class in
// ../cymbal.test.ts. This file pins the pure functions the faceplate model
// also reads, and the parts of the state machine a rendered buffer cannot
// show directly: idle bodies, the retire rule, the width matrix.

import { describe, it, expect } from 'vitest';
import {
  CYMBAL_BAND_RATIOS,
  CYMBAL_CHOKE_MS,
  CYMBAL_CLOSED,
  CYMBAL_CRASH,
  CYMBAL_DEFAULTS,
  CYMBAL_OPEN,
  CYMBAL_RATIOS,
  cymbalAccentGain,
  cymbalBandDecayMs,
  cymbalBandHz,
  cymbalBandLevelAt,
  cymbalBandMix,
  cymbalBandWeight,
  cymbalBloomMs,
  cymbalBodyControl,
  cymbalBodyRetire,
  cymbalBodyStep,
  cymbalDampFactor,
  cymbalDecayCoeff,
  cymbalMetalComp,
  cymbalOutputControl,
  cymbalQ,
  cymbalRatio,
  cymbalSetChoke,
  cymbalStep,
  cymbalStrike,
  cymbalVoiceDecayMs,
  makeCymbalState,
  type CymbalParams,
} from './cymbal-dsp';

const P = (over: Partial<CymbalParams> = {}): CymbalParams => ({ ...CYMBAL_DEFAULTS, ...over });

describe('cymbal control laws', () => {
  it('a decay coefficient reaches −60 dB in the stated time at every sample rate', () => {
    for (const sr of [44100, 48000, 96000]) {
      for (const ms of [10, 60, 500, 8000]) {
        const n = Math.round((ms / 1000) * sr);
        const level = Math.pow(cymbalDecayCoeff(ms, sr), n);
        expect(20 * Math.log10(level)).toBeCloseTo(-60, 0);
      }
    }
  });

  it('SPREAD 0.5 is exactly the 808 ratio set, and SPREAD only moves the upper five', () => {
    for (let i = 0; i < 6; i++) {
      expect(cymbalRatio(i, 0.5)).toBeCloseTo(CYMBAL_RATIOS[i] as number, 12);
    }
    for (const spread of [0, 0.3, 1]) expect(cymbalRatio(0, spread)).toBe(1);
    for (let i = 1; i < 6; i++) {
      expect(cymbalRatio(i, 0)).toBeGreaterThan(1);
      expect(cymbalRatio(i, 1)).toBeGreaterThan(cymbalRatio(i, 0.5));
      expect(cymbalRatio(i, 0.5)).toBeGreaterThan(cymbalRatio(i, 0));
    }
    // The ratios keep their order, so SPREAD never crosses two oscillators.
    for (const spread of [0, 0.5, 1]) {
      for (let i = 1; i < 6; i++) {
        expect(cymbalRatio(i, spread)).toBeGreaterThan(cymbalRatio(i - 1, spread));
      }
    }
  });

  it('RESO maps to Q on a log scale, and WASH widens it', () => {
    expect(cymbalQ(0)).toBeCloseTo(0.6, 6);
    expect(cymbalQ(1)).toBeCloseTo(14.4, 6);
    expect(cymbalQ(0.5)).toBeCloseTo(Math.sqrt(0.6 * 14.4), 6);
    expect(cymbalQ(0.5, 1)).toBeCloseTo(cymbalQ(0.5) * 0.5, 6);
    // Never narrow enough to be unstable, never below a usable width.
    expect(cymbalQ(-3)).toBeCloseTo(0.6, 6);
    expect(cymbalQ(0, 1)).toBeGreaterThanOrEqual(0.5);
  });

  it('the three bands sit at fixed ratios of COLOR', () => {
    for (let k = 0; k < 3; k++) {
      expect(cymbalBandHz(7000, k)).toBeCloseTo(7000 * (CYMBAL_BAND_RATIOS[k] as number), 6);
    }
    expect(cymbalBandHz(7000, 0)).toBeLessThan(cymbalBandHz(7000, 1));
    expect(cymbalBandHz(7000, 1)).toBeLessThan(cymbalBandHz(7000, 2));
  });

  it('DAMP 0 leaves every band the full decay; DAMP 1 cuts each band up to a quarter of the one below', () => {
    for (let k = 0; k < 3; k++) expect(cymbalDampFactor(0, k)).toBe(1);
    expect(cymbalDampFactor(1, 0)).toBe(1);
    expect(cymbalDampFactor(1, 1)).toBeCloseTo(0.25, 12);
    expect(cymbalDampFactor(1, 2)).toBeCloseTo(0.0625, 12);
    // The low band is the anchor: DAMP never shortens it.
    for (const damp of [0, 0.5, 1]) expect(cymbalDampFactor(damp, 0)).toBe(1);
  });

  it('each articulation reads its own decay knob', () => {
    const p = P({ closedDecay: 40, openDecay: 700, crashDecay: 2500 });
    expect(cymbalVoiceDecayMs(CYMBAL_CLOSED, p)).toBe(40);
    expect(cymbalVoiceDecayMs(CYMBAL_OPEN, p)).toBe(700);
    expect(cymbalVoiceDecayMs(CYMBAL_CRASH, p)).toBe(2500);
    // Accent lengthens the ring by up to 35 %.
    expect(cymbalBandDecayMs(CYMBAL_OPEN, 0, p, 1)).toBeCloseTo(700 * 1.35, 9);
    expect(cymbalBandDecayMs(CYMBAL_OPEN, 0, p, 0)).toBe(700);
    // Higher bands are shorter by the DAMP factor.
    expect(cymbalBandDecayMs(CYMBAL_OPEN, 2, P({ openDecay: 700, damp: 1 }))).toBeCloseTo(700 / 16, 9);
  });

  it('only the crash blooms, and its low band arrives first', () => {
    const p = P({ bloom: 100 });
    for (let k = 0; k < 3; k++) {
      expect(cymbalBloomMs(CYMBAL_CLOSED, k, p)).toBe(0);
      expect(cymbalBloomMs(CYMBAL_OPEN, k, p)).toBe(0);
    }
    expect(cymbalBloomMs(CYMBAL_CRASH, 0, p)).toBeLessThan(cymbalBloomMs(CYMBAL_CRASH, 1, p));
    expect(cymbalBloomMs(CYMBAL_CRASH, 1, p)).toBeLessThan(cymbalBloomMs(CYMBAL_CRASH, 2, p));
    expect(cymbalBloomMs(CYMBAL_CRASH, 2, p)).toBe(100);
  });

  it('BODY and AIR set the outer bands; the mid band is always full; WASH fills the low band', () => {
    expect(cymbalBandMix(0, P({ body: 0.2 }))).toBeCloseTo(0.2, 12);
    expect(cymbalBandMix(1, P({ body: 0, air: 0 }))).toBe(1);
    expect(cymbalBandMix(2, P({ air: 0.9 }))).toBeCloseTo(0.9, 12);
    expect(cymbalBandMix(0, P({ body: 0.2 }), 1)).toBeGreaterThan(0.2);
    expect(cymbalBandMix(0, P({ body: 1 }), 1)).toBe(1);
    // WASH never touches the high band.
    expect(cymbalBandMix(2, P({ air: 0.4 }), 1)).toBeCloseTo(0.4, 12);
  });

  it('a band weight is its mix level times its reach: AIR goes to twice the mid band', () => {
    expect(cymbalBandWeight(1, P())).toBe(1);
    expect(cymbalBandWeight(0, P({ body: 1 }))).toBe(1);
    expect(cymbalBandWeight(2, P({ air: 1 }))).toBe(2);
    expect(cymbalBandWeight(2, P({ air: 0.5 }))).toBe(1);
    expect(cymbalBandWeight(0, P({ body: 0 }))).toBe(0);
  });

  it('the closed-form band envelope: full at the strike, −60 dB at the decay time, a swell for the crash', () => {
    expect(cymbalBandLevelAt(-1, 500, 0)).toBe(0);
    expect(cymbalBandLevelAt(0, 500, 0)).toBe(1);
    expect(20 * Math.log10(cymbalBandLevelAt(500, 500, 0))).toBeCloseTo(-60, 6);
    expect(20 * Math.log10(cymbalBandLevelAt(250, 500, 0))).toBeCloseTo(-30, 6);
    // With a bloom the band starts at nothing, arrives at full level just
    // after the bloom time, and only then starts to decay.
    expect(cymbalBandLevelAt(0, 2000, 100)).toBe(0);
    expect(cymbalBandLevelAt(50, 2000, 100)).toBeGreaterThan(0.7);
    expect(cymbalBandLevelAt(50, 2000, 100)).toBeLessThan(1);
    expect(cymbalBandLevelAt(101.5, 2000, 100)).toBeCloseTo(1, 2);
    expect(cymbalBandLevelAt(300, 2000, 100)).toBeLessThan(cymbalBandLevelAt(150, 2000, 100));
  });

  it('accent is up to +80 % level, and the metal is held level as TUNE moves', () => {
    expect(cymbalAccentGain(0)).toBe(1);
    expect(cymbalAccentGain(1)).toBeCloseTo(1.8, 12);
    expect(cymbalAccentGain(7)).toBeCloseTo(1.8, 12);
    expect(cymbalMetalComp(205)).toBeCloseTo(1, 12);
    expect(cymbalMetalComp(820)).toBeCloseTo(0.5, 12);
    expect(cymbalMetalComp(100)).toBeGreaterThan(1);
  });
});

describe('cymbal body state machine', () => {
  const SR = 48000;

  it('a fresh state has both bodies off', () => {
    const s = makeCymbalState(SR);
    expect(s.hat.active).toBe(false);
    expect(s.crash.active).toBe(false);
    expect(cymbalBodyRetire(s.hat)).toBe(true);
  });

  it('a strike sets the oscillators to TUNE × ratio and turns the body on', () => {
    const s = makeCymbalState(SR);
    const p = P({ tune: 300, spread: 0.5 });
    cymbalStrike(s.hat, CYMBAL_OPEN, 0, p, SR);
    expect(s.hat.active).toBe(true);
    expect(s.hat.voice).toBe(CYMBAL_OPEN);
    for (let i = 0; i < 6; i++) {
      expect((s.hat.inc[i] as number) * SR).toBeCloseTo(300 * (CYMBAL_RATIOS[i] as number), 6);
    }
  });

  it('the crash body is transposed by CRASH TUNE and the hat body is not', () => {
    const s = makeCymbalState(SR);
    const p = P({ tune: 300, crashTune: -12 });
    cymbalStrike(s.hat, CYMBAL_OPEN, 0, p, SR);
    cymbalStrike(s.crash, CYMBAL_CRASH, 0, p, SR);
    expect((s.crash.inc[0] as number) / (s.hat.inc[0] as number)).toBeCloseTo(0.5, 9);
  });

  it('pitch CV transposes oscillators and filters together, one octave per volt', () => {
    const a = makeCymbalState(SR);
    const b = makeCymbalState(SR);
    cymbalStrike(a.hat, CYMBAL_OPEN, 0, P({ color: 3000, pitchCv: 0 }), SR);
    cymbalStrike(b.hat, CYMBAL_OPEN, 0, P({ color: 3000, pitchCv: 1 }), SR);
    expect((b.hat.inc[0] as number) / (a.hat.inc[0] as number)).toBeCloseTo(2, 9);
    // Recover each band's cutoff from its coefficients: g = a2 / a1 = tan(π·fc/sr).
    for (let k = 0; k < 3; k++) {
      const fa = (Math.atan((a.hat.a2[k] as number) / (a.hat.a1[k] as number)) * SR) / Math.PI;
      const fb = (Math.atan((b.hat.a2[k] as number) / (b.hat.a1[k] as number)) * SR) / Math.PI;
      expect(fb / fa).toBeCloseTo(2, 6);
    }
  });

  it('a struck body rings, decays, and retires to exact silence', () => {
    const s = makeCymbalState(SR);
    const p = P({ closedDecay: 20 });
    cymbalOutputControl(s, p, SR);
    cymbalStrike(s.hat, CYMBAL_CLOSED, 0, p, SR);
    const out = new Float32Array(2);
    let peak = 0;
    let retiredAt = -1;
    for (let n = 0; n < SR; n++) {
      cymbalStep(s, out);
      peak = Math.max(peak, Math.abs(out[0] as number));
      if (n % 16 === 15 && cymbalBodyRetire(s.hat)) {
        retiredAt = n;
        break;
      }
    }
    expect(peak).toBeGreaterThan(0.1);
    // −100 dB of a 20 ms (−60 dB) decay is 33 ms; allow the control period.
    expect(retiredAt).toBeGreaterThan(Math.round(0.03 * SR));
    expect(retiredAt).toBeLessThan(Math.round(0.045 * SR));
    expect(s.hat.active).toBe(false);
    expect(Array.from(s.hat.ic1).every((v) => v === 0)).toBe(true);
    expect(Array.from(s.hat.ic2).every((v) => v === 0)).toBe(true);
  });

  it('a re-strike never drops the level, and a softer one never jumps it down', () => {
    const s = makeCymbalState(SR);
    const p = P();
    cymbalStrike(s.hat, CYMBAL_OPEN, 1, p, SR);
    const loud = s.hat.lvl[0] as number;
    expect(loud).toBeCloseTo(1.8, 12);
    for (let n = 0; n < 100; n++) cymbalBodyStep(s.hat);
    const before = s.hat.lvl[0] as number;
    cymbalStrike(s.hat, CYMBAL_CLOSED, 0, p, SR);
    // Unaccented target is 1.0, below the ringing level: the level is kept.
    expect(s.hat.lvl[0] as number).toBe(before);
    expect(s.hat.voice).toBe(CYMBAL_CLOSED);
  });

  it('a held choke pulls a ringing body down 60 dB in CYMBAL_CHOKE_MS', () => {
    const s = makeCymbalState(SR);
    const p = P({ crashDecay: 8000, bloom: 0 });
    cymbalStrike(s.crash, CYMBAL_CRASH, 0, p, SR);
    cymbalSetChoke(s, true);
    const start = s.crash.lvl[0] as number;
    const n = Math.round((CYMBAL_CHOKE_MS / 1000) * SR);
    for (let i = 0; i < n; i++) cymbalBodyStep(s.crash);
    const db = 20 * Math.log10((s.crash.lvl[0] as number) / start);
    expect(db).toBeLessThan(-59);
    expect(db).toBeGreaterThan(-62);
    // Releasing the choke restores the body's own decay; the level does not come back.
    cymbalSetChoke(s, false);
    expect(s.crash.chokeMul).toBe(1);
    expect(s.hat.chokeMul).toBe(1);
  });

  it('the width matrix keeps each channel at the same power, and is mono at 0', () => {
    const s = makeCymbalState(SR);
    for (const width of [0, 0.25, 0.6, 1]) {
      cymbalOutputControl(s, P({ width }), SR);
      expect(s.wa * s.wa + s.wb * s.wb).toBeCloseTo(1, 12);
    }
    cymbalOutputControl(s, P({ width: 0 }), SR);
    expect(s.wa).toBe(s.wb);
    cymbalOutputControl(s, P({ width: 1 }), SR);
    expect(s.wb).toBeCloseTo(0, 12);
  });

  it('DRIVE at 0 is skipped entirely, and its make-up holds a reference peak in place', () => {
    const s = makeCymbalState(SR);
    cymbalOutputControl(s, P({ drive: 0 }), SR);
    expect(s.driveOn).toBe(false);
    for (const drive of [0.2, 0.6, 1]) {
      cymbalOutputControl(s, P({ drive }), SR);
      expect(s.driveOn).toBe(true);
      // A 0.6 peak through the clipper comes out where tanh(0.6) would put it.
      expect(Math.tanh(s.drivePre * 0.6) * s.drivePost).toBeCloseTo(Math.tanh(0.6), 12);
      // And a quiet sample comes out louder than it went in.
      expect(Math.tanh(s.drivePre * 0.01) * s.drivePost).toBeGreaterThan(0.01);
    }
  });

  it('the coefficients stay finite and the filters stable at every corner of the range', () => {
    for (const sr of [22050, 44100, 48000, 96000, 192000]) {
      for (const color of [2000, 12000]) {
        for (const reso of [0, 1]) {
          for (const pitchCv of [-5, 5]) {
            const s = makeCymbalState(sr);
            const p = P({ color, reso, pitchCv, tune: 1000, spread: 1, crashTune: 12, level: 12, drive: 1 });
            cymbalOutputControl(s, p, sr);
            cymbalStrike(s.crash, CYMBAL_CRASH, 1, p, sr);
            cymbalStrike(s.hat, CYMBAL_OPEN, 1, p, sr);
            const out = new Float32Array(2);
            let peak = 0;
            let nonFinite = 0;
            for (let n = 0; n < 4096; n++) {
              cymbalStep(s, out);
              const a = Math.abs(out[0] as number);
              const b = Math.abs(out[1] as number);
              if (!Number.isFinite(a) || !Number.isFinite(b)) nonFinite++;
              peak = Math.max(peak, a, b);
            }
            expect(nonFinite).toBe(0);
            expect(peak).toBeGreaterThan(0.01);
            expect(peak).toBeLessThanOrEqual(1);
            for (let i = 0; i < 6; i++) {
              expect((s.hat.inc[i] as number)).toBeLessThanOrEqual(0.45);
              expect((s.hat.inc[i] as number)).toBeGreaterThan(0);
            }
          }
        }
      }
    }
  });

  it('the per-sample band envelope follows the closed form, with and without a bloom', () => {
    for (const bloom of [0, 40, 150]) {
      const s = makeCymbalState(SR);
      const p = P({ bloom, crashDecay: 900, damp: 0.5, snap: 0 });
      cymbalStrike(s.crash, CYMBAL_CRASH, 0, p, SR);
      let worst = 0;
      for (let n = 0; n < SR; n++) {
        cymbalBodyStep(s.crash);
        if (n % 480 !== 479) continue;
        const tMs = ((n + 1) / SR) * 1000;
        for (let k = 0; k < 3; k++) {
          const want = cymbalBandLevelAt(
            tMs,
            cymbalBandDecayMs(CYMBAL_CRASH, k, p),
            cymbalBloomMs(CYMBAL_CRASH, k, p),
          );
          worst = Math.max(worst, Math.abs((s.crash.lvl[k] as number) - want));
        }
      }
      expect(worst, `bloom ${bloom}`).toBeLessThan(0.01);
    }
  });

  it('body control recomputes from live params while a body rings', () => {
    const s = makeCymbalState(SR);
    cymbalStrike(s.hat, CYMBAL_OPEN, 0, P({ openDecay: 200 }), SR);
    const short = s.hat.dec[0] as number;
    cymbalBodyControl(s.hat, P({ openDecay: 2000 }), SR, false);
    expect(s.hat.dec[0] as number).toBeGreaterThan(short);
  });
});
