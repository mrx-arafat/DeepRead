export type BookReview = {
  state: "queued" | "running" | "done" | "failed" | "skipped";
  done: number;
  total: number;
  /** Pages whose text was repaired in the book, once the check is done. */
  fixed?: number;
  /** Pages the model was not sure about: their text was left as it was. */
  unsure?: number;
  error?: string;
  note?: string;
};

export const reviewPending = (review?: BookReview): boolean => review?.state === "queued" || review?.state === "running";

export function reviewMessage(review: BookReview): string {
  return review.total ? `Checking text, ${review.done} of ${review.total}` : "Checking text";
}

/** One model of one of the admin's AI services: the one that looks at the pages. */
export type ReviewSource = { service: string; model: string };

/** The last check that ended since the server started, for the admin only. */
export type LastReview = {
  /** When it ended, as an ISO date. */
  at: string;
  /** Whose book it was, by profile id. */
  owner: string;
  pages: number;
  fixed: number;
  /** Why it failed, in the service's own words without keys; null when it finished. */
  problem: string | null;
};

/** What the admin page shows of PDF review. The key belongs to the service and is never part of it. */
export type ReviewSettingsView = {
  enabled: boolean;
  source: ReviewSource | null;
  /** An address and model saved here before AI services could be chosen. Still in use until a source is; no new one can be made. */
  legacy: { baseUrl: string; model: string } | null;
  /** A page could be sent now: the model is still there, and its service has the key it needs. */
  ready: boolean;
  maxPages: number;
  /** Whose PDFs are checked, by profile id. */
  profiles: string[];
  last: LastReview | null;
};

export type ReviewSettingsPatch = Partial<Pick<ReviewSettingsView, "enabled" | "maxPages" | "profiles">>;
/** Whether the model read the sample picture, and in plain words why not. */
export type ReviewTest = { ok: boolean; message: string };
/** Choosing a model tries it first. It is saved only when it read the sample; `settings` is how things are now either way. */
export type ReviewChoice = { test: ReviewTest; settings: ReviewSettingsView };
