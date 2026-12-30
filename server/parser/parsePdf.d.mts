import type { BookDiagnostics } from "../../shared/diagnostics.ts";
import type { ParsedBook } from "../../shared/types.ts";

export type PdfImport = ParsedBook & { diagnostics: BookDiagnostics };

export type PdfParseErrorCode = "not_found" | "invalid_pdf" | "encrypted" | "scanned" | "garbled" | "empty" | "timeout" | "out_of_memory";

export class PdfParseError extends Error {
  code: PdfParseErrorCode;
  constructor(code: PdfParseErrorCode, message: string);
}

export type ParseOptions = {
  useOutline?: boolean;
  openTimeoutMs?: number;
  stepTimeoutMs?: number;
  pageTimeoutMs?: number;
  /** How long a page that did not come out is given when it is read again by itself. */
  retryTimeoutMs?: number;
  totalTimeoutMs?: number;
  hardTimeoutMs?: number;
  /** parsePdfIsolated only: the worker's JavaScript heap limit in MB (1024 unless said). */
  maxHeapMb?: number;
  images?: boolean;
  ocr?: boolean;
  ocrLanguage?: string;
  ocrTimeoutMs?: number;
};

/** Parse in this thread. Every pdf.js call is time-guarded, but a runaway parse still blocks the thread. */
export function parsePdf(filePath: string, options?: ParseOptions): Promise<PdfImport>;

/** Parse in a worker thread that is killed if it overruns, so a bad PDF cannot hang the caller. */
export function parsePdfIsolated(filePath: string, options?: ParseOptions): Promise<PdfImport>;
