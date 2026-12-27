import { describe, it, expect } from 'vitest';
import { ALL_WORKFLOW_PINNED, WORKFLOW_DEFAULT_WIRES } from '$lib/graph/workflow-pins';
import { DEFAULT_VIDEO_OUT_ID, VIDEO_ZONE_DEFAULTS, videoZoneWiresFor } from '$lib/graph/channel-columns';
import { DEVICE_SLOTS } from '$lib/graph/device-slots';
import {
  clearRackQuestion,
  loadRackQuestion,
  newRackFromLandingQuestion,
  newRackFromRoomQuestion,
  newRackQuestion,
  rackHasContent,
  replaceBlocked,
} from './replace-rack';

type N = { id: string; type: string; data?: Record<string, unknown> };

/** What a rack nobody has touched holds. */
const bornNodes = (): N[] => [
  ...ALL_WORKFLOW_PINNED.map((s) => ({ id: s.id, type: s.type, data: { pinned: true } })),
  ...DEVICE_SLOTS.map((s) => ({ id: s.id, type: s.type, data: {} })),
  ...VIDEO_ZONE_DEFAULTS.map((s) => ({ id: s.id, type: s.type, data: {} })),
];
const bornEdges = () => [
  ...WORKFLOW_DEFAULT_WIRES,
  ...videoZoneWiresFor('recorderbox', DEFAULT_VIDEO_OUT_ID),
  ...videoZoneWiresFor('synesthesia', DEFAULT_VIDEO_OUT_ID),
];

describe('rackHasContent', () => {
  it('a rack nobody has touched has nothing in it', () => {
    expect(rackHasContent([], [])).toBe(false);
    expect(rackHasContent(bornNodes(), bornEdges())).toBe(false);
  });

  it('one added module counts', () => {
    expect(rackHasContent([...bornNodes(), { id: 'a', type: 'analogVco' }], bornEdges())).toBe(true);
  });

  it('a second module of a default type counts: the id is what makes one a default', () => {
    expect(rackHasContent([...bornNodes(), { id: 'mine', type: 'videoOut' }], bornEdges())).toBe(true);
  });

  it('a cable between two default modules counts when it is not a default cable', () => {
    const mine = {
      source: { nodeId: 'pinned-clipplayer', portId: 'pitch1' },
      target: { nodeId: 'pinned-mixmstrs', portId: 'ch1' },
    };
    expect(rackHasContent(bornNodes(), [...bornEdges(), mine])).toBe(true);
  });

  it.each(['clips', 'audio'])('something in the pinned clip player (%s) counts', (key) => {
    const withClip = (value: unknown) =>
      bornNodes().map((n) => (n.type === 'clipplayer' ? { ...n, data: { ...n.data, [key]: { '0': value } } } : n));
    expect(rackHasContent(withClip({ kind: 'note' }), bornEdges())).toBe(true);
    expect(rackHasContent(withClip(null), bornEdges())).toBe(false);
  });
});

describe('who may replace the rack', () => {
  const actions = ['clear', 'load', 'quickload', 'import'] as const;

  it('the first person, and anyone on their own rack, may do all of it', () => {
    for (const a of actions) expect(replaceBlocked(null, a)).toBeNull();
  });

  it('everyone else is told why, for the thing they are looking at', () => {
    const reasons = actions.map((a) => replaceBlocked('notFirst', a));
    for (const r of reasons) expect(r).toMatch(/^Only the first person here can /);
    expect(new Set(reasons).size).toBe(actions.length);
    for (const a of actions) expect(replaceBlocked('joining', a)).toMatch(/connected/);
  });
});

describe('the words', () => {
  const text = (q: { title: string; lines: string[] }) => [q.title, ...q.lines].join(' ');

  it('a new rack says the old one cannot be reached again', () => {
    for (const q of [newRackQuestion(), newRackFromLandingQuestion(), newRackFromRoomQuestion(true)]) {
      expect(text(q)).toContain('not be able to get back to it');
    }
  });

  it('leaving a room does not claim a loss when there is no private rack to lose', () => {
    expect(text(newRackFromRoomQuestion(false))).not.toContain('gone');
  });

  it('in a shared room it says the change is for everyone; on your own it does not', () => {
    for (const make of [
      (shared: boolean) => clearRackQuestion(shared, ''),
      (shared: boolean) => loadRackQuestion('Load slot 1?', shared),
    ]) {
      expect(text(make(true))).toContain('for everyone');
      expect(text(make(false))).not.toContain('everyone');
    }
  });

  it('Clear names what Undo cannot bring back, and only then', () => {
    expect(text(clearRackQuestion(false, 'TWOTRACKS tape'))).toContain('Undo cannot bring back the TWOTRACKS tape.');
    expect(text(clearRackQuestion(true, ''))).not.toContain('Undo');
  });
});
