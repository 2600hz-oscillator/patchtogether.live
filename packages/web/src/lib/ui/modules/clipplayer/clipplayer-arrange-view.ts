// What the Arrange tab paints, as plain functions of stored data.
//
// The tab shows three things: the arrangement as a timeline of blocks, the
// scene chain, and the printed song's size. Each is a projection of
// `node.data` through the engine's own readers (`clip-arrange`,
// `clip-scene-repeats`, `clip-song`), so nothing here can disagree with what
// plays. No store import and no engine import: the unit test needs neither.

import {
  arrangeBlocks,
  arrangeLengthBeats,
  coerceArrangeData,
  type ArrangeBlock,
} from '$lib/audio/modules/clip-arrange';
import { CLIP_LANES, SCREEN_CLIP_SLOTS, type ClipPlayerData } from '$lib/audio/modules/clip-types';
import {
  sceneRepeatCount,
  sceneRepeatFlair,
  sceneRepeatProgressFlair,
} from '$lib/audio/modules/clip-scene-repeats';
import {
  songHasContent,
  songLengthBeats,
  songNoteCount,
  type SongData,
} from '$lib/audio/modules/clip-song';

/** Beats in one bar. The arranger counts in 4/4 (`arrangeLengthBeats`'s default). */
const BEATS_PER_BAR = 4;

/** One block on the inline timeline, with where to draw it. */
export interface ArrangeBlockView extends ArrangeBlock {
  /** Stable within one render: lane and start beat name a block uniquely. */
  key: string;
  /** Left edge and width as a percentage of the timeline's width. */
  leftPct: number;
  widthPct: number;
  /** 1-based bars the block covers, for its label: "bars 1–4". */
  firstBar: number;
  lastBar: number;
}

/** The whole timeline. */
export interface ArrangeTimelineView {
  lengthBeats: number;
  bars: number;
  blocks: ArrangeBlockView[];
  /** Bar numbers to print along the ruler, evenly spaced, at most eight. */
  ruler: { bar: number; leftPct: number }[];
  /** Width of one bar as a percentage, for the bar lines. */
  barPct: number;
}

/** Print a bar number every 1, 2, 4, 8… bars so the ruler never carries more
 *  than eight labels however long the arrangement is. */
export function rulerStep(bars: number): number {
  let step = 1;
  while (bars / step > 8) step *= 2;
  return step;
}

export function arrangeTimelineView(data: ClipPlayerData | undefined): ArrangeTimelineView {
  const arr = coerceArrangeData(data?.arrangement);
  const lengthBeats = arrangeLengthBeats(arr, BEATS_PER_BAR);
  const bars = Math.max(1, Math.ceil(lengthBeats / BEATS_PER_BAR));
  const blocks = arrangeBlocks(arr, lengthBeats)
    // A launch at or past the loop's end has no room to play: nothing to draw.
    .filter((b) => b.endBeat > b.startBeat)
    .map((b) => ({
      ...b,
      key: `${b.lane}:${b.startBeat}`,
      leftPct: (b.startBeat / lengthBeats) * 100,
      widthPct: ((b.endBeat - b.startBeat) / lengthBeats) * 100,
      firstBar: Math.floor(b.startBeat / BEATS_PER_BAR) + 1,
      lastBar: Math.max(
        Math.floor(b.startBeat / BEATS_PER_BAR) + 1,
        Math.ceil(b.endBeat / BEATS_PER_BAR),
      ),
    }));
  const step = rulerStep(bars);
  const ruler: { bar: number; leftPct: number }[] = [];
  for (let bar = 0; bar < bars; bar += step) {
    ruler.push({ bar: bar + 1, leftPct: ((bar * BEATS_PER_BAR) / lengthBeats) * 100 });
  }
  return { lengthBeats, bars, blocks, ruler, barPct: (BEATS_PER_BAR / lengthBeats) * 100 };
}

/** Find the block a lane starts at `startBeat`, or null (it was moved, deleted
 *  or re-recorded since it was selected). */
export function findArrangeBlock(
  view: ArrangeTimelineView,
  sel: { lane: number; startBeat: number } | null,
): ArrangeBlockView | null {
  if (!sel) return null;
  return (
    view.blocks.find((b) => b.lane === sel.lane && Math.abs(b.startBeat - sel.startBeat) < 1e-6) ??
    null
  );
}

/** Where the playhead sits, as a percentage of the timeline's width. */
export function playheadPct(songBeat: number, lengthBeats: number): number {
  if (!(lengthBeats > 0) || !Number.isFinite(songBeat)) return 0;
  const wrapped = ((songBeat % lengthBeats) + lengthBeats) % lengthBeats;
  return (wrapped / lengthBeats) * 100;
}

/** What the engine says about the scene that is counting down, read once a
 *  frame: its slot (-1 when no scene is counting) and the passes it has done. */
export interface SceneCounting {
  slot: number;
  done: number;
}

/** One scene of the chain. */
export interface SceneChainItem {
  slot: number;
  /** 0 = repeats forever. */
  count: number;
  /** This scene is counting down right now. */
  counting: boolean;
  /** `∞`, `×N`, or `p/N` while this scene counts. */
  label: string;
}

/** The sixteen scenes with their repeat counts, and progress on the one that is
 *  counting. A scene set to repeat forever never counts, whatever `counting`
 *  says: there is nothing to count down to. */
export function sceneChainItems(
  data: ClipPlayerData | undefined,
  counting: SceneCounting | null,
): SceneChainItem[] {
  const out: SceneChainItem[] = [];
  for (let slot = 0; slot < SCREEN_CLIP_SLOTS; slot++) {
    const count = sceneRepeatCount(data, slot);
    const isCounting = !!counting && counting.slot === slot && count > 0;
    out.push({
      slot,
      count,
      counting: isCounting,
      label: isCounting
        ? sceneRepeatProgressFlair(counting!.done, count)
        : count === 0
          ? '∞'
          : sceneRepeatFlair(count),
    });
  }
  return out;
}

/** The printed song's size. */
export interface PrintView {
  hasAny: boolean;
  bars: number;
  notes: number;
  /** The words after "PRINT · NOTES AS PLAYED ·" in the section's heading. */
  summary: string;
}

export function printView(data: ClipPlayerData | undefined): PrintView {
  const song = data?.song as SongData | undefined;
  const hasAny = songHasContent(song);
  const notes = songNoteCount(song);
  const bars = Math.max(1, Math.round(songLengthBeats(song, BEATS_PER_BAR) / BEATS_PER_BAR));
  return {
    hasAny,
    bars,
    notes,
    summary: hasAny
      ? `${bars} ${bars === 1 ? 'bar' : 'bars'} · ${notes} ${notes === 1 ? 'note' : 'notes'}`
      : 'empty',
  };
}

/** Lane count, re-exported so the timeline draws exactly the engine's lanes. */
export const ARRANGE_LANES = CLIP_LANES;
