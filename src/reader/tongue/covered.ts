// In a page in the reader's language alone, the book's own paragraph lies hidden under its translation. The reader opens
// one with a press; the search, a note or a link opens the one it points at. One is open at a time.
import { useSyncExternalStore } from "react";
import { flushSync } from "react-dom";

let open: string | null = null;
let still = false;
const listeners = new Set<() => void>();

/** Opens the book's own words of one paragraph, closing the one open before; null closes it. */
export function openOriginal(blockId: string | null): void {
  if (open === blockId) return;
  open = blockId;
  for (const listener of listeners) listener();
}

export const openedOriginal = (): string | null => open;

/** Whether the change being drawn is to be made at once, with no motion: something is about to measure the page. */
export const drawnStill = (): boolean => still;

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useOriginalOpen(blockId: string): boolean {
  return useSyncExternalStore(subscribe, () => open === blockId, () => false);
}

/** The translation lying over a block of the book, or null when the block itself can be seen. */
export function coverOf(block: Element): HTMLElement | null {
  const sheet = block.closest?.<HTMLElement>(".original[inert]");
  return sheet?.parentElement?.querySelector<HTMLElement>(".translated") ?? null;
}

/** The translation standing in a block's place on a page in the reader's language alone, its own words open or not. */
export function translationOver(block: Element): HTMLElement | null {
  return block.closest(".original")?.parentElement?.querySelector<HTMLElement>(".translated") ?? null;
}

/** Whether the opened English of a paragraph stands in the margin, where the window has room, and not in the text. */
export function inMargin(block: Element | null): boolean {
  const sheet = block?.closest?.(".original");
  return sheet ? getComputedStyle(sheet).position === "absolute" : false;
}

/** Shows a block that something points at (a search result, a note's passage), at once, so it can be scrolled to and focused. */
export function uncover(block: HTMLElement | null): void {
  if (!block?.dataset.block || !coverOf(block)) return;
  still = true;
  flushSync(() => openOriginal(block.dataset.block!));
  still = false;
}
