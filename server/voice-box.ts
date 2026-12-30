// The voice box: a small service on a machine of its own that reads the natural voice for DeepRead, so that readers'
// devices and the DeepRead server never run the voice model. DeepRead sends it a sentence in each request
// (server/voice.ts) and keeps each clip with the book, so the box makes a sentence only once. Run it with
// voice-box/Dockerfile; started as `node server/voice-box.ts`, it reads its settings from the environment (see main
// below).
import { spawn } from "node:child_process";
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, RequestListener, ServerResponse } from "node:http";
import { createServer } from "node:https";
import { availableParallelism } from "node:os";
import { fileURLToPath } from "node:url";
import { makeClip, VOICE_MAKE } from "../shared/speech-audio.ts";
import type { Speak } from "../shared/speech-audio.ts";

/**
 * An MP3 in the making. It is started when its sentence is, before there is any sound: the program that packs it takes
 * longer to start than to pack a sentence, so this way it is up by the time the voice is done. `of` gives it the sound
 * and answers the MP3; `drop` lets it go when there will be no sound.
 */
export type Mp3 = { of(audio: Float32Array, sampleRate: number): Promise<Buffer>; drop(): void };

/** A sentence, with room for a long one; the same limit as DeepRead's own route. */
const MAX_TEXT = 1200;
const MAX_BODY = 8 * 1024;

const digest = (value: string): Buffer => createHash("sha256").update(value).digest();

/** Answers with `body`: JSON, unless `headers` name another type. */
function reply(response: ServerResponse, status: number, body: string | Buffer, headers: Record<string, string> = {}): void {
  response.writeHead(status, { "content-type": "application/json", ...headers, "content-length": Buffer.byteLength(body) });
  response.end(body);
}

function readBody(request: IncomingMessage): Promise<string | null> {
  return new Promise((resolve) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        resolve(null);
        request.destroy();
      } else chunks.push(chunk);
    });
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", () => resolve(null));
  });
}

/**
 * The box's HTTP side: `POST /clip` with `{"text", "speed"}` and the token answers an MP3 of the sentence, and in
 * `x-voice-make` how this box makes a clip sound (VOICE_MAKE), so a DeepRead that is newer or older than the box does
 * not keep its clips as its own; `GET /health` answers when the box is up. `atOnce` sentences have a place at the same
 * time: as many as `speak` can read at once and no more, or a finished sentence's answer waits behind the next one's
 * reading (see `main`). The rest wait in the order they came; which sentence is sent when is DeepRead's to say, and
 * every answer about a sentence tells it in `x-voice-places` how many the box makes at once, so it sends no more than
 * that. A sentence whose connection DeepRead closes before it has begun leaves the line and is not made; one that has
 * begun is finished. At most `maxQueue` are in the box, made or waiting: past that it says it is busy and the reader's
 * own device voice reads instead.
 */
export function voiceBoxHandler(options: { token: string; speak: Speak; startMp3: () => Mp3; maxQueue: number; atOnce: number }): RequestListener {
  const expected = digest(`Bearer ${options.token}`);
  const places = { "x-voice-places": String(options.atOnce) };
  let inBox = 0;
  let making = 0;
  const line: (() => void)[] = [];

  /**
   * A place among the sentences being made: `came` says true as soon as there is one. `giveUp` takes a sentence that
   * still waits out of the line, and `came` then says false; for one whose place has come it does nothing.
   */
  function place(): { came: Promise<boolean>; giveUp(): void } {
    if (making < options.atOnce) {
      making++;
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
  /** Gives the place to the sentence that has waited longest. */
  function leave(): void {
    const next = line.shift();
    if (next) next();
    else making--;
  }

  /** The MP3 of a sentence that has its place. */
  async function clip(text: string, speed: number): Promise<Buffer> {
    try {
      const mp3 = options.startMp3();
      try {
        const made = await makeClip(text, speed, options.speak);
        return await mp3.of(made.audio, made.sampleRate);
      } catch (error) {
        mp3.drop();
        throw error;
      }
    } finally {
      leave();
    }
  }

  return async (request, response) => {
    if (request.method === "GET" && request.url === "/health") return reply(response, 200, '{"ok":true}');
    if (request.method !== "POST" || request.url !== "/clip") return reply(response, 404, '{"error":"not_found"}');
    if (!timingSafeEqual(digest(request.headers.authorization ?? ""), expected)) return reply(response, 401, '{"error":"unauthorized"}');

    const raw = await readBody(request);
    let body: unknown = null;
    try {
      body = raw === null ? null : JSON.parse(raw);
    } catch {
      body = null;
    }
    const fields = typeof body === "object" && body !== null ? (body as Record<string, unknown>) : {};
    const text = typeof fields.text === "string" ? fields.text.trim() : "";
    const speed = typeof fields.speed === "number" ? fields.speed : Number.NaN;
    if (!text || text.length > MAX_TEXT || !(speed >= 0.5 && speed <= 2)) return reply(response, 400, '{"error":"invalid_body"}', places);

    if (inBox >= options.maxQueue) return reply(response, 503, '{"error":"busy"}', places);
    inBox++;
    const turn = place();
    // The connection closes when the answer is sent, or before that when DeepRead no longer wants the sentence.
    response.once("close", turn.giveUp);
    if (request.socket.destroyed) turn.giveUp();
    try {
      // Given up: there is nobody to answer.
      if (!(await turn.came)) return;
      reply(response, 200, await clip(text, speed), { "content-type": "audio/mpeg", "x-voice-make": VOICE_MAKE, ...places });
    } catch (error) {
      console.error("could not read a sentence:", error);
      reply(response, 500, '{"error":"voice_failed"}', places);
    } finally {
      inBox--;
    }
  };
}

const MODEL = "onnx-community/Kokoro-82M-v1.0-ONNX";

/**
 * Kokoro-82M on this machine's CPU, loaded once and warmed up so the first reader does not pay for it; with the voice,
 * the sample rate of its sound. It works with `threads` threads whatever the machine has. Left to itself the model's
 * runtime takes a thread for every core, and on a machine that also does other work each step then waits for the
 * slowest of them (docs/self-hosting.md). The samples are not the same at every count: 4 and 8 threads give one set,
 * 12 and more another, which differs from it about 30 dB under the clip's own level.
 */
async function loadVoice(threads: number): Promise<{ speak: Speak; sampleRate: number }> {
  type Loads = { from_pretrained(model: string, options?: Record<string, unknown>): Promise<unknown> };
  type Voice = { generate(text: string, options: { voice: string; speed: number }): Promise<{ audio: Float32Array; sampling_rate: number }> };
  // Named in variables: the packages are installed only in the voice box's image, not with DeepRead.
  const voiceLibrary = "kokoro-js";
  const modelLibrary = "@huggingface/transformers";
  const { KokoroTTS } = (await import(voiceLibrary)) as { KokoroTTS: new (model: unknown, tokenizer: unknown) => Voice };
  const { StyleTextToSpeech2Model, AutoTokenizer } = (await import(modelLibrary)) as { StyleTextToSpeech2Model: Loads; AutoTokenizer: Loads };
  // What KokoroTTS.from_pretrained does, which itself hands the model no session options (kokoro-js 1.2.1).
  const [model, tokenizer] = await Promise.all([
    StyleTextToSpeech2Model.from_pretrained(MODEL, { dtype: "fp32", device: "cpu", session_options: { intraOpNumThreads: threads } }),
    AutoTokenizer.from_pretrained(MODEL),
  ]);
  const tts = new KokoroTTS(model, tokenizer);
  const speak: Speak = async (text, speed) => {
    const made = await tts.generate(text, { voice: "af_heart", speed });
    return { audio: made.audio, sampleRate: made.sampling_rate };
  };
  const ready = await speak("The voice box is ready.", 1);
  return { speak, sampleRate: ready.sampleRate };
}

/**
 * ffmpeg turns the samples into an MP3 every browser plays: mono, 48 kbps, about 0.4 MB a minute. At 32 kbps the
 * encoder throws away everything above 10 kHz, where much of an "s" and an "f" is; at 48 it keeps the whole voice, and
 * more bits than that take the owner's room for books for a gain nobody has heard. Another bitrate is another sound:
 * it needs a new VOICE_MAKE (shared/speech-audio.ts), or the clips kept at this one are sent as the new ones.
 * Started for sound at `sampleRate`, the voice's own, it waits for the sound (see Mp3): on the busy machine ffmpeg
 * took 0.15 s to start and 0.05 to 0.1 s to pack a sentence.
 */
function startFfmpeg(sampleRate: number): Mp3 {
  const ffmpeg = spawn("ffmpeg", ["-v", "error", "-f", "f32le", "-ar", String(sampleRate), "-ac", "1", "-i", "pipe:0", "-codec:a", "libmp3lame", "-b:a", "48k", "-f", "mp3", "pipe:1"]);
  const out: Buffer[] = [];
  let errors = "";
  const packed = new Promise<Buffer>((resolve, reject) => {
    ffmpeg.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    ffmpeg.stderr.on("data", (chunk: Buffer) => (errors += chunk.toString()));
    ffmpeg.on("error", reject);
    ffmpeg.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exited ${code}: ${errors.slice(0, 300)}`))));
  });
  // One that fails while it waits has nobody to tell yet (`of` will hear it), and one that was dropped has nobody at all.
  packed.catch(() => {});
  // The sound could not be written to an ffmpeg that has gone: `packed` says why it went.
  ffmpeg.stdin.on("error", () => {});
  return {
    of(audio, rate) {
      if (rate !== sampleRate) {
        ffmpeg.kill();
        return startFfmpeg(rate).of(audio, rate);
      }
      ffmpeg.stdin.end(Buffer.from(audio.buffer, audio.byteOffset, audio.byteLength));
      return packed;
    },
    drop: () => void ffmpeg.kill(),
  };
}

/** A setting that counts something: a whole number, 1 or more. */
function count(name: string, otherwise: number): number {
  const value = Number(process.env[name] ?? otherwise);
  if (!Number.isInteger(value) || value < 1) throw new Error(`${name} must be a whole number, 1 or more.`);
  return value;
}

/**
 * VOICE_TOKEN (32 characters or more, the same as DeepRead's DEEPREAD_VOICE_TOKEN), VOICE_TLS_KEY and VOICE_TLS_CERT
 * (files: the sentence is the book's text, so it only travels encrypted), VOICE_PORT (8443), VOICE_QUEUE (16),
 * VOICE_THREADS (8, or the machine's cores when it has fewer).
 */
async function main(): Promise<void> {
  const token = process.env.VOICE_TOKEN ?? "";
  if (token.length < 32) throw new Error("VOICE_TOKEN must be 32 characters or more.");
  const key = readFileSync(process.env.VOICE_TLS_KEY ?? "", "utf8");
  const cert = readFileSync(process.env.VOICE_TLS_CERT ?? "", "utf8");
  const port = Number(process.env.VOICE_PORT ?? 8443);
  const maxQueue = Number(process.env.VOICE_QUEUE ?? 16);
  const threads = count("VOICE_THREADS", Math.min(8, availableParallelism()));
  // One sentence at a time. The model's runtime does its work inside the call that starts it (onnxruntime-node 1.21:
  // `run` is a plain call in `setImmediate`), so while a sentence is read this process does nothing else: it reads no
  // second one, does not answer `/health` and does not send an MP3 that is ready. With two places the second sentence
  // was done no sooner than by waiting its turn, and the first one's answer went out 2 to 3 s late.
  // SHORTCUT: one voice in this process. A voice for each place, in threads or processes of their own, when a sentence
  // a reader waits for has to overtake one made ahead: about 0.9 GB more for each.
  const atOnce = 1;
  const voice = await loadVoice(threads);
  const server = createServer({ key, cert }, voiceBoxHandler({ token, speak: voice.speak, startMp3: () => startFfmpeg(voice.sampleRate), maxQueue, atOnce }));
  // DeepRead keeps its connection open between sentences, which can be many seconds apart. Node lets an idle connection
  // go after 5 s, and one closed just as DeepRead sends the next sentence on it fails that sentence (DeepRead then asks
  // again on a new connection, which costs a handshake across the network).
  server.keepAliveTimeout = 120_000;
  server.headersTimeout = 125_000;
  server.listen(port, () => {
    console.log(`The voice box reads on port ${port}, one sentence at a time on ${threads} threads.`);
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((error: unknown) => {
    console.error(`The voice box could not start. ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  });
}
