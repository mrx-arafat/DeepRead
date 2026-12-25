import { useEffect, useState } from "react";
import type { Block } from "../../../shared/types.ts";
import { scrollBehavior } from "../../motion.ts";
import { isTitleId, titleId } from "../listenBlocks.ts";
import { blockElement, ensureMounted, pin, subscribeMounts, type BlockPlace } from "../mountRegistry.ts";
import { footTop, inPages, pageFrame, showOnPage, type Box } from "../paging.ts";
import { placeInView, scrollTopFor, type Place } from "../sentenceView.ts";
import { rangeInBlock, sentenceIndex, sentencesOf, setHighlight, type Sentence, type SentenceAt } from "../textRanges.ts";
import type { NextChapter } from "../useListen.ts";
import { hasWords, paceSteps, wordSpans, type PaceStep } from "./pace.ts";

/**
 * What was read: the words of the steps the mark finished, and their time. `from` is where the first of them starts and
 * `to` is where the last one ends, whichever way the reader stepped in between. Both are places in the book's own text: a
 * chapter's title counts as read but is no block of the book, so it is named only when nothing else was read.
 */
export type Run = { words: number; ms: number; from: SentenceAt; to: SentenceAt };

export type Pacer = {
  /** The pacer is open (moving, paused or waiting). */
  active: boolean;
  playing: boolean;
  /** The mark reached the end of what is loaded and is waiting for the next chapter (or for a retry). */
  waiting: "opening" | "failed" | null;
  /** Try again to open the next chapter. */
  retry: () => void;
  /**
   * What the mark is on now, for Flash and for screen readers. While the mark is painted on the page this follows it only
   * from sentence to sentence, and to the very step on a pause: drawing the page again for every step would cost too much.
   * `text` is the words of the step and `sentence` the whole sentence they are in, both with single spaces.
   */
  step: (PaceStep & { text: string; sentence: string }) | null;
  /** The last words of the book are read and no more are coming. Going back, or starting again, clears it. */
  ended: boolean;
  /** The place is out of the reader's view, above or below it. */
  away: Exclude<Place, "in"> | null;
  /** Bring the place back into view. */
  showPlace: () => void;
  toggle: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  /** Start a new run at the sentence containing `offset` of the given block. */
  startAt: (blockId: string, offset?: number) => void;
  /** Start a new run at the sentence of the given block that is at `line` (window y), or the first one under it. */
  startAtLine: (blockId: string, line: number) => void;
  /** Ends the run and returns what was read, or null when nothing was. */
  stop: () => Run | null;
};

/** What the page is drawn from. */
export type PacerState = Pick<Pacer, "active" | "playing" | "step" | "ended" | "away"> & { waiting: boolean };

export type PacerInput = {
  /** All the blocks on the page, in order. */
  blocks: Block[];
  wpm: number;
  nextChapter: NextChapter;
  /** Mark the words on the page. Without it (Flash) the page only keeps the place. */
  paint: boolean;
};

type Controls = Pick<Pacer, "retry" | "showPlace" | "toggle" | "pause" | "next" | "previous" | "startAt" | "startAtLine" | "stop">;

export type PacerEngine = Controls & {
  update: (input: PacerInput) => void;
  /** Follow what the reader does with the page while the pacer is open; returns the way to stop. */
  watch: () => () => void;
};

const CLOSED: PacerState = { active: false, playing: false, waiting: false, step: null, ended: false, away: null };

/** The page has stopped moving when it has not scrolled for this long. */
const SETTLED_MS = 150;
/** The longest a smooth scroll takes to arrive. */
const GLIDE_MS = 1500;

const singleSpaced = (text: string): string => text.replace(/\s+/g, " ");

/** Every sentence with something to read, and where each block stands in the book. */
type Text = { sentences: Sentence[]; places: Map<string, { order: number; chapterId: string | null }> };

function textOf(blocks: Block[]): Text {
  const places: Text["places"] = new Map();
  let chapterId: string | null = null;
  blocks.forEach((block, order) => {
    if (isTitleId(block.id)) chapterId = block.id.slice(titleId("").length);
    places.set(block.id, { order, chapterId });
  });
  return { sentences: sentencesOf(blocks).filter((sentence) => hasWords(sentence.text)), places };
}

/** Where the page starts a new line inside a sentence. A word broken at a line's end belongs to the line it starts on. */
function lineStartsIn(sentence: Sentence): Set<number> {
  const starts = new Set<number>();
  let line: Box | undefined;
  for (const word of wordSpans(sentence.text)) {
    const start = sentence.start + word.start;
    // A range from the very end of a piece of text also has an empty box there, which may be on the line before.
    const boxes = [...(rangeInBlock(sentence.blockId, { start, end: sentence.start + word.end })?.getClientRects() ?? [])].filter((box) => box.width > 0);
    if (line && boxes[0] && boxes[0].top > (line.top + line.bottom) / 2) starts.add(start);
    line = boxes.at(-1) ?? line;
  }
  return starts;
}

/** As far down as the page scrolls. */
const scrollEnd = (): number => document.documentElement.scrollHeight - window.innerHeight;

/** Whether the reader can see a box. Turning pages, the strip over the bottom of the page hides the text under it. */
function placeOf(box: Box): Place {
  if (inPages()) {
    if (box.bottom <= pageFrame().top) return "above";
    return box.top >= footTop(true) - 0.5 ? "below" : "in";
  }
  const place = placeInView(box, window.innerHeight);
  // The last lines of a book may stand lower than the page likes them, and can go no higher.
  return place === "below" && box.top < window.innerHeight && window.scrollY >= scrollEnd() - 1 ? "in" : place;
}

/**
 * Moves a mark through the book a few words at a time. It runs outside React: a step comes every quarter of a second at
 * the higher speeds, so it paints the page itself and calls `changed` only for what the page draws from its state.
 */
export function createPacer(first: PacerInput, changed: (state: PacerState) => void): PacerEngine {
  let input = first;
  let state = CLOSED;
  // Split into sentences only once the reader starts: every chapter that arrives would otherwise be split for nothing.
  let text: Text | null = null;
  let sentence: Sentence | null = null;
  let steps: PaceStep[] = [];
  let index = 0;
  /** The sentence is read to its end and counted: the mark stays on its last words only until there is a next one. */
  let finished = false;
  /** The speed `steps` were made for. */
  let pace = input.wpm;
  let run: Run | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** When the step the mark is on is over, on the running clock. */
  let due = 0;
  /** A smooth scroll of ours still under way: where it goes, and when it must be over. */
  let glide = { to: 0, until: -Infinity };
  /** When the page last moved by something other than us. */
  let movedAt = -Infinity;

  const book = (): Text => (text ??= textOf(input.blocks));

  function set(patch: Partial<PacerState>): void {
    if ((Object.keys(patch) as (keyof PacerState)[]).every((key) => Object.is(state[key], patch[key]))) return;
    state = { ...state, ...patch };
    changed(state);
  }

  function tell(): void {
    const step = steps[index];
    if (!sentence || !step) return;
    const words = sentence.text.slice(step.start - sentence.start, step.end - sentence.start);
    set({ step: { ...step, text: singleSpaced(words), sentence: singleSpaced(sentence.text) } });
  }

  const beside = (by: 1 | -1): Sentence | undefined => {
    const at = sentence ? sentenceIndex(book().sentences, sentence) : -1;
    return at === -1 ? undefined : book().sentences[at + by];
  };

  const placeIn = (item: Sentence | undefined): BlockPlace[] => {
    const chapterId = item && book().places.get(item.blockId)?.chapterId;
    return item && chapterId ? [{ chapterId, blockId: item.blockId }] : [];
  };

  /** Puts a block's text on the page if it is far enough from the reader to have been left out. */
  function mount(item: Sentence): void {
    const [place] = placeIn(item);
    if (place && !blockElement(item.blockId)) ensureMounted(place.chapterId, place.blockId);
  }

  /** Cuts the sentence into stops at the speed asked for now and the lines as they are now, from `from` on. */
  function cut(from?: number): void {
    if (!sentence) return;
    pace = input.wpm;
    steps = paceSteps(sentence, pace, { from, lineStarts: input.paint ? lineStartsIn(sentence) : undefined });
    index = 0;
    finished = false;
  }

  function enter(next: Sentence): void {
    sentence = next;
    pin("pacer", [next, beside(1)].flatMap(placeIn));
    mount(next);
    cut();
  }

  const boxOf = (item: Sentence | PaceStep | null | undefined): Box | undefined => (item ? rangeInBlock(item.blockId, item)?.getBoundingClientRect() : undefined);

  function paint(): void {
    const step = steps[index];
    setHighlight("dr-pace", input.paint && step ? rangeInBlock(step.blockId, step) : null);
  }

  /**
   * Brings a box into view if it is not comfortably there. While something else moves the page (the reader's finger, a
   * chapter arriving above) a box that can be seen is left alone, or the two would pull the page back and forth.
   */
  function follow(box: Box | undefined, asked: boolean): void {
    if (!box) return;
    const now = performance.now();
    if (!asked && input.paint && now - movedAt < SETTLED_MS && placeOf(box) === "in") return;
    if (inPages()) {
      showOnPage(box);
      return;
    }
    // Judged from where the page will be once a scroll under way arrives, or every step would start that scroll again.
    const from = now < glide.until ? glide.to : window.scrollY;
    const ahead = window.scrollY - from;
    const wanted = scrollTopFor({ top: box.top + ahead, bottom: box.bottom + ahead }, window.innerHeight, from);
    if (wanted === null) return;
    const to = Math.max(0, Math.min(wanted, scrollEnd()));
    if (Math.abs(to - from) < 1) return;
    const behavior = input.paint ? scrollBehavior() : "instant";
    glide = { to, until: behavior === "smooth" ? now + GLIDE_MS : -Infinity };
    window.scrollTo({ top: to, behavior });
  }

  /** Shows the place because the reader asked for it, wherever the page was left. */
  function reveal(item: Sentence | PaceStep | null | undefined): void {
    set({ away: null });
    paint();
    follow(boxOf(item), true);
    tell();
  }

  /** Where the place went when it is out of view and no scroll of ours is bringing it back. In Flash nobody looks at the page. */
  function gone(): PacerState["away"] {
    if (!input.paint || performance.now() < glide.until) return null;
    const box = boxOf(steps[index]);
    const where = box ? placeOf(box) : "in";
    return where === "in" ? null : where;
  }

  /** Gives the step its time, counted from when the one before was due to end and not from when its timer got to run. */
  function wait(from: number): void {
    const ms = steps[index]?.ms ?? 0;
    const now = performance.now();
    // A timer that comes late makes this step shorter, but never by more than half: after a stall (a slow page, a computer
    // that slept) the mark carries on from here, and does not race through words nobody saw.
    due = Math.max(from + ms, now + ms / 2);
    timer = setTimeout(tick, due - now);
  }

  const before = (a: SentenceAt, b: SentenceAt): boolean => {
    if (a.blockId === b.blockId) return a.start < b.start;
    // A place that is no longer on the page went from the top as the reader moved on.
    const order = (at: SentenceAt): number => book().places.get(at.blockId)?.order ?? -1;
    return order(a) < order(b);
  };

  function count(step: PaceStep): void {
    const from = { blockId: step.blockId, start: step.start };
    const to = { blockId: step.blockId, start: step.end };
    if (!run) {
      run = { words: step.words, ms: step.ms, from, to };
      return;
    }
    run.words += step.words;
    run.ms += step.ms;
    const titleOnly = isTitleId(run.from.blockId);
    if (isTitleId(step.blockId) && !titleOnly) return;
    const fresh = titleOnly && !isTitleId(step.blockId);
    if (fresh || before(from, run.from)) run.from = from;
    if (fresh || before(run.to, to)) run.to = to;
  }

  function tick(): void {
    const step = steps[index];
    if (!step) return;
    // The reader took the page elsewhere: what the mark was on was not read.
    if (gone()) return pause();
    count(step);
    const after = steps[index + 1];
    if (!after) {
      finished = true;
      return goOn(due);
    }
    if (pace === input.wpm) index++;
    else cut(after.start);
    paint();
    follow(boxOf(steps[index]), false);
    if (!input.paint) tell();
    wait(due);
  }

  /** Into the next sentence, or into the wait for it at the end of what is loaded. */
  function goOn(from: number): void {
    const next = beside(1);
    if (next) {
      set({ waiting: false });
      enter(next);
      paint();
      follow(boxOf(next), false);
      tell();
      wait(from);
    } else if (input.nextChapter.coming) {
      // Not on the page yet: ask for it (the reader may be far from where it loads by itself).
      set({ waiting: true, ended: false });
      input.nextChapter.open();
    } else {
      set({ ended: true });
      pause();
    }
  }

  function pause(): void {
    clearTimeout(timer);
    if (!state.playing) return;
    tell();
    set({ playing: false, waiting: false, away: gone() });
  }

  /** To a sentence the reader chose, moving on from there if the mark was moving. */
  function goTo(target: Sentence): void {
    clearTimeout(timer);
    set({ waiting: false, ended: false });
    enter(target);
    reveal(target);
    if (state.playing) wait(performance.now());
  }

  function begin(target: Sentence | undefined): void {
    if (!target) return;
    run = null;
    set({ active: true, playing: true });
    goTo(target);
  }

  function close(): void {
    clearTimeout(timer);
    sentence = null;
    steps = [];
    pin("pacer", []);
    setHighlight("dr-pace", null);
    set(CLOSED);
  }

  return {
    update(next) {
      const last = input;
      input = next;
      if (next.blocks !== last.blocks) {
        text = null;
        // The reader opened another part of the book. What was read until then is still there for `stop`.
        if (sentence && sentenceIndex(book().sentences, sentence) === -1) close();
        else if (state.waiting) {
          // Not at once: this runs while React draws, when a chunk of text cannot be mounted.
          clearTimeout(timer);
          timer = setTimeout(() => goOn(performance.now()));
        }
      }
      if (sentence && next.paint !== last.paint) {
        paint();
        tell();
      }
    },
    watch() {
      let settling: ReturnType<typeof setTimeout> | undefined;
      const soon = (): void => {
        clearTimeout(settling);
        settling = setTimeout(settled, SETTLED_MS);
      };
      const settled = (): void => {
        if (performance.now() < glide.until) return soon();
        const away = gone();
        set({ away });
        if (away) pause();
      };
      const onScroll = (): void => {
        if (performance.now() >= glide.until) movedAt = performance.now();
        else if (Math.abs(window.scrollY - glide.to) < 1) glide.until = -Infinity;
        soon();
      };
      // The reader's hand takes over from a scroll of ours.
      const onHand = (): void => {
        glide.until = -Infinity;
      };
      const onVisibility = (): void => {
        if (document.hidden) pause();
      };
      const unsubscribe = subscribeMounts(paint);
      window.addEventListener("scroll", onScroll, { passive: true });
      window.addEventListener("resize", soon);
      window.addEventListener("wheel", onHand, { passive: true });
      window.addEventListener("touchmove", onHand, { passive: true });
      document.addEventListener("visibilitychange", onVisibility);
      return () => {
        clearTimeout(settling);
        unsubscribe();
        window.removeEventListener("scroll", onScroll);
        window.removeEventListener("resize", soon);
        window.removeEventListener("wheel", onHand);
        window.removeEventListener("touchmove", onHand);
        document.removeEventListener("visibilitychange", onVisibility);
      };
    },
    retry: () => input.nextChapter.open(),
    showPlace() {
      if (!sentence) return;
      mount(sentence);
      reveal(steps[index]);
    },
    toggle() {
      if (state.playing) return pause();
      const step = steps[index];
      if (!sentence || !step) return;
      set({ playing: true });
      if (finished) {
        const next = beside(1);
        return next ? goTo(next) : goOn(performance.now());
      }
      mount(sentence);
      // The step the reader stopped on starts again, at the speed and on the lines there are now.
      cut(step.start);
      reveal(steps[index]);
      wait(performance.now());
    },
    pause,
    next() {
      const target = beside(1);
      if (target) goTo(target);
    },
    previous() {
      const target = beside(-1) ?? sentence;
      if (target) goTo(target);
    },
    startAt(blockId, offset = 0) {
      const inBlock = book().sentences.filter((item) => item.blockId === blockId);
      begin(inBlock.find((item) => offset < item.end) ?? inBlock[0]);
    },
    startAtLine(blockId, line) {
      const inBlock = book().sentences.filter((item) => item.blockId === blockId);
      if (inBlock[0]) mount(inBlock[0]);
      // The first sentence that still reaches below the line: the one being read there, not the paragraph's first.
      begin(inBlock.find((item) => (boxOf(item)?.bottom ?? 0) > line) ?? inBlock[0]);
    },
    stop() {
      const read = run;
      run = null;
      close();
      return read;
    },
  };
}

/**
 * Moves the reader through the book at `wpm` words a minute, a few words at a time. `blocks` are all the blocks on the
 * page, in order; it may grow meanwhile, and reading carries on into it.
 */
export function usePacer(blocks: Block[], wpm: number, nextChapter: NextChapter, { paint }: { paint: boolean }): Pacer {
  const [state, setState] = useState(CLOSED);
  const [engine] = useState(() => createPacer({ blocks, wpm, nextChapter, paint }, setState));
  useEffect(() => engine.update({ blocks, wpm, nextChapter, paint }), [engine, blocks, wpm, nextChapter, paint]);
  useEffect(() => (state.active ? engine.watch() : undefined), [engine, state.active]);
  useEffect(() => () => void engine.stop(), [engine]);
  const { retry, showPlace, toggle, pause, next, previous, startAt, startAtLine, stop } = engine;
  return {
    ...state,
    waiting: state.waiting ? (nextChapter.error ? "failed" : "opening") : null,
    retry,
    showPlace,
    toggle,
    pause,
    next,
    previous,
    startAt,
    startAtLine,
    stop,
  };
}
