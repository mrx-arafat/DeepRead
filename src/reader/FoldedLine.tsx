import { ChevronDown } from "lucide-react";
import { flushSync } from "react-dom";

type Props = {
  /** What the card is: an explanation, a question. */
  label: string;
  /** What it is about, in as many words as the line has room for. */
  words: string | undefined;
  onOpen: () => void;
};

/**
 * All an older answer shows in the margin: one line beside its own passage, which opens it. The first thing in its card:
 * the stylesheet hides what follows it there, and the line itself where the cards stand in the text (.note-line).
 */
export function FoldedLine({ label, words, onOpen }: Props) {
  return (
    <button type="button" className="note-line" aria-expanded={false} onClick={onOpen}>
      <span className="note-label">{label}</span>{" "}
      <span className="note-line-words" dir="auto">
        {words}
      </span>
      <ChevronDown size={18} aria-hidden />
    </button>
  );
}

/** Folds or opens a card, and keeps the keyboard's place on the button that does the opposite: the pressed one may go. */
export function foldCard(card: HTMLElement | null, change: () => void): void {
  flushSync(change);
  const buttons = card?.querySelectorAll<HTMLElement>(".note-line, .note-collapse, .note-more") ?? [];
  [...buttons].find((button) => button.getClientRects().length > 0)?.focus({ preventScroll: true });
}
