import { ArrowLeft, ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { cameFrom } from "../passageLink.ts";
import type { ReadingPosition } from "../useReadingPosition.ts";
import { FindField } from "./FindField.tsx";
import { FoundMap } from "./FoundMap.tsx";
import { ShelfHits, shelfStatus } from "./ShelfHits.tsx";
import type { Find } from "./useFind.ts";
import "./find.css";

const count = (total: number) => `${total.toLocaleString("en-US")} ${total === 1 ? "place" : "places"}`;

/** A finger has nothing to point with: it slides along the line instead, and lifting it goes there. */
const touch = () => window.matchMedia("(hover: none)").matches;

/** What the last line says: what went wrong, where the reader is, or what the line of marks is for. */
function said({ answer, current, error, retry, searching, query, stretches, lookIn }: Find, position: ReadingPosition): ReactNode {
  if (error) return <span className="inline-error" role="alert">{error} <button type="button" className="link-button" onClick={retry}>Try again</button></span>;
  if (position.detourError) return <span className="inline-error" role="alert">{position.detourError}</span>;
  if (!answer) return searching ? "" : <>All the words in one paragraph. <kbd>"quotes"</kbd> for a phrase, <kbd>-word</kbd> to leave one out.</>;
  if (answer.total === 0) {
    return searching ? "" : <>This book does not have “{query.trim()}”. <button type="button" className="link-button" onClick={() => lookIn(true)}>Look in all my books</button></>;
  }
  const place = answer.places[current];
  if (place) {
    return (
      <span className="find-here">
        <b dir="auto">{stretches.find(({ id }) => id === place.chapterId)?.title}</b>
        <span>{position.percent}% into the book</span>
      </span>
    );
  }
  if (answer.chapters && answer.chapters.searched < answer.chapters.total) return `Offline: looked in the ${answer.chapters.searched} of ${answer.chapters.total} chapters on this device.`;
  if (answer.total > answer.places.length) return `Showing the first ${answer.places.length.toLocaleString("en-US")}. Add a word to find fewer.`;
  return touch() ? "Slide along the line to read each place. Lift your finger to go there." : "Each mark is a place in the book. Point at one to read it, press to go there.";
}

/** Find in the book: at the foot of the window, so the page being read stays where it is. */
export function FindBar({ find, position, reading }: { find: Find; position: ReadingPosition; reading: string }) {
  const bar = useRef<HTMLElement>(null);
  const { all, answer, current, shelf } = find;
  const visiting = position.detour !== null;

  // The player, the messages and the foot of a page all stand on the bar (--find); it stands on a phone's keyboard.
  useLayoutEffect(() => {
    const box = bar.current;
    if (!box) return;
    const root = document.documentElement.style;
    const viewport = window.visualViewport;
    const measure = () => {
      // A pinch also makes the view smaller than the window, and has no keyboard to stand on.
      const lifted = !viewport || viewport.scale > 1.01 ? 0 : Math.max(0, Math.round(window.innerHeight - viewport.height - viewport.offsetTop));
      box.style.setProperty("--keyboard", `${lifted}px`);
      // Shorter than any phone's keyboard is a browser's own bar sliding, not typing.
      box.toggleAttribute("data-typing", lifted > 120);
      root.setProperty("--find", `${box.offsetHeight + (parseFloat(getComputedStyle(box).bottom) || 0) - lifted}px`);
    };
    measure();
    const resized = new ResizeObserver(measure);
    resized.observe(box);
    viewport?.addEventListener("resize", measure);
    viewport?.addEventListener("scroll", measure);
    return () => {
      resized.disconnect();
      viewport?.removeEventListener("resize", measure);
      viewport?.removeEventListener("scroll", measure);
      root.removeProperty("--find");
    };
  }, []);

  const total = answer?.total ?? 0;
  // A book with more places than the line shows: the count to step through is the line's.
  const shown = answer?.places.length ?? 0;
  const tally = !answer ? (find.searching ? "Looking..." : "") : current >= 0 ? `${(current + 1).toLocaleString("en-US")} of ${shown.toLocaleString("en-US")}${total > shown ? "+" : ""}` : count(total);
  const place = answer?.places[current];
  return (<>
    <div className="find-under" aria-hidden />
    <section
      ref={bar}
      className="find-bar"
      data-all={all || undefined}
      aria-label={all ? "Find in all my books" : "Find in this book"}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        find.escape();
      }}
    >
      {all && (
        <div className="find-shelf-view">
          <ShelfHits books={shelf.books} reading={reading} opening={find.opening} onPick={find.pick} />
        </div>
      )}
      <div className="find-top">
        <FindField field={find.field} label={all ? "Find in all my books" : "Find in this book"} value={find.query} onType={find.type} onFocus={find.focused} onEnter={(back) => !all && find.step(back ? -1 : 1)} />
        <div className="find-scope" role="group" aria-label="Where to look">
          <button type="button" aria-pressed={!all} onClick={() => find.lookIn(false)}>This book</button>
          <button type="button" aria-pressed={all} onClick={() => find.lookIn(true)}>All books</button>
        </div>
        {!all && (
          <div className="find-steps">
            <span className="find-count" data-stale={find.searching || undefined}>{tally}</span>
            <button type="button" className="icon-button" aria-label="Previous place" title="Previous place (Shift + Enter)" disabled={total === 0} onClick={() => find.step(-1)}><ChevronLeft size={20} aria-hidden /></button>
            <button type="button" className="icon-button" aria-label="Next place" title="Next place (Enter)" disabled={total === 0} onClick={() => find.step(1)}><ChevronRight size={20} aria-hidden /></button>
          </div>
        )}
        <button type="button" className="icon-button find-close" aria-label="Close the search" title="Close (Esc)" onClick={find.close}><X size={20} aria-hidden /></button>
      </div>
      {!all && (
        <FoundMap key={answer?.query} places={answer?.places ?? []} spots={find.spots} stretches={find.stretches} current={current} reading={position.chapterId} home={find.home} onGo={find.go} onStep={find.step} />
      )}
      <div className="find-foot">
        <p className="find-said">
          {all
            ? find.error || shelf.error
              ? <span className="inline-error" role="alert">{find.error ?? shelf.error} {shelf.error && <button type="button" className="link-button" onClick={shelf.retry}>Try again</button>}</span>
              : shelfStatus(shelf, find.query.trim()) || "Every one of your books, looked through at once."
            : said(find, position)}
        </p>
        {visiting && !all && <VisitActions position={position} onReadHere={find.readHere} />}
      </div>
      <p className="visually-hidden" role="status">{all ? shelfStatus(shelf, find.query.trim()) : place ? `${tally}. ${place.excerpt}` : find.searching ? "" : answer && total === 0 ? "No places found" : tally}</p>
    </section>
  </>);
}

/** The two ways to end a visit. Opened from another book or from a list, the way back is to there, by name. */
export function VisitActions({ position, onReadHere }: { position: ReadingPosition; onReadHere: () => void }) {
  const from = cameFrom(history.state);
  return (
    <span className="visit-actions">
      <button type="button" className="button" onClick={from ? () => history.back() : position.returnToPlace} disabled={position.returning}>
        <ArrowLeft size={16} aria-hidden /> <span>{position.returning ? "Going back..." : (from ?? "Back to my page")}</span>
      </button>
      <button type="button" className="quiet-button" onClick={onReadHere} disabled={position.returning}>Read from here</button>
    </span>
  );
}
