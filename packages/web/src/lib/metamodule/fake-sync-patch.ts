// TEST DOUBLE. What our sync patch (pt-sync-1.yml) draws from a field ramp.
//
// One self-contained function with every number typed out and nothing imported,
// for two reasons: a fake that shared the app's constants would agree with them
// however wrong they were, and the browser tests send its source into the page.
// patch-file.test.ts holds it against the real patch file, module by module.
//
// Nothing in the app may import this.

export interface FakeSyncPatch {
  /** One sample. `ramp` is the voltage at In 2; `volts` gives the volts the
   *  MetaModule makes of a CC. Returns Out 1 to Out 3. */
  step(ramp: number, volts: (cc: number) => number): number[];
  /** Fields have been arriving. */
  hasRamp(): boolean;
}

export function createFakeSyncPatch(sampleRate: number): FakeSyncPatch {
  /** How long the outputs go on after the last field. */
  const HOLD_S = 0.17;
  let nearTop = false;
  let quietFor = Infinity;
  const held = [0, 1, 2].map(() => ({ bars: 1, phase: 0, shape: 0, level: 0 }));
  const wrap = (x: number): number => x - Math.floor(x);

  return {
    hasRamp: () => quietFor < HOLD_S,
    step(ramp, volts) {
      // A new field: the ramp has dropped under about 0.19 V. It has to climb
      // past 0.22 V before the next one counts, so noise cannot start a field.
      const wasNearTop = nearTop;
      if (ramp <= 0.19) nearTop = true;
      else if (ramp >= 0.22) nearTop = false;
      if (nearTop && !wasNearTop) {
        quietFor = 0;
        // The only place a control can take effect.
        held.forEach((h, i) => {
          h.bars = Math.floor(1 + (volts(107 + i) * 12.7) / 4);
          h.phase = volts(14 + i) / 10;
          h.shape = volts(17 + i) / 10;
          h.level = volts(29 + i) / 10;
        });
      } else {
        quietFor += 1 / sampleRate;
      }
      const down = wrap(Math.min(1, Math.max(-1, ramp)));
      return held.map((h) => {
        if (quietFor >= HOLD_S) return 0;
        const inBar = wrap(wrap(down * h.bars) + h.phase - 0.5);
        const triangle = Math.abs(1 - 2 * inBar);
        const drawn =
          h.shape > 0.999
            ? Number(triangle > 0.5)
            : Math.min(1, Math.max(0, (triangle - 0.5) / (1 - h.shape) + 0.5));
        return drawn * h.level;
      });
    },
  };
}
