// STUB: replaced by o3-review-core
import type { Block } from "../../shared/types.ts";
import type { OpResult, ReviewOp } from "./types.ts";

export function applyReviewOps(blocks: Block[], ops: ReviewOp[], opts?: { lowConfidenceIds?: Set<string> }): { blocks: Block[]; results: OpResult[] } {
  throw new Error("not implemented");
}
