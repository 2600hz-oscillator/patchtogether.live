// MEDIA in looks, against the real store: a look keeps the video file it
// names alive, a picture swaps with the scene, and every place that drops a
// replaced file asks first.

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { patch, ydoc } from './store';
import type { ModuleNode } from './types';
import type { ClipPlayerData } from '$lib/audio/modules/clip-types';
import { __test_resetClipUndo } from '$lib/control/clip-undo';
import { COLUMN_BASELINE_Y } from './channel-columns';
import { VIDEO_LOOK_POOL_MIN_CHARS, plainClone } from './video-looks';
import {
  clearVideoLook,
  mayDropReplacedVideoFile,
  recallVideoLook,
  saveVideoLook,
  videoFileHeldByLook,
  videoLookFileRefs,
} from './video-looks-store';
import { imageBytesDigest } from '$lib/ui/media/extras-producers';
import { setLayerKind, setLayerVideoFile, setLayerVideoSource } from './toybox-layers';
import { layerVideoWants } from '$lib/ui/media/node-toybox-layer-video-registry';
import { makeDefaultLayers } from '$lib/video/toybox-content';

const CLIP = 'media-clip';
const VV = 'media-vv';
const PB = 'media-pb';
const TB = 'media-tb';
const IN_Y = COLUMN_BASELINE_Y + 200;
const OWN = [CLIP, VV, PB, TB, 'media-clip-2'];

type Meta = { name: string; size: number; duration: number; handleId: string };
const meta = (h: string): Meta => ({ name: `${h}.mp4`, size: 10, duration: 1, handleId: h });

function vvData(): { fileMeta: Meta | null; slotMeta: (Meta | null)[] } {
  return patch.nodes[VV]!.data as never;
}
/** Load `h` as the module's file, the way a fresh pick writes it. */
function pick(h: string): void {
  ydoc.transact(() => {
    vvData().fileMeta = meta(h);
    vvData().slotMeta = [meta(h), null, null];
  });
}

beforeEach(() => {
  __test_resetClipUndo();
  ydoc.transact(() => {
    for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
    patch.nodes[CLIP] = {
      id: CLIP, type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
      data: { videoLooks: {}, videoMedia: {} },
    } as unknown as ModuleNode;
    patch.nodes[VV] = {
      id: VV, type: 'videovarispeed', domain: 'video', position: { x: 100, y: IN_Y }, params: { speed: 1 },
      data: { fileMeta: null, slotMeta: [null, null, null] },
    } as unknown as ModuleNode;
    patch.nodes[PB] = {
      id: PB, type: 'picturebox', domain: 'video', position: { x: 400, y: IN_Y }, params: {},
      data: { assets: [null, null, null], assetNames: [null, null, null] },
    } as unknown as ModuleNode;
  });
});

afterEach(() => {
  ydoc.transact(() => {
    for (const id of OWN) if (patch.nodes[id]) delete patch.nodes[id];
  });
});

describe('a saved look keeps its video file', () => {
  it('scene 1 uses clip A, scene 2 uses clip B: both files are held, and each comes back with its scene', () => {
    pick('hA');
    saveVideoLook(CLIP, 0);
    pick('hB');
    saveVideoLook(CLIP, 1);

    expect(videoFileHeldByLook('hA')).toBe(true);
    expect(videoFileHeldByLook('hB')).toBe(true);
    expect(videoFileHeldByLook('hZ')).toBe(false);
    expect(videoFileHeldByLook('')).toBe(false);
    expect(videoLookFileRefs().map((r) => r.handleId).sort()).toEqual(['hA', 'hB']);

    recallVideoLook(CLIP, 0);
    expect(vvData().fileMeta!.handleId).toBe('hA');
    expect(plainClone(vvData().slotMeta)[0]!.handleId).toBe('hA');
    recallVideoLook(CLIP, 1);
    expect(vvData().fileMeta!.handleId).toBe('hB');
  });

  it('THE DELETE GUARD: replacing a file a look still names must not drop its bytes', () => {
    pick('hA');
    saveVideoLook(CLIP, 0);
    // The player now picks clip B into the same module (scene 2 in the making).
    expect(mayDropReplacedVideoFile('hA', 'hB'), 'look 0 still wants hA').toBe(false);
    // NEGATIVE CONTROL — the guard is not simply "never": with no look naming
    // it, a replaced file IS dropped, exactly as before this feature.
    expect(mayDropReplacedVideoFile('hQ', 'hB')).toBe(true);
    clearVideoLook(CLIP, 0);
    expect(mayDropReplacedVideoFile('hA', 'hB'), 'nothing names hA any more').toBe(true);
  });

  it('the same id, or no previous file, is never a drop', () => {
    expect(mayDropReplacedVideoFile('hA', 'hA')).toBe(false);
    expect(mayDropReplacedVideoFile(undefined, 'hA')).toBe(false);
    expect(mayDropReplacedVideoFile(null, 'hA')).toBe(false);
    expect(mayDropReplacedVideoFile('', 'hA')).toBe(false);
  });

  it('a look in ANOTHER clip player holds the file too', () => {
    pick('hA');
    ydoc.transact(() => {
      patch.nodes['media-clip-2'] = {
        id: 'media-clip-2', type: 'clipplayer', domain: 'audio', position: { x: 0, y: 0 }, params: {},
        data: { videoLooks: {}, videoMedia: {} },
      } as unknown as ModuleNode;
    });
    saveVideoLook('media-clip-2', 3);
    expect(videoFileHeldByLook('hA')).toBe(true);
    expect(mayDropReplacedVideoFile('hA', 'hB')).toBe(false);
  });

  it('EVERY place that drops a replaced file asks the guard, and there is no other', () => {
    // A structural check, because the call sites live inside engine-bound
    // registries that a unit test cannot drive: every `deleteVideoFileHandle(`
    // call outside the file store itself must sit on a line that asks
    // `mayDropReplacedVideoFile` first.
    const root = join(process.cwd(), 'src', 'lib');
    const offenders: string[] = [];
    const callers: string[] = [];
    const walk = (dir: string): void => {
      for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) { walk(full); continue; }
        if (!/\.(ts|svelte)$/.test(name) || /\.test\.ts$/.test(name)) continue;
        const rel = relative(root, full).split('\\').join('/');
        if (rel === 'video/video-file-store.ts') continue;
        const lines = readFileSync(full, 'utf8').split('\n');
        lines.forEach((line, i) => {
          if (!line.includes('deleteVideoFileHandle(')) return;
          callers.push(rel);
          if (!line.includes('mayDropReplacedVideoFile(')) offenders.push(`${rel}:${i + 1}`);
        });
      }
    };
    walk(root);
    expect(offenders, 'a file delete that does not ask whether a look still needs the file').toEqual([]);
    expect([...new Set(callers)].sort()).toEqual([
      'ui/media/node-toybox-layer-video.svelte.ts',
      'ui/media/node-varispeed.svelte.ts',
      'ui/media/node-video-source.svelte.ts',
    ]);
  });
});

describe('a TOYBOX video layer in a look', () => {
  beforeEach(() => {
    ydoc.transact(() => {
      patch.nodes[TB] = {
        id: TB, type: 'toybox', domain: 'video', position: { x: 700, y: IN_Y }, params: {},
        data: { layers: makeDefaultLayers() },
      } as unknown as ModuleNode;
    });
    setLayerKind(TB, 1, 'video');
  });
  const wanted = (): (string | null)[] => layerVideoWants(patch.nodes[TB]!.data).map((w) => w.handleId);

  it('scene 1 plays file X on layer 2, scene 2 plays file Y: both are held, and each scene names its own', () => {
    setLayerVideoFile(TB, 1, 'x.webm', 'tX');
    saveVideoLook(CLIP, 0);
    setLayerVideoFile(TB, 1, 'y.webm', 'tY');
    saveVideoLook(CLIP, 1);

    expect(videoFileHeldByLook('tX')).toBe(true);
    expect(videoFileHeldByLook('tY')).toBe(true);
    // A layer's file rides the rack .zip like a VIDEOBOX file does, by its name.
    expect(videoLookFileRefs().filter((r) => r.nodeId === TB).map((r) => [r.handleId, r.name]).sort()).toEqual([
      ['tX', 'x.webm'],
      ['tY', 'y.webm'],
    ]);
    // Picking Y replaced X, and a look still wants X: X must not be dropped.
    expect(mayDropReplacedVideoFile('tX', 'tY')).toBe(false);

    // What the node-owned layer registry reads after each recall — the id it
    // loads from this browser's store.
    recallVideoLook(CLIP, 0);
    expect(wanted()[1]).toBe('tX');
    recallVideoLook(CLIP, 1);
    expect(wanted()[1]).toBe('tY');
    recallVideoLook(CLIP, 0);
    expect(wanted()[1]).toBe('tX');
  });

  it('a look taken before the bytes were stored, and one with no file, put the layer back exactly', () => {
    // A layer that names no stored file (an older rack, or a store that refused
    // the bytes) …
    setLayerVideoFile(TB, 1, 'old.webm', null);
    saveVideoLook(CLIP, 0);
    setLayerVideoFile(TB, 1, 'y.webm', 'tY');
    saveVideoLook(CLIP, 1);
    // … comes back WITHOUT the id the later pick wrote — not a mix of the two.
    recallVideoLook(CLIP, 0);
    expect(wanted()[1]).toBeNull();
    expect((patch.nodes[TB]!.data as { layers: { videoMeta?: { name: string } }[] }).layers[1]!.videoMeta!.name).toBe('old.webm');
    recallVideoLook(CLIP, 1);
    expect(wanted()[1]).toBe('tY');
    // A scene whose look has the layer on the camera wants no stored file.
    setLayerVideoSource(TB, 1, 'camera');
    saveVideoLook(CLIP, 2);
    recallVideoLook(CLIP, 1);
    expect(wanted()[1]).toBe('tY');
    recallVideoLook(CLIP, 2);
    expect(wanted()[1]).toBeNull();
  });
});

describe('pictures in looks', () => {
  const IMG_A = 'A'.repeat(VIDEO_LOOK_POOL_MIN_CHARS * 2);
  // Same length as IMG_A, different content: two flat colour cards do this.
  const IMG_B = 'A'.repeat(VIDEO_LOOK_POOL_MIN_CHARS) + 'B'.repeat(VIDEO_LOOK_POOL_MIN_CHARS);
  const pb = (): { assets: (string | null)[]; assetNames: (string | null)[] } => patch.nodes[PB]!.data as never;
  const setPicture = (img: string, name: string): void => {
    ydoc.transact(() => {
      pb().assets = [img, null, null];
      pb().assetNames = [name, null, null];
    });
  };

  it('each scene gets its own picture back, and each picture is stored once', () => {
    setPicture(IMG_A, 'a.jpg');
    saveVideoLook(CLIP, 0);
    setPicture(IMG_B, 'b.jpg');
    saveVideoLook(CLIP, 1);
    const d = patch.nodes[CLIP]!.data as ClipPlayerData;
    expect(Object.keys(d.videoMedia!)).toHaveLength(2);
    expect(JSON.stringify(d.videoLooks).length, 'the looks hold references, not the pictures').toBeLessThan(2000);

    recallVideoLook(CLIP, 0);
    expect(pb().assets[0]).toBe(IMG_A);
    expect(pb().assetNames[0]).toBe('a.jpg');
    recallVideoLook(CLIP, 1);
    expect(pb().assets[0]).toBe(IMG_B);
    expect(pb().assetNames[0]).toBe('b.jpg');
  });

  it('two different pictures of the SAME length get different fingerprints, so the swap is seen', () => {
    expect(IMG_A.length).toBe(IMG_B.length);
    expect(imageBytesDigest(IMG_A)).not.toBe(imageBytesDigest(IMG_B));
    // NEGATIVE CONTROL: the old fingerprint was the length, which cannot tell them apart.
    expect(String(IMG_A.length)).toBe(String(IMG_B.length));
    // …the same picture is still the same fingerprint (no needless re-upload)…
    expect(imageBytesDigest(IMG_A)).toBe(imageBytesDigest('A'.repeat(IMG_A.length)));
    // …and it stays small however big the picture is.
    expect(imageBytesDigest('x'.repeat(500_000)).length).toBeLessThan(120);
    expect(imageBytesDigest(null)).toBe('0');
    expect(imageBytesDigest('')).toBe('0');
  });
});
