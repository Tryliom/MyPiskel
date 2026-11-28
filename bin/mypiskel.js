#!/usr/bin/env node

/**
 * MyPiskel command line tool: convert between .piskel and Aseprite files,
 * and export sprites as PNG images.
 *
 *   node bin/mypiskel.js help
 */

const fs = require('fs');
const path = require('path');
const converter = require('./lib/piskel-convert');

const USAGE = `Usage: node bin/mypiskel.js <command> <file> [options]

Commands:
  convert <file>    Convert a .piskel file to Aseprite, or an Aseprite file
                    (.aseprite, .ase) to .piskel, next to it. The original file
                    is kept, and an existing file is never replaced: the new
                    file is named "<name> (2).<ext>" if needed.
                    -o, --out <path>   Write the converted file here instead
                                       (replaces it if it exists).

  export <file>     Export a .piskel or Aseprite file as PNG images.
                    -o, --out <path>   Output PNG file (default: <name>.png
                                       next to the sprite). With --split or
                                       --split-layers, suffixes are added:
                                       <name>_<layer>_<frame>.png
                    --layers <list>    Only these layers, by name or index,
                                       comma-separated. Index 0 is the bottom
                                       layer, as listed by "info".
                    --frames <list>    Only these frames, from 0, such as
                                       "0,2-4".
                    --split            One image per frame, instead of a
                                       spritesheet.
                    --split-layers     One image (or spritesheet) per layer.
                    --columns <n>      Columns of the spritesheet (default: all
                                       the frames on one row).
                    --scale <n>        Repeat each pixel n times (default 1).
                    --ignore-opacity   Draw the layers fully opaque, ignoring
                                       their opacity.

  info <file>       List the size, frames and layers of a sprite.

Examples:
  node bin/mypiskel.js convert hero.piskel
  node bin/mypiskel.js export hero.aseprite --layers "body,head" --scale 4
  node bin/mypiskel.js export hero.piskel --layers 0,2 --split -o out/hero.png
`;

/** Parse the arguments: { command, file, options }. */
function parseArguments(argv) {
  const positional = [];
  const options = {};
  const withValue = {
    '-o': 'out',
    '--out': 'out',
    '--layers': 'layers',
    '--frames': 'frames',
    '--columns': 'columns',
    '--scale': 'scale'
  };
  const flags = {
    '--split': 'split',
    '--split-layers': 'splitLayers',
    '--ignore-opacity': 'ignoreOpacity'
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const equals = arg.indexOf('=');
    const key = arg.startsWith('--') && equals !== -1 ? arg.slice(0, equals) : arg;
    if (withValue[key]) {
      const value = equals !== -1 && key !== arg ? arg.slice(equals + 1) : argv[++i];
      if (value === undefined) {
        throw new Error('Missing value for ' + key);
      }
      options[withValue[key]] = value;
    } else if (flags[arg]) {
      options[flags[arg]] = true;
    } else if (arg.startsWith('-') && arg !== '-') {
      throw new Error('Unknown option: ' + arg);
    } else {
      positional.push(arg);
    }
  }
  for (const numeric of ['columns', 'scale']) {
    if (options[numeric] !== undefined) {
      const value = Number(options[numeric]);
      if (!Number.isInteger(value) || value < 1) {
        throw new Error('--' + numeric + ' must be a whole number above 0');
      }
      options[numeric] = value;
    }
  }
  return { command: positional[0], file: positional[1], options: options };
}

function printWarnings(warnings) {
  warnings.forEach(function (warning) {
    console.warn('Warning: ' + warning);
  });
}

function convert(file, options) {
  const result = converter.convertFile(file, options.out);
  printWarnings(result.warnings);
  console.log('Created ' + result.outputPath);
}

function exportImages(file, options) {
  const read = converter.readSpriteFile(file);
  printWarnings(read.warnings);
  const out = options.out || file.replace(/\.[^.\\/]+$/, '') + '.png';
  const base = out.replace(/\.png$/i, '');
  fs.mkdirSync(path.dirname(path.resolve(out)), { recursive: true });
  const images = converter.exportPngs(read.sprite, options);
  images.forEach(function (image) {
    const target = image.suffix ? base + image.suffix + '.png' : out;
    fs.writeFileSync(target, image.png);
    console.log('Created ' + target);
  });
}

function info(file) {
  const read = converter.readSpriteFile(file);
  printWarnings(read.warnings);
  const sprite = read.sprite;
  console.log(sprite.name + ': ' + sprite.width + 'x' + sprite.height + ', ' +
    sprite.layers[0].frames.length + ' frames, ' + sprite.fps + ' FPS');
  console.log('Layers, from the bottom:');
  sprite.layers.forEach(function (layer, index) {
    const opacity = layer.opacity === 1 ? '' : ' (opacity ' + layer.opacity + ')';
    console.log('  ' + index + ': ' + layer.name + opacity);
  });
}

function main() {
  let parsed;
  try {
    parsed = parseArguments(process.argv.slice(2));
  } catch (e) {
    console.error(e.message + '\n\n' + USAGE);
    process.exit(2);
  }
  const { command, file, options } = parsed;
  if (!command || command === 'help' || command === '--help' || command === '-h') {
    console.log(USAGE);
    return;
  }
  if (!file) {
    console.error('Missing file\n\n' + USAGE);
    process.exit(2);
  }
  try {
    if (command === 'convert') {
      convert(file, options);
    } else if (command === 'export') {
      exportImages(file, options);
    } else if (command === 'info') {
      info(file);
    } else {
      console.error('Unknown command: ' + command + '\n\n' + USAGE);
      process.exit(2);
    }
  } catch (e) {
    console.error('Error: ' + e.message);
    process.exit(1);
  }
}

main();
