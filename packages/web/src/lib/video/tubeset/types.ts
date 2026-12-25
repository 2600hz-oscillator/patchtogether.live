// packages/web/src/lib/video/tubeset/types.ts
//
// TUBESET — shared contract between the signal chain, the display chain, the
// param model and the pipeline. Every pass is a full-screen GLSL ES 3.00
// fragment pass; the pipeline owns GL objects, these files own only math and
// shader text.

/** QUALITY selector: 0 = SD (910×525 raster), 1 = HI (1822×525), 2 = SOURCE (raster from input size). */
export type RasterTier = 0 | 1 | 2;

/** Resolved, macro-applied param values keyed by param key (see params.ts). */
export type TubesetResolved = Readonly<Record<string, number>>;

/** Geometry of the composite raster for the current tier and input size. */
export interface RasterGeometry {
  /** Samples per line (910 at SD). */
  width: number;
  /** Lines per frame (525 for SD/HI). */
  lines: number;
  /** Active window, in raster samples / lines (half-open). */
  activeX0: number;
  activeX1: number;
  activeY0: number;
  activeY1: number;
  /** Samples per colour subcarrier cycle (4 at SD). */
  samplesPerCycle: number;
  /** True when the tier is interlaced (SD/HI). */
  interlaced: boolean;
}

export interface PassCtx {
  p: TubesetResolved;
  tier: RasterTier;
  raster: RasterGeometry;
  /** Output (module) resolution in px. */
  outW: number;
  outH: number;
  /** Source (input) resolution in px — equals out size unless the engine says otherwise. */
  srcW: number;
  srcH: number;
  /** Seconds, deterministic (frame.time). Freezes when the module's freeze param is set. */
  time: number;
  /** Integer frame counter since module creation (also frozen by freeze). */
  frame: number;
  /** Field index 0..3 (NTSC 4-field colour sequence). */
  field: number;
  /** Seconds since previous rendered frame, clamped to [0, 0.1]. */
  dt: number;
}

export type TargetSize =
  | { kind: 'output'; scale?: number } // outW×outH × scale (default 1)
  | { kind: 'source' } // srcW×srcH
  | { kind: 'raster' } // raster.width × raster.lines
  | { kind: 'active' } // (activeX1-activeX0) × (activeY1-activeY0)
  // Output size grown by pad×outH on every side. `scale` stores the same padded
  // field at a lower resolution (a blur whose taps already read mip ≥ 1 loses
  // nothing at half size); readers sample it in normalised field UV, so they
  // never depend on the storage size.
  | { kind: 'padded'; pad: number; scale?: number | ((ctx: PassCtx) => number) }
  | { kind: 'fixed'; w: number; h: number } // e.g. per-line state 1×525
  | { kind: 'lines'; w: number }; // w × raster.lines

// r32f / rg32f hold the raster signals that only use one or two channels: a
// read returns (r, 0, 0, 1) / (r, g, 0, 1), exactly what those passes write in
// the unused channels, at a quarter / half of the RGBA32F bandwidth.
export type TargetFormat = 'rgba8' | 'rgba16f' | 'rgba32f' | 'rg32f' | 'r32f';

export interface PassTarget {
  size: TargetSize;
  format: TargetFormat;
  /**
   * Allocate a full mip chain. The chain is rebuilt lazily: only when a later
   * pass that lists this output in its `mipInputs` binds it, so a frame whose
   * mip readers are all switched off builds no mips at all.
   */
  mips?: boolean;
  /** Keep this output alive across frames so later frames can read `prev:<out>`. */
  persistent?: boolean;
  /** Sampler filter for consumers (default 'linear'). */
  filter?: 'linear' | 'nearest';
  /** Wrap mode for consumers (default 'clamp'). */
  wrap?: 'clamp' | 'repeat';
}

export interface TubesetPass {
  /** Unique pass id, e.g. 'sig.encode'. */
  id: string;
  /** Output texture name. Inputs of later passes refer to it by this name. */
  out: string;
  /** Texture inputs: earlier `out` names, 'source', 'mask', or 'prev:<out>' (last frame; black on first frame / after resize). */
  inputs: readonly string[];
  target: PassTarget;
  /** GLSL ES 3.00 fragment source. Samplers: `u_<input>` with ':' and '.' replaced by '_'; sizes: `u_<input>_size`. */
  frag: string;
  /** Per-frame uniform values (scalars, vec2/3/4 as arrays, float arrays). */
  uniforms(ctx: PassCtx): Record<string, number | readonly number[]>;
  /** When false the pass is skipped and its `out` aliases `bypass` (an input name). */
  enabled?(ctx: PassCtx): boolean;
  bypass?: string;
  /**
   * Inputs this pass samples above mip level 0 (textureLod with a non-zero lod,
   * or an implicit-LOD texture() that minifies). Binding one rebuilds its mip
   * chain if it was rewritten since. An input sampled through mips but missing
   * here reads stale levels: `display.test.ts` / `signal.test.ts` scan every
   * fragment for that, and the real-GPU render smoke compares lazy mips with
   * eager ones on every preset.
   */
  mipInputs?: readonly string[] | ((ctx: PassCtx) => readonly string[]);
  /**
   * Optional repeated dispatch for chunked sequential scans: the pass runs
   * `iterations(ctx)` times, ping-ponging its own output, with `u_iter` set to
   * the iteration index. Its previous iteration is available as input 'self'.
   */
  iterations?(ctx: PassCtx): number;
}

/** Procedural textures the pipeline uploads once (and on change). */
export interface StaticTexture {
  name: string; // e.g. 'mask'
  width: number;
  height: number;
  /** RGBA float data, row-major from the bottom row (GL convention). */
  data: Float32Array;
  mips: boolean;
  wrap: 'repeat' | 'clamp';
}
