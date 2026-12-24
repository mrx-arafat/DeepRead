import { ArrowLeft, ArrowRight, Check, Clock, ExternalLink, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, TouchEvent } from "react";
import { Link } from "wouter";
import { classicSource, filterCategories, FREE_CLASSICS, UNNAMED } from "../../shared/catalog.ts";
import type { Classic } from "../../shared/catalog.ts";
import type { CollectionsSource, SourceEntry, SourceShelf } from "../../shared/collections.ts";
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
/** Typing this much before the sources are asked: two letters say a lot and spare the network the first one. */
const REMOTE_AT_LEAST = 2;
/** How long typing may go on before the sources are asked, so they are asked once, not per letter. */
const REMOTE_DEBOUNCE_MS = 350;
/** How many of a source's shelves are offered as chips; the rest are reached by typing. */
const SHELF_CHIPS = 12;

/** One strip section the window loaded beyond the featured list: a shelf to browse or a source's search answers. */
type ExtraSection = {
  key: string;
  title: string;
  /** The source's own licence line for its results. */
  licence?: string;
  /** The shop window a source shelf shows, for turning to its next page. */
  category?: string;
  /** The words the section answers, for its search hit pages. */
  for?: string;
  books: Classic[];
  cursor: string | null;
  source: string;
  kind: "shelf" | "hits";
};

function byline(book: Classic): string {
  if (!book.translator) return book.author;
  return `${book.author}, ${book.translator === UNNAMED ? "translator not named" : `translated by ${book.translator}`}`;
}

/** What is inside a volume, unless the summary has already named all of it. */
function insideOf(book: Classic): string | null {
  if (!book.includes || book.includes.split("; ").every((title) => book.summary.includes(title))) return null;
  return book.includes;
}

/** A result from any source as a card the window already knows how to draw; words stay unknown until it is added. */
export function intoClassic(entry: SourceEntry, source = "gutenberg", licence?: string): Classic {
  return {
    id: entry.id,
    title: entry.title,
    author: entry.author ?? "",
    translator: null,
    summary: entry.summary ?? "",
    includes: undefined,
    words: entry.words,
    ...(source !== "gutenberg" ? { source } : {}),
    sourceUrl: entry.sourceUrl,
    ...(licence ? { licence } : {}),
  };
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
 * The Collections window: one book at a time fills it, and the strip below holds the featured shelf and the books
 * of every source the server offers (Project Gutenberg's whole catalogue, the Internet Archive, Z-Library).
 * Typing searches every source at once; with the box empty the sources' own shelves show instead.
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
  const [sources, setSources] = useState<CollectionsSource[]>([]);
  const [shelves, setShelves] = useState<SourceShelf[]>([]);
  const [activeSource, setActiveSource] = useState("all");
  const [activeShelf, setActiveShelf] = useState<string | null>(null);
  // What the sources answered: shelves while the box is empty, search hits while it holds words.
  const [extra, setExtra] = useState<ExtraSection[]>([]);
  const [hunting, setHunting] = useState(false);
  const extending = useRef(false);

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    // Start on the window, not the search box: focusing that would raise the keyboard on a phone.
    box?.focus();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  // The sources describe themselves once, and the two biggest shelves load in behind an empty box.
  useEffect(() => {
    const controller = new AbortController();
    void api
      .collectionsSources(controller.signal)
      .then((list) => setSources(list))
      .catch(() => {});
    void api
      .collectionsShelves("gutenberg", controller.signal)
      .then((list) => setShelves(list))
      .catch(() => {});
    void api
      .collectionsBrowse("gutenberg", "new", undefined, controller.signal)
      .then((page) => showShelf("gutenberg", "new", "Newest arrivals", page.entries.map((entry) => intoClassic(entry, "gutenberg")), page.cursor, page.total ?? null))
      .catch(() => {});
    void api
      .collectionsBrowse("archive", "popular", undefined, controller.signal)
      .then((page) => showShelf("archive", "popular", "Most downloaded on the Internet Archive", page.entries.map((entry) => intoClassic(entry, "archive")), page.cursor, page.total ?? null))
      .catch(() => {});
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const showShelf = (source: string, category: string, title: string, books: Classic[], cursor: string | null, total: number | null) => {
    const section: ExtraSection = {
      key: `shelf:${source}:${category}`,
      title: total !== null ? `${title} - ${total.toLocaleString("en-US")} books` : title,
      category,
      source,
      kind: "shelf",
      books,
      cursor,
    };
    setExtra((current) => [...current.filter((item) => item.kind === "shelf" && item.source !== source), section]);
  };

  // Choosing a shelf chip loads that shelf alone in the strip.
  const pickShelf = (category: string, label: string) => {
    setActiveShelf(category);
    const controller = new AbortController();
    void api
      .collectionsBrowse("gutenberg", category, undefined, controller.signal)
      .then((page) => {
        const section: ExtraSection = {
          key: `shelf:gutenberg:${category}`,
          title: page.total != null ? `${label} - ${page.total.toLocaleString("en-US")} books` : label,
          category,
          source: "gutenberg",
          kind: "shelf",
          books: page.entries.map((entry) => intoClassic(entry)),
          cursor: page.cursor,
        };
        setExtra([section]);
      })
      .catch(() => {});
  };

  const matches = useMemo(() => {
    const local = filterCategories(FREE_CLASSICS.categories, query).filter((category) => category.books.length > 0);
    const shown = new Set(local.flatMap((category) => category.books.map((item) => item.id)));
    const wanted = query.trim();
    const sections = extra.filter((section) => (wanted === "" ? section.kind === "shelf" : section.kind === "hits"));
    for (const section of sections) {
      const books = section.books.filter((item) => !shown.has(item.id));
      for (const item of books) shown.add(item.id);
      if (books.length > 0) local.push({ name: section.title, subtitle: "", books });
    }
    return local;
  }, [query, extra]);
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

  // Every source is asked once the reader stops typing; with the box empty the shelves stand again.
  useEffect(() => {
    const wanted = query.trim();
    if (wanted.length < REMOTE_AT_LEAST) {
      setHunting(false);
      setExtra((current) => {
        const shelvesOnly = current.filter((section) => section.kind === "shelf");
        return shelvesOnly.length === current.length ? current : shelvesOnly;
      });
      return;
    }
    const controller = new AbortController();
    // Said from the first letter, so the window never claims that nothing matches before the sources were asked.
    setHunting(true);
    const timer = window.setTimeout(() => {
      api
        .collectionsSearchAll(wanted, activeSource, controller.signal)
        .then((answer) => {
          if (controller.signal.aborted) return;
          setExtra(
            answer.sections.map((section) => ({
              key: `hits:${section.source}`,
              title: section.total !== null ? `${section.displayName} - ${section.total.toLocaleString("en-US")} matches` : section.displayName,
              for: wanted,
              source: section.source,
              kind: "hits" as const,
              books: section.entries.map((entry) => intoClassic(entry, section.source, section.licence)),
              cursor: section.cursor,
            })),
          );
        })
        .catch(() => {})
        .finally(() => {
          if (!controller.signal.aborted) setHunting(false);
        });
    }, REMOTE_DEBOUNCE_MS);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, activeSource]);

  // Reaching the last book of a section turns to its next page, when it has one.
  const onLast = index === books.length - 1;
  useEffect(() => {
    if (!onLast || extending.current || !book) return;
    const wanted = query.trim();
    const section = extra.find((item) =>
      item.books.some((entry) => entry.id === book.id && (wanted === "" ? item.kind === "shelf" : item.kind === "hits" && item.for === wanted)),
    );
    if (!section || !section.cursor) return;
    extending.current = true;
    const controller = new AbortController();
    const asked = section.kind === "shelf" ? api.collectionsBrowse(section.source, section.category ?? null, section.cursor, controller.signal) : api.collectionsSearch(section.source, section.for ?? wanted, section.cursor, controller.signal);
    void asked
      .then((page) => {
        setExtra((current) =>
          current.map((item) => {
            if (item.key !== section.key) return item;
            const known = new Set(item.books.map((entry) => entry.id));
            const more = page.entries.map((entry) => intoClassic(entry, item.source)).filter((entry) => !known.has(entry.id));
            return { ...item, books: [...item.books, ...more], cursor: page.cursor };
          }),
        );
      })
      .catch(() => {})
      .finally(() => {
        extending.current = false;
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onLast, book?.id, extra, query]);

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
    setActiveShelf(null);
    searchInput.current?.focus();
  };

  const active = sources.find((source) => source.name === activeSource);
  const sourceLine = active ? `${active.displayName} from ${active.provider}` : activeSource === "all" && sources.length > 0 ? "Every source, searched at once" : `${FREE_CLASSICS.name} from ${FREE_CLASSICS.provider}`;
  const showingShelves = query.trim() === "" && (activeSource === "all" || activeSource === "gutenberg");
  const bookLicence = book?.licence ?? FREE_CLASSICS.licence;
  const bookLink = book?.sourceUrl ?? classicSource(book?.id ?? "");
  const bookProvider = book?.source === "archive" ? "Internet Archive" : book?.source === "zlib" ? "Z-Library" : "Project Gutenberg";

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
          <p id={sourceId}>{sourceLine}</p>
        </div>
        <div className="spot-search">
          <label className="visually-hidden" htmlFor={searchId}>
            Search every source by title, author, or story
          </label>
          <Search size={17} aria-hidden="true" />
          <input ref={searchInput} id={searchId} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search every source" autoComplete="off" />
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

      {sources.length > 0 && (
        <div className="spot-chips" role="group" aria-label="Sources">
          <button type="button" className="spot-chip" aria-pressed={activeSource === "all"} onClick={() => setActiveSource("all")}>
            Everything
          </button>
          {sources.map((source) => (
            <button
              key={source.name}
              type="button"
              className="spot-chip"
              title={source.note ?? undefined}
              aria-pressed={activeSource === source.name}
              onClick={() => setActiveSource(source.name)}
            >
              {source.displayName}
            </button>
          ))}
        </div>
      )}

      {showingShelves && shelves.length > 0 && (
        <div className="spot-chips spot-chips-shelves" role="group" aria-label="Shelves">
          <button type="button" className="spot-chip" aria-pressed={activeShelf === "new" || activeShelf === null} onClick={() => pickShelf("new", "Newest arrivals")}>
            Newest arrivals
          </button>
          {shelves.slice(0, SHELF_CHIPS).map((shelf) => (
            <button key={shelf.name} type="button" className="spot-chip" aria-pressed={activeShelf === shelf.name} onClick={() => pickShelf(shelf.name, shelf.name)}>
              {shelf.name}
            </button>
          ))}
        </div>
      )}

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
              {bookLicence}{" "}
              <a href={bookLink} target="_blank" rel="noreferrer">
                Source
                <span className="visually-hidden">
                  {" "}
                  of {book.title} on {bookProvider}
                </span>
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </p>
          </div>
        </div>
      ) : (
        <div className="spot-none">
          {hunting ? (
            <h3>Looking in every source...</h3>
          ) : (
            <>
              <h3>No book matches "{query.trim()}"</h3>
              <p>Try a shorter word, an author, or pick a shelf above.</p>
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
                    <li key={`${item.source ?? "gutenberg"}:${item.id}`}>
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
