// The speaking that is going on: one at a time for the whole page. It opens the microphone, has the sound cut into
// phrases (phrases.ts), sends them one after another, and keeps what came back until the reader is done. The card only
// draws what is here. Nothing said outlives its speaking: the sound and the words are dropped when it ends.
import { useSyncExternalStore } from "react";
import type { HearLang } from "../../shared/hear.ts";
import { api, ApiFailure } from "../api.ts";
import { openMicrophone, type Microphone } from "./microphone.ts";
import { askHearOffer } from "./offer.ts";
import { Cutter } from "./phrases.ts";
import { asBytes, atHearRate } from "./sound.ts";

/** All the speaking one tap holds, in seconds, unless the box says otherwise. */
export const HEAR_SECONDS = 90;
/** A server that says it is busy is asked once more after this long, before the reader hears of it. */
const BUSY_WAIT_MS = 2_000;
/** Less listening than this with no word in it was a tap taken back, not a microphone that heard nothing. */
const TRIED_SECONDS = 2;

export type Phrase = {
  id: number;
  /** How loud each 50 ms of it was, from 0 to 1. It grows while the phrase is spoken. */
  levels: number[];
  /**
   * speaking: being said. waiting: sent, or about to be. kept: not sent, and can be sent again. heard: its words are
   * here. lost: the server understood nothing in it.
   */
  state: "speaking" | "waiting" | "kept" | "heard" | "lost";
  text: string;
  /** The language it is heard in: the one chosen when it ended. */
  lang: HearLang;
};

/** What went wrong, in words for the reader with the way out in them. `code` is the server's own name for it. */
export type Trouble = { words: string; code: string };

export type Hearing = {
  /** The box that is spoken into. Null when nobody speaks. */
  by: object | null;
  /**
   * asking: the browser is asked for the microphone. listening: it is on. finishing: it is let go and the last words
   * are written. failed: it never listened, or heard nothing; `trouble` says which.
   */
  state: "idle" | "asking" | "listening" | "finishing" | "failed";
  phrases: readonly Phrase[];
  lang: HearLang | null;
  trouble: Trouble | null;
  /** Why it stopped by itself: all the time was used, or the box holds no more. */
  full: "time" | "room" | null;
};

export type HearingFor = {
  lang: HearLang;
  /** Seconds of speaking this box takes. */
  seconds: number;
  /** Characters of speech that still fit in it. */
  room: number;
  /** The reader is done: the words, in the order they were said. */
  done: (said: string) => void;
};

type Run = {
  by: object;
  want: HearingFor;
  microphone: Microphone | null;
  cutter: Cutter;
  /** Samples a second, once the microphone listens. */
  rate: number;
  /** Each phrase's sound as it is sent, for sending again and for hearing it in another language. */
  sounds: Map<number, Uint8Array<ArrayBuffer>>;
  asking: AbortController | null;
  sending: boolean;
};

const IDLE: Hearing = { by: null, state: "idle", phrases: [], lang: null, trouble: null, full: null };
let hearing: Hearing = IDLE;
let run: Run | null = null;
let ids = 0;
let level = 0;
const listeners = new Set<() => void>();
const levelListeners = new Set<() => void>();

function tell(patch: Partial<Hearing>): void {
  hearing = { ...hearing, ...patch };
  for (const listener of listeners) listener();
}

const put = (id: number, patch: Partial<Phrase>): void =>
  tell({ phrases: hearing.phrases.map((phrase) => (phrase.id === id ? { ...phrase, ...patch } : phrase)) });

const said = (): string =>
  hearing.phrases
    .filter((phrase) => phrase.state === "heard")
    .map((phrase) => phrase.text)
    .join(" ");

function letGo(one: Run): void {
  one.microphone?.close();
  one.microphone = null;
}

function close(one: Run): void {
  letGo(one);
  one.asking?.abort();
  if (run === one) run = null;
  level = 0;
  tell(IDLE);
}

function microphoneTrouble(error: unknown): Trouble {
  const code = error instanceof DOMException ? error.name : "unknown";
  if (code === "NotAllowedError" || code === "SecurityError")
    return { code, words: "The microphone is blocked for DeepRead. Allow it in the browser's settings for this page, then tap the microphone again." };
  if (code === "NotFoundError" || code === "OverconstrainedError") return { code, words: "No microphone was found. Connect one, then tap the microphone again." };
  if (code === "NotReadableError") return { code, words: "Something else is using the microphone. Close it there, then tap the microphone again." };
  return { code, words: "The microphone did not start. Tap it to try again." };
}

/** Sends the waiting phrases, one at a time, in the order they were said. It rests while one could not be sent. */
async function send(one: Run): Promise<void> {
  if (one.sending) return;
  one.sending = true;
  let busy = 0;
  try {
    while (run === one && !hearing.phrases.some((phrase) => phrase.state === "kept")) {
      const phrase = hearing.phrases.find((each) => each.state === "waiting");
      const sound = phrase && one.sounds.get(phrase.id);
      if (!phrase || !sound) break;
      const asking = new AbortController();
      one.asking = asking;
      try {
        const text = (await api.hear(phrase.lang, sound, asking.signal)).text.trim();
        if (run !== one) return;
        busy = 0;
        // Taken away, or asked for again in another language, while its answer was on the way.
        const now = hearing.phrases.find((each) => each.id === phrase.id);
        if (now?.state !== "waiting" || now.lang !== phrase.lang) continue;
        put(phrase.id, text ? { state: "heard", text } : { state: "lost", text: "" });
        if (hearing.state === "listening" && said().length >= one.want.room) {
          tell({ full: "room" });
          stopHearing();
        }
      } catch (error) {
        if (run !== one) return;
        const code = error instanceof ApiFailure ? error.code : "unknown";
        if (code === "hear_busy" && busy === 0) {
          busy = 1;
          await new Promise((resolve) => setTimeout(resolve, BUSY_WAIT_MS));
          continue;
        }
        // The server's list has changed: the buttons follow it.
        if (code === "hear_off" || code === "hear_lang") askHearOffer();
        put(phrase.id, { state: "kept" });
        tell({ trouble: { code, words: error instanceof ApiFailure ? error.message : "The words could not be written. Try again." } });
      }
    }
  } finally {
    one.sending = false;
    one.asking = null;
    if (run === one) settle(one);
  }
}

/** Ends the speaking once the microphone is let go and every phrase has its answer. */
function settle(one: Run): void {
  if (hearing.state !== "finishing" || one.microphone || one.sending) return;
  // One is not sent: the reader says whether to send it again or to go on without it (keepHeard).
  if (hearing.phrases.some((phrase) => phrase.state === "kept")) return;
  if (hearing.phrases.some((phrase) => phrase.state === "waiting")) return void send(one);
  const words = said();
  if (words) {
    close(one);
    one.want.done(words);
  } else if (hearing.phrases.length > 0) {
    tell({ state: "failed", phrases: [], trouble: { code: "not_caught", words: "Those words were not caught. Say them again, or type them." } });
  } else if (one.cutter.seconds >= TRIED_SECONDS) {
    tell({ state: "failed", trouble: { code: "nothing_heard", words: "Nothing was heard. Hold the microphone closer, then tap it to try again." } });
  } else close(one);
}

/**
 * Begins a speaking for the box `by`. Call it inside the tap on its button (microphone.ts). A speaking that is going on
 * elsewhere ends first, and its words so far go into its own box.
 */
export function beginHearing(by: object, want: HearingFor): void {
  if (run) keepHeard();
  const one: Run = {
    by,
    want,
    microphone: null,
    rate: 0,
    sounds: new Map(),
    asking: null,
    sending: false,
    cutter: new Cutter({
      begun: (spoken) => {
        ids += 1;
        tell({ phrases: [...hearing.phrases, { id: ids, levels: spoken.levels, state: "speaking", text: "", lang: hearing.lang ?? want.lang }] });
      },
      ended: (spoken, sound) => {
        const phrase = hearing.phrases.find((each) => each.levels === spoken.levels);
        if (!phrase) return;
        if (!sound) return tell({ phrases: hearing.phrases.filter((each) => each !== phrase) });
        one.sounds.set(phrase.id, asBytes(atHearRate(sound, one.rate)));
        put(phrase.id, { state: "waiting", lang: hearing.lang ?? want.lang });
        void send(one);
      },
    }),
  };
  run = one;
  tell({ by, state: "asking", phrases: [], lang: want.lang, trouble: null, full: null });
  one.microphone = openMicrophone({
    piece: (sound) => {
      if (run !== one || !one.microphone || one.rate === 0) return;
      level = one.cutter.take(sound);
      for (const listener of levelListeners) listener();
      if (hearing.state === "listening" && one.cutter.seconds >= want.seconds) {
        tell({ full: "time" });
        stopHearing();
      }
    },
    lost: () => run === one && stopHearing(),
  });
  one.microphone.ready.then(
    (rate) => {
      if (run !== one) return;
      one.rate = rate;
      tell({ state: "listening" });
    },
    (error: unknown) => {
      if (run !== one) return;
      letGo(one);
      tell({ state: "failed", trouble: microphoneTrouble(error) });
    },
  );
}

/**
 * The reader is done. The microphone is let go at once, or 0.3 s later while a word is still in the air; the speaking
 * ends when the last words are written. A tap while it waits for the microphone takes the tap back.
 */
export function stopHearing(): void {
  const one = run;
  if (!one) return;
  if (hearing.state === "asking") return close(one);
  if (hearing.state !== "listening") return;
  tell({ state: "finishing" });
  setTimeout(() => {
    if (run !== one) return;
    one.cutter.end();
    letGo(one);
    settle(one);
  }, one.cutter.lingers);
}

/** Ends the speaking now and puts what has been heard into the box: nothing already heard is lost to a phrase that is not. */
export function keepHeard(): void {
  const one = run;
  if (!one) return;
  const words = said();
  close(one);
  if (words) one.want.done(words);
}

/** Ends the speaking and puts nothing into the box. */
export function cancelHearing(): void {
  if (run) close(run);
}

/** The box `by` is going away: a speaking into it ends with it. */
export function leaveHearing(by: object): void {
  if (run?.by === by) close(run);
}

/** The reader speaks another language from here on. */
export function hearIn(lang: HearLang): void {
  if (run && hearing.lang !== lang) tell({ lang });
}

/** Takes a phrase away: one that was not caught, which the reader says again. */
export function dropPhrase(id: number): void {
  const one = run;
  if (!one) return;
  one.sounds.delete(id);
  tell({ phrases: hearing.phrases.filter((phrase) => phrase.id !== id) });
  settle(one);
}

/** Hears a phrase once more, in the language chosen now. */
export function hearAgain(id: number): void {
  const one = run;
  if (!one || !hearing.lang || !one.sounds.has(id)) return;
  // Its words stay in sight until the new ones are here.
  put(id, { state: "waiting", lang: hearing.lang });
  void send(one);
}

/** Sends what could not be sent, in the language chosen now where the server no longer takes the one it was said in. */
export function sendAgain(): void {
  const one = run;
  if (!one || !hearing.trouble) return;
  const other = hearing.trouble.code === "hear_lang" ? hearing.lang : null;
  tell({
    trouble: null,
    phrases: hearing.phrases.map((phrase) => (phrase.state === "kept" ? { ...phrase, state: "waiting", lang: other ?? phrase.lang } : phrase)),
  });
  void send(one);
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The speaking that is going on, for drawing. It changes with every phrase, not with every sound: see `watchLevel`. */
export function useHearing(): Hearing {
  return useSyncExternalStore(subscribe, () => hearing, () => IDLE);
}

/** Calls `listener` 20 times a second while the microphone is on. How loud it is and how long it has listened: `heardNow`. */
export function watchLevel(listener: () => void): () => void {
  levelListeners.add(listener);
  return () => {
    levelListeners.delete(listener);
  };
}

/** How loud the voice is at this moment, from 0 to 1, and the seconds listened so far. */
export const heardNow = (): { level: number; seconds: number } => ({ level, seconds: run?.cutter.seconds ?? 0 });

if (typeof window !== "undefined") {
  // Leaving the page lets the microphone go. A page that is only out of sight keeps what was said so far.
  window.addEventListener("pagehide", cancelHearing);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && hearing.state === "listening") stopHearing();
  });
  window.addEventListener("online", () => {
    if (hearing.trouble && hearing.phrases.some((phrase) => phrase.state === "kept")) sendAgain();
  });
}
