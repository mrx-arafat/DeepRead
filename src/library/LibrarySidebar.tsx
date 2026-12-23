import { Bookmark, BookOpen, CircleCheck, Library } from "lucide-react";
import type { ReactElement, ReactNode, Ref } from "react";
import type { ReadingStatus } from "../../shared/types.ts";
import { Mark } from "../Mark.tsx";

export type ShelfFilter = ReadingStatus | "all";

const ICONS = { all: Library, reading: BookOpen, saved: Bookmark, finished: CircleCheck };

/** The side of the shelf: the name, the reading-status filters with their counts, and at the foot the book being read. */
export function LibrarySidebar({ filters, selected, count, selectedRef, onSelect, children }: {
  filters: { value: ShelfFilter; label: string }[];
  selected: ShelfFilter;
  count: (value: ShelfFilter) => number;
  selectedRef: Ref<HTMLButtonElement>;
  onSelect: (value: ShelfFilter) => void;
  children?: ReactNode;
}): ReactElement {
  return (
    <aside className="library-side">
      <h1 className="library-brand">
        <Mark size={44} /> DeepRead
      </h1>
      <div className="library-nav" role="group" aria-label="Filter by reading status">
        {filters.map(({ value, label }) => {
          const Icon = ICONS[value];
          return (
            <button key={value} ref={selected === value ? selectedRef : undefined} type="button" aria-pressed={selected === value} onClick={() => onSelect(value)}>
              <Icon size={20} aria-hidden /> {label} <span>{count(value)}</span>
            </button>
          );
        })}
      </div>
      {children}
    </aside>
  );
}
