// Where the reader is in the Collections window, as the page's address keeps it: /collections?shelf=gutenberg:Poetry
// or /collections?q=dickens&source=archive, and &book=gutenberg:98 for the one in the spotlight.

export const COLLECTIONS_PATH = "/collections";

export interface Place {
  /** A source's shelf, or null for the picked books. */
  shelf: { source: string; name: string } | null;
  /** What is typed in the search box, as typed. */
  typed: string;
  /** The one source searched, or null for all of them. */
  only: string | null;
  /** The key of the book in the spotlight, once the reader has turned to one. */
  book: string | null;
}

export const START: Place = { shelf: null, typed: "", only: null, book: null };

/**
 * How many steps of the page's history the window has added above the one it opened on: one for each book opened from a
 * grid of them, so that Back comes back to the grid. Kept in the step's own state, as `over`.
 */
export function stepsOver(state: unknown): number {
  const over = typeof state === "object" && state !== null && "over" in state ? state.over : 0;
  return typeof over === "number" && Number.isInteger(over) && over > 0 ? over : 0;
}

export function placeFrom(search: string): Place {
  const params = new URLSearchParams(search);
  const [, source, name] = /^([a-z0-9-]{1,24}):(.{1,120})$/.exec(params.get("shelf") ?? "") ?? [];
  const only = params.get("source");
  const book = params.get("book");
  return {
    shelf: source && name ? { source, name } : null,
    typed: (params.get("q") ?? "").slice(0, 120),
    only: only && /^[a-z0-9-]{1,24}$/.test(only) ? only : null,
    book: book && /^[a-z0-9-]{1,24}:./.test(book) ? book : null,
  };
}

export function addressOf({ shelf, typed, only, book }: Place): string {
  const params = new URLSearchParams();
  if (typed.trim()) {
    params.set("q", typed.trim());
    if (only) params.set("source", only);
  } else if (shelf) params.set("shelf", `${shelf.source}:${shelf.name}`);
  if (book) params.set("book", book);
  const search = params.toString();
  return search ? `${COLLECTIONS_PATH}?${search}` : COLLECTIONS_PATH;
}
