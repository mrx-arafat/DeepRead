import { Headphones, List, NotebookPen, Search } from "lucide-react";
import type { ReactNode, Ref } from "react";

type Props = {
  away: boolean;
  /** Absent where the browser cannot speak. */
  listen?: { active: boolean; button: Ref<HTMLButtonElement>; onPress: () => void };
  findButton: Ref<HTMLButtonElement>;
  finding: boolean;
  notebookButton: Ref<HTMLButtonElement>;
  tocOpen: boolean;
  onChapters: () => void;
  onFind: () => void;
  onNotebook: () => void;
  /** The Aa button with its panels. */
  settings: ReactNode;
  /** The bar of speed reading, which stands in the place of the tools for as long as it is on. */
  bar?: ReactNode;
};

/** A phone's reading tools, in a row at the foot of the screen where the thumb is: each one press away, with its name. */
export function ReaderDock({ away, listen, findButton, finding, notebookButton, tocOpen, onChapters, onFind, onNotebook, settings, bar }: Props) {
  return (
    <nav className={away ? "reader-dock reader-dock-away" : "reader-dock"} aria-label="Reading tools">
      {bar ?? (
        <>
          <button type="button" aria-label="Chapters" aria-expanded={tocOpen} onClick={onChapters}>
            <List size={20} aria-hidden />
            <span>Chapters</span>
          </button>
          <button ref={findButton} type="button" aria-label="Find in this book" aria-expanded={finding} onClick={onFind}>
            <Search size={20} aria-hidden />
            <span>Find</span>
          </button>
          {listen && (
            <button ref={listen.button} type="button" aria-label={listen.active ? "Stop listening" : "Listen"} aria-pressed={listen.active} onClick={listen.onPress}>
              <Headphones size={20} aria-hidden />
              <span>{listen.active ? "Stop" : "Listen"}</span>
            </button>
          )}
          <button ref={notebookButton} type="button" aria-label="Notebook" onClick={onNotebook}>
            <NotebookPen size={20} aria-hidden />
            <span>Notebook</span>
          </button>
          {settings}
        </>
      )}
    </nav>
  );
}
