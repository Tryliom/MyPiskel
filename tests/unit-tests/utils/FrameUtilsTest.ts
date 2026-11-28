import { Constants } from "@/Constants";
import { Frame } from "@/model/Frame";
import { FrameUtils } from "@/utils/FrameUtils";
import { colorToInt } from "@/utils/core";
import { frameEqualsGrid, mock, toFrameGrid } from "../testutils/TestUtils";
import { describe, expect, it } from "vitest";

describe("FrameUtils suite", function () {
  const black = "#000000";
  const red = "#ff0000";
  const transparent = Constants.TRANSPARENT_COLOR;

  // shortcuts

  it("merges 2 frames", function () {
    const B = black,
      R = red,
      T = transparent;
    const frame1 = Frame.fromPixelGrid([
      [B, T],
      [T, B]
    ]);

    const frame2 = Frame.fromPixelGrid([
      [T, R],
      [R, T]
    ]);

    const mergedFrame = FrameUtils.merge([frame1, frame2]);
    frameEqualsGrid(mergedFrame, [
      [B, R],
      [R, B]
    ]);
  });

  it("composes partially transparent pixels when merging frames", function () {
    const R = red,
      T = transparent,
      // Half transparent blue, alpha 0.5 * 255 rounded to 128.
      H = "rgba(0, 0, 255, 0.5)";
    const frame1 = Frame.fromPixelGrid(
      toFrameGrid([
        [R, T],
        [R, T]
      ])
    );

    const frame2 = Frame.fromPixelGrid(
      toFrameGrid([
        [H, H],
        [T, T]
      ])
    );

    // Over red, the half blue gives an opaque purple. Over nothing, it stays
    // half transparent.
    const mergedFrame = FrameUtils.merge([frame1, frame2]);
    frameEqualsGrid(mergedFrame, [
      ["#7f0080", H],
      [R, T]
    ]);
  });

  it("keeps the opacity of the pixels of a chunk if asked", function () {
    // A 2x1 image: a half transparent blue pixel, and a transparent one.
    const canvas = document.createElement("canvas");
    canvas.width = 2;
    canvas.height = 1;
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("No 2d context");
    }
    context.fillStyle = "rgba(0, 0, 255, 0.5)";
    context.fillRect(0, 0, 1, 1);

    const kept = FrameUtils.createFramesFromChunk(canvas, [[0]], true);
    expect(kept[0].frame.getPixel(0, 0)).toBe(colorToInt("rgba(0,0,255,0.5)"));
    expect(kept[0].frame.getPixel(1, 0)).toBe(0);

    // By default, the opacity is rounded to opaque or transparent.
    const rounded = FrameUtils.createFramesFromChunk(canvas, [[0]]);
    expect(rounded[0].frame.getPixel(0, 0)).toBe(colorToInt("#0000ff"));
  });

  it("returns same frame when merging single frame", function () {
    const B = black,
      T = transparent;
    const frame1 = Frame.fromPixelGrid(
      toFrameGrid([
        [B, T],
        [B, T]
      ])
    );

    const mergedFrame = FrameUtils.merge([frame1]);
    frameEqualsGrid(mergedFrame, [
      [B, T],
      [B, T]
    ]);
  });

  const checkPixelsColor = function (
    frame: Frame,
    pixels: number[][],
    color: string
  ) {
    pixels.forEach(function (pixel: number[]) {
      const pixelColor = frame.getPixel(pixel[0], pixel[1]);
      expect(pixelColor).toBe(color);
    });
  };

  it("converts an image to a frame", function () {
    const B = black,
      T = transparent;
    const frame1 = Frame.fromPixelGrid([
      [B, T],
      [T, B]
    ]);

    const image = FrameUtils.toImage(frame1);
    expect(image.width).toBe(2);
    expect(image.height).toBe(2);

    const biggerImage = FrameUtils.toImage(frame1, 3);
    expect(biggerImage.width).toBe(6);
    expect(biggerImage.height).toBe(6);

    const biggerFrame = FrameUtils.createFromImage(biggerImage);

    frameEqualsGrid(biggerFrame, [
      [B, B, B, T, T, T],
      [B, B, B, T, T, T],
      [B, B, B, T, T, T],
      [T, T, T, B, B, B],
      [T, T, T, B, B, B],
      [T, T, T, B, B, B]
    ]);
  });

  it("[LayerUtils] creates frames from a simple spritesheet", function () {
    const B = black,
      R = red;

    // original image in 4x2
    const frame = Frame.fromPixelGrid(
      toFrameGrid([
        [B, R, B, R],
        [R, B, B, R]
      ])
    );

    const spritesheet = FrameUtils.toImage(frame);

    // split the spritesheet by 4
    const frames = FrameUtils.createFramesFromSpritesheet(spritesheet, 4);

    // expect 4 frames of 1x2
    expect(frames.length).toBe(4);

    // verify frame content
    frameEqualsGrid(frames[0], [[B], [R]]);
    frameEqualsGrid(frames[1], [[R], [B]]);
    frameEqualsGrid(frames[2], [[B], [B]]);
    frameEqualsGrid(frames[3], [[R], [R]]);
  });

  it("supports null values in frame array", function () {
    const B = black,
      T = transparent;
    const frame = Frame.fromPixelGrid([
      [B, mock<string>(null)],
      [mock<string>(null), B]
    ]);

    const image = FrameUtils.toImage(frame);

    // transform back to frame for ease of testing
    const testFrame = FrameUtils.createFromImage(image);
    frameEqualsGrid(testFrame, [
      [B, T],
      [T, B]
    ]);
  });
});
