// STUB: replaced by o3-review-core
import type { BookDiagnostics } from "../../shared/diagnostics.ts";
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
export type ReviewPageInput = { page: number; pageImage: Buffer; crops: { blockId: string; image: Buffer }[]; blocks: Block[]; diagnostics?: BookDiagnostics };
