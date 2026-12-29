import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Block } from "../../shared/types.ts";
import { scrollBehavior } from "../motion.ts";
import { inPages, showOnPage } from "./paging.ts";
import { changeRate, prepareSpeech, speak, wakeSound, whenVoiceFree, type Coming } from "./speech.ts";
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
  /** The sentence being read is out of the reader's view, above or below it. */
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
  // Whether reading goes on by itself into the next chapter, after a silence. Asked for with Play, it comes at once.
  const byItself = useRef(true);
  const [cut, setCut] = useState(false);
  const [late, setLate] = useState(false);
  const [instead, setInstead] = useState<string | null>(null);
  // Whether the device's voice read the last sentence in the natural one's place, so that is told once.
  const byDevice = useRef(false);
  // The sentence the player was closed on. It may be far down the window, well below the line Listen starts at.
  const left = useRef<SentenceAt | null>(null);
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

  // Tell the reader when the sentence is out of view. Waits for scrolling to settle, so the page following
  // the voice does not make the answer flicker.
  useEffect(() => {
    if (!sentence) {
      setAway(null);
      return;
    }
    let timer: number | undefined;
    const measure = () => {
      const range = shown.current;
      const where = range ? placeInView(range.getBoundingClientRect(), window.innerHeight) : "in";
      setAway(where === "in" ? null : where);
    };
    const soon = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(measure, 150);
    };
    soon();
    window.addEventListener("scroll", soon, { passive: true });
    window.addEventListener("resize", soon);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("scroll", soon);
      window.removeEventListener("resize", soon);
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
    for (const item of next === 0 ? [] : sentences.slice(next, next + madeAhead(sentences, next, speed.current))) {
      coming.push({ text: forSpeech(item.text).text, silence: pauseBetween(spoken(before), spoken(item)) });
      before = item;
    }
    prepareSpeech(coming);
    return () => {
      if (!silent) countTime();
      unwait();
      cancel();
      setHighlight("dr-spoken", null);
    };
  }, [playing, place, again]);

  // A new speed is heard in the middle of the word. Only a device voice has to say its sentence again from that word.
  useEffect(() => {
    if (speed.current === rate) return;
    speed.current = rate;
    if (!changeRate(rate) && playing) setAgain((count) => count + 1);
  }, [rate, playing]);

  const move = useCallback(
    (step: number) => {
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
    left.current = null;
    resume.current = null;
    finished.current = null;
    setError(null);
    setStopped(null);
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

  const startAtLine = useCallback(
    (blockId: string, line: number) => {
      const stoppedOn = left.current && allSentences()[sentenceIndex(allSentences(), left.current)];
      const box = stoppedOn && rangeInBlock(stoppedOn.blockId, stoppedOn)?.getBoundingClientRect();
      if (box && box.bottom > line && placeInView(box, window.innerHeight) === "in") {
        begin(stoppedOn);
        return;
      }
      mountBlock(blockId);
      const inBlock = allSentences().filter((s) => s.blockId === blockId);
      // The first sentence that still reaches below the line: the one being read there, not the paragraph's first.
      const reaching = inBlock.find((s) => (rangeInBlock(blockId, s)?.getBoundingClientRect().bottom ?? 0) > line);
      begin(reaching ?? inBlock[0]);
    },
    [allSentences, begin, mountBlock],
  );

  const toggle = useCallback(() => {
    if (playing && cut) {
      // Its sound is still in the speakers. Once they run again the voice goes on and the note goes (onCut).
      setReveal((count) => count + 1);
      wakeSound();
      return;
    }
    setError(null);
    setWaiting(false);
    setStopped(null);
    if (!playing) {
      // Pressing Play brings the sentence about to be read into view, so the page and the voice agree.
      setReveal((count) => count + 1);
      if (sentence && finished.current === place && !goOn(sentence, false)) finished.current = null;
    }
    setPlaying(!playing);
  }, [playing, cut, place, sentence, goOn]);

  const stop = useCallback(() => {
    pin("listen", []);
    // One that was read to its end is not read again.
    left.current = sentence && ((finished.current === place && sentenceAfter(sentence)) || sentence);
    resume.current = null;
    byDevice.current = false;
    setPlaying(false);
    setWaiting(false);
    setAt(null);
    setStopAt(null);
  }, [sentence, place, sentenceAfter]);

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
    next: forward,
    previous,
    startAt,
    startAtLine,
  };
}
