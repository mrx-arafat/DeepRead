// The natural voice: Kokoro-82M, a small neural voice, run on this device's graphics card in the browser. It is fetched
// once when the reader asks for it (about 326 MB, kept by the browser), then works offline. DeepRead never ships it:
// the code comes from jsDelivr, pinned to one version, and the model from Hugging Face.
//
// The voice lives in a worker of its own (naturalWorker.ts), so loading it and making a sentence never hold up the page.
// This file is the page's side of it: when the worker starts, what it reported, and when it ends. Ending the worker is
// what gives the voice's memory back (over a gigabyte while it loads), so a device that cannot use the voice is never
// left holding it, and what the device turned out to be is remembered, so the next book does not find out again.
//
// A DeepRead server with a voice box (server/voice-box.ts) reads the voice itself: then none of the above happens. The
// voice is ready at once on every device, each sentence comes from the server as a small MP3, and the device only
// plays it. That is asked once per page (GET /api/voice).
import { useSyncExternalStore } from "react";
import { api } from "../api.ts";
import { voiceSpeed } from "../../shared/speech-audio.ts";
import { audio, readingSpeed, type Clip } from "./naturalPlayer.ts";

export const NATURAL_DOWNLOAD_MB = 326;

/** What the page asks the voice's worker for. */
export type VoiceRequest = { type: "load" } | { type: "clip"; id: number; text: string; speed: number };
/** What the worker answers: how loading went, then a clip (or a failure) for each one asked for. */
export type VoiceReply =
  | { type: "progress"; progress: number }
  | { type: "ready" }
  | { type: "slow" }
  | { type: "unsupported" }
  | { type: "failed"; message: string }
  | { type: "clip"; id: number; audio: Float32Array<ArrayBuffer>; sampleRate: number }
  | { type: "clip-failed"; id: number; message: string };

export type NaturalStatus =
  /** Not asked for, or switched off. */
  | "off"
  | "downloading"
  | "ready"
  /** This browser has no way to use the graphics card for it. */
  | "unsupported"
  /** It runs, but not fast enough to keep ahead of the voice. */
  | "slow"
  /** The page stopped while it was loading: this device has not the memory for it. */
  | "crashed"
  | "failed";

export type NaturalState = {
  status: NaturalStatus;
  /** 0 to 1, while downloading. */
  progress: number;
  message: string | null;
  /** This DeepRead server reads the voice, so nothing is downloaded to or run on this device. False until it says so. */
  server: boolean;
};
/** What a load comes to; whether the server reads the voice is known apart from it. */
type Outcome = Omit<NaturalState, "server">;

const OFF: Outcome = { status: "off", progress: 0, message: null };
const SLOW: Outcome = { status: "slow", progress: 0, message: "This device is too slow for the natural voice, so DeepRead keeps the voice built into it." };
const CRASHED: Outcome = {
  status: "crashed",
  progress: 0,
  message: "The natural voice stopped this page the last time it loaded, so DeepRead keeps the voice built into this device. Choose This device, then Natural, to try again.",
};

// What this device turned out to be, kept per browser like the reading settings: "slow" and "crashed" keep the voice from
// loading again. "loading" is there only while it loads on a page the reader can see, and that page holds a Web Lock of
// the same name for as long: the mark with nobody holding the lock means the last page died with the voice half loaded.
const STORE_KEY = "deepread.naturalVoice";
type Remembered = "loading" | "slow" | "crashed";

function remembered(): Remembered | null {
  try {
    const value = localStorage.getItem(STORE_KEY);
    return value === "loading" || value === "slow" || value === "crashed" ? value : null;
  } catch {
    // Storage blocked: nothing is remembered, and the voice is tried on each visit as before.
    return null;
  }
}

function remember(value: Remembered | null): void {
  try {
    if (value) localStorage.setItem(STORE_KEY, value);
    else localStorage.removeItem(STORE_KEY);
  } catch {
    // Private mode or full storage: the verdict lasts for this visit only.
  }
}

/** The state a new page starts in: what an earlier page learned about this device, if it learned anything. */
function recalled(): Outcome {
  const before = remembered();
  return before === "slow" ? SLOW : before === "crashed" ? CRASHED : OFF;
}

/** Whether another page of DeepRead is loading the voice right now: its "loading" mark is not a page that stopped. */
async function loadingElsewhere(): Promise<boolean> {
  const held = await navigator.locks?.query().then(
    (snapshot) => snapshot.held ?? [],
    () => [],
  );
  return held?.some((lock) => lock.name === STORE_KEY) ?? false;
}

let state: NaturalState = { ...recalled(), server: false };
const listeners = new Set<() => void>();
let worker: Worker | null = null;
let ready = false;
let loading: Promise<void> | null = null;
/** Ends the wait of whoever asked for the load under way. */
let loaded: (() => void) | null = null;
/** Counts the times the voice was let go, so a load begun before that does not carry on after it. */
let letGo = 0;

// The server's side: whether it reads the voice (asked once per page), whether it is reading for this page now, the book
// whose sentences it is asked for, and until when it is left alone after a sentence it could not make.
let serverAnswer: Promise<boolean> | null = null;
let fromServer = false;
let book: string | null = null;
let pausedUntil = 0;
/** The server said the voice cannot be reached, or stopped answering, and no sentence has come since. */
let missed = false;
/**
 * How long the server is left alone after it said the voice cannot be reached: then it is asked for the next sentence
 * again, by itself. Short, because a voice box that was busy or restarting is back within seconds, and the device voice
 * should not read a whole page for that.
 */
const RETRY_MS = 4_000;
/** The same after the server said this reader asks too much (429): asking sooner only makes that last. */
const BUSY_MS = 30_000;
/**
 * A sentence is waited for as long as the server is there: the voice box took 12 s over a long one (30 Dec 2026), and a
 * late sentence is not a voice that is gone. So while one is on its way the server is asked, this often, whether it still
 * reads the voice. A connection that is gone without saying so fails that question, and the wait ends.
 */
const STILL_THERE_MS = 10_000;
/** A server that says it is there, and has sent no sentence at all for this long, is taken for one that is not. */
const NOTHING_MS = 120_000;
/** When the last sentence came from the server. */
let lastCame = 0;
let retry: ReturnType<typeof setTimeout> | undefined;
const NOT_LOADED = "The natural voice could not be loaded.";

/** The book whose sentences the server reads: the one open in the reader, or none. */
export function setNaturalBook(id: string | null): void {
  if (id !== book) {
    tell([]);
    dropWarmed();
  }
  book = id;
}

/** Whether this DeepRead server reads the natural voice. Asked once per page; a failure to ask counts as no. */
export function checkServerVoice(): Promise<boolean> {
  serverAnswer ??= api.voice().then(
    (answer) => answer.server === true,
    () => false,
  );
  return serverAnswer.then((reads) => {
    if (reads !== state.server) set({ server: reads });
    return reads;
  });
}

/** The server reads for this page from now on: ready at once, with nothing loaded on the device. */
function useServer() {
  stop();
  watchPage(false);
  fromServer = true;
  ready = true;
  pausedUntil = 0;
  missed = false;
  set({ status: "ready", progress: 1, message: null });
}

/**
 * Makes the natural voice ready at once when this DeepRead server reads it, whatever this device turned out to be.
 * Loads nothing on the device either way, so a phone can ask as a book opens.
 */
export async function connectServerVoice(): Promise<void> {
  if (ready) return;
  const began = letGo;
  if ((await checkServerVoice()) && began === letGo && !ready) useServer();
}

function set(next: Partial<NaturalState>) {
  state = { ...state, ...next };
  for (const listener of listeners) listener();
}

/** The voice's state, and re-render when it changes. */
export function useNaturalState(): NaturalState {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    () => state,
    // Rendering to a string, as the tests do, needs the same answer asked for here.
    () => state,
  );
}

/** Whether the natural voice can read the next sentence now. */
export const naturalReady = (): boolean => ready && (!fromServer || Date.now() >= pausedUntil);

/**
 * False from when the server said the voice cannot be reached until a sentence has come again. It is asked again by then
 * (naturalReady), but a voice that is reading goes on until the natural one has answered, so the reader hears no silence
 * for the asking, and the change back comes at a sentence's start.
 */
export const naturalAnswers = (): boolean => !missed;

/**
 * Whether the natural voice can still read a sentence that is waited for: it is here, though it may be asked again only
 * in a moment, or it is on its way. Not when it is off, did not load, or does not suit this device.
 */
export const naturalComes = (): boolean => ready || state.status === "downloading";

/**
 * What went wrong when the natural voice was chosen and another reads, as a sentence for the reader. Null while there is
 * nothing to say: it can read, it is still on its way, or it does not suit this device, which the settings say.
 */
export function naturalAway(): string | null {
  if (ready) return missed ? "The natural voice cannot be reached." : null;
  return state.status === "failed" ? NOT_LOADED : null;
}

// The "loading" mark stands only while the reader can see the page: a tab the phone closes in the background, or a page
// the reader leaves, is not the voice stopping the page.
const markWhileSeen = () => remember(document.visibilityState === "hidden" ? null : "loading");
const unmark = () => remember(null);

function watchPage(on: boolean) {
  const change = on ? "addEventListener" : "removeEventListener";
  document[change]("visibilitychange", markWhileSeen);
  window[change]("pagehide", unmark);
}

/** Ends the voice's worker, which gives back its memory, and fails whatever it was still making. */
function stop() {
  worker?.terminate();
  worker = null;
  ready = false;
  for (const clip of asked.values()) clip.reject(new Error("The natural voice was stopped."));
  asked.clear();
  clips.clear();
  came.clear();
}

/** Loading it failed: `why` is for whoever looks into it, and the reader is told how to try again. */
function fail(why: unknown) {
  console.warn("natural voice not loaded:", why);
  settle({ status: "failed", progress: 0, message: `${NOT_LOADED} Choose This device, then Natural, to try again.` }, null);
}

/** The load under way is over: `next` is how it went, and `verdict` what to remember of this device. */
function settle(next: Outcome, verdict: Remembered | null) {
  if (next.status !== "ready") stop();
  watchPage(false);
  remember(verdict);
  set(next);
  loaded?.();
  loaded = null;
}

/**
 * Downloads (the first time), starts and times the voice. Safe to call again: it loads only a voice that has not been
 * tried. One that is ready, that this device cannot run, or that failed to load is left as it is, so reading a sentence
 * aloud never starts the download over; choosing the voice again (disableNatural, then this) is what tries afresh.
 */
export function enableNatural(): Promise<void> {
  if (loading) return loading;
  if (ready) return Promise.resolve();
  const attempt = start();
  loading = attempt;
  void attempt.then(() => {
    if (loading === attempt) loading = null;
  });
  return attempt;
}

async function start(): Promise<void> {
  const began = letGo;
  // A server that reads the voice makes everything below unnecessary.
  if (await checkServerVoice()) {
    if (began === letGo) useServer();
    return;
  }
  if (began !== letGo || state.status !== "off") return;
  if (remembered() === "loading" && !(await loadingElsewhere())) {
    if (began !== letGo) return;
    remember("crashed");
    set(CRASHED);
    return;
  }
  if (began !== letGo) return;
  const done = load();
  // Held until the load is over, and let go by the browser if this page dies first.
  void navigator.locks?.request(STORE_KEY, { mode: "shared" }, () => done);
  await done;
}

function load(): Promise<void> {
  return new Promise((resolve) => {
    loaded = resolve;
    set({ status: "downloading", progress: 0, message: null });
    remember("loading");
    watchPage(true);
    const voice = new Worker(new URL("./naturalWorker.ts", import.meta.url), { type: "module" });
    worker = voice;
    voice.onmessage = (event: MessageEvent<VoiceReply>) => {
      // A worker that was ended may still have an answer on its way.
      if (voice !== worker) return;
      const reply = event.data;
      if (reply.type === "progress") set({ progress: reply.progress });
      else if (reply.type === "ready") {
        ready = true;
        settle({ status: "ready", progress: 1, message: null }, null);
      } else if (reply.type === "slow") settle(SLOW, "slow");
      else if (reply.type === "unsupported") {
        settle({ status: "unsupported", progress: 0, message: "This browser cannot use the graphics card for it. Try Chrome or Edge on a recent computer." }, null);
      } else if (reply.type === "failed") fail(reply.message);
      else if (reply.type === "clip") {
        const request = asked.get(reply.id);
        request?.resolve(decoded(wavOf(reply.audio, reply.sampleRate), request.speed));
        asked.delete(reply.id);
      } else {
        asked.get(reply.id)?.reject(new Error(reply.message));
        asked.delete(reply.id);
      }
    };
    // The worker's own code could not start or stopped: the voice is gone, whether it was loading or reading.
    voice.onerror = (event) => {
      if (voice === worker) fail(event.message);
    };
    voice.postMessage({ type: "load" } satisfies VoiceRequest);
  });
}

/** Forgets the voice and frees its memory, as when the reader goes back to the device voice. Choosing it again starts afresh. */
export function disableNatural(): void {
  letGo++;
  tell([]);
  dropWarmed();
  stop();
  clearTimeout(retry);
  ahead = [];
  pulled = 0;
  samples = [];
  fromServer = false;
  pausedUntil = 0;
  missed = false;
  watchPage(false);
  remember(null);
  loading = null;
  loaded?.();
  loaded = null;
  set(OFF);
}

// A sentence takes the voice a moment to make, so the sentences after the one being read are made ahead of time (see
// prepare), and the last few are kept in case the reader goes back. A clip is kept for any speed, not only the one it was
// made at: after a change of speed those already made are played at the new one (naturalPlayer.ts), not made again.
const clips = new Map<string, Promise<Clip>>();
/** The sentence being read, those made ahead of it (useListen.ts names up to eight), and a few before it. */
const KEPT = 14;
/** The clips the worker is making, by the number each was asked under. */
const asked = new Map<number, { speed: number; resolve: (clip: Clip | Promise<Clip>) => void; reject: (error: Error) => void }>();
let lastAsked = 0;

// The sentences to come, in the order they will be read, and whether one of them is being made now. The first `pulled`
// of them are made, or fetched from the server, one at a time, and only while no sentence wanted now is being made: the
// voice makes one sentence at a time, so a sentence the reader wants now, after Next say, must not wait behind several
// made ahead. A server that reads the voice is told all of them (tell), and makes them without being asked one by one.
let ahead: string[] = [];
/** The sentence last asked for to be read now. */
let awaitedNow: string | null = null;
/** The silence before each of them, in seconds at the normal speed, where it is known. */
let between: number[] = [];
let pulled = 0;
let making: { text: string; stop: AbortController } | null = null;
let wantedNow = 0;
/** Lets go of the sentence wanted now that is still on its way. */
let wanted: AbortController | null = null;
/** Whoever waits for a sentence that is to be made ahead, by its text. */
let awaited: { text: string; made: (clip: Promise<Clip>) => void } | null = null;

/**
 * Makes the sentences about to be read, one after another in their order, so each is ready when its turn comes: the
 * first `fetch` of them here, and all of them at a server that reads the voice. Replaces the sentences named before:
 * those not begun yet are no longer made, and one being fetched that is not among them is let go. `pauses` are the
 * silences before each of them, which is time the voice has (steadyIn). Returns the first one's clip, which never comes
 * if other sentences are named before it was begun.
 */
export function prepare(texts: string[], fetch = texts.length, pauses: number[] = []): Promise<Clip> {
  ahead = texts;
  between = pauses;
  pulled = fetch;
  tell(texts);
  // Reading has stopped: nothing is waited for.
  if (texts.length === 0) awaitedNow = null;
  // The one being fetched ahead is let go when it is no longer among them, unless reading has caught up with it and
  // waits for it now (synthesize): letting that go would lose the very sentence that is due.
  if (making && making.text !== awaitedNow && !texts.slice(0, fetch).includes(making.text)) making.stop.abort();
  const first = new Promise<Clip>((resolve) => {
    awaited = texts[0] === undefined ? null : { text: texts[0], made: resolve };
  });
  const made = texts[0] === undefined ? undefined : clips.get(texts[0]);
  if (made) awaited?.made(made);
  // A sentence that cannot be made is dealt with where it is read.
  first.catch(() => {});
  makeAhead();
  return first;
}

function makeAhead(): void {
  if (making || wantedNow > 0 || !naturalReady()) return;
  const next = ahead.slice(0, pulled).find((text) => !clips.has(text));
  if (next === undefined) return;
  const mine = { text: next, stop: new AbortController() };
  making = mine;
  void make(next, mine.stop.signal)
    .catch(() => {
      // Not asked again by itself: reading it is what asks again, or the device voice reads it.
      ahead = ahead.filter((text) => text !== next);
    })
    .finally(() => {
      if (making === mine) making = null;
      makeAhead();
    });
}

// What the server was last told of the sentences to come, and whether it knows the address for that at all: a server
// from before it answers 404 once, and is read with as before, each sentence fetched in its turn.
const MAX_AHEAD = 40;
const MAX_LETTERS = 1200;
/** The server is told again when it has fewer than this many of the sentences it was told left to make. */
const RENEW_BELOW = 20;
let told: { book: string; texts: string[]; speed: number } | null = null;
let knowsAhead = true;

/**
 * Tells the server the sentences to come, so it makes them before they are asked for. Not at every sentence: only when
 * the reader is somewhere it was not told of, the speed changed, or the list it has runs short. `[]` takes them back.
 */
function tell(texts: string[]): void {
  if (!fromServer || !knowsAhead || !book) return;
  const speed = voiceSpeed(readingSpeed());
  // One the server would refuse for its length is left out, so the others are not refused with it.
  const list = texts.filter((text) => text.length <= MAX_LETTERS).slice(0, MAX_AHEAD);
  const before = told?.book === book ? told : null;
  if (list.length === 0) {
    if (!before || before.texts.length === 0) return;
  } else if (before && before.speed === speed) {
    const at = before.texts.indexOf(list[0]!);
    const left = at < 0 ? 0 : before.texts.length - at;
    const known = at >= 0 && list.every((text, i) => i >= left || before.texts[at + i] === text);
    if (known && (left >= RENEW_BELOW || list.length <= left)) return;
  }
  const mine = { book, texts: list, speed };
  told = mine;
  api.voiceAhead(book, list, speed).catch((error: unknown) => {
    if (statusOf(error) === 404) knowsAhead = false;
    // Not taken: the next sentence tells it again.
    else if (told === mine) told = null;
  });
}

const statusOf = (error: unknown): number | null => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : null;
};

/** The audio for `text`, made now or already made. It goes before the sentences being made ahead. */
export function synthesize(text: string): Promise<Clip> {
  if (fromServer) markListened();
  awaitedNow = text;
  const known = clips.get(text);
  if (known) return known;
  // The reader has gone on from the sentence wanted before (Next, pressed again): it is let go, so that this one does
  // not wait behind a sentence nobody will hear.
  wanted?.abort();
  const mine = new AbortController();
  wanted = mine;
  wantedNow++;
  const clip = make(text, mine.signal);
  void clip
    .catch(() => {})
    .finally(() => {
      wantedNow--;
      if (wanted === mine) wanted = null;
      makeAhead();
    });
  return clip;
}

function make(text: string, stop?: AbortSignal): Promise<Clip> {
  const voice = worker;
  const speed = voiceSpeed(readingSpeed());
  const clip = new Promise<Clip>((resolve, reject) => {
    if (fromServer) {
      serverClip(text, speed, stop).then(resolve, reject);
      return;
    }
    if (!voice || !ready) {
      reject(new Error("The natural voice is not ready."));
      return;
    }
    const id = ++lastAsked;
    asked.set(id, { speed, resolve, reject });
    voice.postMessage({ type: "clip", id, text, speed } satisfies VoiceRequest);
  });
  clips.set(text, clip);
  if (awaited?.text === text) awaited.made(clip);
  // A failure is not kept, so the next ask tries again.
  clip.catch(() => {
    if (clips.get(text) === clip) clips.delete(text);
  });
  while (clips.size > KEPT) {
    const oldest = clips.keys().next().value as string;
    clips.delete(oldest);
    came.delete(oldest);
  }
  return clip;
}

/**
 * A sentence of the open book from the server, as sound. Waited for as long as the server is there. `stop` lets it go
 * when the reader has gone elsewhere, which is not the voice being away.
 */
async function serverClip(text: string, speed: number, stop?: AbortSignal): Promise<Clip> {
  if (!book || Date.now() < pausedUntil) throw new Error("The natural voice is not ready.");
  const waiting = new AbortController();
  const letGoOf = (): void => waiting.abort(new Error("The reader has gone elsewhere."));
  stop?.addEventListener("abort", letGoOf);
  const began = Date.now();
  let gone = false;
  const giveUp = (why: string): void => {
    gone = true;
    waiting.abort(new Error(why));
  };
  const watch = setInterval(() => {
    if (Date.now() - Math.max(began, lastCame) > NOTHING_MS) return giveUp("No sentence came from the server for two minutes.");
    void api.voice().then(
      (answer) => {
        if (answer.server !== true) giveUp("The server no longer reads the voice.");
      },
      () => giveUp("The server does not answer."),
    );
  }, STILL_THERE_MS);
  try {
    const of = book;
    const ask = (): Promise<ArrayBuffer> => api.voiceClip(of, text, speed, waiting.signal);
    // Fetched before Listen was pressed (warm): it is here, or on its way. If that did not come, it is asked for now.
    const ready = warmed && warmed.book === of && warmed.text === text && warmed.speed === speed ? warmed : null;
    if (ready) warmed = null;
    const file = ready
      ? new Promise<ArrayBuffer>((resolve, reject) => {
          waiting.signal.addEventListener("abort", () => reject(waiting.signal.reason as Error));
          ready.file.then(resolve, () => ask().then(resolve, reject));
        })
      : ask();
    const clip = await decoded(await file, speed);
    const now = Date.now();
    const seconds = clip.audio.length / clip.sampleRate;
    lastCame = now;
    missed = false;
    came.set(text, { at: now, seconds });
    // One fetched earlier says nothing of how long the voice takes over a sentence.
    if (!ready) samples = [...samples.slice(1 - SAMPLES), { seconds, took: (now - began) / 1000, letters: text.length }];
    return clip;
  } catch (error) {
    if (stop?.aborted && !gone) throw error;
    const status = statusOf(error);
    // The server will not read this sentence (it is not the book's, say): the voice itself is there.
    if (!gone && status !== null && status >= 400 && status < 500 && status !== 429) throw error;
    // It said the voice cannot be reached, or it is gone: another voice reads, and the server is asked again shortly.
    const pause = status === 429 ? BUSY_MS : RETRY_MS;
    pausedUntil = Date.now() + pause;
    missed = true;
    clearTimeout(retry);
    retry = setTimeout(makeAhead, pause);
    throw error;
  } finally {
    clearInterval(watch);
    stop?.removeEventListener("abort", letGoOf);
  }
}

// How fast sentences come, so that reading starts when it will not stop again. The voice box takes a moment to start on
// a sentence and then a part of the time the sentence lasts (30 Dec 2026: about 3 s, and 0.6 s for each second of
// speech), so short sentences come slower than they are heard and long ones faster.
/** The sentences that came last: how long each lasts, how long it took to come, and its letters. */
let samples: Array<{ seconds: number; took: number; letters: number }> = [];
const SAMPLES = 8;
/** The sentences in hand: when each came, and how long it lasts. */
const came = new Map<string, { at: number; seconds: number }>();
/** How long a start is held back at most, counted from when the sentence came: longer does not feel like reading. */
const HOLD_MAX = 4;
/**
 * What the voice box's start on a sentence is worth, in seconds of speech, while too few sentences have come to tell: it
 * measured 2.9 s with 0.55 s for each second of speech, and 1.0 s with 0.35 (30 Dec 2026). Without it a short first
 * sentence that came slowly makes every sentence look slower than it is heard, and reading is held back for nothing.
 */
const START_AS = 4;
/** How many of the coming sentences a start looks at: about a minute of reading. */
const HORIZON = 12;
/** The silence after a sentence, at least (naturalTiming.ts): the voice has that long too. */
const PAUSE = 0.45;
/** A letter of speech at the voice's own pace, in seconds, until sentences have come to tell. */
const LETTER = 0.06;

/**
 * What a sentence costs the voice, from those that came: `start` seconds, and `perSecond` for each second it lasts. The
 * straight line that fits them best. Null with nothing to tell from.
 */
export function costOf(came: Array<{ seconds: number; took: number }>): { start: number; perSecond: number } | null {
  if (came.length === 0) return null;
  const mean = (of: (one: { seconds: number; took: number }) => number): number => came.reduce((sum, one) => sum + of(one), 0) / came.length;
  const seconds = mean((one) => one.seconds);
  const took = mean((one) => one.took);
  const spread = came.reduce((sum, one) => sum + (one.seconds - seconds) ** 2, 0);
  const slope = spread > 0 ? came.reduce((sum, one) => sum + (one.seconds - seconds) * (one.took - took), 0) / spread : -1;
  const start = took - slope * seconds;
  if (slope >= 0 && start >= 0) return { start, perSecond: slope };
  // One sentence, sentences of one length, or times that fit no line: the usual share of start and length.
  const perSecond = took / (seconds + START_AS);
  return { start: START_AS * perSecond, perSecond };
}

/**
 * How long to wait before reading `coming`, in seconds, so that no sentence is late: each lasts `seconds`, and is here
 * in `readyIn` seconds. The first is the one about to be read.
 */
export function holdFor(coming: Array<{ seconds: number; readyIn: number }>): number {
  let heard = 0;
  let hold = 0;
  for (const sentence of coming) {
    hold = Math.max(hold, sentence.readyIn - heard);
    heard += sentence.seconds;
  }
  return hold;
}

/**
 * How long to hold back `text`, which has come, so that reading does not stop again after it, in seconds: until the
 * sentences after it come as fast as they are heard, and never longer than HOLD_MAX after it came, since a voice that
 * cannot keep up is not helped by more waiting. 0 when nothing is known of how fast they come.
 */
export function steadyIn(text: string): number {
  const mine = came.get(text);
  const cost = fromServer && mine ? costOf(samples) : null;
  if (!mine || !cost) return 0;
  const letters = samples.reduce((sum, one) => sum + one.letters, 0);
  const letter = letters > 0 ? samples.reduce((sum, one) => sum + one.seconds, 0) / letters : LETTER / voiceSpeed(readingSpeed());
  // The silence after each sentence is time the voice has too: long after a title, short within a paragraph.
  const pause = (before: number): number => (between[before] ?? PAUSE) / readingSpeed();
  const coming = [{ seconds: mine.seconds + pause(0), readyIn: 0 }];
  let wait = 0;
  ahead.slice(0, HORIZON).forEach((next, at) => {
    const here = came.get(next);
    const seconds = here?.seconds ?? next.length * letter;
    if (!here) wait += cost.start + cost.perSecond * seconds;
    coming.push({ seconds: seconds + pause(at + 1), readyIn: here ? 0 : wait });
  });
  return Math.max(0, Math.min(holdFor(coming), HOLD_MAX - (Date.now() - mine.at) / 1000));
}

// A reader who listens presses Listen again: where they are in the book, the first sentences are made before they do.
// Whether they ever listened with the natural voice is kept per browser, like what the device turned out to be, so that
// opening a book costs the voice nothing for a reader who never does.
const LISTENED_KEY = "deepread.listened";
let listened: boolean | null = null;

function hasListened(): boolean {
  if (listened === null) {
    try {
      listened = localStorage.getItem(LISTENED_KEY) === "1";
    } catch {
      // Storage blocked: known for this visit only, from the first sentence read.
      listened = false;
    }
  }
  return listened;
}

function markListened(): void {
  if (hasListened()) return;
  listened = true;
  try {
    localStorage.setItem(LISTENED_KEY, "1");
  } catch {
    // Private mode or full storage: it lasts for this visit.
  }
}

/** The first sentence's file, fetched before Listen was pressed. Not made into sound yet: the speakers start at a tap. */
let warmed: { book: string; text: string; speed: number; file: Promise<ArrayBuffer>; stop: AbortController } | null = null;

function dropWarmed(): void {
  warmed?.stop.abort();
  warmed = null;
}

/** Whether sentences are made before Listen is pressed: the server reads the voice, and this reader has listened before. */
export const naturalWarms = (): boolean => fromServer && naturalReady() && hasListened();

/**
 * Has the sentences Listen would start with made before it is pressed: they are named to the server, and the first is
 * fetched, so the tap starts it at once. Nothing for a reader who never listened here, or a voice run on this device.
 */
export function warm(texts: string[]): void {
  const first = texts[0];
  if (!naturalWarms() || !book || first === undefined) return;
  void prepare(texts, 0);
  const speed = voiceSpeed(readingSpeed());
  if (clips.has(first) || (warmed?.book === book && warmed.text === first && warmed.speed === speed)) return;
  dropWarmed();
  const stop = new AbortController();
  const mine = { book, text: first, speed, stop, file: api.voiceClip(book, first, speed, stop.signal) };
  warmed = mine;
  // Not said to the reader, who asked for nothing: pressing Listen asks again.
  mine.file.catch(() => {
    if (warmed === mine) warmed = null;
  });
}

/** An MP3 or WAV of a sentence read at `speed`, as sound at the rate the speakers run at: the browser changes the rate well here, and badly as it plays. */
async function decoded(file: ArrayBuffer, speed: number): Promise<Clip> {
  const sound = await new OfflineAudioContext(1, 1, audio().sampleRate).decodeAudioData(file);
  return { audio: new Float32Array(sound.getChannelData(0)), sampleRate: sound.sampleRate, speed };
}

/** The voice's samples as a WAV file, 16 bits each, for `decoded` to read. */
export function wavOf(audio: Float32Array, sampleRate: number): ArrayBuffer {
  const HEADER = 44;
  const file = new DataView(new ArrayBuffer(HEADER + audio.length * 2));
  const name = (at: number, letters: string) => [...letters].forEach((letter, i) => file.setUint8(at + i, letter.charCodeAt(0)));
  name(0, "RIFF");
  file.setUint32(4, file.byteLength - 8, true);
  name(8, "WAVEfmt ");
  file.setUint32(16, 16, true);
  file.setUint16(20, 1, true); // samples as they are
  file.setUint16(22, 1, true); // one channel
  file.setUint32(24, sampleRate, true);
  file.setUint32(28, sampleRate * 2, true);
  file.setUint16(32, 2, true);
  file.setUint16(34, 16, true);
  name(36, "data");
  file.setUint32(40, audio.length * 2, true);
  audio.forEach((sample, i) => file.setInt16(HEADER + i * 2, Math.max(-1, Math.min(1, sample)) * 32767, true));
  return file.buffer;
}
