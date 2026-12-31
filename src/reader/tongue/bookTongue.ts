// What one book is read in. The reader chooses in Aa (Read in), and that holds for every book they have not chosen for.
// The switch in the top bar, and a choice in Aa made with a book open, belong to that book: kept on this device for each
// reader, so the book opens the same way next time. Here too: what a chapter has of its translation, which the chapter
// knows and the top bar has to say.
import { useEffect, useSyncExternalStore } from "react";
import type { Prefs } from "../../prefs.ts";
import type { ChapterTranslationState } from "../useChapterTranslation.ts";
import type { PageView } from "./pageView.ts";

/**
 * A book's own choice. `way` is what the reader chose for it; `rests` is the switch turned to the book's own words for
 * now, which keeps the way to turn back to. `beside`: with both languages, the reader's stands beside the English where
 * the window has room for two columns (sideBySide.ts).
 */
export type BookTongue = { way: PageView; rests: boolean; beside?: boolean };

const WAYS: readonly PageView[] = ["book", "both", "only"];
const storageKey = (reader: string, bookId: string): string => `deepread.readIn:${reader}:${bookId}`;

/** The choice a reader made for a book on this device; null when they made none, or it cannot be read. */
export function readBookTongue(reader: string, bookId: string): BookTongue | null {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(storageKey(reader, bookId)) ?? "null");
    if (typeof value !== "object" || value === null) return null;
    const { way, rests, beside } = value as Partial<BookTongue>;
    if (!WAYS.includes(way as PageView) || typeof rests !== "boolean") return null;
    return { way: way as PageView, rests, ...(way === "both" && beside === true ? { beside } : {}) };
  } catch {
    return null;
  }
}

/** Keeps a reader's choice for a book on this device. */
export function keepBookTongue(reader: string, bookId: string, choice: BookTongue): void {
  try {
    localStorage.setItem(storageKey(reader, bookId), JSON.stringify(choice));
  } catch {
    // Private mode or full storage: the choice still holds while the book is open.
  }
}

export type Reading = {
  /** The book is read in the reader's language too: its chapters are made in it, and the switch stands in the top bar. */
  on: boolean;
  /** How, when it is: with the English, or alone. */
  way: "both" | "only";
  /** With the English: beside it, where the window has room, and not under it. */
  beside: boolean;
  /** The switch is turned to the book's own words for now. */
  rests: boolean;
  /** What the page is read in, as Aa and the switch show it. */
  choice: PageView;
  /** The reader asked for their language and the admin does not translate for them. */
  off: boolean;
};

/** What the books the reader has not chosen for are read in: the choice last made in Aa. */
export function usualWay(prefs: Pick<Prefs, "translation" | "translationView">): PageView {
  return prefs.translation ? prefs.translationView : "book";
}

/** What Aa offers under Read in: the three ways a page is read, and both languages side by side, which is Both laid out in two columns. */
export type ReadInWay = PageView | "side";

/** The choice in Aa that stands for a way of reading. */
export const asChosen = (way: PageView, beside: boolean): ReadInWay => (way === "both" && beside ? "side" : way);

/**
 * What Read in shows for a choice: side by side needs room for two columns (sideBySide.ts), and a book set to it in a
 * window without is in Both, which is what the page shows. `narrow` then, so Aa can say why.
 */
export function shownChoice(chosen: ReadInWay, room: boolean): { value: ReadInWay; narrow: boolean } {
  const narrow = chosen === "side" && !room;
  return { value: narrow ? "both" : chosen, narrow };
}

/** The prefs that say how a book is read. `translationBeside` may be left out by one who only asks which language. */
type ReadInPrefs = Pick<Prefs, "translation" | "translationView"> & Partial<Pick<Prefs, "translationBeside">>;

/** What the books the reader has not chosen for are read in, as Aa names it. */
export const usualChoice = (prefs: ReadInPrefs): ReadInWay => asChosen(usualWay(prefs), prefs.translationBeside === true);

/** How a book is read: its own choice when the reader made one (`kept`), else the choice in Aa. */
export function readingOf(kept: BookTongue | null, prefs: ReadInPrefs, allowed: boolean): Reading {
  const chosen = kept?.way ?? usualWay(prefs);
  const on = allowed && chosen !== "book";
  const way = chosen === "book" ? prefs.translationView : chosen;
  // A book chosen for keeps its own layout too. One kept before there were two columns has none: under the English.
  const beside = way === "both" && (kept?.way === "both" ? kept.beside === true : prefs.translationBeside === true);
  const rests = on && kept?.rests === true;
  return { on, way, beside, rests, choice: on && !rests ? way : "book", off: chosen !== "book" && !allowed };
}

/** The book's choice after a side of the switch is pressed; null when that side is lit already. */
export function turned(reading: Reading, side: "book" | "own"): BookTongue | null {
  if (!reading.on || (side === "book") === reading.rests) return null;
  return { way: reading.way, rests: side === "book", ...(reading.beside ? { beside: true } : {}) };
}

const inWords = (way: ReadInWay, name: string): string =>
  ({ book: "English", both: `English and ${name}`, side: `English and ${name} side by side`, only: name })[way];

/** What Reader preferences says about the open book, under the language of the explanations. */
export function saysReadIn(choice: ReadInWay, name: string): string {
  return `This book is read in ${inWords(choice, name)}.`;
}

/**
 * Under Read in: whose choice it shows, and what the other books are read in. The switch changes one book only, so the
 * two can differ, and then the rest are named.
 */
export function saysWhose(choice: ReadInWay, usual: ReadInWay, name: string): string {
  return `This is for this book. Books you have not chosen for ${choice === usual ? "follow it" : `are read in ${inWords(usual, name)}`}.`;
}

/** A chapter in the reader's language: all there, still being made, or not there. */
export type ChapterTongue = "there" | "making" | "none";

/** Null for a chapter nothing was asked for: one with no words, or one the reader has not come near. */
export function tongueOf(state: ChapterTranslationState): ChapterTongue | null {
  if (state.status === "ready") return state.translating ? "making" : "there";
  if (state.status === "loading") return "making";
  return state.status === "off" ? null : "none";
}

/** What stands in the switch's place while the page cannot be in the reader's language. */
export type SwitchNote = "off" | "making" | "none";

/** `chapter` is the one being read. Null: the switch itself is there. */
export function noteOf(reading: Reading, chapter: ChapterTongue | null): SwitchNote | null {
  if (reading.off) return "off";
  if (!reading.on || reading.rests || chapter === null || chapter === "there") return null;
  return chapter;
}

// A translation kept with the book is here in a moment: only one that takes longer is said to be in the making.
const SOON_MS = 400;
const chapters = new Map<string, ChapterTongue>();
const watchers = new Set<() => void>();

function tell(chapterId: string, tongue: ChapterTongue | null): void {
  if ((chapters.get(chapterId) ?? null) === tongue) return;
  if (tongue) chapters.set(chapterId, tongue);
  else chapters.delete(chapterId);
  for (const watcher of watchers) watcher();
}

function watch(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

/** A chapter on the page says what it has of its translation, for as long as it is on the page. */
export function useTellChapterTongue(chapterId: string, state: ChapterTranslationState): void {
  const tongue = tongueOf(state);
  const waiting = state.status === "loading";
  useEffect(() => {
    if (!waiting) return tell(chapterId, tongue);
    const timer = setTimeout(() => tell(chapterId, tongue), SOON_MS);
    return () => clearTimeout(timer);
  }, [chapterId, tongue, waiting]);
  useEffect(() => () => tell(chapterId, null), [chapterId]);
}

/** What the chapter being read has of its translation; null when it has not said. */
export function useChapterTongue(chapterId: string | undefined): ChapterTongue | null {
  return useSyncExternalStore(watch, () => (chapterId === undefined ? null : (chapters.get(chapterId) ?? null)));
}
