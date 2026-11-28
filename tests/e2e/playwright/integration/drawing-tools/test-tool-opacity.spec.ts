import test, { expect } from "@playwright/test";
import {
  assertColorRows,
  clickTool,
  colorToInt,
  dragBetweenPixels,
  dragThroughPixels,
  drawAtPixel,
  getCurrentLayerColorOnCanvas,
  getPixelColor,
  gridFromColorRows,
  openEditor,
  pressMouseAtPixel,
  setPiskelFromGrid,
  setPrimaryColor,
  undo,
} from "../../testutils";

/** A 10x10 sprite with a row of three red pixels */
const RED_ROW = [
  'RRR.......',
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

/** The same row, drawn over in blue: the grid letters ignore the opacity */
const BLUE_ROW = [
  'BBB.......',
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
const HALF_BLUE = 'rgba(0, 0, 255, 0.5)';
const HALF_BLUE_PIXEL = colorToInt('#0000FF', 128);

test.describe('Drawing with a partially transparent color', () => {

  test('the pen should replace the pixels, not blend over them', { tag: ['@drawing-tools.partial-opacity'] }, async ({ page }) => {
    await openEditor(page);
    await setPiskelFromGrid(page, gridFromColorRows(RED_ROW));
    await assertColorRows(page, RED_ROW);

    // Draw over the red pixels with half transparent blue, going back over the
    // first pixels in the same stroke.
    await clickTool(page, 'tool-pen');
    await setPrimaryColor(page, HALF_BLUE);
    await dragThroughPixels(page, [[0, 0], [2, 0], [0, 0]]);

    // Each pixel is exactly the half transparent blue: no trace of red, and
    // going over a pixel twice doesn't make it more opaque.
    await assertColorRows(page, BLUE_ROW);
    for (const col of [0, 1, 2]) {
      expect(await getPixelColor(page, col, 0)).toBe(HALF_BLUE_PIXEL);
    }

    // The stroke is a single undo step, which brings the red pixels back.
    await undo(page);
    await assertColorRows(page, RED_ROW);
    expect(await getPixelColor(page, 1, 0)).toBe(colorToInt('#FF0000'));
  });

  test('the pen should show the replaced pixels while drawing', { tag: ['@drawing-tools.partial-opacity'] }, async ({ page }) => {
    await openEditor(page);
    await setPiskelFromGrid(page, gridFromColorRows(RED_ROW));
    await assertColorRows(page, RED_ROW);

    // Start drawing over a red pixel with half transparent blue, and keep the
    // mouse button pressed.
    await clickTool(page, 'tool-pen');
    await setPrimaryColor(page, HALF_BLUE);
    await pressMouseAtPixel(page, 0, 0);

    // The canvas already shows the half transparent blue alone, with no red
    // under it.
    await expect
      .poll(() => getCurrentLayerColorOnCanvas(page, 0, 0))
      .toEqual([0, 0, 255, 128]);
    await page.mouse.up();
    expect(await getPixelColor(page, 0, 0)).toBe(HALF_BLUE_PIXEL);
  });

  test('shapes should replace the pixels, not blend over them', { tag: ['@drawing-tools.partial-opacity'] }, async ({ page }) => {
    await openEditor(page);
    await setPiskelFromGrid(page, gridFromColorRows(RED_ROW));
    await assertColorRows(page, RED_ROW);

    // Draw a line over the red pixels with half transparent blue.
    await clickTool(page, 'tool-stroke');
    await setPrimaryColor(page, HALF_BLUE);
    await dragBetweenPixels(page, 0, 0, 2, 0);

    await assertColorRows(page, BLUE_ROW);
    for (const col of [0, 1, 2]) {
      expect(await getPixelColor(page, col, 0)).toBe(HALF_BLUE_PIXEL);
    }
  });

  test('lighten should keep the opacity of the pixels', { tag: ['@drawing-tools.partial-opacity', '@drawing-tools.lighten'] }, async ({ page }) => {
    await openEditor(page);
    await setPiskelFromGrid(page, gridFromColorRows([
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
    ]));

    // Draw a half transparent red pixel.
    await clickTool(page, 'tool-pen');
    await setPrimaryColor(page, 'rgba(255, 0, 0, 0.5)');
    await drawAtPixel(page, 0, 0);
    expect(await getPixelColor(page, 0, 0)).toBe(colorToInt('#FF0000', 128));

    // Lighten it: red goes from 50% to 53% of lightness, rgb(255, 15, 15), and
    // stays half transparent.
    await clickTool(page, 'tool-lighten');
    await drawAtPixel(page, 0, 0);
    expect(await getPixelColor(page, 0, 0)).toBe(colorToInt('#FF0F0F', 128));
  });
});
