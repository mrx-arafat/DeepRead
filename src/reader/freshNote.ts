// Questions the reader has just asked on this page, so their card can bring itself into view once. A card that appears
// because notes were loaded or synced from another device is not in this set and never moves the page.
const fresh = new Set<string>();
let last: string | undefined;

/** `beside`: its card stands with a passage. One in a chapter's own box is not among the cards that fold for each other. */
export function markFreshNote(id: string, beside = true): void {
  fresh.add(id);
  if (beside) last = id;
}

/**
 * A card asked for with no tap on the page, by a question spoken while the book is read aloud: it is the one open by
 * itself, as the last one asked for is, but it does not take the keyboard from a reader who listens or move their page.
 */
export function markAskedAloud(id: string): void {
  last = id;
}

/** The card beside the text that was asked for last on this page, also once it was removed. */
export const lastAsked = (): string | undefined => last;

/** Whether a note was just asked, without using the mark up: for the first drawing of its card. */
export function isFreshNote(id: string): boolean {
  return fresh.has(id);
}

/** True once for a note that was just asked; false for every other card and for every later call. */
export function takeFreshNote(id: string): boolean {
  return fresh.delete(id);
}
