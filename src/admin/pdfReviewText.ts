import type { LastReview, ReviewSettingsView } from "../../shared/pdf-review.ts";
import { askedAgo } from "./askedAgo.ts";

/** What the card's chip says of PDF review, and in which tone. */
export function reviewChip({ enabled, ready, last }: Pick<ReviewSettingsView, "enabled" | "ready" | "last">): { label: string; tone?: "ready" | "warn" } {
  if (!enabled) return { label: "Off" };
  if (!ready) return { label: "Needs a model", tone: "warn" };
  if (last && last.problem !== null) return { label: "Last check failed", tone: "warn" };
  return { label: "On", tone: "ready" };
}

/**
 * How the last check went, in a sentence: what was repaired, or why it failed and who can try again. `owner` is whose book
 * it was, and is undefined once that profile is gone.
 */
export function lastCheckText(last: LastReview, owner: { name: string; admin: boolean } | undefined, now?: number): string {
  const when = `Last check ${askedAgo(last.at, now)}`;
  if (last.problem !== null) {
    const why = /[.!?]$/.test(last.problem) ? last.problem : `${last.problem}.`;
    const next = owner ? ` ${owner.admin ? "You" : owner.name} can try again from the book.` : "";
    return `${when} failed: ${why}${next}`;
  }
  const whose = !owner ? "a book" : owner.admin ? "a book of yours" : `a book of ${owner.name}'s`;
  return `${when}: ${last.pages} ${last.pages === 1 ? "page" : "pages"} of ${whose}, ${last.fixed || "none"} repaired.`;
}
