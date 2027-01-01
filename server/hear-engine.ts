// The speech engine of the hearing box (hear-box.ts), in a thread of its own: hearing a phrase is one long call that
// answers nothing meanwhile, so each thread hears one phrase at a time while the box goes on answering. The engine is
// tinyasr's prebuilt WebAssembly (Apache-2.0; hear-box/fetch-files.mjs fetches it and its models), called as the
// project's own web demo and its INTEGRATION.md call it. Nothing a reader said leaves this file but the words
// themselves: no sound and no text is written anywhere, and a failure is named by its kind only.
import { closeSync, createReadStream, fstatSync, openSync, readFileSync, readSync } from "node:fs";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { parentPort, workerData } from "node:worker_threads";
import { createGunzip, gunzipSync } from "node:zlib";
import { HEAR_RATE } from "../shared/hear.ts";

/** What a thread is started with: the folder of the engine's files, and the model file that hears each language. */
export type EngineStart = { files: string; models: Record<string, string> };
/** What the box sends a thread: one phrase, as 16-bit samples, HEAR_RATE of them a second. */
export type EnginePhrase = { lang: string; samples: Int16Array };
/** What a thread says: that its models are loaded, the words of a phrase, or the kind of failure that kept them. */
export type EngineAnswer = { ready: true } | { text: string } | { failed: string };

/** The calls of tinyasr.wasm that are used here (include/tinyasr.h). A pointer is a place in `memory`. */
type Engine = {
  memory: WebAssembly.Memory;
  tinyasr_alloc(bytes: number): number;
  tinyasr_dealloc(pointer: number, bytes: number): void;
  tinyasr_load(speech: number, speechBytes: number, pauses: number, pausesBytes: number, why: number, whyBytes: number): number;
  tinyasr_lang_count(model: number): number;
  tinyasr_lang(model: number, at: number): number;
  tinyasr_clock(): number;
  tinyasr_file_new(model: number, lang: number, beam: number, why: number, whyBytes: number): number;
  tinyasr_file_push(file: number, sound: number, samples: number): void;
  tinyasr_file_next(file: number): number;
  tinyasr_file_finish(file: number): void;
  tinyasr_file_free(file: number): void;
  tinyasr_session_new(model: number, lang: number, clock: number, beam: number, lowCpu: number, why: number, whyBytes: number): number;
  tinyasr_session_push(session: number, sound: number, samples: number): number;
  tinyasr_session_finish(session: number): number;
  tinyasr_session_free(session: number): void;
};

/** A word as the engine gives it: `join` says it follows the one before without a space. */
type Word = { text: string; join?: boolean };

/** Quiet added before and after a phrase: without it a short one loses its last letters and its full stop. */
const QUIET = HEAR_RATE / 2;
/**
 * The longest phrase that is heard a second time, by the live pass, when the whole pass wrote nothing for it. The live
 * pass is slow: up to 1.2 s of work for a second of Bangla on the laptop this was measured on (1 January 2027), so 14 s
 * with no words in them took 12 to 14 s. With this limit the slowest phrase there is, 4 s of Bangla with no words,
 * took 4.2 to 5.3 s there, and a longer one is answered by the whole pass alone: 14 s in under 1 s for Bangla and 2 s
 * for English. The price: of quiet Bangla under noise, ten cuts for each length from 2 to 6 s, the whole pass missed
 * 4 or 5 at every length and the live pass heard words in all but one of those. Past the limit such a phrase comes
 * back empty and is said again. A limit of 5 s took up to 5.9 s, and one of 6 s up to 7.8 s.
 */
const LIVE_MAX_SAMPLES = 4 * HEAR_RATE;
/** How much sound the engine is given at a time: as its demo does for a recording, and for live sound. */
const WHOLE_PIECE = 5 * HEAR_RATE;
const LIVE_PIECE = HEAR_RATE / 5;
const WHY_BYTES = 512;

const start = workerData as EngineStart;
const box = parentPort;
if (!box) throw new Error("The speech engine runs only as a thread of the hearing box.");

const engine = (await WebAssembly.instantiate(readFileSync(join(start.files, "tinyasr.wasm")), { env: { now: () => performance.now() / 1000 } })).instance
  .exports as unknown as Engine;

const bytes = (): Uint8Array => new Uint8Array(engine.memory.buffer);

/** The text the engine wrote at `pointer`, which ends at a zero byte. */
function textAt(pointer: number): string {
  if (!pointer) return "";
  const memory = bytes();
  let end = pointer;
  while (memory[end]) end++;
  return new TextDecoder().decode(memory.subarray(pointer, end));
}

/** `data` copied into the engine's memory, for as long as `use` runs. */
function lent<T>(data: Uint8Array, use: (pointer: number) => T): T {
  const pointer = engine.tinyasr_alloc(data.length);
  bytes().set(data, pointer);
  try {
    return use(pointer);
  } finally {
    engine.tinyasr_dealloc(pointer, data.length);
  }
}

/** What `make` made, with room for the engine's reason, which is thrown when it made nothing. */
function made(make: (why: number, whyBytes: number) => number): number {
  const why = engine.tinyasr_alloc(WHY_BYTES);
  bytes()[why] = 0;
  try {
    const result = make(why, WHY_BYTES);
    if (!result) throw new Error(textAt(why) || "the speech engine gave no reason");
    return result;
  } finally {
    engine.tinyasr_dealloc(why, WHY_BYTES);
  }
}

const code = (lang: string): Uint8Array => new TextEncoder().encode(`${lang}\0`);

/**
 * A model file unpacked straight into the engine's memory, a small piece at a time, and the engine's model of it. The
 * file is 36 MB unpacked. Unpacked whole on this side first, a box with two threads and two models needed 679 MB while
 * it loaded; this way it needs 380 MB (measured 1 January 2027), which is what lets every language fit in 2 GB.
 */
async function loadModel(file: string, pauses: Uint8Array): Promise<number> {
  const path = join(start.files, `${file}.tzf.gz`);
  // A gzip file ends with how long it is unpacked.
  const handle = openSync(path, "r");
  const last = Buffer.alloc(4);
  try {
    readSync(handle, last, 0, 4, fstatSync(handle).size - 4);
  } finally {
    closeSync(handle);
  }
  const size = last.readUInt32LE(0);
  const pointer = engine.tinyasr_alloc(size);
  try {
    let at = 0;
    await pipeline(createReadStream(path), createGunzip(), async (pieces: AsyncIterable<Buffer>) => {
      for await (const piece of pieces) {
        if (at + piece.length > size) throw new Error(`${file}.tzf.gz is longer than it says it is.`);
        bytes().set(piece, pointer + at);
        at += piece.length;
      }
    });
    if (at !== size) throw new Error(`${file}.tzf.gz is shorter than it says it is.`);
    return lent(pauses, (pausesAt) => made((why, whyBytes) => engine.tinyasr_load(pointer, size, pausesAt, pauses.length, why, whyBytes)));
  } finally {
    engine.tinyasr_dealloc(pointer, size);
  }
}
const sentence = (words: Word[]): string => words.map((word, at) => (at && !word.join ? " " : "") + word.text).join("").trim();

/** Every model this box has, loaded once and kept: a phrase then never waits for its language's model. */
async function loadModels(): Promise<Map<string, number>> {
  const pauses = gunzipSync(readFileSync(join(start.files, "silero_vad.onnx.gz")));
  const byFile = new Map<string, number>();
  const byLang = new Map<string, number>();
  for (const [lang, file] of Object.entries(start.models)) {
    let model = byFile.get(file);
    if (model === undefined) {
      model = await loadModel(file, pauses);
      byFile.set(file, model);
    }
    const loaded = model;
    // A model file names the languages it hears: one that was put here under another file's name is found out now.
    const hears = Array.from({ length: engine.tinyasr_lang_count(loaded) }, (_, at) => textAt(engine.tinyasr_lang(loaded, at)).toLowerCase());
    if (!hears.includes(lang)) throw new Error(`${file}.tzf.gz does not hear "${lang}": it hears ${hears.join(", ")}.`);
    byLang.set(lang, loaded);
  }
  return byLang;
}

/** `sound` in the engine's memory, a piece at a time: `take` is given where the piece is and how many samples it has. */
function pieces(sound: Float32Array, size: number, take: (pointer: number, samples: number) => void): void {
  for (let at = 0; at < sound.length; at += size) {
    const piece = sound.subarray(at, at + size);
    const pointer = engine.tinyasr_alloc(piece.length * 4);
    try {
      new Float32Array(engine.memory.buffer, pointer, piece.length).set(piece);
      take(pointer, piece.length);
    } finally {
      engine.tinyasr_dealloc(pointer, piece.length * 4);
    }
  }
}

/** The words of `sound` by the engine's pass over a whole recording: the more accurate one, which hears all of it before it writes. */
function wholePass(model: number, lang: string, sound: Float32Array): string {
  // 0: the engine's own beam width.
  const file = lent(code(lang), (langAt) => made((why, whyBytes) => engine.tinyasr_file_new(model, langAt, 0, why, whyBytes)));
  try {
    const words: Word[] = [];
    const ready = (): void => {
      for (let next = engine.tinyasr_file_next(file); next; next = engine.tinyasr_file_next(file)) words.push(...(JSON.parse(textAt(next)) as Word[]));
    };
    pieces(sound, WHOLE_PIECE, (pointer, samples) => {
      engine.tinyasr_file_push(file, pointer, samples);
      ready();
    });
    engine.tinyasr_file_finish(file);
    ready();
    return sentence(words);
  } finally {
    engine.tinyasr_file_free(file);
  }
}

/** The words of `sound` by the engine's live pass, which writes while it hears: the words it settled on by the end. */
function livePass(model: number, lang: string, sound: Float32Array): string {
  type Event = { type: string; words?: Word[] };
  const session = lent(code(lang), (langAt) => made((why, whyBytes) => engine.tinyasr_session_new(model, langAt, engine.tinyasr_clock(), 1, 0, why, whyBytes)));
  try {
    let words: Word[] = [];
    const take = (events: number): void => {
      for (const event of JSON.parse(textAt(events) || "[]") as Event[]) {
        if (event.type === "commit") words = [...words, ...(event.words ?? [])];
        else if (event.type === "replace") words = event.words ?? [];
      }
    };
    pieces(sound, LIVE_PIECE, (pointer, samples) => take(engine.tinyasr_session_push(session, pointer, samples)));
    take(engine.tinyasr_session_finish(session));
    return sentence(words);
  } finally {
    engine.tinyasr_session_free(session);
  }
}

const models = await loadModels();

box.on("message", (phrase: EnginePhrase) => {
  let answer: EngineAnswer;
  try {
    const model = models.get(phrase.lang);
    if (model === undefined) throw new RangeError("no model for this language");
    const sound = new Float32Array(phrase.samples.length + 2 * QUIET);
    for (let at = 0; at < phrase.samples.length; at++) sound[QUIET + at] = (phrase.samples[at] ?? 0) / 32768;
    // The whole pass sometimes writes nothing for a short phrase that the live pass does hear: that one is asked then, once.
    const live = phrase.samples.length <= LIVE_MAX_SAMPLES;
    answer = { text: wholePass(model, phrase.lang, sound) || (live ? livePass(model, phrase.lang, sound) : "") };
  } catch (error) {
    // Its kind and no more: what an error says may hold the words the engine had heard (one about JSON quotes them).
    answer = { failed: error instanceof Error ? error.name : "unknown" };
  }
  box.postMessage(answer);
});

box.postMessage({ ready: true } satisfies EngineAnswer);
