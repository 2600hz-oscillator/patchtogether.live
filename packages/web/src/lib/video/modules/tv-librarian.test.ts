// packages/web/src/lib/video/modules/tv-librarian.test.ts
//
// THE IDLE PICTURE MUST NOT DEPEND ON WHAT WAS BOUND LAST.
//
// With nothing tuned, TV LIBRARIAN draws a dim navy gradient into its own FBO.
// Its shader still declares `uTex`, and GL checks that sampler's binding on
// every draw, even in the branch that never reads it. The idle path used to
// skip the bind, so texture unit 0 kept whatever was bound last. Twice over,
// that is this node's OWN output texture:
//
//   * `createFbo` (engine.ts `createFboImpl`) leaves the new texture bound;
//   * the preview blit that paints the dock screen and the lane thumbnail
//     (engine.ts `blitTexToDrawingBufferInner`) binds it on unit 0 every frame.
//
// A texture bound for sampling that is also the render target is a feedback
// loop, and GL rejects the draw with INVALID_OPERATION. On CI (PR #2471, run
// 50851442809) that happened to all 89 draws of a dock scene: 88 "Feedback loop
// formed" warnings, a screen that never showed the gradient, a black VRT
// capture. Whether any draw got through depended on the order of the preview
// blits and the engine step, which is why a change in loop timing flipped it.
//
// The fake GL below models exactly that one rule, so these tests can say
// whether a draw would reach the framebuffer. It is checked against itself
// first (the control at the bottom): a draw that skips the bind is rejected.

import { describe, expect, it } from 'vitest';
import { tvLibrarianDef } from './tv-librarian';
import type { VideoEngineContext, VideoFrameContext } from '$lib/video/engine';

interface FakeTex { kind: 'tex'; id: number }
interface FakeFb { kind: 'fb'; id: number }
interface FakeLoc { name: string }

const TEXTURE0 = 0x84c0;
const TEXTURE_2D = 0x0de1;
const FRAMEBUFFER = 0x8d40;
const FRAMEBUFFER_COMPLETE = 0x8cd5;

/** A WebGL2 stand-in that tracks texture-unit bindings, the bound framebuffer
 *  and its colour attachment, and REJECTS a draw whose render target is bound
 *  on a unit one of the program's samplers reads (`uTex*`, unit 0 unless set
 *  with uniform1i), the way WebGL does. */
function makeFeedbackGl() {
  let next = 1;
  let activeUnit = 0;
  const units = new Map<number, FakeTex | null>();
  const attachment = new Map<FakeFb, FakeTex>();
  const samplerUnit = new Map<string, number>();
  let boundFb: FakeFb | null = null;
  const rejected: string[] = [];
  const painted: FakeFb[] = [];

  const gl = {
    TEXTURE0, TEXTURE_2D, FRAMEBUFFER, FRAMEBUFFER_COMPLETE,
    COLOR_ATTACHMENT0: 0x8ce0, RGBA: 0x1908, RGBA8: 0x8058, UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800, TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803, LINEAR: 0x2601, CLAMP_TO_EDGE: 0x812f, TRIANGLE_STRIP: 5,
    createTexture: (): FakeTex => ({ kind: 'tex', id: next++ }),
    createFramebuffer: (): FakeFb => ({ kind: 'fb', id: next++ }),
    activeTexture: (unit: number) => { activeUnit = unit - TEXTURE0; },
    bindTexture: (_t: number, tex: FakeTex | null) => { units.set(activeUnit, tex); },
    bindFramebuffer: (_t: number, fb: FakeFb | null) => { boundFb = fb; },
    framebufferTexture2D: (_t: number, _a: number, _tt: number, tex: FakeTex) => {
      if (boundFb) attachment.set(boundFb, tex);
    },
    checkFramebufferStatus: () => FRAMEBUFFER_COMPLETE,
    texImage2D: () => undefined,
    texParameteri: () => undefined,
    viewport: () => undefined,
    useProgram: () => undefined,
    getUniformLocation: (_p: unknown, name: string): FakeLoc => ({ name }),
    uniform1f: () => undefined,
    uniform1i: (loc: FakeLoc | null, v: number) => {
      if (loc && loc.name.startsWith('uTex')) samplerUnit.set(loc.name, v);
    },
    drawArrays: () => {
      const target = boundFb ? attachment.get(boundFb) : undefined;
      const read = samplerUnit.size ? [...samplerUnit.values()] : [0];
      if (target && read.some((u) => units.get(u) === target)) {
        rejected.push('INVALID_OPERATION: Feedback loop formed between Framebuffer and active Texture');
        return;
      }
      if (boundFb) painted.push(boundFb);
    },
    deleteTexture: () => undefined,
    deleteFramebuffer: () => undefined,
    deleteProgram: () => undefined,
  };
  return {
    gl: gl as unknown as WebGL2RenderingContext,
    rejected,
    painted,
    unit0: () => units.get(0) ?? null,
  };
}

function makeCtx(fake: ReturnType<typeof makeFeedbackGl>): VideoEngineContext {
  const gl = fake.gl;
  return {
    gl,
    res: { width: 1024, height: 768 },
    compileFragment: () => ({}) as WebGLProgram,
    // The engine's createFboImpl, step for step: the colour texture is created
    // and BOUND, then attached, and only the framebuffer is unbound after.
    createFbo: () => {
      const texture = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, texture);
      const fbo = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { fbo, texture };
    },
    drawFullscreenQuad: () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4),
  };
}

/** The engine's preview blit (`blitTexToDrawingBufferInner`): this node's
 *  output, bound on unit 0 and drawn into the default framebuffer. It leaves
 *  the texture bound, which is the state the next engine step starts from. */
function previewBlit(fake: ReturnType<typeof makeFeedbackGl>, tex: WebGLTexture): void {
  const gl = fake.gl;
  gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

function frameFor(gl: WebGL2RenderingContext): VideoFrameContext {
  return { gl } as unknown as VideoFrameContext;
}

function spawn(fake: ReturnType<typeof makeFeedbackGl>) {
  return tvLibrarianDef.factory(makeCtx(fake), {
    id: 'tv', type: 'tvLibrarian', domain: 'video', params: {}, position: { x: 0, y: 0 },
  } as never);
}

describe('tvLibrarian idle draw — never a feedback loop with its own output', () => {
  it('paints on the very first draw, when createFbo has left the output bound', () => {
    const fake = makeFeedbackGl();
    const handle = spawn(fake);
    // The state the draw inherits, stated so a change to the fake is visible.
    expect(fake.unit0()).toBe(handle.surface.texture);

    handle.surface.draw(frameFor(fake.gl));

    expect(fake.rejected).toEqual([]);
    expect(fake.painted).toEqual([handle.surface.fbo]);
  });

  it('paints on every draw that follows a preview blit of its own output (the dock screen and lane thumbnail)', () => {
    const fake = makeFeedbackGl();
    const handle = spawn(fake);
    const tex = handle.surface.texture!;
    const rounds = 5;
    for (let i = 0; i < rounds; i++) {
      previewBlit(fake, tex);
      expect(fake.unit0()).toBe(tex);
      handle.surface.draw(frameFor(fake.gl));
    }
    expect(fake.rejected).toEqual([]);
    // `painted` records framebuffer draws only (the blits go to the default
    // framebuffer), so it is exactly this node's draws.
    expect(fake.painted).toEqual(Array(rounds).fill(handle.surface.fbo));
  });

  it('CONTROL: the fake rejects a draw that leaves the output bound on unit 0', () => {
    // Checks the instrument rather than the module: an idle draw that skips
    // the bind (the old tvLibrarian code) must come out REJECTED here, or the
    // two tests above cannot fail for the reason they exist.
    const fake = makeFeedbackGl();
    const ctx = makeCtx(fake);
    const { fbo, texture } = ctx.createFbo();
    previewBlit(fake, texture);
    fake.gl.bindFramebuffer(fake.gl.FRAMEBUFFER, fbo);
    ctx.drawFullscreenQuad();
    expect(fake.rejected).toHaveLength(1);
    expect(fake.painted).toEqual([]);
  });
});
