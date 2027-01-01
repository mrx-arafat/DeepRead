// Connecting a line: the reader chooses the other passage among those they saved, or finds it in any of their books by
// its words, and writes why.
// On a computer both passages face each other in one window; a phone goes in two steps, first which, then why.
import { ArrowLeft, Blend, Highlighter, Search, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { MouseEvent, MutableRefObject, ReactElement } from "react";
import { MAX_WHY_CHARS } from "../../shared/connections.ts";
import type { SavedBook } from "../../shared/connections.ts";
import type { ConnectedPassage, Connection } from "../../shared/types.ts";
import { Speak } from "../hear/Speak.tsx";
import { clothFor } from "../library/bookText.ts";
import { PassageSource } from "./ConnectionParts.tsx";
import { FoundRows, noneFound, searchable, useFoundBooks } from "./FoundBooks.tsx";
import type { FoundBooks } from "./FoundBooks.tsx";
import { choicesFor, piecesOf } from "./spots.ts";
import { useKeyboardRoom } from "./useKeyboardRoom.ts";
import { useSavedPassages } from "./useSavedPassages.ts";
import type { SavedShelf } from "./useSavedPassages.ts";
import "./connect.css";

/** What was chosen and written before the window was closed, so a stray press on the page behind it loses nothing. */
export type ConnectDraft = { other: ConnectedPassage | null; why: string };

type Props = {
  line: ConnectedPassage;
  /** What the reader saved in the open book, as this page knows it. */
  here: SavedBook;
  connections: readonly Connection[];
  compact: boolean;
  draft: ConnectDraft;
  onDraft: (draft: ConnectDraft) => void;
  /** Resolves to why it could not be saved, or null once it is. */
  onSave: (other: ConnectedPassage, why: string) => Promise<string | null>;
  /** Saves this line for later, when the other one is not saved yet; absent when it is saved already. */
  onHighlight?: () => void;
  onClose: () => void;
};

/** At first the list is as long as a reader looks through; the rest is one press away. */
const SHOWN = 60;

/** What the list is narrowed to: words, one book, or both. */
type Narrowed = { query: string; bookId: string | null };

type PickerProps = Pick<Props, "line" | "connections" | "compact" | "onHighlight"> & {
  shelf: SavedShelf;
  /** The lines of the reader's books that hold the words typed. */
  found: FoundBooks;
  /** How far down the list was, kept for coming back from the second step. */
  scroll: MutableRefObject<number>;
  narrowed: Narrowed;
  onNarrow: (narrowed: Narrowed) => void;
  onPick: (passage: ConnectedPassage) => void;
};

function Picker({ line, shelf, found, scroll, narrowed, onNarrow, connections, compact, onHighlight, onPick }: PickerProps): ReactElement {
  const { query, bookId } = narrowed;
  const [shown, setShown] = useState(SHOWN);
  const field = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    if (list.current) list.current.scrollTop = scroll.current;
  }, [scroll]);
  // Once the window is open: it is opened after this list is in it. Not on a phone, whose keyboard would cover the list
  // before the reader has seen it.
  useEffect(() => {
    if (compact) return;
    const frame = requestAnimationFrame(() => field.current?.focus({ preventScroll: true }));
    return () => cancelAnimationFrame(frame);
  }, [compact]);
  // Each book with how many passages can be chosen in it, in the order the list has them.
  const books = useMemo(() => {
    const counts = new Map<string, { title: string; count: number }>();
    for (const { passage } of choicesFor(shelf.books, line, [], "", null)) {
      const known = counts.get(passage.bookId);
      if (known) known.count += 1;
      else counts.set(passage.bookId, { title: passage.bookTitle, count: 1 });
    }
    return [...counts].map(([id, book]) => ({ id, ...book }));
  }, [shelf.books, line]);
  const choices = useMemo(() => choicesFor(shelf.books, line, connections, query, bookId), [shelf.books, line, connections, query, bookId]);
  const all = books.reduce((sum, book) => sum + book.count, 0);
  // Nothing in the one book it is narrowed to, though another book has it: said as it is, with the way there.
  const elsewhere = useMemo(() => bookId !== null && choices.length === 0 && choicesFor(shelf.books, line, connections, query, null).length > 0, [shelf.books, line, connections, query, bookId, choices]);
  const narrow = (change: Partial<Narrowed>): void => {
    onNarrow({ ...narrowed, ...change });
    setShown(SHOWN);
  };
  const asked = query.trim() !== "";
  const inBooks = searchable(query);
  const later = onHighlight ? (
    <>
      <p>{inBooks ? "Maybe that book is not here yet. " : asked && "Maybe it is not saved yet. "}Highlight this line now. When you meet the other one, highlight it and tap Connect there.</p>
      <button type="button" className="quiet-button" onClick={onHighlight}>
        <Highlighter size={18} aria-hidden /> Highlight this line
      </button>
    </>
  ) : (
    <p>This line is saved. When you meet the other one, select it and tap Connect there.</p>
  );
  const tally = `${choices.length} saved ${choices.length === 1 ? "passage" : "passages"}${shelf.loading ? ", looking for more..." : ""}`;

  return (
    <div className="connect-picker">
      <div className="connect-find">
        <Search size={18} aria-hidden />
        <input ref={field} type="search" aria-label="Search your books" placeholder="Search your books" autoComplete="off" enterKeyHint="search" value={query} onChange={(event) => narrow({ query: event.target.value })} />
        {query && (
          <button
            type="button"
            className="icon-button"
            aria-label="Clear search"
            onClick={() => {
              narrow({ query: "" });
              field.current?.focus();
            }}
          >
            <X size={16} aria-hidden />
          </button>
        )}
      </div>
      {compact && books.length > 1 && (
        <div className="connect-chips" role="group" aria-label="Show passages from">
          <button type="button" aria-pressed={bookId === null} onClick={() => narrow({ bookId: null })}>
            All <small>{all}</small>
          </button>
          {books.map(({ id, title, count }) => (
            <button key={id} type="button" aria-pressed={bookId === id} onClick={() => narrow({ bookId: id })}>
              <span className="passage-cloth" data-cloth={clothFor(title)} aria-hidden />
              <span>{title}</span> <small>{count}</small>
            </button>
          ))}
        </div>
      )}
      <div className="connect-tally">
        <span role="status">{shelf.loading && choices.length === 0 ? "Looking for what you saved..." : choices.length > 0 ? tally : <span className="visually-hidden">No saved passage found</span>}</span>
        {!compact && books.length > 1 && (
          <select aria-label="Show passages from" value={bookId ?? ""} onChange={(event) => narrow({ bookId: event.target.value || null })}>
            <option value="">All books</option>
            {books.map(({ id, title }) => (
              <option key={id} value={id}>
                {title}
              </option>
            ))}
          </select>
        )}
      </div>
      {shelf.failed && (
        <p className="connect-failed inline-error" role="alert">
          Your other books could not be looked through.{" "}
          <button type="button" className="link-button" onClick={shelf.retry}>
            Try again
          </button>
        </p>
      )}
      {choices.length > 0 || (inBooks && !elsewhere) ? (
        <ul
          ref={list}
          role="list"
          className="connect-list"
          onScroll={(event) => {
            scroll.current = event.currentTarget.scrollTop;
          }}
        >
          {choices.slice(0, shown).map(({ passage, connected }) => (
            <li key={JSON.stringify([passage.bookId, passage.chapterId, passage.blockId, passage.offset, passage.quote])}>
              <button type="button" disabled={connected} onClick={() => onPick(passage)}>
                <span className="connect-quote">{piecesOf(passage.quote, query).map(({ text, found }, at) => (found ? <mark key={at}>{text}</mark> : text))}</span>
                <PassageSource passage={passage} />
                {connected && <span className="connect-already">Connected already</span>}
              </button>
            </li>
          ))}
          {choices.length > shown && (
            <li>
              <button type="button" className="connect-more" onClick={() => setShown(shown + SHOWN)}>
                Show more
              </button>
            </li>
          )}
          <FoundRows found={found} typed={query} line={line} connections={connections} bookId={bookId} onPick={onPick}>
            {choices.length === 0 && noneFound(found, query, bookId) && later}
          </FoundRows>
        </ul>
      ) : elsewhere ? (
        <div className="connect-none">
          <p>
            <b>No saved passage from {books.find(({ id }) => id === bookId)?.title ?? "this book"} has these words.</b>
          </p>
          <p>Another book has them.</p>
          <button
            type="button"
            className="quiet-button"
            onClick={() => {
              narrow({ bookId: null });
              // This button goes; on a phone the field would bring the keyboard up over the list.
              if (!compact) field.current?.focus();
            }}
          >
            Look in all books
          </button>
        </div>
      ) : (
        !shelf.loading && (
          <div className="connect-none">
            <p>
              <b>{asked ? "No saved passage has these words." : "You have no other saved passage yet."}</b>
            </p>
            <p>Type a few words of the other line to find it in your books.</p>
            {later}
          </div>
        )
      )}
    </div>
  );
}

function Side({ passage }: { passage: ConnectedPassage }): ReactElement {
  return (
    <figure>
      <figcaption>
        <PassageSource passage={passage} />
      </figcaption>
      <blockquote>{passage.quote}</blockquote>
    </figure>
  );
}

export function ConnectDialog({ line, here, connections, compact, draft, onDraft, onSave, onHighlight, onClose }: Props): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const titleId = useId();
  const whyId = useId();
  const { other, why } = draft;
  // Kept here, so that going back from the second step finds the list as it was.
  const shelf = useSavedPassages(here);
  const [narrowed, setNarrowed] = useState<Narrowed>({ query: "", bookId: null });
  const found = useFoundBooks(narrowed.query);
  const scroll = useRef(0);
  useKeyboardRoom(dialog, compact);
  // Closed before it leaves the page: only then does the browser give the keyboard back to where it was.
  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>): void {
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && outside) onClose();
  }
  function pick(passage: ConnectedPassage): void {
    setError(null);
    onDraft({ other: passage, why });
    // The button that had the keyboard is gone. On a phone the reader sees the pair before the keyboard covers half of it.
    if (compact) heading.current?.focus();
    else requestAnimationFrame(() => field.current?.focus());
  }
  function chooseAnother(): void {
    onDraft({ other: null, why });
    if (compact) heading.current?.focus();
  }
  async function save(): Promise<void> {
    if (!other || saving) return;
    setSaving(true);
    setError(null);
    const failed = await onSave(other, why.trim());
    if (failed === null) return;
    setSaving(false);
    setError(failed);
  }

  const picker = <Picker line={line} shelf={shelf} found={found} scroll={scroll} narrowed={narrowed} onNarrow={setNarrowed} connections={connections} compact={compact} onHighlight={onHighlight} onPick={pick} />;
  const writing = (
    <form
      className="connect-why"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <label htmlFor={whyId}>Why do they belong together?</label>
      <textarea
        ref={field}
        id={whyId}
        rows={3}
        maxLength={MAX_WHY_CHARS}
        value={why}
        onChange={(event) => onDraft({ other, why: event.target.value })}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
        }}
      />
      <div className="connect-acts">
        <Speak value={why} onWords={(words) => onDraft({ other, why: words })} max={MAX_WHY_CHARS} card={dialog} quote={line.quote} busy={saving} field={field} />
        <button type="submit" className="button" disabled={!other || saving}>
          {saving ? "Saving..." : "Save connection"}
        </button>
      </div>
      {error ? (
        <p className="inline-error" role="alert">
          {error}
        </p>
      ) : (
        <p>You can leave this empty and write it later.</p>
      )}
    </form>
  );

  return (
    <dialog
      ref={dialog}
      className="connect"
      data-compact={compact || undefined}
      data-step={other ? "why" : "which"}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        // Escape while the reader speaks closes the speaking (hear/Speak.tsx), not the window around it.
        if (!event.currentTarget.querySelector(".hear")) onClose();
      }}
      onClick={closeOnBackdrop}
    >
      <header className="connect-head">
        {compact && other && (
          <button type="button" className="icon-button" aria-label="Choose another passage" onClick={chooseAnother}>
            <ArrowLeft size={20} aria-hidden />
          </button>
        )}
        <h2 ref={heading} id={titleId} tabIndex={-1}>{compact && !other ? "Connect this line with..." : "Connect two passages"}</h2>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={20} aria-hidden />
        </button>
      </header>
      {compact ? (
        other ? (
          <div className="connect-step">
            <div className="connect-pair">
              <Side passage={line} />
              <span className="connect-tie" data-tied>
                <Blend size={18} aria-hidden />
              </span>
              <Side passage={other} />
            </div>
            {writing}
          </div>
        ) : (
          <>
            <div className="connect-line">
              <PassageSource passage={line} />
              <blockquote>{line.quote}</blockquote>
            </div>
            {picker}
          </>
        )
      ) : (
        <>
          <div className="connect-spread">
            <Side passage={line} />
            <span className="connect-tie" data-tied={other !== null || undefined}>
              <Blend size={21} aria-hidden />
            </span>
            {other ? (
              <div className="connect-chosen">
                <Side passage={other} />
                <button type="button" className="quiet-button" onClick={chooseAnother}>
                  Choose another
                </button>
              </div>
            ) : (
              picker
            )}
          </div>
          {writing}
        </>
      )}
    </dialog>
  );
}
