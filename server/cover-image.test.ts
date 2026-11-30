import { createCanvas, loadImage } from "@napi-rs/canvas";
import { describe, expect, it } from "vitest";
import { chosenCover } from "./cover-image.ts";

const be = (value: number, bytes: number): number[] => Array.from({ length: bytes }, (_, i) => (value >>> (8 * (bytes - 1 - i))) & 0xff);
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
// A PNG header and nothing after it: a claim of size with no pixels behind it.
const pngClaiming = (width: number, height: number): Uint8Array =>
  new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, ...be(13, 4), ...ascii("IHDR"), ...be(width, 4), ...be(height, 4), 8, 6, 0, 0, 0, ...be(0, 4)]);

async function picture(width: number, height: number, format: "png" | "jpeg" = "png"): Promise<Uint8Array> {
  const canvas = createCanvas(width, height);
  const context = canvas.getContext("2d");
  context.fillStyle = "#336699";
  context.fillRect(0, 0, width, height);
  return new Uint8Array(format === "png" ? await canvas.encode("png") : await canvas.encode("jpeg", 90));
}

async function sizeOf(cover: Exclude<Awaited<ReturnType<typeof chosenCover>>, string>): Promise<[number, number]> {
  const image = await loadImage(Buffer.from(cover.data));
  return [image.width, image.height];
}

describe("chosenCover", () => {
  it("should keep a large picture in its own proportions within 600 by 900, never cutting any of it away", async () => {
    for (const [width, height, expected] of [
      [2400, 3600, [600, 900]], // a 2:3 cover, scaled down by the width and the height alike
      [3000, 3000, [600, 600]], // square: the width is what limits it
      [1200, 3000, [360, 900]], // a tall poster: the height is what limits it
      [4000, 1000, [600, 150]], // a banner
    ] as const) {
      const cover = await chosenCover(await picture(width, height));
      expect(cover, `${width}x${height}`).not.toBeTypeOf("string");
      expect(await sizeOf(cover as Exclude<typeof cover, string>)).toEqual(expected);
    }
  });

  it("should not enlarge a small picture, and should read a JPEG as well as a PNG", async () => {
    for (const format of ["png", "jpeg"] as const) {
      const cover = await chosenCover(await picture(300, 450, format));
      expect(cover).toEqual({ data: expect.any(Uint8Array), type: expect.stringMatching(/^image\/(webp|jpeg)$/) });
      expect(await sizeOf(cover as Exclude<typeof cover, string>)).toEqual([300, 450]);
    }
  });

  it("should refuse what is not a picture, and a picture claiming too many pixels from its header alone", async () => {
    expect(await chosenCover(new TextEncoder().encode("not a picture at all"))).toBe("unreadable");
    expect(await chosenCover(new Uint8Array())).toBe("unreadable");
    // 64 million pixels may be decoded; one row more may not (no pixels follow the header: only the claim says so).
    expect(await chosenCover(pngClaiming(8001, 8000))).toBe("too_large");
    expect(await chosenCover(pngClaiming(8000, 8000))).toBe("unreadable");
    expect(await chosenCover(pngClaiming(70000, 70000))).toBe("too_large");
  });
});
