// WHICH CLIP PLAYER A CONTROLLER DRIVES. Every controller must answer it the
// way the lane wiring does (`canonicalClipPlayerId`): the rack's pinned clip
// player, or the lowest id when there is no pinned one. Real store, live seams.

import { afterEach, describe, expect, it } from 'vitest';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from '$lib/graph/types';
import { PINNED_CLIP_ID } from '$lib/graph/column-reconcile';
import { canonicalClipPlayerId } from '$lib/graph/lane-colors';
import { firstClipplayer as launchpadClipplayer } from './launchpad-cell-actions';
import { firstClipplayer as push2Clipplayer } from './push2-cell-actions';

const added: string[] = [];
function add(id: string, type = 'clipplayer'): void {
  patch.nodes[id] = { id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {}, data: {} } as unknown as ModuleNode;
  added.push(id);
}
afterEach(() => {
  for (const id of added.splice(0)) delete patch.nodes[id];
});

describe.each([
  ['Launchpad', launchpadClipplayer],
  ['Push 2 and Maschine', push2Clipplayer],
])('%s', (_name, resolve) => {
  it('drives the pinned clip player, not one that was added first', () => {
    add('clipplayer-extra');
    add(PINNED_CLIP_ID);
    expect(resolve()).toBe(PINNED_CLIP_ID);
    expect(resolve()).toBe(canonicalClipPlayerId(patch.nodes));
  });

  it('with no pinned one, takes the lowest id whatever order they were added in', () => {
    add('clip-b');
    add('clip-a');
    expect(resolve()).toBe('clip-a');
  });

  it('is null with no clip player', () => {
    add('vca-x', 'vca');
    expect(resolve()).toBeNull();
  });
});
