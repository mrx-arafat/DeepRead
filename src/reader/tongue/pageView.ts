// A page of the book can be read in three ways: as the book has it, with the reader's own language under each paragraph,
// or in the reader's language alone. In the last, the book's own paragraph lies under its translation: hidden, but laid
// out where the translation starts, because progress, the saved place, the search and the notes all measure the book's
// own text (covered.ts holds what they need to know). This file says what a page shows, and how it changes over.
import type { LangCode } from "../../../shared/types.ts";
import { deviceTier } from "../../deviceTier.ts";
import { keepingPlace } from "../useChapterTranslation.ts";
import { eyeLine } from "../useReadingPosition.ts";
import { openOriginal } from "./covered.ts";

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

let running: ViewTransition | null = null;

/**
 * Runs `change`, which turns the page into another language, with the paragraph being read held where it is. The new
 * page spreads as ink does, up and down from the line the reader is on (tongue.css); `quick` for a glance.
 */
export function turnPage(change: () => void, quick = false): void {
  const swap = () =>
    keepingPlace(() => {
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
