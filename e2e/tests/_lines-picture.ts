// e2e/tests/_lines-picture.ts
//
// READ THE PICTURE LINES DRAWS, for the video-look specs
// (clipplayer-video-looks-picture.spec.ts, clipplayer-arrange-looks.spec.ts).
//
// LINES is a procedural source whose brightness follows one control:
// THICKNESS is the lit share of each stripe, so thin lines are a dark picture
// and thick lines a bright one. With the draw loop paused and the engine clock
// pinned (`installRenderSmokeHooks`, before boot), the frame is bit-stable and
// its mean brightness depends on THICKNESS alone.
//
// ⚠ THE INSTRUMENT HAS TO SEE A PICTURE BEFORE IT CAN SEE ONE CHANGE. The
// video engine draws on demand. A module is drawn in a step only when BOTH
// hold:
//   1. it is WATCHED — something read its output in the last 1.5 s; and
//   2. its card is not known to be OFF SCREEN (one IntersectionObserver over
//      the canvas feeds that; an off-screen card is skipped even if watched).
// So a spec frames the video area (`v`) first, and every read here requires
// that LINES was really drawn in each frame it stepped.

import { expect, type Page } from '@playwright/test';

/** Frames each read steps the paused engine. */
export const LINES_STEPS = 4;

interface PageGlobals {
  __engine: () => {
    getDomain: (d: string) => {
      gl: WebGL2RenderingContext;
      step: () => void;
      currentFrameCount: () => number;
      outputTexture: (id: string) => WebGLTexture | null;
      res: { width: number; height: number };
      pullStats: () => { framesDrawn: Record<string, number>; cardVisible: Record<string, boolean> };
    };
  } | null;
}

export interface LinesFrame {
  /** Engine frames stepped. */
  framesDelta: number;
  /** How many of those frames LINES was actually drawn in. */
  drawn: number;
  /** What the engine has been told about LINES's card (undefined = not told). */
  cardVisible: boolean | undefined;
  fbComplete: boolean;
  glErrors: number[];
  /** Mean of (r+g+b)/3 over every pixel, 0..255. */
  mean: number;
}

/**
 * Step the paused engine and read LINES's output.
 *
 * ⚠ ONE EVALUATE: MARK, STEP, READ. `outputTexture()` is the watch mark and it
 * lasts 1.5 s of wall clock. The shared `stepAndReadStats` takes it AFTER its
 * steps, so on its own it reads a frame the module was skipped in whenever the
 * previous mark has run out, which between two polls it has. Marking in a
 * separate evaluate first leaves a gap a loaded runner can stretch past the
 * 1.5 s, and several reads are single reads, not polls. So the mark, the
 * steps and the read happen in one synchronous turn of the page.
 */
export function readLinesFrame(page: Page, id: string, steps = LINES_STEPS): Promise<LinesFrame> {
  return page.evaluate(
    ({ id, steps }) => {
      const eng = (globalThis as unknown as PageGlobals).__engine();
      if (!eng) throw new Error('no engine');
      const vid = eng.getDomain('video');
      const gl = vid.gl;
      while (gl.getError() !== gl.NO_ERROR) { /* drain what was there before */ }
      const tex = vid.outputTexture(id); // the watch mark
      const drawnBefore = vid.pullStats().framesDrawn[id] ?? 0;
      const before = vid.currentFrameCount();
      for (let i = 0; i < steps; i++) vid.step();
      const framesDelta = vid.currentFrameCount() - before;
      const stats = vid.pullStats();
      const glErrors: number[] = [];
      let e: number;
      while ((e = gl.getError()) !== gl.NO_ERROR) glErrors.push(e);
      const { width: W, height: H } = vid.res;
      const fb = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      const fbComplete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      const px = new Uint8Array(W * H * 4);
      if (fbComplete) gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, px);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fb);
      while (gl.getError() !== gl.NO_ERROR) { /* drain the readback */ }
      // Every pixel, not a stride: LINES is horizontal stripes, and a stride
      // that skips rows could fall in step with the stripes.
      let sum = 0;
      for (let i = 0; i < px.length; i += 4) sum += (px[i]! + px[i + 1]! + px[i + 2]!) / 3;
      return {
        framesDelta,
        drawn: (stats.framesDrawn[id] ?? 0) - drawnBefore,
        cardVisible: stats.cardVisible[id],
        fbComplete,
        glErrors,
        mean: px.length ? sum / (px.length / 4) : 0,
      };
    },
    { id, steps },
  );
}

/** Mean brightness (0..255) of the frame LINES draws right now. Every read
 *  first requires that LINES was really drawn in each frame it stepped: a
 *  module the engine skipped hands back a stale or black frame, and a number
 *  read off that would say nothing about the look. */
export async function linesBrightness(page: Page, id: string, steps = LINES_STEPS): Promise<number> {
  const f = await readLinesFrame(page, id, steps);
  expect(f.fbComplete, 'the LINES output can be read').toBe(true);
  expect(f.glErrors, 'no GL errors while drawing').toEqual([]);
  expect(f.framesDelta, 'the engine stepped exactly the frames this test asked for').toBe(steps);
  expect(
    f.drawn,
    `LINES was drawn in every one of those frames (the engine was told its card is ${
      f.cardVisible === undefined ? 'of unknown visibility' : f.cardVisible ? 'on screen' : 'OFF SCREEN'
    })`,
  ).toBe(steps);
  return f.mean;
}
