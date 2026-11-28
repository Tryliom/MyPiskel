/**
 * Tests of the .piskel / Aseprite converter: node --test bin/lib
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const converter = require('./piskel-convert');

const RED = [255, 0, 0, 255];
const HALF_BLUE = [0, 0, 255, 128];
const NONE = [0, 0, 0, 0];

/** A 2x1 frame from two pixels. */
const frame = (left, right) => Uint8Array.from(left.concat(right));

/** A 2x1 sprite with two layers and two frames. */
const makeSprite = () => ({
  name: 'test',
  description: '',
  width: 2,
  height: 1,
  fps: 10,
  hiddenFrames: [],
  layers: [
    { name: 'bottom', opacity: 1, frames: [frame(RED, NONE), frame(NONE, RED)] },
    { name: 'top', opacity: 0.5, frames: [frame(HALF_BLUE, HALF_BLUE), frame(NONE, NONE)] }
  ]
});

const pixels = (sprite) => sprite.layers.map((l) => l.frames.map((f) => Array.from(f)));

test('PNG images are encoded and decoded losslessly', () => {
  const rgba = Uint8Array.from([255, 0, 0, 255, 0, 0, 255, 128, 1, 2, 3, 4, 0, 0, 0, 0]);
  const image = converter.decodePng(converter.encodePng(2, 2, rgba));
  assert.deepStrictEqual([image.width, image.height], [2, 2]);
  assert.deepStrictEqual(Array.from(image.data), Array.from(rgba));
});

test('a .piskel file keeps layers, opacity and partially transparent pixels', () => {
  const sprite = makeSprite();
  const read = converter.readPiskel(converter.writePiskel(sprite));
  assert.deepStrictEqual(pixels(read), pixels(sprite));
  assert.deepStrictEqual(read.layers.map((l) => [l.name, l.opacity]), [['bottom', 1], ['top', 0.5]]);
  assert.strictEqual(read.fps, 10);
});

test('a sprite goes through Aseprite and back unchanged', () => {
  const sprite = makeSprite();
  const written = converter.writeAseprite(sprite);
  const read = converter.readAseprite(written.bytes, 'test');
  assert.deepStrictEqual(read.warnings, []);
  assert.deepStrictEqual(pixels(read.sprite), pixels(sprite));
  assert.deepStrictEqual(read.sprite.layers.map((l) => [l.name, l.opacity]), [['bottom', 1], ['top', 0.5]]);
  assert.strictEqual(read.sprite.fps, 10);
});

test('indexed Aseprite files use their palette and transparent index', () => {
  // Written by hand, following the file format specification.
  const string = (s) => Buffer.concat([u16(s.length), Buffer.from(s)]);
  const u16 = (v) => Buffer.from([v & 0xff, v >> 8]);
  const u32 = (v) => Buffer.from([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, v >>> 24]);
  const chunk = (type, data) => Buffer.concat([u32(data.length + 6), u16(type), data]);
  const palette = chunk(0x2019, Buffer.concat([
    u32(2), u32(0), u32(1), Buffer.alloc(8),
    Buffer.from([0, 0, 0, 0, 0, 255]), // 0: black, the transparent index
    Buffer.from([0, 0, 255, 0, 0, 255]) // 1: red
  ]));
  const layer = chunk(0x2004, Buffer.concat([
    u16(3), u16(0), u16(0), u16(0), u16(0), u16(0), Buffer.from([255, 0, 0, 0]), string('pixels')
  ]));
  const cel = chunk(0x2005, Buffer.concat([
    u16(0), u16(0), u16(0), Buffer.from([255]), u16(2), u16(0), Buffer.alloc(5),
    u16(2), u16(1), zlib.deflateSync(Buffer.from([1, 0]))
  ]));
  const chunks = Buffer.concat([palette, layer, cel]);
  const frameData = Buffer.concat([u32(16 + chunks.length), u16(0xf1fa), u16(3), u16(100), u16(0), u32(3), chunks]);
  const header = Buffer.alloc(128);
  header.writeUInt32LE(128 + frameData.length, 0);
  header.writeUInt16LE(0xa5e0, 4);
  header.writeUInt16LE(1, 6);
  header.writeUInt16LE(2, 8);
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(8, 12);
  header.writeUInt32LE(1, 14);

  const read = converter.readAseprite(Buffer.concat([header, frameData]), 'indexed');
  assert.deepStrictEqual(pixels(read.sprite), [[RED.concat(NONE)]]);
  assert.strictEqual(read.sprite.fps, 10);
});

test('converting keeps the original file and never replaces another one', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mypiskel-'));
  const piskel = path.join(dir, 'hero.piskel');
  fs.writeFileSync(piskel, converter.writePiskel(makeSprite()));

  const first = converter.convertFile(piskel);
  const second = converter.convertFile(piskel);
  assert.strictEqual(path.basename(first.outputPath), 'hero.aseprite');
  assert.strictEqual(path.basename(second.outputPath), 'hero (2).aseprite');
  assert.ok(fs.existsSync(piskel));

  const back = converter.convertFile(first.outputPath);
  assert.strictEqual(path.basename(back.outputPath), 'hero (2).piskel');
  assert.deepStrictEqual(pixels(converter.readSpriteFile(back.outputPath).sprite), pixels(makeSprite()));
});

test('exports compose the selected layers with their opacity', () => {
  const sprite = makeSprite();
  // Half blue at half opacity (alpha 64) over red: an opaque purple.
  const composed = converter.renderFrame(sprite, sprite.layers, 0);
  assert.deepStrictEqual(Array.from(composed.subarray(0, 4)), [191, 0, 64, 255]);

  const top = converter.selectLayers(sprite, 'top');
  assert.deepStrictEqual(Array.from(converter.renderFrame(sprite, top, 0).subarray(0, 4)), [0, 0, 255, 64]);
  assert.deepStrictEqual(converter.selectLayers(sprite, '0').map((l) => l.name), ['bottom']);
  assert.throws(() => converter.selectLayers(sprite, 'missing'), /Unknown layer "missing"/);
  assert.deepStrictEqual(converter.selectFrames(5, '0,2-4'), [0, 2, 3, 4]);

  const sheets = converter.exportPngs(sprite, { split: true, scale: 2, layers: 'bottom' });
  assert.deepStrictEqual(sheets.map((s) => s.suffix), ['_0', '_1']);
  const image = converter.decodePng(sheets[1].png);
  assert.deepStrictEqual([image.width, image.height], [4, 2]);
});
