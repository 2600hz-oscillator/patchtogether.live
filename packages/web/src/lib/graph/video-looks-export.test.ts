// The rack export carries the video files that only a saved look uses.

import { describe, it, expect } from 'vitest';
import { captureLook, collectLookFileRefs, type LookNodeLike } from './video-looks';
import { collectLookOnlyVideoMedia, type LookFileBytes } from './video-looks-export';

function file(name: string, bytes: number[]): LookFileBytes {
  const u8 = Uint8Array.from(bytes);
  return { name, size: u8.length, arrayBuffer: async () => u8.buffer.slice(0) as ArrayBuffer };
}

/** A varispeed-shaped node holding `active` as its file and `slots` in its list. */
function varispeed(id: string, active: string | null, slots: (string | null)[]): LookNodeLike {
  return {
    id,
    type: 'videovarispeed',
    domain: 'video',
    params: { speed: 1 },
    data: {
      fileMeta: active ? { name: `${active}.mp4`, size: 10, duration: 1, handleId: active } : null,
      slotMeta: slots.map((h) => (h ? { name: `${h}.mp4`, size: 10, duration: 1, handleId: h } : null)),
    },
  };
}

function lookOf(...nodes: LookNodeLike[]) {
  return captureLook(nodes, { id: `L${Math.random()}`, paramDefaults: () => undefined, pool: undefined }).look;
}

describe('which files the looks name', () => {
  it('finds the active file and every slot, once each, with the module and the slot', () => {
    const looks = {
      '0': lookOf(varispeed('vv', 'hA', ['hA', 'hB', null, 'hC'])),
      '1': lookOf(varispeed('vv', 'hB', ['hA', 'hB', null, 'hC']), {
        id: 'vb', type: 'videobox', domain: 'video', params: {}, data: { fileMeta: { name: 'solo.mp4', handleId: 'hD' } },
      }),
    };
    const refs = collectLookFileRefs(looks);
    expect(refs.map((r) => r.handleId).sort()).toEqual(['hA', 'hB', 'hC', 'hD']);
    const byId = Object.fromEntries(refs.map((r) => [r.handleId, r]));
    expect(byId.hA).toEqual({ handleId: 'hA', nodeId: 'vv', name: 'hA.mp4' }); // the active file: no slot
    expect(byId.hB).toEqual({ handleId: 'hB', nodeId: 'vv', name: 'hB.mp4', slot: 1 });
    expect(byId.hC!.slot).toBe(3);
    expect(byId.hD).toEqual({ handleId: 'hD', nodeId: 'vb', name: 'solo.mp4' });
  });

  it('a look with no video files, an empty map and junk all give nothing', () => {
    expect(collectLookFileRefs(undefined)).toEqual([]);
    expect(collectLookFileRefs({})).toEqual([]);
    expect(collectLookFileRefs({ '0': lookOf({ id: 'bd', type: 'backdraft', params: { feedback: 1 } }) })).toEqual([]);
    expect(collectLookFileRefs({ '0': { not: 'a look' }, '1': null })).toEqual([]);
  });
});

describe('collecting the bytes for the export', () => {
  const refs = [
    { handleId: 'hA', nodeId: 'vv', name: 'a.mp4' },
    { handleId: 'hB', nodeId: 'vv', name: 'b.mp4', slot: 1 },
    { handleId: 'hC', nodeId: 'vv', name: '', slot: 3 },
  ];

  it('adds only the files the export does not have yet, under the id the look names', async () => {
    const store: Record<string, LookFileBytes> = { hA: file('a-on-disk.mp4', [1, 2, 3]), hB: file('b.mp4', [4, 5]), hC: file('c-on-disk.mp4', [6]) };
    const read: string[] = [];
    const got = await collectLookOnlyVideoMedia(
      refs,
      new Set(['hB']), // a module holds hB right now → already exported
      async (id) => { read.push(id); return store[id] ?? null; },
      1000,
    );
    expect(read, 'the file already in the export is not read again').toEqual(['hA', 'hC']);
    expect(got.missing).toEqual([]);
    expect(got.media).toEqual([
      { nodeId: 'vv', handleId: 'hA', role: 'video', name: 'a.mp4', bytes: Uint8Array.from([1, 2, 3]) },
      // the look recorded no name → the stored file's own name; slot rides along
      { nodeId: 'vv', handleId: 'hC', role: 'video', name: 'c-on-disk.mp4', bytes: Uint8Array.from([6]), slot: 3 },
    ]);
  });

  it('a file that is not here, cannot be read, is empty or is too big is reported, never fatal', async () => {
    const got = await collectLookOnlyVideoMedia(
      [
        { handleId: 'gone', nodeId: 'vv', name: 'gone.mp4' },
        { handleId: 'denied', nodeId: 'vv', name: 'denied.mp4' },
        { handleId: 'empty', nodeId: 'vv', name: 'empty.mp4' },
        { handleId: 'huge', nodeId: 'vv', name: '' },
        { handleId: 'ok', nodeId: 'vv', name: 'ok.mp4' },
      ],
      new Set(),
      async (id) => {
        if (id === 'gone') return null;
        if (id === 'denied') throw new Error('NotAllowedError');
        if (id === 'empty') return file('empty.mp4', []);
        if (id === 'huge') return file('huge.mp4', [1, 2, 3, 4, 5]);
        return file('ok.mp4', [9]);
      },
      4,
    );
    expect(got.missing).toEqual(['gone.mp4', 'denied.mp4', 'empty.mp4', 'huge']);
    expect(got.media.map((m) => m.handleId)).toEqual(['ok']);
  });

  it('the same file named twice is exported once', async () => {
    let reads = 0;
    const got = await collectLookOnlyVideoMedia(
      [{ handleId: 'hA', nodeId: 'vv', name: 'a.mp4' }, { handleId: 'hA', nodeId: 'other', name: 'a.mp4' }],
      new Set(),
      async () => { reads++; return file('a.mp4', [1]); },
      100,
    );
    expect(reads).toBe(1);
    expect(got.media).toHaveLength(1);
  });
});
