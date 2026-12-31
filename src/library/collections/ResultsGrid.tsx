import { Check } from "lucide-react";
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, FocusEvent, KeyboardEvent, MouseEvent, Ref } from "react";
import { classicArt } from "../classicArt.ts";
import { headline, scriptOf } from "./books.ts";
import type { ShelfBook } from "./books.ts";
import type { Stretch } from "./Strip.tsx";

/** Whether the reader has the book: on their shelf, or on its way there. */
export type Mark = "have" | "coming" | null;

/** Where a card stands on the page: enough to tell which cards share a row. */
export interface Spot {
  left: number;
  top: number;
}

/**
 * The card a key goes to from the one at `at`, or null when the key moves nothing. The rows may differ in length, and a
 * new list starts a new row, so up and down go by where the cards stand: to the nearest row, and the card most nearly
 * in line there. At an edge it stays where it is.
 */
export function cardFrom(spots: Spot[], at: number, key: string): number | null {
  const last = spots.length - 1;
  if (key === "Home") return 0;
  if (key === "End") return last;
  if (key === "ArrowRight") return Math.min(at + 1, last);
  if (key === "ArrowLeft") return Math.max(at - 1, 0);
  const here = spots[at];
  if (!here || (key !== "ArrowDown" && key !== "ArrowUp")) return null;
  const way = key === "ArrowDown" ? 1 : -1;
  let to = at;
  for (let other = at + way; other >= 0 && other <= last; other += way) {
    const spot = spots[other]!;
    if (Math.abs(spot.top - here.top) < 1) continue;
    if (to !== at && Math.abs(spot.top - spots[to]!.top) >= 1) break;
    if (to === at || Math.abs(spot.left - here.left) < Math.abs(spots[to]!.left - here.left)) to = other;
  }
  return to;
}

/** Cards standing where books are on their way. */
const GHOSTS = 3;
/** This far before the last cards come into sight, the next ones are asked for. */
const AHEAD = "0px 0px 800px 0px";
/** A card with this much of it showing is in sight: the grid need not move to show it. */
const SHOWS_PX = 44;

interface CardProps {
  book: ShelfBook;
  at: number;
  /** The one card Tab stops at; the arrow keys go on from there. */
  stop: boolean;
  mark: Mark;
  onOpen: (at: number) => void;
}

const Card = memo(function Card({ book, at, stop, mark, onOpen }: CardProps) {
  const { picture, paper, ink, title } = classicArt(book.key);
  const { main } = headline(book.title);
  const longest = Math.max(...main.split(/[\s-]+/).map((word) => word.length));
  const said = [book.title, book.author && `by ${book.author}`, book.edition, mark === "have" ? "in your library" : mark === "coming" ? "being added" : null];
  return (
    <li>
      <button type="button" className="spot-card" data-at={at} tabIndex={stop ? 0 : -1} aria-label={said.filter(Boolean).join(", ")} onClick={() => onOpen(at)}>
        <span className="spot-card-cover" style={{ "--tile-paper": paper, "--tile-ink": ink } as CSSProperties} aria-hidden="true">
          {picture && <img src={picture} alt="" loading="lazy" decoding="async" />}
          <span className="spot-tile-title" data-place={title} data-script={scriptOf(main)} data-small={main.length > 30 || undefined} style={{ "--longest": longest } as CSSProperties}>
            {main}
          </span>
          {mark === "have" && (
            <span className="spot-have">
              <Check size={11} strokeWidth={3} />
            </span>
          )}
        </span>
        <span className="spot-card-title">{book.title}</span>
        {book.author && <span className="spot-card-line">{book.author}</span>}
        {book.edition && <span className="spot-card-line">{book.edition}</span>}
        {mark && <span className="spot-card-mark">{mark === "have" ? "In your library" : "Adding..."}</span>}
      </button>
    </li>
  );
});

interface ResultsGridProps {
  stretches: Stretch[];
  markOf: (book: ShelfBook) => Mark;
  /** How far down it stood when the reader last left it. */
  top: number;
  /** The book the reader comes back from, large: its card takes the focus. */
  back: string | null;
  onOpen: (at: number) => void;
  /** The last cards have come near. */
  onEnd: () => void;
  /** It is leaving the window, this far down. */
  onLeave: (top: number) => void;
  ref?: Ref<{ focus: () => void }>;
}

/**
 * Every book a source answered with, as covers to look over: each list under its own heading, which stays in sight
 * while its books go by.
 */
export function ResultsGrid({ stretches, markOf, top, back, onOpen, onEnd, onLeave, ref }: ResultsGridProps) {
  const box = useRef<HTMLDivElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const down = useRef(top);
  const count = stretches.reduce((sum, stretch) => sum + stretch.books.length, 0);
  // Where the reader came back from, as it was when the grid came: later answers do not move the focus again.
  const [from] = useState(() => (back ? stretches.flatMap((stretch) => stretch.books).findIndex((book) => book.key === back) : -1));
  const [stop, setStop] = useState(Math.max(from, 0));
  const latest = useRef({ onOpen, onEnd, onLeave });
  latest.current = { onOpen, onEnd, onLeave };
  const [open] = useState(() => (at: number) => latest.current.onOpen(at));

  const cards = () => [...(box.current?.querySelectorAll<HTMLElement>("button[data-at]") ?? [])];
  useImperativeHandle(ref, () => ({ focus: () => cards()[Math.min(stop, count - 1)]?.focus() }));

  // Back where it stood before it is seen, so the reader finds the card they opened under their eyes.
  useLayoutEffect(() => {
    const scroller = box.current;
    if (!scroller) return;
    scroller.scrollTop = top;
    const card = back ? cards()[Math.max(from, 0)] : undefined;
    if (card) {
      card.focus({ preventScroll: true });
      // The grid moves only for a book turned to since, which is out of its sight: under the heading counts as out.
      const { top: high, bottom: low } = card.getBoundingClientRect();
      const sight = scroller.getBoundingClientRect();
      const shows = Math.min(low, sight.bottom) - Math.max(high, sight.top + (parseFloat(getComputedStyle(card).scrollMarginTop) || 0));
      if (from >= 0 && shows < SHOWS_PX) card.scrollIntoView({ block: "nearest" });
    }
    return () => latest.current.onLeave(down.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Asked again whenever more have come: on a tall screen the end may still be in sight.
  const tails = stretches.map((stretch) => stretch.tail.kind).join();
  useEffect(() => {
    if (!end.current || typeof IntersectionObserver === "undefined") return;
    const watcher = new IntersectionObserver(([entry]) => entry?.isIntersecting && latest.current.onEnd(), { root: box.current, rootMargin: AHEAD });
    watcher.observe(end.current);
    return () => watcher.disconnect();
  }, [count, tails]);

  const cardOf = (target: EventTarget): HTMLElement | null => (target instanceof HTMLElement ? target.closest<HTMLElement>("button[data-at]") : null);
  const onKeyDown = (event: KeyboardEvent) => {
    const card = cardOf(event.target);
    if (!card || event.altKey || event.ctrlKey || event.metaKey) return;
    const all = cards();
    const spots = all.map((each) => {
      const { left, top: high } = each.getBoundingClientRect();
      return { left, top: high };
    });
    const to = cardFrom(spots, Number(card.dataset.at), event.key);
    if (to === null) return;
    event.preventDefault();
    all[to]?.focus();
  };
  // Tab comes back to the card the reader was last on, however they got to it.
  const onFocus = (event: FocusEvent) => {
    const card = cardOf(event.target);
    if (card) setStop(Number(card.dataset.at));
  };

  /** The button pressed goes when its work begins: the focus waits on the last card of its list, and the arrow keys go on from there. */
  const press = (event: MouseEvent<HTMLButtonElement>, work: () => void) => {
    const own = event.currentTarget.closest("section")?.querySelectorAll<HTMLElement>("button[data-at]");
    (own?.[own.length - 1] ?? cards()[0])?.focus({ preventScroll: true });
    work();
  };

  // SHORTCUT: every card loaded stays in the page, so that coming back finds the grid exactly where it stood. Draw only
  // the cards near the window, as the strip does, if a reader far down a shelf of thousands finds the scrolling slow.
  let index = 0;
  return (
    <div ref={box} className="spot-results" onScroll={(event) => (down.current = event.currentTarget.scrollTop)} onKeyDown={onKeyDown} onFocus={onFocus}>
      {stretches.map(({ key, name, books, tail }) => (
        <section key={key} aria-label={name}>
          <h3>{name}</h3>
          <ul>
            {books.map((book) => {
              const here = index++;
              return <Card key={book.key} book={book} at={here} stop={here === Math.min(stop, count - 1)} mark={markOf(book)} onOpen={open} />;
            })}
            {tail.kind === "coming" && Array.from({ length: GHOSTS }, (_, ghost) => <li key={`ghost-${ghost}`} className="spot-card-ghost" aria-hidden="true" />)}
          </ul>
          {tail.kind === "coming" && <p className="spot-results-tail">{tail.words}</p>}
          {tail.kind === "more" && (
            <p className="spot-results-tail">
              <button type="button" className="spot-chip" onClick={(event) => press(event, tail.onMore)}>
                {tail.words}
              </button>
            </p>
          )}
          {tail.kind === "failed" && (
            <p className="spot-results-tail">
              {tail.words}
              <button type="button" className="spot-chip" onClick={(event) => press(event, tail.onRetry)}>
                Try again
              </button>
            </p>
          )}
        </section>
      ))}
      <div ref={end} aria-hidden="true" />
    </div>
  );
}
