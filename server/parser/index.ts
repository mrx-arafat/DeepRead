import type { PdfImport } from "./parsePdf.mjs";
import type { ParsedBook } from "../../shared/types.ts";
import { ParseError } from "./errors.ts";
import { toParseError } from "./messages.ts";
import { EpubParseError, parseEpubIsolated } from "./parseEpub.mjs";
import type { EpubParsedBook } from "./parseEpub.mjs";
import { PdfParseError, parsePdfIsolated } from "./parsePdf.mjs";

/** Turn a PDF on disk into chapters and clean paragraphs. Throws ParseError when it cannot become a book. */
export async function parsePdf(filePath: string): Promise<PdfImport> {
  try {
    return await parsePdfIsolated(filePath);
  } catch (err) {
    if (!(err instanceof PdfParseError)) throw err;
    // The reader gets a plain sentence; the parser's own wording is what a developer needs.
    console.warn(`PDF could not be read (${err.code}): ${err.message}`);
    throw toParseError(err);
  }
}

const EPUB_MESSAGES: Partial<Record<EpubParseError["code"], string>> = {
  encrypted: "This EPUB is protected by DRM or encryption. Choose a DRM-free copy of the book.",
  fixed_layout: "This EPUB has fixed pages instead of reflowable text. Choose a reflowable EPUB or a PDF.",
  empty: "This EPUB has no readable text. Choose a reflowable EPUB with text you can select.",
  invalid_epub: "This EPUB looks damaged or uses a feature DeepRead cannot read. Try downloading another copy.",
  too_large: "This EPUB is larger or more complex than DeepRead allows. Try a smaller copy of the book.",
  timeout: "This book took too long to read, so DeepRead stopped. Try again, or add a smaller copy of the book.",
  out_of_memory: "This book needs more memory to read than DeepRead allows, so it stopped. Add a smaller copy of the book.",
  not_found: "DeepRead could not open the file it received. Choose the EPUB again and try once more.",
};

/** Turn a DRM-free reflowable EPUB on disk into chapters. Throws ParseError when it cannot become a book. */
export async function parseEpub(filePath: string): Promise<EpubParsedBook> {
  try {
    return await parseEpubIsolated(filePath);
  } catch (err) {
    if (!(err instanceof EpubParseError)) throw err;
    console.warn(`EPUB could not be read (${err.code}): ${err.message}`);
    const kind = err.code === "encrypted" ? "encrypted" : err.code === "empty" ? "empty" : "invalid";
    throw new ParseError(kind, EPUB_MESSAGES[err.code] ?? err.message);
  }
}
