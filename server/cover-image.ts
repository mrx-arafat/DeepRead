// A picture the reader chose for a book's cover: a PNG, JPEG or WebP, kept at most 600 pixels wide and 900 tall in its
// own proportions (the shelf frames every cover 2:3 and shows the middle of a picture that is not, so nothing is cut
// away here), as WebP, or JPEG where this computer cannot write WebP. The checks are a profile photo's (avatar.ts).
import { headerSize, MAX_PIXELS } from "./avatar.ts";
import { encodePicture } from "./cover.ts";
import type { CoverImage } from "./cover.ts";

const MAX_WIDTH = 600;
const MAX_HEIGHT = 900;

/**
 * The picture as a cover. "unreadable" when it is not a picture after all, "too_large" when it has too many pixels to
 * decode safely. Never made bigger than it is.
 */
export async function chosenCover(data: Uint8Array): Promise<CoverImage | "unreadable" | "too_large"> {
  // Decoding makes room for every pixel the file claims, so the claim is checked first, from the header alone.
  const claimed = headerSize(data);
  if (!claimed || !(claimed.width >= 1 && claimed.height >= 1)) return "unreadable";
  if (claimed.width * claimed.height > MAX_PIXELS) return "too_large";
  // Loaded on first use, so a DeepRead that never sees a cover picture never loads the image library here.
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  let image;
  try {
    image = await loadImage(data);
  } catch {
    return "unreadable";
  }
  const { width, height } = image;
  if (!(width >= 1 && height >= 1)) return "unreadable";
  // Checked again on what was decoded, in case a file's insides disagree with its header.
  if (width * height > MAX_PIXELS) return "too_large";
  const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height);
  const canvas = createCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return encodePicture(canvas);
}
