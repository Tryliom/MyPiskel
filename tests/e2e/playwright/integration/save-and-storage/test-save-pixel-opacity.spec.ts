import test, { expect } from "@playwright/test";
import {
  assertColorRows,
  clickTool,
  colorToInt,
  downloadPiskelFile,
  drawAtPixel,
  getPixelColor,
  gridFromColorRows,
  importPiskelFile,
  openEditor,
  openEditorInNewPage,
  setPiskelFromGrid,
  setPrimaryColor,
  undo,
} from "../../testutils";

/** An empty 10x10 sprite */
const EMPTY = [
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
];

/** A blue pixel: the grid letters ignore the opacity */
const BLUE_PIXEL = [
  'B.........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
  '..........',
];

// rgba(0, 0, 255, 0.5) is stored with an opacity of 128 out of 255.
const HALF_BLUE_PIXEL = colorToInt('#0000FF', 128);

test.describe('Opacity of the pixels in a save', () => {

  test('a .piskel file should keep partially transparent pixels', { tag: ['@save-and-storage.saved-content', '@save-and-storage.piskel-file'] }, async ({ page }) => {
    // Draw a half transparent blue pixel, and save the sprite to a file.
    await openEditor(page);
    await setPiskelFromGrid(page, gridFromColorRows(EMPTY));
    await clickTool(page, 'tool-pen');
    await setPrimaryColor(page, 'rgba(0, 0, 255, 0.5)');
    await drawAtPixel(page, 0, 0);
    expect(await getPixelColor(page, 0, 0)).toBe(HALF_BLUE_PIXEL);
    const piskelPath = await downloadPiskelFile(page);

    // Open the file in a new session: the pixel keeps its opacity.
    const newSession = await openEditorInNewPage(page);
    await importPiskelFile(newSession, piskelPath);
    await assertColorRows(newSession, BLUE_PIXEL);
    expect(await getPixelColor(newSession, 0, 0)).toBe(HALF_BLUE_PIXEL);

    // Draw and undo: the sprite is restored from the history, with the opacity.
    await clickTool(newSession, 'tool-pen');
    await setPrimaryColor(newSession, '#FF0000');
    await drawAtPixel(newSession, 1, 1);
    await undo(newSession);
    await assertColorRows(newSession, BLUE_PIXEL);
    expect(await getPixelColor(newSession, 0, 0)).toBe(HALF_BLUE_PIXEL);
  });
});
