// Read-aloud through the browser's built-in voices (works offline, no keys), or through the natural voice (natural.ts)
// when the reader chose it and it is ready.
import { enableNatural, naturalAnswers, naturalAway, naturalComes, naturalReady, naturalWarms, prepare, steadyIn, synthesize, warm } from "./natural.ts";
import { quiet, read, readNext, restSound, setSpeed, wakeSound as wakeSpeakers } from "./naturalPlayer.ts";
import { pickVoice } from "./voicing.ts";

export { restSound };

let cachedVoice: SpeechSynthesisVoice | null = null;

/** The best English voice on this computer (see pickVoice), looked up once. */
function englishVoice(): SpeechSynthesisVoice | null {
  cachedVoice ??= pickVoice(speechSynthesis.getVoices());
  return cachedVoice;
}

export const canSpeak = typeof window !== "undefined" && "speechSynthesis" in window;

if (canSpeak) {
  // Voices load asynchronously in Chrome; forget the pick when the list changes.
  speechSynthesis.addEventListener("voiceschanged", () => {
    cachedVoice = null;
  });
}

// The voice belongs to the newest utterance: speaking again takes it over from whatever was being said.
let owner: object | null = null;
const freeWaiters = new Set<() => void>();

function release(token: object) {
  if (owner !== token) return;
  owner = null;
  const waiting = [...freeWaiters];
  freeWaiters.clear();
  for (const callback of waiting) callback();
}

/** Calls `callback` once nothing is being spoken (at once if nothing is). Returns a function that withdraws the request. */
export function whenVoiceFree(callback: () => void): () => void {
  if (!owner) {
    callback();
    return () => {};
  }
  freeWaiters.add(callback);
  return () => void freeWaiters.delete(callback);
}

// Whether the reader chose the natural voice. It is used only while it is also ready: until then the device voice reads.
let wantNatural = false;

export function setNaturalVoiceWanted(wanted: boolean): void {
  wantNatural = wanted;
}

// The natural voice's audio is not the speech engine's, so it has to be stopped by hand when something else takes the voice.
let naturalCurrent: { token: object; stop: () => void; interrupted: () => void } | null = null;

function interruptNatural() {
  const current = naturalCurrent;
  naturalCurrent = null;
  current?.stop();
  current?.interrupted();
}

export type SpeakOptions = {
  rate?: number;
  /**
   * Silence to leave after the sentence before, in milliseconds at the normal speed (pauseBetween). None when the reader
   * chose this one, from Play or Next, instead of the voice going on to it by itself.
   */
  silence?: number;
  /** The place in `text` to begin at: the word the reader stopped at. */
  from?: number;
  /** `device` speaks with the built-in voice even when the natural one is chosen: a single word should not wait for it. */
  engine?: "device";
  lang?: string;
  /** Called as each word starts, with its position inside `text`. */
  onWord?: (start: number, length: number) => void;
  onEnd?: () => void;
  /** Another utterance (a word pronounced from its card, say) took the voice: wait with `whenVoiceFree`, then speak again. */
  onInterrupted?: () => void;
  /** The browser took the natural voice's sound away (a call, another app), or gave it back. It goes on at `wakeSound`. */
  onCut?: (cut: boolean) => void;
  /** The natural voice keeps the reader waiting for this sentence, or it has come, or the device's voice reads it. */
  onLate?: (late: boolean) => void;
  /** The device's voice reads this, though the natural one was chosen: `why` is what went wrong, as a sentence. */
  onInstead?: (why: string) => void;
  onError?: (message: string) => void;
};

/** About what a device voice leaves round an utterance by itself: 65 ms in its sound, and the time it takes to begin. */
const DEVICE_SILENCE_MS = 150;
/** How long a device voice may take to begin. A device with no voice for it, or with a stuck one, never says so itself. */
const DEVICE_START_MS = 8_000;
/**
 * How long a device voice may be quiet once it has begun, and what each character and each digit it has to say meanwhile
 * adds. Measured at the slowest speed: half a second between plain words, 7.9 s over a web address, and 0.8 s a digit in
 * "777,777,777,777,777". Generous on purpose: an alarm that comes late costs seconds, while a false one stops the book
 * at the same number at every Play.
 */
const DEVICE_QUIET_MS = 5_000;
const DEVICE_CHARACTER_MS = 300;
const DEVICE_DIGIT_MS = 1_500;
/** The longest a device voice may be quiet while it says `coming`. */
const quietOver = (coming: string): number =>
  DEVICE_QUIET_MS + coming.length * DEVICE_CHARACTER_MS + (coming.match(/\p{N}/gu)?.length ?? 0) * DEVICE_DIGIT_MS;
/** The page's clock this late means the page was asleep: what the engine said meanwhile has yet to reach it. */
const ASLEEP_MS = 2_000;

// The device voice's sentence being read or waited for: it cannot change its speed in the middle.
let deviceSentence: object | null = null;

/**
 * Reads at a new speed from here on. False when the voice cannot do that in the middle of a sentence (the one built into
 * the device): the sentence has to be spoken again from the word it is on.
 */
export function changeRate(rate: number): boolean {
  setSpeed(rate);
  return owner === null || owner !== deviceSentence;
}

/** A sentence about to be read, and the silence before it in milliseconds at the normal speed. */
export type Coming = { text: string; silence: number };

// The sentences to make once the natural voice has loaded: the newest ones asked for while it was loading.
let coming: { texts: string[]; fetch: number; pauses: number[] } | null = null;

/**
 * Starts the natural voice's speakers and keeps them awake, in the reader's tap: a phone allows sound only then. Nothing
 * for a reader with the device's voice, which has no speakers of its own to wake.
 */
export function wakeSound(): void {
  if (wantNatural) wakeSpeakers();
}

/** Whether the voice is made ready before Listen is pressed: the natural one, for a reader who has listened here, with nothing being said. */
export const canWarm = (): boolean => wantNatural && owner === null && naturalWarms();

/**
 * Has the natural voice ready for `texts`, the sentences Listen would start with, at the speed the reader listens at,
 * so that pressing Listen starts at once. False when nothing was asked of it.
 */
export function warmSpeech(texts: string[], rate: number): boolean {
  if (!canWarm()) return false;
  setSpeed(rate);
  warm(texts);
  return true;
}

/** Reading has stopped for good: the sentences named are no longer made, and the speakers may rest. */
export function endSpeech(): void {
  coming = null;
  if (wantNatural) void prepare([]);
  restSound();
}

/**
 * Gets the voice ready for the sentences about to be read, in their order, so each starts when it should. The first
 * `fetch` of them are made or fetched here; a server that reads the voice is told all of them (natural.ts).
 */
export function prepareSpeech(sentences: Coming[], fetch = sentences.length): void {
  const first = sentences[0];
  if (!wantNatural || !first) return;
  const texts = sentences.map((sentence) => sentence.text);
  const pauses = sentences.map((sentence) => sentence.silence / 1000);
  if (naturalReady()) {
    const clip = prepare(texts, fetch, pauses);
    // Its place after the sentence being read is on the audio clock, not left to the page to keep.
    if (naturalCurrent) readNext({ text: first.text, silence: first.silence / 1000 }, clip);
    return;
  }
  // Still loading, with the device voice reading meanwhile: the sentences are made the moment the voice is ready, so
  // the natural voice takes over at the next sentence without a silence while its first one is made.
  const waiting = coming !== null;
  coming = { texts, fetch, pauses };
  if (waiting) return;
  void enableNatural().then(() => {
    const next = coming;
    coming = null;
    // Also for a voice whose server is left alone for a moment: it asks for these again by itself (natural.ts).
    if (next && wantNatural) void prepare(next.texts, next.fetch, next.pauses);
  });
}

/** Says why the device's voice stands in for the natural one, when something went wrong with that. */
function tellInstead(options: SpeakOptions): void {
  const why = naturalAway();
  if (why && canSpeak) options.onInstead?.(why);
}

/**
 * `text` in the natural voice. `alone`: the device's voice could not read it, so there is no voice to read it instead,
 * and the reader is told when this one cannot either.
 */
function speakNatural(text: string, options: SpeakOptions, alone = false): () => void {
  const token = {};
  const rate = options.rate ?? 1;
  let stopped = false;
  // The device voice reading this sentence instead, when the natural voice could not make it.
  let instead: (() => void) | null = null;
  const holds = () => !stopped && owner === token;
  owner = token;
  // Whatever the device voice was saying is replaced, and its reader told so by its own events. Only then: a cancel
  // stops what any other tab is saying too, of this site or another (Chrome on a Mac, 31 Dec 2026), so a second
  // DeepRead tab reading in the natural voice would cut the device's voice off in this one at every sentence.
  if (canSpeak && deviceSaying) {
    deviceSaying = false;
    speechSynthesis.cancel();
  }
  const stop = read(
    { text, silence: (options.silence ?? 0) / 1000, from: options.from ?? 0 },
    () => synthesize(text),
    {
      onWord: (start, length) => {
        if (holds()) options.onWord?.(start, length);
      },
      onEnd: () => {
        if (!holds()) return;
        naturalCurrent = null;
        release(token);
        options.onEnd?.();
      },
      onCut: (cut) => {
        if (holds()) options.onCut?.(cut);
      },
      onLate: (late) => {
        if (holds()) options.onLate?.(late);
      },
      hold: () => steadyIn(text),
      onFail: (silence) => {
        if (!holds()) return;
        // The natural voice could not make the sentence (its server is busy or unreachable, or its worker stopped): the
        // device voice reads it, so reading carries on instead of stopping. The reader's events go to that utterance.
        naturalCurrent = null;
        options.onLate?.(false);
        if (alone) {
          release(token);
          options.onError?.(NO_VOICE);
          return;
        }
        tellInstead(options);
        instead = speakDevice(text, { ...options, silence: silence * 1000 * rate });
      },
    },
  );
  naturalCurrent = {
    token,
    stop,
    interrupted: () => {
      if (!stopped) options.onInterrupted?.();
    },
  };
  return () => {
    if (stopped) return;
    stopped = true;
    if (instead) instead();
    else stop();
    if (naturalCurrent?.token === token) naturalCurrent = null;
    if (owner === token) release(token);
  };
}

/** Speak `text`, replacing anything already being spoken. Returns a function that stops it. */
export function speak(text: string, options: SpeakOptions = {}): () => void {
  interruptNatural();
  // Whichever voice reads this sentence: the natural one may be loading, and makes the next ones at the speed set here.
  if (options.engine !== "device") setSpeed(options.rate ?? 1);
  if (wantNatural && options.engine !== "device") {
    // After a sentence that did not come, a voice going on by itself does not wait for the next: the device's voice reads
    // on while it is made ahead (prepareSpeech). A reader who pressed Play waits for the voice they chose.
    const goesOn = canSpeak && (options.silence ?? 0) > 0;
    if (naturalReady() && (!goesOn || naturalAnswers())) return speakNatural(text, options);
    // Reading aloud is what asks for the natural voice: it starts now, and the device voice reads until it is ready.
    void enableNatural();
    tellInstead(options);
  }
  return speakDevice(text, options);
}

/** What a browser calls an utterance that was taken away, by itself or by a page in another tab: not its voice failing. */
const TAKEN = new Set(["canceled", "interrupted"]);
/** How often in a row a sentence is said again after it was taken away with no new word reached, before that counts as the voice failing. */
const TAKEN_MAX = 2;
/** Whether an utterance of this page may be with the browser's speech engine: only then is there one to cancel. */
let deviceSaying = false;
/** How long the natural voice is waited for when no voice of the device can read: longer than its longest pause (natural.ts). */
const NATURAL_WAIT_MS = 40_000;
const NO_DEVICE_VOICE = "This device's voice could not read this. Press Play to try again.";
const NO_VOICE = "The natural voice cannot be reached, and this device's voice could not read. Press Play to try again.";

/** The best English voice that is on the device itself, other than the one that `failed`. */
function anotherVoice(failed: SpeechSynthesisVoice | null): SpeechSynthesisVoice | null {
  return pickVoice(speechSynthesis.getVoices().filter((voice) => voice.localService && (voice.name !== failed?.name || voice.lang !== failed.lang)));
}

/**
 * `text` in the voice built into this device, replacing anything already being spoken. Returns a function that stops it.
 * A voice that fails is no reason to stop reading: a sentence the browser took away is said again, after a failure
 * another English voice of the device says it once more, and then the natural voice is waited for where it can still
 * come. The reader is told only when nothing can read, and Play then tries the same sentence again.
 */
function speakDevice(text: string, options: SpeakOptions): () => void {
  if (!canSpeak) {
    options.onError?.(naturalAway() ?? "This browser cannot read aloud.");
    return () => {};
  }
  const token = {};
  const rate = options.rate ?? 1;
  let stopped = false;
  /** Where in `text` the voice is: the word it last began. A voice that takes over goes on from there. */
  let reached = options.from ?? 0;
  let voice = options.lang ? null : englishVoice();
  /** The utterance being said. One that was given up, or replaced by another voice, has nothing more to say here. */
  let saying: SpeechSynthesisUtterance | null = null;
  let taken = 0;
  let takenAt = -1;
  let second = false;
  /** The natural voice reading the sentence, after no voice of the device could. */
  let instead: (() => void) | null = null;
  let asking: ReturnType<typeof setTimeout> | undefined;
  let quietFor: ReturnType<typeof setTimeout> | undefined;
  /** An engine never says that it is stuck: it has `ms` for its next sign of life, or its voice has failed with this `trouble`. */
  const expectSign = (ms: number, trouble: string) => {
    clearTimeout(quietFor);
    const due = Date.now() + ms;
    quietFor = setTimeout(() => {
      if (stopped || owner !== token) return;
      if (Date.now() - due > ASLEEP_MS) {
        expectSign(ms, trouble);
        return;
      }
      saying = null;
      speechSynthesis.cancel();
      failed("no sign of life", trouble);
    }, ms);
  };
  /** It is reading: the next sign is due once `coming` is said. */
  const reading = (coming: string) => {
    if (!stopped && owner === token) expectSign(quietOver(coming), "The voice stopped. Press Play to go on.");
  };
  const giveUp = (message: string) => {
    stopped = true;
    release(token);
    options.onError?.(message);
  };
  /** The natural voice reads the sentence once it can, with "Getting the voice ready" until then. */
  const awaitNatural = () => {
    const until = Date.now() + NATURAL_WAIT_MS;
    let told = false;
    const heard = () => {
      if (told) options.onLate?.(false);
      told = false;
    };
    const ask = () => {
      asking = undefined;
      if (stopped || owner !== token) return;
      if (naturalReady()) {
        instead = speakNatural(
          text,
          {
            ...options,
            from: reached,
            silence: 0,
            onWord: (start, length) => (heard(), options.onWord?.(start, length)),
            onEnd: () => (heard(), options.onEnd?.()),
            onError: (message) => (heard(), options.onError?.(message)),
          },
          true,
        );
        return;
      }
      if (!naturalComes() || Date.now() > until) {
        heard();
        giveUp(NO_VOICE);
        return;
      }
      if (!told) options.onLate?.(true);
      told = true;
      asking = setTimeout(ask, 500);
    };
    ask();
  };
  /** The voice did not say the sentence to its end. `code` is the browser's word for it, kept for the console. */
  const failed = (code: string, trouble: string = NO_DEVICE_VOICE) => {
    clearTimeout(quietFor);
    console.warn(`DeepRead: the device's voice ${voice?.name ?? "(the default one)"} stopped reading: ${code}`);
    if (TAKEN.has(code)) {
      // As often as it happens while the voice gets further: another tab may take it at each of its own sentences.
      if (reached !== takenAt) taken = 0;
      takenAt = reached;
      if (taken++ < TAKEN_MAX) {
        say();
        return;
      }
    }
    const other = second || options.lang ? null : anotherVoice(voice);
    if (other) {
      second = true;
      voice = other;
      say();
      return;
    }
    if (wantNatural && options.engine !== "device" && naturalComes()) awaitNatural();
    else giveUp(trouble);
  };
  const say = () => {
    const begin = reached;
    const said = text.slice(begin);
    let words = 0;
    const utterance = new SpeechSynthesisUtterance(said);
    saying = utterance;
    utterance.rate = rate;
    if (options.lang) {
      utterance.lang = options.lang;
    } else {
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? "en-US";
    }
    utterance.onstart = () => {
      if (saying === utterance) reading(said);
    };
    utterance.onboundary = (event) => {
      if (saying !== utterance) return;
      if (event.name === "word") {
        words++;
        reached = begin + event.charIndex;
      }
      // Some engines tell only the first word: until the second, the next sign may be the end of the sentence.
      const rest = said.slice(event.charIndex);
      reading(words > 1 ? (/^\S+/.exec(rest)?.[0] ?? "") : rest);
      if (!stopped && owner === token && event.name === "word") options.onWord?.(begin + event.charIndex, event.charLength ?? 0);
    };
    utterance.onend = () => {
      if (saying !== utterance) return;
      clearTimeout(quietFor);
      if (stopped) return;
      // Some engines report a cancelled utterance as ended: only the one holding the voice finished on its own.
      if (owner === token) {
        // The voice that read where the first one failed reads the next sentences too.
        if (second && voice) cachedVoice = voice;
        release(token);
        options.onEnd?.();
      } else {
        options.onInterrupted?.();
      }
    };
    utterance.onerror = (event) => {
      if (saying !== utterance) return;
      clearTimeout(quietFor);
      if (stopped) return;
      if (owner !== token) {
        options.onInterrupted?.();
        return;
      }
      saying = null;
      failed(event.error);
    };
    // An engine that the device paused stays so through cancel(), and would say nothing at every Play from then on.
    speechSynthesis.resume();
    speechSynthesis.speak(utterance);
    deviceSaying = true;
    expectSign(DEVICE_START_MS, "This device's voice did not start. Press Play to try again.");
  };
  owner = token;
  if (options.engine !== "device") deviceSentence = token;
  quiet();
  speechSynthesis.cancel();
  // The device's voices leave some silence of their own round an utterance, so theirs is made up to the one wanted.
  const silence = Math.max(0, (options.silence ?? 0) / rate - DEVICE_SILENCE_MS);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const start = () => {
    timer = undefined;
    // Something else took the voice during the silence.
    if (owner !== token) {
      options.onInterrupted?.();
      return;
    }
    say();
  };
  if (silence > 0) timer = setTimeout(start, silence);
  else start();
  return () => {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    clearTimeout(quietFor);
    clearTimeout(asking);
    if (instead) {
      instead();
      return;
    }
    if (owner !== token) return;
    // Cancelling empties the engine's queue, so only do it while this utterance still holds the voice.
    speechSynthesis.cancel();
    release(token);
  };
}
