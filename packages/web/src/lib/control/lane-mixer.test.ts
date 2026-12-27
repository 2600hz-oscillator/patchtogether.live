import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { patch } from '$lib/graph/store';
import { PINNED_MIXER_ID } from '$lib/graph/column-reconcile';
import { laneMixer, soloLaneOnly, toggleLaneMute } from './lane-mixer';

const params = () => patch.nodes[PINNED_MIXER_ID]!.params as Record<string, number>;
const on = (what: 'muted' | 'soloed') => laneMixer()![what].flatMap((v, i) => (v ? [i] : []));

describe('lane mute and solo on the pinned mixer', () => {
  beforeEach(() => {
    patch.nodes[PINNED_MIXER_ID] = {
      id: PINNED_MIXER_ID, type: 'mixmstrs', domain: 'audio', position: { x: 0, y: 0 }, params: {}, data: {},
    } as never;
  });
  afterEach(() => { if (patch.nodes[PINNED_MIXER_ID]) delete patch.nodes[PINNED_MIXER_ID]; });

  it('a new mixer has nothing muted or soloed', () => {
    expect([on('muted'), on('soloed')]).toEqual([[], []]);
  });

  it('mute turns that channel over and no other', () => {
    toggleLaneMute(2);
    expect(params()).toEqual({ ch3_mute: 1 });
    expect(on('muted')).toEqual([2]);
    toggleLaneMute(2);
    expect(params()).toEqual({ ch3_mute: 0 });
  });

  it('solo is one lane, writes only what changes, and never touches a mute', () => {
    toggleLaneMute(3);
    soloLaneOnly(1);
    expect(params()).toEqual({ ch4_mute: 1, ch2_solo: 1 });
    params().ch6_solo = 1; // several, set on the screen
    expect(on('soloed')).toEqual([1, 5]);
    soloLaneOnly(3);
    expect(on('soloed')).toEqual([3]);
    soloLaneOnly(null);
    expect(on('soloed')).toEqual([]);
    expect(on('muted')).toEqual([3]);
  });

  it('a rack with no mixer: nothing to read, nothing to write', () => {
    delete patch.nodes[PINNED_MIXER_ID];
    toggleLaneMute(0);
    soloLaneOnly(0);
    expect(laneMixer()).toBeNull();
    expect(patch.nodes[PINNED_MIXER_ID]).toBeUndefined();
  });
});
