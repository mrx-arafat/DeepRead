// Questions the reader has just asked on this page, so their card can bring itself into view once. A card that appears
// because notes were loaded or synced from another device is not in this set and never moves the page.
const fresh = new Set<string>();

export function markFreshNote(id: string): void {
  fresh.add(id);
}

/** Whether a note was just asked, without using the mark up: for the first drawing of its card. */
export function isFreshNote(id: string): boolean {
  return fresh.has(id);
}

/** True once for a note that was just asked; false for every other card and for every later call. */
export function takeFreshNote(id: string): boolean {
  return fresh.delete(id);
}
