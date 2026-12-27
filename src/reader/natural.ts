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
/** The last sentence asked of the server did not come, and none has come since. */
let missed = false;
/** How long the device voice reads by itself after the server could not make a sentence. */
const SERVER_PAUSE_MS = 60_000;
/**
 * How long a sentence from the server may take: on a phone it took 2 to 4.3 s. A connection that is gone without saying so
 * would otherwise leave the reader in silence, and every sentence after it waiting for this one.
 */
const SERVER_CLIP_MS = 10_000;
const NOT_LOADED = "The natural voice could not be loaded.";

/** The book whose sentences the server reads: the one open in the reader, or none. */
export function setNaturalBook(id: string | null): void {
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
 * False from a sentence the server could not make until one has come again. It may be asked by then (naturalReady), but
 * one that never answers would leave a silence each time, so a voice that is reading goes on until it does.
 */
export const naturalAnswers = (): boolean => !missed;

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
  stop();
  ahead = [];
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

// The sentences to make ahead, in the order they will be read, and whether one of them is being made now. They are made
// one at a time, and only while no sentence wanted now is being made: the voice (the server's voice box, or the worker)
// makes one sentence at a time in the order asked, so a sentence the reader wants now, after Next say, must not wait
// behind several made ahead.
let ahead: string[] = [];
let makingAhead = false;
let wantedNow = 0;
/** Whoever waits for a sentence that is to be made ahead, by its text. */
let awaited: { text: string; made: (clip: Promise<Clip>) => void } | null = null;

/**
 * Makes the sentences about to be read, one after another in their order, so each is ready when its turn comes.
 * Replaces the sentences named before: those not begun yet are no longer made. Returns the first one's clip, which
 * never comes if other sentences are named before it was begun.
 */
export function prepare(texts: string[]): Promise<Clip> {
  ahead = texts;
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
  if (makingAhead || wantedNow > 0 || !naturalReady()) return;
  const next = ahead.find((text) => !clips.has(text));
  if (next === undefined) return;
  makingAhead = true;
  void make(next)
    .catch(() => {
      // Not asked again by itself: reading it is what asks again, or the device voice reads it.
      ahead = ahead.filter((text) => text !== next);
    })
    .finally(() => {
      makingAhead = false;
      makeAhead();
    });
}

/** The audio for `text`, made now or already made. It goes before the sentences being made ahead. */
export function synthesize(text: string): Promise<Clip> {
  const known = clips.get(text);
  if (known) return known;
  wantedNow++;
  const clip = make(text);
  void clip
    .catch(() => {})
    .finally(() => {
      wantedNow--;
      makeAhead();
    });
  return clip;
}

function make(text: string): Promise<Clip> {
  const voice = worker;
  const speed = voiceSpeed(readingSpeed());
  const clip = new Promise<Clip>((resolve, reject) => {
    if (fromServer) {
      serverClip(text, speed).then(resolve, reject);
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
  while (clips.size > KEPT) clips.delete(clips.keys().next().value as string);
  return clip;
}

/** A sentence of the open book from the server, as sound. */
async function serverClip(text: string, speed: number): Promise<Clip> {
  if (!book || Date.now() < pausedUntil) throw new Error("The natural voice is not ready.");
  const waiting = new AbortController();
  const timer = setTimeout(() => waiting.abort(), SERVER_CLIP_MS);
  try {
    const clip = await decoded(await api.voiceClip(book, text, speed, waiting.signal), speed);
    missed = false;
    return clip;
  } catch (error) {
    // The server or its voice box could not make it: the device voice reads for a minute, then the server is asked again.
    pausedUntil = Date.now() + SERVER_PAUSE_MS;
    missed = true;
    throw error;
  } finally {
    clearTimeout(timer);
  }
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
