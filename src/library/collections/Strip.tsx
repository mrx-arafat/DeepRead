import { Check } from "lucide-react";
import { memo, useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, Ref } from "react";
import { classicArt } from "../classicArt.ts";
import { headline, scriptOf } from "./books.ts";
import type { ShelfBook } from "./books.ts";

/** One stretch of the strip: books under a heading, and what is still to come after them. */
export interface Stretch {
  key: string;
  name: string;
  books: ShelfBook[];
  tail:
    | { kind: "none" }
    /** On its way: ghosts stand where the books will. */
    | { kind: "coming"; words: string }
    | { kind: "more"; words: string; onMore: () => void }
    | { kind: "failed"; words: string; onRetry: () => void };
}

/** Covers are drawn this many books beyond each edge of the strip, and redrawn in steps of half of it. */
const BEYOND = 16;
const STEP = 8;

interface TileProps {
  book: ShelfBook;
  at: number;
  current: boolean;
  /** The one book Tab stops at; the arrow keys go on from there. */
  stop: boolean;
  owned: boolean;
  drawn: boolean;
  onPick: (at: number) => void;
  onPeek: (tile: HTMLElement | null, book: ShelfBook | null) => void;
}

const Tile = memo(function Tile({ book, at, current, stop, owned, drawn, onPick, onPeek }: TileProps) {
  const { picture, paper, ink, title } = classicArt(book.key);
  const { main } = headline(book.title);
  const longest = Math.max(...main.split(/[\s-]+/).map((word) => word.length));
  return (
    <li>
      <button
        type="button"
        data-at={at}
        tabIndex={stop ? 0 : -1}
        aria-label={owned ? `${book.title}, in your library` : book.title}
        aria-current={current ? "true" : undefined}
        style={{ "--tile-paper": paper, "--tile-ink": ink } as CSSProperties}
        onClick={() => onPick(at)}
        onPointerEnter={(event) => event.pointerType === "mouse" && onPeek(event.currentTarget, book)}
        onPointerLeave={() => onPeek(null, null)}
        onFocus={(event) => event.currentTarget.matches(":focus-visible") && onPeek(event.currentTarget, book)}
        onBlur={() => onPeek(null, null)}
      >
        {drawn && (
          <>
            {picture && <img src={picture} alt="" />}
            <span className="spot-tile-title" data-place={title} data-script={scriptOf(main)} data-small={main.length > 30 || undefined} style={{ "--longest": longest } as CSSProperties} aria-hidden="true">
              {main}
            </span>
          </>
        )}
        {owned && (
          <span className="spot-have" aria-hidden="true">
            <Check size={11} strokeWidth={3} />
          </span>
        )}
      </button>
    </li>
  );
});

interface StripProps {
  stretches: Stretch[];
  /** Where the book in the spotlight stands among all of them, or -1. */
  at: number;
  isOwned: (book: ShelfBook) => boolean;
  onPick: (at: number) => void;
  /** The last books of the strip have come into sight. */
  onEnd: () => void;
  ref?: Ref<{ focus: () => void }>;
}

/** Every book of the choice, small, in one line to look along. */
export function Strip({ stretches, at, isOwned, onPick, onEnd, ref }: StripProps) {
  const reel = useRef<HTMLDivElement>(null);
  const [sight, setSight] = useState({ from: 0, to: 40 });
  const [peek, setPeek] = useState<{ book: ShelfBook; left: number } | null>(null);
  const count = stretches.reduce((sum, stretch) => sum + stretch.books.length, 0);
  const latest = useRef({ onPick, onEnd, count });
  latest.current = { onPick, onEnd, count };
  const [steady] = useState(() => ({
    pick: (index: number) => latest.current.onPick(index),
    peek: (tile: HTMLElement | null, book: ShelfBook | null) => {
      const box = reel.current?.getBoundingClientRect();
      if (!tile || !book || !box) return setPeek(null);
      const { left, width } = tile.getBoundingClientRect();
      setPeek({ book, left: Math.min(Math.max(left + width / 2 - box.left, 0), box.width) });
    },
  }));

  const tileAt = (index: number) => reel.current?.querySelector<HTMLElement>(`button[data-at="${index}"]`) ?? null;
  useImperativeHandle(ref, () => ({ focus: () => tileAt(at)?.focus({ preventScroll: true }) }));

  // Which books are in sight decides which covers are drawn: a shelf can hold thousands.
  const look = useRef(() => {
    const strip = reel.current;
    if (!strip) return;
    const { left, right } = strip.getBoundingClientRect();
    const tiles = strip.querySelectorAll<HTMLElement>("button[data-at]");
    let low = 0;
    let high = tiles.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (tiles[middle]!.getBoundingClientRect().right < left) low = middle + 1;
      else high = middle;
    }
    let last = low;
    while (last < tiles.length && tiles[last]!.getBoundingClientRect().left < right) last++;
    const from = Math.floor(low / STEP) * STEP - BEYOND;
    const to = Math.ceil(last / STEP) * STEP + BEYOND;
    setSight((now) => (now.from === from && now.to === to ? now : { from, to }));
    if (tiles.length > 0 && last >= tiles.length - STEP) latest.current.onEnd();
  });
  const frame = useRef(0);
  const onScroll = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => look.current());
    setPeek(null);
  };
  useEffect(() => {
    const again = () => look.current();
    window.addEventListener("resize", again);
    return () => {
      window.removeEventListener("resize", again);
      cancelAnimationFrame(frame.current);
    };
  }, []);
  useEffect(() => look.current(), [count]);

  // Keep the book in the spotlight in sight. Set by hand: iOS 15 cannot centre with scrollIntoView.
  useLayoutEffect(() => {
    const strip = reel.current;
    const tile = tileAt(at);
    if (strip && tile) strip.scrollLeft = tile.offsetLeft - (strip.clientWidth - tile.offsetWidth) / 2;
    else if (strip) strip.scrollLeft = 0;
  }, [at, stretches[0]?.key]);

  const onKeyDown = (event: KeyboardEvent) => {
    const to = event.key === "Home" ? 0 : event.key === "End" ? count - 1 : null;
    if (to === null || !(event.target instanceof HTMLButtonElement)) return;
    event.preventDefault();
    onPick(to);
  };

  let index = 0;
  return (
    <nav className="spot-strip" aria-label="Books in this choice">
      {peek && (
        <p className="spot-peek" style={{ "--at": `${peek.left}px` } as CSSProperties} aria-hidden="true">
          <b>{peek.book.title}</b>
          {peek.book.author}
        </p>
      )}
      <div ref={reel} className="spot-reel" onScroll={onScroll} onKeyDown={onKeyDown}>
        {stretches.map(({ key, name, books, tail }) => (
          <section key={key} aria-label={name}>
            <h4>{name}</h4>
            <div className="spot-row">
              <ul>
                {books.map((book) => {
                  const here = index++;
                  return (
                    <Tile key={book.key} book={book} at={here} current={here === at} stop={here === Math.max(at, 0)} owned={isOwned(book)} drawn={here >= sight.from && here < sight.to} onPick={steady.pick} onPeek={steady.peek} />
                  );
                })}
                {tail.kind === "coming" && Array.from({ length: books.length > 0 ? 2 : 4 }, (_, ghost) => <li key={`ghost-${ghost}`} className="spot-ghost" aria-hidden="true" />)}
              </ul>
              {tail.kind === "coming" && <p className="spot-tail">{tail.words}</p>}
              {tail.kind === "more" && (
                <button type="button" className="spot-tail-button" onClick={tail.onMore}>
                  {tail.words}
                </button>
              )}
              {tail.kind === "failed" && (
                <p className="spot-tail">
                  {tail.words}
                  <button type="button" className="spot-tail-button" onClick={tail.onRetry}>
                    Try again
                  </button>
                </p>
              )}
            </div>
          </section>
        ))}
      </div>
    </nav>
  );
}
