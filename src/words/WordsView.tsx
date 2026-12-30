// My words: the words the reader chose to keep, set as a dictionary whose sources are their own books.
import { Search } from "lucide-react";
import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import type { BookSummary, KeptWord } from "../../shared/types.ts";
import { waitsFor } from "../keptList.ts";
import { UndoToast } from "../reader/UndoToast.tsx";
import { askable, entriesOf, lettersOf, matchesEntry } from "./entries.ts";
import { KeptStatus } from "./KeptStatus.tsx";
import { Practise } from "./Practise.tsx";
import { WordEntry } from "./WordEntry.tsx";
import { changeWords, dismissWords, loadWords, useKeptWords } from "./wordsStore.ts";
import "./words.css";

type Props = {
  reader: string;
  /** The shelf, to tell a book that has gone from one not heard of yet (null). */
  books: BookSummary[] | null;
};

const headingId = (letter: string): string => `words-letter-${letter}`;

export function WordsView({ reader, books }: Props): ReactElement {
  const kept = useKeptWords(reader);
  const { list, error } = kept;
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<string | null>(null);
  const [practising, setPractising] = useState(false);
  const [removed, setRemoved] = useState<{ word: KeptWord; byKeyboard: boolean } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const entries = useMemo(() => entriesOf(list ?? []), [list]);
  const shown = useMemo(() => entries.filter((entry) => matchesEntry(entry, query)), [entries, query]);
  const groups = useMemo(() => lettersOf(shown), [shown]);

  const failure = (reason: unknown): void => setFailed(reason instanceof Error ? reason.message : "That could not be saved. Please try again.");

  function remove(word: KeptWord, byKeyboard: boolean): void {
    setFailed(null);
    setRemoved({ word, byKeyboard });
    void changeWords(reader, { kind: "remove", id: word.id }).catch((reason: unknown) => {
      setRemoved(null);
      failure(reason);
    });
  }

  function undo(): void {
    if (!removed) return;
    setRemoved(null);
    void changeWords(reader, { kind: "put", word: removed.word }).catch(failure);
  }

  function goToLetter(letter: string): void {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    document.getElementById(headingId(letter))?.scrollIntoView({ behavior: calm ? "auto" : "smooth", block: "start" });
  }

  return (
    <div className="words">
      <header className="words-head">
        <div>
          <h1>My words</h1>
          <p className="words-tally">
            {list === null || error !== null ? "\u00a0" : entries.length === 0 ? "No words yet" : `${entries.length} ${entries.length === 1 ? "word" : "words"}`}
          </p>
        </div>
        {entries.length > 0 && (
          <div className="words-tools">
            <label className="words-find">
              <Search size={18} aria-hidden />
              <input type="search" aria-label="Search your words" placeholder="Search words" autoComplete="off" value={query} onChange={(event) => setQuery(event.target.value)} />
            </label>
            {askable(entries).length > 0 && (
              <button type="button" className="words-practise" onClick={() => setPractising(true)}>
                Practise
              </button>
            )}
          </div>
        )}
      </header>

      {failed && (
        <p className="inline-error" role="alert">
          {failed}
        </p>
      )}

      <KeptStatus
        kept={kept}
        onRetry={() => void loadWords(reader)}
        onDismiss={(id) => dismissWords(reader, id)}
        about={(change) => ({ title: change.kind === "put" ? `"${change.word.word}" from ${change.word.bookTitle}` : "A word you removed" })}
      />

      {list === null ? (
        error ? (
          <div className="words-state">
            <p className="inline-error" role="alert">
              {error}
            </p>
            <button type="button" className="quiet-button" onClick={() => void loadWords(reader)}>
              Try again
            </button>
          </div>
        ) : (
          <p className="words-state" role="status">
            Loading...
          </p>
        )
      ) : entries.length === 0 ? (
        <div className="words-zero">
          <p className="words-zero-line">
            You will meet a word you do not <mark>know</mark>.
          </p>
          <h2>Tap it, then tap Keep.</h2>
          <p>It waits here with the line you found it in, what it means there, and the way back to its page.</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="words-state">No word matches your search.</p>
      ) : (
        <>
          {/* A dictionary's guide words: the first and last on the page. One word needs none. */}
          <div className="words-guide" aria-hidden>
            <span>{shown[0]!.word}</span>
            {shown.length > 1 && <span>{shown.at(-1)!.word}</span>}
          </div>
          <div className="words-book">
            <div className="words-pages">
              {groups.map((group) => (
                <section key={group.letter} aria-labelledby={headingId(group.letter)} data-wide={group.entries.length > 1 || undefined}>
                  <h2 id={headingId(group.letter)} className="words-letter">
                    {group.letter}
                  </h2>
                  <div className="words-entries">
                    {group.entries.map((entry) => (
                      <WordEntry
                        key={entry.key}
                        entry={entry}
                        books={books}
                        open={open === entry.key}
                        onToggle={() => setOpen((now) => (now === entry.key ? null : entry.key))}
                        onRemove={remove}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
            {groups.length > 1 && (
              <nav className="words-thumb" aria-label="Letters">
                {groups.map((group) => (
                  <button key={group.letter} type="button" aria-label={`Words under ${group.letter}`} onClick={() => goToLetter(group.letter)}>
                    {group.letter}
                  </button>
                ))}
              </nav>
            )}
          </div>
        </>
      )}

      <div role="status">
        {removed && <UndoToast key={removed.word.id} message={`Removed "${removed.word.word}"${kept.waiting.has(removed.word.id) ? `. ${waitsFor(kept.why)}` : ""}`} autoFocus={removed.byKeyboard} onUndo={undo} onTimeout={() => setRemoved(null)} />}
      </div>
      {practising && <Practise entries={entries} onClose={() => setPractising(false)} />}
    </div>
  );
}
