import { BookA, Blend, Bookmark, BookOpen, ChartNoAxesColumn, CircleCheck, Library } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import { Link } from "wouter";
import type { ReadingStatus } from "../../shared/types.ts";
import { Mark } from "../Mark.tsx";
import { CONNECTIONS_PATH, WORDS_PATH } from "./KeptHead.tsx";
import { READING_PATH } from "./framePage.ts";
import type { FramePage } from "./framePage.ts";

export type ShelfFilter = ReadingStatus | "all";

const ICONS = { all: Library, reading: BookOpen, saved: Bookmark, finished: CircleCheck };
// What the phone's tab bar has room for.
const SHORT = { all: "All", reading: "Reading", saved: "Saved", finished: "Finished" };

/** The side of the library: the name, the reading-status filters with their counts, and at the foot the book being read. */
export function LibrarySidebar({ filters, selected, count, selectedRef, onSelect, words, connections, ownReading, page, children }: {
  filters: { value: ShelfFilter; label: string }[];
  /** Null while another page than the shelf is open: no filter is on. */
  selected: ShelfFilter | null;
  /** Null before the books are known. */
  count: (value: ShelfFilter) => number | null;
  selectedRef: Ref<HTMLButtonElement>;
  onSelect: (value: ShelfFilter) => void;
  /** How many words are kept and passages connected; null before they are known. */
  words: number | null;
  connections: number | null;
  /** False while an admin reads as someone: how much they read is theirs alone, so there is no way to it. */
  ownReading: boolean;
  /** What is open beside it. */
  page: FramePage["page"];
  children?: ReactNode;
}): ReactElement {
  const kept = page === "words" || page === "connections";
  // The shelf goes by the name; every other page has a heading of its own.
  const Brand = page === "shelf" ? "h1" : "p";
  return (
    <aside className="library-side">
      <Brand className="library-brand">
        <Link href="/">
          <Mark size={44} /> DeepRead
        </Link>
      </Brand>
      <div className="library-nav" role="group" aria-label="Library">
        {filters.map(({ value, label }) => {
          const Icon = ICONS[value];
          return (
            <button key={value} ref={selected === value ? selectedRef : undefined} type="button" aria-pressed={selected === value} onClick={() => onSelect(value)}>
              <Icon size={20} aria-hidden /> <i className="nav-long">{label}</i>
              <i className="nav-short">{SHORT[value]}</i> <span>{count(value)}</span>
            </button>
          );
        })}
        <Link href={WORDS_PATH} className="nav-list" aria-current={page === "words" ? "page" : undefined}>
          <BookA size={20} aria-hidden /> <i className="nav-long">My words</i>
          <i className="nav-short">Words</i> <span>{words}</span>
        </Link>
        <Link href={CONNECTIONS_PATH} className="nav-list" aria-current={page === "connections" ? "page" : undefined}>
          <Blend size={20} aria-hidden /> <i className="nav-long">My connections</i>
          <i className="nav-short">Connections</i> <span>{connections}</span>
        </Link>
        {/* No number beside it: how much was read is said on its page and nowhere else. */}
        {ownReading && (
          <Link href={READING_PATH} className="nav-list" aria-current={page === "reading" ? "page" : undefined}>
            <ChartNoAxesColumn size={20} aria-hidden /> Your reading
          </Link>
        )}
        {/* A row of tabs has room for five: one tab for both, which opens the one that has something in it. */}
        <Link href={page === "connections" || (!kept && !words && connections) ? CONNECTIONS_PATH : WORDS_PATH} className="nav-kept" aria-current={kept ? "page" : undefined}>
          <BookA size={20} aria-hidden /> Kept <span>{words === null || connections === null ? null : words + connections}</span>
        </Link>
      </div>
      {children}
    </aside>
  );
}
