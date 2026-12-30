import { Bookmark, Trash2, Undo2, X } from "lucide-react";
import { useLayoutEffect, useRef, type MouseEvent } from "react";
import { Link } from "wouter";
import type { BookDetail, BookmarkNote } from "../../shared/types.ts";
import { chapterName, kindOf, minutes } from "./book.ts";
import "./chapter-list.css";

type Props = {
  book: BookDetail;
  currentId: string | null;
  onClose: () => void;
  /** In the order their passages come in the book. */
  bookmarks: BookmarkNote[];
  /** A bookmark was just removed and can be put back: the page's own Undo is out of reach behind this dialog. */
  canRestore: boolean;
  onOpenBookmark: (bookmark: BookmarkNote) => void;
  onRemoveBookmark: (id: string) => void;
  onRestore: () => void;
  /** Why the saved bookmarks could not be loaded; null when the list is what there is. */
  bookmarksMissing: string | null;
};

/**
 * The table of contents, as a modal dialog: the page behind is out of reach until it closes, and closing it puts
 * focus back where it was. A chapter already on the page is scrolled to; any other starts the book from there.
 */
export function ChapterList({ book, currentId, onClose, bookmarks, canRestore, onOpenBookmark, onRemoveBookmark, onRestore, bookmarksMissing }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLOListElement>(null);

  useLayoutEffect(() => {
    const box = dialog.current;
    const rows = list.current;
    if (!box || !rows) return;
    box.showModal();
    // Open with the reader's own chapter in the middle of the list, so a late chapter is not below the fold,
    // and start the keyboard there too.
    const row = rows.querySelector<HTMLElement>('[aria-current="page"]') ?? rows.querySelector<HTMLElement>("a");
    if (row) {
      const rowBox = row.getBoundingClientRect();
      const listBox = rows.getBoundingClientRect();
      rows.scrollTop += rowBox.top - listBox.top - (listBox.height - rowBox.height) / 2;
      row.focus({ preventScroll: true });
    }
    return () => {
      if (box.open) box.close();
    };
  }, []);

  const close = () => dialog.current?.close();

  // A click on the dimmed page around the list reaches the dialog itself, outside its box.
  function closeOnBackdrop(event: MouseEvent<HTMLDialogElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const outside = event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom;
    if (event.target === event.currentTarget && outside) close();
  }

  function pick(event: MouseEvent, chapterId: string) {
    close();
    const section = document.querySelector(`[data-chapter="${CSS.escape(chapterId)}"]`);
    if (!section) return;
    event.preventDefault();
    section.scrollIntoView({ block: "start" });
  }

  return (
    <dialog ref={dialog} className="toc" aria-labelledby="toc-title" onClose={onClose} onClick={closeOnBackdrop}>
      <header className="toc-head">
        <h2 id="toc-title">Chapters</h2>
        <button type="button" className="icon-button" aria-label="Close chapters" onClick={close}>
          <X size={20} aria-hidden />
        </button>
      </header>
      {canRestore && (
        <p className="toc-undo" role="status">Bookmark removed. <button type="button" className="link-button" autoFocus onClick={onRestore}><Undo2 size={16} aria-hidden /> Undo</button></p>
      )}
      {bookmarksMissing && <p className="toc-undo" role="status">Saved bookmarks may be missing. {bookmarksMissing}</p>}
      {book.madeParts && <p className="toc-made">This book came without chapter names, so DeepRead split it into parts.</p>}
      <ol ref={list}>
        {book.chapters.map((item) => (
          // Front and back matter stay one tap away, but quieter and without a reading time.
          <li key={item.id} className={kindOf(item) !== "body" ? "toc-matter" : chapterName(book, item.id) !== item.title ? "toc-part" : undefined}>
            <Link
              href={`/book/${book.id}/${item.id}`}
              className="toc-link"
              aria-current={item.id === currentId ? "page" : undefined}
              onClick={(event) => pick(event, item.id)}
            >
              <span>{item.opening ? `${item.title}: ${item.opening}` : item.title}</span>
              {kindOf(item) === "body" && <span className="toc-time">{minutes(item.wordCount)} min</span>}
            </Link>
            {bookmarks.filter((mark) => mark.chapterId === item.id).map((mark) => (
              <div key={mark.id} className="toc-bookmark">
                <button type="button" className="toc-bookmark__open" onClick={() => { close(); onOpenBookmark(mark); }}>
                  <Bookmark size={14} aria-hidden />
                  <span className="visually-hidden">Bookmark: </span>
                  <span className="toc-bookmark__quote">{mark.quote}</span>
                </button>
                <button type="button" className="icon-button" aria-label={`Remove bookmark: ${mark.quote.slice(0, 40)}`} title="Remove bookmark" onClick={() => onRemoveBookmark(mark.id)}>
                  <Trash2 size={16} aria-hidden />
                </button>
              </div>
            ))}
          </li>
        ))}
      </ol>
    </dialog>
  );
}
