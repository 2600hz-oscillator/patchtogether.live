// TOYBOX PICTURE surfaces: CC0 photo textures an OBJ layer can wrap round its
// model, picked from the PICTURES group of the existing SURFACE select.
//
// What a picture does (owner ruling, 2026-12-22): the picture gives the COLOUR
// and the MATCAP look LIGHTS it. It is wrapped with TRIPLANAR mapping in model
// space (three flat projections blended by the model-space normal), so meshes
// with no texture coordinates (most of the bank) get an even, unstretched
// picture that turns with the model. SURF MIX blends the lit picture over the
// plain look, as it does for a layer surface.
//
// Saved data: material.surfacePicture holds the picture ID. IDs are stored in
// racks, presets and scene looks, so an id is FOREVER: never rename or remove
// one; append new pictures at the end. An unknown id (a newer rack in an older
// build) draws the plain look.
//
// Loading: a picture is fetched only when a layer that uses it draws (like the
// bundled OBJ models), once per JS realm (main thread and render worker each
// keep their own), then uploaded once per GL context. Until it lands, the layer
// draws its plain MATCAP look. Worker-safe: no DOM, only fetch +
// createImageBitmap.
//
// The JPEGs live in static/toybox/pictures/ (512 px, metadata stripped);
// sources, authors and licences are in static/toybox/LICENSES.md.

/** One picture on the SURFACE select. */
export interface ToyboxPicture {
  /** Stable storage id (material.surfacePicture). Never renamed. */
  readonly id: string;
  /** What the SURFACE select shows. Plain, short, upper case. */
  readonly label: string;
  /** Public URL of the 512 px JPEG. */
  readonly url: string;
  /** How many times the picture repeats across the model's ~2-unit fit box
   *  (the triplanar scale). Set per picture so bricks and stitches read at a
   *  sensible size on a model that fills the frame. */
  readonly tile: number;
}

/** The pictures, in SURFACE-select order. Append only. */
export const TOYBOX_PICTURES: readonly ToyboxPicture[] = [
  { id: 'rust', label: 'RUST', url: '/toybox/pictures/rust.jpg', tile: 1.0 },
  { id: 'brick', label: 'BRICK', url: '/toybox/pictures/brick.jpg', tile: 1.2 },
  { id: 'denim', label: 'DENIM', url: '/toybox/pictures/denim.jpg', tile: 1.4 },
  { id: 'knit', label: 'KNIT', url: '/toybox/pictures/knit.jpg', tile: 1.4 },
  { id: 'mossy-rock', label: 'MOSSY ROCK', url: '/toybox/pictures/mossy-rock.jpg', tile: 1.0 },
  { id: 'leather', label: 'LEATHER', url: '/toybox/pictures/leather.jpg', tile: 1.2 },
];

const BY_ID = new Map(TOYBOX_PICTURES.map((p) => [p.id, p]));

/** The picture for a stored id, or undefined for anything else (unknown id,
 *  empty string, a non-string from hand-edited or older data). */
export function getPicture(id: unknown): ToyboxPicture | undefined {
  return typeof id === 'string' ? BY_ID.get(id) : undefined;
}

// ---------------- SURFACE select values ----------------
//
// The SURFACE select mixes two kinds of choice: the numeric surfaceSource
// values it has always had (MATCAP -1, LAYER INPUT -2, LAYER n) and pictures.
// A picture option's value is PICTURE_VALUE_PREFIX + id, which can never parse
// as one of the numeric values.

export const PICTURE_VALUE_PREFIX = 'picture:';

/** The SURFACE select value for a picture id. */
export function pictureSelectValue(id: string): string {
  return PICTURE_VALUE_PREFIX + id;
}

/** What a SURFACE select value asks for: a known picture, or a numeric
 *  surfaceSource (NaN for junk; the source setter normalises it). */
export type SurfaceChoice = { picture: string } | { source: number };

export function parseSurfaceSelectValue(value: string): SurfaceChoice {
  if (value.startsWith(PICTURE_VALUE_PREFIX)) {
    const id = value.slice(PICTURE_VALUE_PREFIX.length);
    // An unknown picture id falls back to MATCAP rather than storing junk.
    return getPicture(id) ? { picture: id } : { source: -1 };
  }
  return { source: parseInt(value, 10) };
}

/** The SURFACE select's current value for a material: its picture when it has
 *  a known one, else its numeric surfaceSource (default -1, MATCAP). */
export function surfaceSelectValue(mat: {
  surfacePicture?: unknown;
  surfaceSource?: number;
}): string {
  const pic = getPicture(mat.surfacePicture);
  if (pic) return pictureSelectValue(pic.id);
  return String(mat.surfaceSource ?? -1);
}

// ---------------- Shader ----------------

/** How much the MATCAP look brightens the picture it lights. The looks are
 *  mid-grey on average, so a plain multiply would darken every picture; 1.8
 *  brings a typical photo back to its own brightness under CLAY. */
export const PICTURE_LIGHT_GAIN = 1.8;

/**
 * GLSL for the picture wrap, interpolated into BOTH OBJ fragment shaders
 * (modules/toybox.ts and worker/toybox-worker-handle.ts). No `${}` inside on
 * purpose beyond the one gain constant, which is formatted as a float literal.
 *
 * pictureTriplanar: sample `tex` three times, projected along the model's X,
 * Y and Z axes, and blend by the model-space normal raised to the 4th power
 * (sharp seams between the three projections without visible hard edges).
 * `p` is the model-space position fitted to ~[-1,1] (vObjPos), `k` the tile.
 */
export const PICTURE_GLSL = `
vec3 pictureTriplanar(sampler2D tex, vec3 p, vec3 n, float k) {
  vec3 w = pow(abs(n), vec3(4.0)) + vec3(1e-5);
  w /= (w.x + w.y + w.z);
  vec3 x = texture(tex, p.zy * k * 0.5 + 0.5).rgb;
  vec3 y = texture(tex, p.xz * k * 0.5 + 0.5).rgb;
  vec3 z = texture(tex, p.xy * k * 0.5 + 0.5).rgb;
  return x * w.x + y * w.y + z * w.z;
}
// The picture gives the colour; the MATCAP look is the light on it.
vec3 pictureLit(vec3 picture, vec3 look) {
  return picture * look * ${PICTURE_LIGHT_GAIN.toFixed(1)};
}
`;

// ---------------- Loading (per realm) ----------------

const bitmaps = new Map<string, Promise<ImageBitmap>>();

/** Fetch + decode a picture once per JS realm; later calls share the promise.
 *  A failed fetch is not kept, so a TOYBOX added later tries again (each GL
 *  context gives up on a picture after its own first failure). */
export function loadPictureBitmap(pic: ToyboxPicture): Promise<ImageBitmap> {
  let p = bitmaps.get(pic.id);
  if (!p) {
    p = (async () => {
      const res = await fetch(pic.url);
      if (!res.ok) throw new Error(`TOYBOX picture fetch ${pic.url} → ${res.status} ${res.statusText}`);
      return createImageBitmap(await res.blob());
    })();
    p.catch(() => bitmaps.delete(pic.id));
    bitmaps.set(pic.id, p);
  }
  return p;
}

/** One GL context's picture textures. `get` starts the load the first time a
 *  picture is asked for and returns null until its texture is ready, so the
 *  caller draws the plain look meanwhile. */
export interface PictureTextures {
  get(pic: ToyboxPicture): WebGLTexture | null;
  dispose(): void;
}

export function createPictureTextures(gl: WebGL2RenderingContext): PictureTextures {
  const ready = new Map<string, WebGLTexture>();
  const pending = new Set<string>();
  const failed = new Set<string>();
  let disposed = false;

  function upload(bitmap: ImageBitmap): WebGLTexture | null {
    const tex = gl.createTexture();
    if (!tex) return null;
    // Restore the caller's TEXTURE_2D binding on the active unit afterwards:
    // this can run between frames, from a promise callback.
    const prev = gl.getParameter(gl.TEXTURE_BINDING_2D) as WebGLTexture | null;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
    gl.bindTexture(gl.TEXTURE_2D, prev);
    return tex;
  }

  return {
    get(pic) {
      const tex = ready.get(pic.id);
      if (tex) return tex;
      if (disposed || pending.has(pic.id) || failed.has(pic.id)) return null;
      pending.add(pic.id);
      loadPictureBitmap(pic)
        .then((bitmap) => {
          if (disposed) return;
          const t = upload(bitmap);
          if (t) ready.set(pic.id, t);
        })
        .catch((err) => {
          failed.add(pic.id);
          console.warn(`[TOYBOX] picture '${pic.id}' failed to load:`, err);
        })
        .finally(() => pending.delete(pic.id));
      return null;
    },
    dispose() {
      disposed = true;
      for (const t of ready.values()) gl.deleteTexture(t);
      ready.clear();
    },
  };
}
