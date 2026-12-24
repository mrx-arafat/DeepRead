// The search the reader has open, kept with the page of the browser's history: it comes along into another book, and
// Back returns to the list of books it came from.

/** `at`: the found place the reader is at, so a reload comes back to it as the same one of many. */
export type FindState = { q: string; all: boolean; at?: { blockId: string; offset: number } };

/** The state may have been written by anything, so it is checked, not trusted. */
export function findIn(state: unknown): FindState | null {
  const find: unknown = typeof state === "object" && state !== null ? (state as { find?: unknown }).find : null;
  if (typeof find !== "object" || find === null) return null;
  const { q, all, at } = find as Record<string, unknown>;
  if (typeof q !== "string" || typeof all !== "boolean") return null;
  const { blockId, offset } = (typeof at === "object" && at !== null ? at : {}) as Record<string, unknown>;
  return typeof blockId === "string" && typeof offset === "number" ? { q, all, at: { blockId, offset } } : { q, all };
}

export function keepFind(find: FindState | null): void {
  const { find: before, ...state } = history.state ?? {};
  if (!find && before === undefined) return;
  try {
    history.replaceState(find ? { ...state, find } : state, "");
  } catch {
    // Safari refuses more than 100 history changes in 30 s: the search is then only not remembered.
  }
}
