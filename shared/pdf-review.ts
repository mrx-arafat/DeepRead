export type BookReview = {
  state: "queued" | "running" | "done" | "failed" | "skipped";
  done: number;
  total: number;
  error?: string;
  note?: string;
};

export const reviewPending = (review?: BookReview): boolean => review?.state === "queued" || review?.state === "running";

export function reviewMessage(review: BookReview): string {
  return review.total ? `Improving text, ${review.done} of ${review.total} pages` : "Improving text, choosing pages";
}

export type ReviewSettingsView = {
  enabled: boolean;
  baseUrl: string;
  model: string;
  kind: "openai" | "anthropic";
  maxPages: number;
  profiles: string[];
  keyHint: string | null;
};

export type ReviewSettingsPatch = Partial<Omit<ReviewSettingsView, "keyHint">> & { apiKey?: string | null };
export type ReviewTest = { ok: boolean; message: string };
