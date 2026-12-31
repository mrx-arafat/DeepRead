import { BookOpen, Trash2, Volume2 } from "lucide-react";
import type { MouseEvent, ReactElement } from "react";
import { useLocation } from "wouter";
import type { BookSummary, KeptWord } from "../../shared/types.ts";
import { startOpening } from "../library/openBook.ts";
import { passageHref } from "../reader/passageLink.ts";
import { canSpeak, speak } from "../reader/speech.ts";
import type { Entry } from "./entries.ts";
import { MarkedLine } from "./MarkedLine.tsx";
import { TranslationLater } from "./TranslationLater.tsx";

type Props = {
  entry: Entry;
  books: BookSummary[] | null;
  open: boolean;
  onToggle: () => void;
  onRemove: (word: KeptWord, byKeyboard: boolean) => void;
};

/** One word: its meaning, and every line it was kept with. Opened, it can be heard, followed back to its page, or removed. */
export function WordEntry({ entry, books, open, onToggle, onRemove }: Props): ReactElement {
  const [, navigate] = useLocation();
  const [head] = entry.records as [KeptWord, ...KeptWord[]];

  // The whole entry opens, not only its headword; dragging over a line to copy it does not.
  function click(event: MouseEvent): void {
    if ((event.target as Element).closest("button, a") || window.getSelection()?.toString()) return;
    onToggle();
  }

  function goToPage(word: KeptWord): void {
    startOpening(word.bookId, word.chapterId);
    // A visit: the place the reader was reading at is left where it is (passageLink.ts).
    navigate(passageHref(word.bookId, word.chapterId, word.blockId), { state: { passageMark: { offset: word.offset, matchLength: word.word.length } } });
  }

  return (
    <article className="word-entry" data-open={open || undefined} onClick={click}>
      <h3>
        <button type="button" className="word-entry-head" aria-expanded={open} onClick={onToggle}>
          <span className="word-entry-word">{entry.word}</span>{" "}
          {head.native && (
            <span className="word-entry-native" lang={head.lang}>
              {head.native}
            </span>
          )}
        </button>
      </h3>
      {!head.native && <TranslationLater />}
      {head.meaning && <p className="word-entry-meaning">{head.meaning}</p>}
      {entry.records.map((record, at) => {
        const gone = books !== null && !books.some((book) => book.id === record.bookId);
        return (
          <div key={record.id} className="word-entry-line">
            <q>
              <MarkedLine record={record} />
            </q>
            {/* The same word can mean something else in another line. */}
            {record.native !== head.native && !record.native && <TranslationLater />}
            {record.native !== head.native && record.native && (
              <p className="word-entry-other">
                <span lang={record.lang}>{record.native}</span>
                {record.meaning && ` · ${record.meaning}`}
              </p>
            )}
            <p className="word-entry-source">
              {record.bookTitle}, {record.chapterTitle}
              {gone && " · This book is no longer in your library"}
            </p>
            {open && (
              <div className="word-entry-actions">
                {canSpeak && at === 0 && (
                  <button type="button" aria-label={`Say ${entry.word}`} onClick={() => speak(entry.word, { engine: "device" })}>
                    <Volume2 size={18} aria-hidden /> Hear
                  </button>
                )}
                {!gone && (
                  <button type="button" onClick={() => goToPage(record)}>
                    <BookOpen size={18} aria-hidden /> Go to page
                  </button>
                )}
                <button type="button" onClick={(event) => onRemove(record, event.detail === 0)}>
                  <Trash2 size={18} aria-hidden /> Remove
                </button>
              </div>
            )}
          </div>
        );
      })}
    </article>
  );
}
