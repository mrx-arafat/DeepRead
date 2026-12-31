import { ArrowLeft, LayoutGrid, Plus, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { CSSProperties, KeyboardEvent, TouchEvent } from "react";
import type { CollectionsSource, SourceShelf } from "../../../shared/collections.ts";
import { api } from "../../api.ts";
import { BookFiles } from "../BookFiles.tsx";
import { classicArt } from "../classicArt.ts";
import "./collections.css";
import { addToShelf, forgetAdded, readAdds, watchAdds } from "./adds.ts";
import { catalogIdOf, PICKED } from "./books.ts";
import type { ShelfBook } from "./books.ts";
import { addressOf, COLLECTIONS_PATH, offeredPlace, placeFrom, START, stepsOver } from "./place.ts";
import type { Place } from "./place.ts";
import { ResultsGrid } from "./ResultsGrid.tsx";
import type { Mark } from "./ResultsGrid.tsx";
import { ShelfPanel } from "./ShelfPanel.tsx";
import { listKey, longEnough, plainWords, Shelves, WORDS_AT_LEAST } from "./shelves.ts";
import type { List, Question, Shown } from "./shelves.ts";
import { Spotlight } from "./Spotlight.tsx";
import type { Turn } from "./Spotlight.tsx";
import { Strip } from "./Strip.tsx";
import type { Stretch } from "./Strip.tsx";

/** How far a finger travels sideways before it turns to another book. */
const SWIPE_PX = 48;
/** This close to the end of what is held, the next page is asked for. */
const NEAR_END = 8;
/** The address follows once the reader has stopped turning: Safari allows a page only so many changes of it. */
const ADDRESS_MS = 400;
/** A search of this many words may have found nothing because of one of them. */
const LONG_SEARCH = 3;
/** A book looked at this long is one to ask its source about. */
const DETAIL_MS = 350;

const shelvesStore = new Shelves({
  sources: () => api.collectionsSources(),
  shelves: (source) => api.collectionsShelves(source),
  browse: (source, shelf, cursor, signal) => api.collectionsBrowse(source, shelf, cursor, signal),
  search: (source, words, cursor, signal) => api.collectionsSearch(source, words, cursor, signal),
  book: (source, id) => api.collectionsBook(source, id),
});

const books = (count: number): string => (count === 1 ? "1 book" : `${count.toLocaleString("en-US")} books`);

/** Every list the window is showing, in the order the strip has them; none while it shows the picked books. */
export function questionsOf(place: Place, sources: CollectionsSource[] | null): Question[] {
  const words = plainWords(place.typed);
  if (words.length < WORDS_AT_LEAST) return place.shelf ? [{ source: place.shelf.source, shelf: place.shelf.name, words: "" }] : [];
  return (sources ?? [])
    .filter(({ name }) => (place.only ? name === place.only : true) && longEnough(name, words))
    .map(({ name }) => ({ source: name, shelf: null, words }));
}

/** What the window is showing, in one line for the eye and the screen reader alike. */
export function statusOf(at: number, lists: Pick<List, "source" | "state" | "books" | "total">[], label: string, nameOf: (source: string) => string, held: number): string {
  if (lists.length === 0) return `${label}: book ${at + 1} of ${held}`;
  const parts: string[] = [];
  let before = 0;
  for (const { source, state, books: own, total } of lists) {
    const here = at >= before && at < before + own.length;
    if (here) parts.unshift(`${label}: book ${(at - before + 1).toLocaleString("en-US")} of ${(total ?? own.length).toLocaleString("en-US")}${lists.length > 1 ? ` in ${nameOf(source)}` : ""}`);
    else if (state === "loading") parts.push(`${nameOf(source)} is still looking`);
    else if (state === "failed") parts.push(`${nameOf(source)} is not available`);
    else if (lists.length > 1) parts.push(`${books(total ?? own.length)} in ${nameOf(source)}`);
    before += own.length;
  }
  return parts.join(". ");
}

/**
 * What a source's answers hold while they are looked over as a grid: how many books, and which source is slow or silent.
 * A source that does not say how many it has, and has more to give, is counted by what has come from it so far.
 */
export function foundOf(lists: Pick<List, "source" | "state" | "books" | "total" | "cursor">[], label: string, nameOf: (source: string) => string): string {
  const open = ({ total, cursor }: Pick<List, "total" | "cursor">) => total === null && cursor !== null;
  const parts = lists.flatMap((list) => {
    const { source, state, books: own, total } = list;
    return state === "loading" ? [`${nameOf(source)} is still looking`]
      : state === "failed" ? [`${nameOf(source)} is not available`]
      : lists.length === 1 ? []
      : [`${books(total ?? own.length)}${open(list) ? " so far" : ""} in ${nameOf(source)}`];
  });
  const held = lists.reduce((sum, { books: own, total }) => sum + (total ?? own.length), 0);
  return [`${label}: ${lists.some(open) ? "at least " : ""}${books(held)}`, ...parts].join(". ");
}

function stretchesOf(lists: List[], nameOf: (source: string) => string, label: string, retry: () => void): Stretch[] {
  if (lists.length === 0) return PICKED.map(({ name, books: own }) => ({ key: name, name, books: own, tail: { kind: "none" } }));
  return lists.flatMap((list, index): Stretch[] => {
    const name = nameOf(list.source);
    const count = list.total === null ? "" : `, ${books(list.total)}`;
    const heading = list.shelf === null ? `${name}${count}` : `${label}${count}, ${name}`;
    const left = list.total === null ? null : list.total - list.books.length;
    const more = () => shelvesStore.more(list.key);
    const tail: Stretch["tail"] =
      list.state === "loading" ? { kind: "coming", words: `Looking in ${name}...` }
      : list.state === "failed" ? { kind: "failed", words: list.message, onRetry: retry }
      : list.more === "failed" ? { kind: "failed", words: list.message, onRetry: more }
      : list.more === "loading" ? { kind: "coming", words: "More on the way..." }
      // The last list goes on by itself as the reader nears its end; one with others after it waits to be asked.
      : list.cursor && index < lists.length - 1 ? { kind: "more", words: left ? `${left.toLocaleString("en-US")} more` : "More", onMore: more }
      : { kind: "none" };
    if (list.books.length === 0 && tail.kind === "none") return [];
    return [{ key: list.key, name: heading, books: list.books, tail }];
  });
}

/** What a search that found nothing says next: why a newer book is not among these, and the way to add it. */
export function NoMatch({ words, onFiles, onBack }: { words: string; onFiles: (files: File[]) => void; onBack: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <p>Collections holds free, mostly older books, so a newer one is best added as a file.</p>
      {words.split(" ").length >= LONG_SEARCH && <p>Or try fewer words, or only the writer's family name.</p>}
      <div className="spot-none-ways">
        <BookFiles ref={input} onFiles={onFiles} />
        <button type="button" className="spot-add" title="Add a PDF or EPUB book" onClick={() => input.current?.click()}>
          <Plus size={18} aria-hidden="true" /> Add a book
        </button>
        <button type="button" className="spot-add" data-second onClick={onBack}>
          Back to the shelves
        </button>
      </div>
    </>
  );
}

interface Props {
  /** Whose shelf the books go to. */
  reader: string;
  /** The reader's own books by their catalogue number, "1342" or "archive:emma00aust": the id each has on the shelf. */
  owned: ReadonlyMap<string, string>;
  /** Files of the reader's own, chosen here after a search that found nothing. The window has closed: they arrive on the shelf. */
  onFiles: (files: File[]) => void;
  onClose: () => void;
}

/**
 * The Collections window. The picked books fill it one at a time, with the rest of them in the strip below. A shelf of a
 * source, and what every source answered to the words typed, are a grid of covers to look over first: the one opened
 * from it fills the window in the same way, and Back comes back to the grid where it stood.
 */
export function CollectionsDialog({ reader, owned, onFiles, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const strip = useRef<{ focus: () => void }>(null);
  const grid = useRef<{ focus: () => void }>(null);
  /** How far down the grid stood when it last left the window, and which lists it showed then. */
  const stood = useRef({ asked: "", top: 0 });
  /** The book looked at large: the card the grid comes back to. */
  const back = useRef<string | null>(null);
  const chips = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const headingId = useId();
  const statusId = useId();
  const searchId = useId();

  const shown: Shown = useSyncExternalStore(shelvesStore.watch, shelvesStore.read, shelvesStore.read);
  const adds = useSyncExternalStore(watchAdds, readAdds, readAdds);
  const [asPut, setPlace] = useState<Place>(() => (typeof location === "undefined" ? START : placeFrom(location.search)));
  const [turn, setTurn] = useState<Turn>("next");
  const [allShelves, setAllShelves] = useState(false);

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    // Start on the window, not the search box: focusing that would raise the keyboard on a phone.
    box?.focus();
    return () => {
      if (box?.open) box.close();
    };
  }, []);
  useEffect(() => {
    void shelvesStore.open();
    return forgetAdded;
  }, []);

  const { sources, shelves } = shown;
  const place = useMemo(() => offeredPlace(asPut, sources), [asPut, sources]);
  const sourceOf = (name: string) => sources?.find((source) => source.name === name);
  const nameOf = (name: string) => sourceOf(name)?.displayName ?? name;
  const questions = questionsOf(place, sources);
  const asked = questions.map(listKey).join("\n");
  const want = () => shelvesStore.want(questions);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(want, [asked]);

  const words = plainWords(place.typed);
  const searching = words.length >= WORDS_AT_LEAST;
  const shelf = place.shelf && shelves.get(place.shelf.source)?.find((each) => each.name === place.shelf!.name);
  const label = searching ? `"${place.typed.trim()}"` : place.shelf ? (shelf?.label ?? "This shelf") : "Picked for you";
  const lists = useMemo(() => asked.split("\n").flatMap((key) => shown.lists.get(key) ?? []), [asked, shown.lists]);
  // Between a new question and the window's first look at it, it is as good as on its way.
  const picked = !searching && !place.shelf;
  // What a source answers is looked over as a grid, until the reader opens one book of it.
  const listing = !picked && place.book === null;
  const opened = !picked && place.book !== null;
  if (opened) back.current = place.book;
  const stretches = useMemo(() => (picked || lists.length > 0 ? stretchesOf(lists, nameOf, label, want) : []), [picked, lists, label, sources]);
  const all = useMemo(() => stretches.flatMap((stretch) => stretch.books), [stretches]);

  const isOwned = (book: ShelfBook): boolean => owned.has(catalogIdOf(book));
  // Until the reader turns to a book it is the first: of the picked ones, the first they do not have. It was chosen when
  // the window opened, so that adding it does not turn the page.
  const [firstPicked] = useState(() => PICKED.flatMap((category) => category.books).find((book) => !isOwned(book))?.key ?? null);
  const wanted = place.book ?? (picked ? firstPicked : null);
  const found = wanted ? all.findIndex((book) => book.key === wanted) : 0;
  // A book named by the address may be further along its shelf than has been fetched.
  const lone = place.book && found === -1 ? shown.details.get(place.book) : undefined;
  const at = lone ? -1 : Math.max(0, found);
  const bare = listing ? undefined : (lone ?? all[at]);
  const summary = bare && !bare.summary ? shown.details.get(bare.key) : undefined;
  // Only the sources with shelves of their own say little about a book until they are asked.
  const askable = Boolean(bare && !bare.summary && sourceOf(bare.source)?.browses);
  const book = bare && summary ? { ...bare, summary: summary.summary, summaryBy: summary.summaryBy } : bare;

  // A book's colours stay while the next choice is on its way, so the window does not blink.
  const lastKey = useRef(firstPicked ?? "");
  if (book) lastKey.current = book.key;
  const art = classicArt(lastKey.current);

  const looking = lists.some((list) => list.state === "loading") || (searching && sources === null && !shown.failed);
  const opening = looking || (place.shelf !== null && lists.length === 0 && !shown.failed);
  const failed = lists.find((list) => list.state === "failed");
  // With no book to show, one sentence says why, large in its place and in the status line.
  const instead = opening
    ? searching ? `Looking for ${label}...` : "Opening the shelf..."
    : (failed?.message ?? shown.failed) ?? (questions.length === 0 ? `Type one more letter to search${place.only ? ` ${nameOf(place.only)}` : ""}.` : `No book matches ${label}`);
  const status = listing && all.length > 0 ? foundOf(lists, label, nameOf) : !book ? instead : at >= 0 ? statusOf(at, lists, label, nameOf, all.length) : book.title;

  useEffect(() => {
    if (!place.book || found !== -1 || all.length === 0) return;
    const [, source, id] = /^([^:]+):(.+)$/s.exec(place.book)!;
    shelvesStore.detail({ key: place.book, source: source!, id: id! });
  }, [place.book, found, all.length]);

  useEffect(() => {
    if (stage.current) stage.current.scrollTop = 0;
    if (!bare || !askable) return;
    const timer = setTimeout(() => shelvesStore.detail(bare), DETAIL_MS);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bare?.key, askable]);

  useEffect(() => {
    const timer = setTimeout(() => {
      const address = addressOf(place);
      if (location.pathname + location.search !== address) history.replaceState(history.state, "", address);
    }, ADDRESS_MS);
    return () => clearTimeout(timer);
  }, [place]);

  // The pressed chip in sight: a shelf picked from the panel, or named by the address, may be far along the row.
  useEffect(() => {
    const row = chips.current;
    const chip = row?.querySelector<HTMLElement>('[aria-pressed="true"]');
    if (!row || !chip) return;
    const start = chip.offsetLeft - row.scrollLeft;
    if (start < 0 || start + chip.offsetWidth > row.clientWidth) row.scrollLeft = chip.offsetLeft - (row.clientWidth - chip.offsetWidth) / 2;
  }, [place.shelf, place.only, searching, shelves]);

  const last = lists.at(-1);
  const onEnd = () => {
    if (last && last.more === "idle") shelvesStore.more(last.key);
  };
  const more = last?.cursor && last.more !== "failed";
  useEffect(() => {
    // The grid asks for more as its own end comes near.
    if (!listing && at >= all.length - NEAR_END) onEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listing, at, all.length, last?.cursor]);

  // Back and Forward go between the grid and the book opened from it.
  useEffect(() => {
    const onPop = () => location.pathname === COLLECTIONS_PATH && setPlace(placeFrom(location.search));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  // The card that was pressed is gone, and the focus with it: the window takes it, where the arrow keys turn the books.
  useLayoutEffect(() => {
    if (opened && !dialog.current?.contains(document.activeElement)) dialog.current?.focus();
  }, [opened]);
  // The grid has come back to its card once: closing the list of shelves over it must not send the focus there again.
  useEffect(() => {
    if (listing) back.current = null;
  }, [listing]);

  const pick = (index: number) => {
    const next = all[index];
    if (!next) return;
    setTurn(index < at ? "previous" : "next");
    setPlace((now) => ({ ...now, book: next.key }));
  };
  // From the last of them round to the first, unless there are more to come.
  const round = all.length > 1 && !more && !looking;
  const before = at > 0 || round;
  const after = at < all.length - 1 || round;
  const step = (way: Turn) => {
    if (way === "next" ? !after : !before) return;
    pick((at + (way === "next" ? 1 : -1) + all.length) % all.length);
    // From the keyboard the reader sees the strip move: focus on it goes along.
    setTurn(way);
  };
  /** A book of the grid, large. One step on in the page's history, so that Back comes back to the grid. */
  const open = (index: number) => {
    const next = all[index];
    if (!next) return;
    const here = addressOf(place);
    if (location.pathname + location.search !== here) history.replaceState(history.state, "", here);
    history.pushState({ ...(history.state as object | null), over: stepsOver(history.state) + 1 }, "", addressOf({ ...place, book: next.key }));
    setTurn("next");
    setPlace((now) => ({ ...now, book: next.key }));
  };
  /** From the book to the grid it was opened from. A book the address named has no step to go back over. */
  const toList = () => {
    if (stepsOver(history.state) > 0) history.back();
    else setPlace((now) => ({ ...now, book: null }));
  };
  const markOf = (each: ShelfBook): Mark => {
    if (isOwned(each)) return "have";
    const add = adds.get(each.key);
    if (add?.reader !== reader) return null;
    return add.bookId ? "have" : add.state === "waiting" || add.state === "adding" ? "coming" : null;
  };
  const choose = (next: Partial<Place>) => {
    back.current = null;
    setAllShelves(false);
    setPlace((now) => ({ ...now, book: null, ...next }));
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (allShelves || listing || event.target instanceof HTMLInputElement || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    step(event.key === "ArrowRight" ? "next" : "previous");
  };
  useEffect(() => {
    if (document.activeElement?.closest(".spot-reel ul")) strip.current?.focus();
  }, [at]);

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
    choose({ typed: "", only: null });
    searchInput.current?.focus();
  };

  // The row of shelves: the picked books, each source's front shelves, and the one chosen when it is not among them.
  const front = (sources ?? []).flatMap(({ name }) => (shelves.get(name) ?? []).filter((each) => each.front).map((each) => ({ source: name, shelf: each })));
  const isShelf = (source: string, name: string) => place.shelf?.source === source && place.shelf.name === name;
  if (place.shelf && shelf && !front.some((each) => isShelf(each.source, each.shelf.name))) front.unshift({ source: place.shelf.source, shelf });
  const every = (sources ?? []).flatMap(({ name, displayName }) => (shelves.has(name) ? [{ source: name, name: displayName, shelves: shelves.get(name) as SourceShelf[] }] : []));

  const chip = (key: string, pressed: boolean, name: string, onClick: () => void, note?: string | null) => (
    <button key={key} type="button" className="spot-chip" aria-pressed={pressed} title={note ?? undefined} onClick={onClick}>
      {name}
    </button>
  );
  const foundIn = (source: string): string => {
    const list = shown.lists.get(listKey({ source, shelf: null, words }));
    return list?.state === "ready" && list.total !== null ? `${nameOf(source)} ${list.total.toLocaleString("en-US")}` : nameOf(source);
  };

  return (
    // Closed through the element first, so the browser hands focus back to the button that opened it.
    <dialog
      ref={dialog}
      className="shelf-dialog spotlight"
      style={{ "--spot-paper": art.paper, "--spot-ink": art.ink } as CSSProperties}
      tabIndex={-1}
      aria-labelledby={headingId}
      aria-describedby={statusId}
      onClose={onClose}
      onCancel={(event) => {
        // Escape goes back one step at a time: from the list of shelves, then from a book to its grid, then out.
        if (!allShelves && !opened) return;
        event.preventDefault();
        if (allShelves) setAllShelves(false);
        else toList();
      }}
      onKeyDown={onKeyDown}
    >
      {art.picture && <img key={lastKey.current} className="spot-backdrop" data-place={art.title} src={art.picture} alt="" />}

      <header className="spot-header">
        <div className="spot-name">
          <h2 id={headingId}>Collections</h2>
          <p id={statusId} role="status">
            {status}
          </p>
        </div>
        <div className="spot-search">
          <label className="visually-hidden" htmlFor={searchId}>
            Search books by title, author, or subject
          </label>
          <Search size={17} aria-hidden="true" />
          <input
            ref={searchInput}
            id={searchId}
            type="search"
            value={place.typed}
            onChange={(event) => choose({ typed: event.target.value })}
            placeholder="Search books"
            enterKeyHint="search"
            onKeyDown={(event) => {
              // The answers are under the keyboard on a phone: the search key puts it away.
              if (event.key === "Enter") event.currentTarget.blur();
              if (event.key !== "ArrowDown" || !listing) return;
              event.preventDefault();
              grid.current?.focus();
            }}
            autoComplete="off"
          />
          {place.typed && (
            <button type="button" aria-label="Clear search" onClick={clearSearch}>
              <X size={16} aria-hidden="true" />
            </button>
          )}
        </div>
        <button type="button" className="spot-round" aria-label="Close collections" onClick={() => dialog.current?.close()}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>

      <div className="spot-ways">
        {opened && (
          <button type="button" className="spot-chip spot-back" onClick={toList}>
            <ArrowLeft size={15} aria-hidden="true" />
            {searching ? "Back to results" : "Back to the shelf"}
          </button>
        )}
        <div ref={chips} className="spot-chips" role="group" aria-label={searching ? "Where to look" : "Shelves"}>
          {searching ? (
            <>
              {chip("everywhere", place.only === null, "All", () => choose({ only: null }))}
              {(sources ?? []).map(({ name, note }) => chip(name, place.only === name, foundIn(name), () => choose({ only: name }), note))}
            </>
          ) : (
            <>
              {every.length > 0 && (
                <button type="button" className="spot-chip spot-chip-all" aria-expanded={allShelves} onClick={() => setAllShelves(!allShelves)}>
                  <LayoutGrid size={15} aria-hidden="true" />
                  All shelves
                </button>
              )}
              {chip("picked", place.shelf === null, "Picked for you", () => choose({ shelf: null }))}
              {front.map(({ source, shelf: each }) =>
                chip(`${source}/${each.name}`, isShelf(source, each.name), each.label, () => choose({ shelf: { source, name: each.name } }), `${books(each.count)}, ${nameOf(source)}`),
              )}
            </>
          )}
        </div>
      </div>

      {allShelves ? (
        <ShelfPanel all={every} chosen={place.shelf} onPick={(source, name) => choose({ shelf: { source, name } })} />
      ) : listing && all.length > 0 ? (
        <ResultsGrid
          // A new question starts at its top; the same one finds the grid where it stood.
          key={asked}
          ref={grid}
          stretches={stretches}
          markOf={markOf}
          top={stood.current.asked === asked ? stood.current.top : 0}
          back={back.current}
          onOpen={open}
          onEnd={onEnd}
          onLeave={(top) => (stood.current = { asked, top })}
        />
      ) : book ? (
        <div ref={stage} className="spot-stage" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
          <Spotlight
            book={book}
            source={sourceOf(book.source)}
            summaryComing={askable && !shown.details.has(book.key)}
            turn={turn}
            before={before}
            after={after}
            onStep={step}
            ownedId={owned.get(catalogIdOf(book))}
            add={adds.get(book.key)?.reader === reader ? adds.get(book.key) : undefined}
            onAdd={() => addToShelf(book, reader)}
          />
        </div>
      ) : (
        <div className="spot-none">
          <h3>{instead}</h3>
          {opening ? null : failed || shown.failed ? (
            <button type="button" className="spot-add" onClick={() => (failed ? want() : void shelvesStore.open())}>
              Try again
            </button>
          ) : searching && questions.length > 0 ? (
            <NoMatch
              words={words}
              onFiles={(files) => {
                if (files.length === 0) return;
                dialog.current?.close();
                onFiles(files);
              }}
              onBack={clearSearch}
            />
          ) : place.shelf && (
            <button type="button" className="spot-add" onClick={() => choose({ shelf: null })}>
              Back to the shelves
            </button>
          )}
        </div>
      )}

      {!allShelves && !listing && (all.length > 0 || opening) && <Strip ref={strip} stretches={stretches} at={at} isOwned={isOwned} onPick={pick} onEnd={onEnd} />}
    </dialog>
  );
}
