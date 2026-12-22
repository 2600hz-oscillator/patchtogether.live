// Unit coverage for the rVFC-driven, engine-resolution-downscaled frame
// uploader that fixes the few-FPS VIDEOBOX output regression. Vitest runs
// under node (no WebGL2 / no real OffscreenCanvas), so we inject fakes:
//   - a recording GL stub that counts texImage2D / texSubImage2D calls
//   - a fake OffscreenCanvas whose 2d ctx records drawImage size
//   - a fake <video> element with toggleable rVFC support + currentTime
//
// The behaviours we lock down are exactly the perf-relevant ones:
//   1. rVFC path: one upload per decoded frame, NOT per uploadIfReady() call.
//   2. Downscale: the frame is drawn to the engine-res canvas, and the GPU
//      upload source is that small canvas (texSubImage2D after first alloc).
//   3. Firefox fallback (no rVFC): gated on currentTime advancing.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVideoFrameUploader } from './video-frame-upload';

// Engine resolution (VIDEO_RES) the uploader downscales to.
const W = 1024;
const H = 768;

// --- Fakes ---------------------------------------------------------------

function makeGl() {
  const calls = { texImage2D: 0, texSubImage2D: 0, deleteTexture: 0, createTexture: 0 };
  const gl = {
    TEXTURE_2D: 1, RGBA: 2, UNSIGNED_BYTE: 3, LINEAR: 4, CLAMP_TO_EDGE: 5,
    TEXTURE_MIN_FILTER: 6, TEXTURE_MAG_FILTER: 7, TEXTURE_WRAP_S: 8, TEXTURE_WRAP_T: 9,
    UNPACK_FLIP_Y_WEBGL: 10, UNPACK_PREMULTIPLY_ALPHA_WEBGL: 11,
    createTexture: vi.fn(() => { calls.createTexture++; return {} as WebGLTexture; }),
    bindTexture: vi.fn(),
    texParameteri: vi.fn(),
    pixelStorei: vi.fn(),
    texImage2D: vi.fn(() => { calls.texImage2D++; }),
    texSubImage2D: vi.fn(() => { calls.texSubImage2D++; }),
    deleteTexture: vi.fn(() => { calls.deleteTexture++; }),
  };
  return { gl: gl as unknown as WebGL2RenderingContext, calls };
}

interface FakeVideo {
  readyState: number;
  videoWidth: number;
  videoHeight: number;
  currentTime: number;
  requestVideoFrameCallback?: (cb: () => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
}

/** Build a fake <video>. If `withRvfc`, expose rVFC + return a fire() to
 *  simulate a decoded frame landing. */
function makeVideo(withRvfc: boolean) {
  let pending: (() => void) | null = null;
  const v: FakeVideo = {
    readyState: 2, // HAVE_CURRENT_DATA
    videoWidth: 1920,
    videoHeight: 1080,
    currentTime: 0,
  };
  if (withRvfc) {
    v.requestVideoFrameCallback = (cb: () => void) => { pending = cb; return 1; };
    v.cancelVideoFrameCallback = () => { pending = null; };
  }
  const fire = () => { const cb = pending; pending = null; cb?.(); };
  return { v: v as unknown as HTMLVideoElement, fire };
}

const drawSizes: Array<[number, number]> = [];

class FakeOffscreenCanvas {
  width: number;
  height: number;
  constructor(w: number, h: number) { this.width = w; this.height = h; }
  getContext() {
    return {
      drawImage: (_src: unknown, _x: number, _y: number, w: number, h: number) => {
        drawSizes.push([w, h]);
      },
    };
  }
}

beforeEach(() => {
  drawSizes.length = 0;
  (globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas =
    FakeOffscreenCanvas as unknown;
});
afterEach(() => {
  delete (globalThis as unknown as { OffscreenCanvas?: unknown }).OffscreenCanvas;
});


describe('createVideoFrameUploader — rVFC path', () => {
  it('uploads once per decoded frame, not once per uploadIfReady() call', () => {
    const { gl, calls } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v, fire } = makeVideo(true);
    up.attach(v);
    expect(up.rvfcSupported).toBe(true);

    // First call always uploads (force first frame so texture is non-empty),
    // via texImage2D (allocate).
    expect(up.uploadIfReady()).toBe(true);
    expect(calls.texImage2D).toBe(1);
    expect(calls.texSubImage2D).toBe(0);
    expect(up.uploadCount).toBe(1);

    // Engine ticks at 60fps but no new decoded frame yet -> NO new upload.
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(1); // still 1 — the key perf property

    // A new decoded frame lands -> next tick uploads via texSubImage2D.
    fire();
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(2);
    expect(calls.texImage2D).toBe(1);   // still only the initial allocate
    expect(calls.texSubImage2D).toBe(1); // re-uses the texture, no re-spec
  });

  it('downscales the source to the engine resolution before upload', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v } = makeVideo(true);
    up.attach(v);
    up.uploadIfReady();
    // Drew the 1920x1080 source into the engine-res (1024x768) canvas.
    expect(drawSizes[0]).toEqual([W, H]);
  });

  it('reports not-ready (idle) until the element has a decodable frame', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v } = makeVideo(true);
    (v as unknown as FakeVideo).readyState = 1; // HAVE_METADATA, no frame
    up.attach(v);
    expect(up.uploadIfReady()).toBe(false);
    expect(up.uploadCount).toBe(0);
  });
});

describe('createVideoFrameUploader — Firefox fallback (no rVFC)', () => {
  it('uploads on first call, then only when currentTime advances', () => {
    const { gl, calls } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v } = makeVideo(false);
    up.attach(v);
    expect(up.rvfcSupported).toBe(false);

    // First upload (allocate).
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(1);

    // Same currentTime (paused / engine faster than decode) -> skip.
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(1);

    // Advance currentTime (a new frame played) -> upload via texSubImage2D.
    (v as unknown as FakeVideo).currentTime = 0.04;
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(2);
    expect(calls.texSubImage2D).toBe(1);
  });
});

describe('createVideoFrameUploader — lifecycle', () => {
  it('dispose() deletes the GL texture and clears state', () => {
    const { gl, calls } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v } = makeVideo(true);
    up.attach(v);
    up.uploadIfReady();
    expect(up.texture).not.toBeNull();
    up.dispose();
    expect(calls.deleteTexture).toBe(1);
    expect(up.texture).toBeNull();
  });

  it('re-attaching a new element forces a fresh first upload', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const a = makeVideo(true);
    up.attach(a.v);
    up.uploadIfReady();
    expect(up.uploadCount).toBe(1);

    const b = makeVideo(true);
    up.attach(b.v);
    // New element -> first uploadIfReady() uploads even without an rVFC fire.
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(2);
  });
});

// SAME-SOURCE HOLD. Chromium drops a playing element below HAVE_CURRENT_DATA
// for the whole of a seek, and a looping element seeks back to 0 at every loop
// point. The last frame is still the right picture then; before the hold, every
// engine frame inside that gap painted the module's idle pattern (TOYBOX, CI run
// 50938079544: the layer drew idle while its clip was playing). A NEW source
// still goes idle until its own first frame.
describe('createVideoFrameUploader — same-source hold', () => {
  /** A fake element with the fields the hold reads, on source `src`. */
  function onSource(src: string) {
    const made = makeVideo(true);
    const v = made.v as unknown as FakeVideo & {
      currentSrc: string;
      srcObject: unknown;
      networkState: number;
      error: unknown;
    };
    v.currentSrc = src;
    v.srcObject = null;
    v.networkState = 1; // NETWORK_IDLE
    v.error = null;
    return { ...made, f: v };
  }

  it('keeps the last frame while the same source seeks (a loop point)', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v, f, fire } = onSource('blob:y');
    up.attach(v);
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(1);

    f.readyState = 1; // HAVE_METADATA: mid-seek back to 0
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(1); // held, not re-uploaded
    expect(up.texture).not.toBeNull();

    // The seek lands: the next decoded frame uploads as usual.
    f.readyState = 4;
    fire();
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(2);
  });

  it('goes idle on a NEW source until that source has a frame', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v, f } = onSource('blob:x');
    up.attach(v);
    expect(up.uploadIfReady()).toBe(true);

    // The swap: same element, new src, re-attached (as the layer registry does).
    f.currentSrc = 'blob:y';
    f.readyState = 0;
    f.networkState = 2; // NETWORK_LOADING
    up.attach(v);
    expect(up.uploadIfReady()).toBe(false);

    f.readyState = 2;
    expect(up.uploadIfReady()).toBe(true);
    expect(up.uploadCount).toBe(2);
  });

  it('goes idle when the source is removed, errors, or becomes a stream', () => {
    const cases: Array<(f: ReturnType<typeof onSource>['f']) => void> = [
      (f) => { f.networkState = 0; }, // removeAttribute('src'); load()
      (f) => { f.error = { code: 4 }; }, // MEDIA_ERR_SRC_NOT_SUPPORTED
      (f) => { f.srcObject = {}; f.currentSrc = ''; }, // a camera stream
    ];
    for (const change of cases) {
      const { gl } = makeGl();
      const up = createVideoFrameUploader({ gl, width: W, height: H });
      const { v, f } = onSource('blob:x');
      up.attach(v);
      expect(up.uploadIfReady()).toBe(true);
      f.readyState = 1;
      change(f);
      expect(up.uploadIfReady()).toBe(false);
    }
  });

  it('holds nothing across a detach or onto another element', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const a = onSource('blob:x');
    up.attach(a.v);
    expect(up.uploadIfReady()).toBe(true);

    // Another element on the same URL is still a different element.
    const b = onSource('blob:x');
    b.f.readyState = 1;
    up.attach(b.v);
    expect(up.uploadIfReady()).toBe(false);

    // Detach, then the first element again, mid-seek: nothing to hold.
    up.attach(a.v);
    expect(up.uploadIfReady()).toBe(true);
    up.detach();
    a.f.readyState = 1;
    up.attach(a.v);
    expect(up.uploadIfReady()).toBe(false);
  });

  it('an audio-only source (no video size) is idle, never a hold', () => {
    const { gl } = makeGl();
    const up = createVideoFrameUploader({ gl, width: W, height: H });
    const { v, f } = onSource('blob:x');
    up.attach(v);
    expect(up.uploadIfReady()).toBe(true);
    f.videoWidth = 0;
    f.videoHeight = 0;
    expect(up.uploadIfReady()).toBe(false);
  });
});
