import { afterEach, describe, expect, it } from 'vitest';
import { patch, ydoc } from './store';
import { isTransportRunning, setTransportRunning, transportBpm } from './rack-transport';
import type { ModuleNode } from './types';

const ID = 'pinned-timelorde';
const clock = () => patch.nodes[ID] as ModuleNode | undefined;

afterEach(() => {
  ydoc.transact(() => { if (patch.nodes[ID]) delete patch.nodes[ID]; });
});

describe('the rack transport', () => {
  it('a new rack is playing at the default tempo before anything is stored', () => {
    expect(isTransportRunning({ params: {} })).toBe(true);
    expect(transportBpm({ params: {} })).toBe(120);
  });

  it('with no clock there is nothing playing', () => {
    expect(isTransportRunning(null)).toBe(false);
  });

  it('shows the tempo as a whole number', () => {
    expect(transportBpm({ params: { bpm: 97.6 } })).toBe(98);
  });

  it('play and stop are the clock\'s own `running` param', () => {
    ydoc.transact(() => {
      patch.nodes[ID] = {
        id: ID, type: 'timelorde', domain: 'audio', position: { x: 0, y: 0 }, params: {}, data: {},
      } as ModuleNode;
    });
    setTransportRunning(ID, false);
    expect(clock()?.params.running).toBe(0);
    expect(isTransportRunning(clock())).toBe(false);
    setTransportRunning(ID, true);
    expect(clock()?.params.running).toBe(1);
    expect(isTransportRunning(clock())).toBe(true);
  });
});
