// Rebuild the original PDF fixtures from their checked-in, page-aligned transcripts.
import { readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import { deflateSync } from "node:zlib";

const dir = new URL("../e2e/fixtures/quality/", import.meta.url);
const require = createRequire(import.meta.url);
const font = require.resolve("pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf");
if (!GlobalFonts.registerFromPath(font, "Fixture Sans")) throw new Error("Could not load the fixture font");

const literal = (s) => "(" + s.replace(/[()\\]/g, "\\$&") + ")";
const draw = (s, x, y, size = 12) => `BT /F1 ${size} Tf ${x} ${y} Td ${literal(s)} Tj ET`;

function columns({ body }) {
  const ops = [];
  // Interleave the two columns in the PDF stream. Readers go down the left one first.
  for (let i = 0; i < body.length / 2; i++) {
    ops.push(draw(body[i], 48, 688 - i * 17), draw(body[i + body.length / 2], 324, 688 - i * 17));
  }
  return { ops };
}

function footnotes({ body, footnotes: notes }) {
  const ops = body.map((line, i) => {
    const y = 688 - i * 23;
    const match = /\d+/.exec(line);
    if (!match) return draw(line, 54, y);
    // Advance the text cursor normally and raise just the marker.
    const before = line.slice(0, match.index);
    const after = line.slice(match.index + match[0].length);
    return `BT /F1 12 Tf 54 ${y} Td ${literal(before)} Tj /F1 8 Tf 5 Ts ${literal(match[0])} Tj /F1 12 Tf 0 Ts ${literal(after)} Tj ET`;
  });
  ops.push("54 125 m 190 125 l S");
  notes.forEach(({ marker, text }, i) => ops.push(draw(marker + " " + text, 54, 105 - i * 15, 9)));
  return { ops };
}

function folios({ body, notContent, label }) {
  return { ops: [
    draw(notContent[0], 54, 758, 10),
    ...body.map((line, i) => draw(line, 54, 680 - i * 20)),
    draw(label, 302, 30, 10),
  ] };
}

function scan({ body }, hidden = []) {
  const canvas = createCanvas(1224, 1584);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "white";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.font = '32px "Fixture Sans"';
  ctx.fillStyle = "#171717";
  body.forEach((line, i) => ctx.fillText(line, 96, 240 + i * 60));
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const gray = Buffer.alloc(canvas.width * canvas.height);
  for (let i = 0; i < gray.length; i++) gray[i] = pixels[i * 4];
  const ops = ["q 612 0 0 792 0 0 cm /Scan Do Q"];
  if (hidden.length) {
    ops.push("q BT 3 Tr ET", ...hidden.map((line, i) => draw(line, 48, 672 - i * 30, 16)), "Q");
  }
  return { ops, image: deflateSync(gray) };
}

function pdf(pages) {
  const objects = [];
  const add = (object) => objects.push(object);
  const stream = (attrs, bytes) => Buffer.concat([
    Buffer.from(`<< ${attrs} /Length ${bytes.length} >>\nstream\n`), bytes, Buffer.from("\nendstream"),
  ]);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add(null);
  add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const ids = pages.map(({ ops, image }) => {
    const contents = add(stream("", Buffer.from(ops.join("\n"))));
    const asset = image && add(stream("/Type /XObject /Subtype /Image /Width 1224 /Height 1584 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode", image));
    const resources = "/Font << /F1 3 0 R >>" + (asset ? ` /XObject << /Scan ${asset} 0 R >>` : "");
    return add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${contents} 0 R /Resources << ${resources} >> >>`);
  });
  objects[1] = `<< /Type /Pages /Kids [${ids.map((id) => id + " 0 R").join(" ")}] /Count ${ids.length} >>`;
  const chunks = [Buffer.from("%PDF-1.4\n")];
  const offsets = [];
  let length = chunks[0].length;
  objects.forEach((object, i) => {
    offsets.push(length);
    const chunk = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.from(object), Buffer.from("\nendobj\n")]);
    chunks.push(chunk);
    length += chunk.length;
  });
  const entries = offsets.map((n) => String(n).padStart(10, "0") + " 00000 n \n").join("");
  chunks.push(Buffer.from(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${entries}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${length}\n%%EOF\n`));
  return Buffer.concat(chunks);
}

const layouts = {
  columns, footnotes, folios,
  "raster-scan": (page) => scan(page),
  "hidden-layer": (page) => scan(page, [
    "The bell rang twice at the west gate.",
    "Mira opened the ledger and put down her pen.",
    "A red cart crossed the bridge before noon.",
  ]),
};

for (const [name, layout] of Object.entries(layouts)) {
  const fixture = JSON.parse(await readFile(new URL(name + ".json", dir), "utf8"));
  const bytes = pdf(fixture.pages.map(layout));
  await writeFile(new URL(fixture.pdf, dir), bytes);
  console.log(`${fixture.pdf} (${bytes.length} bytes)`);
}
