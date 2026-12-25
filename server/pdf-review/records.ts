import type { BookDiagnostics } from "../../shared/diagnostics.ts";
import type { BookReview } from "../../shared/pdf-review.ts";
import type { Block, ParsedBook } from "../../shared/types.ts";
import type { VisionConfig } from "./provider.ts";
import type { OpResult, ReviewReply } from "./types.ts";

/** The approved destination stays with the import across restarts. Credentials stay in admin settings. */
export type ReviewPlan = Pick<VisionConfig, "baseUrl" | "model" | "kind"> & { maxPages: number; token: string; batch: string };
export type PageReview = { page: number; verdict: ReviewReply["verdict"]; results: OpResult[]; changes: Block[] };
export type ReviewRecord = { plan: ReviewPlan; status: BookReview };

export type ReviewRecords = {
  /** Null for an import without review, undefined when the book is gone. */
  get(id: string): Promise<ReviewRecord | null | undefined>;
  diagnostics(id: string): Promise<BookDiagnostics | undefined>;
  page(id: string, page: number): Promise<PageReview | null>;
  /** "started": the owner has a place or notes in the book, so repairs would be withheld. "unavailable": it neither failed nor was skipped. */
  retry(id: string, plan: ReviewPlan): Promise<"queued" | "started" | "unavailable">;
  cancel(id: string): Promise<void>;
  watch(id: string, stop: () => void): () => void;
  /**
   * Each write checks the attempt inside the same lock used for cancellation, deletion and notes. `fixed` is saved as 0
   * when `edited` is withheld from a book somebody has a place or notes in.
   */
  update(id: string, plan: ReviewPlan, status: BookReview, page?: PageReview, edited?: ParsedBook): Promise<boolean>;
};
