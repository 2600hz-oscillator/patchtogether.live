// MASCHINE CONTROL data model. The mutators run against the SAME syncedStore +
// Y.Doc the live patch uses, so bindings become real Y.Maps once written — the
// only way to catch the "Type already integrated" trap. Do not mock the store.

import { afterEach, describe, expect, it } from 'vitest';
import { patch } from '$lib/graph/store';
import type { ModuleNode } from './types';
import {
  MASCHINE_CONTROL_TYPE,
  MASCHINE_ENCODERS,
  MASCHINE_SCREENS,
  assignEncoder,
  assignScreen,
  bindingAtEncoder,
  clearEncoder,
  clearScreen,
  encoderForBinding,
  encodersOfScreen,
  isEncoderIndex,
  isScreenIndex,
  listMaschineControls,
  maschineName,
  maschineSlotLabel,
  pruneMaschineDangling,
  readMaschineData,
  screenForSource,
  screenOfEncoder,
  setEncoderName,
  sourceAtScreen,
} from './maschine-control';

const MID = 'maschine-ydoc-test';
const EXTRA_IDS = ['mc-src-a', 'mc-src-b', 'mc-other'];

function makeNode(id: string, type: string, domain = 'audio'): void {
  patch.nodes[id] = {
    id,
    type,
    domain,
    position: { x: 0, y: 0 },
    params: {},
    data: {},
  } as unknown as ModuleNode;
}

function makeMaschine(): void {
  makeNode(MID, MASCHINE_CONTROL_TYPE, 'meta');
}

const data = () => readMaschineData(patch.nodes[MID]);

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

  it('prefers a custom slot name and ignores a blank one', () => {
    expect(maschineSlotLabel({ name: 'Bite' }, 'Cutoff')).toBe('Bite');
    expect(maschineSlotLabel({ name: '   ' }, 'Cutoff')).toBe('Cutoff');
    expect(maschineSlotLabel(undefined, 'Cutoff')).toBe('Cutoff');
  });

  it('lists only maschineControl nodes', () => {
    makeMaschine();
    makeNode('mc-other', 'analogVco');
    const ids = listMaschineControls(patch.nodes).map((m) => m.id);
    expect(ids).toContain(MID);
    expect(ids).not.toContain('mc-other');
  });
});

describe('maschine control — encoder mutators on the real Y.Doc', () => {
  it('assigns to exactly the requested encoder', () => {
    makeMaschine();
    assignEncoder(MID, 5, 'vco-1', 'tune');
    expect(bindingAtEncoder(data(), 5)).toEqual({ moduleId: 'vco-1', paramId: 'tune' });
    expect(bindingAtEncoder(data(), 4)).toBeUndefined();
    expect(encoderForBinding(data(), 'vco-1', 'tune')).toBe(5);
  });

  it('survives repeated assigns to different encoders', () => {
    makeMaschine();
    expect(() => {
      assignEncoder(MID, 0, 'a', 'p');
      assignEncoder(MID, 1, 'a', 'q');
      assignEncoder(MID, 7, 'b', 'p');
    }).not.toThrow();
    expect(Object.keys(data().slots ?? {}).sort()).toEqual(['0', '1', '7']);
  });

  it('overwrites an occupied encoder', () => {
    makeMaschine();
    assignEncoder(MID, 2, 'a', 'p');
    assignEncoder(MID, 2, 'b', 'q');
    expect(bindingAtEncoder(data(), 2)).toEqual({ moduleId: 'b', paramId: 'q' });
  });

  it('moves a pointer instead of duplicating it', () => {
    makeMaschine();
    assignEncoder(MID, 1, 'vco-1', 'tune');
    assignEncoder(MID, 6, 'vco-1', 'tune');
    expect(bindingAtEncoder(data(), 1)).toBeUndefined();
    expect(encoderForBinding(data(), 'vco-1', 'tune')).toBe(6);
  });

  it('refuses an out-of-range encoder', () => {
    makeMaschine();
    assignEncoder(MID, MASCHINE_ENCODERS, 'a', 'p');
    assignEncoder(MID, -1, 'a', 'p');
    expect(Object.keys(data().slots ?? {})).toEqual([]);
  });

  it('clears one encoder and leaves the rest', () => {
    makeMaschine();
    assignEncoder(MID, 0, 'a', 'p');
    assignEncoder(MID, 1, 'b', 'q');
    clearEncoder(MID, 0);
    expect(bindingAtEncoder(data(), 0)).toBeUndefined();
    expect(bindingAtEncoder(data(), 1)).toEqual({ moduleId: 'b', paramId: 'q' });
    expect(() => assignEncoder(MID, 0, 'c', 'r')).not.toThrow();
  });

  it('names, renames, trims and un-names a slot in place', () => {
    makeMaschine();
    assignEncoder(MID, 3, 'a', 'p');
    setEncoderName(MID, 3, 'Color');
    expect(bindingAtEncoder(data(), 3)?.name).toBe('Color');
    setEncoderName(MID, 3, '  Tone ');
    expect(bindingAtEncoder(data(), 3)?.name).toBe('Tone');
    setEncoderName(MID, 3, '  ');
    expect(bindingAtEncoder(data(), 3)?.name).toBeUndefined();
  });

  it('never writes to a node that is not a maschineControl', () => {
    makeNode('mc-other', 'analogVco');
    assignEncoder('mc-other', 0, 'a', 'p');
    expect(readMaschineData(patch.nodes['mc-other']).slots).toBeUndefined();
  });
});

describe('maschine control — screen mutators on the real Y.Doc', () => {
  it('assigns a source to a screen', () => {
    makeMaschine();
    assignScreen(MID, 1, 'rec-1');
    expect(sourceAtScreen(data(), 1)).toBe('rec-1');
    expect(sourceAtScreen(data(), 0)).toBeNull();
    expect(screenForSource(data(), 'rec-1')).toBe(1);
  });

  it('holds two different sources at once', () => {
    makeMaschine();
    assignScreen(MID, 0, 'rec-1');
    assignScreen(MID, 1, 'out-1');
    expect(sourceAtScreen(data(), 0)).toBe('rec-1');
    expect(sourceAtScreen(data(), 1)).toBe('out-1');
  });

  it('moves a source to the other screen instead of showing it twice', () => {
    makeMaschine();
    assignScreen(MID, 0, 'rec-1');
    assignScreen(MID, 1, 'rec-1');
    expect(sourceAtScreen(data(), 0)).toBeNull();
    expect(sourceAtScreen(data(), 1)).toBe('rec-1');
  });

  it('clears a screen and refuses an out-of-range one', () => {
    makeMaschine();
    assignScreen(MID, 0, 'rec-1');
    assignScreen(MID, MASCHINE_SCREENS, 'rec-2');
    clearScreen(MID, 0);
    expect(sourceAtScreen(data(), 0)).toBeNull();
    expect(Object.keys(data().screens ?? {})).toEqual([]);
  });
});

describe('maschine control — pruning', () => {
  it('drops pointers whose source is gone and keeps the live ones', () => {
    makeMaschine();
    makeNode('mc-src-a', 'analogVco');
    makeNode('mc-src-b', 'recorderbox', 'video');
    assignEncoder(MID, 0, 'mc-src-a', 'tune');
    assignEncoder(MID, 1, 'gone', 'x');
    assignScreen(MID, 0, 'mc-src-b');
    assignScreen(MID, 1, 'gone-video');
    expect(pruneMaschineDangling(MID)).toBe(2);
    expect(bindingAtEncoder(data(), 0)).toEqual({ moduleId: 'mc-src-a', paramId: 'tune' });
    expect(bindingAtEncoder(data(), 1)).toBeUndefined();
    expect(sourceAtScreen(data(), 0)).toBe('mc-src-b');
    expect(sourceAtScreen(data(), 1)).toBeNull();
  });

  it('is a no-op when nothing dangles', () => {
    makeMaschine();
    makeNode('mc-src-a', 'analogVco');
    assignEncoder(MID, 0, 'mc-src-a', 'tune');
    expect(pruneMaschineDangling(MID)).toBe(0);
    expect(pruneMaschineDangling('no-such-node')).toBe(0);
  });
});
