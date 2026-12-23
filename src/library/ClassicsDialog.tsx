import { ArrowLeft, ArrowRight, Check, Clock, ExternalLink, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, TouchEvent } from "react";
import { Link } from "wouter";
import { classicSource, filterCategories, FREE_CLASSICS, UNNAMED } from "../../shared/catalog.ts";
import type { Classic } from "../../shared/catalog.ts";
import type { SourceEntry } from "../../shared/collections.ts";
import { api } from "../api.ts";
import { minutes } from "../reader/book.ts";
import { duration } from "./bookText.ts";
import { classicArt } from "./classicArt.ts";
import "./classics.css";

interface Props {
  onAdd: (book: Classic) => void;
  onClose: () => void;
  /** The reader's own books that came from this list: classic number to book id. */
  owned?: ReadonlyMap<string, string>;
}

type Turn = "next" | "previous";

const ALL_BOOKS = FREE_CLASSICS.categories.flatMap((category) => category.books);
/** How far a finger travels sideways before it turns to another book. */
const SWIPE_PX = 48;
/** The section the search results from the whole catalogue sit under, after the curated ones. */
const WHOLE_CATALOGUE = "From the whole catalogue";
/** Typing this much before the catalogue is asked: three letters already say a lot and spare the network the rest. */
const REMOTE_AT_LEAST = 3;
/** How long typing may go on before the catalogue is asked, so it is asked once, not per letter. */
const REMOTE_DEBOUNCE_MS = 400;

function byline(book: Classic): string {
  if (!book.translator) return book.author;
  return `${book.author}, ${book.translator === UNNAMED ? "translator not named" : `translated by ${book.translator}`}`;
}

/** What is inside a volume, unless the summary has already named all of it. */
function insideOf(book: Classic): string | null {
  if (!book.includes || book.includes.split("; ").every((title) => book.summary.includes(title))) return null;
  return book.includes;
}

/** A result from the catalogue as a card the window already knows how to draw; words stay unknown until it is added. */
export function intoClassic(entry: SourceEntry): Classic {
  return { id: entry.id, title: entry.title, author: entry.author ?? "", translator: null, summary: entry.summary ?? "", includes: undefined, words: entry.words };
}

/** The book's drawn cover, lettered here so its title stays real, sharp text at every size. */
function SpotCover({ book, turn }: { book: Classic; turn: Turn }) {
  const { picture, title } = classicArt(book.id);
  const length = book.title.length <= 18 ? "short" : book.title.length <= 34 ? "medium" : "long";
  return (
    <span className="spot-cover" data-turn={turn} aria-hidden="true">
      {picture && <img src={picture} alt="" />}
      <span className="spot-cover-words" data-place={title} data-length={length}>
        <span className="spot-cover-title">{book.title}</span>
        <span className="spot-cover-author">{book.author}</span>
      </span>
    </span>
  );
}

/**
 * The Collections window: one book at a time fills it, in that book's own colours, and the strip below holds the rest of
 * the source (today the free classics) by category.
 */
export function ClassicsDialog({ onAdd, onClose, owned }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const reel = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const headingId = useId();
  const sourceId = useId();
  const searchId = useId();

  // Opens on the first book the reader does not have yet.
  const [chosen, setChosen] = useState(() => (ALL_BOOKS.find((book) => !owned?.has(book.id)) ?? ALL_BOOKS[0])?.id);
  const [turn, setTurn] = useState<Turn>("next");
  const [query, setQuery] = useState("");
  // The whole catalogue's answers for the query: a page of them, then more as the reader keeps turning.
  const [far, setFar] = useState<{ for: string; books: Classic[]; cursor: string | null }>({ for: "", books: [], cursor: null });
  const [hunting, setHunting] = useState(false);

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    // Start on the window, not the search box: focusing that would raise the keyboard on a phone.
    box?.focus();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  const matches = useMemo(() => {
    const local = filterCategories(FREE_CLASSICS.categories, query).filter((category) => category.books.length > 0);
    // The catalogue's answers come last, under their own heading, so the curated shelf keeps its place.
    const shown = new Set(local.flatMap((category) => category.books.map((item) => item.id)));
    const others = far.books.filter((item) => !shown.has(item.id));
    if (others.length > 0) local.push({ name: WHOLE_CATALOGUE, subtitle: "Everything else Project Gutenberg offers", books: others });
    return local;
  }, [query, far]);
  const books = matches.flatMap((category) => category.books);
  const index = Math.max(0, books.findIndex((book) => book.id === chosen));
  const book = books[index];
  const art = classicArt(book?.id ?? "");
  const bookId = book && owned?.get(book.id);
  const inside = book && insideOf(book);

  // Keep the book in the spotlight in sight in the strip. Set by hand: iOS 15 cannot centre with scrollIntoView.
  useEffect(() => {
    const strip = reel.current;
    const thumb = strip?.querySelector<HTMLElement>('[aria-current="true"]');
    if (strip && thumb) strip.scrollLeft = thumb.offsetLeft - (strip.clientWidth - thumb.offsetWidth) / 2;
    if (stage.current) stage.current.scrollTop = 0;
  }, [book?.id]);

  // The whole catalogue is asked once the reader stops typing, and again as they keep turning onto its last page.
  // A search that lost the race (the reader typed on) is simply abandoned: the newer answer replaces it.
  useEffect(() => {
    const wanted = query.trim();
    if (wanted.length < REMOTE_AT_LEAST) {
      setFar({ for: "", books: [], cursor: null });
      setHunting(false);
      return;
    }
    const controller = new AbortController();
    // Said from the first letter, so the window never claims that nothing matches before the catalogue was asked.
    setHunting(true);
    const timer = window.setTimeout(() => {
      api.collectionsSearch("gutenberg", wanted, undefined, controller.signal)
        .then((page) => setFar({ for: wanted, books: page.entries.map(intoClassic), cursor: page.cursor }))
        .catch(() => {
          // The answers of the search before are not answers to this one.
          if (!controller.signal.aborted) setFar({ for: "", books: [], cursor: null });
        })
        .finally(() => {
          if (!controller.signal.aborted) setHunting(false);
        });
    }, REMOTE_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query]);

  // Reaching the catalogue's last answer asks for the page after, until the catalogue has no more.
  const onLast = index === books.length - 1;
  useEffect(() => {
    const wanted = query.trim();
    if (!far.cursor || far.for !== wanted || !onLast) return;
    const controller = new AbortController();
    api.collectionsSearch("gutenberg", wanted, far.cursor, controller.signal)
      .then((page) =>
        setFar((current) => {
          if (current.for !== wanted) return current;
          const known = new Set(current.books.map((item) => item.id));
          return { for: wanted, books: [...current.books, ...page.entries.map(intoClassic).filter((item) => !known.has(item.id))], cursor: page.cursor };
        }),
      )
      .catch(() => {});
    return () => controller.abort();
  }, [far, onLast, query]);

  const show = (next: Classic | undefined, way: Turn) => {
    if (!next) return;
    setTurn(way);
    setChosen(next.id);
  };
  const step = (way: Turn) => show(books[(index + (way === "next" ? 1 : -1) + books.length) % books.length], way);

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    step(event.key === "ArrowRight" ? "next" : "previous");
  };
  const onTouchStart = (event: TouchEvent) => {
    const finger = event.touches.length === 1 ? event.touches[0] : undefined;
    touch.current = finger ? { x: finger.clientX, y: finger.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const from = touch.current;
    const finger = event.changedTouches[0];
    touch.current = null;
    if (!from || !finger) return;
    const across = finger.clientX - from.x;
    if (Math.abs(across) < SWIPE_PX || Math.abs(across) < 1.5 * Math.abs(finger.clientY - from.y)) return;
    step(across < 0 ? "next" : "previous");
  };
  const clearSearch = () => {
    setQuery("");
    searchInput.current?.focus();
  };

  return (
    // Closed through the element first, so the browser hands focus back to the button that opened it.
    <dialog
      ref={dialog}
      className="shelf-dialog spotlight"
      style={{ "--spot-paper": art.paper, "--spot-ink": art.ink } as CSSProperties}
      tabIndex={-1}
      aria-labelledby={headingId}
      aria-describedby={sourceId}
      onClose={onClose}
      onKeyDown={onKeyDown}
    >
      {art.picture && <img key={book?.id} className="spot-backdrop" data-place={art.title} src={art.picture} alt="" />}

      <header className="spot-header">
        <div className="spot-name">
          <h2 id={headingId}>Collections</h2>
          <p id={sourceId}>
            {FREE_CLASSICS.name} from {FREE_CLASSICS.provider}
          </p>
        </div>
        <div className="spot-search">
          <label className="visually-hidden" htmlFor={searchId}>
            Search by title, author, or story
          </label>
          <Search size={17} aria-hidden="true" />
          <input ref={searchInput} id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search" autoComplete="off" />
          {query && (
            <button type="button" aria-label="Clear search" onClick={clearSearch}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <button type="button" className="spot-round" aria-label="Close collections" onClick={() => dialog.current?.close()}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>

      <p className="visually-hidden" role="status">
        {book ? `Book ${index + 1} of ${books.length}: ${book.title}` : "No book matches"}
      </p>

      {book ? (
        <div ref={stage} className="spot-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <div className="spot-turn">
            <button type="button" className="spot-round" aria-label="Previous book" disabled={books.length < 2} onClick={() => step("previous")}>
              <ArrowLeft size={22} aria-hidden="true" />
            </button>
            <SpotCover key={book.id} book={book} turn={turn} />
            <button type="button" className="spot-round" aria-label="Next book" disabled={books.length < 2} onClick={() => step("next")}>
              <ArrowRight size={22} aria-hidden="true" />
            </button>
          </div>

          <div key={book.id} className="spot-say">
            <h3 data-long={book.title.length > 30 ? "" : undefined}>{book.title}</h3>
            {(book.author || book.translator) && <p className="spot-byline">{byline(book)}</p>}
            {book.summary.trim() !== "" && <p className="spot-summary">{book.summary}</p>}
            {inside && <p className="spot-inside">Inside: {inside}</p>}
            <div className="spot-action">
              {bookId ? (
                <Link className="spot-add spot-owned" href={`/book/${bookId}`} aria-label={`In library: open ${book.title}`}>
                  <Check size={18} aria-hidden="true" />
                  In library
                </Link>
              ) : (
                <button
                  type="button"
                  className="spot-add"
                  aria-label={`Add ${book.title} to my books`}
                  onClick={() => {
                    dialog.current?.close();
                    onAdd(book);
                  }}
                >
                  <Plus size={18} aria-hidden="true" />
                  Add to my books
                </button>
              )}
              {book.words > 0 && (
                <span className="spot-time">
                  <Clock size={16} aria-hidden="true" />
                  {duration(minutes(book.words))}
                  <span className="visually-hidden"> to read</span>
                </span>
              )}
            </div>
            <p className="spot-terms">
              {FREE_CLASSICS.licence}{" "}
              <a href={classicSource(book.id)} target="_blank" rel="noreferrer">
                Source
                <span className="visually-hidden"> of {book.title} on Project Gutenberg</span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </p>
          </div>
        </div>
      ) : (
        <div className="spot-none">
          {hunting ? (
            <h3>Looking in the whole catalogue...</h3>
          ) : (
            <>
              <h3>No book matches "{query.trim()}"</h3>
              <p>Try a shorter word, an author, or the name of a story.</p>
              <button type="button" className="spot-add" onClick={clearSearch}>
                Show every book
              </button>
            </>
          )}
        </div>
      )}

      {books.length > 0 && (
        <nav ref={reel} className="spot-reel" aria-label="Every book, by category">
          {matches.map((category) => (
            <section key={category.name} aria-label={category.name}>
              <h4>{category.name}</h4>
              <ul>
                {category.books.map((item) => {
                  const { picture, paper } = classicArt(item.id);
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        title={item.title}
                        aria-label={owned?.has(item.id) ? `${item.title}, in library` : item.title}
                        aria-current={item === book ? "true" : undefined}
                        style={{ background: paper }}
                        onClick={() => show(item, books.indexOf(item) < index ? "previous" : "next")}
                      >
                        {picture && <img src={picture} alt="" loading="lazy" />}
                        {owned?.has(item.id) && (
                          <span className="spot-have" aria-hidden="true">
                            <Check size={11} strokeWidth={3} />
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </nav>
      )}
    </dialog>
  );
}
