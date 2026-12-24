import { useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { placeInBook, type BookMap } from "../../../shared/bookPlace.ts";
import type { AskSource } from "../../../shared/types.ts";
import { linesInCommon, sameLine } from "./answers.ts";
import { tabPlaces } from "./tabPlaces.ts";
import "./ask.css";

/** Another answer to the question in view, whose lines are marked under the pages. */
export type OtherAnswer = {
  /** Its place among the answers to the question. */
  at: number;
  name: string;
  /** On its tabs. */
  letter: string;
  lines: { n: number; source: AskSource }[];
  read: boolean;
};

export type PageEdgeProps = {
  pages: BookMap;
  /** Where the part of the book that an answer may use ends, from 0 to 1: the ribbon. */
  here: number;
  /** The reader opened the pages after the ribbon: the next answer may use the whole book. */
  opened: boolean;
  onOpened: (opened: boolean) => void;
  /** The first word of an answer is awaited: the pages it may use are leafed through. */
  leafing: boolean;
  /** The lines of the book that the answer in view stands on, each under the number of its mark. */
  lines: { n: number; source: AskSource }[];
  /** These lines belong to an answer from the pages read so far: none of them stands after the ribbon. */
  read: boolean;
  picked: number | null;
  onPick: (n: number) => void;
  /** The other answers to the question in view. */
  others: OtherAnswer[];
  /** The reader pressed a line of another answer, to see that one. */
  onFlip: (at: number, n: number) => void;
  /** Pointing at a tab picks nothing now: an answer is coming in. */
  still: boolean;
  chapterTitle: (chapterId: string) => string | undefined;
  /** The picked line on its slip, right under the pages, where its point meets its tab. */
  children?: ReactNode;
};

/** The most leaves the edge is drawn with, whatever its width: few enough to move on an old phone. A leaf is two page lines. */
const MOST_LEAVES = 60;
/** The least room from one page line to the next, in px. */
const LINE_ROOM = 3;
/** The cloth cover at each end, and the air between it and the pages, in px (ask.css, .ask-pages). */
const COVER = 7;
/** The least room between the middles of two tabs, in px: side by side with a mouse, a finger's width on touch. */
const ROOM = 26;
const TOUCH_ROOM = 44;
/** The screens that get a finger's room, as in ask.css. */
const TOUCH = "(pointer: coarse), (max-width: 40rem)";
/** The card's width on the narrowest phone, until the edge is measured. */
const NARROWEST = 272;
/** How long the wave of opening or shutting takes to run through the whole book, in seconds. */
const WAVE_S = 0.55;

const clamp = (part: number) => Math.min(1, Math.max(0, part));

/**
 * The closed book, seen from its side. Its page edge shows in one picture how far the reader is (the ribbon), which
 * pages an answer may use (they stand; the others are shut: paler and lower), and where in the book an answer's lines
 * are (the numbered tabs; under the pages, those of the other models' answers). The line under it says the same in words, next to the questions it is about, and opens or shuts
 * the pages after the ribbon.
 */
export function PageEdge({ pages, here, opened, onOpened, leafing, lines, read, picked, onPick, others, onFlip, still, chapterTitle, children }: PageEdgeProps) {
  const ribbon = clamp(here);
  const edgeRef = useRef<HTMLDivElement>(null);
  // Only the tabs need the width, for the room between them. Measured when the card's size changes, never on scroll.
  const [space, setSpace] = useState({ width: NARROWEST, room: ROOM });
  useLayoutEffect(() => {
    const edge = edgeRef.current;
    if (!edge) return;
    const measure = () => {
      const width = edge.clientWidth;
      const room = window.matchMedia(TOUCH).matches ? TOUCH_ROOM : ROOM;
      // In a chapter's closed box the edge has no width: what it had stays.
      if (width > 0) setSpace((was) => (was.width === width && was.room === room ? was : { width, room }));
    };
    measure();
    const watcher = new ResizeObserver(measure);
    watcher.observe(edge);
    return () => watcher.disconnect();
  }, []);

  // The pages between the covers, in leaves of a whole number of px, so that every page line is sharp: as many as fit,
  // with the same small room left over at both ends.
  const inner = space.width - 2 * COVER;
  const leaf = 2 * Math.max(LINE_ROOM, Math.ceil(inner / (2 * MOST_LEAVES)));
  const count = Math.max(1, Math.floor(inner / leaf));
  const before = Math.floor((inner - count * leaf) / 2);
  // Where the book has few enough chapters to tell apart, the leaf a chapter starts at stands a little higher.
  const starts = new Set(pages.length * 2 <= count ? pages.map((chapter) => Math.min(count - 1, Math.floor(chapter.start * count))) : []);
  const leaves = Array.from({ length: count }, (_, at) => {
    const part = (at + 0.5) / count;
    return { part, shut: !opened && part > ribbon, start: starts.has(at) };
  });

  // A line whose chapter the book's map does not know has no place on the edge, and so no tab: its mark still picks it.
  const placeOf = (source: AskSource, upToRibbon: boolean) => {
    const place = placeInBook(pages, source.chapterId, source.part);
    return place !== null && upToRibbon ? Math.min(place, ribbon) : place;
  };
  const placed = lines.flatMap(({ n, source }) => {
    const place = placeOf(source, read);
    return place === null ? [] : [{ n, source, place, shared: others.some((other) => other.lines.some((theirs) => sameLine(source, theirs.source))) }];
  });
  const under = others.flatMap((other) =>
    other.lines.flatMap(({ n, source }) => {
      const place = placeOf(source, other.read);
      return place === null ? [] : [{ other, n, source, place, shared: lines.some((line) => sameLine(line.source, source)) }];
    }),
  );
  const across = (part: number) => COVER + Math.round(part * inner);
  const stands = tabPlaces(placed.map((tab) => across(tab.place)), space.width, space.room);
  const standsUnder = tabPlaces(under.map((tab) => across(tab.place)), space.width, space.room);
  const common = linesInCommon(lines.map((line) => line.source), others.map((other) => ({ name: other.name, lines: other.lines.map((line) => line.source) })));
  // The answer shown came from the whole book, and the pages after the ribbon are shut again: only the next one stops there.
  const beyond = placed.some((tab) => tab.place > ribbon);
  const aimed = placed.findIndex((tab) => tab.n === picked);

  return (
    <div
      className="ask-edge"
      ref={edgeRef}
      data-leafing={leafing || undefined}
      data-aimed={aimed >= 0 || undefined}
      style={aimed >= 0 ? ({ "--ask-at": `${stands[aimed]}px` } as CSSProperties) : undefined}
    >
      {common && <p className="ask-common">{common}</p>}
      <div className="ask-edge-picture" data-under={under.length > 0 || undefined}>
        {placed.length + under.length > 0 && (
          <svg className="ask-stems" aria-hidden>
            {under.map((tab, at) => (
              <path key={`${tab.other.at}-${tab.n}`} className="ask-stem-under" d={`M${standsUnder[at]} 78L${across(tab.place)} 70V${tab.shared ? 64 : 54}`} />
            ))}
            {/* A line that both answers stand on is one stem, right through the pages. */}
            {placed.map((tab, at) => (
              <path key={tab.n} className={tab.shared ? "ask-stem-shared" : undefined} d={`M${stands[at]} 20L${across(tab.place)} 28V${tab.shared ? 70 : 47}`} />
            ))}
          </svg>
        )}
        {placed.length > 0 && (
          <>
            <div className="ask-tabs" role="group" aria-label="Lines from the book">
              {placed.map((tab, at) => (
                <button
                  type="button"
                  className="ask-tab"
                  key={tab.n}
                  style={{ left: `${stands[at]}px` }}
                  aria-label={[`Line ${tab.n}`, chapterTitle(tab.source.chapterId)].filter(Boolean).join(", ")}
                  aria-pressed={picked === tab.n}
                  onClick={() => onPick(tab.n)}
                  onMouseEnter={still ? undefined : () => onPick(tab.n)}
                >
                  {tab.n}
                </button>
              ))}
            </div>
          </>
        )}
        {under.length > 0 && (
          <div className="ask-tabs" role="group" aria-label="Lines of the other answers">
            {under.map((tab, at) => (
              <button
                type="button"
                className="ask-tab ask-tab-under"
                key={`${tab.other.at}-${tab.n}`}
                style={{ left: `${standsUnder[at]}px` }}
                aria-label={[`${tab.other.name}, line ${tab.n}`, chapterTitle(tab.source.chapterId)].filter(Boolean).join(", ")}
                title={tab.other.name}
                aria-disabled={still || undefined}
                onClick={still ? undefined : () => onFlip(tab.other.at, tab.n)}
              >
                {tab.other.letter}
              </button>
            ))}
          </div>
        )}
        <div className="ask-pages" aria-hidden style={{ "--ask-leaf": `${leaf}px` } as CSSProperties}>
          {leaves.map(({ part, shut, start }, at) => (
            <i
              key={at}
              data-shut={shut || undefined}
              data-start={start || undefined}
              // The wave of opening and shutting, and the leafing, run from the ribbon outwards.
              style={{ left: `${before + at * leaf}px`, "--ask-lift": `${((at * 7919) % 5) * 0.5}px`, "--ask-wait": `${(Math.abs(part - ribbon) * WAVE_S).toFixed(2)}s` } as CSSProperties}
            />
          ))}
          <b className="ask-ribbon" style={{ left: `${Math.round(ribbon * inner)}px` }} />
        </div>
      </div>
      {children}
      <p className="ask-say">
        {opened ? (
          <span>Answers use the whole book.</span>
        ) : (
          <span>
            {beyond ? "New answers" : "Answers"} stop at your <b>ribbon</b>.
          </span>
        )}{" "}
        <button type="button" className="link-button" onClick={() => onOpened(!opened)}>
          {opened ? "Shut the rest" : "Open the rest (spoilers)"}
        </button>
      </p>
    </div>
  );
}
