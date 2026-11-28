import {
  blendColors,
  colorAlpha,
  colorToInt,
  intToColorString
} from "@/utils/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

describe("Core utils tests", function () {
  beforeEach(function () {});
  afterEach(function () {});

  it("colorToInt parses red", function () {
    const RED = 4278190335;

    expect(colorToInt("red")).toBe(RED);
    expect(colorToInt("rgb(255,0,0)")).toBe(RED);
    expect(colorToInt("rgba(255,0,0,1)")).toBe(RED);
    expect(colorToInt("#FF0000")).toBe(RED);
    expect(colorToInt("#ff0000")).toBe(RED);
    expect(colorToInt("#f00")).toBe(RED);
    expect(colorToInt("#f00")).toBe(RED);
  });

  it("colorToInt parses white", function () {
    const WHITE = 4294967295;

    expect(colorToInt("white")).toBe(WHITE);
    expect(colorToInt("rgb(255,255,255)")).toBe(WHITE);
    expect(colorToInt("rgba(255,255,255,1)")).toBe(WHITE);
    expect(colorToInt("#FFFFFF")).toBe(WHITE);
    expect(colorToInt("#ffffff")).toBe(WHITE);
    expect(colorToInt("#FFF")).toBe(WHITE);
    expect(colorToInt("#fff")).toBe(WHITE);
  });

  it("colorToInt parses transparent", function () {
    const TRANSPARENT = 0;

    expect(colorToInt("transparent")).toBe(TRANSPARENT);
    expect(colorToInt("rgba(100,120,150, 0)")).toBe(TRANSPARENT);
    expect(colorToInt("rgba(255,255,255,0)")).toBe(TRANSPARENT);
  });

  it("colorToInt keeps a partial opacity", function () {
    // Alpha 0.5 * 255 rounds to 128 (0x80), in the upper byte.
    const HALF_RED = 0x800000ff;

    expect(colorToInt("rgba(255,0,0,0.5)")).toBe(HALF_RED);
    expect(colorAlpha("rgba(255,0,0,0.5)")).toBe(128);
    expect(colorAlpha("#ff0000")).toBe(255);
    expect(colorAlpha("rgba(0, 0, 0, 0)")).toBe(0);
  });

  it("intToColorString formats colors as the color pickers do", function () {
    expect(intToColorString(colorToInt("#ff0000"))).toBe("#ff0000");
    expect(intToColorString(0)).toBe("rgba(0, 0, 0, 0)");
    // A partially transparent color keeps its exact opacity.
    const halfGreen = intToColorString(0x8000ff00);
    expect(colorToInt(halfGreen)).toBe(0x8000ff00);
  });

  it("blendColors composes a color over another one", function () {
    const RED = colorToInt("#ff0000");
    const HALF_BLUE = 0x80ff0000;

    // Opaque and transparent colors are not blended.
    expect(blendColors(RED, colorToInt("#0000ff"))).toBe(colorToInt("#0000ff"));
    expect(blendColors(RED, 0)).toBe(RED);
    expect(blendColors(0, HALF_BLUE)).toBe(HALF_BLUE);

    // Half blue over red: red 255 * 127/255, blue 255 * 128/255, opaque.
    expect(blendColors(RED, HALF_BLUE)).toBe(colorToInt("#7f0080"));

    // Half blue over half blue: more opaque, still blue.
    // alpha = 128 + 128 * (1 - 128/255) = 191.75, rounded to 192 (0xc0).
    expect(blendColors(HALF_BLUE, HALF_BLUE)).toBe(0xc0ff0000);
  });
});
