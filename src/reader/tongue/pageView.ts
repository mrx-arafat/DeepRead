// A page of the book can be read in three ways: as the book has it, with the reader's own language under each paragraph,
// or in the reader's language alone. In the last, the book's own paragraph lies under its translation: hidden, but laid
// out where the translation starts, because progress, the saved place, the search and the notes all measure the book's
// own text (covered.ts holds what they need to know). This file says what a page shows, and how it changes over.
import type { LangCode } from "../../../shared/types.ts";
import { deviceTier } from "../../deviceTier.ts";
import { keepingPlace } from "../useChapterTranslation.ts";
import { blockElement } from "../mountRegistry.ts";
import type { Box } from "../paging.ts";
import { blockAtTop, eyeLine } from "../useReadingPosition.ts";
import { coverOf, openOriginal } from "./covered.ts";

export type PageView = "book" | "both" | "only";

/** Each language as the switch in the top bar shows it, in its own letters, and the way its script runs. */
export const TONGUES: Record<LangCode, { short: string; dir: "ltr" | "rtl" }> = {
  bn: { short: "বাং", dir: "ltr" },
  hi: { short: "हिं", dir: "ltr" },
  ur: { short: "اردو", dir: "rtl" },
  ar: { short: "عربي", dir: "rtl" },
  es: { short: "Es", dir: "ltr" },
  fr: { short: "Fr", dir: "ltr" },
  id: { short: "Id", dir: "ltr" },
  tr: { short: "Tr", dir: "ltr" },
};

/**
 * What the page shows. `asBook` is the switch in the top bar turned to the book's language for now, `glance` the same
 * for as long as it is held. The voice and speed reading follow the book's own words, so while they run (`following`)
 * a page in the reader's language alone shows those words as well.
 */
export function pageView({ on, saved, asBook, glance, following }: { on: boolean; saved: "both" | "only"; asBook: boolean; glance: boolean; following: boolean }): PageView {
  if (!on || asBook || glance) return "book";
  return saved === "only" && following ? "both" : saved;
}

/** No motion for a reader who asked for none, or on a phone that would stutter. */
export const calm = (): boolean => deviceTier() === "low" || window.matchMedia("(prefers-reduced-motion: reduce)").matches;

/**
 * How much of a paragraph is above the line at `line`, 0 to 1. `parts` are its words as the page shows them, top to
 * bottom: in one language, or in two, where it is the share of the one at the line. Null when all of it is below.
 */
export function shareAbove(parts: Box[], line: number): number | null {
  if (!parts[0] || parts[0].top >= line) return null;
  const at = parts.find((part) => part.bottom > line);
  return at ? Math.max(0, line - at.top) / (at.bottom - at.top) : 1;
}

function partsOf(block: HTMLElement): Box[] {
  const shown = coverOf(block) ? [coverOf(block)] : [block, block.closest(".row")?.querySelector(".translated")];
  return shown.filter((part) => part != null).map((part) => part.getBoundingClientRect()).sort((a, b) => a.top - b.top);
}

// The line the last turn held. Until the reader goes on by more than a line, the next turn holds that same one: taking it
// anew from where the lines fell each time would creep through the text as the page is turned to and fro.
let held: { blockId: string; share: number } | null = null;
const A_LINE = 40;

/**
 * Runs `change`, which puts other words in the paragraph being read, and keeps the reader as far into it as they were.
 * Holding its top on the screen would not do: with one language in the place of two it may already have ended above.
 */
function keepingShare(change: () => void): void {
  const line = eyeLine();
  const block = blockAtTop();
  const blockId = block?.dataset.block;
  const parts = block ? partsOf(block) : [];
  const last = held?.blockId === blockId ? held : null;
  const again = last && parts.some(({ top, bottom }) => Math.abs(top + (bottom - top) * last.share - line) < A_LINE);
  const share = again ? last.share : shareAbove(parts, line);
  keepingPlace(change);
  held = null;
  // The paragraph is drawn anew in another language: found again by its name.
  const now = blockId && share !== null ? blockElement(blockId) : null;
  if (!blockId || share === null || !now) return;
  const { top, bottom } = partsOf(now)[0]!;
  window.scrollBy({ top: top + (bottom - top) * share - line, behavior: "instant" });
  held = { blockId, share };
}

let running: ViewTransition | null = null;

/**
 * Runs `change`, which turns the page into another language, with the paragraph being read held where it is. The new
 * page spreads as ink does, up and down from the line the reader is on (tongue.css); `quick` for a glance.
 */
export function turnPage(change: () => void, quick = false): void {
  const swap = () =>
    keepingShare(() => {
      openOriginal(null);
      change();
    });
  running?.skipTransition();
  // Safari before 18 and Firefox before 144 have no view transitions: the page changes at once there.
  if (calm() || typeof document.startViewTransition !== "function") return swap();
  const root = document.documentElement;
  root.style.setProperty("--ink-from", `${Math.max(eyeLine(), window.innerHeight * 0.3)}px`);
  root.dataset.ink = quick ? "quick" : "slow";
  const turn = document.startViewTransition(swap);
  running = turn;
  // Skipped by the next one: nothing is wrong.
  turn.ready.catch(() => {});
  void turn.finished.finally(() => {
    if (running !== turn) return;
    running = null;
    delete root.dataset.ink;
  });
}
