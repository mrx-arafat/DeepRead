import type { MouseEvent } from "react";
import type { BookHits } from "../../../shared/search.ts";
import { Cover } from "../../library/Cover.tsx";
import { Marks } from "./FoundMap.tsx";
import { partSpots } from "./foundMap.ts";
import type { ShelfSearch } from "./useShelfSearch.ts";
import "./find.css";

type Props = {
  books: readonly BookHits[];
  /** The book being read, always the first row. */
  reading?: string;
  opening: string | null;
  /** `at`: where on the book's line it was pressed, 0 to 1; null when it was pressed elsewhere. */
  onPick: (book: BookHits, at: number | null) => void;
};

/** One row for every book that holds the words, with the same line the book itself shows: where in it they are. */
export function ShelfHits({ books, reading, opening, onPick }: Props) {
  const press = (event: MouseEvent<HTMLButtonElement>, book: BookHits) => {
    const line = event.currentTarget.querySelector(".find-lane")?.getBoundingClientRect();
    // A key press has no place on the line.
    const on = line && event.detail > 0 && event.clientX >= line.left && event.clientX <= line.right && event.clientY >= line.top && event.clientY <= line.bottom;
    onPick(book, on ? (event.clientX - line.left) / line.width : null);
  };
  const rows = reading ? [...books.filter(({ id }) => id === reading), ...books.filter(({ id }) => id !== reading)] : books;
  return (
    <ul className="find-shelf">
      {rows.map((book) => (
        <li key={book.id}>
          <button type="button" className="find-book" disabled={opening !== null} aria-busy={opening === book.id} onClick={(event) => press(event, book)}>
            <Cover book={book} />
            <span className="find-book-name">
              <b dir="auto">{book.title}</b>
              <small dir="auto">{opening === book.id ? "Opening..." : book.id === reading ? "You are reading this" : book.author}</small>
            </span>
            <span className="find-lane"><Marks spots={partSpots(book.marks)} /></span>
            <span className="find-book-count">{book.count.toLocaleString("en-US")}<span className="visually-hidden"> {book.count === 1 ? "place" : "places"}</span></span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** What the search of the shelf has to say for itself, in one line. */
export function shelfStatus(shelf: ShelfSearch, asked: string): string {
  if (!shelf.query && !shelf.searching) return "";
  const missed = shelf.unread === 0 ? "" : ` ${shelf.unread === 1 ? "1 book" : `${shelf.unread} books`} could not be searched yet.`;
  const found = shelf.books.length;
  if (shelf.searching) return shelf.query === asked && found > 0 ? `In ${found} of ${shelf.searched} books so far...` : "Looking through your books...";
  if (found === 0) return `None of your books has “${asked}”.${missed}`;
  return `In ${found} of your ${shelf.searched} ${shelf.searched === 1 ? "book" : "books"}. Press a line to open the book at that place.${missed}`;
}
