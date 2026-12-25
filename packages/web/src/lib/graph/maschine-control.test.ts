// MASCHINE CONTROL — the panel's fixed numbers and the module finder. What the
// knobs and screens do is the modes' business (maschine-modes.test.ts); nothing
// is stored on the node for them.

import { afterEach, describe, expect, it } from 'vitest';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from './types';
import {
  MASCHINE_CONTROL_TYPE,
  MASCHINE_ENCODERS,
  MASCHINE_SCREENS,
  encodersOfScreen,
  isEncoderIndex,
  isScreenIndex,
  listMaschineControls,
  maschineName,
  readMaschineData,
  screenOfEncoder,
} from './maschine-control';

const MID = 'maschine-ydoc-test';
const EXTRA_IDS = ['mc-other'];

function makeNode(id: string, type: string, domain = 'audio', data: Record<string, unknown> = {}): void {
  patch.nodes[id] = { id, type, domain, position: { x: 0, y: 0 }, params: {}, data } as unknown as ModuleNode;
}

afterEach(() => {
  for (const id of [MID, ...EXTRA_IDS]) {
    if (patch.nodes[id]) delete patch.nodes[id];
  }
});

describe('maschine control — geometry', () => {
  it('puts four encoders under each screen, covering all of them exactly once', () => {
    const seen: number[] = [];
    for (let s = 0; s < MASCHINE_SCREENS; s++) {
      for (const e of encodersOfScreen(s)) {
        expect(screenOfEncoder(e)).toBe(s);
        seen.push(e);
      }
    }
    expect(seen).toEqual(Array.from({ length: MASCHINE_ENCODERS }, (_, i) => i));
  });

  it('bounds the indices', () => {
    expect(isEncoderIndex(0)).toBe(true);
    expect(isEncoderIndex(MASCHINE_ENCODERS - 1)).toBe(true);
    expect(isEncoderIndex(MASCHINE_ENCODERS)).toBe(false);
    expect(isEncoderIndex(-1)).toBe(false);
    expect(isEncoderIndex(1.5)).toBe(false);
    expect(isScreenIndex(MASCHINE_SCREENS - 1)).toBe(true);
    expect(isScreenIndex(MASCHINE_SCREENS)).toBe(false);
  });
});

describe('maschine control — readers', () => {
  it('tolerates a node with no data', () => {
    expect(readMaschineData(undefined)).toEqual({});
    expect(maschineName(undefined)).toBe('Maschine Control');
    expect(maschineName({ data: { name: '  ' } })).toBe('Maschine Control');
    expect(maschineName({ data: { name: 'Rig' } })).toBe('Rig');
  });

  it('lists only maschineControl nodes, including one saved with the old encoder keys', () => {
    makeNode(MID, MASCHINE_CONTROL_TYPE, 'meta', {
      slots: { '0': { moduleId: 'gone', paramId: 'cutoff' } },
      screens: { '1': { moduleId: 'gone' } },
    });
    makeNode('mc-other', 'analogVco');
    const ids = listMaschineControls(patch.nodes).map((m) => m.id);
    expect(ids).toContain(MID);
    expect(ids).not.toContain('mc-other');
  });
});
