// The connected passages of one book as the page marks them, and the reader's saved passages as they choose among them.
import { otherEnd, placeKey, samePassage } from "../../shared/connections.ts";
import type { SavedBook } from "../../shared/connections.ts";
import type { ConnectedPassage, Connection } from "../../shared/types.ts";

/** One connection seen from one of its passages. */
export type Link = { connection: Connection; other: ConnectedPassage };
/** A passage of the book on the page, once, with everything it is connected with. */
export type Spot = { key: string; passage: ConnectedPassage; links: Link[] };

const newestFirst = (a: Link, b: Link): number => b.connection.madeAt.localeCompare(a.connection.madeAt);

/** Everything a passage is connected with, the newest first. */
export function linksOf(connections: readonly Connection[], passage: Parameters<typeof otherEnd>[1]): Link[] {
  return connections
    .flatMap((connection) => {
      const other = otherEnd(connection, passage);
      return other ? [{ connection, other }] : [];
    })
    .sort(newestFirst);
}

export function spotsIn(connections: readonly Connection[], bookId: string): Spot[] {
  const spots: Spot[] = [];
  for (const connection of connections) {
    const [first, second] = connection.ends;
    for (const [passage, other] of [[first, second], [second, first]] as const) {
      if (passage.bookId !== bookId) continue;
      const known = spots.find((spot) => samePassage(spot.passage, passage));
      if (known) known.links.push({ connection, other });
      else spots.push({ key: placeKey(passage), passage, links: [{ connection, other }] });
    }
  }
  for (const spot of spots) spot.links.sort(newestFirst);
  return spots;
}

/** A saved passage the reader may connect with. One connected with the line already is shown, and cannot be chosen again. */
export type Choice = { passage: ConnectedPassage; connected: boolean };

// Letters alone: neither capitals nor accents are in the way of finding a line.
const plain = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
const wordsOf = (query: string): string[] => plain(query).split(/\s+/).filter(Boolean);

/**
 * What the reader can connect `line` with: every other passage they saved, from the book they read last first, with all
 * the words of `query` in it. `bookId` keeps to one book.
 */
export function choicesFor(books: readonly SavedBook[], line: ConnectedPassage, connections: readonly Connection[], query: string, bookId: string | null): Choice[] {
  const words = wordsOf(query);
  const tied = linksOf(connections, line);
  const found = books
    .filter((book) => bookId === null || book.bookId === bookId)
    .sort((a, b) => b.readAt.localeCompare(a.readAt))
    .flatMap(({ bookId: id, bookTitle, passages }) =>
      passages.flatMap((saved) => {
        const passage: ConnectedPassage = { bookId: id, bookTitle, ...saved };
        if (samePassage(passage, line)) return [];
        const text = words.length > 0 ? plain(passage.quote) : "";
        return words.every((word) => text.includes(word)) ? [{ passage, connected: tied.some((link) => samePassage(link.other, passage)) }] : [];
      }),
    );
  // Those are only there to say so: what can be chosen comes first.
  return [...found.filter((choice) => !choice.connected), ...found.filter((choice) => choice.connected)];
}

export type Piece = { text: string; found: boolean };

/** A row shows a few lines of a passage. Words found further in than this are brought to its start. */
const FAR_IN = 100;

/** A saved line in pieces, the words of `query` apart from the rest, as the book writes them. */
export function piecesOf(quote: string, query: string): Piece[] {
  // The line without capitals and accents, and where each of its letters stands in the line itself.
  let text = "";
  const at: number[] = [];
  let index = 0;
  for (const letter of quote) {
    const bare = plain(letter);
    text += bare;
    for (let i = 0; i < bare.length; i++) at.push(index);
    index += letter.length;
  }
  at.push(quote.length);
  const found = new Uint8Array(quote.length);
  for (const word of wordsOf(query)) {
    for (let from = text.indexOf(word); from >= 0; from = text.indexOf(word, from + word.length)) found.fill(1, at[from], at[from + word.length]);
  }
  const first = found.indexOf(1);
  const start = first > FAR_IN ? quote.lastIndexOf(" ", first - FAR_IN / 2) + 1 : 0;
  const pieces: Piece[] = [];
  for (let from = start; from < quote.length; ) {
    let to = from;
    while (to < quote.length && found[to] === found[from]) to++;
    pieces.push({ text: `${pieces.length === 0 && start > 0 ? "… " : ""}${quote.slice(from, to)}`, found: found[from] === 1 });
    from = to;
  }
  return pieces;
}
