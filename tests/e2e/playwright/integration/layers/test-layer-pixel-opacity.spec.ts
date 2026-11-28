import test, { expect, Page } from "@playwright/test";
import {
  assertColorRows,
  assertCurrentLayer,
  clickTool,
  colorToInt,
  drawAtPixel,
  getAddLayerButton,
  getCurrentPiskelLayerCount,
  getLayersBelowColorOnCanvas,
  getMergeLayerButton,
  getPixelColor,
  gridFromColorRows,
  openEditor,
  setPiskelFromGrid,
  setPrimaryColor,
} from "../../testutils";

/** A 10x10 sprite with a red pixel */
const RED_PIXEL = [
  'R.........',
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

/** The same pixel in blue: the grid letters ignore the opacity */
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

// Half transparent blue (opacity 128 out of 255) over opaque red gives an
// opaque purple: red 255 * 127/255 = 127, blue 255 * 128/255 = 128.
const PURPLE = colorToInt('#7F0080');

/** Draw a half transparent blue pixel over a red one, in a new top layer */
const drawHalfBlueOverRedInTopLayer = async (page: Page) => {
  await openEditor(page);
  await setPiskelFromGrid(page, gridFromColorRows(RED_PIXEL));
  await assertColorRows(page, RED_PIXEL);

  await getAddLayerButton(page).click();
  await assertCurrentLayer(page, 1);
  await clickTool(page, 'tool-pen');
  await setPrimaryColor(page, 'rgba(0, 0, 255, 0.5)');
  await drawAtPixel(page, 0, 0);
  await assertColorRows(page, BLUE_PIXEL, { layerIndex: 1 });
  expect(await getPixelColor(page, 0, 0, 1)).toBe(colorToInt('#0000FF', 128));
};

test.describe('Partially transparent pixels in layers', () => {

  test('merging down should compose them over the layer below', { tag: ['@layers.pixel-opacity'] }, async ({ page }) => {
    await drawHalfBlueOverRedInTopLayer(page);

    // Merge the top layer down: the pixel is the blue over the red.
    await getMergeLayerButton(page).click();
    expect(await getCurrentPiskelLayerCount(page)).toBe(1);
    expect(await getPixelColor(page, 0, 0)).toBe(PURPLE);
  });

  test('the canvas should show the layers below through them', { tag: ['@layers.pixel-opacity'] }, async ({ page }) => {
    await drawHalfBlueOverRedInTopLayer(page);

    // Add a third layer: the two layers below it show as purple.
    await getAddLayerButton(page).click();
    await assertCurrentLayer(page, 2);
    await expect
      .poll(() => getLayersBelowColorOnCanvas(page, 0, 0))
      .toEqual([127, 0, 128, 255]);
  });
});
