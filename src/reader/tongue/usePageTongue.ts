import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { overlayOpen } from "../../overlayOpen.ts";
import { setPrefs, type Prefs } from "../../prefs.ts";
import { inPages } from "../paging.ts";
import { useCompactReader } from "../readerViewport.ts";
import { onFirstAlone } from "./Alone.tsx";
import { keepBookTongue, noteOf, readBookTongue, readingOf, turned, useChapterTongue, type SwitchNote, type BookTongue } from "./bookTongue.ts";
import { openedOriginal, openOriginal } from "./covered.ts";
import { calm, pageView, turnPage, type PageView } from "./pageView.ts";

const HOLD_MS = 230;
const TOLD = "deepread.aloneTold";

/** What the Aa panel shows and changes: the way the open book is read, and how to choose another. */
export type ReadIn = { value: PageView; choose: (value: PageView) => void };

type PageTongue = {
  view: PageView;
  /** This book is read in the reader's language too: its chapters are made in it. */
  on: boolean;
  /** The page is only turned to the book's language for now: a chapter not translated yet can wait. */
  resting: boolean;
  /** For the switch in the top bar; null while the reader has not asked for their language in this book. */
  control: { choice: PageView; way: "both" | "only"; note: SwitchNote | null; onDown: () => void; onUp: () => boolean; onChoose: (side: "book" | "own") => void } | null;
  readIn: ReadIn;
};

type Options = {
  /** The open book and who reads it: the choice made for it is kept for the two together, on this device. */
  bookId: string;
  reader: string;
  /** The chapter being read: the switch says so when it is not in the reader's language. */
  chapterId: string | undefined;
  prefs: Prefs;
  /** The admin lets this reader translate, as far as is known. */
  allowed: boolean;
  /** The voice or speed reading is going through the book's own words. */
  following: boolean;
  /** Before the page changes: what is open over the text points at words about to go. */
  onTurn: () => void;
  /** One line of help, the first time a page is in the reader's language alone. */
  onTell: (message: string) => void;
};

/** Which language the reader's page is in, and everything that changes it: the switch, its key T, and the Aa panel. */
export function usePageTongue({ bookId, reader, chapterId, prefs, allowed, following, onTurn, onTell }: Options): PageTongue {
  const compact = useCompactReader();
  // The reader's own choice for this book, which the switch and Aa make; until there is one the book follows Aa.
  const [kept, setKept] = useState(() => readBookTongue(reader, bookId));
  const [glance, setGlance] = useState(false);
  // As drawn: the page changes over for the voice with the reader's place held, so a moment after the voice starts.
  const [followed, setFollowed] = useState(following);
  const reading = readingOf(kept, prefs, allowed);
  const { on, way, rests } = reading;
  const view = pageView({ on, saved: way, asBook: rests, glance, following: followed });
  const note = noteOf(reading, useChapterTongue(chapterId));
  const keep = useCallback((choice: BookTongue) => {
    setKept(choice);
    keepBookTongue(reader, bookId, choice);
  }, [reader, bookId]);

  function turn(change: () => void, quick = false) {
    onTurn();
    turnPage(change, quick);
  }

  const follow = useEffectEvent(() => {
    if (on && way === "only" && !rests) turn(() => setFollowed(following), true);
    else setFollowed(following);
  });
  useEffect(() => {
    if (followed === following) return;
    // Out of this effect: the page is drawn synchronously, to hold the reader's place.
    const timer = setTimeout(() => follow(), 0);
    return () => clearTimeout(timer);
  }, [followed, following]);

  /** A button of the switch: the lit one changes nothing. The choice is this book's, and Aa's stays as it is. */
  function choose(side: "book" | "own") {
    const next = turned(reading, side);
    if (next) turn(() => keep(next));
  }

  const holding = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const glancing = useRef(false);
  function down() {
    clearTimeout(holding.current);
    holding.current = setTimeout(() => {
      holding.current = undefined;
      if (view === "book") return;
      glancing.current = true;
      turn(() => setGlance(true), true);
    }, HOLD_MS);
  }
  function up(): boolean {
    clearTimeout(holding.current);
    holding.current = undefined;
    if (!glancing.current) return false;
    glancing.current = false;
    turn(() => setGlance(false), true);
    return true;
  }
  const keyDown = useEffectEvent(() => down());
  const keyUp = useEffectEvent((change: boolean) => {
    if (!up() && change) choose(rests ? "own" : "book");
  });

  useEffect(() => {
    if (!on) return;
    let held = false;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== "t" || event.repeat || event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || overlayOpen()) return;
      if (event.target instanceof Element && event.target.closest("input, textarea, select, [contenteditable]")) return;
      event.preventDefault();
      held = true;
      keyDown();
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (!held || event.key.toLowerCase() !== "t") return;
      held = false;
      keyUp(true);
    };
    // The window lost the key or the finger: nothing will say it was let go.
    const onLeave = () => {
      held = false;
      keyUp(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onLeave);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onLeave);
      onLeave();
    };
  }, [on]);

  // The first page in the reader's language alone says once how to see the book's own words, and shows it.
  const tell = useEffectEvent(() => {
    onTell(compact ? "Tap a paragraph to see its English." : "Click a paragraph to see its English. Hold T to glance at the whole page.");
    if (!calm() && !inPages()) nudge();
  });
  useEffect(() => {
    if (view !== "only" || told()) return;
    const first = () => {
      if (told()) return;
      markTold();
      tell();
    };
    // Here already when the page turned; else once the first paragraph is translated.
    if (document.querySelector(".alone")) return first();
    return onFirstAlone(first);
  }, [view]);

  useEffect(() => () => openOriginal(null), []);

  // Chosen in Aa: for this book, and for every book the reader has not chosen for.
  const value = reading.choice;
  const readInAa = useCallback((next: PageView) => {
    turnPage(() => {
      keep({ way: next, rests: false });
      setPrefs(next === "book" ? { translation: false } : { translation: true, translationView: next });
    });
  }, [keep]);
  const readIn = useMemo(() => ({ value, choose: readInAa }), [value, readInAa]);
  const control = on || reading.off ? { choice: value, way, note, onDown: down, onUp: up, onChoose: choose } : null;
  return { view, on, resting: rests, control, readIn };
}

/** The first paragraph on the screen opens by itself for a moment, so the reader sees where the English is. */
function nudge(): void {
  const seen = [...document.querySelectorAll<HTMLElement>(".alone")].find((pair) => pair.getBoundingClientRect().top > 72);
  const blockId = seen?.querySelector<HTMLElement>("[data-translation-of]")?.dataset.translationOf;
  if (!seen || !blockId) return;
  window.setTimeout(() => {
    // The reader was faster.
    if (!seen.isConnected || openedOriginal() !== null) return;
    openOriginal(blockId);
    window.setTimeout(() => openedOriginal() === blockId && openOriginal(null), 1_900);
  }, 800);
}

function told(): boolean {
  try {
    return localStorage.getItem(TOLD) !== null;
  } catch {
    return true;
  }
}

function markTold(): void {
  try {
    localStorage.setItem(TOLD, "1");
  } catch {
    // Private windows may refuse: then it is not shown at all (told).
  }
}
