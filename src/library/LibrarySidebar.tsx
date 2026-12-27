import { BookA, Bookmark, BookOpen, CircleCheck, Library } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import { Link } from "wouter";
import type { ReadingStatus } from "../../shared/types.ts";
import { Mark } from "../Mark.tsx";

export type ShelfFilter = ReadingStatus | "all";

const ICONS = { all: Library, reading: BookOpen, saved: Bookmark, finished: CircleCheck };
// What the phone's tab bar has room for.
const SHORT = { all: "All", reading: "Reading", saved: "Saved", finished: "Finished" };

/** The side of the shelf: the name, the reading-status filters with their counts, and at the foot the book being read. */
export function LibrarySidebar({ filters, selected, count, selectedRef, onSelect, words, wordsOpen, children }: {
  filters: { value: ShelfFilter; label: string }[];
  /** Null while My words is open: no filter is on. */
  selected: ShelfFilter | null;
  count: (value: ShelfFilter) => number;
  selectedRef: Ref<HTMLButtonElement>;
  onSelect: (value: ShelfFilter) => void;
  /** How many words are kept; null before they are known. */
  words: number | null;
  wordsOpen: boolean;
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
        <Link href="/words" aria-current={wordsOpen ? "page" : undefined}>
          <BookA size={20} aria-hidden /> <i className="nav-long">My words</i>
          <i className="nav-short">Words</i> <span>{words}</span>
        </Link>
      </div>
      {children}
    </aside>
  );
}
