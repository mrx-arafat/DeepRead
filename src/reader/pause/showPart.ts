import { scrollBehavior } from "../../motion.ts";
import { bringIn } from "../bringIn.ts";
import { clearBottom, inPages, pageRoom } from "../paging.ts";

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

/** The room the player's line "Back to the voice" takes over what stands at the foot of the window (styles.css, .listen-status), in px. */
const LINE_ROOM = 70;

/** Whether a row of buttons in a chapter's pause stands where the player would lay that line over it. */
export function buttonsUnderLine(): boolean {
  const player = document.querySelector(".listen-bar")?.getBoundingClientRect();
  if (!player) return false;
  const foot = clearBottom();
  return [...document.querySelectorAll(".pause-actions")].some((row) => {
    const { top, bottom, left, right } = row.getBoundingClientRect();
    return bottom > foot - LINE_ROOM && top < foot && right > player.left && left < player.right;
  });
}
