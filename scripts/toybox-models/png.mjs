// A tiny PNG writer (8-bit greyscale) for the generator's proof images, so
// checking an outline needs no image library. Uses only node:zlib.

import { deflateSync } from 'node:zlib';

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}

/** Encode a greyscale image (Uint8Array, row-major, top row first). */
export function encodeGreyPng(width, height, pixels) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 0; // greyscale
  const raw = Buffer.alloc((width + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width + 1)] = 0; // filter: none
    raw.set(pixels.subarray(y * width, (y + 1) * width), y * (width + 1) + 1);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Rasterise a 2D shape (shape.dist) to a greyscale proof: ink is black on
 *  white, anti-aliased over one pixel. `pxPerUnit` sets the scale. */
export function rasterShape(shape, pxPerUnit, margin = 8) {
  const [x0, y0, x1, y1] = shape.bounds;
  const width = Math.ceil((x1 - x0) * pxPerUnit) + 2 * margin;
  const height = Math.ceil((y1 - y0) * pxPerUnit) + 2 * margin;
  const pixels = new Uint8Array(width * height);
  for (let py = 0; py < height; py++) {
    // Top row first: y decreases down the image.
    const y = y1 + (margin - py - 0.5) / pxPerUnit;
    for (let px = 0; px < width; px++) {
      const x = x0 + (px + 0.5 - margin) / pxPerUnit;
      const d = shape.dist(x, y) * pxPerUnit;
      const ink = Math.max(0, Math.min(1, 0.5 - d));
      pixels[py * width + px] = Math.round(255 * (1 - ink));
    }
  }
  return { width, height, pixels };
}
