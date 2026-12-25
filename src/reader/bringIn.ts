import { clearBottom, inPages, showOnPage } from "./paging.ts";
import { topbarBottom } from "./readerViewport.ts";

/** The room kept between the window's bars and what is brought into view, in px. */
export const AIR = 8;

/** Moves the page by the least that shows all of `element` between the window's bars, or its top when it is taller than that. */
export function bringIn(element: Element, behavior: ScrollBehavior): void {
  const box = element.getBoundingClientRect();
  const over = box.top - AIR - topbarBottom();
  const under = box.bottom + AIR - clearBottom();
  if (over >= 0 && under <= 0) return;
  // A book in pages is turned to the page it is on, never moved by a part of one.
  if (inPages()) showOnPage(box);
  else window.scrollBy({ top: over < 0 ? over : Math.min(under, over), behavior });
}
