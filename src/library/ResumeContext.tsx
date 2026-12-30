import { ArrowRight, RotateCcw, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Link, useLocation } from "wouter";
import type { ResumeContextResponse } from "../../shared/types.ts";
import { api } from "../api.ts";
import type { Passage } from "../reader/notebookSource.ts";
import { passageHref } from "../reader/passageLink.ts";
import type { PassageVisit } from "../reader/passageLink.ts";
import { LastTime } from "./LastTime.tsx";
import { useLastTime, type LeftBook } from "./lastTime.ts";
import { startOpening } from "./openBook.ts";

interface Props {
  book: LeftBook;
  onClose: () => void;
  /** Goes to a passage of the book that is open under the reminder. Left out on the shelf, where the book is opened at it. */
  onOpen?: (passage: Passage) => void;
}

/** The server checks both book and highlight access before returning a bounded reminder. */
export async function loadResumeContext(book: LeftBook, signal: AbortSignal): Promise<ResumeContextResponse> {
  return api.getResumeContext(book.id, book.progress, signal);
}

/** A read-only reminder over the shelf or the open book; loading and dismissal never write reading progress. */
export function ResumeContext({ book, onClose, onOpen }: Props): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const headingId = useId();
  const [content, setContent] = useState<ResumeContextResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [last, writeAgain] = useLastTime(book, content !== null);
  const [, navigate] = useLocation();

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setContent(null);
    setError(null);
    void loadResumeContext(book, controller.signal).then(
      (result) => {
        if (!controller.signal.aborted) setContent(result);
      },
      (reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "Your place could not be loaded. Please try again.");
      },
    );
    return () => controller.abort();
  }, [book.id, book.progress.chapterId, book.progress.blockId, book.progress.offset, attempt]);

  /** A visit either way: "Back to my page" leads back to the saved place. */
  const openLine = (passage: Passage) => {
    onClose();
    if (onOpen) return onOpen(passage);
    startOpening(book.id, passage.chapterId);
    const state: PassageVisit = { passageMark: { quote: passage.quote, offset: passage.offset } };
    navigate(passageHref(book.id, passage.chapterId, passage.blockId), { state });
  };

  // The book's words wait a moment for whether a recap goes over them.
  const shown = last.status === "unknown" ? null : content;
  const context = shown?.context;
  const missing = shown !== null && (!shown.chapter || context?.state === "missing");

  return (
    <dialog
      ref={dialog}
      className="shelf-dialog resume-dialog"
      aria-labelledby={headingId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <div className="resume-heading">
        <h2 id={headingId}>Where I left off</h2>
        <button type="button" className="icon-button" aria-label="Close reading context" title="Close reading context" onClick={onClose}>
          <X size={20} aria-hidden />
        </button>
      </div>
      <p className="resume-book">{book.title}</p>
      <p className="resume-chapter">{book.progress.chapterTitle}</p>
      {!shown && !error && <p className="resume-quiet" role="status">Finding your place...</p>}
      {error && <p className="inline-error" role="alert">{error}</p>}
      {missing && <p className="resume-quiet">The saved passage is no longer available. Open the book to find your place.</p>}
      {shown && !missing && <LastTime last={last} onAgain={writeAgain} onOpen={openLine} />}
      {context?.state === "start" && <p className="resume-quiet">You are at the beginning of this chapter. There is no preceding passage here yet.</p>}
      {context?.excerpt && (
        <section className="resume-passage" aria-label="Before your saved place">
          <h3>Before your saved place</h3>
          <blockquote>{context.excerpt}</blockquote>
        </section>
      )}
      {context?.highlight && shown?.chapter && (
        <section className="resume-highlight" aria-label="Your highlight">
          <h3>Your highlight {book.sourceFormat !== "epub" && <span className="resume-source">on page {context.highlight.page}</span>}</h3>
          <blockquote>{context.highlight.quote}</blockquote>
          {onOpen ? <button type="button" className="quiet-button resume-view-source" onClick={() => openLine({ chapterId: shown.chapter!.id, ...context.highlight!, quote: context.highlight!.quote.replace(/\.\.\.$/, "") })}>
            View highlight in book <ArrowRight size={16} aria-hidden />
          </button> : <Link
            href={`/book/${book.id}/${shown.chapter.id}`}
            state={{
              place: { chapterId: shown.chapter.id, blockId: context.highlight.blockId, offset: context.highlight.offset },
              readingDetour: { bookId: book.id, returnTo: { chapterId: book.progress.chapterId, blockId: book.progress.blockId, offset: book.progress.offset ?? 0 } },
            }}
            className="quiet-button resume-view-source"
            onClick={() => {
              startOpening(book.id, shown.chapter?.id);
              onClose();
            }}
          >
            View highlight in book <ArrowRight size={16} aria-hidden />
          </Link>}
        </section>
      )}
      {context?.state === "ready" && !context.highlight && !shown?.noteError && <p className="resume-quiet">No saved highlight before this place in this chapter.</p>}
      {shown?.noteError && <p className="inline-error" role="alert">{shown.noteError}</p>}
      <div className="shelf-edit-actions">
        {(error || content?.noteError) && (
          <button type="button" className="quiet-button" onClick={() => setAttempt((n) => n + 1)}>
            <RotateCcw size={16} aria-hidden /> Try again
          </button>
        )}
        {onOpen ? <button type="button" className="button" onClick={onClose}>Continue<ArrowRight size={18} aria-hidden /></button> : error ? <button type="button" className="button" onClick={onClose}>Back to shelf</button> : <Link href={`/book/${book.id}`} className="button" onClick={() => { startOpening(book.id, book.progress.chapterId); onClose(); }}>
          {missing ? "Open book" : "Continue"}<ArrowRight size={18} aria-hidden />
        </Link>}
      </div>
    </dialog>
  );
}
