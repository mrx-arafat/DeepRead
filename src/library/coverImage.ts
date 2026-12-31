// Getting a picture ready to be a book's cover. A phone photo is several megabytes and, with the camera's position inside
// it, more than a cover needs: the server keeps at most 600 by 900, so the picture is made smaller here, and drawn
// again, which also leaves out whatever else the file carries (where it was taken, the camera).

/** The longest side sent. The server keeps 600 by 900 at most, so this leaves room to scale down well. */
export const MAX_SIDE = 1400;
/** What the server accepts (5 MB), checked here first so a file that is too big is not sent at all. */
export const MAX_BYTES = 5 * 1024 * 1024;

const TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

export const NOT_A_PICTURE = "That file could not be read as a picture. Choose a PNG, JPEG or WebP.";

/** `width` by `height` scaled down, in proportion, until neither is over `max`; never made bigger. */
export function fitWithin(width: number, height: number, max: number): { width: number; height: number } {
  const scale = Math.min(1, max / width, max / height);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

/** Whether a file the reader picked can be a cover: its type, when the browser gives one (the server looks at the bytes). */
export function maybePicture(file: Pick<File, "type">): boolean {
  return file.type === "" || TYPES.has(file.type);
}

/** The same picture by way of an image, which Safari before iOS 16 turns the way it was taken; `createImageBitmap` cannot there. */
async function fromImage(file: File): Promise<{ source: HTMLImageElement; width: number; height: number; done: () => void }> {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return { source: image, width: image.naturalWidth, height: image.naturalHeight, done: () => URL.revokeObjectURL(url) };
  } catch {
    URL.revokeObjectURL(url);
    throw new Error(NOT_A_PICTURE);
  }
}

/**
 * The picture as a JPEG no longer than MAX_SIDE on a side, turned the way it was taken, on a white ground (a transparent
 * PNG would otherwise go black). Rejects with a sentence for the reader when it is not a picture or still too big.
 */
export async function prepareCover(file: File): Promise<Blob> {
  if (!maybePicture(file)) throw new Error(NOT_A_PICTURE);
  if (typeof createImageBitmap !== "function") {
    // No way to draw it again: sent as it is, if the server will take it.
    if (file.size > MAX_BYTES) throw new Error("That picture is larger than 5 MB. Choose a smaller one.");
    return file;
  }
  const picture = await createImageBitmap(file, { imageOrientation: "from-image" }).then(
    (bitmap) => ({ source: bitmap, width: bitmap.width, height: bitmap.height, done: () => bitmap.close() }),
    () => fromImage(file),
  );
  try {
    const { width, height } = fitWithin(picture.width, picture.height, MAX_SIDE);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context) throw new Error(NOT_A_PICTURE);
    context.fillStyle = "#ffffff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(picture.source, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.9));
    if (!blob) throw new Error(NOT_A_PICTURE);
    if (blob.size > MAX_BYTES) throw new Error("That picture is larger than 5 MB. Choose a smaller one.");
    return blob;
  } finally {
    picture.done();
  }
}
