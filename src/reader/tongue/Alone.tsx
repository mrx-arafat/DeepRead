import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { HighlightColor, LangCode } from "../../../shared/types.ts";
import { showStart } from "../cardPlace.ts";
import { drawnStill, inMargin, openedOriginal, openOriginal, useOriginalOpen } from "./covered.ts";
import { calm, TONGUES } from "./pageView.ts";
import "./tongue.css";

const PART_MS = 280;
const EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

let teach: (() => void) | null = null;

/** Calls `tell` as paragraphs come in the reader's language alone, for the one line of help a reader gets the first time. */
export function onFirstAlone(tell: () => void): () => void {
  teach = tell;
  return () => {
    if (teach === tell) teach = null;
  };
}

/** How far down its paragraph the reader has just pressed, in px. Without a pointer it is the paragraph's start. */
let pressed = 0;

/**
 * Opens a paragraph's own words, or closes them. What was open above closes with it, and the paragraph pressed stays where
 * it is. Then, and only then, the page moves if the words opened out of sight: with motion off all of it is over at once.
 */
export function toggleOriginal(blockId: string): void {
  const pair = document.getElementById(`original-${blockId}`)?.parentElement;
  const before = pair?.getBoundingClientRect().top;
  const opening = openedOriginal() !== blockId;
  const down = pressed;
  pressed = 0;
  flushSync(() => openOriginal(opening ? blockId : null));
  if (!pair || before === undefined || !opening) return;
  window.scrollBy({ top: pair.getBoundingClientRect().top - before, behavior: "instant" });
  const sheet = pair.querySelector<HTMLElement>(".original")!;
  if (inMargin(sheet)) return;
  Promise.all(sheet.getAnimations().map((motion) => motion.finished)).then(() => showOpened(pair, sheet, down), () => {});
}

/** Moves the page until the opened words are seen to start, with the pressed line if it can stay. */
function showOpened(pair: HTMLElement, sheet: HTMLElement, down: number): void {
  if (!pair.isConnected || !pair.hasAttribute("data-open")) return;
  const above = pair.querySelector(".translated")!;
  const { top } = above.getBoundingClientRect();
  const step = parseFloat(getComputedStyle(above).lineHeight) || 1;
  showStart(sheet.querySelector("[data-block]")!, 2, calm() ? "auto" : "smooth", { top, line: top + Math.floor(down / step) * step });
}

/** The paper parts over the paragraph's own words, or closes over them. Returns how tall they stand, for the closing. */
function part(pair: HTMLElement, opened: boolean, tall: number): number {
  const sheet = pair.querySelector<HTMLElement>(".original")!;
  const quiet = calm() || drawnStill();
  if (!opened) {
    // With another one opening, the text must not still be moving as that one is brought into view.
    if (!quiet && tall && openedOriginal() === null) {
      const held = { position: "relative", visibility: "visible", overflow: "hidden" };
      sheet.animate([{ ...held, height: `${tall}px` }, { ...held, height: "0px" }], { duration: PART_MS, easing: EASE });
    }
    return 0;
  }
  if (inMargin(sheet)) {
    if (!quiet) sheet.animate([{ opacity: 0, transform: "translateX(-0.75rem)" }, { opacity: 1, transform: "none" }], { duration: 220, easing: EASE });
    return 0;
  }
  const height = sheet.offsetHeight;
  if (!quiet) sheet.animate([{ height: "0px", overflow: "hidden" }, { height: `${height}px`, overflow: "hidden" }], { duration: PART_MS, easing: EASE });
  return height;
}

type Props = {
  blockId: string;
  text: string;
  lang: LangCode;
  /** A heading's own tag, so the chapter keeps its outline in either language. */
  tag: "h3" | "h4" | "h5" | null;
  listItem: boolean;
  /** The colour of the reader's highlight in this paragraph: it belongs to the book's words, so here it is a dab at the end. */
  dab: HighlightColor | undefined;
  /** It has just been translated, while the reader is on the page. */
  arrived: boolean;
  tabbable: boolean;
  /** The book's own paragraph. */
  children: ReactNode;
};

/**
 * A paragraph in the reader's language alone. A press on it opens the book's own words under it, or in the margin where
 * there is room. By keyboard and to a screen reader that is a button after the paragraph, so the text stays plain text.
 */
export function Alone({ blockId, text, lang, tag, listItem, dab, arrived, tabbable, children }: Props) {
  const Tag = tag ?? "p";
  const end = text.trimEnd().lastIndexOf(" ") + 1;
  const opened = useOriginalOpen(blockId);
  const pair = useRef<HTMLDivElement>(null);
  const was = useRef(opened);
  const tall = useRef(0);
  // Written in only once: a row that comes back as the reader scrolls is there already.
  const [written] = useState(arrived);
  useLayoutEffect(() => {
    if (was.current === opened) return;
    was.current = opened;
    // Closed around the keyboard's place: it goes on from this paragraph's button.
    const own = pair.current!.querySelector(".original")!;
    if (!opened && own.contains(document.activeElement)) pair.current!.querySelector<HTMLElement>(".see-original")!.focus({ preventScroll: true });
    tall.current = part(pair.current!, opened, tall.current);
  }, [opened]);
  useEffect(() => {
    teach?.();
  }, []);
  return (
    <div ref={pair} className="alone" data-open={opened || undefined} onPointerDown={(event) => (pressed = event.clientY - event.currentTarget.getBoundingClientRect().top)} onKeyDown={() => (pressed = 0)}>
      <Tag className="translated" data-written={written || undefined} data-kind={listItem ? "list-item" : undefined} lang={lang} dir={TONGUES[lang].dir} data-translation-of={blockId}>
        {dab ? text.slice(0, end) : text}
        {dab && <span className="dab-end">{text.slice(end)}<span className={`dab dab-${dab}`} role="img" aria-label="You highlighted a line here" /></span>}
      </Tag>
      <button type="button" className="see-original" data-original-of={blockId} tabIndex={tabbable ? 0 : -1} aria-expanded={opened} aria-controls={`original-${blockId}`} onClick={() => toggleOriginal(blockId)}>
        {opened ? "Hide the English" : "Show the English"}
      </button>
      <div className="original" id={`original-${blockId}`} lang="en" inert={!opened}>
        {children}
        <button type="button" className="original-shut" aria-label="Close the English" title="Close the English" tabIndex={-1} onClick={() => openOriginal(null)}>
          <span aria-hidden />
        </button>
      </div>
    </div>
  );
}
