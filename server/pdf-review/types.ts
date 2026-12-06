import type { Block } from "../../shared/types.ts";

export type ReviewOp =
  | { op: "edit"; block: string; find: string; replace: string }
  | { op: "fix_text"; block: string; text: string }
  | { op: "set_role"; block: string; role: "content" | "header" | "footer" | "page_number" | "decoration" }
  | { op: "set_heading"; block: string; level: 1 | 2 | 3 | null }
  | { op: "alt_text"; block: string; text: string }
  | { op: "flag"; block: string; reason: string };

export type ReviewReply = { verdict: "ok" | "fixed" | "needs_human"; ops: ReviewOp[] };
export type OpResult = { op: ReviewOp; status: "applied" | "rejected" | "skipped"; reason?: string };

/** Structurally matches the shared diagnostics contract owned by the diagnostics package. */
type BookDiagnostics = {
  version: 1;
  pages: { page: number; source: "native" | "ocr" | "mixed" | "blank"; coverage?: number; ocrMeanConfidence?: number; flags: string[] }[];
  blocks: Record<string, {
    boxes: { page: number; x0: number; y0: number; x1: number; y1: number }[];
    flags: string[];
    minConfidence?: number;
  }>;
};

export type ReviewPageInput = {
  page: number;
  pageImage: Buffer;
  crops: { blockId: string; image: Buffer }[];
  blocks: Block[];
  diagnostics?: BookDiagnostics;
};
