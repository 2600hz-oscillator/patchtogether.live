import { describe, expect, it } from 'vitest';
import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
import {
  arrangeTimelineView,
  findArrangeBlock,
  playheadPct,
  printView,
  rulerStep,
  sceneChainItems,
} from './clipplayer-arrange-view';

const data = (d: Record<string, unknown>) => d as unknown as ClipPlayerData;

describe('arrange tab — the timeline', () => {
  it('an empty arrangement is one empty bar', () => {
    const v = arrangeTimelineView(undefined);
    expect(v.lengthBeats).toBe(4);
    expect(v.bars).toBe(1);
    expect(v.blocks).toEqual([]);
    expect(v.ruler).toEqual([{ bar: 1, leftPct: 0 }]);
  });

  it('places each block by its start and its length', () => {
    const v = arrangeTimelineView(
      data({
        arrangement: {
          events: [
            { beat: 0, lane: 0, slot: 0 },
            { beat: 8, lane: 0, slot: 1 },
            { beat: 4, lane: 2, slot: 5 },
          ],
          lengthBeats: 16,
          loop: true,
        },
      }),
    );
    expect(v.bars).toBe(4);
    expect(v.barPct).toBe(25);
    expect(v.blocks.map((b) => [b.lane, b.slot, b.leftPct, b.widthPct, b.firstBar, b.lastBar])).toEqual([
      [0, 0, 0, 50, 1, 2],
      [0, 1, 50, 50, 3, 4],
      [2, 5, 25, 75, 2, 4],
    ]);
    expect(new Set(v.blocks.map((b) => b.key)).size).toBe(3);
  });

  it('a stop ends the block before it and draws nothing itself', () => {
    const v = arrangeTimelineView(
      data({
        arrangement: {
          events: [
            { beat: 0, lane: 1, slot: 3 },
            { beat: 4, lane: 1, slot: 'stop' },
          ],
          lengthBeats: 8,
          loop: true,
        },
      }),
    );
    expect(v.blocks).toHaveLength(1);
    expect(v.blocks[0]).toMatchObject({ lane: 1, slot: 3, leftPct: 0, widthPct: 50 });
  });

  it('a launch at the very end of the loop has no room and is not drawn', () => {
    const v = arrangeTimelineView(
      data({ arrangement: { events: [{ beat: 8, lane: 0, slot: 0 }], lengthBeats: 8, loop: true } }),
    );
    expect(v.blocks).toEqual([]);
  });

  it('an open-length arrangement runs to the bar after its last launch', () => {
    const v = arrangeTimelineView(
      data({ arrangement: { events: [{ beat: 0, lane: 0, slot: 0 }, { beat: 9, lane: 0, slot: 1 }], lengthBeats: 0 } }),
    );
    expect(v.lengthBeats).toBe(12);
    expect(v.bars).toBe(3);
  });

  it('garbage in the arrangement field reads as empty', () => {
    expect(arrangeTimelineView(data({ arrangement: 'nope' })).blocks).toEqual([]);
    expect(arrangeTimelineView(data({ arrangement: { events: [{ beat: -1, lane: 99, slot: 'x' }] } })).blocks).toEqual([]);
  });

  it('the ruler never prints more than eight bar numbers', () => {
    expect(rulerStep(1)).toBe(1);
    expect(rulerStep(8)).toBe(1);
    expect(rulerStep(9)).toBe(2);
    expect(rulerStep(16)).toBe(2);
    expect(rulerStep(17)).toBe(4);
    expect(rulerStep(64)).toBe(8);
    for (const bars of [1, 3, 8, 9, 16, 31, 64, 200]) {
      const v = arrangeTimelineView(data({ arrangement: { events: [], lengthBeats: bars * 4 } }));
      expect(v.ruler.length, `${bars} bars`).toBeLessThanOrEqual(8);
      expect(v.ruler[0]).toEqual({ bar: 1, leftPct: 0 });
    }
    const sixteen = arrangeTimelineView(data({ arrangement: { events: [], lengthBeats: 64 } }));
    expect(sixteen.ruler.map((r) => r.bar)).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
  });

  it('finds the selected block again, or nothing once it is gone', () => {
    const v = arrangeTimelineView(
      data({ arrangement: { events: [{ beat: 4, lane: 3, slot: 2 }], lengthBeats: 16 } }),
    );
    expect(findArrangeBlock(v, { lane: 3, startBeat: 4 })?.slot).toBe(2);
    expect(findArrangeBlock(v, { lane: 3, startBeat: 8 })).toBeNull();
    expect(findArrangeBlock(v, { lane: 2, startBeat: 4 })).toBeNull();
    expect(findArrangeBlock(v, null)).toBeNull();
  });
});

describe('arrange tab — the playhead', () => {
  it('wraps song time into the loop', () => {
    expect(playheadPct(0, 16)).toBe(0);
    expect(playheadPct(4, 16)).toBe(25);
    expect(playheadPct(20, 16)).toBe(25);
  });
  it('sits at the start when there is nothing to measure against', () => {
    expect(playheadPct(5, 0)).toBe(0);
    expect(playheadPct(Number.NaN, 16)).toBe(0);
  });
});

describe('arrange tab — the scene chain', () => {
  const d = data({ sceneRepeats: { '0': 4, '3': 2 } });

  it('shows ∞ for a scene that repeats forever and ×N for a count', () => {
    const items = sceneChainItems(d, null);
    expect(items).toHaveLength(16);
    expect(items.map((i) => i.label)).toEqual(['×4', '∞', '∞', '×2', ...new Array(12).fill('∞')]);
    expect(items.every((i) => !i.counting)).toBe(true);
  });

  it('paints progress on the scene that is counting, and only on it', () => {
    const items = sceneChainItems(d, { slot: 0, done: 1 });
    expect(items[0]).toMatchObject({ counting: true, label: '2/4', count: 4 });
    expect(items[3]).toMatchObject({ counting: false, label: '×2' });
  });

  it('the first pass reads 1/N and the last reads N/N', () => {
    expect(sceneChainItems(d, { slot: 0, done: 0 })[0]!.label).toBe('1/4');
    expect(sceneChainItems(d, { slot: 0, done: 3 })[0]!.label).toBe('4/4');
    expect(sceneChainItems(d, { slot: 0, done: 9 })[0]!.label).toBe('4/4');
  });

  it('a scene set to repeat forever never counts, whatever the engine reports', () => {
    const items = sceneChainItems(d, { slot: 1, done: 5 });
    expect(items[1]).toMatchObject({ counting: false, label: '∞' });
  });

  it('no scene counts when the engine reports none', () => {
    expect(sceneChainItems(d, { slot: -1, done: 0 }).some((i) => i.counting)).toBe(false);
  });
});

describe('arrange tab — the printed song', () => {
  it('says empty when nothing is printed', () => {
    expect(printView(undefined)).toMatchObject({ hasAny: false, summary: 'empty' });
    expect(printView(data({ song: { notes: {}, auto: {} } })).hasAny).toBe(false);
  });

  it('counts bars and notes across every lane', () => {
    const ev = (beat: number) => ({ beat, midi: 60, velocity: 100, lengthBeats: 1 });
    const v = printView(
      data({
        song: {
          v: 1,
          lengthBeats: 0,
          loop: true,
          notes: { '0': { events: [ev(0), ev(4), ev(17)] }, '3': { events: [ev(2)] } },
        },
      }),
    );
    expect(v).toMatchObject({ hasAny: true, notes: 4, bars: 5, summary: '5 bars · 4 notes' });
  });

  it('says "1 bar" and "1 note", not "1 bars"', () => {
    const v = printView(
      data({
        song: {
          v: 1,
          lengthBeats: 4,
          loop: true,
          notes: { '0': { events: [{ beat: 0, midi: 60, velocity: 100, lengthBeats: 1 }] } },
        },
      }),
    );
    expect(v.summary).toBe('1 bar · 1 note');
  });
});
