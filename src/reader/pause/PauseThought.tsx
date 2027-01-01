import { Check, Pencil } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactElement } from "react";
import { MAX_REFLECTION_CHARS, type ReflectionNote } from "../../../shared/types.ts";
import { Speak } from "../../hear/Speak.tsx";
import { inPages } from "../paging.ts";
import { showPart } from "./showPart.ts";

/** What is typed and not saved yet. Kept outside the page: a chapter leaves it as the reader moves on, and a phone may close the tab. */
const drafts = {
  read(key: string): string {
    try {
      return sessionStorage.getItem(key) ?? "";
    } catch {
      return "";
    }
  },
  write(key: string, text: string): void {
    try {
      if (text) sessionStorage.setItem(key, text);
      else sessionStorage.removeItem(key);
    } catch {
      // No storage in this browser: the words are still in the box.
    }
  },
};

type Props = {
  /** Whose thought, on which chapter. */
  draftKey: string;
  /** The thought already kept with this chapter. */
  kept: ReflectionNote | undefined;
  onSave: (text: string, id?: string) => void;
};

/** One thought about the chapter, in the reader's own words. It is kept in the notebook, and can be changed here. */
export function PauseThought({ draftKey, kept, onSave }: Props): ReactElement {
  const field = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const edit = useRef<HTMLButtonElement>(null);
  const [draft, setDraft] = useState(() => drafts.read(draftKey));
  // A draft found again is a change the reader had begun.
  const [editing, setEditing] = useState(draft !== "");
  const writing = !kept || editing;
  const moved = useRef(false);

  // What the reader does here makes the card taller. While they type in a book that scrolls, the browser follows by itself.
  const part = useRef<HTMLFormElement>(null);
  const changed = useRef(false);
  useLayoutEffect(() => {
    if (changed.current && part.current && (moved.current || inPages())) showPart(part.current);
    changed.current = false;
  }, [draft, writing]);

  // The button that was pressed is gone: the keyboard goes on from what took its place.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    if (!writing) return edit.current?.focus({ preventScroll: true });
    box.current?.focus({ preventScroll: true });
    box.current?.setSelectionRange(draft.length, draft.length);
  }, [writing]);

  function type(text: string): void {
    changed.current = true;
    setDraft(text);
    drafts.write(draftKey, text);
  }

  function stop(): void {
    moved.current = true;
    type("");
    setEditing(false);
  }

  function save(event?: FormEvent): void {
    event?.preventDefault();
    const text = draft.trim();
    if (!text) return;
    if (text !== kept?.text) onSave(text, kept?.id);
    stop();
  }

  function keys(event: KeyboardEvent): void {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      // Saving hands the keyboard to "Change", and the same press would go on to push it.
      event.preventDefault();
      save();
    } else if (event.key === "Escape" && kept) stop();
  }

  return (
    <form ref={part} className="pause-thought" onSubmit={save}>
      {writing ? (
        <>
          <label className="pause-label" htmlFor={field}>
            One thought to keep
          </label>
          <div className="pause-write">
            <textarea ref={box} id={field} rows={draft ? 3 : 1} maxLength={MAX_REFLECTION_CHARS} placeholder="In your own words..." value={draft} onChange={(event) => type(event.target.value)} onKeyDown={keys} />
            <Speak value={draft} onWords={type} max={MAX_REFLECTION_CHARS} card={part} field={box} />
          </div>
          {(draft.trim() || kept) && (
            <div className="pause-actions">
              <button type="submit" className="quiet-button" disabled={!draft.trim()}>
                Save to notebook
              </button>
              {kept && (
                <button type="button" className="link-button" onClick={stop}>
                  Cancel
                </button>
              )}
            </div>
          )}
        </>
      ) : (
        <>
          <p className="pause-label">Your thought</p>
          <p className="pause-kept" dir="auto">
            {kept.text}
          </p>
        </>
      )}
      <div className="pause-saved">
        {/* Always there, so that a screen reader hears it. */}
        <p className="pause-said" role="status">
          {!writing && (
            <>
              <Check size={16} aria-hidden /> In your notebook
            </>
          )}
        </p>
        {!writing && (
          <button
            ref={edit}
            type="button"
            className="link-button pause-edit"
            onClick={() => {
              moved.current = true;
              type(kept.text);
              setEditing(true);
            }}
          >
            <Pencil size={15} aria-hidden /> Change
          </button>
        )}
      </div>
    </form>
  );
}
