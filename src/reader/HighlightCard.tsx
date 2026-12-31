import { autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react";
import { Blend, BookOpen, Eraser, PencilLine, X } from "lucide-react";
import { useLayoutEffect } from "react";
import type { HighlightNote, ReflectionNote } from "../../shared/types.ts";
import { passageLines } from "./cardPlace.ts";
import { HighlightGroup, type HighlightChoice } from "./HighlightGroup.tsx";
import { BOTTOM_EDGE, TOP_EDGE } from "./sentenceView.ts";
import { blockOf } from "./textRanges.ts";
import { useDock } from "./useDock.ts";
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

// The card stays clear of the top bar and the player.
const EDGES = { top: TOP_EDGE + 12, bottom: BOTTOM_EDGE };
const GAP = 10;

/**
 * What a press on a highlight opens: its four colours, then a note, connecting, removing, and the meaning of the word
 * that was pressed. All of it is there at once: nothing is looked up until the reader asks for the meaning.
 */
export function HighlightCard({ press, note, compact, choice, onNote, onConnect, onMeaning, onClose }: Props) {
  const { range, word, highlight } = press;
  const { refs, floatingStyles } = useFloating({
    placement: "bottom",
    middleware: [offset(GAP), flip({ padding: EDGES }), shift({ crossAxis: true, padding: { ...EDGES, left: 12, right: 12 } })],
    whileElementsMounted: autoUpdate,
  });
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
      style={dock?.style ?? { ...floatingStyles, maxHeight: `calc(100dvh - ${EDGES.top + EDGES.bottom}px)` }}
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
