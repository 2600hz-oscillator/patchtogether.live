import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Awareness, applyAwarenessUpdate, encodeAwarenessUpdate, removeAwarenessStates } from 'y-protocols/awareness';
import { shareRecording } from '$lib/multiplayer/recording-presence';
import { removeAllPatchNodes, removePatchNode, removePatchNodeBridging } from './mutate';
import {
  RECORDING_ELSEWHERE,
  RECORDING_HERE,
  recordingBlocksRemoval,
  recordingHere,
  setRecordingHere,
} from './recording-lock';
import { patch } from './store';
import type { ModuleNode } from './types';

const ids = () => Object.keys(patch.nodes).sort();
const add = (id: string, type: string) => {
  patch.nodes[id] = { id, type, domain: 'audio', position: { x: 0, y: 0 }, params: {} } as ModuleNode;
};
const clear = () => {
  for (const id of recordingHere()) setRecordingHere(id, false);
  for (const id of Object.keys(patch.nodes)) delete patch.nodes[id];
};

beforeEach(() => {
  clear();
  add('tt', 'twotracks');
  add('vca', 'vca');
});
afterEach(clear);

describe('a module that is recording cannot be removed', () => {
  it('every shared way to remove it refuses, and works again once it stops', () => {
    setRecordingHere('tt', true);
    expect(removePatchNode('tt')).toBe(false);
    expect(removePatchNodeBridging('tt', () => undefined)).toBeNull();
    removeAllPatchNodes();
    expect(ids(), 'Clear removes nothing at all').toEqual(['tt', 'vca']);

    expect(removePatchNode('vca'), 'other modules are not held').toBe(true);

    setRecordingHere('tt', false);
    expect(removePatchNode('tt')).toBe(true);
    expect(ids()).toEqual([]);
  });

  it('somebody else recording blocks it too, until they stop or leave', () => {
    const mine = new Awareness(new Y.Doc());
    const theirs = new Awareness(new Y.Doc());
    const hear = () =>
      applyAwarenessUpdate(mine, encodeAwarenessUpdate(theirs, [theirs.clientID]), 'test');
    const stop = shareRecording(mine);
    try {
      theirs.setLocalStateField('recordingNodeIds', ['tt']);
      hear();
      expect(recordingBlocksRemoval(['tt'])).toBe(RECORDING_ELSEWHERE);
      expect(recordingBlocksRemoval(['vca'])).toBeNull();
      theirs.setLocalStateField('recordingNodeIds', []);
      hear();
      expect(recordingBlocksRemoval(['tt'])).toBeNull();

      theirs.setLocalStateField('recordingNodeIds', ['tt']);
      hear();
      removeAwarenessStates(mine, [theirs.clientID], 'left');
      expect(recordingBlocksRemoval(['tt']), 'they closed the tab').toBeNull();

      // And this browser's own is told to the others.
      setRecordingHere('tt', true);
      expect(mine.getLocalState()).toMatchObject({ recordingNodeIds: ['tt'] });
      expect(recordingBlocksRemoval(['tt'])).toBe(RECORDING_HERE);
    } finally {
      stop();
      mine.destroy();
      theirs.destroy();
    }
  });
});
