import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Block } from "../../shared/types.ts";
import { scrollBehavior } from "../motion.ts";
import { inPages, showOnPage } from "./paging.ts";
import { buttonsUnderLine } from "./pause/showPart.ts";
import { canWarm, changeRate, endSpeech, prepareSpeech, restSound, speak, wakeSound, warmSpeech, whenVoiceFree, type Coming } from "./speech.ts";
import { blockAtLine, eyeLine } from "./useReadingPosition.ts";
import { placeInView, scrollTopFor, type Place } from "./sentenceView.ts";
import { rangeInBlock, sentenceIndex, sentencesOf, setHighlight, wordAt, type Sentence, type SentenceAt } from "./textRanges.ts";
import { isTitleId, titleId } from "./listenBlocks.ts";
import { blockElement, ensureMounted, pin, useMountVersion, type BlockPlace } from "./mountRegistry.ts";
import { forSpeech, pauseBetween, type Spoken } from "./voicing.ts";

/** What the page can say about the chapter that follows the last one on it. */
export type NextChapter = {
  /** Another chapter follows the last one on the page. */
  coming: boolean;
  /** Why it could not be opened, if it could not. */
  error: string | null;
  /** Ask for it now: the page only loads it once the reader scrolls near the end. */
  open: () => void;
};

/** Where the voice stops by itself: at the end of the chapter, or once it has read for this many minutes. */
export type StopAt = "chapter" | number;

export type Listen = {
  /** The player is open (playing or paused). */
  active: boolean;
  playing: boolean;
  error: string | null;
  /** The browser took the sound away in the middle of a sentence (a call, another app). Play goes on from there. */
  cut: boolean;
  /** The natural voice keeps the reader waiting for this sentence. */
  late: boolean;
  /** Why the device's voice has taken over from the natural one. Told while it reads its first sentence. */
  instead: string | null;
  /** The voice reached the end of what is loaded and is waiting for the next chapter (or for a retry). */
  waiting: "opening" | "failed" | null;
  /** Try again to open the next chapter. */
  retry: () => void;
  /** The sentence being read is out of the reader's view, above or below it. Null too where saying so would cover the buttons of a chapter's pause. */
  away: Exclude<Place, "in"> | null;
  /** Bring the sentence being read back into view. */
  showSentence: () => void;
  toggle: () => void;
  stop: () => void;
  /** Where the voice will stop by itself, if anywhere. A number is the minutes left. */
  stopAt: StopAt | null;
  /** Null lets it go on. Good for one stop: the voice goes on past it once the reader presses Play. */
  setStopAt: (choice: StopAt | null) => void;
  /** Why the voice has stopped by itself, as it was asked to, until the reader goes on. */
  stopped: StopAt | null;
  /** The sentence the player is on, as a passage of the book to ask about: on a chapter's title, the first sentence under it. */
  sentence: { chapterId: string; blockId: string; quote: string; offset: number } | null;
  /**
   * Holds the voice for something the reader does in between, a question asked aloud. Called in their tap, it stops the
   * voice at once; the place in the book, the time left and the speakers that tap woke stay as they are. The function
   * it gives ends the hold: with `goOn` the voice reads on from the beginning of the sentence it was stopped in, if it
   * was reading then. It does nothing once the reader has used the player or the voice is held for something newer:
   * what they did last wins, and `taken` is told then, so that what was held for stops too.
   */
  hold: (taken?: () => void) => (goOn: boolean) => void;
  next: () => void;
  previous: () => void;
  /** Start reading at the sentence containing `offset` of the given block. */
  startAt: (blockId: string, offset?: number) => void;
  /**
   * Start reading at the sentence of the given block that is at `line` (window y), or the first one under it. If the
   * reader stopped the voice on a sentence that is still in view below the line, it goes on with that one.
   */
  startAtLine: (blockId: string, line: number) => void;
};

/**
 * How much reading after the sentence being read the natural voice makes ahead. Measured on a phone with the server's
 * voice: a sentence took 2 to 4.3 s to arrive while a short one is read in 1 to 2 s, so a long sentence after a few short
 * ones was not ready. Counted in seconds as the reader hears them, so a faster speed has more sentences ready.
 */
const AHEAD = { seconds: 20, atLeast: 3, atMost: 8 };
/**
 * How many of the coming sentences the voice is told of. A server that reads the voice makes them before they are asked
 * for, so only the first few (AHEAD) are fetched here, and a sentence is in hand long before its turn.
 */
const TOLD = 40;
/**
 * How many sentences before the end of what is on the page the next chapter is asked for: then its first sentences are
 * on the page, and made, before the voice reaches them, and it goes into the chapter without a stop.
 */
const NEAR_END = 8;
/**
 * A reader who listens has the voice made ready where Listen would start, before pressing it: once their place has
 * rested this long, the first sentences from there are made, so most taps on Listen start at once.
 */
const REST_MS = 2_000;
const WARMED = 3;
/** What can move the reader's place: scrolling, and in pages a key, a tap, the wheel or a swipe. */
const MOVES = ["scroll", "wheel", "touchmove", "pointerdown", "keydown"] as const;
/**
 * At least this long between two such preparations: a reader who scrolls a little at a time is not one to each line, and
 * three sentences each time stay under what the server makes ahead for one reader in an hour (VOICE_LIMITS, 1200).
 */
const WARM_APART_MS = 10_000;
/** About how many letters the voice reads in a second at the normal speed. */
const LETTERS_PER_SECOND = 15;

/** How many of the sentences from `first` on to make ahead at this speed. */
export function madeAhead(sentences: ReadonlyArray<{ text: string }>, first: number, rate: number): number {
  let seconds = 0;
  let count = 0;
  while (count < AHEAD.atMost && first + count < sentences.length && (count < AHEAD.atLeast || seconds < AHEAD.seconds)) {
    seconds += sentences[first + count]!.text.length / LETTERS_PER_SECOND / rate;
    count++;
  }
  return count;
}

/**
 * Reads the book aloud one sentence at a time, highlighting the sentence and word being spoken.
 * `blocks` are all the blocks on the page, in order; it may grow while reading, and reading carries on into it.
 */
export function useListen(blocks: Block[], rate: number, nextChapter: NextChapter): Listen {
  // Split into sentences only once the voice needs them: every chapter that arrives would otherwise be split, though
  // most readers never press Listen.
  const allSentences = useMemo(() => {
    let list: Sentence[] | null = null;
    return () => (list ??= sentencesOf(blocks));
  }, [blocks]);
  const chapters = useMemo(() => {
    const result = new Map<string, string>();
    let chapterId: string | undefined;
    for (const block of blocks) {
      if (isTitleId(block.id)) chapterId = block.id.slice(titleId("").length);
      if (chapterId) result.set(block.id, chapterId);
    }
    return result;
  }, [blocks]);
  const blockPlace = useCallback((blockId: string): BlockPlace | null => {
    const chapterId = chapters.get(blockId) ?? blockElement(blockId)?.closest<HTMLElement>("[data-chapter]")?.dataset.chapter;
    return chapterId ? { chapterId, blockId } : null;
  }, [chapters]);
  const mountBlock = useCallback((blockId: string) => {
    const place = blockPlace(blockId);
    if (place) ensureMounted(place.chapterId, blockId);
  }, [blockPlace]);
  const [at, setAt] = useState<SentenceAt | null>(null);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Bumped to carry on with the sentence after something else (a word from its card) had the voice.
  const [again, setAgain] = useState(0);
  const [waiting, setWaiting] = useState(false);
  const [away, setAway] = useState<Listen["away"]>(null);
  // Bumped to scroll the sentence into view because the reader asked for it (Play, Next, the back button).
  const [reveal, setReveal] = useState(0);
  const shown = useRef<Range | null>(null);
  // When the player last scrolled the page: a smooth scroll still under way is not the reader leaving.
  const scrolledAt = useRef(-Infinity);
  // The word the voice is on, as a place in the sentence as it is voiced (forSpeech). Play after a pause, or a word said
  // from its card, carry on from there instead of the sentence's beginning: the natural voice in the very same sound, a
  // device voice from the start of that word. The engines' own pause and resume are not used: Chrome on Android has no
  // pause, and its network voices stall after a resume.
  const resume = useRef<{ place: string; offset: number } | null>(null);
  // The silence to leave before the next sentence starts, when reading carries on by itself (see voicing.ts). The voice
  // keeps it (speech.ts), counted from the last sentence's sound and not from when this page was drawn.
  const gap = useRef(0);
  // The speed asked for last. Not a reason to read the sentence again: the voice takes a new one as it goes.
  const speed = useRef(rate);
  const [stopAt, showStopAt] = useState<StopAt | null>(null);
  const [stopped, setStopped] = useState<StopAt | null>(null);
  // Where to stop, the listening time left in milliseconds, and since when it was last counted. Looked at as a sentence
  // ends, never by a timer: a tab in the background has its timers slowed, and a sentence is not cut in its middle.
  const until = useRef<{ choice: StopAt | null; left: number; since: number }>({ choice: null, left: 0, since: 0 });
  // The place of a sentence that has been read to its end though the player is still on it: the voice stopped there, or
  // waits there for the next chapter. Play goes on after it.
  const finished = useRef<string | null>(null);
  /** How many sentences were on the page when the next chapter was last asked for ahead of the voice: once for each. */
  const opened = useRef<number | null>(null);
  // Whether reading goes on by itself into the next chapter, after a silence. Asked for with Play, it comes at once.
  const byItself = useRef(true);
  const [cut, setCut] = useState(false);
  const [late, setLate] = useState(false);
  const [instead, setInstead] = useState<string | null>(null);
  // Whether the device's voice read the last sentence in the natural one's place, so that is told once.
  const byDevice = useRef(false);
  // The sentence the player was closed on. It may be far down the window, well below the line Listen starts at.
  const left = useRef<SentenceAt | null>(null);
  // The hold the voice is in (hold), and whether it was reading when that began. `holding` keeps the speakers awake
  // meanwhile: a phone lets sound start only in a tap, and what comes after the question has none.
  const held = useRef<{ reading: boolean; taken?: () => void } | null>(null);
  const [holding, setHolding] = useState(false);
  /** The reader has used the player: what was held for is no longer what the voice goes on after, and is told so. */
  const letGo = useCallback(() => {
    const was = held.current;
    held.current = null;
    setHolding(false);
    was?.taken?.();
  }, []);
  const setStopAt = useCallback((choice: StopAt | null) => {
    until.current = { choice, left: typeof choice === "number" ? choice * 60_000 : 0, since: performance.now() };
    showStopAt(choice);
    setStopped(null);
  }, []);
  /** Takes the listening since the last count off the time left. */
  const countTime = useCallback(() => {
    const now = performance.now();
    until.current.left -= now - until.current.since;
    until.current.since = now;
  }, []);
  const headings = useMemo(() => new Set(blocks.filter((block) => block.type === "heading").map((block) => block.id)), [blocks]);
  const spoken = useCallback(
    (item: { blockId: string; text?: string; start: number; end?: number }): Spoken => ({
      blockId: item.blockId,
      kind: isTitleId(item.blockId) ? "title" : headings.has(item.blockId) ? "heading" : "text",
      length: (item.end ?? item.start) - item.start,
      text: item.text,
    }),
    [headings],
  );

  const index = useMemo(() => (at ? sentenceIndex(allSentences(), at) : -1), [allSentences, at]);
  const sentence = index === -1 ? null : (allSentences()[index] ?? null);
  // The effects below key on where the sentence is, not on the object: re-renders and appended chapters
  // must not restart the sentence being spoken.
  const place = sentence && `${sentence.blockId}:${sentence.start}`;
  // The sentence's highlight is painted again when chunks come or go; with no sentence there is nothing to repaint.
  const mounts = useMountVersion(place !== null);

  // When a sentence ends, the next one is looked up in the newest list: a chapter may have arrived meanwhile.
  const latest = useRef(allSentences);
  const following = useRef(nextChapter);
  useEffect(() => {
    latest.current = allSentences;
    following.current = nextChapter;
  }, [allSentences, nextChapter]);

  // Reading reached the end of what is loaded: carry on as soon as the next chapter arrives.
  useEffect(() => {
    if (!waiting || !at) return;
    const sentences = allSentences();
    const done = sentenceIndex(sentences, at);
    const ended = sentences[done];
    const after = sentences[done + 1];
    if (!ended || !after) return;
    setWaiting(false);
    gap.current = byItself.current ? pauseBetween(spoken(ended), spoken(after)) : 0;
    setAt({ blockId: after.blockId, start: after.start });
  }, [waiting, allSentences, at, spoken]);

  // The sentence is gone from the page (the reader opened another part of the book): close the player.
  useEffect(() => {
    if (!at || index !== -1) return;
    letGo();
    setAt(null);
    setPlaying(false);
    setWaiting(false);
    setError(null);
    setStopAt(null);
  }, [at, index]);

  /** Shows the sentence. With `onward`, for a page that follows the voice by itself, only by moving on, never back. */
  const scrollTo = useCallback((range: Range, onward = false) => {
    if (sentence) {
      mountBlock(sentence.blockId);
      range = rangeInBlock(sentence.blockId, sentence) ?? range;
    }
    // Turning pages, the voice turns to the page the sentence is on, rather than sliding the text up mid-page.
    if (inPages()) {
      if (showOnPage(range.getBoundingClientRect(), onward)) scrolledAt.current = performance.now();
      return;
    }
    const top = scrollTopFor(range.getBoundingClientRect(), window.innerHeight, window.scrollY, onward);
    if (top === null) return;
    scrolledAt.current = performance.now();
    window.scrollTo({ top, behavior: scrollBehavior() });
  }, [sentence, mountBlock]);

  useEffect(() => {
    if (!sentence) {
      shown.current = null;
      setHighlight("dr-sentence", null);
      return;
    }
    mountBlock(sentence.blockId);
    const range = rangeInBlock(sentence.blockId, sentence);
    setHighlight("dr-sentence", range);
    const before = shown.current;
    shown.current = range;
    // The page follows the voice only while the reader is still with it, and only onward. One who scrolled away to read
    // ahead or look at a note is left where they are: the player offers a way back instead.
    const withReader =
      !before ||
      placeInView(before.getBoundingClientRect(), window.innerHeight) === "in" ||
      performance.now() - scrolledAt.current < 1500;
    if (range && withReader) scrollTo(range, before !== null);
    return () => setHighlight("dr-sentence", null);
  }, [place, mounts]);

  // Asked for by the reader: show the sentence wherever the page is. Declared after the effect above, which
  // has set `shown` by the time a request for a new sentence runs.
  useEffect(() => {
    if (!reveal || !sentence) return;
    mountBlock(sentence.blockId);
    const range = rangeInBlock(sentence.blockId, sentence);
    if (range) {
      shown.current = range;
      scrollTo(range);
    }
  }, [reveal]);

  useEffect(() => {
    const places = sentence ? [sentence, allSentences()[index + 1]].flatMap((item) => {
      const place = item && blockPlace(item.blockId);
      return place ? [place] : [];
    }) : [];
    pin("listen", places);
    return () => pin("listen", []);
  }, [place, allSentences, blockPlace]);

  // Tell the reader when the sentence is out of view, but not where that line would lie over the buttons of a chapter's
  // pause. Waits for scrolling to settle, so the page following the voice does not make the answer flicker.
  useEffect(() => {
    if (!sentence) {
      setAway(null);
      return;
    }
    let timer: number | undefined;
    const measure = () => {
      const range = shown.current;
      const where = range ? placeInView(range.getBoundingClientRect(), window.innerHeight) : "in";
      setAway(where === "in" || buttonsUnderLine() ? null : where);
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 150);
    };
    soon();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);
    // A part of the pause that opens or shuts hands the keyboard on, and its box grows with what is typed.
    window.addEventListener("focusin", soon);
    window.addEventListener("input", soon);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
      window.removeEventListener("focusin", soon);
      window.removeEventListener("input", soon);
    };
  }, [place]);

  /** The sentence after this one, if it is on the page yet. */
  const sentenceAfter = useCallback((ended: Sentence): Sentence | undefined => {
    const list = latest.current();
    const done = sentenceIndex(list, ended);
    return done === -1 ? undefined : list[done + 1];
  }, []);

  /** On to the sentence after `ended`, or to the next chapter once it is on the page. False at the end of the book. */
  const goOn = useCallback((ended: Sentence, silence: boolean): boolean => {
    const after = sentenceAfter(ended);
    if (after) {
      gap.current = silence ? pauseBetween(spoken(ended), spoken(after)) : 0;
      setAt({ blockId: after.blockId, start: after.start });
      return true;
    }
    if (!following.current.coming) return false;
    // The next chapter is not on the page yet: ask for it (the reader may be far from where it loads by itself) and
    // carry on when it arrives.
    finished.current = `${ended.blockId}:${ended.start}`;
    byItself.current = silence;
    setWaiting(true);
    following.current.open();
    return true;
  }, [spoken, sentenceAfter]);

  /** Whether the reader asked the voice to stop now that it has read `ended`. The end of the book is a stop anyway. */
  const stopsAfter = useCallback((ended: Sentence): boolean => {
    const { choice, left } = until.current;
    if (choice === null) return false;
    const after = sentenceAfter(ended);
    if (!after && !following.current.coming) return false;
    if (choice !== "chapter") return left <= 0;
    // Every chapter's title is read before its text (listenBlocks), and a title may be more than one sentence.
    return !after || (isTitleId(after.blockId) && after.blockId !== ended.blockId);
  }, [sentenceAfter]);

  useEffect(() => {
    if (finished.current !== place) finished.current = null;
    if (!playing || !sentence || !place || finished.current) return;
    setWaiting(false);
    until.current.since = performance.now();
    setCut(false);
    setLate(false);
    setInstead(null);
    let silent = false;
    const told = byDevice.current;
    byDevice.current = false;
    const from = resume.current?.place === place ? resume.current.offset : 0;
    const voiced = forSpeech(sentence.text);
    // A pause during the silence starts this sentence at once when the reader presses Play again.
    const silence = gap.current;
    gap.current = 0;
    let unwait = () => {};
    const cancel = speak(voiced.text, {
      rate: speed.current,
      silence,
      from,
      onWord: (offset) => {
        const word = wordAt(sentence.text, voiced.original(offset));
        if (word) resume.current = { place, offset };
        const span = word && { start: sentence.start + word.start, end: sentence.start + word.end };
        setHighlight("dr-spoken", span ? rangeInBlock(sentence.blockId, span) : null);
      },
      onEnd: () => {
        resume.current = null;
        countTime();
        const { choice, left } = until.current;
        if (stopsAfter(sentence)) {
          finished.current = place;
          setPlaying(false);
          setStopAt(null);
          setStopped(choice);
        } else if (!goOn(sentence, true)) {
          setPlaying(false);
          setStopAt(null);
        } else if (typeof choice === "number") {
          showStopAt(Math.ceil(left / 60_000));
        }
      },
      // Something else took the voice (a word said from its card): carry on with this sentence once it is done.
      onInterrupted: () => {
        unwait = whenVoiceFree(() => setAgain((count) => count + 1));
      },
      // The sentence waits in the speakers, and a call is not listening: it takes nothing off the time left.
      onCut: (gone) => {
        if (gone) countTime();
        else until.current.since = performance.now();
        silent = gone;
        setCut(gone);
      },
      onLate: setLate,
      onInstead: (why) => {
        byDevice.current = true;
        if (!told) setInstead(why);
      },
      onError: (message) => {
        setPlaying(false);
        setError(message);
      },
    });
    // The natural voice takes a moment to make a sentence, so the next few are made while this one is read.
    const sentences = latest.current();
    const next = sentenceIndex(sentences, sentence) + 1;
    const coming: Coming[] = [];
    let before = sentence;
    for (const item of next === 0 ? [] : sentences.slice(next, next + TOLD)) {
      coming.push({ text: forSpeech(item.text).text, silence: pauseBetween(spoken(before), spoken(item)) });
      before = item;
    }
    prepareSpeech(coming, next === 0 ? 0 : madeAhead(sentences, next, speed.current));
    const stopsHere = until.current.choice === "chapter";
    if (next > 0 && sentences.length - next <= NEAR_END && !stopsHere && following.current.coming && !following.current.error && opened.current !== sentences.length) {
      opened.current = sentences.length;
      following.current.open();
    }
    return () => {
      if (!silent) countTime();
      unwait();
      cancel();
      setHighlight("dr-spoken", null);
    };
  }, [playing, place, again]);

  // Nothing is read or awaited: the speakers may rest. Leaving the book takes back the sentences named to the voice.
  useEffect(() => {
    if (!playing && !holding) restSound();
  }, [playing, holding]);
  useEffect(() => endSpeech, []);

  // A new speed is heard in the middle of the word. Only a device voice has to say its sentence again from that word.
  useEffect(() => {
    if (speed.current === rate) return;
    speed.current = rate;
    if (!changeRate(rate) && playing) setAgain((count) => count + 1);
  }, [rate, playing]);

  const move = useCallback(
    (step: number) => {
      letGo();
      resume.current = null;
      setAt((current) => {
        const sentences = allSentences();
        const from = current ? sentenceIndex(sentences, current) : -1;
        if (from === -1) return current;
        const target = sentences[Math.min(Math.max(from + step, 0), sentences.length - 1)];
        return target ? { blockId: target.blockId, start: target.start } : current;
      });
      setStopped(null);
      // The reader asked for it from the player: show where the voice is, wherever the page was left.
      setReveal((count) => count + 1);
    },
    [allSentences],
  );

  const begin = useCallback((target: SentenceAt | undefined) => {
    if (!target) return;
    letGo();
    left.current = null;
    resume.current = null;
    finished.current = null;
    setError(null);
    setStopped(null);
    // In the reader's tap: a phone allows sound only then, and the first sentence may be seconds away.
    wakeSound();
    setAt({ blockId: target.blockId, start: target.start });
    // Asked for by the reader, who may have the player open and be far from the sentence it was on.
    setReveal((count) => count + 1);
    setPlaying(true);
  }, []);

  const startAt = useCallback(
    (blockId: string, offset = 0) => {
      const sentences = allSentences();
      begin(sentences.find((s) => s.blockId === blockId && offset < s.end) ?? sentences.find((s) => s.blockId === blockId));
    },
    [allSentences, begin],
  );

  /** The sentence the voice starts at when asked to read from `line` in a block: startAtLine, and what is made ready for it. */
  const sentenceAtLine = useCallback(
    (blockId: string, line: number): Sentence | undefined => {
      const stoppedOn = left.current && allSentences()[sentenceIndex(allSentences(), left.current)];
      const box = stoppedOn && rangeInBlock(stoppedOn.blockId, stoppedOn)?.getBoundingClientRect();
      if (stoppedOn && box && box.bottom > line && placeInView(box, window.innerHeight) === "in") return stoppedOn;
      mountBlock(blockId);
      const inBlock = allSentences().filter((s) => s.blockId === blockId);
      // The first sentence that still reaches below the line: the one being read there, not the paragraph's first.
      const reaching = inBlock.find((s) => (rangeInBlock(blockId, s)?.getBoundingClientRect().bottom ?? 0) > line);
      return reaching ?? inBlock[0];
    },
    [allSentences, mountBlock],
  );

  const startAtLine = useCallback((blockId: string, line: number) => begin(sentenceAtLine(blockId, line)), [begin, sentenceAtLine]);

  // The voice is made ready where the Listen button would start, each time the reader's place has moved and rested.
  // Never while the player is open (reading or paused), in a tab nobody sees, without a connection, or for a reader
  // who does not listen (canWarm).
  const warmedAt = useRef<{ place: string | null; when: number }>({ place: null, when: -Infinity });
  const open = sentence !== null;
  useEffect(() => {
    if (playing || open) return;
    let timer: number | undefined;
    const rested = (): void => {
      timer = undefined;
      if (document.visibilityState === "hidden" || navigator.onLine === false || !canWarm()) return;
      const wait = warmedAt.current.when + WARM_APART_MS - performance.now();
      if (wait > 0) {
        timer = window.setTimeout(rested, wait);
        return;
      }
      // As the Listen button does (ReaderPage.tsx listenFromView): the block at the reader's eye line, or the last text.
      const block = blockAtLine(blocks) ?? blocks.at(-1);
      const first = block && sentenceAtLine(block.id, eyeLine());
      if (!first) return;
      const place = `${first.blockId}:${first.start}`;
      if (place === warmedAt.current.place) return;
      const sentences = allSentences();
      const from = sentenceIndex(sentences, first);
      const texts = sentences.slice(from, from + WARMED).map((item) => forSpeech(item.text).text);
      if (warmSpeech(texts, speed.current)) warmedAt.current = { place, when: performance.now() };
    };
    const moved = (): void => {
      window.clearTimeout(timer);
      timer = window.setTimeout(rested, REST_MS);
    };
    moved();
    for (const move of MOVES) window.addEventListener(move, moved, { passive: true, capture: true });
    window.addEventListener("online", moved);
    document.addEventListener("visibilitychange", moved);
    return () => {
      window.clearTimeout(timer);
      for (const move of MOVES) window.removeEventListener(move, moved, { capture: true });
      window.removeEventListener("online", moved);
      document.removeEventListener("visibilitychange", moved);
    };
  }, [playing, open, blocks, allSentences, sentenceAtLine]);

  const toggle = useCallback(() => {
    if (playing && cut) {
      // Its sound is still in the speakers. Once they run again the voice goes on and the note goes (onCut).
      setReveal((count) => count + 1);
      wakeSound();
      return;
    }
    letGo();
    setError(null);
    setWaiting(false);
    setStopped(null);
    if (!playing) {
      // Pressing Play brings the sentence about to be read into view, so the page and the voice agree.
      setReveal((count) => count + 1);
      wakeSound();
      if (sentence && finished.current === place && !goOn(sentence, false)) finished.current = null;
    }
    setPlaying(!playing);
  }, [playing, cut, place, sentence, goOn]);

  const hold = useCallback((taken?: () => void): ((goOn: boolean) => void) => {
    // A second question before the first was answered: the voice goes on after the newest one.
    const was = held.current;
    const mine = { reading: playing || was?.reading === true, taken };
    held.current = mine;
    was?.taken?.();
    // In the reader's tap, as Play is: whatever is said next starts without one.
    wakeSound();
    // From the sentence's beginning afterwards, not from the word it was stopped at. Its time is counted up to here as
    // the voice is cut (the effect that reads), and from the moment it reads again.
    resume.current = null;
    setHolding(true);
    setPlaying(false);
    return (goOn) => {
      if (held.current !== mine) return;
      held.current = null;
      setHolding(false);
      if (goOn && mine.reading) setPlaying(true);
    };
  }, [playing]);

  const stop = useCallback(() => {
    letGo();
    pin("listen", []);
    // One that was read to its end is not read again.
    left.current = sentence && ((finished.current === place && sentenceAfter(sentence)) || sentence);
    resume.current = null;
    byDevice.current = false;
    endSpeech();
    setPlaying(false);
    setWaiting(false);
    setAt(null);
    setStopAt(null);
  }, [sentence, place, sentenceAfter, letGo]);

  // A chapter's title is read aloud but is no block of the book (listenBlocks.ts): a question there is about the
  // first sentence under it.
  const asked = useMemo(() => {
    const about = sentence && isTitleId(sentence.blockId) ? allSentences().slice(index + 1).find((one) => !isTitleId(one.blockId)) : sentence;
    const chapterId = about && blockPlace(about.blockId)?.chapterId;
    return about && chapterId ? { chapterId, blockId: about.blockId, quote: about.text, offset: about.start } : null;
  }, [place, allSentences, blockPlace]);

  const forward = useCallback(() => move(1), [move]);
  const previous = useCallback(() => move(-1), [move]);
  const retry = useCallback(() => following.current.open(), []);
  const showSentence = useCallback(() => setReveal((count) => count + 1), []);

  return {
    active: sentence !== null,
    playing: playing && !cut,
    error,
    cut: playing && cut,
    late: playing && late && !cut,
    instead: playing ? instead : null,
    waiting: waiting ? (nextChapter.error ? "failed" : "opening") : null,
    retry,
    away,
    showSentence,
    toggle,
    stop,
    stopAt,
    setStopAt,
    stopped,
    sentence: asked,
    hold,
    next: forward,
    previous,
    startAt,
    startAtLine,
  };
}
