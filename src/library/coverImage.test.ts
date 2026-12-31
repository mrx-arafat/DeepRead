import { afterEach, describe, expect, it, vi } from "vitest";
import { fitWithin, MAX_BYTES, MAX_SIDE, maybePicture, NOT_A_PICTURE, prepareCover } from "./coverImage.ts";

describe("fitWithin", () => {
  it("should scale a picture down in proportion until neither side is over the most, and never make it bigger", () => {
    expect(fitWithin(4000, 3000, 1400)).toEqual({ width: 1400, height: 1050 });
    expect(fitWithin(3000, 4000, 1400)).toEqual({ width: 1050, height: 1400 });
    expect(fitWithin(800, 600, 1400)).toEqual({ width: 800, height: 600 });
    // Never down to nothing, however long the picture is.
    expect(fitWithin(100000, 10, 1400)).toEqual({ width: 1400, height: 1 });
    expect(MAX_SIDE).toBe(1400);
  });
});

describe("maybePicture", () => {
  it("should let a PNG, JPEG or WebP through, and a file the browser gave no type, and stop the rest", () => {
    for (const type of ["image/png", "image/jpeg", "image/webp", ""]) expect(maybePicture({ type }), type).toBe(true);
    for (const type of ["application/pdf", "image/gif", "text/plain", "video/mp4"]) expect(maybePicture({ type }), type).toBe(false);
  });
});

describe("prepareCover", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("should refuse a file of another type before reading it", async () => {
    await expect(prepareCover(new File(["%PDF"], "book.pdf", { type: "application/pdf" }))).rejects.toThrow(NOT_A_PICTURE);
  });

  it("should say so when the browser cannot read the file as a picture", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new Error("decode failed")));
    await expect(prepareCover(new File(["not really"], "cover.png", { type: "image/png" }))).rejects.toThrow(NOT_A_PICTURE);
  });

  it("should draw the picture on Safari before iOS 16, which does not know how to turn it by itself", async () => {
    vi.stubGlobal("createImageBitmap", () => Promise.reject(new TypeError("Type error")));
    vi.stubGlobal("URL", { createObjectURL: () => "blob:photo", revokeObjectURL: vi.fn() });
    // Already turned the way it was taken: a photo held upright is 3000 by 4000.
    vi.stubGlobal("Image", class { src = ""; naturalWidth = 3000; naturalHeight = 4000; decode = () => Promise.resolve(); });
    const drawn = vi.fn();
    const canvas = { width: 0, height: 0, getContext: () => ({ fillRect: vi.fn(), drawImage: drawn }), toBlob: (done: (blob: Blob) => void) => done(new Blob(["jpeg"], { type: "image/jpeg" })) };
    vi.stubGlobal("document", { createElement: () => canvas });
    const blob = await prepareCover(new File(["photo"], "cover.jpg", { type: "image/jpeg" }));
    expect(blob.type).toBe("image/jpeg");
    expect(drawn).toHaveBeenCalledWith(expect.objectContaining({ src: "blob:photo" }), 0, 0, 1050, 1400);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:photo");
  });

  it("should send a file as it is where the browser cannot draw it again, unless it is too big", async () => {
    vi.stubGlobal("createImageBitmap", undefined);
    const small = new File(["x"], "cover.png", { type: "image/png" });
    await expect(prepareCover(small)).resolves.toBe(small);
    const big = new File([new Uint8Array(MAX_BYTES + 1)], "cover.png", { type: "image/png" });
    await expect(prepareCover(big)).rejects.toThrow(/larger than 5 MB/);
  });
});
