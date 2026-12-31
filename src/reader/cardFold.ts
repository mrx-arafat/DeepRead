// Which cards beside the text show all of themselves: one rule for the explanations and the reader's own questions.
import { useState, useSyncExternalStore } from "react";
import { MARGIN } from "./cardDock.ts";
import { lastAsked } from "./freshNote.ts";

/** What the reader chose for a card with its button, and the card that was asked for last when they did. */
type Choice = { open: boolean; since: string | undefined };

/** Kept while the page is open, though a card itself may go off it with its part of the book. */
const choices = new Map<string, Choice>();

const stands = (choice: Choice | undefined, last: string | undefined): choice is Choice => choice !== undefined && (!choice.open || choice.since === last);

/**
 * Whether a card is open: as the reader chose, until something newer is asked (`last`). That folds what they opened, and
 * opens nothing they folded. Without a choice, `usual`: it is the newest card, or one that does not fold where it stands;
 * or `held`: an answer is coming into it, or it has words the reader typed.
 */
export const staysOpen = (choice: Choice | undefined, { usual, held, last }: { usual: boolean; held: boolean; last: string | undefined }): boolean =>
  stands(choice, last) ? choice.open : usual || held;

function watchMargin(onChange: () => void): () => void {
  const query = window.matchMedia(MARGIN);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

/** Whether the cards stand beside the text, where one can fold and the text does not move. */
export const useMargin = (): boolean => useSyncExternalStore(watchMargin, () => window.matchMedia(MARGIN).matches, () => true);

/** Whether the card is open, and the reader's own way to open or fold it. */
export function useFold(id: string, usual: boolean, held = false): [open: boolean, choose: (open: boolean) => void] {
  const [choice, setChoice] = useState(() => choices.get(id));
  const last = lastAsked();
  const choose = (open: boolean) => {
    const made = { open, since: lastAsked() };
    choices.set(id, made);
    setChoice(made);
  };
  // The answer finishes and the words are sent or deleted: the card must not fold under the reader's hands then.
  if (held && !stands(choice, last)) choose(true);
  return [staysOpen(choice, { usual, held, last }), choose];
}
