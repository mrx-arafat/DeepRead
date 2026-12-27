// The connected lines of this book on the page: a firm line under the words, and two rings after them that open the
// connection. The rings are a real button put into the paragraph. They have no text of their own, so every offset
// into the block stays true (domText.ts), and React, which never changes the text of a block, leaves them alone.
import { useCallback, useEffect, useRef, useState } from "react";
import type { Chapter } from "../../shared/types.ts";
import { readableBlocks } from "../reader/book.ts";
import { blockText, textPosition } from "../reader/domText.ts";
import { createRangeCache, paintMark } from "../reader/markRanges.ts";
import type { Placed } from "../reader/markRanges.ts";
import { blockElement, subscribeMounts } from "../reader/mountRegistry.ts";
import { quoteSpans } from "../reader/textRanges.ts";
import type { Spot } from "./spots.ts";

const RINGS = '<svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="9" cy="9" r="7"/><circle cx="15" cy="15" r="7"/></svg>';

type Rings = { holder: HTMLSpanElement; button: HTMLButtonElement };

function makeRings(): Rings {
  const holder = document.createElement("span");
  holder.className = "connection-rings";
  const button = document.createElement("button");
  button.type = "button";
  button.innerHTML = RINGS;
  holder.append(button);
  return { holder, button };
}

/** What closes a line without being a word of it: a full stop, a closing quote. */
const CLOSING = /^[\p{Pe}\p{Pf}\p{Po}]*/u;

/**
 * Puts the rings after the character at `end` of a block, and after the full stop the reader left out of the line:
 * they never part it from its word. Takes them off when the block is not on the page.
 */
function place(holder: HTMLElement, blockId: string, end: number): void {
  const block = blockElement(blockId);
  const at = `${blockId}:${end}`;
  if (block?.contains(holder) && holder.dataset.at === at) return;
  holder.remove();
  const closing = block ? CLOSING.exec(blockText(block).slice(end))![0].length : 0;
  const spot = block && textPosition(block, end + closing);
  if (!spot) return;
  holder.dataset.at = at;
  // A line may end on the number of a footnote, which is a button itself: the rings go after it, not inside.
  const control = spot.node.parentElement?.closest("button, a");
  if (control && block.contains(control)) control.after(holder);
  else if (spot.offset === spot.node.data.length) spot.node.after(holder);
  else spot.node.splitText(spot.offset).before(holder);
}

export type ConnectionMarks = {
  /** The rings of a line, for the keyboard to go back to; null while they are not on the page. */
  ringsOf: (key: string) => HTMLButtonElement | null;
};

/** `open` is the line whose connection is shown now. */
export function useConnectionMarks(spots: readonly Spot[], chapters: Chapter[], open: string | null, onPress: (key: string) => void): ConnectionMarks {
  const [cache] = useState(createRangeCache);
  // What a press does changes with what is open; the marks do not.
  const pressed = useRef(onPress);
  pressed.current = onPress;
  const rings = useRef(new Map<string, Rings>());

  useEffect(() => {
    const kept = rings.current;
    const placed: { spot: Spot; spans: Placed[] }[] = spots.flatMap((spot) => {
      const chapter = chapters.find(({ id }) => id === spot.passage.chapterId);
      const spans = chapter ? quoteSpans(readableBlocks(chapter), spot.passage.blockId, spot.passage.quote, spot.passage.offset) : [];
      return spans.length > 0 ? [{ spot, spans }] : [];
    });
    const wanted = new Set(placed.map(({ spot }) => spot.key));
    for (const [key, { holder }] of kept) {
      if (wanted.has(key)) continue;
      holder.remove();
      kept.delete(key);
    }
    for (const { spot } of placed) {
      const { button } = kept.get(spot.key) ?? makeRings();
      if (!kept.has(spot.key)) kept.set(spot.key, { button, holder: button.parentElement as HTMLSpanElement });
      button.dataset.connection = spot.key;
      button.onclick = () => {
        // Safari gives a pressed button no focus, and Escape is heard here.
        button.focus({ preventScroll: true });
        pressed.current(spot.key);
      };
      // The card it opened closes from here too: the keyboard is still on the rings.
      button.onkeydown = (event) => {
        if (event.key !== "Escape" || button.getAttribute("aria-expanded") !== "true") return;
        event.preventDefault();
        pressed.current(spot.key);
      };
      button.setAttribute("aria-label", spot.links.length === 1 ? `Connected with ${spot.links[0]!.other.bookTitle}` : `Connected with ${spot.links.length} passages`);
    }
    // Painted again as chunks of text come and go (mountRegistry.ts).
    const paint = (): void => {
      for (const { spot, spans } of placed) {
        const last = spans.at(-1)!;
        place(kept.get(spot.key)!.holder, last.blockId, last.span.end);
      }
      const ranges = placed.flatMap(({ spans }) => spans.flatMap(({ blockId, span }) => cache.rangeIn(blockId, span) ?? []));
      cache.sweep();
      paintMark("dr-connected", ranges);
    };
    paint();
    return subscribeMounts(paint);
  }, [spots, chapters, cache]);

  useEffect(() => {
    for (const [key, { button }] of rings.current) button.setAttribute("aria-expanded", String(key === open));
  }, [spots, chapters, open]);

  useEffect(() => {
    const kept = rings.current;
    return () => {
      for (const { holder } of kept.values()) holder.remove();
      kept.clear();
      paintMark("dr-connected", null);
    };
  }, []);

  return { ringsOf: useCallback((key) => rings.current.get(key)?.button ?? null, []) };
}
