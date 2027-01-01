// What the page, the card beside the text and the Notebook share: a passage's book, the way to it, and my thought being written.
import { BookOpen, MapPin, Pencil, PencilLine, Trash2 } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent, ReactElement, RefObject } from "react";
import { MAX_WHY_CHARS } from "../../shared/connections.ts";
import type { BookSummary, ConnectedPassage, Connection } from "../../shared/types.ts";
import { Speak } from "../hear/Speak.tsx";
import { clothFor } from "../library/bookText.ts";
import { startOpening } from "../library/openBook.ts";
import { useHoldReader } from "../profiles/session.tsx";
import { passageHref } from "../reader/passageLink.ts";
import type { PassageVisit } from "../reader/passageLink.ts";
import type { Link } from "./spots.ts";
import "./connections.css";

/** The book of a passage, with the colour its cover is bound in, and the chapter. */
export function PassageSource({ passage }: { passage: Pick<ConnectedPassage, "bookTitle" | "chapterTitle"> }): ReactElement {
  return (
    <span className="passage-source">
      <span className="passage-cloth" data-cloth={clothFor(passage.bookTitle)} aria-hidden />
      <span>
        <b>{passage.bookTitle}</b>, {passage.chapterTitle}
      </span>
    </span>
  );
}

/** Whether a book is known to have left the shelf; one not heard of yet (null) has not. */
export const bookGone = (books: readonly BookSummary[] | null, bookId: string): boolean => books !== null && !books.some((book) => book.id === bookId);

/** Opens a passage of another book as a visit: the place the reader was at in it is left as it is. `cameFrom` names the way back. */
export function openConnected(passage: ConnectedPassage, cameFrom: string, navigate: (to: string, options: { state: PassageVisit }) => void): void {
  startOpening(passage.bookId, passage.chapterId);
  const { quote, offset } = passage;
  navigate(passageHref(passage.bookId, passage.chapterId, passage.blockId), { state: { passageMark: { quote, ...(offset !== undefined && { offset }) }, cameFrom } });
}

type OpenPassageProps = {
  passage: ConnectedPassage;
  gone: boolean;
  /** The passage is in the book being read. */
  here?: boolean;
  onOpen: (passage: ConnectedPassage) => void;
};

export function OpenPassage({ passage, gone, here = false, onOpen }: OpenPassageProps): ReactElement {
  if (gone) return <p className="passage-gone">{passage.bookTitle} is no longer in your library. The line and your thought stay here.</p>;
  return (
    <button type="button" className="passage-open" onClick={() => onOpen(passage)}>
      {here ? <MapPin size={18} aria-hidden /> : <BookOpen size={18} aria-hidden />} <span>{here ? "Go to this line" : `Open in ${passage.bookTitle}`}</span>
    </button>
  );
}

export type Writing = { writing: boolean; start: () => void; stop: () => void; opener: RefObject<HTMLButtonElement | null> };

/** A thought written in place. The box that had the keyboard goes as it closes, so the keyboard goes back to the button that opened it. */
export function useWriting(): Writing {
  const [writing, setWriting] = useState(false);
  const opener = useRef<HTMLButtonElement>(null);
  const wrote = useRef(false);
  useEffect(() => {
    if (wrote.current && !writing) opener.current?.focus();
    wrote.current = writing;
  }, [writing]);
  return { writing, start: () => setWriting(true), stop: () => setWriting(false), opener };
}

type WhyEditorProps = {
  why: string;
  /** The passage the reader's own line is put together with, where only one is in sight. */
  quote?: string;
  /** Resolves false when DeepRead did not take it: the words stay in the box. */
  onSave: (why: string) => Promise<boolean>;
  onCancel: () => void;
};

/** A thought being written or changed. Empty is a choice too: the connection stands without one. */
export function WhyEditor({ why, quote, onSave, onCancel }: WhyEditorProps): ReactElement {
  const [draft, setDraft] = useState(why);
  const [state, setState] = useState<"writing" | "saving" | "failed">("writing");
  const field = useRef<HTMLTextAreaElement>(null);
  const box = useRef<HTMLDivElement>(null);
  // What turns blue while the reader speaks (hear/Speak.tsx): the card or the sheet of connections in the book, else this box alone.
  const card = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    card.current = box.current?.closest<HTMLElement>(".connected-card, .connected-sheet-page") ?? box.current;
  }, []);
  const label = useId();
  useHoldReader();
  useEffect(() => {
    field.current?.focus();
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length);
  }, []);
  async function save(): Promise<void> {
    if (state === "saving") return;
    setState("saving");
    if (!(await onSave(draft.trim()))) setState("failed");
  }
  function keys(event: KeyboardEvent): void {
    if (event.key === "Escape") {
      // Closes the writing alone, not the card or the page it is on.
      event.stopPropagation();
      event.preventDefault();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) void save();
  }
  return (
    <div ref={box} className="why-editor" onKeyDown={keys}>
      <label id={label}>
        <span className="visually-hidden">Why do they belong together?</span>
        <textarea ref={field} rows={3} maxLength={MAX_WHY_CHARS} placeholder="Why do they belong together?" value={draft} onChange={(event) => setDraft(event.target.value)} />
      </label>
      {state === "failed" && (
        <p className="inline-error" role="alert">
          That was not saved. Your words are still here.
        </p>
      )}
      <div className="why-acts">
        <button type="button" className="button" disabled={state === "saving"} onClick={() => void save()}>
          {state === "failed" ? "Try again" : "Save"}
        </button>
        <button type="button" className="quiet-button" onClick={onCancel}>
          Cancel
        </button>
        <Speak value={draft} onWords={setDraft} max={MAX_WHY_CHARS} card={card} quote={quote} busy={state === "saving"} field={field} />
      </div>
    </div>
  );
}

export type LinksProps = {
  links: Link[];
  /** The book being read. */
  bookId: string;
  books: readonly BookSummary[] | null;
  onOpen: (passage: ConnectedPassage) => void;
  onRewrite: (connection: Connection, why: string) => Promise<boolean>;
  onRemove: (connection: Connection, byKeyboard: boolean) => void;
  /** What to say under one that waits for DeepRead, where the page's own message about it is not seen. */
  held?: (id: string) => string;
};

function LinkedPassage({ link: { connection, other }, bookId, books, onOpen, onRewrite, onRemove, held }: Omit<LinksProps, "links"> & { link: Link }): ReactElement {
  const { writing, start, stop, opener } = useWriting();
  const { why } = connection;
  const waits = held?.(connection.id);
  return (
    <li className="linked">
      <PassageSource passage={other} />
      <blockquote>{other.quote}</blockquote>
      {writing ? (
        <WhyEditor
          why={why ?? ""}
          quote={other.quote}
          onSave={async (next) => {
            const saved = await onRewrite(connection, next);
            if (saved) stop();
            return saved;
          }}
          onCancel={stop}
        />
      ) : why === undefined ? (
        <button ref={opener} type="button" className="quiet-button linked-write" onClick={start}>
          <PencilLine size={18} aria-hidden /> Write why they belong together
        </button>
      ) : (
        <p className="linked-why">{why}</p>
      )}
      {waits && !writing && <p className="linked-held">{waits}</p>}
      {!writing && (
        <div className="linked-acts">
          <OpenPassage passage={other} here={other.bookId === bookId} gone={bookGone(books, other.bookId)} onOpen={onOpen} />
          {why !== undefined && (
            <button ref={opener} type="button" className="icon-button" aria-label="Edit why they belong together" title="Edit why they belong together" onClick={start}>
              <Pencil size={18} aria-hidden />
            </button>
          )}
          <button type="button" className="icon-button" aria-label="Remove connection" title="Remove connection" onClick={(event) => onRemove(connection, event.detail === 0)}>
            <Trash2 size={18} aria-hidden />
          </button>
        </div>
      )}
    </li>
  );
}

/** Everything a line is connected with, in the card beside the text, in a phone's sheet and in the Notebook. */
export function LinkedPassages({ links, ...rest }: LinksProps): ReactElement {
  return (
    <ul role="list" className="linked-passages">
      {links.map((link) => (
        <LinkedPassage key={link.connection.id} link={link} {...rest} />
      ))}
    </ul>
  );
}

export const connectedWith = (count: number): string => (count === 1 ? "Connected with" : `Connected with ${count} passages`);
