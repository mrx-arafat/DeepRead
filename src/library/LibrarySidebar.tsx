import { BookA, Blend, Bookmark, BookOpen, CircleCheck, Library } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import { Link } from "wouter";
import type { ReadingStatus } from "../../shared/types.ts";
import { Mark } from "../Mark.tsx";
import { CONNECTIONS_PATH, WORDS_PATH } from "./KeptHead.tsx";
import type { KeptPage } from "./KeptHead.tsx";

export type ShelfFilter = ReadingStatus | "all";

const ICONS = { all: Library, reading: BookOpen, saved: Bookmark, finished: CircleCheck };
// What the phone's tab bar has room for.
const SHORT = { all: "All", reading: "Reading", saved: "Saved", finished: "Finished" };

/** The side of the shelf: the name, the reading-status filters with their counts, and at the foot the book being read. */
export function LibrarySidebar({ filters, selected, count, selectedRef, onSelect, words, connections, kept, children }: {
  filters: { value: ShelfFilter; label: string }[];
  /** Null while a kept list is open: no filter is on. */
  selected: ShelfFilter | null;
  count: (value: ShelfFilter) => number;
  selectedRef: Ref<HTMLButtonElement>;
  onSelect: (value: ShelfFilter) => void;
  /** How many words are kept and passages connected; null before they are known. */
  words: number | null;
  connections: number | null;
  /** The kept list that is open, if one is. */
  kept: KeptPage | null;
  children?: ReactNode;
}): ReactElement {
  return (
    <aside className="library-side">
      <h1 className="library-brand">
        <Mark size={44} /> DeepRead
      </h1>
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
        <Link href={WORDS_PATH} className="nav-list" aria-current={kept === "words" ? "page" : undefined}>
          <BookA size={20} aria-hidden /> <i className="nav-long">My words</i>
          <i className="nav-short">Words</i> <span>{words}</span>
        </Link>
        <Link href={CONNECTIONS_PATH} className="nav-list" aria-current={kept === "connections" ? "page" : undefined}>
          <Blend size={20} aria-hidden /> <i className="nav-long">My connections</i>
          <i className="nav-short">Connections</i> <span>{connections}</span>
        </Link>
        {/* A row of tabs has room for five: one tab for both, which opens the one that has something in it. */}
        <Link href={kept === "connections" || (kept === null && !words && connections) ? CONNECTIONS_PATH : WORDS_PATH} className="nav-kept" aria-current={kept ? "page" : undefined}>
          <BookA size={20} aria-hidden /> Kept <span>{words === null || connections === null ? null : words + connections}</span>
        </Link>
      </div>
      {children}
    </aside>
  );
}
