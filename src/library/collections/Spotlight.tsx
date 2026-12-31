import { ArrowLeft, ArrowRight, BookOpen, Check, Clock, ExternalLink, LoaderCircle, Plus } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { CollectionsSource } from "../../../shared/collections.ts";
import { minutes } from "../../reader/book.ts";
import { duration } from "../bookText.ts";
import { classicArt } from "../classicArt.ts";
import type { Add } from "./adds.ts";
import { headline, scriptOf } from "./books.ts";
import type { ShelfBook } from "./books.ts";

export type Turn = "next" | "previous";

/** The book's drawn cover, lettered here so its title stays real, sharp text at every size. */
function SpotCover({ book, turn }: { book: ShelfBook; turn: Turn }) {
  const { picture, title } = classicArt(book.key);
  const { main } = headline(book.title);
  const length = main.length <= 18 ? "short" : main.length <= 34 ? "medium" : "long";
  return (
    <span className="spot-cover" data-turn={turn} aria-hidden="true">
      {picture && <img src={picture} alt="" />}
      <span className="spot-cover-words" data-place={title} data-length={length}>
        <span className="spot-cover-title" data-script={scriptOf(main)}>{main}</span>
        {book.author && <span className="spot-cover-author">{book.author}</span>}
      </span>
    </span>
  );
}

/** Text that takes no more than its share of the window until the reader asks for all of it. */
function Clamped({ text, long, className }: { text: string; long: boolean; className: string }) {
  const [whole, setWhole] = useState(false);
  return (
    <p className={className} data-clamp={long && !whole ? "" : undefined}>
      <span>{text}</span>
      {long && (
        <button type="button" className="spot-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
          {whole ? "Less" : "More"}
        </button>
      )}
    </p>
  );
}

interface AddButtonProps {
  book: ShelfBook;
  /** The reader's copy, when they have one. */
  ownedId: string | undefined;
  add: Add | undefined;
  onAdd: () => void;
}

/** One button for the whole way: add the book, see it coming, open it. Focus stays on it throughout. */
function AddButton({ book, ownedId, add, onAdd }: AddButtonProps) {
  const link = useRef<HTMLAnchorElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pressed = useRef<string | null>(null);
  const bookId = ownedId ?? add?.bookId ?? undefined;
  const coming = add?.state === "waiting" || add?.state === "adding";

  useEffect(() => {
    // The button the reader pressed has become a link: focus goes with it, unless they have moved on.
    if (bookId && pressed.current === book.key && document.activeElement === document.body) link.current?.focus();
    if (bookId) pressed.current = null;
  }, [bookId, book.key]);

  if (bookId) {
    return (
      <Link ref={link} className="spot-add" href={`/book/${bookId}`} aria-label={`Open ${book.title}, in your library`}>
        <BookOpen size={18} aria-hidden="true" />
        Open book
      </Link>
    );
  }
  return (
    <button
      ref={button}
      type="button"
      className="spot-add"
      aria-label={coming ? undefined : `Add ${book.title} to my books`}
      // Not disabled, which would drop the focus that is on it.
      aria-disabled={coming || undefined}
      onClick={() => {
        if (coming) return;
        pressed.current = book.key;
        onAdd();
      }}
    >
      {coming ? <LoaderCircle className="spot-turning" size={18} aria-hidden="true" /> : <Plus size={18} aria-hidden="true" />}
      {add?.state === "waiting" ? "Next in line..." : add?.state === "adding" ? "Adding..." : add?.state === "failed" ? "Try again" : "Add to my books"}
    </button>
  );
}

interface SpotlightProps extends AddButtonProps {
  source: CollectionsSource | undefined;
  /** The source has been asked what the book is about: its room is kept, so nothing moves when the words come. */
  summaryComing: boolean;
  turn: Turn;
  /** Whether there is a book on either side. */
  before: boolean;
  after: boolean;
  onStep: (way: Turn) => void;
}

/** One book, large: its cover between the two arrows, and what a reader needs to choose it. */
export function Spotlight({ book, source, summaryComing, turn, before, after, onStep, ownedId, add, onAdd }: SpotlightProps) {
  const { main, sub } = headline(book.title);
  const provider = source?.displayName ?? "its source";
  const arrow = (way: Turn, there: boolean) => (
    <button type="button" className="spot-round" aria-label={way === "next" ? "Next book" : "Previous book"} aria-disabled={!there || undefined} onClick={() => there && onStep(way)}>
      {way === "next" ? <ArrowRight size={22} aria-hidden="true" /> : <ArrowLeft size={22} aria-hidden="true" />}
    </button>
  );
  return (
    <>
      <div className="spot-turn">
        {arrow("previous", before)}
        <SpotCover key={book.key} book={book} turn={turn} />
        {arrow("next", after)}
      </div>

      <div className="spot-say">
        <div key={book.key} className="spot-words">
          <h3 data-script={scriptOf(main)} data-long={main.length > 60 ? "very" : main.length > 30 ? "" : undefined} title={main.length > 60 ? main : undefined}>
            {main}
          </h3>
          {sub && <Clamped className="spot-sub" text={sub} long={sub.length > 110} />}
          {(book.author || book.edition) && (
            <p className="spot-byline">
              {book.author}
              {book.edition && <span className="spot-edition">{book.edition}</span>}
            </p>
          )}
          {book.summary && <Clamped className="spot-summary" text={book.summary} long={book.summary.length > 220} />}
          {summaryComing && <div className="spot-summary spot-coming" aria-hidden="true" />}
          {book.inside && <p className="spot-inside">Inside: {book.inside}</p>}
          {book.tags.length > 0 && (
            <ul className="spot-tags" aria-label="Kind of book">
              {book.tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          )}
        </div>
        <div className="spot-action">
          <AddButton book={book} ownedId={ownedId} add={add} onAdd={onAdd} />
          {ownedId || add?.bookId ? (
            <span className="spot-time">
              <Check size={16} aria-hidden="true" />
              In your library
            </span>
          ) : (
            book.words > 0 && (
              <span className="spot-time">
                <Clock size={16} aria-hidden="true" />
                {duration(minutes(book.words))}
                <span className="visually-hidden"> to read</span>
              </span>
            )
          )}
        </div>
        <p className="spot-add-news" role="status">
          {add?.state === "failed" ? add.message : ""}
          {add?.state === "adding" && <span className="visually-hidden">Adding {book.title}. This can take a minute.</span>}
          {add?.state === "added" && <span className="visually-hidden">{book.title} is in your library.</span>}
        </p>
        <p className="spot-terms">
          {source?.licence}{" "}
          {book.sourceUrl && (
            <a href={book.sourceUrl} target="_blank" rel="noreferrer">
              See it on {provider}
              <ExternalLink size={13} aria-hidden="true" />
            </a>
          )}
          {book.summary && book.summaryBy && <span className="spot-summary-by">{book.summaryBy}.</span>}
        </p>
      </div>
    </>
  );
}
