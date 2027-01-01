import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { MAX_REFLECTION_CHARS } from "../../shared/types.ts";
import { useDeviceTier } from "../deviceTier.ts";
import { Speak } from "../hear/Speak.tsx";
import { scrollBehavior } from "../motion.ts";
import { useCardDock } from "./cardDock.ts";
import { useFold } from "./cardFold.ts";
import { placeCard } from "./cardPlace.ts";
import { takeFreshNote } from "./freshNote.ts";
import { useCompactReader } from "./readerViewport.ts";
import "./noteBox.css";

/** The passage a note is being written on, and the box's own id. */
export type NoteDraft = { id: string; chapterId: string; blockId: string; quote: string; offset: number };

type Props = {
  draft: NoteDraft;
  /** The words of a note the reader wrote before and is changing now. */
  saved?: string;
  /** Nothing newer has been asked for since this box opened. */
  latest: boolean;
  onSave: (text: string) => void;
  onCancel: () => void;
};

/** What the reader has typed in each box: a box that leaves the page with its part of the book and comes back still has it. */
const words = new Map<string, string>();

/** The words typed in a box and saved nowhere, taken out of it: for the page, when another box takes this one's place. */
export function takeUnsaved(id: string, saved = ""): string | null {
  const typed = words.get(id)?.trim();
  words.delete(id);
  return typed && typed !== saved.trim() ? typed : null;
}

/** The count shows only this near the most a note can hold. */
const NEAR = 200;

/**
 * A small box at the passage for the reader's own note on it: the passage, a place to write, Save and Cancel. The page
 * stays where it is, so they go on reading. A card like an answer's: beside the text where there is a margin, under its
 * paragraph without one, at an edge of the screen on a phone (cardDock.ts).
 */
export function NoteBox({ draft, saved = "", latest, onSave, onCancel }: Props) {
  const panelRef = useRef<HTMLElement>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const [text, setTextNow] = useState(() => words.get(draft.id) ?? saved);
  const setText = (value: string) => {
    words.set(draft.id, value);
    setTextNow(value);
  };
  /** There are words here that are saved nowhere yet. */
  const unsaved = text.trim() !== saved.trim();
  const cancel = () => {
    words.delete(draft.id);
    onCancel();
  };
  const save = () => {
    const note = text.trim();
    if (!note) return;
    words.delete(draft.id);
    onSave(note);
  };

  const compact = useCompactReader();
  const tier = useDeviceTier();
  // At the edge, Escape puts a box with unsaved words under its paragraph, and takes an empty one away.
  const { fresh, docked, side, style, close } = useCardDock(panelRef, draft, () => (unsaved ? close() : cancel()));
  // With unsaved words it stays open whatever is asked next; without, it goes when something newer is asked (cardFold.ts).
  const [open] = useFold(draft.id, latest, unsaved);
  useEffect(() => {
    if (open) return;
    words.delete(draft.id);
    onCancel();
  }, [open, draft.id, onCancel]);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || docked || !takeFreshNote(draft.id)) return;
    // The room it takes beside the text is all of itself, as it stands now: the reader sees it to its foot (cardPlace.ts).
    const room = panel.getBoundingClientRect().height / (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    placeCard(panel, draft, { need: room, least: room, whole: true, behavior: tier === "low" ? "auto" : scrollBehavior() });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the passage is fixed for the life of the box
  }, [docked, draft.id, tier]);
  // The reader asked to write: the box takes the keyboard, and the page is not moved for it.
  useEffect(() => {
    const field = fieldRef.current;
    if (!fresh || !field) return;
    field.focus({ preventScroll: true });
    // The words of a note written before are in it: the reader writes on after them.
    field.setSelectionRange(field.value.length, field.value.length);
  }, [fresh]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    save();
  };
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) save();
    // At the edge the card's own Escape comes first (cardDock.ts). Words that are saved nowhere are never dropped by a key.
    else if (event.key === "Escape" && !docked && !unsaved) cancel();
  };

  return (
    <aside
      ref={panelRef}
      className="note note-box"
      data-note={draft.id}
      data-inline={(compact && !docked) || undefined}
      data-dock={side}
      style={style}
      aria-label={`Your note on: ${draft.quote.slice(0, 60)}`}
    >
      <header className="note-head">
        <span className="note-label">Your note</span>
      </header>
      <blockquote className="note-quote">{draft.quote}</blockquote>
      <form onSubmit={onSubmit}>
        <textarea ref={fieldRef} aria-label="Your note" rows={3} maxLength={MAX_REFLECTION_CHARS} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={onKey} />
        <div className="note-box-actions">
          {MAX_REFLECTION_CHARS - text.length <= NEAR && (
            <span className="note-box-count">
              {text.length} / {MAX_REFLECTION_CHARS}
            </span>
          )}
          <button type="button" className="quiet-button" onClick={cancel}>
            Cancel
          </button>
          <Speak value={text} onWords={setText} max={MAX_REFLECTION_CHARS} card={panelRef} quote={draft.quote} field={fieldRef} />
          <button type="submit" className="button" disabled={!text.trim()}>
            Save
          </button>
        </div>
      </form>
    </aside>
  );
}
