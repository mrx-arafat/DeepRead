// Speed reading as the reader page sees it: which way of reading is on, the run that is under way, what stands in the
// page after it, and everything that pauses or ends it. The page mounts this one hook; SpeedReading.tsx draws from it.

import { createElement, useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import type { Block, Chapter, SpeedCheckRequest } from "../../../shared/types.ts";
import { overlayOpen } from "../../overlayOpen.ts";
import { setPrefs, type Prefs } from "../../prefs.ts";
import type { UnderBlock } from "../ChapterText.tsx";
import { isTitleId } from "../listenBlocks.ts";
import { blockOf, highlighted, rangeInBlock, sentencesOf, wordRangeAtPoint, type SentenceAt } from "../textRanges.ts";
import type { NextChapter } from "../useListen.ts";
import { blockAtTop, eyeLine } from "../useReadingPosition.ts";
import { CAN_MARK } from "./canMark.ts";
import { PACE } from "./pace.ts";
import { createPacerStore, usePacerState, type PacerStore } from "./pacerStore.ts";
import { saveRun, type SpeedRun } from "./practice.ts";
import { chapterOf, restOf, sentenceAfter, stopAfter, type Rest } from "./runText.ts";
import { softenedSpan } from "./skim.ts";
import { RunUnder, StopLine } from "./SpeedReading.tsx";
import { partToCheck } from "./useSpeedCheck.ts";
import { useSkim } from "./useSkim.ts";

/** A mark that moves at a chosen speed. */
export type Timed = "pacer" | "flash";
/** What stands in the place of the reader's bars. "measure" is the reader's own reading, timed and not paced. */
export type SpeedMode = Timed | "skim" | "measure";

/** A run shorter than this is not kept (practice.ts), so there is nothing to time either. */
const FEWEST_WORDS = 50;
const NAME = { pacer: "Pacer", flash: "Flash" } as const;
/** Where a press is for the control under it and never only a way to pause. */
const PRESSED = "a, button, input, select, textarea, label, summary, [contenteditable]";
/** Where a key belongs to what the reader is typing in or answering. */
const TYPING = "input, select, textarea, [contenteditable], dialog, [popover], .row-under";

/** What the run's card is given: the run, where the card stands, and how to go on from there. */
export type RunCardAt = {
  run: SpeedRun;
  chapterId: string;
  blockId: string;
  /** The part of the run that questions can be asked about; null when it is too short for any. */
  part: Pick<SpeedCheckRequest, "chapterId" | "from" | "to"> | null;
  /** "Start at N" goes on in this mode, from where the reading stopped. */
  again: { mode: Timed; at: SentenceAt };
};

/** What the Aa panel needs. The same object for as long as the page is open, so the panel's memo holds. */
export type SpeedPanel = {
  /** "Start here": begins at the line being read. False when there is nothing there to read. */
  start: () => boolean;
  /** "Find my speed": times the reader's own reading from that line. False when too little text is left for it. */
  measure: () => boolean;
};

export type SpeedInput = {
  prefs: Prefs;
  bookId: string;
  /** The chapters on the page, and every block of them that is read, each chapter's title first (listenBlocks). */
  chapters: Chapter[];
  blocks: Block[];
  nextChapter: NextChapter;
  listen: { active: boolean; stop: () => void };
  /** A word card, the Explain bar, the chapter list or the notebook is open: the mark waits. */
  busy: boolean;
  /** The search is open: the mark waits. */
  finding: boolean;
};

export type SpeedReading = {
  /** What stands in the place of the reader's bars: a run, Skim, or null for the bars themselves. */
  bar: SpeedMode | null;
  /** A run has the bars: they stay where they are for as long as it lasts. */
  running: boolean;
  /** Flash is on: its stage covers the page. */
  flash: boolean;
  /** The speed, in words a minute. */
  wpm: number;
  pacer: PacerStore;
  /** How much of each chapter is left to read, worked out only while a mark moves. */
  rest: Rest | null;
  /** The next chapter did not open. */
  failed: boolean;
  /** What stands in the page under a block: the line to read down to, or the card of the run just ended. */
  under: (UnderBlock & { chapterId: string }) | null;
  panel: SpeedPanel;
  /** Play, or Done while the reader's own speed is timed: it takes the keyboard when a run starts. */
  playRef: RefObject<HTMLButtonElement | null>;
  /** Words for a screen reader, said once: a run started, ended or could not be kept. Never the steps of the mark. */
  said: string;
  /** Leave, Cancel or Leave Skim: whichever the bar shows. */
  leave: () => void;
  /** Done: the reader has read down to the line. */
  done: () => void;
  setPace: (wpm: number) => void;
  /** Escape, after everything that is open: ends the run, and with none closes the run's card. False with neither. */
  escape: () => boolean;
};

/** The block at the line being read, the way Listen picks its place; else the first one that reaches below that line. */
function blockAtLine(blocks: Block[]): Block | undefined {
  const known = (id: string | undefined): Block | undefined => (id ? blocks.find((block) => block.id === id) : undefined);
  const line = eyeLine();
  const here = known(blockAtTop()?.dataset.block);
  if (here) return here;
  for (const element of document.querySelectorAll<HTMLElement>("main.page [data-block]")) {
    const block = element.getBoundingClientRect().bottom > line ? known(element.dataset.block) : undefined;
    if (block) return block;
  }
  return undefined;
}

/** The sentence being read at that line: the first one of its block that still reaches below it. */
function sentenceAtLine(blocks: Block[]): SentenceAt | null {
  const block = blockAtLine(blocks);
  const sentences = block ? sentencesOf([block]) : [];
  const line = eyeLine();
  const at = sentences.find((sentence) => (rangeInBlock(sentence.blockId, sentence)?.getBoundingClientRect().bottom ?? 0) > line) ?? sentences[0];
  return at ? { blockId: at.blockId, start: at.start } : null;
}

const focusAa = (): void => document.querySelector<HTMLElement>(".settings-button")?.focus({ preventScroll: true });

/** An Aa panel is open. A browser that has no popovers has none open. */
function menuOpen(): boolean {
  try {
    return document.querySelector(".topbar :popover-open, .reader-dock :popover-open") !== null;
  } catch {
    return false;
  }
}

/**
 * Speed reading on the reader page. Pacer and Flash run only once the reader starts them; Skim is on for as long as it is
 * the chosen way of reading. Listening and a run are never on together: starting one ends the other.
 */
export function useSpeedReading({ prefs, bookId, chapters, blocks, nextChapter, listen, busy, finding }: SpeedInput): SpeedReading {
  const [pacer] = useState(() => createPacerStore({ blocks, wpm: prefs.pace, nextChapter, paint: false }));
  const [run, setRun] = useState<Timed | "measure" | null>(null);
  const [stop, setStop] = useState<{ chapterId: string; blockId: string } | null>(null);
  const [card, setCard] = useState<RunCardAt | null>(null);
  const [said, setSaid] = useState("");
  const playRef = useRef<HTMLButtonElement>(null);
  /** The reader's own reading being timed: what it covers, when it began, and how long the tab was out of sight. */
  const timing = useRef<{ from: SentenceAt; to: SentenceAt; words: number; at: number; away: number } | null>(null);

  const timed = run === "measure" ? null : run;
  const playing = usePacerState(pacer, (state) => state.playing);
  // Standing still beside the word the search found, the mark would be a second bright block on the page, and in dark
  // one as bright as the other. It is on the page while it moves, and again when the search has closed.
  const paint = run === "pacer" && (playing || !finding);
  const skimOn = CAN_MARK && run === null && prefs.readingMode === "skim" && !listen.active;
  const skim = useSkim(skimOn, blocks);
  const active = usePacerState(pacer, (state) => state.active);
  const ended = usePacerState(pacer, (state) => state.ended);

  // What the reader's own presses and keys go by: they come between two draws, and must find the page as it is.
  const live = useRef({ prefs, bookId, chapters, blocks, nextChapter, listen, finding, busy, run, card, skim });
  live.current = { prefs, bookId, chapters, blocks, nextChapter, listen, finding, busy, run, card, skim };

  useEffect(() => pacer.engine.update({ blocks, wpm: prefs.pace, nextChapter, paint }), [pacer, blocks, prefs.pace, nextChapter, paint]);
  useEffect(() => (active ? pacer.engine.watch() : undefined), [pacer, active]);
  useEffect(() => () => void pacer.engine.stop(), [pacer]);

  /** Keeps what was read, and puts its card in the page where the reading stopped. */
  const keep = useCallback((mode: SpeedRun["mode"], read: { words: number; ms: number; from: SentenceAt; to: SentenceAt } | null, show: boolean): void => {
    const now = live.current;
    const kept = read && saveRun({ at: Date.now(), bookId: now.bookId, mode, words: read.words, ms: read.ms });
    // A place the page no longer holds has no paragraph to put a card under: the run is kept all the same.
    const chapterId = read && !isTitleId(read.to.blockId) ? chapterOf(now.blocks, read.to.blockId) : null;
    if (!read || !kept) return setSaid(mode === "measure" ? "" : `Left ${NAME[mode]}. That was too short to keep.`);
    if (!show || !chapterId) return setSaid(mode === "measure" ? "" : `Left ${NAME[mode]}.`);
    const again = mode !== "measure" ? mode : now.prefs.readingMode === "flash" || !CAN_MARK ? "flash" : "pacer";
    setCard({ run: kept, chapterId, blockId: read.to.blockId, part: partToCheck(now.chapters, read), again: { mode: again, at: read.to } });
    setSaid("Your result is in the page, under the last paragraph you read.");
  }, []);

  /** Ends what is on. A run of the mark is kept; a timed reading the reader gave up is not. */
  const end = useCallback(
    (show: boolean): void => {
      const { run: on } = live.current;
      if (on === null) return;
      // Known at once, and not only after the next draw: what ends a run may come twice before it.
      live.current.run = null;
      setRun(null);
      if (on === "measure") {
        timing.current = null;
        setStop(null);
        return;
      }
      // Flash covers the page, which may have been moved under it: back to the place, where the reader goes on.
      if (on === "flash") pacer.engine.showPlace();
      keep(on, pacer.engine.stop(), show);
    },
    [pacer, keep],
  );

  const begin = useCallback(
    (mode: Timed, from?: SentenceAt, wpm = live.current.prefs.pace): boolean => {
      const now = live.current;
      if (mode === "pacer" && !CAN_MARK) return false;
      end(false);
      if (now.listen.active) now.listen.stop();
      setCard(null);
      // Told now and not after the next draw: the first sentence is cut into steps as this starts.
      pacer.engine.update({ blocks: now.blocks, wpm, nextChapter: now.nextChapter, paint: mode === "pacer" });
      const next = from && sentenceAfter(now.blocks, from);
      if (next) pacer.engine.startAt(next.blockId, next.start);
      const here = pacer.get().active ? undefined : blockAtLine(now.blocks);
      if (here) pacer.engine.startAtLine(here.id, eyeLine());
      if (!pacer.get().active) return false;
      live.current.run = mode;
      setRun(mode);
      setSaid(`${NAME[mode]} started, at ${wpm} words a minute. Space pauses it.`);
      return true;
    },
    [pacer, end],
  );

  const panel = useMemo<SpeedPanel>(
    () => ({
      start: () => {
        const mode = live.current.prefs.readingMode;
        return (mode === "pacer" || mode === "flash") && begin(mode);
      },
      measure: () => {
        const now = live.current;
        const from = sentenceAtLine(now.blocks);
        const line = from && stopAfter(now.blocks, from);
        const last = line && now.blocks.find((block) => block.id === line.blockId);
        const chapterId = line && chapterOf(now.blocks, line.blockId);
        if (!from || !line || !last || !chapterId || line.words < FEWEST_WORDS) return false;
        end(false);
        if (now.listen.active) now.listen.stop();
        setCard(null);
        timing.current = { from, to: { blockId: last.id, start: last.text.length }, words: line.words, at: performance.now(), away: 0 };
        setStop({ chapterId, blockId: last.id });
        live.current.run = "measure";
        setRun("measure");
        setSaid("Your reading is timed. Read down to the line that says Stop here, then press Done.");
        return true;
      },
    }),
    [begin, end],
  );

  const leave = useCallback((): void => {
    if (live.current.run) end(true);
    else setPrefs({ readingMode: "normal" });
  }, [end]);

  const done = useCallback((): void => {
    const read = timing.current;
    if (live.current.run !== "measure" || !read) return;
    end(false);
    keep("measure", { words: read.words, ms: performance.now() - read.at - read.away, from: read.from, to: read.to }, true);
  }, [end, keep]);

  const setPace = useCallback((wpm: number): void => setPrefs({ pace: Math.min(PACE.max, Math.max(PACE.min, wpm)) }), []);

  const escape = useCallback((): boolean => {
    const now = live.current;
    if (now.run) end(true);
    else if (now.card) {
      setCard(null);
      focusAa();
    } else return false;
    return true;
  }, [end]);

  // The mark came to the end of the book, or the reader opened another part of it and the pacer closed: the run is over.
  useEffect(() => {
    if (ended || (!active && live.current.run !== null && live.current.run !== "measure")) end(true);
  }, [ended, active, end]);

  // Listening and speed reading are never on together.
  useEffect(() => {
    if (listen.active) end(false);
  }, [listen.active, end]);

  // The way of reading was changed in Aa while the mark is out: it goes on as the other one, or ends. The run is kept,
  // with no card: the reader is in the panel, and a card would take the keyboard from it.
  useEffect(() => {
    const on = live.current.run;
    if (on === null || on === "measure" || on === prefs.readingMode) return;
    if (prefs.readingMode === "flash" || (prefs.readingMode === "pacer" && CAN_MARK)) {
      live.current.run = prefs.readingMode;
      setRun(prefs.readingMode);
    } else end(false);
  }, [prefs.readingMode, end]);

  // Something of the page's own opened over the text. As it closes, the button that opened it is away with the bars: the
  // keyboard goes to Play.
  useEffect(() => {
    if (busy || finding) pacer.engine.pause();
    else if (live.current.run && document.activeElement === document.body) playRef.current?.focus({ preventScroll: true });
  }, [busy, finding, pacer]);

  // A timed reading does not count the time the reader was not looking at it.
  useEffect(() => {
    if (run !== "measure") return;
    let hidden: number | null = document.hidden ? performance.now() : null;
    const onVisibility = (): void => {
      if (document.hidden) hidden = performance.now();
      else if (hidden !== null && timing.current) {
        timing.current.away += performance.now() - hidden;
        hidden = null;
      }
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
  }, [run]);

  // The bars keep what they show while an Aa panel is open: the panel is inside them, and would close as they change.
  const [menu, setMenu] = useState(false);
  const want: SpeedMode | null = run ?? (skimOn ? "skim" : null);
  const [held, setHeld] = useState(want);
  if (!menu && held !== want) setHeld(want);
  const bar = menu ? held : want;

  useEffect(() => {
    // Any panel, menu or dialog that opens stops the mark. A dialog tells of it in newer browsers only: the focus it
    // takes tells the others.
    const onOpened = (): void => {
      setMenu(menuOpen());
      if (overlayOpen()) pacer.engine.pause();
    };
    document.addEventListener("toggle", onOpened, true);
    document.addEventListener("focusin", onOpened);
    return () => {
      document.removeEventListener("toggle", onOpened, true);
      document.removeEventListener("focusin", onOpened);
    };
  }, [pacer]);

  // The keyboard goes where the reader's next press is: to Play (or Done) as a run starts, and back to Aa as the bars
  // return, unless the run left a card. After the draw, when the bar it goes to is there.
  const shown = useRef(bar);
  useEffect(() => {
    const before = shown.current;
    shown.current = bar;
    if (before === bar) return;
    if (bar !== null && bar !== "skim") playRef.current?.focus({ preventScroll: true });
    // The card of the run just ended has taken the keyboard to its title: the result is what comes next.
    else if (document.activeElement?.closest(".run-card")) return;
    else if ((before !== null && before !== "skim") || document.activeElement === document.body) focusAa();
  }, [bar]);

  // The keys of a run, taken before the page's own: Space would scroll or turn the page, the arrows move its word cursor.
  useEffect(() => {
    if (!timed && !skimOn) return;
    const onKey = (event: KeyboardEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      const now = live.current;
      if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || now.busy || now.finding || target?.closest(TYPING) || overlayOpen()) return;
      const { engine } = pacer;
      if (!timed) {
        // Skim, by keyboard: Enter with the word cursor in such a paragraph brings it back, as a press does.
        if (event.key !== "Enter" || !target?.closest(".chapter-text") || !bringBack(highlighted("dr-cursor"))) return;
      } else if (event.key === " ") {
        // Space presses a button that has the keyboard: Play is one of them.
        if (target?.closest("button, a, summary")) return;
        engine.toggle();
      } else if (event.key === "ArrowLeft") engine.previous();
      else if (event.key === "ArrowRight") engine.next();
      else if (event.key === "ArrowUp") setPace(now.prefs.pace + PACE.step);
      else if (event.key === "ArrowDown") setPace(now.prefs.pace - PACE.step);
      else return;
      event.preventDefault();
      event.stopPropagation();
    };

    /** Skim: a press on a paragraph that has softer ink brings all of it back, and looks no word up. After that its words are pressed as always. */
    const bringBack = (word: Range | null): boolean => {
      const element = word && blockOf(word.startContainer);
      const { blocks: all, skim: now } = live.current;
      const block = element && all.find((one) => one.id === element.dataset.block);
      if (!block || now.opened.has(block.id) || !softenedSpan(block)) return false;
      now.toggleBlock(block.id);
      return true;
    };

    // A press on the page while the mark moves only pauses: no word card, no page turned, no bars sent away. The press
    // is kept from the page from its start to its click, but a button or a link under it still does its own work.
    let swallowed = false;
    const onDown = (event: PointerEvent): void => {
      const target = event.target instanceof Element ? event.target : null;
      swallowed = false;
      if (!timed || !pacer.get().playing || !target?.closest("main.page")) return;
      pacer.engine.pause();
      swallowed = !target.closest(PRESSED);
    };
    // Nor does it take the keyboard into the paragraph pressed: the keys still work the mark, and Space must find Play.
    const onMouseDown = (event: MouseEvent): void => {
      if (!swallowed) return;
      event.preventDefault();
      playRef.current?.focus({ preventScroll: true });
    };
    const onUp = (event: MouseEvent): void => {
      const own = event.target instanceof Element && event.target.closest(PRESSED) !== null;
      if (!swallowed && skimOn && !own && event.button === 0 && window.getSelection()?.isCollapsed !== false) swallowed = bringBack(wordRangeAtPoint(event.clientX, event.clientY));
      if (swallowed) event.stopPropagation();
    };
    // A press that became a scroll ends with no click. The click of a key (Enter on a button) is never that press's.
    const onClick = (event: MouseEvent): void => {
      if (swallowed && event.detail !== 0) event.stopPropagation();
      swallowed = false;
    };
    const onCancel = (): void => {
      swallowed = false;
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("mousedown", onMouseDown, true);
    window.addEventListener("mouseup", onUp, true);
    window.addEventListener("click", onClick, true);
    window.addEventListener("pointercancel", onCancel, true);
    return () => {
      window.removeEventListener("pointercancel", onCancel, true);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("mousedown", onMouseDown, true);
      window.removeEventListener("mouseup", onUp, true);
      window.removeEventListener("click", onClick, true);
    };
  }, [pacer, timed, skimOn, setPace]);

  const rest = useMemo(() => (timed ? restOf(blocks) : null), [timed, blocks]);

  const under = useMemo<SpeedReading["under"]>(() => {
    if (stop) return { ...stop, node: createElement(StopLine) };
    if (!card) return null;
    const node = createElement(RunUnder, {
      key: card.run.at,
      card,
      lang: prefs.lang,
      onStartAt: (wpm: number) => {
        setPrefs({ pace: wpm, readingMode: card.again.mode });
        begin(card.again.mode, card.again.at, wpm);
      },
      onClose: () => {
        setCard(null);
        focusAa();
      },
    });
    return { chapterId: card.chapterId, blockId: card.blockId, node };
  }, [stop, card, prefs.lang, begin]);

  return { bar, running: bar !== null && bar !== "skim", flash: run === "flash", wpm: prefs.pace, pacer, rest, failed: nextChapter.error !== null, under, panel, playRef, said, leave, done, setPace, escape };
}
