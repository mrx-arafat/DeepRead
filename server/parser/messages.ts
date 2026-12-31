import type { ParseErrorKind } from "../../shared/types.ts";
import { ParseError } from "./errors.ts";
import type { PdfParseError, PdfParseErrorCode } from "./parsePdf.mjs";

// The reader only needs to know what to do next, so the parser's finer codes collapse to these.
// "garbled" (fonts without a character map) needs OCR just like a scan does.
const KINDS: Partial<Record<PdfParseErrorCode, ParseErrorKind>> = {
  scanned: "scanned",
  garbled: "scanned",
  encrypted: "encrypted",
  empty: "empty",
};

// What the reader sees instead of the parser's own wording, which is written for developers.
// Each says what is wrong and what to do next, in words a reader who has never heard of OCR or PDF internals can follow.
const UNREADABLE = "DeepRead could not read this book. Try another copy of it.";
const MESSAGES: Partial<Record<PdfParseErrorCode, string>> = {
  encrypted: "This PDF is locked with a password. Save a copy without the password and add that one.",
  empty: UNREADABLE,
  scanned:
    "This PDF is a scan: pictures of pages, not words. DeepRead could not make out enough of it. Use a copy whose text you can select.",
  garbled:
    "The words in this PDF are scrambled, so DeepRead cannot read it. Use another copy of the book.",
  invalid_pdf: "This PDF looks damaged. Try downloading or exporting it again.",
  timeout: "This book took too long to read, so DeepRead stopped. Try again, or add a smaller copy of the book.",
  out_of_memory: "This book is too big for DeepRead. Add a smaller copy of the book.",
  not_found: "DeepRead could not open the file it received. Choose the PDF again and try once more.",
};

/** The error for the reader, never in the parser's own wording. */
export function toParseError(error: PdfParseError): ParseError {
  return new ParseError(KINDS[error.code] ?? "invalid", MESSAGES[error.code] ?? UNREADABLE);
}
