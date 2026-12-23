// Draws the PNG icons from public/favicon.svg, the one source: node scripts/make-icons.mjs
// The .ico is then made from two of them with ImageMagick: magick public/favicon-16.png public/favicon-32.png public/favicon.ico
import { readFile, writeFile } from "node:fs/promises";
import { createCanvas, loadImage } from "@napi-rs/canvas";

const svg = await readFile(new URL("../public/favicon.svg", import.meta.url));
// iOS rounds the corners of a home-screen icon itself, so that one is a full square.
const square = Buffer.from(svg.toString().replace(' rx="6.5"', ""));

// A launcher crops a maskable icon to its own shape, so the drawing sits inside the middle four fifths of a full square
// of cloth, with the spine and the ribbon run on to the edges.
const maskable = Buffer.from(
  square
    .toString()
    .replace('<g clip-path="url(#tile)">', '<rect width="32" height="32" fill="#7a2e2b"/><g transform="translate(3.2 3.2) scale(0.8)">')
    .replace('<rect class="cloth" width="32" height="32" fill="#7a2e2b"/>', "")
    .replace('<rect width="7" height="32"', '<rect x="-4" y="-4" width="11" height="40"')
    .replace('width="1.4" height="32"', 'y="-4" width="1.4" height="40"')
    .replace("M18 0h7.5v17.5", "M18 -4h7.5v21.5"),
);

async function draw(source, size, name) {
  // Sized before it is read: an SVG with only a viewBox is drawn at 32px and then stretched, which blurs a big icon.
  const image = await loadImage(Buffer.from(source.toString().replace("<svg ", `<svg width="${size}" height="${size}" `)));
  const canvas = createCanvas(size, size);
  canvas.getContext("2d").drawImage(image, 0, 0, size, size);
  await writeFile(new URL(`../public/${name}`, import.meta.url), await canvas.encode("png"));
}

await draw(svg, 16, "favicon-16.png");
await draw(svg, 32, "favicon-32.png");
await draw(square, 180, "apple-touch-icon.png");
// The installed app's icons, named in public/manifest.webmanifest.
await draw(svg, 192, "icon-192.png");
await draw(svg, 512, "icon-512.png");
await draw(maskable, 512, "icon-maskable-512.png");
