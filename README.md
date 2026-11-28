Piskel 
======

## MyPiskel: changes from the original Piskel

MyPiskel is a fork of [Piskel](https://github.com/piskelapp/piskel) with the
following changes.

### Partially transparent pixels

- The primary and secondary color pickers have an opacity slider, and accept
  colors typed as `rgba(r, g, b, a)`.
- Drawing with a partially transparent color replaces the pixels with that
  color, instead of blending it over them. Lighten and darken keep the opacity
  of the pixels.
- Partially transparent pixels show the layers below through them, on the
  canvas, in the preview and in exports. Merging a layer down composes them
  over the layer below.
- The "Current colors" palette lists partially transparent colors with their
  opacity, over a checkerboard.
- `.piskel` files, browser saves, backups and undo keep the opacity of each
  pixel. The file format is unchanged: files from the original Piskel open
  as before, and MyPiskel files open in the original Piskel, where partially
  transparent pixels become either opaque or transparent.
- GIF has no partial transparency: such pixels are blended with white.

### Desktop application

- The desktop application is named MyPiskel (`MyPiskel.exe`), with the Piskel
  icon, and keeps its data apart from the original Piskel.
- Double-clicking a `.piskel` file opens it in a new MyPiskel window, whether
  MyPiskel is running or not, and `ctrl+S` saves back to it. The application
  quits when its last window is closed.
- On Windows, MyPiskel associates `.piskel` files with itself for the current
  user when it starts, unless another program already opens them. The macOS
  build declares `.piskel` files too.
- What the application does when it starts and opens files is logged in
  `piskel-desktop.log`, in the system's temporary folder.

### Aseprite conversion

- On Windows, right-clicking a `.piskel` file shows "Convert to Aseprite
  (MyPiskel)", and right-clicking an `.aseprite` or `.ase` file shows "Convert
  to .piskel (MyPiskel)" (under "Show more options" on Windows 11, or
  directly with shift+right-click). The new file is created next to the
  original, which is kept; an existing file is never replaced
  (`name (2).aseprite`). Several selected files are converted together, with
  a single notification. The menus are registered when MyPiskel starts; they
  run a small Windows Script Host script (`convert.js`, in MyPiskel's data
  folder) that queues the files for MyPiskel.
- Layers, their opacity, frames, the frame rate and partially transparent
  pixels are kept both ways. Aseprite features that Piskel lacks are
  approximated, with a warning: layer groups are flattened, hidden layers get
  an opacity of 0, blend modes become normal, tilemap layers are left empty
  and frames with different durations get the most common one.

### Command line

`node bin/mypiskel.js` (or `npm run mypiskel --`) converts and exports sprites
without the application, from `.piskel`, `.aseprite` and `.ase` files:

```
node bin/mypiskel.js info hero.aseprite
node bin/mypiskel.js convert hero.piskel [-o out.aseprite]
node bin/mypiskel.js export hero.piskel [-o out.png] [--layers body,2]
    [--frames 0,2-4] [--split] [--split-layers] [--columns 4] [--scale 4]
    [--ignore-opacity]
```

- `export` writes a PNG spritesheet of the frames, side by side, or one PNG per
  frame with `--split`, and one per layer with `--split-layers`.
- `--layers` keeps only some layers, by name or by index from the bottom
  (`0` is the bottom layer). The selected layers are composed with their
  opacity, unless `--ignore-opacity`.
- `npm run unit-tests:convert` tests the converter.

### Fixes

- The "Create a new sprite" button of the desktop header shows its `+` again.

### Development

- A `.gitattributes` file keeps LF line endings on every platform, as Biome
  expects.

[![E2E Tests](https://github.com/piskelapp/piskel/actions/workflows/ci.yml/badge.svg?branch=master)](https://github.com/piskelapp/piskel/actions/workflows/ci.yml)

Piskel is an easy-to-use sprite editor. It can be used to create game sprites, animations, pixel-art...
It is the editor used in **[piskelapp.com](https://www.piskelapp.com)**.

<img
  src="https://screenletstore.appspot.com/img/95aaa0f0-37a4-11e7-a652-7b8128ce3e3b.png"
  title="Piskel editor screenshot"
  width="500">

## About Piskel

### Built with

The Piskel editor is purely built in **JavaScript, HTML and CSS**.

We also use the following **libraries** :
* [spectrum](https://github.com/bgrins/spectrum) : awesome standalone colorpicker
* [gifjs](https://jnordberg.github.io/gif.js/) : generate animated GIFs in javascript, using webworkers
* [supergif](https://github.com/buzzfeed/libgif-js) : modified version of SuperGif to parse and import GIFs
* [jszip](https://github.com/Stuk/jszip) : create, read and edit .zip files with Javascript
* [canvas-toBlob](https://github.com/eligrey/canvas-toBlob.js/) : shim for canvas toBlob
* [jquery](https://jquery.com/) : used sporadically in the application
* [bootstrap-tooltip](https://getbootstrap.com/javascript/#tooltips) : nice tooltips
* [playwright](https://playwright.dev/): End to end testing, and [visual tests](tests/e2e/playwright/visual/README.md)

As well as some **icons** from the [Noun Project](https://thenounproject.com/) :
* Folder by Simple Icons from The Noun Project
* (and probably one or two others)

### Browser Support

Piskel supports the following browsers:
* **Chrome** (latest)
* **Firefox** (latest)
* **Edge** (latest)
* **Brave** (latest) but **only if canvas fingerprinting is disabled** ([more info](https://github.com/piskelapp/piskel/wiki/About-canvas%E2%80%90based-browser-fingerprinting-and-Brave-browser))

### Mobile/Tablets

There is no support for mobile.

### Offline builds

Offline builds are available. More details in the [dedicated wiki page](https://github.com/piskelapp/piskel/wiki/Desktop-applications).

## Contributing ?

### Reporting an issue

Found a problem when using the application, want to request a feature, [open an issue](https://github.com/piskelapp/piskel/issues).

How each feature is expected to behave is described in the [feature specs](docs/specs/README.md).
 
### About PR contributions

#### PR Contributions we accept
- Small, straightforward fixes (documentation updates, typos, incorrect strings, minor bugs): only a few words or lines.

#### PR Contributions we are unlikely to merge/review
- Large or complex bug fixes that are spread across multiple areas of the codebase
- Major refactors that require significant testing, validation, or architectural discussion
- Pull requests that modify the user experience or introduce new features

You are still welcome to open a PR, but please note that complex or UX-impacting changes are unlikely to be reviewed or merged due to limited time and resources.

### Setting up Development environment
Have a look at the [wiki](https://github.com/piskelapp/piskel/wiki) to set up the development environment.



## License

Copyright 2017 Julian Descottes

Licensed under the Apache License, Version 2.0 (the "License");
you may not use this file except in compliance with the License.
You may obtain a copy of the License at

    http://www.apache.org/licenses/LICENSE-2.0

Unless required by applicable law or agreed to in writing, software
distributed under the License is distributed on an "AS IS" BASIS,
WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
See the License for the specific language governing permissions and
limitations under the License.

