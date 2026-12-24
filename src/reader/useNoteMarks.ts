import { useEffect, useState } from "react";
import { HIGHLIGHT_COLORS } from "../../shared/types.ts";
import type { AskNote, Chapter, HighlightNote, Note, QuestionNote } from "../../shared/types.ts";
import { createRangeCache, paintMark, rangesOfNote } from "./markRanges.ts";
import { subscribeMounts } from "./mountRegistry.ts";
import { highlightMark } from "./textRanges.ts";

const NO_ASKS: AskNote[] = [];

/** The note a pointer or focus event is about: the card it happened in, if any. */
function noteOf(target: EventTarget | null): string | null {
  return target instanceof Element ? (target.closest<HTMLElement>("[data-note]")?.dataset.note ?? null) : null;
}

/**
 * Keeps the passage each note explains marked in the text while the note exists, so the reader can see which
 * words a card belongs to. Pointing at a card, or moving focus into it, marks its own passage more strongly.
 * Highlights are painted in their own colours, each under a mark of its own.
 *
 * Chunks of text come and go as the reader scrolls, and the marks on them are painted again as they do. That is done
 * straight from the mount signal, not through React state: a chunk coming or going must not render the reader page.
 */
export function useNoteMarks(notes: QuestionNote[], highlights: HighlightNote[], chapters: Chapter[], asks: AskNote[] = NO_ASKS): void {
  const [noteRanges] = useState(createRangeCache);
  const [highlightRanges] = useState(createRangeCache);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);

  useEffect(() => {
    const onOver = (event: PointerEvent) => setHovered(noteOf(event.target));
    const onOut = (event: PointerEvent) => setHovered(noteOf(event.relatedTarget));
    const onFocusIn = (event: FocusEvent) => setFocused(noteOf(event.target));
    const onFocusOut = (event: FocusEvent) => setFocused(noteOf(event.relatedTarget));
    document.addEventListener("pointerover", onOver);
    document.addEventListener("pointerout", onOut);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("pointerover", onOver);
      document.removeEventListener("pointerout", onOut);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onFocusOut);
    };
  }, []);

  useEffect(() => {
    const active = hovered ?? focused;
    // The reader's own questions about a passage are marked as the other cards' passages are, from the moment their
    // card opens. One about a chapter as a whole has no passage.
    const marked = [...notes, ...asks.filter((ask) => ask.quote !== "")];
    const paint = () => {
      const marks = marked.map((note) => ({ id: note.id, ranges: rangesOfNote(note, chapters, noteRanges) }));
      noteRanges.sweep();
      paintMark("dr-note", marks.flatMap((mark) => mark.ranges));
      paintMark("dr-note-active", marks.find((mark) => mark.id === active)?.ranges ?? null);
    };
    paint();
    const unsubscribe = subscribeMounts(paint);
    return () => {
      unsubscribe();
      paintMark("dr-note", null);
      paintMark("dr-note-active", null);
    };
  }, [notes, asks, chapters, hovered, focused, noteRanges]);

  // Apart from the note marks, so pointing at a card does not paint every highlight again. Painted again whenever a
  // chapter or chunk comes onto the page or goes, so a highlight in it shows.
  useEffect(() => {
    const paint = () => {
      for (const color of HIGHLIGHT_COLORS) {
        const ranges = highlights.filter((highlight) => highlight.color === color).flatMap((highlight) => rangesOfNote(highlight, chapters, highlightRanges));
        paintMark(highlightMark(color), ranges);
      }
      highlightRanges.sweep();
    };
    paint();
    const unsubscribe = subscribeMounts(paint);
    return () => {
      unsubscribe();
      for (const color of HIGHLIGHT_COLORS) paintMark(highlightMark(color), null);
    };
  }, [highlights, chapters, highlightRanges]);
}
