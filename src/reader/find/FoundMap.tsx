import { useMemo, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react";
import type { FoundPlace } from "../../../shared/search.ts";
import { Excerpt } from "./Excerpt.tsx";
import { LINE_UNITS, marksPath, nearestTo, type Stretch } from "./foundMap.ts";

/** More chapters than this and the lines between them would be most of what there is to see. */
const MOST_DIVIDERS = 60;

/** The marks alone: how a book's line looks in a list of books. */
export function Marks({ spots, stretches = [], reading }: { spots: readonly number[]; stretches?: readonly Stretch[]; reading?: string | null }) {
  const path = useMemo(() => marksPath(spots), [spots]);
  const between = useMemo(() => (stretches.length > MOST_DIVIDERS ? "" : marksPath(stretches.slice(1).map(({ start }) => start))), [stretches]);
  const now = stretches.find(({ id }) => id === reading);
  return (
    <svg className="find-marks" viewBox={`0 0 ${LINE_UNITS} 1`} preserveAspectRatio="none" aria-hidden>
      <rect className="find-line" width={LINE_UNITS} y="0.3" height="0.4" />
      {now && <rect className="find-chapter" x={now.start * LINE_UNITS} width={Math.max(1, (now.end - now.start) * LINE_UNITS)} y="0.3" height="0.4" />}
      {between && <path className="find-dividers" d={between} />}
      <path className="find-places" d={path} />
    </svg>
  );
}

type Props = {
  places: readonly FoundPlace[];
  spots: readonly number[];
  stretches: readonly Stretch[];
  /** The place being visited, or -1. */
  current: number;
  /** The chapter on screen, and the reader's own page on the line. */
  reading: string | null;
  home: number | null;
  onGo: (index: number) => void;
  onStep: (way: 1 | -1) => void;
};

const at = (spot: number) => ({ "--at": `${spot * 100}%` }) as CSSProperties;

/** The whole book as one line, every found place a mark on it: point at one to read it, press to go there. */
export function FoundMap({ places, spots, stretches, current, reading, home, onGo, onStep }: Props) {
  const [pointed, setPointed] = useState(-1);
  // A new search has other places: what was pointed at is gone.
  const shown = places[pointed];
  const titleOf = (place: FoundPlace) => stretches.find(({ id }) => id === place.chapterId)?.title ?? "";

  const under = (event: PointerEvent<HTMLElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return nearestTo(spots, (event.clientX - box.left) / box.width);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.altKey || event.ctrlKey || event.metaKey || spots.length === 0) return;
    if (event.key === "ArrowRight" || event.key === "ArrowUp") onStep(1);
    else if (event.key === "ArrowLeft" || event.key === "ArrowDown") onStep(-1);
    else if (event.key === "Home") onGo(0);
    else if (event.key === "End") onGo(spots.length - 1);
    else return;
    event.preventDefault();
  };

  const here = places[current];
  return (
    <div
      className="find-map"
      role="slider"
      tabIndex={spots.length > 0 ? 0 : -1}
      aria-label="Found places, from the first page to the last"
      aria-valuemin={0}
      aria-valuemax={spots.length}
      aria-valuenow={current + 1}
      aria-valuetext={here ? `${current + 1} of ${spots.length}, ${titleOf(here)}` : "None chosen"}
      aria-disabled={spots.length === 0}
      onKeyDown={onKeyDown}
      onPointerDown={(event) => setPointed(under(event))}
      onPointerMove={(event) => setPointed(under(event))}
      onPointerUp={(event) => {
        if (event.button !== 0) return;
        const index = under(event);
        // Gone to, it is on the page itself.
        setPointed(-1);
        if (index >= 0) onGo(index);
      }}
      onPointerLeave={() => setPointed(-1)}
      onPointerCancel={() => setPointed(-1)}
    >
      <Marks spots={spots} stretches={stretches} reading={reading} />
      {home !== null && (
        <span className="find-home" style={at(home)} aria-hidden>
          <span style={{ transform: `translateX(${-home * 100}%)` }}>my page</span>
        </span>
      )}
      {here && <span className="find-pin" style={at(spots[current]!)} aria-hidden />}
      {shown && (
        <>
          <span className="find-pointer" style={at(spots[pointed]!)} aria-hidden />
          <span className="find-tip" style={at(spots[pointed]!)} aria-hidden>
            <b dir="auto">{titleOf(shown)}</b>
            <Excerpt place={shown} />
          </span>
        </>
      )}
    </div>
  );
}
