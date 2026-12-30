import { useRef, useState, type FocusEvent, type KeyboardEvent } from "react";
import { footTop, inPages, showOnPage } from "./paging.ts";
import { setHighlight, stepWord, type Span } from "./textRanges.ts";
import { blockText, offsetInBlock, rangeWithin } from "./domText.ts";
import { bringIn } from "./bringIn.ts";
import { ensureMounted } from "./mountRegistry.ts";
import { coverOf } from "./tongue/covered.ts";
import { indexAtLine } from "./book.ts";
import { topbarBottom } from "./readerViewport.ts";

export type WordCursor = {
  /** The one block in this chapter that Tab stops on: the text is a single stop, the arrows move inside it. */
  tabbable: string | undefined;
  onFocus: (event: FocusEvent<HTMLElement>) => void;
  onBlur: (event: FocusEvent<HTMLElement>) => void;
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  /** Remember a word the reader tapped, so the keyboard carries on from there. */
  placeAt: (word: Range) => void;
};

type At = { block: HTMLElement; word: Span };

function textOf(block: HTMLElement): string | null {
  return blockText(block) || null;
}

function rangeOf(block: HTMLElement, span: Span): Range {
  return rangeWithin(block, span.start, span.end)!;
}

/** Where the page's text starts to be clear of the top bar. */
const textTop = (): number => parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;

/**
 * The word the cursor starts at: the paragraph's first, or in one that begins above the window the first of the first
 * line on the screen, so that the arrow keys go on from what the reader sees.
 */
function firstInView(block: HTMLElement, text: string): Span | null {
  const first = stepWord(text, null, 1);
  if (!first || rangeOf(block, first).getBoundingClientRect().top >= topbarBottom()) return first;
  const top = textTop();
  // A space where a line wraps may have no box of its own: the letter after it stands for it.
  const letter = (at: number) => {
    while (at < text.length - 1 && /\s/.test(text.charAt(at))) at++;
    return rangeOf(block, { start: at, end: at + 1 }).getBoundingClientRect();
  };
  const at = indexAtLine(text.length, (index) => letter(index).top, top - 0.5);
  return (at < text.length && stepWord(text, { start: at, end: at }, 1)) || first;
}

/** Scroll just enough to show `range` clear of the sticky top bar and the bottom edge; in pages, turn to its page. */
function reveal(range: Range) {
  const rect = range.getBoundingClientRect();
  if (inPages()) return showOnPage(rect);
  const top = textTop();
  if (rect.top < top) window.scrollBy(0, rect.top - top);
  else {
    const footer = document.querySelector(".reading-footer");
    const fade = footer ? parseFloat(getComputedStyle(footer, "::before").height) || 0 : 0;
    const bottom = footer ? footer.getBoundingClientRect().top - fade : footTop() - 24;
    if (rect.bottom > bottom) window.scrollBy(0, rect.bottom - bottom + (footer ? 24 : 72));
  }
}

/**
 * Reading by keyboard: Tab reaches the text, Up and Down move between paragraphs, Left and Right move a word
 * cursor, Shift with Left or Right selects word by word, and Enter asks about the word or the selection.
 */
export function useWordCursor(
  firstBlockId: string | undefined,
  onAsk: (word: Range) => void,
  order?: { chapterId: string; blockIds: readonly string[] },
): WordCursor {
  const [entry, setEntry] = useState<string | null>(null);
  // Kept in refs: moving the cursor must not re-render the chapter.
  const at = useRef<At | null>(null);
  const anchor = useRef<Span | null>(null);
  // The cursor shows once the reader uses the keyboard; until then Up and Down scroll the page as usual.
  const shown = useRef(false);

  function paint() {
    const text = at.current && textOf(at.current.block);
    setHighlight("dr-cursor", text && at.current ? rangeOf(at.current.block, at.current.word) : null);
    shown.current = true;
  }

  function put(block: HTMLElement, word: Span) {
    at.current = { block, word };
    paint();
    const text = textOf(block);
    if (text) reveal(rangeOf(block, word));
  }

  function select(block: HTMLElement, from: Span, to: Span) {
    const range = rangeOf(block, { start: Math.min(from.start, to.start), end: Math.max(from.end, to.end) });
    window.getSelection()?.setBaseAndExtent(range.startContainer, range.startOffset, range.endContainer, range.endOffset);
  }

  function dropSelection() {
    if (anchor.current) window.getSelection()?.removeAllRanges();
    anchor.current = null;
  }

  // `end` picks where the cursor lands: the first word (1) or, when stepping back past a paragraph start, the last (-1).
  function moveBlock(block: HTMLElement, step: 1 | -1, end: 1 | -1, container: HTMLElement) {
    // Older chapter renderers have no data order yet; retain their fully mounted navigation.
    const all = order ? null : [...container.querySelectorAll<HTMLElement>("[data-block]")];
    const ids = order?.blockIds ?? all!.map((item) => item.dataset.block!);
    const index = ids.indexOf(block.dataset.block!);
    if (index === -1) return;
    const nextId = ids[index + step];
    if (!nextId) return;
    const chapterId = order?.chapterId ?? block.closest<HTMLElement>("[data-chapter]")?.dataset.chapter;
    const target = chapterId ? ensureMounted(chapterId, nextId) : all?.[index + step];
    const text = target && textOf(target);
    if (!target || !text) return;
    dropSelection();
    // Under its translation read alone, the paragraph is reached by the button that opens it.
    if (coverOf(target)) return focusCovered(target);
    target.focus();
    const word = stepWord(text, null, end);
    if (word) put(target, word);
  }

  function focusCovered(block: HTMLElement) {
    const button = block.closest(".alone")?.querySelector<HTMLElement>(".see-original");
    button?.focus({ preventScroll: true });
    const cover = coverOf(block);
    if (cover) bringIn(cover, "auto");
  }

  function onFocus(event: FocusEvent<HTMLElement>) {
    const block = event.target;
    if (block.dataset.originalOf) return setEntry(block.dataset.originalOf);
    const text = textOf(block);
    if (!block.dataset.block || !text) return;
    setEntry(block.dataset.block);
    if (at.current?.block !== block) {
      anchor.current = null;
      const first = firstInView(block, text);
      at.current = first ? { block, word: first } : null;
    }
    // Only a keyboard reader needs to see where the cursor is.
    if (block.matches(":focus-visible")) paint();
  }

  function onBlur(event: FocusEvent<HTMLElement>) {
    if (!event.target.dataset.block) return;
    setHighlight("dr-cursor", null);
    shown.current = false;
  }

  function onKeyDown(event: KeyboardEvent<HTMLElement>) {
    const block = event.target as HTMLElement;
    // On a paragraph's button in a page in the reader's language alone, Up and Down go to the next paragraph's.
    if (block.dataset.originalOf) {
      if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || event.shiftKey || event.altKey || event.ctrlKey || event.metaKey) return;
      const own = block.closest(".alone")?.querySelector<HTMLElement>("[data-block]");
      event.preventDefault();
      if (own) moveBlock(own, event.key === "ArrowDown" ? 1 : -1, 1, event.currentTarget);
      return;
    }
    const text = textOf(block);
    if (!block.dataset.block || !text || event.altKey || event.ctrlKey || event.metaKey) return;
    const current = at.current?.block === block ? at.current.word : null;
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      const step = event.key === "ArrowRight" ? 1 : -1;
      const next = stepWord(text, current, step);
      if (!next) {
        // Past the last word: carry on in the next paragraph, the way a caret would.
        if (!event.shiftKey) moveBlock(block, step, step, event.currentTarget);
        return;
      }
      if (event.shiftKey) {
        anchor.current ??= current ?? next;
        select(block, anchor.current, next);
      } else {
        dropSelection();
      }
      put(block, next);
    } else if ((event.key === "ArrowDown" || event.key === "ArrowUp") && !event.shiftKey && shown.current) {
      event.preventDefault();
      moveBlock(block, event.key === "ArrowDown" ? 1 : -1, 1, event.currentTarget);
    } else if (event.key === "Enter" || event.key === "ContextMenu") {
      event.preventDefault();
      const word = current ?? stepWord(text, null, 1);
      if (word) onAsk(rangeOf(block, word));
    }
  }

  function placeAt(word: Range) {
    const block = word.startContainer.parentElement?.closest<HTMLElement>("[data-block]");
    if (!block?.dataset.block) return;
    anchor.current = null;
    at.current = { block, word: { start: offsetInBlock(block, word.startContainer, word.startOffset), end: offsetInBlock(block, word.endContainer, word.endOffset) } };
  }

  return { tabbable: entry ?? firstBlockId, onFocus, onBlur, onKeyDown, placeAt };
}
