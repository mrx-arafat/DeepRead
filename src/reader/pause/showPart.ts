import { scrollBehavior } from "../../motion.ts";
import { bringIn } from "../bringIn.ts";
import { inPages, pageRoom } from "../paging.ts";

/**
 * Keeps a part of the pause in view once the reader has made it taller. A page shows the card whole (paging.ts), so a card
 * that no longer fits under the text goes to the next page, and the page has to go there with it.
 */
export function showPart(part: Element): void {
  const card = part.closest(".pause");
  if (!inPages()) return bringIn(part, scrollBehavior());
  const whole = card !== null && card.getBoundingClientRect().height <= pageRoom();
  bringIn(whole ? card : part, "auto");
}

/** The chapter explained back, while it is open, and a thought being written: their buttons stand under what is written. */
const WRITTEN = ".pause-explain[data-open], .pause-thought textarea:focus, .pause-thought textarea:not(:placeholder-shown)";

/** Whether the reader is at work in a pause that is in the window: what the player offers would lie over its buttons. */
export function atWorkInPause(): boolean {
  return [...document.querySelectorAll(WRITTEN)].some((written) => {
    const { top, bottom } = (written.closest(".pause-thought") ?? written).getBoundingClientRect();
    return bottom > 0 && top < window.innerHeight;
  });
}
