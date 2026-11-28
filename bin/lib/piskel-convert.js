/**
 * Read and write .piskel and Aseprite (.aseprite, .ase) files, and render
 * their frames as PNG images, without a browser.
 *
 * Used by the command line tool (bin/mypiskel.js) and by the desktop
 * application, which inlines this file in desktop.html: keep it a single
 * CommonJS file, that only requires Node's own modules, and only inside
 * functions.
 *
 * A sprite is represented as:
 *   {
 *     name, description, width, height, fps,
 *     hiddenFrames: number[],
 *     layers: [{ name, opacity (0 to 1), frames: Uint8Array[] }]
 *   }
 * with layers from bottom to top, and each frame as RGBA bytes, row by row,
 * not premultiplied: the pixels of Piskel frames.
 */

const PISKEL_MODEL_VERSION = 2;
const DEFAULT_FPS = 12;

/* ------------------------------------------------------------------------ */
/* PNG                                                                       */
/* ------------------------------------------------------------------------ */

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

let crcTable = null;
function crc32(bytes, start, end) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) {
        c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      }
      crcTable[n] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = start; i < end; i++) {
    crc = crcTable[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Encode RGBA bytes as a PNG file (8 bits per channel). */
function encodePng(width, height, rgba) {
  const zlib = require('zlib');
  const rowLength = width * 4 + 1;
  const raw = new Uint8Array(rowLength * height);
  for (let y = 0; y < height; y++) {
    // Filter type 0 (none) for each row.
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * rowLength + 1);
  }
  const idat = new Uint8Array(zlib.deflateSync(raw, { level: 9 }));

  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // color type: RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // no interlace

  const chunks = [
    ['IHDR', ihdr],
    ['IDAT', idat],
    ['IEND', new Uint8Array(0)]
  ];
  let size = PNG_SIGNATURE.length;
  for (const [, data] of chunks) {
    size += 12 + data.length;
  }
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  out.set(PNG_SIGNATURE, 0);
  let offset = PNG_SIGNATURE.length;
  for (const [type, data] of chunks) {
    view.setUint32(offset, data.length);
    for (let i = 0; i < 4; i++) {
      out[offset + 4 + i] = type.charCodeAt(i);
    }
    out.set(data, offset + 8);
    view.setUint32(offset + 8 + data.length, crc32(out, offset + 4, offset + 8 + data.length));
    offset += 12 + data.length;
  }
  return out;
}

/** Decode a PNG file to { width, height, data: RGBA bytes }. */
function decodePng(bytes) {
  const zlib = require('zlib');
  bytes = toUint8Array(bytes);
  for (let i = 0; i < PNG_SIGNATURE.length; i++) {
    if (bytes[i] !== PNG_SIGNATURE[i]) {
      throw new Error('Not a PNG image');
    }
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 8;
  let colorType = 6;
  let interlace = 0;
  let palette = null;
  let transparency = null;
  const idat = [];
  while (offset < bytes.length) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    if (type === 'IHDR') {
      width = view.getUint32(offset + 8);
      height = view.getUint32(offset + 12);
      bitDepth = data[8];
      colorType = data[9];
      interlace = data[12];
    } else if (type === 'PLTE') {
      palette = data;
    } else if (type === 'tRNS') {
      transparency = data;
    } else if (type === 'IDAT') {
      idat.push(data);
    } else if (type === 'IEND') {
      break;
    }
    offset += 12 + length;
  }
  if (interlace !== 0) {
    throw new Error('Interlaced PNG images are not supported');
  }

  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) {
    throw new Error('Unknown PNG color type ' + colorType);
  }
  const bitsPerPixel = channels * bitDepth;
  const bytesPerPixel = Math.max(1, bitsPerPixel >> 3);
  const stride = Math.ceil((width * bitsPerPixel) / 8);

  let compressedLength = 0;
  for (const part of idat) {
    compressedLength += part.length;
  }
  const compressed = new Uint8Array(compressedLength);
  let position = 0;
  for (const part of idat) {
    compressed.set(part, position);
    position += part.length;
  }
  const raw = new Uint8Array(zlib.inflateSync(compressed));

  // Undo the filters of each row.
  const pixels = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const row = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = pixels.subarray(y * stride, (y + 1) * stride);
    const previous = y > 0 ? pixels.subarray((y - 1) * stride, y * stride) : null;
    for (let x = 0; x < stride; x++) {
      const left = x >= bytesPerPixel ? out[x - bytesPerPixel] : 0;
      const up = previous ? previous[x] : 0;
      const upLeft = previous && x >= bytesPerPixel ? previous[x - bytesPerPixel] : 0;
      let value = row[x];
      if (filter === 1) {
        value += left;
      } else if (filter === 2) {
        value += up;
      } else if (filter === 3) {
        value += (left + up) >> 1;
      } else if (filter === 4) {
        const p = left + up - upLeft;
        const pa = Math.abs(p - left);
        const pb = Math.abs(p - up);
        const pc = Math.abs(p - upLeft);
        value += pa <= pb && pa <= pc ? left : pb <= pc ? up : upLeft;
      }
      out[x] = value & 0xff;
    }
  }

  // Read a sample of `bitDepth` bits, scaled to 8 bits.
  const sample = function (rowStart, index) {
    if (bitDepth === 8) {
      return pixels[rowStart + index];
    } else if (bitDepth === 16) {
      return pixels[rowStart + index * 2];
    }
    const bitOffset = index * bitDepth;
    const byte = pixels[rowStart + (bitOffset >> 3)];
    const value = (byte >> (8 - bitDepth - (bitOffset & 7))) & ((1 << bitDepth) - 1);
    return colorType === 3 ? value : Math.round((value * 255) / ((1 << bitDepth) - 1));
  };

  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    const rowStart = y * stride;
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (colorType === 6) {
        rgba[o] = sample(rowStart, x * 4);
        rgba[o + 1] = sample(rowStart, x * 4 + 1);
        rgba[o + 2] = sample(rowStart, x * 4 + 2);
        rgba[o + 3] = sample(rowStart, x * 4 + 3);
      } else if (colorType === 2) {
        rgba[o] = sample(rowStart, x * 3);
        rgba[o + 1] = sample(rowStart, x * 3 + 1);
        rgba[o + 2] = sample(rowStart, x * 3 + 2);
        rgba[o + 3] = 255;
      } else if (colorType === 0) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = sample(rowStart, x);
        rgba[o + 3] = 255;
      } else if (colorType === 4) {
        rgba[o] = rgba[o + 1] = rgba[o + 2] = sample(rowStart, x * 2);
        rgba[o + 3] = sample(rowStart, x * 2 + 1);
      } else {
        const index = sample(rowStart, x);
        rgba[o] = palette ? palette[index * 3] : 0;
        rgba[o + 1] = palette ? palette[index * 3 + 1] : 0;
        rgba[o + 2] = palette ? palette[index * 3 + 2] : 0;
        rgba[o + 3] = transparency && index < transparency.length ? transparency[index] : 255;
      }
    }
  }
  return { width: width, height: height, data: normalizeTransparent(rgba) };
}

/** Piskel stores every fully transparent pixel as 0, 0, 0, 0. */
function normalizeTransparent(rgba) {
  for (let i = 0; i < rgba.length; i += 4) {
    if (rgba[i + 3] === 0) {
      rgba[i] = rgba[i + 1] = rgba[i + 2] = 0;
    }
  }
  return rgba;
}

function toUint8Array(bytes) {
  return bytes instanceof Uint8Array && !(typeof Buffer !== 'undefined' && Buffer.isBuffer(bytes))
    ? bytes
    : new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/* ------------------------------------------------------------------------ */
/* Pixels                                                                    */
/* ------------------------------------------------------------------------ */

/** Draw `top` over `bottom` (RGBA, same size), with an opacity from 0 to 1. */
function drawOver(bottom, top, opacity) {
  for (let i = 0; i < bottom.length; i += 4) {
    const ta = (top[i + 3] / 255) * opacity;
    if (ta === 0) {
      continue;
    }
    const ba = (bottom[i + 3] / 255) * (1 - ta);
    const alpha = ta + ba;
    for (let c = 0; c < 3; c++) {
      bottom[i + c] = Math.round((top[i + c] * ta + bottom[i + c] * ba) / alpha);
    }
    bottom[i + 3] = Math.round(alpha * 255);
  }
  return bottom;
}

/** Copy a frame into a bigger image, at x, y. */
function blit(target, targetWidth, source, sourceWidth, sourceHeight, x, y) {
  for (let row = 0; row < sourceHeight; row++) {
    target.set(
      source.subarray(row * sourceWidth * 4, (row + 1) * sourceWidth * 4),
      ((y + row) * targetWidth + x) * 4
    );
  }
}

/** Repeat each pixel `scale` times in both directions. */
function scaleImage(rgba, width, height, scale) {
  if (scale === 1) {
    return rgba;
  }
  const out = new Uint8Array(width * scale * height * scale * 4);
  for (let y = 0; y < height * scale; y++) {
    for (let x = 0; x < width * scale; x++) {
      const from = (Math.floor(y / scale) * width + Math.floor(x / scale)) * 4;
      const to = (y * width * scale + x) * 4;
      out[to] = rgba[from];
      out[to + 1] = rgba[from + 1];
      out[to + 2] = rgba[from + 2];
      out[to + 3] = rgba[from + 3];
    }
  }
  return out;
}

/** Parse the CSS colors of old .piskel files: hex, rgb(), rgba(), transparent. */
function parseColor(color) {
  if (typeof color === 'number') {
    return [color & 0xff, (color >>> 8) & 0xff, (color >>> 16) & 0xff, color >>> 24];
  }
  const text = String(color).trim().toLowerCase();
  if (text === 'transparent' || text === '') {
    return [0, 0, 0, 0];
  }
  let match = /^#([0-9a-f]{3})$/.exec(text);
  if (match) {
    return match[1].split('').map((c) => parseInt(c + c, 16)).concat([255]);
  }
  match = /^#([0-9a-f]{6})$/.exec(text);
  if (match) {
    return [0, 2, 4].map((i) => parseInt(match[1].substr(i, 2), 16)).concat([255]);
  }
  match = /^rgba?\(([^)]*)\)$/.exec(text);
  if (match) {
    const parts = match[1].split(',').map((p) => parseFloat(p));
    const alpha = parts.length > 3 ? Math.round(parts[3] * 255) : 255;
    return [parts[0], parts[1], parts[2], alpha];
  }
  throw new Error('Unknown color: ' + color);
}

/* ------------------------------------------------------------------------ */
/* .piskel                                                                   */
/* ------------------------------------------------------------------------ */

/** Split a frame sheet, laid out as in a .piskel chunk, into frames. */
function framesFromChunk(image, layout, width, height, frames) {
  for (let col = 0; col < layout.length; col++) {
    for (let row = 0; row < layout[col].length; row++) {
      const frame = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) {
        const start = ((row * height + y) * image.width + col * width) * 4;
        frame.set(image.data.subarray(start, start + width * 4), y * width * 4);
      }
      frames[layout[col][row]] = frame;
    }
  }
}

/** Frame from a column-based grid of CSS colors (old .piskel files). */
function frameFromGrid(grid) {
  const width = grid.length;
  const height = grid[0].length;
  const frame = new Uint8Array(width * height * 4);
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) {
      frame.set(parseColor(grid[x][y]), (y * width + x) * 4);
    }
  }
  return { width: width, height: height, frame: normalizeTransparent(frame) };
}

/** Read the content of a .piskel file (JSON text) as a sprite. */
function readPiskel(text, name) {
  const data = JSON.parse(text);
  name = name || 'Sprite';

  // Model version 0: an array of frames.
  if (Array.isArray(data)) {
    const frames = data.map(frameFromGrid);
    return {
      name: name,
      description: '',
      width: frames[0].width,
      height: frames[0].height,
      fps: DEFAULT_FPS,
      hiddenFrames: [],
      layers: [{ name: 'Layer 1', opacity: 1, frames: frames.map((f) => f.frame) }]
    };
  }

  const piskel = data.piskel;
  const layers = piskel.layers.map(function (layerString) {
    const layerData = JSON.parse(layerString);
    if (data.modelVersion === 1) {
      const frames = layerData.frames.map((f) => frameFromGrid(JSON.parse(f)).frame);
      return { name: layerData.name, opacity: 1, frames: frames };
    }
    const chunks = layerData.chunks || [
      {
        base64PNG: layerData.base64PNG,
        layout: Array.from({ length: layerData.frameCount }, (_, i) => [i])
      }
    ];
    const frames = [];
    for (const chunk of chunks) {
      const base64 = chunk.base64PNG.replace(/^data:image\/png;base64,/, '');
      const image = decodePng(Uint8Array.from(atobBytes(base64)));
      framesFromChunk(image, chunk.layout, piskel.width, piskel.height, frames);
    }
    return {
      name: layerData.name,
      opacity: typeof layerData.opacity === 'number' ? layerData.opacity : 1,
      frames: frames
    };
  });

  return {
    name: piskel.name || name,
    description: piskel.description || '',
    width: piskel.width,
    height: piskel.height,
    fps: typeof piskel.fps === 'number' ? piskel.fps : DEFAULT_FPS,
    hiddenFrames: piskel.hiddenFrames || [],
    layers: layers
  };
}

function atobBytes(base64) {
  return require('buffer').Buffer.from(base64, 'base64');
}

/** Write a sprite as the content of a .piskel file. */
function writePiskel(sprite) {
  const Buffer = require('buffer').Buffer;
  const frameCount = sprite.layers[0].frames.length;
  const layers = sprite.layers.map(function (layer) {
    // All frames side by side, as Piskel saves them.
    const sheet = new Uint8Array(sprite.width * frameCount * sprite.height * 4);
    layer.frames.forEach(function (frame, index) {
      blit(sheet, sprite.width * frameCount, frame, sprite.width, sprite.height, index * sprite.width, 0);
    });
    const png = encodePng(sprite.width * frameCount, sprite.height, sheet);
    return JSON.stringify({
      name: layer.name,
      opacity: layer.opacity,
      frameCount: frameCount,
      chunks: [
        {
          layout: Array.from({ length: frameCount }, (_, i) => [i]),
          base64PNG: 'data:image/png;base64,' + Buffer.from(png).toString('base64')
        }
      ]
    });
  });
  return JSON.stringify({
    modelVersion: PISKEL_MODEL_VERSION,
    piskel: {
      name: sprite.name,
      description: sprite.description || '',
      fps: sprite.fps,
      height: sprite.height,
      width: sprite.width,
      layers: layers,
      hiddenFrames: sprite.hiddenFrames || []
    }
  });
}

/* ------------------------------------------------------------------------ */
/* Aseprite                                                                  */
/* See https://github.com/aseprite/aseprite/blob/main/docs/ase-file-specs.md */
/* ------------------------------------------------------------------------ */

const ASE_MAGIC = 0xa5e0;
const ASE_FRAME_MAGIC = 0xf1fa;
const CHUNK_OLD_PALETTE = 0x0004;
const CHUNK_OLD_PALETTE_64 = 0x0011;
const CHUNK_LAYER = 0x2004;
const CHUNK_CEL = 0x2005;
const CHUNK_COLOR_PROFILE = 0x2007;
const CHUNK_PALETTE = 0x2019;
const LAYER_VISIBLE = 1;
const LAYER_EDITABLE = 2;
const HEADER_LAYER_OPACITY_VALID = 1;
const HEADER_GROUP_OPACITY_VALID = 2;
const HEADER_LAYER_UUID = 4;

/**
 * Read an Aseprite file as { sprite, warnings }. Warnings describe what a
 * .piskel file can't keep: blend modes, groups, tilemaps, hidden layers.
 */
function readAseprite(bytes, name) {
  const zlib = require('zlib');
  bytes = toUint8Array(bytes);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const warnings = [];
  const warn = function (message) {
    if (warnings.indexOf(message) === -1) {
      warnings.push(message);
    }
  };

  if (view.getUint16(4, true) !== ASE_MAGIC) {
    throw new Error('Not an Aseprite file');
  }
  const frameCount = view.getUint16(6, true);
  const width = view.getUint16(8, true);
  const height = view.getUint16(10, true);
  const depth = view.getUint16(12, true);
  const headerFlags = view.getUint32(14, true);
  const transparentIndex = bytes[28];

  const palette = [];
  const asepriteLayers = [];
  const durations = [];
  // cels[frame][layer] = { x, y, w, h, opacity, pixels (RGBA) }
  const cels = [];

  const readString = function (offset) {
    const length = view.getUint16(offset, true);
    const text = require('buffer').Buffer.from(bytes.subarray(offset + 2, offset + 2 + length)).toString('utf8');
    return { text: text, end: offset + 2 + length };
  };

  // In indexed mode, the transparent index is opaque in a background layer.
  const LAYER_BACKGROUND = 8;
  let isBackgroundCel = false;
  const toRgba = function (raw, count) {
    const out = new Uint8Array(count * 4);
    for (let i = 0; i < count; i++) {
      if (depth === 32) {
        out[i * 4] = raw[i * 4];
        out[i * 4 + 1] = raw[i * 4 + 1];
        out[i * 4 + 2] = raw[i * 4 + 2];
        out[i * 4 + 3] = raw[i * 4 + 3];
      } else if (depth === 16) {
        out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = raw[i * 2];
        out[i * 4 + 3] = raw[i * 2 + 1];
      } else {
        const index = raw[i];
        const color = palette[index] || [0, 0, 0, 255];
        const isTransparent = index === transparentIndex && !isBackgroundCel;
        out.set(isTransparent ? [0, 0, 0, 0] : color, i * 4);
      }
    }
    return normalizeTransparent(out);
  };

  let offset = 128;
  for (let f = 0; f < frameCount; f++) {
    const frameStart = offset;
    const frameSize = view.getUint32(offset, true);
    if (view.getUint16(offset + 4, true) !== ASE_FRAME_MAGIC) {
      throw new Error('Corrupted Aseprite frame ' + f);
    }
    const oldChunkCount = view.getUint16(offset + 6, true);
    durations.push(view.getUint16(offset + 8, true));
    const newChunkCount = view.getUint32(offset + 12, true);
    const chunkCount = newChunkCount === 0 ? oldChunkCount : newChunkCount;
    cels[f] = [];

    let chunkOffset = offset + 16;
    for (let c = 0; c < chunkCount; c++) {
      const chunkSize = view.getUint32(chunkOffset, true);
      const chunkType = view.getUint16(chunkOffset + 4, true);
      const d = chunkOffset + 6;

      if (chunkType === CHUNK_LAYER) {
        const flags = view.getUint16(d, true);
        const type = view.getUint16(d + 2, true);
        const childLevel = view.getUint16(d + 4, true);
        const blendMode = view.getUint16(d + 10, true);
        const opacity = bytes[d + 12];
        const layerName = readString(d + 16).text;
        asepriteLayers.push({
          flags: flags,
          type: type,
          childLevel: childLevel,
          blendMode: blendMode,
          opacity: opacity,
          name: layerName
        });
      } else if (chunkType === CHUNK_CEL) {
        const layerIndex = view.getUint16(d, true);
        const x = view.getInt16(d + 2, true);
        const y = view.getInt16(d + 4, true);
        const opacity = bytes[d + 6];
        const celType = view.getUint16(d + 7, true);
        const data = d + 16;
        const celLayer = asepriteLayers[layerIndex];
        isBackgroundCel = Boolean(celLayer && celLayer.flags & LAYER_BACKGROUND);
        if (celType === 0 || celType === 2) {
          const w = view.getUint16(data, true);
          const h = view.getUint16(data + 2, true);
          let raw = bytes.subarray(data + 4, chunkOffset + chunkSize);
          if (celType === 2) {
            raw = new Uint8Array(zlib.inflateSync(raw));
          }
          cels[f][layerIndex] = { x: x, y: y, w: w, h: h, opacity: opacity, pixels: toRgba(raw, w * h) };
        } else if (celType === 1) {
          const linkedFrame = view.getUint16(data, true);
          const linked = cels[linkedFrame] && cels[linkedFrame][layerIndex];
          if (linked) {
            cels[f][layerIndex] = Object.assign({}, linked, { x: x, y: y, opacity: opacity });
          }
        } else if (celType === 3) {
          warn('Tilemap layers are not supported: they are left empty.');
        }
      } else if (chunkType === CHUNK_PALETTE) {
        const first = view.getUint32(d + 4, true);
        const last = view.getUint32(d + 8, true);
        let p = d + 20;
        for (let i = first; i <= last; i++) {
          const entryFlags = view.getUint16(p, true);
          palette[i] = [bytes[p + 2], bytes[p + 3], bytes[p + 4], bytes[p + 5]];
          p += 6;
          if (entryFlags & 1) {
            p = readString(p).end;
          }
        }
      } else if (chunkType === CHUNK_OLD_PALETTE || chunkType === CHUNK_OLD_PALETTE_64) {
        // Only used when there is no new palette chunk.
        const packets = view.getUint16(d, true);
        let p = d + 2;
        let index = 0;
        const scale = chunkType === CHUNK_OLD_PALETTE_64 ? 255 / 63 : 1;
        for (let k = 0; k < packets; k++) {
          index += bytes[p];
          const count = bytes[p + 1] || 256;
          p += 2;
          for (let i = 0; i < count; i++) {
            if (!palette[index]) {
              palette[index] = [
                Math.round(bytes[p] * scale),
                Math.round(bytes[p + 1] * scale),
                Math.round(bytes[p + 2] * scale),
                255
              ];
            }
            index++;
            p += 3;
          }
        }
      }
      chunkOffset += chunkSize;
    }
    offset = frameStart + frameSize;
  }

  // Keep the image layers, from bottom to top. Groups are flattened: their
  // visibility and opacity apply to their layers.
  const layers = [];
  const parents = [];
  asepriteLayers.forEach(function (layer, index) {
    parents.length = layer.childLevel;
    const visible = (layer.flags & LAYER_VISIBLE) !== 0 && parents.every((p) => p.visible);
    let opacity = headerFlags & HEADER_LAYER_OPACITY_VALID ? layer.opacity / 255 : 1;
    if (headerFlags & HEADER_GROUP_OPACITY_VALID) {
      parents.forEach(function (p) {
        opacity *= p.opacity;
      });
    }
    if (layer.type === 1) {
      parents[layer.childLevel] = { visible: visible, opacity: layer.opacity / 255 };
      warn('Layer groups are not supported: their layers are kept, without the groups.');
      return;
    }
    if (layer.type === 2) {
      warn('Tilemap layers are not supported: they are left empty.');
    }
    if (layer.blendMode !== 0) {
      warn('Blend modes are not supported: layer "' + layer.name + '" is drawn in normal mode.');
    }
    if (!visible) {
      warn('Hidden layers are kept with an opacity of 0, such as "' + layer.name + '".');
      opacity = 0;
    }
    const frames = [];
    for (let f = 0; f < frameCount; f++) {
      const frame = new Uint8Array(width * height * 4);
      const cel = cels[f][index];
      if (cel) {
        for (let y = 0; y < cel.h; y++) {
          for (let x = 0; x < cel.w; x++) {
            const tx = cel.x + x;
            const ty = cel.y + y;
            if (tx < 0 || ty < 0 || tx >= width || ty >= height) {
              continue;
            }
            const from = (y * cel.w + x) * 4;
            const to = (ty * width + tx) * 4;
            frame[to] = cel.pixels[from];
            frame[to + 1] = cel.pixels[from + 1];
            frame[to + 2] = cel.pixels[from + 2];
            frame[to + 3] = Math.round((cel.pixels[from + 3] * cel.opacity) / 255);
          }
        }
      }
      frames.push(normalizeTransparent(frame));
    }
    // Aseprite stores the opacity on 0-255: 0.5 comes back as 128 / 255. Two
    // decimals, as typed in Piskel, give the original value back.
    layers.push({ name: layer.name, opacity: Math.round(opacity * 100) / 100, frames: frames });
  });

  if (layers.length === 0) {
    layers.push({
      name: 'Layer 1',
      opacity: 1,
      frames: Array.from({ length: frameCount }, () => new Uint8Array(width * height * 4))
    });
  }

  // Piskel has a single frame rate: use the most common frame duration.
  const counts = {};
  durations.forEach(function (d) {
    counts[d] = (counts[d] || 0) + 1;
  });
  const duration = Number(Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0]) || 100;
  if (Object.keys(counts).length > 1) {
    warn('Frames have different durations: all of them last ' + duration + 'ms.');
  }
  const fps = Math.max(1, Math.min(60, Math.round(1000 / duration)));

  return {
    sprite: {
      name: name || 'Sprite',
      description: '',
      width: width,
      height: height,
      fps: fps,
      hiddenFrames: [],
      layers: layers
    },
    warnings: warnings
  };
}

/** Write a sprite as an Aseprite file (RGBA), returning { bytes, warnings }. */
function writeAseprite(sprite) {
  const zlib = require('zlib');
  const Buffer = require('buffer').Buffer;
  const warnings = [];
  if (sprite.hiddenFrames && sprite.hiddenFrames.length > 0) {
    warnings.push('Aseprite has no frames hidden from the preview: they are kept as normal frames.');
  }
  const frameCount = sprite.layers[0].frames.length;
  const duration = Math.round(1000 / (sprite.fps > 0 ? sprite.fps : DEFAULT_FPS));

  const parts = [];
  const u8 = (v) => parts.push(Uint8Array.of(v & 0xff));
  const u16 = (v) => parts.push(Uint8Array.of(v & 0xff, (v >> 8) & 0xff));
  const i16 = (v) => u16(v < 0 ? v + 0x10000 : v);
  const u32 = (v) => parts.push(Uint8Array.of(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff));
  const zeros = (n) => parts.push(new Uint8Array(n));
  const str = function (text) {
    const encoded = new Uint8Array(Buffer.from(text, 'utf8'));
    u16(encoded.length);
    parts.push(encoded);
  };
  const measure = function (fn) {
    const start = parts.length;
    fn();
    return parts.slice(start);
  };
  const totalLength = (list) => list.reduce((sum, p) => sum + p.length, 0);
  const chunk = function (type, body) {
    const content = measure(body);
    return measure(function () {
      u32(totalLength(content) + 6);
      u16(type);
      content.forEach((p) => parts.push(p));
    }).concat([]);
  };

  // Build the frames first, the header needs the file size.
  const frames = [];
  for (let f = 0; f < frameCount; f++) {
    const chunks = [];
    if (f === 0) {
      chunks.push(
        chunk(CHUNK_COLOR_PROFILE, function () {
          u16(1); // sRGB
          u16(0);
          u32(0); // gamma
          zeros(8);
        })
      );
      // The colors of the sprite, as the palette of the Aseprite file.
      const colors = usedColors(sprite, 256);
      chunks.push(
        chunk(CHUNK_PALETTE, function () {
          u32(colors.length);
          u32(0);
          u32(colors.length - 1);
          zeros(8);
          colors.forEach(function (color) {
            u16(0); // no name
            color.forEach(u8);
          });
        })
      );
      sprite.layers.forEach(function (layer) {
        chunks.push(
          chunk(CHUNK_LAYER, function () {
            u16(LAYER_VISIBLE | LAYER_EDITABLE);
            u16(0); // normal layer
            u16(0); // child level
            u16(0);
            u16(0);
            u16(0); // normal blend mode
            u8(Math.round(layer.opacity * 255));
            zeros(3);
            str(layer.name);
          })
        );
      });
    }
    sprite.layers.forEach(function (layer, layerIndex) {
      const frame = layer.frames[f];
      // Only keep the bounds of the visible pixels, as Aseprite does.
      let minX = sprite.width;
      let minY = sprite.height;
      let maxX = -1;
      let maxY = -1;
      for (let y = 0; y < sprite.height; y++) {
        for (let x = 0; x < sprite.width; x++) {
          if (frame[(y * sprite.width + x) * 4 + 3] !== 0) {
            minX = Math.min(minX, x);
            minY = Math.min(minY, y);
            maxX = Math.max(maxX, x);
            maxY = Math.max(maxY, y);
          }
        }
      }
      if (maxX < 0) {
        return;
      }
      const w = maxX - minX + 1;
      const h = maxY - minY + 1;
      const cropped = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) {
        const start = ((minY + y) * sprite.width + minX) * 4;
        cropped.set(frame.subarray(start, start + w * 4), y * w * 4);
      }
      const compressed = new Uint8Array(zlib.deflateSync(cropped));
      chunks.push(
        chunk(CHUNK_CEL, function () {
          u16(layerIndex);
          i16(minX);
          i16(minY);
          u8(255);
          u16(2); // compressed image
          i16(0); // z-index
          zeros(5);
          u16(w);
          u16(h);
          parts.push(compressed);
        })
      );
    });
    const chunkParts = [].concat(...chunks);
    frames.push(
      measure(function () {
        u32(16 + totalLength(chunkParts));
        u16(ASE_FRAME_MAGIC);
        u16(Math.min(chunks.length, 0xffff));
        u16(duration);
        zeros(2);
        u32(chunks.length);
        chunkParts.forEach((p) => parts.push(p));
      })
    );
  }

  const frameParts = [].concat(...frames);
  const header = measure(function () {
    u32(128 + totalLength(frameParts));
    u16(ASE_MAGIC);
    u16(frameCount);
    u16(sprite.width);
    u16(sprite.height);
    u16(32); // RGBA
    u32(HEADER_LAYER_OPACITY_VALID);
    u16(duration); // deprecated speed
    u32(0);
    u32(0);
    u8(0); // transparent index
    zeros(3);
    u16(0); // number of colors
    u8(1); // pixel width
    u8(1); // pixel height
    i16(0); // grid x
    i16(0); // grid y
    u16(16); // grid width
    u16(16); // grid height
    zeros(84);
  });

  const all = header.concat(frameParts);
  const out = new Uint8Array(totalLength(all));
  let position = 0;
  all.forEach(function (p) {
    out.set(p, position);
    position += p.length;
  });
  return { bytes: out, warnings: warnings };
}

/** Up to `max` distinct visible colors of a sprite, as [r, g, b, a]. */
function usedColors(sprite, max) {
  const seen = new Set();
  const colors = [];
  for (const layer of sprite.layers) {
    for (const frame of layer.frames) {
      for (let i = 0; i < frame.length && colors.length < max; i += 4) {
        if (frame[i + 3] === 0) {
          continue;
        }
        const key = frame[i] | (frame[i + 1] << 8) | (frame[i + 2] << 16) | (frame[i + 3] * 0x1000000);
        if (!seen.has(key)) {
          seen.add(key);
          colors.push([frame[i], frame[i + 1], frame[i + 2], frame[i + 3]]);
        }
      }
    }
  }
  return colors.length > 0 ? colors : [[0, 0, 0, 255]];
}

/* ------------------------------------------------------------------------ */
/* Files                                                                     */
/* ------------------------------------------------------------------------ */

function extensionOf(filePath) {
  const match = /\.([^.\\/]+)$/.exec(filePath);
  return match ? match[1].toLowerCase() : '';
}

function isAseprite(filePath) {
  const extension = extensionOf(filePath);
  return extension === 'aseprite' || extension === 'ase';
}

/** Read a .piskel or Aseprite file as { sprite, warnings }. */
function readSpriteFile(filePath) {
  const fs = require('fs');
  const path = require('path');
  const name = path.basename(filePath).replace(/\.[^.]+$/, '');
  if (isAseprite(filePath)) {
    return readAseprite(fs.readFileSync(filePath), name);
  } else if (extensionOf(filePath) === 'piskel') {
    return { sprite: readPiskel(fs.readFileSync(filePath, 'utf8'), name), warnings: [] };
  }
  throw new Error('Not a .piskel or Aseprite file: ' + filePath);
}

/**
 * A path for a new file next to `filePath`, with another extension, that
 * doesn't replace an existing file: "hero.aseprite", or else
 * "hero (2).aseprite"...
 */
function availablePath(filePath, extension) {
  const fs = require('fs');
  const base = filePath.replace(/\.[^.\\/]+$/, '');
  let candidate = base + '.' + extension;
  for (let i = 2; fs.existsSync(candidate); i++) {
    candidate = base + ' (' + i + ').' + extension;
  }
  return candidate;
}

/**
 * Convert a .piskel file to Aseprite, or an Aseprite file to .piskel, next
 * to it. The original file is kept, and no existing file is replaced unless
 * `outputPath` is given. Returns { outputPath, warnings }.
 */
function convertFile(filePath, outputPath) {
  const fs = require('fs');
  const read = readSpriteFile(filePath);
  let warnings = read.warnings;
  if (isAseprite(filePath)) {
    outputPath = outputPath || availablePath(filePath, 'piskel');
    fs.writeFileSync(outputPath, writePiskel(read.sprite));
  } else {
    outputPath = outputPath || availablePath(filePath, 'aseprite');
    const written = writeAseprite(read.sprite);
    warnings = warnings.concat(written.warnings);
    fs.writeFileSync(outputPath, written.bytes);
  }
  return { outputPath: outputPath, warnings: warnings };
}

/* ------------------------------------------------------------------------ */
/* Export                                                                    */
/* ------------------------------------------------------------------------ */

/**
 * Pick layers by name or index (0 is the bottom layer), as listed in a
 * comma-separated string. Throws on an unknown layer.
 */
function selectLayers(sprite, spec) {
  if (!spec) {
    return sprite.layers.slice();
  }
  return spec.split(',').map(function (item) {
    const wanted = item.trim();
    let layer = sprite.layers.find((l) => l.name === wanted);
    if (!layer) {
      layer = sprite.layers.find((l) => l.name.toLowerCase() === wanted.toLowerCase());
    }
    if (!layer && /^\d+$/.test(wanted)) {
      layer = sprite.layers[Number(wanted)];
    }
    if (!layer) {
      throw new Error(
        'Unknown layer "' + wanted + '". Layers, from the bottom: ' +
          sprite.layers.map((l, i) => i + ': ' + l.name).join(', ')
      );
    }
    return layer;
  });
}

/** Pick frame indexes (0 is the first frame) from a list such as "0,2-4". */
function selectFrames(frameCount, spec) {
  if (!spec) {
    return Array.from({ length: frameCount }, (_, i) => i);
  }
  const frames = [];
  spec.split(',').forEach(function (item) {
    const range = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(item);
    if (!range) {
      throw new Error('Invalid frame list: ' + spec);
    }
    const from = Number(range[1]);
    const to = range[2] === undefined ? from : Number(range[2]);
    for (let i = from; i <= to; i++) {
      if (i >= frameCount) {
        throw new Error('Frame ' + i + ' does not exist: the sprite has ' + frameCount + ' frames, from 0.');
      }
      frames.push(i);
    }
  });
  return frames;
}

/**
 * Compose the given layers for a frame, bottom to top, with their opacity
 * (unless ignoreOpacity), as Piskel's exports do.
 */
function renderFrame(sprite, layers, frameIndex, ignoreOpacity) {
  const image = new Uint8Array(sprite.width * sprite.height * 4);
  // Keep the order of the sprite, whatever the order of the selection.
  sprite.layers
    .filter((layer) => layers.indexOf(layer) !== -1)
    .forEach(function (layer) {
      drawOver(image, layer.frames[frameIndex], ignoreOpacity ? 1 : layer.opacity);
    });
  return image;
}

/**
 * Render frames as PNG images.
 * options: layers, frames (selection strings), scale, columns, split (one
 * image per frame), splitLayers (one image per layer), ignoreOpacity.
 * Returns [{ suffix, png }]: the suffix to add to the output file name.
 */
function exportPngs(sprite, options) {
  options = options || {};
  const scale = options.scale || 1;
  const layers = selectLayers(sprite, options.layers);
  const frames = selectFrames(sprite.layers[0].frames.length, options.frames);
  const groups = options.splitLayers
    ? layers.map((layer) => ({ suffix: '_' + safeName(layer.name), layers: [layer] }))
    : [{ suffix: '', layers: layers }];

  const results = [];
  groups.forEach(function (group) {
    const rendered = frames.map((f) => renderFrame(sprite, group.layers, f, options.ignoreOpacity));
    if (options.split) {
      const digits = String(Math.max(...frames)).length;
      rendered.forEach(function (image, i) {
        const scaled = scaleImage(image, sprite.width, sprite.height, scale);
        results.push({
          suffix: group.suffix + '_' + String(frames[i]).padStart(digits, '0'),
          png: encodePng(sprite.width * scale, sprite.height * scale, scaled)
        });
      });
    } else {
      const columns = Math.max(1, Math.min(options.columns || rendered.length, rendered.length));
      const rows = Math.ceil(rendered.length / columns);
      const sheetWidth = sprite.width * columns;
      const sheet = new Uint8Array(sheetWidth * sprite.height * rows * 4);
      rendered.forEach(function (image, i) {
        blit(sheet, sheetWidth, image, sprite.width, sprite.height, (i % columns) * sprite.width, Math.floor(i / columns) * sprite.height);
      });
      const scaled = scaleImage(sheet, sheetWidth, sprite.height * rows, scale);
      results.push({
        suffix: group.suffix,
        png: encodePng(sheetWidth * scale, sprite.height * rows * scale, scaled)
      });
    }
  });
  return results;
}

function safeName(name) {
  return name.replace(/[\\/:*?"<>|]/g, '_');
}

module.exports = {
  encodePng: encodePng,
  decodePng: decodePng,
  readPiskel: readPiskel,
  writePiskel: writePiskel,
  readAseprite: readAseprite,
  writeAseprite: writeAseprite,
  readSpriteFile: readSpriteFile,
  convertFile: convertFile,
  availablePath: availablePath,
  isAseprite: isAseprite,
  selectLayers: selectLayers,
  selectFrames: selectFrames,
  renderFrame: renderFrame,
  exportPngs: exportPngs
};
