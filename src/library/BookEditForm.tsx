import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent, ReactNode } from "react";
import type { BookSummary, BookUpdate } from "../../shared/types.ts";
import { Cover } from "./Cover.tsx";
import { maybePicture, NOT_A_PICTURE, prepareCover } from "./coverImage.ts";

// The same limits the server enforces, so the form never lets the reader type what would be refused.
const MAX_TITLE_CHARS = 200;
const MAX_AUTHOR_CHARS = 120;

/** The reader's own picture for the cover, saved as soon as it is chosen (apart from the title and author). */
export type CoverActions = {
  change: (picture: Blob) => Promise<void>;
  /** Back to the PDF's own first page. */
  reset: () => Promise<void>;
};

type Props = {
  book: BookSummary;
  saving: boolean;
  onSave: (update: BookUpdate) => Promise<void>;
  onCover: CoverActions;
  onClose: () => void;
  /** A field after the author that saves itself, as the cover does. */
  children?: ReactNode;
};

export function BookEditForm({ book, saving, onSave, onCover, onClose, children }: Props) {
  const titleId = useId();
  const titleErrorId = useId();
  const authorId = useId();
  const titleInput = useRef<HTMLInputElement>(null);
  const [title, setTitle] = useState(book.title);
  const [author, setAuthor] = useState(book.author ?? "");
  const [error, setError] = useState<string | null>(null);
  const pictureInput = useRef<HTMLInputElement>(null);
  const pictureButton = useRef<HTMLButtonElement>(null);
  const pictureHintId = useId();
  // The cover is saved on its own, as soon as a picture is chosen: what it is doing, and what went wrong.
  const [coverWork, setCoverWork] = useState<"choosing" | "resetting" | null>(null);
  const [coverError, setCoverError] = useState<string | null>(null);
  const [coverNotice, setCoverNotice] = useState("");
  const working = saving || coverWork !== null;
  const emptyTitle = title.trim() === "";

  useEffect(() => {
    // On a touch screen, focusing the title raises the keyboard over the cover and the buttons before the reader has
    // done anything: focus the first button instead, and the keyboard comes when they tap a field.
    if (window.matchMedia("(pointer: coarse)").matches) {
      pictureButton.current?.focus();
      return;
    }
    titleInput.current?.focus();
    titleInput.current?.setSelectionRange(0, 0);
    if (titleInput.current) titleInput.current.scrollLeft = 0;
  }, []);

  async function choosePicture(file: File | undefined) {
    if (!file || working) return;
    setCoverError(null);
    setCoverNotice("");
    if (!maybePicture(file)) {
      setCoverError(NOT_A_PICTURE);
      return;
    }
    setCoverWork("choosing");
    try {
      await onCover.change(await prepareCover(file));
      setCoverNotice("The cover was changed.");
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : "The cover could not be changed. Please try again.");
    } finally {
      setCoverWork(null);
    }
  }

  async function useOwnCover() {
    if (working) return;
    setCoverError(null);
    setCoverNotice("");
    setCoverWork("resetting");
    try {
      await onCover.reset();
      setCoverNotice("The book's own cover is back.");
    } catch (err) {
      setCoverError(err instanceof Error ? err.message : "The cover could not be changed. Please try again.");
    } finally {
      setCoverWork(null);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (working) return;
    if (emptyTitle) {
      // The reason is already on screen under the field; bring the reader back to it.
      titleInput.current?.focus();
      return;
    }
    const update: BookUpdate = { title: title.trim(), author: author.trim() === "" ? null : author.trim() };
    if (update.title === book.title && update.author === book.author) {
      onClose();
      return;
    }
    setError(null);
    try {
      await onSave(update);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your changes could not be saved. Please try again.");
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLFormElement>) {
    // Escape also ends an input-method composition (Bangla typing); that must not close the form.
    if (event.key === "Escape" && !working && !event.nativeEvent.isComposing) onClose();
  }

  return (
    <form
      className="shelf-edit"
      aria-label={`Edit ${book.title}`}
      // The browser's own "fill out this field" bubble would stand in for the sentence shown under the field.
      noValidate
      onSubmit={(event) => void submit(event)}
      onKeyDown={handleKeyDown}
    >
      <div className="shelf-field shelf-cover-field">
        <span className="shelf-field-label">Cover</span>
        <div className="shelf-cover-row">
          <div className="shelf-cover-preview" aria-hidden>
            <Cover book={book} />
          </div>
          <div className="shelf-cover-actions">
            <input
              ref={pictureInput}
              type="file"
              className="visually-hidden"
              accept="image/png,image/jpeg,image/webp"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                void choosePicture(event.target.files?.[0]);
                // The same file chosen again after a failure must still be noticed.
                event.target.value = "";
              }}
            />
            <button ref={pictureButton} type="button" className="quiet-button" disabled={working} aria-describedby={pictureHintId} onClick={() => pictureInput.current?.click()}>
              {coverWork === "choosing" ? "Changing the cover..." : "Choose a picture"}
            </button>
            {book.coverAt && (
              <button type="button" className="link-button shelf-cover-reset" disabled={working} onClick={() => void useOwnCover()}>
                {coverWork === "resetting" ? "Going back..." : "Use the book's own cover"}
              </button>
            )}
            <p id={pictureHintId} className="shelf-hint">
              A PNG, JPEG or WebP. A tall picture fits best: the library shows its middle.
            </p>
          </div>
        </div>
        {coverError && (
          <p className="inline-error" role="alert">
            {coverError}
          </p>
        )}
        <p className="visually-hidden" role="status">
          {coverNotice}
        </p>
      </div>
      <div className="shelf-field">
        <label htmlFor={titleId}>Title</label>
        <input
          ref={titleInput}
          id={titleId}
          value={title}
          maxLength={MAX_TITLE_CHARS}
          aria-required
          aria-invalid={emptyTitle}
          aria-describedby={emptyTitle ? titleErrorId : undefined}
          readOnly={saving}
          autoComplete="off"
          onChange={(event) => setTitle(event.target.value)}
        />
        {emptyTitle && (
          <p id={titleErrorId} className="inline-error" role="alert">
            The title cannot be empty. Type a title for this book.
          </p>
        )}
      </div>
      <div className="shelf-field">
        <label htmlFor={authorId}>
          Author <span className="shelf-optional">(optional)</span>
        </label>
        <input
          id={authorId}
          value={author}
          maxLength={MAX_AUTHOR_CHARS}
          readOnly={saving}
          autoComplete="off"
          onChange={(event) => setAuthor(event.target.value)}
        />
      </div>
      {children}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      <div className="shelf-edit-actions">
        <button type="submit" className="button" disabled={working}>
          {saving && coverWork === null ? "Saving..." : "Save"}
        </button>
        <button type="button" className="quiet-button" disabled={working} onClick={onClose}>
          Cancel
        </button>
      </div>
    </form>
  );
}
