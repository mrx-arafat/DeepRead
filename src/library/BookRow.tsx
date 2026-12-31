import { reviewMessage, reviewPending } from "../../shared/pdf-review.ts";
import { ChevronDown } from "lucide-react";
import { memo, useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { Link } from "wouter";
import type { BookSummary, BookUpdate, ReadingStatus } from "../../shared/types.ts";
import type { OnDevice } from "../offline/keepBooks.ts";
import { BookEditDialog } from "./BookEditDialog.tsx";
import { BookMenu } from "./BookMenu.tsx";
import { BookTitle } from "./BookTitle.tsx";
import { readingNote, shortTitle } from "./bookText.ts";
import { READING_AGAIN } from "./fixText.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { Cover } from "./Cover.tsx";
import { DeviceNote, isOutOfReach } from "./OnDevice.tsx";
import type { DeviceAction } from "./OnDevice.tsx";
import { startOpening } from "./openBook.ts";
import { reviewNote } from "./reviewNote.ts";
import { ShareDialog } from "./ShareDialog.tsx";
import "../reader/review.css";

const STATUSES: Record<ReadingStatus, string> = { saved: "Saved for later", reading: "Reading", finished: "Finished" };

export type Mode = "view" | "edit" | "delete" | "share" | "again";

type Props = {
  book: BookSummary;
  mode: Mode;
  /** The book whose save or removal is in flight. Every other row waits, so only one request runs at a time. */
  pending: string | null;
  deleteError: string | null;
  /** The book's PDF is being read again. */
  rereading: boolean;
  /** What the library's notice about old PDFs says of this book (fixTags). */
  tag?: string;
  /** How the book stands on this device; absent where none can be kept. */
  device?: OnDevice;
  /** DeepRead is out of reach: only what is on this device can be read. */
  away?: boolean;
  /** When the reader's sign-in ends, and with it the copies on this device; null without profiles. */
  expiresAt?: string | null;
  /** True once, right after the book next to this one was removed: focus lands on this book's title link. */
  focusLink: boolean;
  /** True once, right after this book moved between the Pinned and Your books lists: focus lands on its "More actions" button. */
  focusMenu: boolean;
  /** Who is reading, with profiles on: they may share their own books with the others. Null without profiles. */
  readerId: string | null;
  /** The book read last wears a ribbon. */
  current?: boolean;
  /** The book is on the shelf's first screen (Cover.tsx). */
  first?: boolean;
  // The book comes with each call, so one function serves every row and a row is drawn again only when its own props change.
  onMode: (id: string, mode: Mode) => void;
  onPin: (book: BookSummary) => void;
  onStatus: (book: BookSummary, status: ReadingStatus) => void;
  onSave: (id: string, update: BookUpdate) => Promise<void>;
  onCoverChange: (id: string, picture: Blob) => Promise<void>;
  onCoverReset: (id: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
  onReadAgain: (book: BookSummary) => Promise<void>;
  /** Has the text of a book checked again, after a check that did not finish. Rejects with the reason it was refused. */
  onRetry: (book: BookSummary) => Promise<void>;
  onDevice?: (book: BookSummary, action: DeviceAction) => void;
};

/** One book on the shelf: its cover (a link to the book), how far the reader is, and what else can be done to it. */
export const BookRow = memo(function BookRow({ book, mode, pending, deleteError, rereading, tag, device, away = false, expiresAt = null, focusLink, focusMenu, readerId, current, first, onMode, onPin, onStatus, onSave, onCoverChange, onCoverReset, onRemove, onReadAgain, onRetry, onDevice }: Props) {
  const questionId = useId();
  const link = useRef<HTMLAnchorElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  // Set only when the reader closes this book's form or question, so focus returns to the "more" button that
  // opened it and is never pulled back when another book takes over.
  const returnFocus = useRef(false);
  const busy = pending === book.id;
  const retryButton = useRef<HTMLButtonElement>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState("");

  useEffect(() => {
    if (mode === "delete" || mode === "again") {
      // The safe choice gets focus; it is also where focus lands again if the removal fails.
      keepButton.current?.focus();
    } else if (mode === "view" && returnFocus.current) {
      menuButton.current?.focus();
      returnFocus.current = false;
    }
  }, [mode, deleteError]);

  useEffect(() => {
    if (focusLink) link.current?.focus();
  }, [focusLink]);

  useEffect(() => {
    if (focusMenu) menuButton.current?.focus();
  }, [focusMenu]);

  function close() {
    returnFocus.current = true;
    onMode(book.id, "view");
  }

  async function retry() {
    if (retrying) return;
    setRetrying(true);
    setRetryError("");
    const held = document.activeElement === retryButton.current;
    try {
      await onRetry(book);
      // The button goes with the failed line: focus moves to the book rather than to the top of the page.
      const now = document.activeElement;
      if (held && (now === document.body || now === retryButton.current)) link.current?.focus();
    } catch (cause) {
      setRetryError(cause instanceof Error ? cause.message : "Could not try again.");
    }
    setRetrying(false);
  }

  function startReadingAgain() {
    // The "more" button waits while the text is read, so focus goes to the book instead.
    onMode(book.id, "view");
    link.current?.focus();
    void onReadAgain(book);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLLIElement>) {
    // Like the edit form: Escape backs out of the question, and does nothing while the removal is in flight.
    if (event.key === "Escape" && (mode === "delete" || mode === "again") && !busy) close();
  }

  const open = () => startOpening(book.id, reviewPending(book.review) ? undefined : book.progress?.chapterId ?? book.openingChapterId);
  const note = readingNote(book);
  const improving = rereading ? (tag === READING_AGAIN ? tag : "Fixing the text...") : book.review && reviewPending(book.review) ? reviewMessage(book.review) : null;
  const checked = reviewNote(book);
  const failed = checked?.kind === "failed" && !improving;
  // The word about a finished check takes the place of the reading time, so the row grows by nothing.
  const detail = checked?.kind === "checked" ? checked.words : note.detail;
  // "New", of a book not started yet, would read as the opposite of "Added before" beside it.
  const lead = improving ?? (tag && note.lead === "New" ? null : note.lead);
  const { sharedBy } = book;
  return (
    <li className="shelf-item" data-state={note.state} data-current={current || undefined} data-improving={improving ? true : undefined} data-new={(book.progress === null && book.readingStatus === "reading") || undefined} data-away={isOutOfReach(device, away) || undefined} onKeyDown={handleKeyDown}>
      {/* The tooltip carries the whole title: a long one is cut short on the cover. The cover opens the book for a
          pointer only: the title under it is the book's one link for the keyboard and for a screen reader, which
          would otherwise meet the same link twice in a row, under the same name. */}
      <Link href={`/book/${book.id}`} className="shelf-link" title={book.title} aria-hidden="true" tabIndex={-1} onClick={open}>
        <Cover book={book} first={first} />
        {/* Who shared it, as a small picture in the cover's corner: a line of words under it would push the book's
            status menu out of line with its neighbours'. The sentence for a screen reader is with the book's words. */}
        {sharedBy && (
          <span className="shelf-shared" title={`Shared by ${sharedBy.name}`}>
            <Avatar profile={sharedBy} size={26} />
          </span>
        )}
      </Link>
      <div className="shelf-description">
        {/* BookTitle carries the tooltip with the whole title, so the link has none of its own. */}
        <h3><Link ref={link} href={`/book/${book.id}`} onClick={open}><BookTitle title={book.title} /></Link></h3>
        {book.author && <p>{book.author}</p>}
      </div>
      {/* Always there, so books that have not been started line up with the ones that have. */}
      <span className="read-bar" aria-hidden data-empty={book.progress === null || undefined}>
        <span style={{ width: `${note.percent}%` }} />
      </span>
      {mode === "delete" ? (
        <div className="shelf-confirm" role="group" aria-labelledby={questionId}>
          <p id={questionId}>
            {sharedBy
              ? `Remove “${shortTitle(book.title)}” from your library? ${sharedBy.name} keeps the book, and if they share it again your notes and place come back.`
              : `Remove “${shortTitle(book.title)}” and the notes you made in it? This cannot be undone.`}
          </p>
          <div className="shelf-confirm-actions">
            <button type="button" className="link-button danger" disabled={busy} onClick={() => void onRemove(book.id)}>
              {busy ? "Removing..." : "Remove"}
            </button>
            <button ref={keepButton} type="button" className="link-button" disabled={busy} onClick={close}>
              Keep
            </button>
          </div>
        </div>
      ) : mode === "again" ? (
        <div className="shelf-confirm" role="group" aria-labelledby={questionId}>
          <p id={questionId}>Read the PDF again?</p>
          <p className="shelf-confirm-more">
            It takes a minute or two. Changed paragraphs are translated again{book.review && ", and what the text check corrected is lost"}.
          </p>
          <div className="shelf-confirm-actions">
            <button type="button" className="link-button" onClick={startReadingAgain}>
              Fix text
            </button>
            <button ref={keepButton} type="button" className="link-button" onClick={close}>
              Not now
            </button>
          </div>
        </div>
      ) : (
        <div className="shelf-info">
          <p className={failed ? "shelf-meta shelf-meta-retry" : "shelf-meta"}>
            {lead && <span className="shelf-meta-lead">{lead}</span>}
            {failed ? (
              <>
                <span>Text check failed.</span>
                <button ref={retryButton} type="button" className="link-button shelf-retry" aria-disabled={retrying || undefined} onClick={() => void retry()}>
                  {retrying ? "Trying again..." : "Try again"}
                </button>
              </>
            ) : (
              !improving && (
                <DeviceNote device={device} away={away}>
                  {tag ? <span className="shelf-tag">{tag}</span> : detail && <span>{detail}</span>}
                </DeviceNote>
              )
            )}
            {/* The chapter is on the Continue card for the book read last; every book tells a screen reader where it stopped. */}
            {book.progress && <span className="visually-hidden">Stopped in {book.progress.chapterTitle}</span>}
            {sharedBy && <span className="visually-hidden">{sharedBy.name} shared this book with you.</span>}
          </p>
          <BookMenu
            bookId={book.id}
            title={book.title}
            disabled={pending !== null || rereading}
            triggerRef={menuButton}
            pinned={book.pinnedAt !== undefined}
            onPin={() => onPin(book)}
            shared={sharedBy !== undefined}
            edition={book.sourceFormat === "epub"}
            onEdit={sharedBy ? undefined : () => onMode(book.id, "edit")}
            onShare={sharedBy || readerId === null ? undefined : () => onMode(book.id, "share")}
            onReadAgain={sharedBy || book.sourceFormat === "epub" ? undefined : () => onMode(book.id, "again")}
            oldReading={book.oldReading}
            // While the text is being checked it changes: the book is kept once that is done.
            device={device && onDevice && !reviewPending(book.review) ? { device, away, expiresAt, onDevice: (action) => onDevice(book, action) } : undefined}
            onRemove={() => onMode(book.id, "delete")}
          />
        </div>
      )}
      {/* Above the status and the "more" button, which stay at the foot of the card, level with its neighbours'. */}
      {mode !== "delete" && failed && retryError && (
        <p className="inline-error shelf-item-error" role="alert">
          {retryError}
        </p>
      )}
      {mode !== "delete" && mode !== "again" && (
        <div className="shelf-status">
          <label className="visually-hidden" htmlFor={`status-${book.id}`}>Reading status for {book.title}</label>
          <select id={`status-${book.id}`} value={book.readingStatus} disabled={pending !== null} onChange={(event) => onStatus(book, event.target.value as ReadingStatus)}>
            {Object.entries(STATUSES).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
          {/* Under a cover the menu lies clear over these words: a closed menu cannot shorten its own, and the
              narrowest phones have no room for "Saved for later" beside the "more" button. */}
          <span className="shelf-status-word" aria-hidden>
            {book.readingStatus === "saved" ? <>Saved<i> for later</i></> : STATUSES[book.readingStatus]}
            <ChevronDown size={14} aria-hidden />
          </span>
        </div>
      )}
      {deleteError && (
        <p className="inline-error shelf-item-error" role="alert">
          {deleteError}
        </p>
      )}
      {mode === "edit" && (
        <BookEditDialog
          book={book}
          saving={busy}
          onSave={(update) => onSave(book.id, update)}
          onCover={{ change: (picture) => onCoverChange(book.id, picture), reset: () => onCoverReset(book.id) }}
          onClose={close}
        />
      )}
      {mode === "share" && readerId !== null && <ShareDialog book={book} readerId={readerId} onClose={close} />}
    </li>
  );
});
