// The hearing box: a small service that turns what a reader says into words for DeepRead, so that readers' devices
// and the DeepRead server never run the speech engine. DeepRead sends it one phrase in each request (server/hear.ts).
// Nothing said is kept or logged here: no sound, no words, and no error that could hold them. Run it with
// hear-box/Dockerfile; started as `node server/hear-box.ts`, it reads its settings from the environment (see main
// below).
import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { createServer } from "node:https";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { HEAR_MAX_SECONDS, HEAR_RATE } from "../shared/hear.ts";
import type { HearLang } from "../shared/hear.ts";
import type { EngineAnswer, EnginePhrase, EngineStart } from "./hear-engine.ts";

/**
 * The model file that hears each language DeepRead can speak to (tinyasr's models.json names the same ones). A box
 * understands the languages whose file it has, so putting a file in its folder is all another language takes.
 */
export const MODEL_FILES: Record<HearLang, string> = {
  en: "en-ru-uk",
  bn: "bn",
  hi: "hi-mr-ur",
  ur: "hi-mr-ur",
  ar: "ar",
  es: "en-es-it-pt",
  fr: "fr-de",
  id: "id-ms",
  tr: "tr-az",
};

/** The languages a box can hear, each with its model file, given which files `has` says are there. */
export function modelsOf(has: (file: string) => boolean): Record<string, string> {
  return Object.fromEntries(Object.entries(MODEL_FILES).filter(([, file]) => has(file)));
}

/** The longest phrase, in bytes: two for each sample. */
const MAX_BYTES = HEAR_MAX_SECONDS * HEAR_RATE * 2;

/** The words of one phrase in `lang`. It is only called for a phrase whose turn has come. */
export type HearPhrase = (lang: string, samples: Int16Array) => Promise<string>;

/** Why a phrase was not heard, in words that never hold anything a reader said: they are all the box logs. */
export class EngineFailed extends Error {}

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

function reply(response: ServerResponse, status: number, body: string): void {
  response.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  response.end(body);
}

/** The phrase a request carries, or null when it is longer than a phrase may be, or the connection broke. */
function readPhrase(request: IncomingMessage): Promise<Buffer | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BYTES) request.destroy();
      else chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks)));
    // After `end` this says nothing new; before it, the phrase did not come whole.
    request.on("close", () => resolve(null));
  });
}

/**
 * The box's HTTP side. Every address but `/health` wants the token. `GET /hear` answers `{"languages": [...]}`, the
 * languages this box understands. `POST /hear?lang=bn` with one phrase as its body (16-bit samples, low byte first, one
 * channel, HEAR_RATE a second, at most HEAR_MAX_SECONDS) answers `{"text": "..."}`, empty when nothing was understood.
 * `atOnce` phrases are heard at the same time, as many as `hear` can take, and `maxWaiting` more wait in the order they
 * came; past that the box says it is busy, and DeepRead tells the reader. A phrase whose connection DeepRead closes
 * before its turn leaves the line and is not begun; one that has begun is finished, since the engine cannot be stopped
 * in the middle.
 */
export function hearBoxHandler(options: { token: string; languages: readonly string[]; hear: HearPhrase; atOnce: number; maxWaiting: number }): RequestListener {
  const expected = digest(`Bearer ${options.token}`);
  const offer = JSON.stringify({ languages: options.languages });
  let inBox = 0;
  let hearing = 0;
  const line: (() => void)[] = [];

  /**
   * A place among the phrases being heard: `came` says true as soon as there is one. `giveUp` takes a phrase that still
   * waits out of the line, and `came` then says false; for one whose place has come it does nothing.
   */
  function place(): { came: Promise<boolean>; giveUp(): void } {
    if (hearing < options.atOnce) {
      hearing++;
      return { came: Promise.resolve(true), giveUp: () => {} };
    }
    let say: (came: boolean) => void = () => {};
    const came = new Promise<boolean>((resolve) => (say = resolve));
    const turn = (): void => say(true);
    line.push(turn);
    return {
      came,
      giveUp: () => {
        const at = line.indexOf(turn);
        if (at < 0) return;
        line.splice(at, 1);
        say(false);
      },
    };
  }
  /** Gives the place to the phrase that has waited longest. */
  function leave(): void {
    const next = line.shift();
    if (next) next();
    else hearing--;
  }

  return async (request, response) => {
    const url = new URL(request.url ?? "/", "https://box");
    if (request.method === "GET" && url.pathname === "/health") return reply(response, 200, '{"ok":true}');
    if (url.pathname !== "/hear" || (request.method !== "GET" && request.method !== "POST")) return reply(response, 404, '{"error":"not_found"}');
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) return reply(response, 401, '{"error":"unauthorized"}');
    if (request.method === "GET") return reply(response, 200, offer);

    const lang = url.searchParams.get("lang") ?? "";
    if (!options.languages.includes(lang)) return reply(response, 400, '{"error":"unknown_language"}');
    // Said before the sound is read: Node lets the rest of such a body pass without keeping it.
    if (Number(request.headers["content-length"]) > MAX_BYTES) return reply(response, 413, '{"error":"too_long"}');
    const body = await readPhrase(request);
    // Longer than it said it was, or the connection broke: there is nobody to answer.
    if (!body) return;
    if (body.length === 0 || body.length % 2 !== 0) return reply(response, 400, '{"error":"invalid_body"}');

    if (inBox >= options.atOnce + options.maxWaiting) return reply(response, 503, '{"error":"busy"}');
    inBox++;
    const turn = place();
    // The connection closes when the answer is sent, or before that when DeepRead no longer waits for the phrase.
    response.once("close", turn.giveUp);
    if (request.socket.destroyed) turn.giveUp();
    try {
      // Given up: there is nobody to answer.
      if (!(await turn.came)) return;
      let text: string;
      try {
        // A copy in memory of its own, which the thread that hears it can be given whole: the body may lie at an odd
        // place in memory shared with others. Samples are read low byte first, as every machine this runs on does.
        text = await options.hear(lang, new Int16Array(new Uint8Array(body).buffer));
      } finally {
        leave();
      }
      reply(response, 200, JSON.stringify({ text }));
    } catch (error) {
      console.error(`could not hear a phrase: ${error instanceof EngineFailed ? error.message : "an error of another kind"}`);
      reply(response, 500, '{"error":"hear_failed"}');
    } finally {
      inBox--;
    }
  };
}

/**
 * How long a thread may take over one phrase before it is taken for stuck. The slowest phrase there is, 4 s of Bangla
 * in which the whole pass hears nothing so that the live pass is asked too, took one thread 5 s on the laptop this
 * was measured on (1 January 2027); a machine half as fast that is busy with other work besides is still well under
 * this. DeepRead stops waiting after 20 s.
 */
const STUCK_MS = 40_000;

/** What a thread says next; rejects when it stops or breaks instead. */
function next(thread: Worker): Promise<EngineAnswer> {
  return new Promise((resolve, reject) => {
    const over = (): void => {
      thread.off("message", said);
      thread.off("error", broke);
      thread.off("exit", stopped);
    };
    const said = (answer: EngineAnswer): void => (over(), resolve(answer));
    const broke = (error: Error): void => (over(), reject(error));
    const stopped = (): void => (over(), reject(new Error("it stopped")));
    thread.once("message", said);
    thread.once("error", broke);
    thread.once("exit", stopped);
  });
}

/**
 * The threads that hear: `threads` of them, each started by `start` and counted in only when it says it has loaded its
 * models. `hear` gives a phrase to one that is free, so it must not be asked for more phrases at once than there are
 * threads. A thread that fails on a phrase, stops, or is stuck on one past `stuckMs` fails that phrase only: it is
 * ended, since what is left in its memory cannot be trusted, and a new thread takes its place, for which the next
 * phrase waits if it must. `ready` settles when every thread has loaded, and rejects with the reason when one cannot.
 */
export function createEngines(options: { threads: number; start: () => Worker; stuckMs?: number }): { ready: Promise<void>; hear: HearPhrase; close(): Promise<void> } {
  const stuckMs = options.stuckMs ?? STUCK_MS;
  const running = new Set<Worker>();

  function thread(): Promise<Worker> {
    const started = options.start();
    running.add(started);
    // Kept for as long as the thread lives: one that breaks while no phrase listens to it must not take the box down.
    started.on("error", () => {});
    started.on("exit", () => running.delete(started));
    const loaded = next(started)
      .then((answer) => {
        if ("ready" in answer) return started;
        throw new Error("it answered before it had loaded its models");
      })
      // Nothing has been said to a thread that is still loading, so its reason is safe to tell: it names a file or a setting.
      .catch((error: Error) => {
        void started.terminate();
        throw new EngineFailed(`a thread of the speech engine could not start: ${error.message}`);
      });
    // Whoever is given this thread hears why it did not start; until then nobody does.
    loaded.catch(() => {});
    return loaded;
  }

  const free: Promise<Worker>[] = Array.from({ length: options.threads }, thread);

  return {
    ready: Promise.all(free).then(() => {}),
    async hear(lang, samples) {
      const mine = free.pop();
      if (!mine) throw new EngineFailed("no thread of the speech engine is free");
      let hearer: Worker;
      try {
        hearer = await mine;
        // It stopped while it was idle.
        if (!running.has(hearer)) hearer = await thread();
      } catch (error) {
        free.push(thread());
        throw error;
      }
      let stuck = false;
      const timer = setTimeout(() => {
        stuck = true;
        void hearer.terminate();
      }, stuckMs);
      try {
        const said = next(hearer);
        hearer.postMessage({ lang, samples } satisfies EnginePhrase, [samples.buffer as ArrayBuffer]);
        const answer = await said;
        if (!("text" in answer)) throw new EngineFailed("failed" in answer ? `the speech engine failed (${answer.failed})` : "the speech engine answered out of turn");
        free.push(Promise.resolve(hearer));
        return answer.text;
      } catch (error) {
        void hearer.terminate();
        free.push(thread());
        if (error instanceof EngineFailed) throw error;
        // What a thread says as it breaks is not passed on: by now it has heard the phrase.
        throw new EngineFailed(stuck ? `the speech engine was stuck on a phrase for ${stuckMs / 1000} s` : "a thread of the speech engine stopped");
      } finally {
        clearTimeout(timer);
      }
    },
    async close() {
      await Promise.all([...running].map((one) => one.terminate()));
    },
  };
}

/** A setting that counts something: a whole number, 1 or more. */
function count(name: string, otherwise: number): number {
  const value = Number(process.env[name] ?? otherwise);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number, 1 or more.`);
  return value;
}

/**
 * HEAR_TOKEN (32 characters or more, the same as DeepRead's DEEPREAD_HEAR_TOKEN), HEAR_TLS_KEY and HEAR_TLS_CERT
 * (files: what a reader says only travels encrypted), HEAR_PORT (8444), HEAR_THREADS (2: how many phrases are heard at
 * the same time), HEAR_HOST (every address of the machine; 127.0.0.1 for a box on DeepRead's own machine) and
 * HEAR_FILES (the folder of the engine and its models, hear-box/files beside this program).
 */
async function main(): Promise<void> {
  const token = process.env.HEAR_TOKEN ?? "";
  if (token.length < 32) throw new Error("HEAR_TOKEN must be 32 characters or more.");
  const key = readFileSync(process.env.HEAR_TLS_KEY ?? "", "utf8");
  const cert = readFileSync(process.env.HEAR_TLS_CERT ?? "", "utf8");
  const port = Number(process.env.HEAR_PORT ?? 8444);
  const host = process.env.HEAR_HOST?.trim() || undefined;
  const threads = count("HEAR_THREADS", 2);
  const files = resolve(process.env.HEAR_FILES?.trim() || fileURLToPath(new URL("../hear-box/files", import.meta.url)));
  for (const needed of ["tinyasr.wasm", "silero_vad.onnx.gz"]) {
    if (!existsSync(join(files, needed))) throw new Error(`${needed} is not in ${files}. Fetch the engine's files with hear-box/fetch-files.mjs.`);
  }
  const models = modelsOf((file) => existsSync(join(files, `${file}.tzf.gz`)));
  const languages = Object.keys(models);
  if (languages.length === 0) throw new Error(`There is no model file in ${files}, so the box would understand no language.`);

  const began = performance.now();
  const engines = createEngines({ threads, start: () => new Worker(new URL("./hear-engine.ts", import.meta.url), { workerData: { files, models } satisfies EngineStart }) });
  // Every model on every thread before the first phrase: a reader never waits for one to load, and a box that has too
  // little memory for its models says so now and not on the day the last language is first spoken.
  await engines.ready;
  // Three phrases wait for each that is heard: a phrase is a few seconds of sound and takes under a second, so the last
  // in the line still has its words in about the time it took to say them.
  const handler = hearBoxHandler({ token, languages, hear: engines.hear, atOnce: threads, maxWaiting: 3 * threads });
  const server = createServer({ key, cert }, handler);
  // DeepRead keeps its connection open between phrases, which can be minutes apart. Node lets an idle connection go
  // after 5 s, and one closed just as DeepRead sends the next phrase on it fails that phrase.
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  server.listen(port, host, () => {
    const loaded = `${((performance.now() - began) / 1000).toFixed(1)} s to load, ${Math.round(process.memoryUsage().rss / 1024 / 1024)} MB in use`;
    console.log(`The hearing box listens on port ${port} and understands ${languages.join(", ")}, ${threads} phrases at a time (${loaded}).`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`The hearing box could not start. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
