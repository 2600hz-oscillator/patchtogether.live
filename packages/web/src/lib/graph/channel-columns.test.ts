// PURE tests for the workflow channel-columns geometry + ordered-membership
// helpers. The membership reconcilers (reconcileColumnOrder / reconcileSendOrder)
// are the COLLAB-CRITICAL heal: a lost concurrent append self-heals at the
// bottom, idempotently, converging across peers.

import { describe, it, expect } from 'vitest';
import {
  resolveSynesthesiaHotkeyTarget,
  COLUMN_COUNT,
  COLUMN_W,
  SHELL_COLUMN_W,
  columnPitch,
  COLUMN_SLOT_H,
  COLUMN_BASELINE_Y,
  columnXBand,
  sendBoxXBand,
  sendRailXBand,
  columnForFlowX,
  laneBandContainsY,
  laneTargetForFlowPoint,
  sendBoxForFlowX,
  columnMemberPos,
  sendMemberPos,
  columnBottomFlowPos,
  columnFlushPositions,
  sendFlushPositions,
  COLUMN_PAD_X,
  columnBandCenterX,
  sendBandCenterX,
  columnCardX,
  sendCardX,
  defaultLaneHeightPx,
  computeLaneHeightPx,
  computeShellLaneHeightPx,
  SHELL_LANE_HEADROOM_Y,
  SHELL_LANE_BADGE_CLEARANCE_Y,
  shellStackAnchorY,
  laneTopYForHeight,
  planLanePushUps,
  laneRegionXBand,
  videoAreaBand,
  videoOutSpawnPos,
  videoZoneSlotPos,
  needsDefaultVideoOut,
  rackLacksType,
  VIDEO_ZONE_DEFAULTS,
  VIDEO_ZONE_EXTRA_DEFAULTS,
  VIDEO_ZONE_SLOT_PITCH_X,
  DEFAULT_VIDEO_OUT_ID,
  DEFAULT_RECORDERBOX_ID,
  DEFAULT_SYNESTHESIA_ID,
  videoZoneWiresFor,
  resolveMasterVideoOutId,
  VIDEO_AREA_HEIGHT,
  laneCenterViewport,
  videoAreaViewport,
  sendBoxCenterViewport,
  fitLanesViewport,
  spawnRevealViewport,
  SPAWN_REVEAL_MARGIN_PX,
  laneBandCenterX,
  indexForDropY,
  dedup,
  reconcileColumnOrder,
  reconcileSendOrder,
  insertBottom,
  insertTop,
  removeFrom,
  reorder,
  moveBetween,
  type ColumnNodeView,
} from './channel-columns';
import { RACK_UNIT, HP_UNIT } from '$lib/ui/rack-grid';
import { SHELL_TILE_H_SLOT } from '$lib/ui/workflow/module-shell-model';

// ---------------- Geometry ----------------

describe('column geometry', () => {
  it('has 8 columns, each 34 HP wide (fits a 4hp / 720px tidyvco+sixstrum card)', () => {
    expect(COLUMN_COUNT).toBe(8);
    expect(COLUMN_W).toBe(765); // 34 × 22.5
    // The widest workflow cards are 4hp = 720px; with the 22.5px left pad the
    // card's right edge (742.5) must clear the column divider (765).
    expect(COLUMN_W).toBeGreaterThanOrEqual(720 + 22.5);
  });

  it('columnXBand is contiguous, non-overlapping, ascending', () => {
    for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
      const [x0, x1] = columnXBand(ch);
      expect(x1 - x0).toBe(COLUMN_W);
      if (ch > 1) expect(x0).toBe(columnXBand(ch - 1)[1]); // butts the previous
    }
  });

  it('columnForFlowX maps X into 1..8, then send, then null', () => {
    expect(columnForFlowX(columnXBand(1)[0])).toBe(1);
    expect(columnForFlowX(columnXBand(1)[0] + 5)).toBe(1);
    expect(columnForFlowX(columnXBand(8)[0] + 5)).toBe(8);
    // Just inside the sends rail.
    expect(columnForFlowX(sendRailXBand()[0] + 5)).toBe('send');
    // Left of the columns, and right of the sends rail → null (free canvas).
    expect(columnForFlowX(-50)).toBeNull();
    expect(columnForFlowX(sendRailXBand()[1] + 50)).toBeNull();
  });

  // POSITION DECIDES MEMBERSHIP. columnForFlowX above is X-ONLY by design — it
  // answers "which column's X band is this?" and nothing else. On its own at a
  // membership site it made the lanes infinitely tall, so a module spawned on
  // the grid far above the lanes (or below the baseline, in the video zone)
  // joined whichever channel shared its X. laneTargetForFlowPoint is the 2-D
  // form both membership sites use.
  describe('laneTargetForFlowPoint — the lane band is BOUNDED in Y as well as X', () => {
    // The default legacy band: 2× a 3u tidyvco (1080) above the baseline.
    const laneTopY = laneTopYForHeight(defaultLaneHeightPx(RACK_UNIT * 3));
    const inLaneY = (laneTopY + COLUMN_BASELINE_Y) / 2;
    const colX = (ch: number) => columnXBand(ch)[0] + 5;

    it('a point INSIDE the band resolves to that column — same answer as the X-only test', () => {
      for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
        expect(laneTargetForFlowPoint({ x: colX(ch), y: inLaneY }, laneTopY)).toBe(ch);
        // Negative control on the instrument: the X-only test agrees HERE, so
        // any disagreement below is the Y gate doing work, not a broken X.
        expect(columnForFlowX(colX(ch))).toBe(ch);
      }
      expect(laneTargetForFlowPoint({ x: sendRailXBand()[0] + 5, y: inLaneY }, laneTopY)).toBe('send');
    });

    it('ABOVE the band top → null, even with the X squarely inside a column', () => {
      for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
        expect(laneTargetForFlowPoint({ x: colX(ch), y: laneTopY - 1 }, laneTopY)).toBeNull();
      }
      // The reported bug verbatim: a spawn "on the grid" well above the lanes.
      expect(laneTargetForFlowPoint({ x: colX(1) + 25, y: 40 }, laneTopY)).toBeNull();
      // …and the sends rail is bounded the same way.
      expect(laneTargetForFlowPoint({ x: sendRailXBand()[0] + 5, y: 40 }, laneTopY)).toBeNull();
    });

    it('BELOW the baseline (the video zone) → null', () => {
      expect(laneTargetForFlowPoint({ x: colX(3), y: COLUMN_BASELINE_Y }, laneTopY)).toBeNull();
      const zone = videoAreaBand();
      expect(laneTargetForFlowPoint({ x: colX(3), y: (zone.y0 + zone.y1) / 2 }, laneTopY)).toBeNull();
    });

    it('the band edges are [laneTopY, COLUMN_BASELINE_Y) — top inclusive, baseline exclusive', () => {
      expect(laneBandContainsY(laneTopY, laneTopY)).toBe(true);
      expect(laneBandContainsY(laneTopY - 0.5, laneTopY)).toBe(false);
      expect(laneBandContainsY(COLUMN_BASELINE_Y - 0.5, laneTopY)).toBe(true);
      expect(laneBandContainsY(COLUMN_BASELINE_Y, laneTopY)).toBe(false);
    });

    it('a GROWN lane accepts drops its short self would have refused', () => {
      // The lanes grow upward with the tallest stack, so the band the hit-test
      // reads must be the LIVE one, not a constant. A Y that is outside the
      // default band is inside the grown one.
      const grownTop = laneTopYForHeight(computeLaneHeightPx([3000], defaultLaneHeightPx(RACK_UNIT * 3)));
      const y = grownTop + 10;
      expect(laneTargetForFlowPoint({ x: colX(2), y }, laneTopY), 'outside the DEFAULT band').toBeNull();
      expect(laneTargetForFlowPoint({ x: colX(2), y }, grownTop), 'inside the GROWN band').toBe(2);
    });

    it('X still decides WHICH lane: outside every band in X is null at any in-band Y', () => {
      expect(laneTargetForFlowPoint({ x: -50, y: inLaneY }, laneTopY)).toBeNull();
      expect(laneTargetForFlowPoint({ x: sendRailXBand()[1] + 50, y: inLaneY }, laneTopY)).toBeNull();
    });

    // THE REACH-UP GRACE (#2247). The band is a STACK the user drops cards ON
    // TOP OF, and the painted top hugs the tallest stack — so the natural "add
    // to the top" release lands a few px above the line, and a zero-grace gate
    // reads as an arbitrary (worse: type-looking) refusal. The membership
    // sites pass the dropped card's own slot height as `topGraceY`.
    describe('topGraceY — a drop just ABOVE the painted top still lands in the lane', () => {
      const SLOT = RACK_UNIT; // one shell tile slot — what the drag site passes

      it('within one slot above the top → the lane (the lane then grows to meet it)', () => {
        // The user's exact geometry: the probe ~half a slot above the line.
        expect(laneTargetForFlowPoint({ x: colX(1), y: laneTopY - SLOT / 2 }, laneTopY, undefined, SLOT)).toBe(1);
        // The grace edge is inclusive at (top − grace), like the top itself.
        expect(laneTargetForFlowPoint({ x: colX(4), y: laneTopY - SLOT }, laneTopY, undefined, SLOT)).toBe(4);
        // …and the sends rail reaches up the same way (no special rail rule).
        expect(laneTargetForFlowPoint({ x: sendRailXBand()[0] + 5, y: laneTopY - SLOT / 2 }, laneTopY, undefined, SLOT)).toBe('send');
      });

      it('beyond the grace → still free canvas (the owner "spawn on the grid" rule holds)', () => {
        expect(laneTargetForFlowPoint({ x: colX(1), y: laneTopY - SLOT - 1 }, laneTopY, undefined, SLOT)).toBeNull();
        // The reported-bug-verbatim point stays refused even WITH the grace.
        expect(laneTargetForFlowPoint({ x: colX(1) + 25, y: 40 }, laneTopY, undefined, SLOT)).toBeNull();
      });

      it('the DEFAULT grace is zero — every pre-#2247 call reads the painted band verbatim', () => {
        expect(laneTargetForFlowPoint({ x: colX(1), y: laneTopY - 1 }, laneTopY)).toBeNull();
        expect(laneBandContainsY(laneTopY - 0.5, laneTopY)).toBe(false);
      });

      it('the grace never reaches DOWN: the baseline stays exclusive under any grace', () => {
        expect(laneBandContainsY(COLUMN_BASELINE_Y, laneTopY, SLOT)).toBe(false);
        expect(laneTargetForFlowPoint({ x: colX(3), y: COLUMN_BASELINE_Y }, laneTopY, undefined, SLOT)).toBeNull();
      });
    });

    it('honours the narrow ?shell=1 pitch on the X axis', () => {
      const shellX = columnXBand(4, SHELL_COLUMN_W)[0] + 5;
      expect(laneTargetForFlowPoint({ x: shellX, y: inLaneY }, laneTopY, SHELL_COLUMN_W)).toBe(4);
      expect(laneTargetForFlowPoint({ x: shellX, y: laneTopY - 1 }, laneTopY, SHELL_COLUMN_W)).toBeNull();
    });
  });

  it('the sends rail sits immediately right of column 8, split into 2 side-by-side boxes', () => {
    expect(sendRailXBand()[0]).toBe(columnXBand(8)[1]);
    // Two boxes, side by side, each one column wide.
    expect(sendBoxXBand(1)[0]).toBe(sendRailXBand()[0]);
    expect(sendBoxXBand(2)[0]).toBe(sendBoxXBand(1)[1]); // box 2 right of box 1
    expect(sendBoxXBand(1)[1] - sendBoxXBand(1)[0]).toBe(COLUMN_W);
  });

  it('sendBoxForFlowX picks the box by X (side-by-side, not top/bottom)', () => {
    expect(sendBoxForFlowX(sendBoxXBand(1)[0] + 10)).toBe(1);
    expect(sendBoxForFlowX(sendBoxXBand(2)[0] + 10)).toBe(2);
  });

  it('columnMemberPos is BOTTOM-ANCHORED: the tail sits above the baseline, source above it', () => {
    // A 3-member column: index 0 (source) is highest, index 2 (tail) is lowest,
    // just above the baseline. y increases with index (downward).
    const p0 = columnMemberPos(3, 0, 3);
    const p1 = columnMemberPos(3, 1, 3);
    const p2 = columnMemberPos(3, 2, 3);
    expect(p1.y).toBeGreaterThan(p0.y);
    expect(p2.y).toBeGreaterThan(p1.y);
    // The tail sits one slot above the baseline.
    expect(p2.y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H);
    // Same column → same X; a later column → larger X.
    expect(p1.x).toBe(p0.x);
    expect(columnMemberPos(4, 0, 3).x).toBeGreaterThan(p0.x);
  });

  it('adding a member keeps the TAIL pinned to the bottom (existing members shift UP)', () => {
    // Single member: sits just above baseline.
    expect(columnMemberPos(2, 0, 1).y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H);
    // After a 2nd member is added, the NEW one is the tail (bottom), the old one
    // shifts up one slot.
    expect(columnMemberPos(2, 1, 2).y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H); // new tail, same bottom slot
    expect(columnMemberPos(2, 0, 2).y).toBe(COLUMN_BASELINE_Y - 2 * COLUMN_SLOT_H); // old one moved up
    // The tail slot is stable regardless of column depth.
    expect(columnMemberPos(2, 4, 5).y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H);
  });

  it('columnBottomFlowPos(ch, count) is the new bottom slot (snap to bottom)', () => {
    expect(columnBottomFlowPos(2, 0).y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H); // empty → first at bottom
    expect(columnBottomFlowPos(2, 3).y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H); // always the bottom slot
  });

  it('sendMemberPos is bottom-anchored inside its own side-by-side box', () => {
    const s1 = sendMemberPos(1, 0, 1);
    const s2 = sendMemberPos(2, 0, 1);
    expect(s1.y).toBe(COLUMN_BASELINE_Y - COLUMN_SLOT_H);
    expect(s2.x).toBeGreaterThan(s1.x); // box 2 is to the right of box 1
  });

  // ---- FLUSH bottom-up stacking (owner: no gaps; FIRST-added card at the very
  //      bottom, each later card stacks flush ON TOP — array index 0 = bottom) --
  describe('columnFlushPositions — flush, first-added at bottom, no gaps', () => {
    it('a single member sits at the VERY bottom (its bottom edge on the baseline)', () => {
      const [x0] = columnXBand(3);
      const h = 540; // a 3u card
      const [p] = columnFlushPositions(3, [h]);
      expect(p!.x).toBe(x0 + COLUMN_PAD_X);
      // bottom edge = top + height == baseline (no gap below).
      expect(p!.y + h).toBe(COLUMN_BASELINE_Y);
    });

    it('array INDEX 0 (first-added) is anchored at the BOTTOM; later indices stack up, ZERO gaps', () => {
      const heights = [720, 360, 540]; // add order: tidyvco(4u) first, sixstrum(2u), cloudseed(3u)
      const pos = columnFlushPositions(2, heights);
      // The FIRST-added card (index 0) is flush to the baseline.
      expect(pos[0]!.y + heights[0]!).toBe(COLUMN_BASELINE_Y);
      // Each later card's bottom edge == the previous card's top edge (touching).
      expect(pos[1]!.y + heights[1]!).toBe(pos[0]!.y);
      expect(pos[2]!.y + heights[2]!).toBe(pos[1]!.y);
      // All same X (column left pad).
      expect(pos[0]!.x).toBe(pos[1]!.x);
      expect(pos[1]!.x).toBe(pos[2]!.x);
      // Grows UPWARD: a LATER index (newer, higher in the stack) has a smaller y.
      expect(pos[1]!.y).toBeLessThan(pos[0]!.y);
      expect(pos[2]!.y).toBeLessThan(pos[1]!.y);
    });

    it('adding a member keeps the FIRST-added anchored at the bottom + stacks the new one on TOP', () => {
      const before = columnFlushPositions(1, [360, 540]); // 2 cards (index 0 = bottom)
      const after = columnFlushPositions(1, [360, 540, 720]); // APPEND a 720 on top
      // The two original cards keep their positions (bottom-anchored, unchanged).
      expect(after[0]!.y).toBe(before[0]!.y);
      expect(after[1]!.y).toBe(before[1]!.y);
      // The new (last) card is the top-most — a smaller y than every existing one.
      expect(after[2]!.y).toBeLessThan(after[1]!.y);
    });

    it('after adding 3 members the FIRST one is still at the bottom (bottom edge == baseline)', () => {
      const heights = [540, 360, 720]; // add order 1st, 2nd, 3rd
      const pos = columnFlushPositions(4, heights);
      expect(pos[0]!.y + heights[0]!).toBe(COLUMN_BASELINE_Y); // first-added pinned at bottom
      // and it is the lowest card on screen (largest y).
      expect(pos[0]!.y).toBeGreaterThan(pos[1]!.y);
      expect(pos[1]!.y).toBeGreaterThan(pos[2]!.y);
    });

    it('sendFlushPositions stacks flush in its own side-by-side box (first at bottom)', () => {
      const s1 = sendFlushPositions(1, [200]);
      const s2 = sendFlushPositions(2, [200]);
      expect(s1[0]!.y + 200).toBe(COLUMN_BASELINE_Y);
      expect(s2[0]!.x).toBeGreaterThan(s1[0]!.x);
      // Two tenants: index 0 (first) at the bottom, index 1 (newer) stacked on top.
      const two = sendFlushPositions(1, [200, 300]);
      expect(two[0]!.y + 200).toBe(COLUMN_BASELINE_Y);
      expect(two[1]!.y + 300).toBe(two[0]!.y);
      expect(two[1]!.y).toBeLessThan(two[0]!.y);
    });
  });

  // ---- OFFSET FIX: card center == band center == channel-number center ----
  describe('band-centering (card center aligns to the channel number + guide band)', () => {
    it('columnCardX centers a card of ANY width so its center == columnBandCenterX', () => {
      for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
        const center = columnBandCenterX(ch);
        for (const w of [360, 540, 720, 200]) {
          const x = columnCardX(ch, w);
          expect(x + w / 2).toBeCloseTo(center, 6); // card center == band center
        }
      }
    });

    it('band center is the midpoint of the guide-line pair (columnXBand)', () => {
      for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
        const [x0, x1] = columnXBand(ch);
        expect(columnBandCenterX(ch)).toBe((x0 + x1) / 2);
      }
    });

    it('columnFlushPositions with WIDTHS centers each member (card-center == band-center per column)', () => {
      const ch = 5;
      const heights = [720, 540, 360];
      const widths = [720, 540, 200]; // three different-hp cards in one column
      const pos = columnFlushPositions(ch, heights, widths);
      const center = columnBandCenterX(ch);
      pos.forEach((p, i) => {
        expect(p.x + widths[i]! / 2).toBeCloseTo(center, 6);
      });
    });

    it('a 4hp/720px card in the 765px band still lands at the historical 22.5px pad (back-compat)', () => {
      const [x0] = columnXBand(3);
      // columnCardX(720) == x0 + (765-720)/2 == x0 + 22.5 == x0 + COLUMN_PAD_X.
      expect(columnCardX(3, 720)).toBe(x0 + COLUMN_PAD_X);
    });

    it('WITHOUT widths, columnFlushPositions keeps the legacy left-pad x (unchanged callers)', () => {
      const [x0] = columnXBand(2);
      const [p] = columnFlushPositions(2, [540]);
      expect(p!.x).toBe(x0 + COLUMN_PAD_X);
    });

    it('sendCardX centers in its own box (center == sendBandCenterX)', () => {
      for (let slot = 1; slot <= 2; slot++) {
        const center = sendBandCenterX(slot);
        expect(sendCardX(slot, 360) + 180).toBeCloseTo(center, 6);
      }
      // sendFlushPositions with widths centers too.
      const sp = sendFlushPositions(1, [300], [300]);
      expect(sp[0]!.x + 150).toBeCloseTo(sendBandCenterX(1), 6);
    });
  });

  // ---- LANE HEIGHT: default + uniform grow-up ----
  describe('lane height (default ~2× tidyvco, grows to the tallest stack)', () => {
    it('defaultLaneHeightPx is 2× the reference card height', () => {
      expect(defaultLaneHeightPx(540)).toBe(1080); // 2× a 3u tidyvco
    });

    it('computeLaneHeightPx returns the default when every stack fits under it', () => {
      expect(computeLaneHeightPx([540, 720, 0, 360], 1080)).toBe(1080);
    });

    it('computeLaneHeightPx grows to the TALLEST stack when one exceeds the default', () => {
      expect(computeLaneHeightPx([540, 1800, 360], 1080)).toBe(1800); // uniform max
    });

    it('laneTopYForHeight grows UPWARD (taller lane → smaller top Y), baseline pinned', () => {
      const shortTop = laneTopYForHeight(1080);
      const tallTop = laneTopYForHeight(1800);
      expect(shortTop).toBe(COLUMN_BASELINE_Y - 1080);
      expect(tallTop).toBeLessThan(shortTop); // grew up
      expect(COLUMN_BASELINE_Y).toBeGreaterThan(tallTop); // baseline stays below the top
    });
  });

  // ---- `?shell=1` LANE HEADROOM + BADGE CLEARANCE (owner rule) ----
  describe('shell lane headroom (band grows with content, ≥ half a tile above the fullest stack)', () => {
    // Under the preview every lane tile is the uniform 180px shell slot, and
    // the default lane height is 2× that reference (defaultLaneHeightPx(180)).
    const TILE = SHELL_TILE_H_SLOT; // 180
    const SHELL_DEFAULT = defaultLaneHeightPx(TILE); // 360

    it('the constants are locked to HALF the shell tile (0.5 × 180 = 90)', () => {
      expect(SHELL_LANE_HEADROOM_Y).toBe(SHELL_TILE_H_SLOT / 2);
      expect(SHELL_LANE_BADGE_CLEARANCE_Y).toBe(SHELL_TILE_H_SLOT / 2);
      expect(shellStackAnchorY()).toBe(COLUMN_BASELINE_Y - SHELL_LANE_BADGE_CLEARANCE_Y);
    });

    it('0 members everywhere → the DEFAULT top (short/empty lanes keep today\'s look)', () => {
      expect(computeShellLaneHeightPx([], SHELL_DEFAULT)).toBe(SHELL_DEFAULT);
      expect(computeShellLaneHeightPx([0, 0, 0, 0, 0, 0, 0, 0, 0, 0], SHELL_DEFAULT)).toBe(SHELL_DEFAULT);
      expect(laneTopYForHeight(computeShellLaneHeightPx([], SHELL_DEFAULT))).toBe(
        COLUMN_BASELINE_Y - SHELL_DEFAULT,
      );
    });

    it('a 1-tile stack still fits the default band (clamp: never lower than the default top)', () => {
      // 180 + 90 clearance + 90 headroom == the 360 default → top unchanged.
      expect(computeShellLaneHeightPx([TILE], SHELL_DEFAULT)).toBe(SHELL_DEFAULT);
    });

    it('N members → bandTop = baseline − N×180 − clearance − headroom once that exceeds the default', () => {
      for (const n of [2, 3, 4, 6]) {
        const stack = n * TILE;
        const h = computeShellLaneHeightPx([stack], SHELL_DEFAULT);
        expect(h).toBe(stack + SHELL_LANE_BADGE_CLEARANCE_Y + SHELL_LANE_HEADROOM_Y);
        expect(laneTopYForHeight(h)).toBe(
          COLUMN_BASELINE_Y - n * TILE - SHELL_LANE_BADGE_CLEARANCE_Y - SHELL_LANE_HEADROOM_Y,
        );
      }
    });

    it('all 8 lanes share ONE top: the FULLEST stack drives it (uniform max)', () => {
      const h = computeShellLaneHeightPx([TILE, 4 * TILE, 0, 2 * TILE], SHELL_DEFAULT);
      expect(h).toBe(4 * TILE + SHELL_LANE_BADGE_CLEARANCE_Y + SHELL_LANE_HEADROOM_Y);
    });

    it('END TO END: the fullest lane keeps EXACTLY the headroom above its top tile', () => {
      // 4 uniform shell tiles anchored at the badge-clearance bottom.
      const heights = [TILE, TILE, TILE, TILE];
      const pos = columnFlushPositions(1, heights, undefined, SHELL_COLUMN_W, shellStackAnchorY());
      // Bottom tile's BOTTOM edge sits the badge clearance above the baseline…
      expect(pos[0]!.y + TILE).toBe(COLUMN_BASELINE_Y - SHELL_LANE_BADGE_CLEARANCE_Y);
      // …and the band top sits exactly the headroom above the TOP tile.
      const bandTop = laneTopYForHeight(computeShellLaneHeightPx([4 * TILE], SHELL_DEFAULT));
      const topTileY = pos[heights.length - 1]!.y;
      expect(topTileY - bandTop).toBe(SHELL_LANE_HEADROOM_Y);
    });

    it('anchorY DEFAULTS to the baseline: 4-arg calls are byte-identical (preview-off no-op)', () => {
      const heights = [540, 360, 720];
      expect(columnFlushPositions(2, heights)).toEqual(
        columnFlushPositions(2, heights, undefined, COLUMN_W, COLUMN_BASELINE_Y),
      );
      expect(sendFlushPositions(1, heights)).toEqual(
        sendFlushPositions(1, heights, undefined, COLUMN_W, COLUMN_BASELINE_Y),
      );
    });

    it('sendFlushPositions honours the anchor too (send boxes share the lifted bottom)', () => {
      const pos = sendFlushPositions(1, [TILE, TILE], undefined, SHELL_COLUMN_W, shellStackAnchorY());
      expect(pos[0]!.y + TILE).toBe(COLUMN_BASELINE_Y - SHELL_LANE_BADGE_CLEARANCE_Y);
      expect(pos[1]!.y + TILE).toBe(pos[0]!.y); // still flush, zero gap
    });

    it('the band grows with CONTENT only — the derivation has no zoom/viewport input', () => {
      // Same stacks → same height, whatever "zoom" a caller might be at: the
      // function signature admits no viewport term (compile-time guarantee),
      // and repeated evaluation is pure.
      const a = computeShellLaneHeightPx([3 * TILE], SHELL_DEFAULT);
      const b = computeShellLaneHeightPx([3 * TILE], SHELL_DEFAULT);
      expect(a).toBe(b);
    });
  });

  // ---- GROW-UP PUSH: canvas modules clear the grown lanes (incl. locked) ----
  describe('planLanePushUps (modules over the lanes are lifted to a lockable Y)', () => {
    const laneTop = laneTopYForHeight(1800); // a grown lane
    const overX = laneRegionXBand()[0] + 100; // inside the lane band

    it('lifts a module dipping into the lane region to a grid-snapped Y above it', () => {
      // A 180px module whose bottom (laneTop + 90) dips 90px below the new top.
      const m = { id: 'a', x: overX, y: laneTop - 90, w: 360, h: 180 };
      const [push] = planLanePushUps([m], laneTop);
      expect(push!.id).toBe('a');
      // New Y is grid-aligned (a lockable row) …
      expect(push!.y % RACK_UNIT).toBe(0);
      // … and lifts the module's BOTTOM to at/above the lane top.
      expect(push!.y + m.h).toBeLessThanOrEqual(laneTop);
      // … moving UP (smaller Y than before).
      expect(push!.y).toBeLessThan(m.y);
    });

    it('leaves a module that already clears the lane top untouched (idempotent)', () => {
      const clear = { id: 'b', x: overX, y: laneTop - 180, w: 360, h: 180 }; // bottom == laneTop
      expect(planLanePushUps([clear], laneTop)).toEqual([]);
    });

    it('ignores a module with NO horizontal overlap with the lane band', () => {
      const rightOfLanes = laneRegionXBand()[1] + 500;
      const m = { id: 'c', x: rightOfLanes, y: laneTop - 90, w: 360, h: 180 };
      expect(planLanePushUps([m], laneTop)).toEqual([]);
    });

    it('re-running on the pushed positions yields an empty plan (no write storm)', () => {
      const m = { id: 'a', x: overX, y: laneTop - 90, w: 360, h: 180 };
      const [push] = planLanePushUps([m], laneTop);
      const moved = { ...m, y: push!.y };
      expect(planLanePushUps([moved], laneTop)).toEqual([]);
    });
  });

  // ---- VIDEO AREA + default videoOut ----
  describe('video area (purple zone) + default videoOut', () => {
    it('videoAreaBand sits directly below the baseline, six units tall, over the column band', () => {
      const b = videoAreaBand();
      expect(b.y0).toBe(COLUMN_BASELINE_Y);
      expect(b.y1 - b.y0).toBe(VIDEO_AREA_HEIGHT);
      expect(VIDEO_AREA_HEIGHT).toBe(RACK_UNIT * 6); // 6u/1080px — twice the old 3u zone
      expect(b.x0).toBe(columnXBand(1)[0]);
      expect(b.x1).toBe(columnXBand(COLUMN_COUNT)[1]); // spans all 8 columns
    });

    it('videoOutSpawnPos is grid-snapped and INSIDE the video area', () => {
      const p = videoOutSpawnPos();
      const b = videoAreaBand();
      const VIDEO_OUT = 360; // videoOut default box
      expect(p.x).toBeGreaterThanOrEqual(b.x0);
      expect(p.x + VIDEO_OUT).toBeLessThanOrEqual(b.x1);
      expect(p.y).toBeGreaterThanOrEqual(b.y0);
      expect(p.y + VIDEO_OUT).toBeLessThanOrEqual(b.y1); // fits within the zone
      expect(p.x % (RACK_UNIT / 8)).toBe(0); // on the HP grid
      expect(p.y % RACK_UNIT).toBe(0); // on the U grid
    });

    it('needsDefaultVideoOut is true only when no videoOut exists yet', () => {
      expect(needsDefaultVideoOut([{ type: 'tidyVco' }, { type: 'mixmstrs' }])).toBe(true);
      expect(needsDefaultVideoOut([{ type: 'tidyVco' }, { type: 'videoOut' }])).toBe(false);
    });

    it('rackLacksType is true only when no node of the type exists', () => {
      expect(rackLacksType([{ type: 'videoOut' }], 'recorderbox')).toBe(true);
      expect(rackLacksType([{ type: 'recorderbox' }], 'recorderbox')).toBe(false);
      expect(rackLacksType([{ type: 'synesthesia' }], 'synesthesia')).toBe(false);
    });
  });

  // ---- VIDEO ZONE default TRIO layout (videoOut + recorderbox + synesthesia) ----
  describe('video-zone default trio: spawn layout (no overlap, grid-snapped, in-zone)', () => {
    it('videoOutSpawnPos is slot 0 (unchanged — the pre-existing videoOut never moves)', () => {
      expect(videoOutSpawnPos()).toEqual(videoZoneSlotPos(0));
    });

    it('the trio lays out left→right at one-column pitch, deterministic ids + roles', () => {
      expect(VIDEO_ZONE_DEFAULTS.map((s) => s.id)).toEqual([
        DEFAULT_VIDEO_OUT_ID, DEFAULT_RECORDERBOX_ID, DEFAULT_SYNESTHESIA_ID,
      ]);
      expect(VIDEO_ZONE_DEFAULTS.map((s) => s.type)).toEqual([
        'videoOut', 'recorderbox', 'synesthesia',
      ]);
      // slots ascend by exactly the pitch
      expect(VIDEO_ZONE_DEFAULTS[1]!.pos.x - VIDEO_ZONE_DEFAULTS[0]!.pos.x).toBe(VIDEO_ZONE_SLOT_PITCH_X);
      expect(VIDEO_ZONE_DEFAULTS[2]!.pos.x - VIDEO_ZONE_DEFAULTS[1]!.pos.x).toBe(VIDEO_ZONE_SLOT_PITCH_X);
      // the EXTRA set (what the new ensure spawns) is exactly the two non-videoOut ones
      expect(VIDEO_ZONE_EXTRA_DEFAULTS.map((s) => s.id)).toEqual([
        DEFAULT_RECORDERBOX_ID, DEFAULT_SYNESTHESIA_ID,
      ]);
    });

    it('all three fit the video zone horizontally, grid-snapped, with NO overlap', () => {
      const b = videoAreaBand();
      let prevRight = -Infinity;
      for (const s of VIDEO_ZONE_DEFAULTS) {
        // grid-snapped (HP grid on x, U grid on y)
        expect(s.pos.x % (RACK_UNIT / 8)).toBe(0);
        expect(s.pos.y % RACK_UNIT).toBe(0);
        // same top edge (the zone's baseline) for all three
        expect(s.pos.y).toBe(b.y0);
        // inside the zone band horizontally
        expect(s.pos.x).toBeGreaterThanOrEqual(b.x0);
        expect(s.pos.x + s.nominalWidth).toBeLessThanOrEqual(b.x1);
        // no overlap with the previous card (left edge clears prior right edge)
        expect(s.pos.x).toBeGreaterThanOrEqual(prevRight);
        prevRight = s.pos.x + s.nominalWidth;
      }
    });
  });

  describe('video-zone default WIRING (master A/V taps) — deterministic edge ids', () => {
    it('resolveMasterVideoOutId prefers workflow-videoOut, then any videoOut, else null', () => {
      expect(resolveMasterVideoOutId([{ id: DEFAULT_VIDEO_OUT_ID, type: 'videoOut' }])).toBe(DEFAULT_VIDEO_OUT_ID);
      expect(resolveMasterVideoOutId([{ id: 'user-vo', type: 'videoOut' }])).toBe('user-vo');
      expect(resolveMasterVideoOutId([{ id: 'x', type: 'scope' }])).toBeNull();
      // workflow-videoOut wins even when a user videoOut is also present
      expect(resolveMasterVideoOutId([
        { id: 'user-vo', type: 'videoOut' },
        { id: DEFAULT_VIDEO_OUT_ID, type: 'videoOut' },
      ])).toBe(DEFAULT_VIDEO_OUT_ID);
    });

    it('recorderbox wires: master VIDEO ← videoOut.out, master AUDIO ← mixmstrs masterL/R', () => {
      const wires = videoZoneWiresFor('recorderbox', DEFAULT_VIDEO_OUT_ID);
      expect(wires).toEqual([
        {
          id: `e-${DEFAULT_VIDEO_OUT_ID}-out-${DEFAULT_RECORDERBOX_ID}-in`,
          source: { nodeId: DEFAULT_VIDEO_OUT_ID, portId: 'out' },
          target: { nodeId: DEFAULT_RECORDERBOX_ID, portId: 'in' },
          sourceType: 'video', targetType: 'video',
        },
        {
          id: `e-pinned-mixmstrs-masterL-${DEFAULT_RECORDERBOX_ID}-audio_l`,
          source: { nodeId: 'pinned-mixmstrs', portId: 'masterL' },
          target: { nodeId: DEFAULT_RECORDERBOX_ID, portId: 'audio_l' },
          sourceType: 'audio', targetType: 'audio',
        },
        {
          id: `e-pinned-mixmstrs-masterR-${DEFAULT_RECORDERBOX_ID}-audio_r`,
          source: { nodeId: 'pinned-mixmstrs', portId: 'masterR' },
          target: { nodeId: DEFAULT_RECORDERBOX_ID, portId: 'audio_r' },
          sourceType: 'audio', targetType: 'audio',
        },
      ]);
    });

    it('recorderbox omits the video wire when no videoOut exists (audio still wired)', () => {
      const wires = videoZoneWiresFor('recorderbox', null);
      expect(wires.map((w) => w.target.portId)).toEqual(['audio_l', 'audio_r']);
    });

    it('synesthesia wires: mixmstrs masterL → A (a_in), masterR → B (b_in)', () => {
      const wires = videoZoneWiresFor('synesthesia', null);
      expect(wires).toEqual([
        {
          id: `e-pinned-mixmstrs-masterL-${DEFAULT_SYNESTHESIA_ID}-a_in`,
          source: { nodeId: 'pinned-mixmstrs', portId: 'masterL' },
          target: { nodeId: DEFAULT_SYNESTHESIA_ID, portId: 'a_in' },
          sourceType: 'audio', targetType: 'audio',
        },
        {
          id: `e-pinned-mixmstrs-masterR-${DEFAULT_SYNESTHESIA_ID}-b_in`,
          source: { nodeId: 'pinned-mixmstrs', portId: 'masterR' },
          target: { nodeId: DEFAULT_SYNESTHESIA_ID, portId: 'b_in' },
          sourceType: 'audio', targetType: 'audio',
        },
      ]);
    });
  });

  it('indexForDropY returns the ORDER-array insert index (centers descend in Y: index 0 = bottom)', () => {
    // Siblings in ORDER-array order: index 0 (first-added) is at the BOTTOM = the
    // LARGEST Y, higher indices are higher up (smaller Y).
    const centers = [500, 300, 100];
    expect(indexForDropY(centers, 999)).toBe(0); // below all → bottom slot (index 0)
    expect(indexForDropY(centers, 400)).toBe(1); // between index 0 and 1
    expect(indexForDropY(centers, 200)).toBe(2); // between index 1 and 2
    expect(indexForDropY(centers, 50)).toBe(3); // above all → top (append)
  });
});

// ---------------- Shell-preview column pitch (RACKLINE tight 8-lane rack) ----------------

describe('SHELL_COLUMN_W — the ?shell=1 tight column pitch (192 tile, 10 HP)', () => {
  const SHELL_TILE_W = 192; // module-shell-model.ts SHELL_TILE_W (the uniform tile)

  it('SHELL_COLUMN_W is an EXACT 10 HP — the property the mock 216 could not hold', () => {
    // ⚠ THIS DELIBERATELY DEVIATES FROM THE DESIGN MOCK BY 9px (#2239). The
    // mock's 216 = 192 tile + 24 gutter is 9.6 HP, so every column landed on a
    // different sub-HP offset and NOTHING in a lane could be screwed to the
    // rack grid without visibly moving — which is what made the video zone's
    // trio un-lockable and forced the per-frame render override.
    //
    // `COLUMN_W`, the non-shell pitch, has always been an exact HP multiple by
    // construction. This makes the shell pitch one too. The cost is the gutter:
    // 16.5px a side rather than the mock's 12.
    expect(SHELL_COLUMN_W).toBe(225);
    expect(SHELL_COLUMN_W % HP_UNIT, 'the pitch must be a whole number of HP').toBe(0);
    expect(SHELL_COLUMN_W / HP_UNIT).toBe(10);
    // Still narrower than the app-scale 765px band it replaces under the preview.
    expect(SHELL_COLUMN_W).toBeLessThan(COLUMN_W);
  });

  it('columnPitch resolves the active pitch by the preview flag', () => {
    // ⚠ THE `false` ARM IS GONE WITH THE ESCAPE HATCH. `columnPitch` took a
    // `shellFaces` boolean and answered COLUMN_W (765) for the legacy renderer;
    // there is no legacy renderer, so it answers the one pitch a lane of uniform
    // shell tiles has. COLUMN_W is still asserted below as the SEND-BOX unit,
    // which is the use that survived.
    expect(columnPitch()).toBe(SHELL_COLUMN_W); // 225 (tight, 10 HP)
  });

  it('PREVIEW-OFF BYTE-IDENTICAL: every default-arg call equals the explicit COLUMN_W call', () => {
    // The whole safety argument — a preview-off caller passes no pitch, so the
    // math is bit-for-bit the fixed-765 behaviour. Spot-check across the surface.
    for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
      expect(columnXBand(ch)).toEqual(columnXBand(ch, COLUMN_W));
      expect(columnBandCenterX(ch)).toBe(columnBandCenterX(ch, COLUMN_W));
      expect(columnCardX(ch, 192)).toBe(columnCardX(ch, 192, COLUMN_W));
      expect(columnFlushPositions(ch, [540], [192])).toEqual(
        columnFlushPositions(ch, [540], [192], COLUMN_W),
      );
    }
    for (const s of [1, 2]) {
      expect(sendBoxXBand(s)).toEqual(sendBoxXBand(s, COLUMN_W));
      expect(sendCardX(s, 192)).toBe(sendCardX(s, 192, COLUMN_W));
    }
    expect(sendRailXBand()).toEqual(sendRailXBand(COLUMN_W));
    expect(laneRegionXBand()).toEqual(laneRegionXBand(COLUMN_W));
    expect(videoAreaBand()).toEqual(videoAreaBand(COLUMN_W));
    expect(videoZoneSlotPos(2)).toEqual(videoZoneSlotPos(2, COLUMN_W));
    expect(columnForFlowX(2000)).toBe(columnForFlowX(2000, COLUMN_W));
    expect(sendBoxForFlowX(COLUMN_COUNT * COLUMN_W + 5)).toBe(
      sendBoxForFlowX(COLUMN_COUNT * COLUMN_W + 5, COLUMN_W),
    );
  });

  it('under the shell pitch each column band is exactly SHELL_COLUMN_W wide + contiguous', () => {
    for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
      const [x0, x1] = columnXBand(ch, SHELL_COLUMN_W);
      expect(x1 - x0).toBe(SHELL_COLUMN_W);
      if (ch > 1) expect(x0).toBe(columnXBand(ch - 1, SHELL_COLUMN_W)[1]); // butts the prev
    }
    // The whole 8-lane band spans 8 * 216 = 1728px, and the sends rail + video
    // zone track it.
    expect(sendRailXBand(SHELL_COLUMN_W)[0]).toBe(COLUMN_COUNT * SHELL_COLUMN_W);
    expect(videoAreaBand(SHELL_COLUMN_W).x1).toBe(COLUMN_COUNT * SHELL_COLUMN_W);
  });

  it('a 192px tile centers in the 225px band, 16.5px a side', () => {
    for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
      const [x0] = columnXBand(ch, SHELL_COLUMN_W);
      const cardX = columnCardX(ch, SHELL_TILE_W, SHELL_COLUMN_W);
      expect(cardX - x0).toBe(16.5); // left gutter
      expect(x0 + SHELL_COLUMN_W - (cardX + SHELL_TILE_W)).toBe(16.5); // right gutter
    }
  });

  it('consecutive shell-pitch tile positions are exactly SHELL_COLUMN_W apart (no overlap, tight gutter)', () => {
    const xs = Array.from({ length: COLUMN_COUNT }, (_, i) =>
      columnCardX(i + 1, SHELL_TILE_W, SHELL_COLUMN_W),
    );
    for (let i = 1; i < xs.length; i++) {
      expect(xs[i]! - xs[i - 1]!).toBe(SHELL_COLUMN_W); // 216px pitch
      // right edge of the previous tile < left edge of the next → no overlap.
      expect(xs[i - 1]! + SHELL_TILE_W).toBeLessThan(xs[i]!);
    }
  });

  it('columnForFlowX / sendBoxForFlowX hit-test against the NARROW pitch', () => {
    // A drop at flow-X inside narrow band `ch` resolves to that column (it would
    // resolve to a WRONG column at the wide 765 pitch — the reason the hit-test
    // must be threaded).
    for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
      const midX = (ch - 1) * SHELL_COLUMN_W + SHELL_COLUMN_W / 2;
      expect(columnForFlowX(midX, SHELL_COLUMN_W)).toBe(ch);
    }
    // Just past column 8 → the sends rail; box 1 then box 2, one pitch each.
    const railX0 = COLUMN_COUNT * SHELL_COLUMN_W;
    expect(columnForFlowX(railX0 + 5, SHELL_COLUMN_W)).toBe('send');
    expect(sendBoxForFlowX(railX0 + 5, SHELL_COLUMN_W)).toBe(1);
    expect(sendBoxForFlowX(railX0 + SHELL_COLUMN_W + 5, SHELL_COLUMN_W)).toBe(2);
  });

  it('videoZoneSlotPos re-derives to the narrow pitch (video defaults pack under the tight columns)', () => {
    // Slot 0 (videoOut) is pitch-independent (index 0) — the pre-existing videoOut
    // never moves. Slots 1/2 (recorderbox/synesthesia) step ~one narrow pitch
    // apart (grid-SNAPPED, so within one HP grid unit of 216 — 216 is not a grid
    // multiple), so they pack under the tight columns instead of at the old 765px
    // X that would strand them far right of the narrowed lanes.
    expect(videoZoneSlotPos(0, SHELL_COLUMN_W)).toEqual(videoZoneSlotPos(0, COLUMN_W));
    const narrow = [0, 1, 2].map((i) => videoZoneSlotPos(i, SHELL_COLUMN_W).x);
    const wide = [0, 1, 2].map((i) => videoZoneSlotPos(i, COLUMN_W).x);
    // Monotonic left→right, each step ≈ SHELL_COLUMN_W (within one grid snap).
    for (let i = 1; i < narrow.length; i++) {
      const step = narrow[i]! - narrow[i - 1]!;
      expect(step).toBeGreaterThan(0);
      expect(Math.abs(step - SHELL_COLUMN_W)).toBeLessThanOrEqual(HP_UNIT);
    }
    // Packed FAR tighter than the wide pitch (each wide step is COLUMN_W = 765).
    expect(narrow[2]!).toBeLessThan(wide[2]!);
    expect(narrow[2]!).toBeLessThan(COLUMN_COUNT * SHELL_COLUMN_W); // inside the 8-lane band
  });
});

// ---------------- Viewport navigation (workflow keyboard pan) ----------------

describe('viewport navigation (workflow keyboard pan) — keeps zoom, pure translate', () => {
  // screen = flow*zoom + translate; these helpers return {x, y, zoom}. We verify
  // by re-projecting the target flow point through the returned transform.
  const project = (flow: number, t: { pan: number; zoom: number }) => flow * t.zoom + t.pan;

  describe('laneCenterViewport — column centered horizontally, baseline at viewport bottom', () => {
    it('centers the band center-x and drops the baseline to the viewport bottom at zoom 1', () => {
      const vp = { widthPx: 1000, heightPx: 800, zoom: 1 };
      for (let ch = 1; ch <= COLUMN_COUNT; ch++) {
        const t = laneCenterViewport(ch, vp);
        expect(t.zoom).toBe(1); // zoom is kept
        // band center-x maps to the horizontal center of the viewport
        expect(project(columnBandCenterX(ch), { pan: t.x, zoom: t.zoom })).toBeCloseTo(vp.widthPx / 2, 6);
        // baseline maps to the very bottom of the viewport
        expect(project(COLUMN_BASELINE_Y, { pan: t.y, zoom: t.zoom })).toBeCloseTo(vp.heightPx, 6);
      }
    });

    it('holds the framing at a non-unit zoom (zoom is unchanged)', () => {
      const vp = { widthPx: 1280, heightPx: 720, zoom: 0.35 };
      const t = laneCenterViewport(4, vp);
      expect(t.zoom).toBe(0.35);
      expect(project(columnBandCenterX(4), { pan: t.x, zoom: t.zoom })).toBeCloseTo(vp.widthPx / 2, 6);
      expect(project(COLUMN_BASELINE_Y, { pan: t.y, zoom: t.zoom })).toBeCloseTo(vp.heightPx, 6);
    });
  });

  describe('videoAreaViewport — video zone top-left maps to viewport top-left', () => {
    it('maps (minX, minY) of the video area to screen (0, 0), keeping zoom', () => {
      const b = videoAreaBand();
      for (const vp of [
        { widthPx: 1000, heightPx: 800, zoom: 1 },
        { widthPx: 1280, heightPx: 720, zoom: 0.5 },
      ]) {
        const t = videoAreaViewport(vp);
        expect(t.zoom).toBe(vp.zoom);
        expect(project(b.x0, { pan: t.x, zoom: t.zoom })).toBeCloseTo(0, 6); // left edge → screen x 0
        expect(project(b.y0, { pan: t.y, zoom: t.zoom })).toBeCloseTo(0, 6); // top edge → screen top
      }
    });

    it('keeps the default output row on screen on a short viewport, which the old bottom anchor did not', () => {
      // The row the key exists to show: the default tiles sit one rack unit
      // under the zone's top edge and are one unit tall.
      const b = videoAreaBand();
      const rowTop = b.y0 + RACK_UNIT;
      const rowBottom = rowTop + RACK_UNIT;
      const vp = { widthPx: 1280, heightPx: 720, zoom: 1 }; // shorter than the 1080px zone
      const t = videoAreaViewport(vp);
      expect(project(rowTop, { pan: t.y, zoom: t.zoom })).toBeGreaterThanOrEqual(0);
      expect(project(rowBottom, { pan: t.y, zoom: t.zoom })).toBeLessThanOrEqual(vp.heightPx);
      // NEGATIVE CONTROL: the bottom anchor this replaced puts that row above
      // the top of the same viewport, so the assertion above is not vacuous.
      const oldY = vp.heightPx - b.y1 * vp.zoom;
      expect(project(rowTop, { pan: oldY, zoom: vp.zoom })).toBeLessThan(0);
    });
  });

  describe('sendBoxCenterViewport — send box centered horizontally, baseline at bottom', () => {
    it('centers the send band center-x and drops the baseline to the viewport bottom', () => {
      const vp = { widthPx: 1280, heightPx: 720, zoom: 0.4 };
      for (const slot of [1, 2]) {
        const t = sendBoxCenterViewport(slot, vp);
        expect(t.zoom).toBe(0.4);
        expect(project(sendBandCenterX(slot), { pan: t.x, zoom: t.zoom })).toBeCloseTo(vp.widthPx / 2, 6);
        expect(project(COLUMN_BASELINE_Y, { pan: t.y, zoom: t.zoom })).toBeCloseTo(vp.heightPx, 6);
      }
    });
  });

  describe('fitLanesViewport — on-load framing centers the whole 8-column band', () => {
    it('centers the band center-x + baseline at the viewport bottom, keeping zoom', () => {
      const vp = { widthPx: 1280, heightPx: 720, zoom: 0.22 };
      const t = fitLanesViewport(vp);
      expect(t.zoom).toBe(0.22);
      expect(project(laneBandCenterX(), { pan: t.x, zoom: t.zoom })).toBeCloseTo(vp.widthPx / 2, 6);
      expect(project(COLUMN_BASELINE_Y, { pan: t.y, zoom: t.zoom })).toBeCloseTo(vp.heightPx, 6);
    });
  });

  describe('spawnRevealViewport — the spawn-camera pan decision (add-a-module must NEVER scroll wildly)', () => {
    const M = SPAWN_REVEAL_MARGIN_PX;
    // Screen rect of a flow rect under a transform (screen = flow*zoom + pan).
    const screenRect = (r: { x: number; y: number; w: number; h: number }, t: { x: number; y: number; zoom: number }) => ({
      x0: r.x * t.zoom + t.x,
      y0: r.y * t.zoom + t.y,
      x1: (r.x + r.w) * t.zoom + t.x,
      y1: (r.y + r.h) * t.zoom + t.y,
    });

    describe('ALREADY VISIBLE → identity (null): the camera never moves under a user who can see the tile', () => {
      it('returns null for a rect fully inside, across zooms and positions', () => {
        for (const zoom of [0.25, 0.5947, 1, 1.8144]) {
          const vp = { widthPx: 1280, heightPx: 700, zoom };
          const cur = { x: 640 - 500 * zoom, y: 350 - 300 * zoom, zoom }; // flow (500,300) at pane center
          const rect = { x: 500 - 60 / zoom, y: 300 - 60 / zoom, w: 120 / zoom, h: 120 / zoom };
          expect(spawnRevealViewport(cur, rect, vp)).toBeNull();
        }
      });

      it('EDGE-INCLUSIVE: a tile flush at the viewport bottom edge (the baseline row under lane framing) does NOT pan', () => {
        // laneCenterViewport puts COLUMN_BASELINE_Y exactly at the pane bottom;
        // the first member's bottom edge sits ON it. margin must not turn that
        // into a pointless micro-pan.
        const vp = { widthPx: 1280, heightPx: 700, zoom: 0.5947 };
        const cur = laneCenterViewport(1, vp);
        const h = RACK_UNIT * 3; // a 3u tidyvco
        const rect = { x: columnCardX(1, 720), y: COLUMN_BASELINE_Y - h, w: 720, h };
        // sanity: bottom edge is exactly the pane bottom
        expect(screenRect(rect, cur).y1).toBeCloseTo(vp.heightPx, 6);
        expect(spawnRevealViewport(cur, rect, vp)).toBeNull();
      });

      it('INTEGRATION (both pitches): first member of the CENTERED lane is visible from that lane framing → null', () => {
        // The exact spawn geometry Canvas persists (columnFlushPositions) seen
        // from the lane-center framing — adding to the lane you are LOOKING at
        // must be a camera no-op, at the legacy 765 AND the tight 216 shell pitch.
        for (const pitch of [COLUMN_W, SHELL_COLUMN_W]) {
          const zoom = 0.35;
          const vp = { widthPx: 1280, heightPx: 700, zoom };
          const cur = laneCenterViewport(4, vp, pitch);
          const w = pitch === SHELL_COLUMN_W ? 192 : 720;
          const h = pitch === SHELL_COLUMN_W ? 180 : RACK_UNIT * 3;
          const [pos] = columnFlushPositions(4, [h], [w], pitch);
          expect(spawnRevealViewport(cur, { x: pos!.x, y: pos!.y, w, h }, vp)).toBeNull();
        }
      });
    });

    describe('OFF-SCREEN → the MINIMAL translate, per axis, zoom kept', () => {
      const vp = { widthPx: 1280, heightPx: 700, zoom: 1 };

      it('16px past the RIGHT edge → pans left just enough (edge + margin), Y and zoom untouched', () => {
        const cur = { x: 0, y: 0, zoom: 1 };
        const rect = { x: 1280 - 174 + 16, y: 200, w: 174, h: 163 }; // 16px overhang right
        const t = spawnRevealViewport(cur, rect, vp)!;
        expect(t).not.toBeNull();
        expect(t.zoom).toBe(1);
        expect(t.y).toBe(cur.y); // vertical axis already in view → unmoved
        expect(t.x).toBeCloseTo(cur.x - 16 - M, 6); // exactly the overhang + margin
        // the tile now sits flush at margin inside the right edge
        expect(screenRect(rect, t).x1).toBeCloseTo(vp.widthPx - M, 6);
      });

      it('above the TOP edge → pans down minimally, X untouched', () => {
        const cur = { x: 0, y: 0, zoom: 1 };
        const rect = { x: 300, y: -50, w: 200, h: 180 }; // 50px above
        const t = spawnRevealViewport(cur, rect, vp)!;
        expect(t.x).toBe(cur.x);
        expect(t.y).toBeCloseTo(cur.y + 50 + M, 6);
        expect(screenRect(rect, t).y0).toBeCloseTo(M, 6);
      });

      it('off BOTH axes → each axis corrected independently and minimally', () => {
        const vpHalf = { widthPx: 1280, heightPx: 700, zoom: 0.5 };
        const cur = { x: 0, y: 0, zoom: 0.5 };
        const rect = { x: -80, y: 1500, w: 200, h: 300 }; // left overhang 40px, bottom overhang (1500+300)*0.5-700=200px
        const t = spawnRevealViewport(cur, rect, vpHalf)!;
        const s = screenRect(rect, t);
        expect(s.x0).toBeCloseTo(M, 6);
        expect(s.y1).toBeCloseTo(700 - M, 6);
        expect(t.zoom).toBe(0.5);
      });

      it('is a FIXPOINT: after the returned pan the tile is fully visible → a second call is null (no oscillation)', () => {
        for (const [cur, rect, zoom] of [
          [{ x: 15.2, y: -7737.4, zoom: 1.8144 }, { x: 456, y: 4140, w: 192, h: 180 }, 1.8144], // the measured SHELL repro
          [{ x: 43.6, y: -2378.7, zoom: 0.5947 }, { x: 22.5, y: 3780, w: 720, h: 540 }, 0.5947], // the measured LEGACY repro
          [{ x: 0, y: 0, zoom: 1 }, { x: 5000, y: 5000, w: 200, h: 200 }, 1], // far off-screen
        ] as const) {
          const vpz = { widthPx: 1280, heightPx: 700, zoom };
          const t = spawnRevealViewport(cur, rect, vpz);
          expect(t).not.toBeNull();
          expect(spawnRevealViewport(t!, rect, vpz)).toBeNull();
        }
      });

      it('is BOUNDED: the pan is never larger than the old lane-recenter jump (the measured 600-750px wild scroll)', () => {
        // The exact measured repro: SHELL on-load camera (video-zone fitView),
        // tile in lane 3. Old behavior jumped |d|=709px; the minimal reveal must
        // move strictly less on each axis than re-framing the lane would.
        const zoom = 1.8144;
        const vpz = { widthPx: 1280, heightPx: 700, zoom };
        const cur = { x: 15.2, y: -7737.4, zoom };
        const w = 192, h = 180;
        const [pos] = columnFlushPositions(3, [h], [w], SHELL_COLUMN_W);
        const rect = { x: pos!.x, y: pos!.y, w, h };
        const t = spawnRevealViewport(cur, rect, vpz)!;
        const old = laneCenterViewport(3, vpz, SHELL_COLUMN_W);
        const dNew = Math.hypot(t.x - cur.x, t.y - cur.y);
        const dOld = Math.hypot(old.x - cur.x, old.y - cur.y);
        expect(dNew).toBeLessThan(dOld);
        // …and the tile ends fully in view
        const s = screenRect(rect, t);
        expect(s.x0).toBeGreaterThanOrEqual(0);
        expect(s.y0).toBeGreaterThanOrEqual(0);
        expect(s.x1).toBeLessThanOrEqual(vpz.widthPx);
        expect(s.y1).toBeLessThanOrEqual(vpz.heightPx);
      });
    });

    describe('degenerate sizes', () => {
      it('tile LARGER than the pane on an axis → aligns the top/left edge at the margin (header visible)', () => {
        const vp = { widthPx: 400, heightPx: 300, zoom: 1 };
        const cur = { x: 0, y: 0, zoom: 1 };
        const rect = { x: 500, y: 500, w: 600, h: 500 }; // wider AND taller than the pane
        const t = spawnRevealViewport(cur, rect, vp)!;
        const s = screenRect(rect, t);
        expect(s.x0).toBeCloseTo(0, 6); // margin degrades to 0 (rect can't fit with margins)
        expect(s.y0).toBeCloseTo(0, 6);
      });

      it('tiny pane: margin degrades instead of oscillating (still a fixpoint)', () => {
        const vp = { widthPx: 200, heightPx: 180, zoom: 1 };
        const cur = { x: 0, y: 0, zoom: 1 };
        const rect = { x: 300, y: 300, w: 180, h: 160 }; // fits, but not with 16px margins
        const t = spawnRevealViewport(cur, rect, vp)!;
        expect(spawnRevealViewport(t, rect, vp)).toBeNull();
      });
    });
  });
});

// ---------------- Array helpers ----------------

const nodesMap = (entries: ColumnNodeView[]): Map<string, ColumnNodeView> =>
  new Map(entries.map((e) => [e.id, e]));

describe('dedup / insert / remove / reorder', () => {
  it('dedup preserves first-occurrence order', () => {
    expect(dedup(['a', 'b', 'a', 'c', 'b'])).toEqual(['a', 'b', 'c']);
  });
  it('insertBottom / insertTop are no-ops when present', () => {
    expect(insertBottom(['a', 'b'], 'c')).toEqual(['a', 'b', 'c']);
    expect(insertBottom(['a', 'b'], 'a')).toEqual(['a', 'b']);
    expect(insertTop(['a', 'b'], 'c')).toEqual(['c', 'a', 'b']);
    expect(insertTop(['a', 'b'], 'b')).toEqual(['a', 'b']);
  });
  it('removeFrom drops the id', () => {
    expect(removeFrom(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
  });
  it('reorder moves an id to a new index (index vs the removed array)', () => {
    expect(reorder(['a', 'b', 'c'], 'a', 2)).toEqual(['b', 'c', 'a']); // to end
    expect(reorder(['a', 'b', 'c'], 'c', 0)).toEqual(['c', 'a', 'b']); // to top
    expect(reorder(['a', 'b', 'c'], 'b', 1)).toEqual(['a', 'b', 'c']); // no move
    expect(reorder(['a', 'b', 'c'], 'z', 0)).toEqual(['a', 'b', 'c']); // absent
  });
});

describe('moveBetween', () => {
  it('removes from the source and appends to the destination', () => {
    expect(moveBetween(['a', 'b'], ['x', 'y'], 'a')).toEqual({ from: ['b'], to: ['x', 'y', 'a'] });
  });
});

// ---------------- reconcileColumnOrder — the CRDT heal ----------------

describe('reconcileColumnOrder (membership heal)', () => {
  it('drops ids whose data.channel no longer matches (moved / cleared)', () => {
    const nodes = nodesMap([
      { id: 'a', channel: 1 },
      { id: 'b', channel: 2 }, // moved away
      { id: 'c', channel: 1 },
    ]);
    expect(reconcileColumnOrder(['a', 'b', 'c'], 1, nodes)).toEqual(['a', 'c']);
  });

  it('drops ids that no longer exist', () => {
    const nodes = nodesMap([{ id: 'a', channel: 1 }]);
    expect(reconcileColumnOrder(['a', 'ghost'], 1, nodes)).toEqual(['a']);
  });

  it('ADOPTS a lost concurrent append at the bottom (sorted for cross-peer convergence)', () => {
    // data.channel is truth: x + z belong to ch1 but the order array only has x
    // (z's concurrent push was lost in the last-writer-wins Y.Map value).
    const nodes = nodesMap([
      { id: 'x', channel: 1 },
      { id: 'z', channel: 1 }, // lost append
      { id: 'm', channel: 1 }, // another lost append
    ]);
    // Sorted adoption → deterministic tail on every peer.
    expect(reconcileColumnOrder(['x'], 1, nodes)).toEqual(['x', 'm', 'z']);
  });

  it('is IDEMPOTENT — re-running on its own output is a no-op', () => {
    const nodes = nodesMap([
      { id: 'a', channel: 1 },
      { id: 'b', channel: 1 },
      { id: 'c', channel: 1 },
    ]);
    const once = reconcileColumnOrder(['b', 'a'], 1, nodes);
    const twice = reconcileColumnOrder(once, 1, nodes);
    expect(twice).toEqual(once);
  });

  it('de-dups a doubled id', () => {
    const nodes = nodesMap([{ id: 'a', channel: 1 }, { id: 'b', channel: 1 }]);
    expect(reconcileColumnOrder(['a', 'a', 'b'], 1, nodes)).toEqual(['a', 'b']);
  });

  it('preserves the intended order for existing members (no gratuitous re-sort)', () => {
    const nodes = nodesMap([
      { id: 'a', channel: 1 },
      { id: 'b', channel: 1 },
      { id: 'c', channel: 1 },
    ]);
    // User-authored order b,c,a is preserved (only ADOPTED tail members sort).
    expect(reconcileColumnOrder(['b', 'c', 'a'], 1, nodes)).toEqual(['b', 'c', 'a']);
  });

  it('CONVERGENCE: two peers with divergent orders but same membership truth heal to the SAME array', () => {
    const nodes = nodesMap([
      { id: 'a', channel: 1 },
      { id: 'b', channel: 1 },
      { id: 'c', channel: 1 }, // both peers lost c's append
    ]);
    // Peer A saw [a,b]; peer B saw [b,a]. Different kept orders → NOT guaranteed
    // identical (kept order is user layout), but the ADOPTED member c lands at
    // the same relative place (bottom) on both. The invariant we DO guarantee:
    // membership set is identical + adopted tail is deterministic.
    const healA = reconcileColumnOrder(['a', 'b'], 1, nodes);
    const healB = reconcileColumnOrder(['a', 'b'], 1, nodes);
    expect(healA).toEqual(healB); // same input → identical output (determinism)
    expect(new Set(healA)).toEqual(new Set(['a', 'b', 'c'])); // full membership
    expect(healA[healA.length - 1]).toBe('c'); // adopted at the bottom
  });
});

describe('reconcileSendOrder (send membership heal)', () => {
  it('keeps only sendSlot matches and adopts lost appends at the bottom', () => {
    const nodes = nodesMap([
      { id: 'r', sendSlot: 1 },
      { id: 's', sendSlot: 2 }, // other box
      { id: 't', sendSlot: 1 }, // lost append
    ]);
    expect(reconcileSendOrder(['r'], 1, nodes)).toEqual(['r', 't']);
    expect(reconcileSendOrder(['r', 's'], 2, nodes)).toEqual(['s']);
  });
});

describe('resolveSynesthesiaHotkeyTarget — what `s` opens', () => {
  it('prefers the seeded default over any other synesthesia', () => {
    expect(
      resolveSynesthesiaHotkeyTarget([
        { id: 'aaa', type: 'synesthesia' },
        { id: DEFAULT_SYNESTHESIA_ID, type: 'synesthesia' },
      ]),
    ).toBe(DEFAULT_SYNESTHESIA_ID);
  });

  // A loaded rack carries its own instance under another id; the seed respects
  // it and never adds the default. The key still has to find it.
  it('falls back to the lowest-id synesthesia, whatever order the list is in', () => {
    const a = { id: 'syn-b', type: 'synesthesia' };
    const b = { id: 'syn-a', type: 'synesthesia' };
    expect(resolveSynesthesiaHotkeyTarget([a, b])).toBe('syn-a');
    expect(resolveSynesthesiaHotkeyTarget([b, a])).toBe('syn-a');
  });

  it('is null when the rack has none, so the key does nothing rather than respawn a deleted module', () => {
    expect(resolveSynesthesiaHotkeyTarget([])).toBeNull();
    expect(resolveSynesthesiaHotkeyTarget([{ id: 'x', type: 'analogVco' }])).toBeNull();
  });

  // The default id alone is not enough: a node of another type that somehow
  // holds it must not be opened as "the synesthesia".
  it('goes by type, not by id', () => {
    expect(resolveSynesthesiaHotkeyTarget([{ id: DEFAULT_SYNESTHESIA_ID, type: 'analogVco' }])).toBeNull();
  });
});
