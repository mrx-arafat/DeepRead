import { describe, expect, it } from "vitest";
import type { LastReview } from "../../shared/pdf-review.ts";
import { lastCheckText, reviewChip } from "./pdfReviewText.ts";

const now = Date.UTC(2026, 9, 7, 12, 0, 0);
const last = (patch: Partial<LastReview> = {}): LastReview => ({
  at: new Date(now - 5 * 60_000).toISOString(),
  owner: "reader",
  pages: 4,
  fixed: 3,
  problem: null,
  ...patch,
});
const reader = { name: "Sam", admin: false };
const admin = { name: "Alex", admin: true };

describe("reviewChip", () => {
  it("should say off, on, what is missing, or that the last check failed", () => {
    expect(reviewChip({ enabled: false, ready: false, last: null })).toEqual({ label: "Off" });
    expect(reviewChip({ enabled: true, ready: false, last: last({ problem: "No." }) })).toEqual({ label: "Needs a model", tone: "warn" });
    expect(reviewChip({ enabled: true, ready: true, last: last({ problem: "No." }) })).toEqual({ label: "Last check failed", tone: "warn" });
    expect(reviewChip({ enabled: true, ready: true, last: last() })).toEqual({ label: "On", tone: "ready" });
  });
});

describe("lastCheckText", () => {
  it("should say how many pages of whose book were checked and repaired", () => {
    expect(lastCheckText(last(), reader, now)).toBe("Last check 5 min ago: 4 pages of a book of Sam's, 3 repaired.");
    expect(lastCheckText(last({ pages: 1, fixed: 0 }), admin, now)).toBe("Last check 5 min ago: 1 page of a book of yours, none repaired.");
    expect(lastCheckText(last(), undefined, now)).toBe("Last check 5 min ago: 4 pages of a book, 3 repaired.");
  });

  it("should give the reason a check failed and who can try again", () => {
    expect(lastCheckText(last({ problem: "The key was refused" }), reader, now)).toBe(
      "Last check 5 min ago failed: The key was refused. Sam can try again from the book.",
    );
    expect(lastCheckText(last({ problem: "It took too long." }), admin, now)).toBe("Last check 5 min ago failed: It took too long. You can try again from the book.");
    expect(lastCheckText(last({ problem: "It took too long." }), undefined, now)).toBe("Last check 5 min ago failed: It took too long.");
  });
});
