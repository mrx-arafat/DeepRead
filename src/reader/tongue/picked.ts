// Words selected in a translation are not the book's own, and no word of a translation is tied to a word of the book:
// only a paragraph to its paragraph. So what the reader does with them is done with the book's whole paragraph, and
// the page shows that paragraph washed from the moment the words are selected, so the reader sees what will be marked.
import { useEffect, useState } from "react";
import type { Block } from "../../../shared/types.ts";
import { blockElement } from "../mountRegistry.ts";
import { caretAt, setHighlight, wordAt } from "../textRanges.ts";

/** The most DeepRead keeps as a quote, and takes as a selection to explain. */
const MAX_PASSAGE = 5_000;
/** Past its first paragraph a passage takes more only while it stays this short, as a selection of the book's own words does. */
const ROOM = 1_500;

const TRANSLATION = "[data-translation-of]";

/** The paragraph of the book whose translation holds `node`, if it is in one. */
function translationAt(node: Node): string | undefined {
  return (node instanceof Element ? node : node.parentElement)?.closest<HTMLElement>(TRANSLATION)?.dataset.translationOf;
}

/**
 * The paragraphs of the book a selection that starts in translated words stands for, in the order of the page: every
 * one it holds words of, in either language. None when it starts in the book's own words, or anywhere else.
 */
export function paragraphsIn(range: Range): string[] {
  if (!translationAt(range.startContainer)) return [];
  const one = translationAt(range.commonAncestorContainer);
  // Inside one translation the copy is a piece of its text alone, with no element around it.
  if (one) return range.toString().trim() ? [one] : [];
  const ids = new Set<string>();
  for (const part of range.cloneContents().querySelectorAll<HTMLElement>(`${TRANSLATION}, [data-block]`)) {
    const id = part.dataset.translationOf ?? part.dataset.block;
    // A paragraph the selection only runs up to, with none of its words in it, is not one of them.
    if (id && part.textContent?.trim()) ids.add(id);
  }
  return [...ids];
}

/** Paragraphs of the book taken whole: which ones, and their words as one passage, a line each. */
export type Passage = { ids: string[]; text: string };

/**
 * `ids` as one passage of the book's own words, each paragraph whole and none cut: the first always, the ones after it
 * while they follow each other in the book and the passage stays short. Null when the first is not in `blocks` (the
 * chapter's text), or is longer than a passage may be.
 */
export function wholePassage(ids: readonly string[], blocks: readonly Block[]): Passage | null {
  // As a quote is found again (quoteSpans): figures and empty blocks are no line of it.
  const said = blocks.filter((block) => block.type !== "image" && block.text.trim() !== "");
  const first = said.findIndex((block) => block.id === ids[0]);
  let text = said[first]?.text.trim();
  if (!text || text.length > MAX_PASSAGE) return null;
  const kept = [ids[0]!];
  for (let at = first + 1; at < first + ids.length; at++) {
    const next = said[at];
    if (!next || next.id !== ids[at - first]) break;
    // Joined as the page copies a selection over several paragraphs, so the passage is found again the same way.
    const longer = said.slice(first, at + 1).map((block) => block.text).join("\n").trim();
    if (longer.length > ROOM) break;
    text = longer;
    kept.push(next.id);
  }
  return { ids: kept, text };
}

/** Everything of one node, as a range. */
function over(node: Node): Range {
  const range = document.createRange();
  range.selectNodeContents(node);
  return range;
}

/**
 * Where the bar stands when a paragraph is picked by a press on its translation: at the translated word pressed, which
 * is on the screen, and not at a whole paragraph that may reach past both ends of it. All of the translation where the
 * press met no word.
 */
export function pressedRange(blockId: string, x: number, y: number): Range | null {
  const said = blockElement(blockId)?.closest(".row")?.querySelector(TRANSLATION);
  if (!said) return null;
  const caret = caretAt(x, y);
  const word = caret && said.contains(caret.node) ? wordAt(caret.node.data, caret.offset) : null;
  if (!caret || !word) return over(said);
  const range = document.createRange();
  range.setStart(caret.node, word.start);
  range.setEnd(caret.node, word.end);
  return range;
}

const washes = new Map<object, readonly string[]>();
const NONE: readonly string[] = [];

/**
 * Washes the paragraphs `owner` is about, in the book's words and in their translation, whichever the page shows; null
 * takes its wash away. The selection as it is made and the bar it opens each hold their own, so the wash is there from
 * the first word selected until the reader has chosen.
 */
export function washParagraphs(owner: object, ids: readonly string[] | null): void {
  const before = washes.get(owner);
  if (!ids?.length) {
    if (!washes.delete(owner)) return;
  } else {
    if (before?.length === ids.length && before.every((id, at) => id === ids[at])) return;
    washes.set(owner, ids);
  }
  const shown = [...new Set([...washes.values()].flat())].flatMap((id) => {
    const block = blockElement(id);
    return [block, block?.closest(".row")?.querySelector(TRANSLATION)].flatMap((node) => (node ? [over(node)] : []));
  });
  setHighlight("dr-picked", shown);
}

/** Keeps the paragraphs the open bar is about washed, also when the selection that opened it is gone, or there was none. */
export function usePickedWash(paragraphs: readonly string[] = NONE): void {
  const [owner] = useState(() => ({}));
  useEffect(() => {
    washParagraphs(owner, paragraphs);
    return () => washParagraphs(owner, null);
  }, [owner, paragraphs]);
}
