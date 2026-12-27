import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LANE_NAME_PX, NAME_FLOOR_PX, laneNamePx } from './lane-name';

describe('the size of a module name on the canvas', () => {
  it('leaves the name alone while it is readable', () => {
    for (const z of [0.7, 0.8, 1, 1.3, 2]) expect(laneNamePx(z)).toBeNull();
  });

  it('never draws a name under the floor, and never far over it', () => {
    for (let i = 200; i <= 2000; i++) {
      const z = i / 1000;
      const onScreen = (laneNamePx(z) ?? LANE_NAME_PX) * z;
      expect(onScreen, `zoom ${z}`).toBeGreaterThanOrEqual(NAME_FLOOR_PX - 0.01);
      if (z < 0.68) expect(onScreen, `zoom ${z}`).toBeLessThan(12.6);
    }
  });

  it('changes in steps, so a pinch does not restyle every tile on every frame', () => {
    const sizes = new Set<number | null>();
    for (let i = 200; i <= 700; i++) sizes.add(laneNamePx(i / 1000));
    expect(sizes.size).toBeLessThanOrEqual(12);
  });

  it('a zoom that is not a number changes nothing', () => {
    for (const z of [NaN, Infinity, 0, -1]) expect(laneNamePx(z)).toBeNull();
  });

  it('agrees with the stylesheet', () => {
    const css = readFileSync(new URL('../../styles/tokens.css', import.meta.url), 'utf8');
    expect(css).toContain(`--t-title-compact: ${LANE_NAME_PX}px;`);
    expect(css).toContain(`--text-floor: ${NAME_FLOOR_PX}px;`);
  });
});
