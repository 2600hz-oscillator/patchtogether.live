// The TOYBOX layer-video registry's core, driven with fakes: a stored file
// comes back with no console, a look's id change swaps the file, a file this
// browser lacks is quiet and is not re-read every tick, and a pick plays at
// once, is recorded once and is stored.
//
// What this cannot see: a real <video> decoding, the real IndexedDB store, and
// the engine pulling frames. layer-videos-reload-and-looks.spec.ts drives those
// on the shipping face.

import { describe, it, expect, beforeEach } from 'vitest';
import {
  createNodeToyboxLayerVideoRegistry,
  layerVideoWants,
  layerStoredFileId,
  ATTACH_RETRY_ATTEMPTS,
  type ToyboxLayerVideoExtras,
  type ToyboxLayerVideoEngine,
} from './node-toybox-layer-video-registry';
import { LAYER_COUNT } from '$lib/video/toybox-content';

const NODE = 'tb';

interface FakeEl { id: string; src: string | null; plays: number }
interface Layer { kind: string; videoSource?: string; videoMeta?: { name: string | null; handleId?: string } }

/** Let every pending promise chain run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 10; i++) await Promise.resolve();
}

function setup() {
  const data: Record<string, { layers: Layer[] }> = {
    [NODE]: { layers: Array.from({ length: LAYER_COUNT }, () => ({ kind: 'off' })) },
  };
  const stored = new Map<string, File>();
  const reads: string[] = [];
  const puts: string[] = [];
  const drops: Array<[string, string]> = [];
  const writes: Array<{ layer: number; name: string; handleId: string | null }> = [];
  const clears: Array<{ layer: number; handleId: string }> = [];
  let putResult = true;
  /** A read that does not resolve until released — for the stale-read case. */
  let gate: Promise<void> | null = null;
  let nextId = 1;
  const els = new Map<number, FakeEl>();
  const urls = new Map<number, string | null>();
  const streams = new Map<number, boolean>();
  let urlSeq = 0;
  const urlFile = new Map<string, File>();
  const attaches: Array<{ layer: number; el: FakeEl | null }> = [];
  const timers: Array<{ fn: () => void; cleared: boolean }> = [];
  const changes: string[] = [];
  const extras: ToyboxLayerVideoExtras = {
    attachLayerVideo: (layer, el) => attaches.push({ layer, el: el as FakeEl | null }),
  };
  let engineExtras: ToyboxLayerVideoExtras | null = extras;
  const engine: ToyboxLayerVideoEngine = { extras: () => engineExtras };

  const reg = createNodeToyboxLayerVideoRegistry<FakeEl>({
    doc: {
      wants: (id) => (data[id] ? layerVideoWants(data[id]) : null),
      storedId: (id, i) => layerStoredFileId(data[id]?.layers[i]),
      writeFile: (id, layer, name, handleId) => {
        writes.push({ layer, name, handleId });
        const l = data[id]!.layers[layer]!;
        l.videoMeta = handleId ? { name, handleId } : { name };
        l.videoSource = 'file';
      },
      clearHandle: (id, layer, handleId) => {
        clears.push({ layer, handleId });
        const m = data[id]!.layers[layer]!.videoMeta;
        if (m?.handleId === handleId) delete m.handleId;
      },
    },
    store: {
      newId: () => `new-${nextId++}`,
      async put(id, file) {
        puts.push(id);
        if (!putResult) return false;
        stored.set(id, file);
        return true;
      },
      async read(id) {
        reads.push(id);
        if (gate) await gate;
        return stored.get(id) ?? null;
      },
      dropReplaced: (prev, next) => drops.push([prev, next]),
    },
    media: {
      ensure: (_n, i) => {
        let el = els.get(i);
        if (!el) { el = { id: `el-${i}`, src: null, plays: 0 }; els.set(i, el); }
        return el;
      },
      peek: (_n, i) => els.get(i) ?? null,
      objectUrl: (_n, i) => urls.get(i) ?? null,
      hasStream: (_n, i) => streams.get(i) === true,
      setObjectUrl: (_n, i, url) => urls.set(i, url),
      clearStream: (_n, i) => streams.set(i, false),
    },
    play: (el, url) => { el.src = url; el.plays++; },
    createObjectUrl: (file) => {
      const url = `blob:${++urlSeq}`;
      urlFile.set(url, file);
      return url;
    },
    clock: {
      setTimeout: (fn) => { const t = { fn, cleared: false }; timers.push(t); return t; },
      clearTimeout: (h) => { (h as { cleared: boolean }).cleared = true; },
    },
    onChange: (id) => changes.push(id),
  });

  const sync = (): void => reg.sync([{ id: NODE, type: 'toybox' }], engine);
  /** Which stored file layer `i`'s element is playing right now. */
  const playing = (i: number): string | null => {
    const el = els.get(i);
    if (!el?.src || urls.get(i) !== el.src) return null;
    return urlFile.get(el.src)?.name ?? null;
  };
  const videoLayer = (i: number, name: string, handleId?: string, source?: string): void => {
    data[NODE]!.layers[i] = { kind: 'video', videoMeta: handleId ? { name, handleId } : { name }, ...(source ? { videoSource: source } : {}) };
  };
  const file = (name: string): File => new File([name], name, { type: 'video/webm' });
  const runTimers = (): void => {
    const due = timers.splice(0);
    for (const t of due) if (!t.cleared) t.fn();
  };

  return {
    reg, data, stored, reads, puts, drops, writes, clears, els, urls, streams, attaches, timers, changes,
    sync, playing, videoLayer, file, runTimers, extras,
    setPutResult: (v: boolean) => { putResult = v; },
    setGate: (g: Promise<void> | null) => { gate = g; },
    setEngineExtras: (e: ToyboxLayerVideoExtras | null) => { engineExtras = e; },
  };
}

describe('layerVideoWants', () => {
  it('only a VIDEO layer on the FILE source (absent = file) wants its stored file', () => {
    const wants = layerVideoWants({
      layers: [
        { kind: 'video', videoMeta: { name: 'a', handleId: 'hA' } },
        { kind: 'video', videoSource: 'file', videoMeta: { name: 'b', handleId: 'hB' } },
        { kind: 'video', videoSource: 'camera', videoMeta: { name: 'c', handleId: 'hC' } },
        { kind: 'gen', videoMeta: { name: 'd', handleId: 'hD' } },
      ],
    });
    expect(wants.map((w) => w.handleId)).toEqual(['hA', 'hB', null, null]);
  });

  it('a layer that names no stored file, garbage, or no layers wants nothing', () => {
    expect(layerVideoWants({ layers: [{ kind: 'video', videoMeta: { name: 'a' } }] })[0]!.handleId).toBeNull();
    expect(layerVideoWants({ layers: [{ kind: 'video', videoMeta: { name: 'a', handleId: '' } }] })[0]!.handleId).toBeNull();
    expect(layerVideoWants(null)).toHaveLength(LAYER_COUNT);
    expect(layerVideoWants({ layers: 'x' }).every((w) => w.handleId === null)).toBe(true);
  });
});

describe('the stored file comes back with no console mounted', () => {
  let t: ReturnType<typeof setup>;
  beforeEach(() => { t = setup(); });

  it('a reload: the layer names a stored file, and the element plays it and is attached', async () => {
    t.stored.set('hX', t.file('x.webm'));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync();
    await flush();
    expect(t.playing(0)).toBe('x.webm');
    expect(t.attaches.at(-1)).toEqual({ layer: 0, el: t.els.get(0) });
    expect(t.changes).toContain(NODE);
    expect(t.reg.holdsNamedFile(NODE, 0)).toBe(true);
    expect(t.reg.holdsNamedFile(NODE, 1), 'a layer that names no stored file: no opinion').toBeNull();
    // Steady state: more graph ticks read nothing and replay nothing.
    const reads = t.reads.length;
    const plays = t.els.get(0)!.plays;
    t.sync(); t.sync();
    await flush();
    expect(t.reads.length).toBe(reads);
    expect(t.els.get(0)!.plays).toBe(plays);
  });

  it('a look swaps the file: the id on the layer changes and the element follows, both ways', async () => {
    t.stored.set('hX', t.file('x.webm'));
    t.stored.set('hY', t.file('y.webm'));
    t.videoLayer(1, 'x.webm', 'hX');
    t.sync(); await flush();
    expect(t.playing(1)).toBe('x.webm');
    t.videoLayer(1, 'y.webm', 'hY');
    t.sync(); await flush();
    expect(t.playing(1)).toBe('y.webm');
    t.videoLayer(1, 'x.webm', 'hX');
    t.sync(); await flush();
    expect(t.playing(1)).toBe('x.webm');
  });

  it('a read that lands AFTER the doc moved on does not put the old file back', async () => {
    t.stored.set('hX', t.file('x.webm'));
    t.stored.set('hY', t.file('y.webm'));
    let release!: () => void;
    t.setGate(new Promise<void>((r) => { release = r; }));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); // read of hX starts and waits
    t.videoLayer(0, 'y.webm', 'hY');
    t.sync(); // read of hY starts and waits
    t.setGate(null);
    release();
    await flush();
    expect(t.playing(0), 'the layer ends on the file the doc names now').toBe('y.webm');
  });

  it('a camera (or a release) on the slot is noticed: back on the file source, the file is read again', async () => {
    t.stored.set('hX', t.file('x.webm'));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); await flush();
    // The console starts the camera: it drops the url and sets a stream.
    t.data[NODE]!.layers[0]!.videoSource = 'camera';
    t.urls.set(0, null);
    t.streams.set(0, true);
    t.sync(); await flush();
    expect(t.playing(0)).toBeNull();
    t.data[NODE]!.layers[0]!.videoSource = 'file';
    t.sync(); await flush();
    expect(t.playing(0)).toBe('x.webm');
    expect(t.streams.get(0), 'the file replaced the camera stream').toBe(false);
  });
});

describe('a file this browser does not have', () => {
  it('is quiet, keeps what the layer had, and is read once per change of id — not once per tick', async () => {
    const t = setup();
    t.stored.set('hX', t.file('x.webm'));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); await flush();
    // A rack-mate's look names a file only THEY have.
    t.videoLayer(0, 'peer.webm', 'hPeer');
    for (let i = 0; i < 5; i++) t.sync();
    await flush();
    expect(t.reads.filter((r) => r === 'hPeer')).toHaveLength(1);
    expect(t.playing(0), 'the layer keeps the file it had (VIDEOBOX behaviour)').toBe('x.webm');
    expect(t.reg.snapshot().find((r) => r.layer === 0)?.missingId).toBe('hPeer');
    // …but it does not claim to play the file the layer now names.
    expect(t.reg.holdsNamedFile(NODE, 0)).toBe(false);
    // The doc moves away and back: one fresh attempt.
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); await flush();
    t.videoLayer(0, 'peer.webm', 'hPeer');
    t.sync(); await flush();
    expect(t.reads.filter((r) => r === 'hPeer')).toHaveLength(2);
  });

  it('a fresh browser with no files at all: nothing plays, nothing is written, nothing throws', async () => {
    const t = setup();
    t.videoLayer(0, 'x.webm', 'hX');
    t.videoLayer(2, 'y.webm', 'hY');
    expect(() => t.sync()).not.toThrow();
    await flush();
    expect(t.playing(0)).toBeNull();
    expect(t.playing(2)).toBeNull();
    expect(t.reg.holdsNamedFile(NODE, 0)).toBe(false);
    expect(t.changes, 'the console is told the answer settled').toContain(NODE);
    expect(t.writes).toEqual([]);
    expect(t.clears).toEqual([]);
  });
});

describe('a pick', () => {
  it('plays at once, writes name + id ONCE, stores the bytes, then drops the file it replaced', async () => {
    const t = setup();
    t.stored.set('hOld', t.file('old.webm'));
    t.videoLayer(0, 'old.webm', 'hOld');
    t.sync(); await flush();
    const res = t.reg.load(NODE, 0, t.file('new.webm'));
    expect(res.delivered).toBe(true);
    // Playing BEFORE the store write has resolved.
    expect(t.playing(0)).toBe('new.webm');
    expect(t.writes).toEqual([{ layer: 0, name: 'new.webm', handleId: 'new-1' }]);
    // The graph tick the write provokes does not re-read the file it just got.
    t.sync();
    await flush();
    expect(t.reads).not.toContain('new-1');
    expect(t.puts).toEqual(['new-1']);
    expect(t.drops).toEqual([['hOld', 'new-1']]);
    expect(t.clears).toEqual([]);
  });

  it('when the bytes could not be stored, the layer keeps playing and the doc stops promising them', async () => {
    const t = setup();
    t.stored.set('hOld', t.file('old.webm'));
    t.videoLayer(0, 'old.webm', 'hOld');
    t.sync(); await flush();
    t.setPutResult(false);
    t.reg.load(NODE, 0, t.file('new.webm'));
    await flush();
    expect(t.playing(0)).toBe('new.webm');
    expect(t.clears).toEqual([{ layer: 0, handleId: 'new-1' }]);
    expect(t.data[NODE]!.layers[0]!.videoMeta).toEqual({ name: 'new.webm' });
    expect(t.drops, 'the old file is kept: nothing replaced it in the store').toEqual([]);
  });

  it('a pick into a layer that never had a file drops nothing', async () => {
    const t = setup();
    t.data[NODE]!.layers[3] = { kind: 'video' };
    t.sync();
    t.reg.load(NODE, 3, t.file('a.webm'));
    await flush();
    expect(t.drops).toEqual([]);
    expect(t.playing(3)).toBe('a.webm');
  });

  it('a pick for a node that is not in the doc is reported, not swallowed', () => {
    const t = setup();
    expect(t.reg.load('nope', 0, t.file('a.webm')).delivered).toBe(false);
  });
});

describe('the engine attach', () => {
  it('waits for the engine node, then attaches; a rebuilt engine node gets every local layer again', async () => {
    const t = setup();
    t.setEngineExtras(null);
    t.stored.set('hX', t.file('x.webm'));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); await flush();
    expect(t.playing(0)).toBe('x.webm');
    expect(t.attaches).toEqual([]);
    t.runTimers(); // still no engine node
    expect(t.attaches).toEqual([]);
    t.setEngineExtras(t.extras);
    t.runTimers();
    expect(t.attaches).toEqual([{ layer: 0, el: t.els.get(0) }]);
    // The engine rebuilds the node (a new extras object): re-attach on the tick.
    const rebuilt: ToyboxLayerVideoExtras = { attachLayerVideo: (layer, el) => t.attaches.push({ layer, el: el as FakeEl }) };
    t.setEngineExtras(rebuilt);
    t.attaches.length = 0;
    t.sync();
    expect(t.attaches).toEqual([{ layer: 0, el: t.els.get(0) }]);
  });

  it('gives up after the retry ceiling instead of spinning forever', async () => {
    const t = setup();
    t.setEngineExtras(null);
    t.stored.set('hX', t.file('x.webm'));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); await flush();
    for (let i = 0; i < ATTACH_RETRY_ATTEMPTS + 5; i++) t.runTimers();
    expect(t.timers.filter((x) => !x.cleared)).toHaveLength(0);
  });
});

describe('lifetime', () => {
  it('a node leaving the graph drops its entry and cancels its retry, and frees nothing itself', async () => {
    const t = setup();
    t.setEngineExtras(null);
    t.stored.set('hX', t.file('x.webm'));
    t.videoLayer(0, 'x.webm', 'hX');
    t.sync(); await flush();
    expect(t.reg.has(NODE)).toBe(true);
    const pending = t.timers.find((x) => !x.cleared)!;
    t.reg.sync([], null);
    expect(t.reg.has(NODE)).toBe(false);
    expect(pending.cleared).toBe(true);
    // The element and its url are nodeMedia's to free (its own sweep).
    expect(t.urls.get(0)).not.toBeNull();
    expect(t.attaches.some((a) => a.el === null)).toBe(false);
  });
});
