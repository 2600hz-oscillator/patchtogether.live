// LINES `fm`: a picture patched into the FM jack changes how tightly the lines
// are packed, and the picture is the only thing that changes them.
//
// The engine clock is frozen and its loop paused, so the auto-scroll is still
// and a frame is a pure function of the patch: "did the pixels change" has one
// answer. The modulator is a SHAPES: a square zoomed past the frame (white
// everywhere), or a dot in the middle (black everywhere else, and the column
// read below is a quarter of the way across).

import { test, expect } from './_fixtures';
import type { Page } from '@playwright/test';
import { spawnPatch, type SpawnEdge } from './_helpers';
import { installRenderSmokeHooks } from './_render-smoke';

/** Step a fixed number of frames, then read one column of `m`'s output, a quarter
 *  of the way across (its lines are horizontal). Bright runs in that column ARE the lines. */
async function lines(page: Page): Promise<{ column: number[]; count: number; glErrors: number[] }> {
  return page.evaluate(() => {
    const vid = (globalThis as unknown as {
      __engine: () => { getDomain: (d: string) => {
        gl: WebGL2RenderingContext; step: () => void;
        outputTexture: (id: string) => WebGLTexture | null;
        res: { width: number; height: number };
      } };
    }).__engine().getDomain('video');
    const { gl, res } = vid;
    while (gl.getError() !== gl.NO_ERROR) { /* drain what came before */ }
    for (let i = 0; i < 6; i++) vid.step();
    const glErrors: number[] = [];
    for (let e = gl.getError(); e !== gl.NO_ERROR; e = gl.getError()) glErrors.push(e);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, vid.outputTexture('m'), 0);
    const px = new Uint8Array(res.height * 4);
    gl.readPixels(res.width >> 2, 0, 1, res.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    const column = Array.from({ length: res.height }, (_, y) => px[y * 4]!);
    let count = 0;
    for (let y = 1; y < column.length; y++) if (column[y - 1]! < 128 && column[y]! >= 128) count++;
    return { column, count, glErrors };
  });
}

const FM = (source: string): SpawnEdge => ({
  id: 'fm', from: { nodeId: source, portId: 'out' }, to: { nodeId: 'm', portId: 'fm' },
  sourceType: 'mono-video', targetType: 'mono-video',
});

async function render(page: Page, opts: { fm?: 'white' | 'black' | 'm'; fmDepth?: number }) {
  await page.goto('/rack?seed=none');
  await page.waitForLoadState('networkidle');
  await spawnPatch(
    page,
    [
      { id: 'm', type: 'lines', domain: 'video', position: { x: 400, y: 100 },
        params: { amp: 12, ...(opts.fmDepth === undefined ? {} : { fmDepth: opts.fmDepth }) } },
      { id: 'white', type: 'shapes', domain: 'video', position: { x: 60, y: 100 }, params: { shape: 1, zoom: 10 } },
      { id: 'black', type: 'shapes', domain: 'video', position: { x: 60, y: 400 }, params: { shape: 0, zoom: 0.05 } },
      { id: 'out', type: 'videoOut', domain: 'video', position: { x: 760, y: 100 } },
    ],
    [
      { id: 'e', from: { nodeId: 'm', portId: 'out' }, to: { nodeId: 'out', portId: 'in' },
        sourceType: 'mono-video', targetType: 'video' },
      ...(opts.fm ? [FM(opts.fm)] : []),
    ],
  );
  const got = await lines(page);
  expect(got.glErrors, 'the render must raise no GL errors').toEqual([]);
  return got;
}

test.describe('LINES fm input', () => {
  test('a white picture packs the lines tighter, a black one spreads them out', async ({ page }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    const plain = await render(page, {});
    const again = await render(page, {});
    expect(again.column, 'the instrument: the same patch twice is the same picture').toEqual(plain.column);

    const white = await render(page, { fm: 'white', fmDepth: 1 });
    const black = await render(page, { fm: 'black', fmDepth: 1 });
    // amp 12 draws 24 lines (|sin| has two zeros a cycle). Full depth is one
    // octave each way. One line either side for where the frame edge cuts.
    expect(Math.abs(plain.count - 24), `plain: ${plain.count} lines`).toBeLessThanOrEqual(1);
    expect(Math.abs(white.count - 48), `white into fm: ${white.count} lines`).toBeLessThanOrEqual(1);
    expect(Math.abs(black.count - 12), `black into fm: ${black.count} lines`).toBeLessThanOrEqual(1);
  });

  test('patching it does something with no other move; depth 0 and a self-patch do nothing', async ({ page }) => {
    test.setTimeout(120_000);
    await installRenderSmokeHooks(page);
    const plain = await render(page, {});
    const patched = await render(page, { fm: 'white' });
    expect(patched.count, 'a new module, a cable, and the lines move').toBeGreaterThan(plain.count + 4);
    const closed = await render(page, { fm: 'white', fmDepth: 0 });
    expect(closed.column, 'depth 0 is exactly the unpatched picture').toEqual(plain.column);
    const self = await render(page, { fm: 'm', fmDepth: 1 });
    expect(self.column, 'a module cannot read the texture it is drawing').toEqual(plain.column);
  });
});
