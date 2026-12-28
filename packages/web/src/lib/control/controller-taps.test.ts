// The owner's rulings of 2026-12-26, on every surface that has clip pads and
// goes through its own code: one Launchpad, the Launchpad pair, the Push 2 and
// the monome grid. "Double-tap is launch-now on every hardware surface", and an
// edit made on a controller is on the one undo.
//
// Each surface is its in-memory device (no MIDI port is opened) over the real
// graph store. The time between two taps comes from a clock the test sets.
// The Maschine+ keeps its own rules: maschine-modes.test.ts, maschine-world.test.ts.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('$lib/audio/scheduler-clock', () => ({
  SCHEDULER_TICK_MS: 25,
  getSchedulerClock: () => ({ subscribe: () => () => {}, usingWorker: false, dispose: () => {} }),
}));

import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { clipIndex, defaultNoteClip, type ClipPlayerData, type NoteClipRecord } from '$lib/audio/modules/clip-types';
import { clipplayerSetNowSticky } from '$lib/ui/modules/clipplayer/clipplayer-face-selection.svelte';
import { MASCHINE_DOUBLE_TAP_MS } from './maschine/maschine-modes';
import { DOUBLE_TAP_MS } from './double-tap';
import { __test_resetClipUndo, clipCanRedo, clipCanUndo } from './clip-undo';
import { redoLatestEdit, undoLatestEdit } from './edit-undo';
import {
  __test_resetLaunchpad,
  installSimulatedLaunchpad,
  installSimulatedLaunchpadSingle,
} from './launchpad/launchpad-device.svelte';
import {
  __test_mode,
  __test_resetBinding as resetLaunchpadBinding,
  __test_setDeployment,
  bindLaunchpadToClip,
} from './launchpad/launchpad-control.svelte';
import {
  CC_EDIT_SCALE,
  CC_TEMPO_UP,
  DECK_EDIT_COL,
  DECK_ROW,
  clipIndexToGridPad,
  clipIndexToLPad,
  colTopCc,
} from './launchpad/launchpad-map';
import { __test_resetPush2 } from './push2/push2-device.svelte';
import { __test_resetPush2Control, installSimulatedPush2AndBind } from './push2/push2-control.svelte';
import { PUSH_CC_PERMANENT_BASE } from './push2/push2-map';
import { __test_resetGrid, installSimulatedGrid } from './monome/monome-device.svelte';
import { __test_resetBinding as resetGridBinding, bindGridToClip } from './monome/monome-control.svelte';
import { EDIT_PAD, SCALE_PAD, clipIndexToPad } from './monome/monome-map';

// The permanent top row on one device: GRID is its 2nd button, undo its 6th.
const CC_VIEW_GRID = colTopCc(1);
const CC_UNDO = colTopCc(5);
const PUSH_CC_GRID = PUSH_CC_PERMANENT_BASE + 1;

const CP = 'ct-cp';
const LANE = 1;
const SLOT = 2;
const CLIP = clipIndex(SLOT, LANE);
const EMPTY = clipIndex(4, LANE);

interface Surface {
  /** Press and let go of the pad for one clip. */
  tap(index: number): void;
  /** Open a clip's note editor the way the surface does it. */
  open(index: number): void;
  /** Press and let go of one pad of the note editor. */
  note(hold?: () => void): void;
}

const SURFACES: Record<string, () => Promise<Surface>> = {
  'one Launchpad': async () => {
    const sim = await installSimulatedLaunchpadSingle();
    __test_setDeployment('single', 'grid');
    bindLaunchpadToClip(CP);
    const press = (x: number, y: number, hold?: () => void) => {
      sim.press('L', x, y);
      hold?.();
      sim.release('L', x, y);
    };
    const tap = (i: number) => press(clipIndexToGridPad(i).x, clipIndexToGridPad(i).y);
    return {
      tap,
      open: (i) => {
        sim.cc('L', CC_VIEW_GRID, 127);
        tap(i);
        sim.cc('L', CC_VIEW_GRID, 0);
      },
      note: (hold) => press(2, 2, hold),
    };
  },
  'a Launchpad pair': async () => {
    const sim = await installSimulatedLaunchpad();
    bindLaunchpadToClip(CP);
    const tap = (i: number) => {
      const p = clipIndexToLPad(i)!;
      sim.press('L', p.x, p.y);
      sim.release('L', p.x, p.y);
    };
    return {
      tap,
      open: (i) => {
        sim.press('R', DECK_EDIT_COL, DECK_ROW);
        tap(i);
        sim.release('R', DECK_EDIT_COL, DECK_ROW);
      },
      note: (hold) => {
        sim.press('R', 2, 2);
        hold?.();
        sim.release('R', 2, 2);
      },
    };
  },
  'the Push 2': async () => {
    const sim = await installSimulatedPush2AndBind(CP);
    __test_setDeployment('single', 'grid');
    const press = (x: number, y: number, hold?: () => void) => {
      sim.press(x, y);
      hold?.();
      sim.release(x, y);
    };
    const tap = (i: number) => press(clipIndexToGridPad(i).x, clipIndexToGridPad(i).y);
    return {
      tap,
      open: (i) => {
        sim.cc(PUSH_CC_GRID, 127);
        tap(i);
        sim.cc(PUSH_CC_GRID, 0);
      },
      note: (hold) => press(2, 2, hold),
    };
  },
  'the monome grid': async () => {
    const sim = await installSimulatedGrid();
    bindGridToClip(CP);
    const press = (x: number, y: number, hold?: () => void) => {
      sim.press(x, y);
      hold?.();
      sim.release(x, y);
    };
    const tap = (i: number) => press(clipIndexToPad(i)!.x, clipIndexToPad(i)!.y);
    return {
      tap,
      open: (i) => {
        sim.press(EDIT_PAD.x, EDIT_PAD.y);
        tap(i);
        sim.release(EDIT_PAD.x, EDIT_PAD.y);
      },
      note: (hold) => press(2, 2, hold),
    };
  },
};

const data = () => patch.nodes[CP]!.data as ClipPlayerData;
const lane = () => ({ queued: data().queued?.[LANE] ?? null, now: data().queuedImmediate?.[LANE] === true });
const steps = (i: number) => (data().clips?.[String(i)] as NoteClipRecord | undefined)?.steps.length;

/** What the engine does with a queued launch or stop when its time comes. */
function engineApplies(): void {
  const q = data().queued?.[LANE];
  if (q === null || q === undefined) return;
  const playing = Array.from({ length: 8 }, (_, i) => data().playing?.[i] ?? null);
  playing[LANE] = q === 'stop' ? null : q;
  data().playing = playing;
  data().queued = new Array(8).fill(null);
  data().queuedImmediate = new Array(8).fill(false);
}

let clock = 0;

beforeEach(() => {
  clock = 10_000;
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  resetLaunchpadBinding();
  resetGridBinding();
  __test_resetLaunchpad();
  __test_resetPush2Control();
  __test_resetPush2();
  __test_resetGrid();
  __test_resetClipUndo();
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
  patch.nodes[CP] = {
    id: CP, type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
    data: { clips: { [String(CLIP)]: defaultNoteClip() } },
  } as never;
  clipplayerSetNowSticky(CP, false);
});
afterEach(() => vi.restoreAllMocks());

it('every controller uses the same double-tap window', () => {
  expect(MASCHINE_DOUBLE_TAP_MS).toBe(DOUBLE_TAP_MS);
});

describe.each(Object.keys(SURFACES))('%s', (name) => {
  let s: Surface;
  beforeEach(async () => {
    s = await SURFACES[name]!();
  });

  it('one tap waits for the loop; with NOW switched on on the screen it does not', () => {
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: SLOT, now: false });
    data().queued = new Array(8).fill(null);
    clock += 1000;
    clipplayerSetNowSticky(CP, true);
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: SLOT, now: true });
  });

  it('a second quick tap launches now, and leaves nothing to fire later', () => {
    s.tap(CLIP);
    clock += DOUBLE_TAP_MS;
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: SLOT, now: true });
    engineApplies();
    expect(data().playing?.[LANE]).toBe(SLOT);
    expect(lane()).toEqual({ queued: null, now: false });
  });

  it('two slower taps are two single taps', () => {
    s.tap(CLIP);
    engineApplies();
    clock += DOUBLE_TAP_MS + 1;
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: 'stop', now: false });
  });

  it('a clip that is playing plays on: the first tap’s stop is dropped, or made good', () => {
    data().playing = [null, SLOT, null, null, null, null, null, null];
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: 'stop', now: false });
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: SLOT, now: true });
    engineApplies();

    // With NOW on, the first tap has stopped it by the time the second comes.
    clock += 1000;
    clipplayerSetNowSticky(CP, true);
    s.tap(CLIP);
    engineApplies();
    expect(data().playing?.[LANE]).toBeNull();
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: SLOT, now: true });
  });

  it('the loop coming round between the two taps does not turn the second into a stop', () => {
    s.tap(CLIP);
    engineApplies();
    s.tap(CLIP);
    expect(lane()).toEqual({ queued: SLOT, now: true });
  });

  it('a third quick tap is a new first one, and quick taps on two pads are two launches', () => {
    s.tap(CLIP);
    s.tap(CLIP);
    engineApplies();
    s.tap(CLIP);
    expect(lane().queued).toBe('stop');

    data().queued = new Array(8).fill(null);
    data().clips![String(clipIndex(0, 0))] = defaultNoteClip();
    s.tap(clipIndex(0, 0));
    expect(data().queued?.[0]).toBe(0);
    expect(data().queuedImmediate?.[0] ?? false).toBe(false);
  });

  it('launching does not open the clip, and is not an undo step', () => {
    s.tap(CLIP);
    s.tap(CLIP);
    if (name !== 'the monome grid') expect(__test_mode()).toMatchObject({ singleView: 'grid', mode: 'session', selectedClipIndex: 0 });
    expect(clipCanUndo(CP)).toBe(false);
  });

  it('a note entered here is one undo step, and undo leaves a launch made after it alone', () => {
    const before = steps(CLIP)!;
    s.open(CLIP);
    s.note();
    expect(steps(CLIP)).toBe(before + 1);
    data().playing = [null, SLOT, null, null, null, null, null, null]; // launched since
    expect(undoLatestEdit()).toBe(true);
    expect(steps(CLIP)).toBe(before);
    expect(data().playing?.[LANE]).toBe(SLOT);
    expect(undoLatestEdit(), 'opening the clip was not an edit').toBe(false);
    redoLatestEdit();
    expect(steps(CLIP)).toBe(before + 1);
    expect(clipCanRedo(CP)).toBe(false);
  });

  it('two quick presses are two steps', () => {
    const before = steps(CLIP)!;
    s.open(CLIP);
    s.note();
    s.note(); // the same pad: the note goes again
    expect(steps(CLIP)).toBe(before);
    undoLatestEdit();
    expect(steps(CLIP)).toBe(before + 1);
  });

  it('a clip made by opening an empty pad is undone', () => {
    s.open(EMPTY);
    expect(data().clips?.[String(EMPTY)]).toBeDefined();
    undoLatestEdit();
    expect(data().clips?.[String(EMPTY)]).toBeUndefined();
  });
});

describe('the edits that were outside undo', () => {
  it('monome: the scale', async () => {
    const s = await SURFACES['the monome grid']!();
    const sim = await installSimulatedGrid();
    s.open(CLIP);
    const before = (data().clips![String(CLIP)] as NoteClipRecord).scale;
    sim.press(SCALE_PAD.x, SCALE_PAD.y);
    expect((data().clips![String(CLIP)] as NoteClipRecord).scale).not.toBe(before);
    undoLatestEdit();
    expect((data().clips![String(CLIP)] as NoteClipRecord).scale).toBe(before);
  });

  it('Launchpad pair: the scale, and the tempo like the screen’s own buttons', async () => {
    patch.nodes['ct-tl'] = {
      id: 'ct-tl', type: 'timelorde', domain: 'audio', position: { x: 0, y: 0 }, params: { running: 1, bpm: 120 }, data: {},
    } as unknown as ModuleNode;
    const tempo = () => patch.nodes['ct-tl']!.params.bpm!;
    const s = await SURFACES['a Launchpad pair']!();
    const sim = await installSimulatedLaunchpad();
    sim.cc('R', CC_TEMPO_UP, 127);
    const bpm = tempo();
    expect(bpm).toBeGreaterThan(120);
    s.open(CLIP);
    const before = (data().clips![String(CLIP)] as NoteClipRecord).scale;
    sim.cc('R', CC_EDIT_SCALE, 127);
    expect((data().clips![String(CLIP)] as NoteClipRecord).scale).not.toBe(before);
    undoLatestEdit();
    expect((data().clips![String(CLIP)] as NoteClipRecord).scale).toBe(before);
    expect(tempo()).toBe(bpm);
    undoLatestEdit();
    expect(tempo()).toBe(120);
  });

  it('the Launchpad’s own undo button and Cmd-Z share the steps', async () => {
    const s = await SURFACES['one Launchpad']!();
    const sim = await installSimulatedLaunchpadSingle();
    const before = steps(CLIP);
    s.open(CLIP);
    s.note();
    sim.cc('L', CC_UNDO, 127);
    expect(steps(CLIP)).toBe(before);
    expect(undoLatestEdit(), 'not undone twice').toBe(false);
  });
});
