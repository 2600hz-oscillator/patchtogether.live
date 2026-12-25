// packages/web/src/lib/video/tubeset/pipeline.ts
//
// TUBESET — generic executor for a TubesetPass[] graph (signal ++ display) on
// the engine's WebGL2 context. Own-code. The pass files own only maths and
// shader text; this file owns every GL object:
//
//   - one program per distinct fragment source (shared vertex shader below,
//     `aPos` bound to location 0 so the engine's fullscreen-quad VAO drives it),
//     uniform locations + types cached from getActiveUniform once at link time;
//   - one render target per pass `out`, sized from its TargetSize against the
//     live PassCtx and re-allocated whenever that size changes (engine aspect
//     switch, input size, raster tier) — so resize is owned here, not by the
//     engine's managed-FBO registry (which only knows RGBA8 engine-res FBOs);
//   - ping-pong pairs for every target read through `prev:<out>` (the frame-start
//     texture is what `prev:` resolves to for the WHOLE frame, so a pass that
//     reads `prev:x` after `x` was rewritten still sees last frame) and for
//     iterated passes (`self` = the previous iteration);
//   - `enabled()`/`bypass` aliasing, resolved transitively in pass order;
//   - mip chains rebuilt lazily: a pass writing a `mips` target only marks it
//     dirty, and the chain is regenerated when a pass that lists that input in
//     `mipInputs` binds it — so a frame whose mip readers are all off builds
//     none (`eagerMips` restores build-after-every-write, for the equivalence
//     check in the real-GPU render smoke);
//   - static textures (the phosphor mask) uploaded as RGBA16F with mips;
//   - float fallback: without EXT_color_buffer_float every float target is
//     allocated RGBA8 and a loud console warning is printed once.

import type { PassCtx, StaticTexture, TargetFormat, TubesetPass } from './types';

const VERT_SRC = `#version 300 es
in vec2 aPos;
out vec2 v_uv;
void main() {
  v_uv = aPos * 0.5 + 0.5;
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

interface UniformInfo {
  loc: WebGLUniformLocation;
  type: number;
  size: number;
}

interface Program {
  prog: WebGLProgram;
  uniforms: Map<string, UniformInfo>;
}

interface Target {
  w: number;
  h: number;
  format: TargetFormat;
  levels: number;
  tex: WebGLTexture[];
  fbo: WebGLFramebuffer[];
  /** Index of the texture holding the latest complete write. */
  front: number;
  /** True once this target holds a frame written by its pass (history valid). */
  written: boolean;
}

/** Texture the sampler of a pass input resolves to this frame. */
interface Bound {
  tex: WebGLTexture;
  w: number;
  h: number;
}

export interface PipelineCaps {
  floatRender: boolean;
  floatLinear: boolean;
}

/** `u_<name>` with ':' and '.' replaced by '_'. */
export function samplerName(input: string): string {
  return `u_${input.replace(/[:.]/g, '_')}`;
}

function mipLevels(w: number, h: number): number {
  return Math.floor(Math.log2(Math.max(1, w, h))) + 1;
}

/** Pixel size of a pass target for the current context. */
export function targetSize(pass: TubesetPass, ctx: PassCtx): [number, number] {
  const s = pass.target.size;
  const r = ctx.raster;
  let w: number;
  let h: number;
  switch (s.kind) {
    case 'output': {
      const k = s.scale ?? 1;
      w = ctx.outW * k;
      h = ctx.outH * k;
      break;
    }
    case 'source':
      w = ctx.srcW;
      h = ctx.srcH;
      break;
    case 'raster':
      w = r.width;
      h = r.lines;
      break;
    case 'active':
      w = r.activeX1 - r.activeX0;
      h = r.activeY1 - r.activeY0;
      break;
    case 'padded': {
      const p = Math.round(s.pad * ctx.outH);
      const k = typeof s.scale === 'function' ? s.scale(ctx) : (s.scale ?? 1);
      w = (ctx.outW + 2 * p) * k;
      h = (ctx.outH + 2 * p) * k;
      break;
    }
    case 'fixed':
      w = s.w;
      h = s.h;
      break;
    case 'lines':
      w = s.w;
      h = r.lines;
      break;
  }
  return [Math.max(1, Math.round(w)), Math.max(1, Math.round(h))];
}

let warnedNoFloat = false;

export class TubesetPipeline {
  readonly caps: PipelineCaps;
  private readonly gl: WebGL2RenderingContext;
  private readonly drawQuad: () => void;
  private vs: WebGLShader | null = null;
  private readonly programs = new Map<string, Program>();
  private passes: readonly TubesetPass[] = [];
  private readonly targets = new Map<string, Target>();
  private readonly statics = new Map<string, Bound>();
  private readonly black: WebGLTexture;
  /** Outs read via `prev:` somewhere in the graph → need a history pair. */
  private historyOuts = new Set<string>();
  private lastEnabled = new Map<string, boolean>();
  /** Name → texture of the last rendered frame (diagnostics / tests only). */
  private lastBound = new Map<string, Bound>();
  /** Diagnostics: when true, every pass is fenced with gl.finish() and its wall
   *  time accumulated into `passMs` (never enabled in normal rendering). */
  profile = false;
  readonly passMs = new Map<string, number>();
  /** Diagnostics: rebuild every mip chain right after its pass writes it (the
   *  pre-lazy behaviour). The real-GPU render smoke renders each preset both
   *  ways and requires identical pixels. */
  eagerMips = false;
  /** Mip-chained textures written since their chain was last rebuilt. */
  private readonly mipsDirty = new Set<WebGLTexture>();

  constructor(gl: WebGL2RenderingContext, drawQuad: () => void, statics: readonly StaticTexture[] = []) {
    this.gl = gl;
    this.drawQuad = drawQuad;
    const floatRender = gl.getExtension('EXT_color_buffer_float') != null;
    const floatLinear = gl.getExtension('OES_texture_float_linear') != null;
    this.caps = { floatRender, floatLinear };
    if (!floatRender && !warnedNoFloat) {
      warnedNoFloat = true;
      console.warn(
        'TUBESET: EXT_color_buffer_float is unavailable — every float render target falls back to RGBA8. ' +
          'Signed composite voltages, HDR bloom and receiver state will clip; the picture will be wrong.',
      );
    }
    this.black = this.makeTexture(1, 1, 'rgba8', 1, 'nearest', 'clamp');
    for (const s of statics) this.uploadStatic(s);
  }

  /** Replace the pass graph (tier change). Drops every target (history reset). */
  setPasses(passes: readonly TubesetPass[]): void {
    const ids = new Set<string>();
    const outs = new Set<string>();
    for (const p of passes) {
      if (ids.has(p.id)) throw new Error(`TUBESET pipeline: duplicate pass id ${p.id}`);
      if (outs.has(p.out)) throw new Error(`TUBESET pipeline: duplicate pass out ${p.out}`);
      ids.add(p.id);
      outs.add(p.out);
    }
    this.passes = passes;
    this.historyOuts = new Set(
      passes.flatMap((p) => p.inputs.filter((i) => i.startsWith('prev:')).map((i) => i.slice(5))),
    );
    for (const p of passes) this.program(p.frag);
    this.dropTargets();
    this.lastEnabled.clear();
  }

  /** Drop every size-dependent target (resize / history reset). */
  dropTargets(): void {
    for (const t of this.targets.values()) this.freeTarget(t);
    this.targets.clear();
  }

  /**
   * Run the graph once. `source` is the module input (null → black).
   * Returns the texture holding `finalOut` (after alias resolution) and its size.
   */
  render(ctx: PassCtx, source: WebGLTexture | null, finalOut = 'final'): Bound {
    const gl = this.gl;
    const bound = new Map<string, Bound>();
    bound.set('source', { tex: source ?? this.black, w: ctx.srcW, h: ctx.srcH });
    for (const [k, v] of this.statics) bound.set(k, v);
    // `prev:` resolves to the frame-start front texture for the whole frame.
    const prevBound = new Map<string, Bound>();
    for (const out of this.historyOuts) {
      const t = this.targets.get(out);
      if (t && t.written) prevBound.set(out, { tex: t.tex[t.front]!, w: t.w, h: t.h });
      else prevBound.set(out, { tex: this.black, w: 1, h: 1 });
    }

    for (const pass of this.passes) {
      const on = pass.enabled ? pass.enabled(ctx) : true;
      const wasOn = this.lastEnabled.get(pass.id);
      this.lastEnabled.set(pass.id, on);
      if (!on) {
        const alias = pass.bypass ? bound.get(pass.bypass) : undefined;
        if (!alias) throw new Error(`TUBESET pipeline: ${pass.id} disabled with unresolved bypass ${pass.bypass}`);
        bound.set(pass.out, alias);
        continue;
      }
      const [w, h] = targetSize(pass, ctx);
      const t = this.ensureTarget(pass, w, h);
      // Re-enabling a history pass: last frame it was not running, so its
      // history is stale — read black instead.
      if (wasOn === false && this.historyOuts.has(pass.out)) {
        t.written = false;
        prevBound.set(pass.out, { tex: this.black, w: 1, h: 1 });
      }
      const t0 = this.profile ? performance.now() : 0;
      const uniforms = pass.uniforms(ctx);
      const mipIn = typeof pass.mipInputs === 'function' ? pass.mipInputs(ctx) : pass.mipInputs;
      const iters = pass.iterations ? Math.max(1, Math.floor(pass.iterations(ctx))) : 1;
      // History pairs write the non-front texture; iterated passes alternate.
      let dst = t.tex.length > 1 ? 1 - t.front : 0;
      for (let it = 0; it < iters; it++) {
        const self: Bound = it > 0 && t.tex.length > 1 ? { tex: t.tex[1 - dst]!, w, h } : { tex: this.black, w: 1, h: 1 };
        this.drawPass(pass, ctx, uniforms, mipIn, t, dst, it, bound, prevBound, self);
        if (t.tex.length > 1 && it < iters - 1) dst = 1 - dst;
      }
      t.front = dst;
      t.written = true;
      if (t.levels > 1) {
        if (this.eagerMips) {
          gl.bindTexture(gl.TEXTURE_2D, t.tex[dst]!);
          gl.generateMipmap(gl.TEXTURE_2D);
        } else {
          this.mipsDirty.add(t.tex[dst]!);
        }
      }
      bound.set(pass.out, { tex: t.tex[dst]!, w, h });
      if (this.profile) {
        // gl.finish() does not block in Chrome; a 1-texel readback does.
        gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo[dst]!);
        const isF = t.format !== 'rgba8' && this.caps.floatRender;
        if (isF) gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.FLOAT, new Float32Array(4));
        else gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
        this.passMs.set(pass.id, (this.passMs.get(pass.id) ?? 0) + performance.now() - t0);
      }
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.activeTexture(gl.TEXTURE0);
    this.lastBound = bound;
    const fin = bound.get(finalOut);
    if (!fin) throw new Error(`TUBESET pipeline: no pass produced ${finalOut}`);
    return fin;
  }

  /** Texture a pass output (or alias) resolved to in the last frame — test probe. */
  lastTexture(name: string): { tex: WebGLTexture; w: number; h: number } | null {
    return this.lastBound.get(name) ?? null;
  }

  dispose(): void {
    const gl = this.gl;
    this.lastBound = new Map();
    this.dropTargets();
    for (const p of this.programs.values()) gl.deleteProgram(p.prog);
    this.programs.clear();
    for (const s of this.statics.values()) gl.deleteTexture(s.tex);
    this.statics.clear();
    gl.deleteTexture(this.black);
    if (this.vs) gl.deleteShader(this.vs);
    this.vs = null;
  }

  /** Compile (or fetch) the program for a fragment source. */
  program(frag: string): Program {
    const hit = this.programs.get(frag);
    if (hit) return hit;
    const gl = this.gl;
    if (!this.vs) {
      const vs = gl.createShader(gl.VERTEX_SHADER);
      if (!vs) throw new Error('TUBESET pipeline: createShader failed');
      gl.shaderSource(vs, VERT_SRC);
      gl.compileShader(vs);
      if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
        throw new Error(`TUBESET pipeline: vertex shader failed: ${gl.getShaderInfoLog(vs)}`);
      }
      this.vs = vs;
    }
    const fs = gl.createShader(gl.FRAGMENT_SHADER);
    if (!fs) throw new Error('TUBESET pipeline: createShader failed');
    gl.shaderSource(fs, frag);
    gl.compileShader(fs);
    if (!gl.getShaderParameter(fs, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(fs);
      gl.deleteShader(fs);
      throw new Error(`TUBESET pipeline: fragment shader failed: ${log}\n${frag}`);
    }
    const prog = gl.createProgram();
    if (!prog) throw new Error('TUBESET pipeline: createProgram failed');
    gl.attachShader(prog, this.vs);
    gl.attachShader(prog, fs);
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.linkProgram(prog);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(prog);
      gl.deleteProgram(prog);
      throw new Error(`TUBESET pipeline: link failed: ${log}`);
    }
    const uniforms = new Map<string, UniformInfo>();
    const n = Number(gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS)) || 0;
    for (let i = 0; i < n; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (!info) continue;
      const name = info.name.replace(/\[0\]$/, '');
      const loc = gl.getUniformLocation(prog, info.name);
      if (loc) uniforms.set(name, { loc, type: info.type, size: info.size });
    }
    const p = { prog, uniforms };
    this.programs.set(frag, p);
    return p;
  }

  // ── internals ─────────────────────────────────────────────────────────────

  private drawPass(
    pass: TubesetPass,
    ctx: PassCtx,
    uniforms: Record<string, number | readonly number[]>,
    mipIn: readonly string[] | undefined,
    t: Target,
    dst: number,
    iter: number,
    bound: Map<string, Bound>,
    prevBound: Map<string, Bound>,
    self: Bound,
  ): void {
    const gl = this.gl;
    const prog = this.program(pass.frag);
    gl.bindFramebuffer(gl.FRAMEBUFFER, t.fbo[dst]!);
    gl.viewport(0, 0, t.w, t.h);
    gl.useProgram(prog.prog);
    const writing = t.tex[dst]!;
    let unit = 0;
    for (const input of pass.inputs) {
      let b: Bound | undefined;
      if (input === 'self') b = self;
      else if (input.startsWith('prev:')) b = prevBound.get(input.slice(5));
      else b = bound.get(input);
      if (!b) throw new Error(`TUBESET pipeline: ${pass.id} input ${input} not produced yet`);
      // Never sample the texture being written (GL feedback loop).
      const tex = b.tex === writing ? this.black : b.tex;
      const name = samplerName(input);
      const s = prog.uniforms.get(name);
      if (s) {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, tex);
        if (mipIn && this.mipsDirty.has(tex) && mipIn.includes(input)) {
          gl.generateMipmap(gl.TEXTURE_2D);
          this.mipsDirty.delete(tex);
        }
        gl.uniform1i(s.loc, unit);
        unit++;
      }
      this.setUniform(prog, `${name}_size`, [b.w, b.h]);
    }
    this.setUniform(prog, 'u_outSize', [ctx.outW, ctx.outH]);
    this.setUniform(prog, 'u_time', ctx.time);
    this.setUniform(prog, 'u_frame', ctx.frame);
    this.setUniform(prog, 'u_field', ctx.field);
    this.setUniform(prog, 'u_iter', iter);
    for (const k in uniforms) this.setUniform(prog, k, uniforms[k]!);
    this.drawQuad();
  }

  private setUniform(prog: Program, name: string, v: number | readonly number[]): void {
    const u = prog.uniforms.get(name);
    if (!u) return;
    const gl = this.gl;
    const arr = typeof v === 'number' ? [v] : (v as number[]);
    switch (u.type) {
      case gl.FLOAT:
        if (u.size > 1) gl.uniform1fv(u.loc, arr as number[]);
        else gl.uniform1f(u.loc, arr[0] ?? 0);
        return;
      case gl.FLOAT_VEC2:
        gl.uniform2fv(u.loc, pad(arr, 2 * u.size));
        return;
      case gl.FLOAT_VEC3:
        gl.uniform3fv(u.loc, pad(arr, 3 * u.size));
        return;
      case gl.FLOAT_VEC4:
        gl.uniform4fv(u.loc, pad(arr, 4 * u.size));
        return;
      case gl.INT:
      case gl.BOOL:
        if (u.size > 1) gl.uniform1iv(u.loc, arr.map((x) => Math.round(x)));
        else gl.uniform1i(u.loc, Math.round(arr[0] ?? 0));
        return;
      case gl.INT_VEC2:
        gl.uniform2iv(u.loc, pad(arr, 2 * u.size).map((x) => Math.round(x)));
        return;
      case gl.INT_VEC4:
        gl.uniform4iv(u.loc, pad(arr, 4 * u.size).map((x) => Math.round(x)));
        return;
      default:
        return; // samplers are bound in drawPass; matrices unused
    }
  }

  private ensureTarget(pass: TubesetPass, w: number, h: number): Target {
    const have = this.targets.get(pass.out);
    const pairs = this.historyOuts.has(pass.out) || pass.target.persistent === true || pass.iterations !== undefined;
    const levels = pass.target.mips ? mipLevels(w, h) : 1;
    if (
      have &&
      have.w === w &&
      have.h === h &&
      have.format === pass.target.format &&
      have.levels === levels &&
      have.tex.length === (pairs ? 2 : 1)
    ) {
      return have;
    }
    if (have) this.freeTarget(have);
    const n = pairs ? 2 : 1;
    const tex: WebGLTexture[] = [];
    const fbo: WebGLFramebuffer[] = [];
    const gl = this.gl;
    for (let i = 0; i < n; i++) {
      const tx = this.makeTexture(w, h, pass.target.format, levels, pass.target.filter ?? 'linear', pass.target.wrap ?? 'clamp');
      const fb = gl.createFramebuffer();
      if (!fb) throw new Error('TUBESET pipeline: createFramebuffer failed');
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tx, 0);
      const st = gl.checkFramebufferStatus(gl.FRAMEBUFFER);
      if (st !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error(`TUBESET pipeline: ${pass.out} ${w}×${h} ${pass.target.format} incomplete (0x${st.toString(16)})`);
      }
      tex.push(tx);
      fbo.push(fb);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    const t: Target = { w, h, format: pass.target.format, levels, tex, fbo, front: 0, written: false };
    this.targets.set(pass.out, t);
    return t;
  }

  private freeTarget(t: Target): void {
    for (const f of t.fbo) this.gl.deleteFramebuffer(f);
    for (const x of t.tex) {
      this.mipsDirty.delete(x);
      this.gl.deleteTexture(x);
    }
  }

  private makeTexture(
    w: number,
    h: number,
    format: TargetFormat,
    levels: number,
    filter: 'linear' | 'nearest',
    wrap: 'clamp' | 'repeat',
  ): WebGLTexture {
    const gl = this.gl;
    const tex = gl.createTexture();
    if (!tex) throw new Error('TUBESET pipeline: createTexture failed');
    let internal: number = gl.RGBA8;
    let linearOk = true;
    if (format !== 'rgba8' && this.caps.floatRender) {
      internal = { rgba16f: gl.RGBA16F, rgba32f: gl.RGBA32F, rg32f: gl.RG32F, r32f: gl.R32F }[format];
      if (format !== 'rgba16f' && !this.caps.floatLinear) linearOk = false;
    }
    // 32-bit float mips need a filterable format; without the linear extension skip them.
    const lv = linearOk ? levels : 1;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texStorage2D(gl.TEXTURE_2D, lv, internal, w, h);
    const lin = filter === 'linear' && linearOk;
    gl.texParameteri(
      gl.TEXTURE_2D,
      gl.TEXTURE_MIN_FILTER,
      lv > 1 ? gl.LINEAR_MIPMAP_LINEAR : lin ? gl.LINEAR : gl.NEAREST,
    );
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, lin || lv > 1 ? gl.LINEAR : gl.NEAREST);
    const wm = wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wm);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wm);
    return tex;
  }

  private uploadStatic(s: StaticTexture): void {
    const gl = this.gl;
    const levels = s.mips ? mipLevels(s.width, s.height) : 1;
    const tex = gl.createTexture();
    if (!tex) throw new Error('TUBESET pipeline: createTexture failed');
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    if (this.caps.floatRender) {
      // RGBA16F is filterable in core WebGL2 and mip-generatable once renderable.
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, s.width, s.height);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.width, s.height, gl.RGBA, gl.FLOAT, s.data);
    } else {
      const bytes = new Uint8Array(s.data.length);
      for (let i = 0; i < s.data.length; i++) bytes[i] = Math.round(Math.min(1, Math.max(0, s.data[i]!)) * 255);
      gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA8, s.width, s.height);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, s.width, s.height, gl.RGBA, gl.UNSIGNED_BYTE, bytes);
    }
    if (levels > 1) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, levels > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    const wm = s.wrap === 'repeat' ? gl.REPEAT : gl.CLAMP_TO_EDGE;
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wm);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wm);
    this.statics.set(s.name, { tex, w: s.width, h: s.height });
  }
}

function pad(a: readonly number[], n: number): number[] {
  const out = new Array<number>(n);
  for (let i = 0; i < n; i++) out[i] = a[i] ?? 0;
  return out;
}
