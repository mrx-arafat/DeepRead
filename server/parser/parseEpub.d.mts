import type { ParsedBook } from "../../shared/types.ts";
import type { CoverImage } from "../cover.ts";

export type EpubParseErrorCode = "not_found" | "invalid_epub" | "encrypted" | "fixed_layout" | "empty" | "too_large" | "timeout" | "out_of_memory";

export class EpubParseError extends Error {
  code: EpubParseErrorCode;
  constructor(code: EpubParseErrorCode, message: string);
}

export type ParseOptions = {
  totalTimeoutMs?: number;
  hardTimeoutMs?: number;
  /** parseEpubIsolated only: the worker's JavaScript heap limit in MB. */
  maxHeapMb?: number;
};

export type EpubParsedBook = ParsedBook & {
  /** The EPUB's own cover, removed before the parsed book is stored. */
  epubCover: CoverImage | null;
};

/** Parse in this thread. The isolated entry is used for uploads so a bad archive cannot hang the server. */
export function parseEpub(filePath: string, options?: ParseOptions): Promise<EpubParsedBook>;

/** Parse in a worker thread that is killed if it overruns. */
export function parseEpubIsolated(filePath: string, options?: ParseOptions): Promise<EpubParsedBook>;
