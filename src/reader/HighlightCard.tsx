import { autoUpdate, offset, shift, useFloating } from "@floating-ui/react";
import { Blend, BookOpen, Eraser, PencilLine, X } from "lucide-react";
import { useLayoutEffect, useState } from "react";
import type { HighlightNote, ReflectionNote } from "../../shared/types.ts";
import { passageLines } from "./cardPlace.ts";
import { HighlightGroup, type HighlightChoice } from "./HighlightGroup.tsx";
import { blockOf } from "./textRanges.ts";
import { floatEdges, floatPlace, useDock } from "./useDock.ts";
import "./highlightCard.css";

/** A press on a highlight: the word under it, where the card stands, and the highlight that word lies in. */
export type HighlightPress = { range: Range; word: string; highlight: HighlightNote };

type Props = {
  press: HighlightPress;
  /** The note the reader wrote on these words, if any (highlights.ts: noteOn). */
  note: ReflectionNote | null;
  /** A phone: the card stands at an edge of the screen, as a word's card does. */
  compact: boolean;
  /** The colours and Remove, as the selection bar has them for words inside a highlight. */
  choice: HighlightChoice;
  onNote: () => void;
  /** Absent where the passage cannot be connected. */
  onConnect?: () => void;
  /** Looks the pressed word up, as a press on a word outside a highlight does. */
  onMeaning: () => void;
  onClose: () => void;
};

const GAP = 10;

/**
 * What a press on a highlight opens: its four colours, then a note, connecting, removing, and the meaning of the word
 * that was pressed. All of it is there at once: nothing is looked up until the reader asks for the meaning.
 */
export function HighlightCard({ press, note, compact, choice, onNote, onConnect, onMeaning, onClose }: Props) {
  const { range, word, highlight } = press;
  // Under or over the word, and never on it or on the player: held shorter where neither side has room for it whole.
  const [place, setPlace] = useState<{ side: "bottom" | "top"; room?: number }>({ side: "bottom" });
  const { refs, floatingStyles, update } = useFloating({
    placement: place.side,
    middleware: [offset(GAP), shift(() => ({ crossAxis: true, padding: { ...floatEdges(), left: 12, right: 12 } }))],
    whileElementsMounted: (word, card, move) =>
      autoUpdate(word, card, () => {
        measure();
        move();
      }),
  });
  function measure() {
    const now = floatPlace(range.getBoundingClientRect(), [], refs.floating.current);
    setPlace((was) => (was.side === now.side && was.room === now.room ? was : now));
  }
  // The player may come, or the word be put back in new rows (ReaderPage.tsx): nothing else would tell of it.
  useLayoutEffect(measure);
  useLayoutEffect(update);
  // On a phone at an edge of the screen, clear of the highlight's first lines. It goes at the next press, so it only
  // stands over a card that is at the edge already (useDock.ts).
  const dock = useDock(compact, () => range.getBoundingClientRect(), () => passageLines(highlight).slice(0, 3));
  useLayoutEffect(() => {
    refs.setPositionReference({ getBoundingClientRect: () => range.getBoundingClientRect() });
  }, [refs, range]);

  // The card takes focus so it is announced and its buttons are next for a keyboard; closed from inside, it hands
  // focus back to the paragraph, unless what its button opened (the note box, the word's card) has taken it.
  useLayoutEffect(() => {
    const card = refs.floating.current;
    card?.focus({ preventScroll: true });
    return () => {
      if (!card?.contains(document.activeElement)) return;
      const block = blockOf(range.startContainer);
      // React ignores focus events while it commits, so the paragraph takes focus once the card is gone.
      queueMicrotask(() => {
        if (!document.activeElement || document.activeElement === document.body) block?.focus({ preventScroll: true });
      });
    };
  }, [refs, range]);

  return (
    <div
      ref={refs.setFloating}
      style={dock?.style ?? { ...floatingStyles, maxHeight: place.room }}
      className="popover word-popover highlight-card"
      data-dock={dock?.side}
      tabIndex={-1}
      role="dialog"
      aria-label={`Your highlight: ${highlight.quote.slice(0, 60)}`}
    >
      <header className="word-head">
        <span className="highlight-card-quote">{highlight.quote}</span>
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden />
        </button>
      </header>
      {note && <p className="highlight-card-note">{note.text}</p>}
      <HighlightGroup {...choice} quickAction={false} showPen={false} removable={false} />
      <div className="highlight-card-actions">
        <button type="button" onClick={onNote}>
          <PencilLine size={18} aria-hidden /> {note ? "Edit note" : "Write a note"}
        </button>
        {onConnect && (
          <button type="button" onClick={onConnect}>
            <Blend size={18} aria-hidden /> Connect
          </button>
        )}
        <button type="button" onClick={choice.onRemove}>
          <Eraser size={18} aria-hidden /> Remove highlight
        </button>
        <button type="button" onClick={onMeaning}>
          <BookOpen size={18} aria-hidden /> Meaning of "{word}"
        </button>
      </div>
    </div>
  );
}
