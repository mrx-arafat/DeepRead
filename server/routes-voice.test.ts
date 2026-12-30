// Functional test of the natural voice over HTTP: real routes and real disk storage in a temp dir, with the PDF parser
// and the voice box replaced by fakes (no network, no model).
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VOICE_MAKE } from "../shared/speech-audio.ts";
import type { ApiError, ParsedBook } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import type { ParsePdf } from "./deps.ts";
import { createLibrary } from "./library.ts";
import type { Library } from "./library.ts";
import { createProfiles } from "./profiles.ts";
import { VOICE_MEMORY_BYTES } from "./routes-voice.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";
import { VoiceUnavailable } from "./voice.ts";
import type { Voice, VoiceClip } from "./voice.ts";

const book: ParsedBook = {
  title: "Heart of Darkness",
  author: "Joseph Conrad",
  pageCount: 2,
  warnings: [],
  chapters: [
    {
      id: "c1",
      title: "The Thames",
      startPage: 1,
      endPage: 2,
      blocks: [
        { id: "c1-b1", type: "paragraph", text: "The Nellie, a cruising yawl, swung to her anchor.", page: 1 },
        { id: "c1-b2", type: "paragraph", text: "The Nellie swung to her anchor. The sea-reach of the Thames.", page: 1 },
        { id: "c1-b3", type: "paragraph", text: "The flood had made, the wind was nearly calm—and being bound down the river, we waited.", page: 2 },
        { id: "c1-b4", type: "paragraph", text: 'He said: "... " and was silent.', page: 2 },
        { id: "c1-b5", type: "paragraph", text: "The river12 ran past 3 towns.", page: 2, noteRefs: [{ start: 9, end: 11, target: "c1-b6" }] },
        { id: "c1-b6", type: "paragraph", format: "footnote", text: "12 From the log.", page: 2 },
      ],
    },
    // Enough sentences of their own to run past what one reader may have made at once.
    { id: "c2", title: "II", startPage: 2, endPage: 2, blocks: Array.from({ length: 61 }, (_, at) => ({ id: `c2-b${at}`, type: "paragraph" as const, text: `Sentence ${at} of the river.`, page: 2 })) },
  ],
};

const fakeParsePdf: ParsePdf = async (path) => JSON.parse((await readFile(path, "utf8")).split("\n")[1] ?? "") as ParsedBook;
const noLlm = {} as Ai;
const mp3Of = (text: string, speed: number) => Buffer.from(`ID3 ${speed} ${text}`);
/** The name this DeepRead keeps a clip under (routes-voice.ts). */
const keyOf = (text: string, speed: number) => createHash("sha256").update(`kokoro-82m/af_heart/${VOICE_MAKE}\n${speed}\n${text}`).digest("hex");
/** Long enough for the server to do everything it can without the voice box answering. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 30));

/** A voice box that holds each sentence until the test lets it go, as a slow one does. */
function slowBox() {
  const texts: string[] = [];
  const held: Array<() => void> = [];
  const box: Voice = {
    clip: (text, speed) =>
      new Promise<VoiceClip>((resolve) => {
        texts.push(text);
        held.push(() => resolve({ mp3: mp3Of(text, speed), make: VOICE_MAKE, places: 1 }));
      }),
  };
  return { box, texts, letGo: () => held.shift()?.() };
}

describe("the natural voice from the server", () => {
  let dataDir: string;
  let library: Library;
  let asked: Array<{ text: string; speed: number }>;
  let down: boolean;
  /** How the voice box says it makes a clip sound. */
  let make: string;
  const voice: Voice = {
    async clip(text, speed) {
      asked.push({ text, speed });
      if (down) throw new VoiceUnavailable("the voice box did not answer");
      return { mp3: mp3Of(text, speed), make, places: 1 };
    },
  };
  let app: Hono<AppEnv>;
  const appWith = (box: Voice | undefined) => createApp({ library, parsePdf: fakeParsePdf, renderCover: async () => null, llm: noLlm, quickTranslate: async (text) => text, voice: box });

  const addBook = async (): Promise<string> => {
    const form = new FormData();
    form.set("file", new File([`%PDF-1.4\n${JSON.stringify(book)}`], "book.pdf", { type: "application/pdf" }));
    return ((await (await app.request("/api/books", { method: "POST", body: form })).json()) as { id: string }).id;
  };
  const post = (path: string, body: unknown, on: Hono<AppEnv>, cookie = "") =>
    on.request(path, { method: "POST", headers: { "content-type": "application/json", ...(cookie && { cookie }) }, body: JSON.stringify(body) });
  const speak = (id: string, body: unknown, on: Hono<AppEnv> = app, cookie = "") => post(`/api/books/${id}/voice`, body, on, cookie);
  /** The reader's page sends the sentences it will come to. */
  const ahead = (id: string, body: unknown, on: Hono<AppEnv> = app, cookie = "") => post(`/api/books/${id}/voice/ahead`, body, on, cookie);
  const heard = async (answer: Response | Promise<Response>) => Buffer.from(await (await answer).arrayBuffer()).toString();

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-voice-test-"));
    library = createLibrary(dataDir);
    asked = [];
    down = false;
    make = VOICE_MAKE;
    app = appWith(voice);
  });

  afterEach(async () => {
    vi.useRealTimers();
    // A clip is kept just after the reader has it, so a save may still be under way: retry until the folder is empty.
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("should say whether this server reads the natural voice", async () => {
    expect(await (await app.request("/api/voice")).json()).toEqual({ server: true });
    expect(await (await appWith(undefined).request("/api/voice")).json()).toEqual({ server: false });
  });

  it("should read a sentence of the reader's book as an MP3, and make each sentence only once for everyone", async () => {
    const id = await addBook();
    const bookBytes = (await library.usage()).used;
    const sentence = { text: "The Nellie, a cruising yawl, swung to her anchor.", speed: 1 };

    const first = await speak(id, sentence);
    expect(first.status).toBe(200);
    expect(first.headers.get("content-type")).toBe("audio/mpeg");
    expect(Buffer.from(await first.arrayBuffer())).toEqual(mp3Of(sentence.text, 1));

    // Kept with the book, just after the reader has it: asked again, also after DeepRead starts again, the voice box is not.
    await vi.waitFor(async () => expect((await library.usage()).used).toBeGreaterThan(bookBytes));
    library = createLibrary(dataDir);
    const again = await speak(id, sentence, appWith(voice));
    expect(Buffer.from(await again.arrayBuffer())).toEqual(mp3Of(sentence.text, 1));
    expect(asked).toEqual([sentence]);

    // Another speed is another clip.
    await speak(id, { ...sentence, speed: 1.5 });
    expect(asked).toEqual([sentence, { ...sentence, speed: 1.5 }]);
  });

  it("should never send a clip kept before the sound of clips changed as a new one, nor remove it", async () => {
    const id = await addBook();
    const text = "The sea-reach of the Thames.";
    // As the first make of clips was kept (the name it was kept under had the voice, the speed and the text in it).
    const oldKey = createHash("sha256").update(`kokoro-82m/af_heart/1\n1\n${text}`).digest("hex");
    await library.writeVoice(id, oldKey, Buffer.from("a clip of the first make"));

    const answer = await speak(id, { text, speed: 1 });
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(mp3Of(text, 1));
    expect(asked).toEqual([{ text, speed: 1 }]);
    expect((await library.readVoice(id, oldKey))?.toString()).toBe("a clip of the first make");
  });

  it("should read but not keep a clip from a voice box that makes clips another way than this DeepRead", async () => {
    const id = await addBook();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    make = "1";
    const kept = vi.fn(library.writeVoice);
    library = { ...library, writeVoice: kept };
    app = appWith(voice);
    const sentence = { text: "The sea-reach of the Thames.", speed: 1 };
    const coming = ["Sentence 0 of the river.", "Sentence 1 of the river."];

    // Of a reader's list only the first is made: it is not kept, so the rest would be made twice.
    expect(await (await ahead(id, { texts: coming, speed: 1 })).json()).toEqual({ queued: 2 });
    await vi.waitFor(() => expect(asked).toHaveLength(1));
    await settled();
    expect(asked).toEqual([{ text: coming[0], speed: 1 }]);

    expect(Buffer.from(await (await speak(id, sentence)).arrayBuffer())).toEqual(mp3Of(sentence.text, 1));
    expect(Buffer.from(await (await speak(id, sentence)).arrayBuffer())).toEqual(mp3Of(sentence.text, 1));
    // Asked of the box both times: nothing of its make is kept under this DeepRead's name, in memory either.
    expect(asked.slice(1)).toEqual([sentence, sentence]);
    expect(kept).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    // And a list sent now is not begun.
    expect(await (await ahead(id, { texts: coming, speed: 1 })).json()).toEqual({ queued: 0 });
    await settled();
    expect(asked).toHaveLength(3);
    warn.mockRestore();
  });

  it("should answer as soon as the voice box does, without waiting for the clip to be kept", async () => {
    const id = await addBook();
    // Storage that never finishes keeping a clip, as a far-away store might on a slow day.
    library = { ...library, writeVoice: () => new Promise<void>(() => {}) };
    app = appWith(voice);

    const answer = await speak(id, { text: "The Nellie swung to her anchor.", speed: 1 });
    expect(answer.status).toBe(200);
    expect(Buffer.from(await answer.arrayBuffer())).toEqual(mp3Of("The Nellie swung to her anchor.", 1));
  });

  it("should let go of a book's clips when the book is removed", async () => {
    const id = await addBook();
    await speak(id, { text: "The Nellie swung to her anchor.", speed: 1 });
    await app.request(`/api/books/${id}`, { method: "DELETE" });
    expect((await speak(id, { text: "The Nellie swung to her anchor.", speed: 1 })).status).toBe(404);
    expect((await library.usage()).used).toBe(0);
  });

  it("should say the voice is unavailable, keeping nothing, when the voice box cannot answer", async () => {
    const id = await addBook();
    down = true;
    const failed = await speak(id, { text: "The sea-reach of the Thames.", speed: 1 });
    expect(failed.status).toBe(503);
    expect(((await failed.json()) as ApiError).error).toBe("voice_unavailable");

    down = false;
    expect((await speak(id, { text: "The sea-reach of the Thames.", speed: 1 })).status).toBe(200);
    expect(asked).toHaveLength(2);
  });

  it("should answer a sentence wanted now within 50 seconds, and keep the clip the voice box makes after that", async () => {
    const { box, texts, letGo } = slowBox();
    const slow = appWith(box);
    const id = await addBook();
    const sentence = { text: "The Nellie, a cruising yawl, swung to her anchor.", speed: 1 };

    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let answered = false;
    const waiting = Promise.resolve(speak(id, sentence, slow)).finally(() => (answered = true));
    await vi.waitFor(() => expect(texts).toEqual([sentence.text]));
    await vi.advanceTimersByTimeAsync(49_000);
    expect(answered).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);
    const late = await waiting;
    expect(late.status).toBe(503);
    expect(((await late.json()) as ApiError).error).toBe("voice_unavailable");
    vi.useRealTimers();

    // The box had the sentence and finishes it: asked again, it is there, and the box is not asked a second time.
    letGo();
    expect(await heard(speak(id, sentence, slow))).toBe(mp3Of(sentence.text, 1).toString());
    expect(texts).toEqual([sentence.text]);
  });

  it("should refuse what is not a sentence of a book the reader has", async () => {
    const id = await addBook();
    expect((await speak("no-such-book-00000000", { text: "Hello.", speed: 1 })).status).toBe(404);
    expect((await speak(id, { text: "   ", speed: 1 })).status).toBe(400);
    expect((await speak(id, { text: "x".repeat(1201), speed: 1 })).status).toBe(400);
    expect((await speak(id, { text: "Hello.", speed: 3 })).status).toBe(400);
    expect((await speak(id, { text: "Hello." })).status).toBe(400);
    expect(asked).toEqual([]);
  });

  it("should read only the book's own text, as the reader sends it, and nothing else", async () => {
    const id = await addBook();
    // Anything else is refused before the voice box is asked: it is no reader of other text, and clips fill the owner's space.
    for (const text of ["Buy cheap watches now.", "The Nellie swung to the moon.", "to her anchor. The Nellie swung", "he Nellie", "x", "!!!"]) {
      const refused = await speak(id, { text, speed: 1 });
      expect(refused.status).toBe(422);
      expect(((await refused.json()) as ApiError).error).toBe("not_in_book");
    }
    expect(asked).toEqual([]);

    // What the reader sends (src/reader/useListen.ts): a sentence, its joining dash said as a comma (voicing.ts), the
    // rest of one from a word after a pause, and a chapter's title, read before its text.
    const sent = [
      "The flood had made, the wind was nearly calm, and being bound down the river, we waited.",
      "being bound down the river, we waited.",
      "The sea-reach of the Thames.",
      "The Thames",
      // A sentence with no words in it, as the segmenter cuts some quotations.
      '"...',
    ];
    for (const text of sent) expect((await speak(id, { text, speed: 1 })).status).toBe(200);
    expect(asked.map((one) => one.text)).toEqual(sent);
  });

  it("accepts speech with linked footnote digits omitted and still checks ordinary numbers", async () => {
    const id = await addBook();
    expect((await speak(id, { text: "The river ran past 3 towns.", speed: 1 })).status).toBe(200);
    expect((await speak(id, { text: "The river ran past towns.", speed: 1 })).status).toBe(422);
  });

  it("should make only so many new sentences for one reader at a time, and still send the ones already made", async () => {
    const id = await addBook();
    for (let at = 0; at < 60; at++) expect((await speak(id, { text: `Sentence ${at} of the river.`, speed: 1 })).status).toBe(200);
    const over = await speak(id, { text: "Sentence 60 of the river.", speed: 1 });
    expect(over.status).toBe(429);
    expect(((await over.json()) as ApiError).error).toBe("voice_busy");
    expect(asked).toHaveLength(60);
    // A sentence already made is sent as it is, without counting.
    await vi.waitFor(async () => expect((await speak(id, { text: "Sentence 0 of the river.", speed: 1 })).status).toBe(200));
    expect(asked).toHaveLength(60);
  });

  it("should make the coming sentences one after another, keep them, and send each from memory when its turn comes", async () => {
    const id = await addBook();
    const bookBytes = (await library.usage()).used;
    const reads = vi.fn(library.readVoice);
    library = { ...library, readVoice: reads };
    app = appWith(voice);
    const first = "The Nellie swung to her anchor.";
    const second = "The sea-reach of the Thames.";

    // What is not in the book, or is there twice, is left out and not refused.
    const answer = await ahead(id, { texts: [first, "Buy cheap watches now.", second, first, "  "], speed: 1 });
    expect(answer.status).toBe(202);
    expect(await answer.json()).toEqual({ queued: 2 });
    await vi.waitFor(() => expect(asked).toEqual([{ text: first, speed: 1 }, { text: second, speed: 1 }]));
    await vi.waitFor(async () => expect((await library.usage()).used).toBeGreaterThan(bookBytes));

    // The reader comes to the sentence: it is sent without the voice box and without the place the books are kept.
    const looked = reads.mock.calls.length;
    expect(await heard(speak(id, { text: second, speed: 1 }))).toBe(mp3Of(second, 1).toString());
    expect(reads).toHaveBeenCalledTimes(looked);
    expect(asked).toHaveLength(2);
  });

  it("should send a kept sentence from memory, not from where the books are kept, once it was read or is in the reader's list", async () => {
    const id = await addBook();
    const read = "The Nellie swung to her anchor.";
    const coming = "The sea-reach of the Thames.";
    await library.writeVoice(id, keyOf(read, 1), Buffer.from("the kept clip"));
    await library.writeVoice(id, keyOf(coming, 1), Buffer.from("the coming clip"));
    // The place the books are kept may be far away (R2): every read of it is a wait for the listener.
    const reads = vi.fn(library.readVoice);
    library = { ...library, readVoice: reads };
    app = appWith(voice);

    expect(await heard(speak(id, { text: read, speed: 1 }))).toBe("the kept clip");
    expect(await heard(speak(id, { text: read, speed: 1 }))).toBe("the kept clip");
    expect(reads).toHaveBeenCalledTimes(1);

    // A sentence of the reader's list is brought into memory before its turn.
    await ahead(id, { texts: [read, coming], speed: 1 });
    await vi.waitFor(() => expect(reads).toHaveBeenCalledTimes(2));
    await settled();
    expect(await heard(speak(id, { text: coming, speed: 1 }))).toBe("the coming clip");
    expect(reads).toHaveBeenCalledTimes(2);
    expect(asked).toEqual([]);
  });

  it("should keep only so many bytes of clips in memory, letting the oldest go", async () => {
    const id = await addBook();
    // Clips of 1 MB that are kept nowhere else, so one that has left memory is asked of the voice box again.
    const large: Voice = {
      async clip(text, speed) {
        asked.push({ text, speed });
        return { mp3: Buffer.alloc(1024 * 1024, text), make: VOICE_MAKE, places: 1 };
      },
    };
    library = { ...library, writeVoice: async () => {} };
    app = appWith(large);
    const fits = VOICE_MEMORY_BYTES / (1024 * 1024);

    for (let at = 0; at <= fits; at++) expect((await speak(id, { text: `Sentence ${at} of the river.`, speed: 1 })).status).toBe(200);
    expect(asked).toHaveLength(fits + 1);
    // The newest is in memory, and the oldest has made room for it.
    await speak(id, { text: `Sentence ${fits} of the river.`, speed: 1 });
    expect(asked).toHaveLength(fits + 1);
    await speak(id, { text: "Sentence 0 of the river.", speed: 1 });
    expect(asked).toHaveLength(fits + 2);
  });

  it("should make only so many sentences ahead for one reader, and still the one they want now", async () => {
    const id = await addBook();
    const texts = Array.from({ length: 61 }, (_, at) => `Sentence ${at} of the river.`);

    await ahead(id, { texts: texts.slice(0, 40), speed: 1 });
    await vi.waitFor(() => expect(asked).toHaveLength(40));
    // The list has its own bound, as many as a reader may have made by asking: the 61st is not made ahead.
    await ahead(id, { texts: texts.slice(40), speed: 1 });
    await vi.waitFor(() => expect(asked).toHaveLength(60));
    await settled();
    expect(asked).toHaveLength(60);

    // The list did not use up what the reader may ask for now.
    expect((await speak(id, { text: texts[60], speed: 1 })).status).toBe(200);
    expect(asked).toHaveLength(61);
  });

  it("should stop a reader's list when their page sends an empty one, and refuse a list that is not one", async () => {
    const id = await addBook();
    const { box, texts, letGo } = slowBox();
    app = appWith(box);
    await ahead(id, { texts: ["Sentence 0 of the river.", "Sentence 1 of the river.", "Sentence 2 of the river."], speed: 1 });
    await vi.waitFor(() => expect(texts).toHaveLength(1));

    // The reader pressed Stop. The page need not say at what speed nothing is read.
    const stopped = await ahead(id, { texts: [] });
    expect(stopped.status).toBe(202);
    expect(await stopped.json()).toEqual({ queued: 0 });
    letGo();
    await settled();
    expect(texts).toEqual(["Sentence 0 of the river."]);

    const refused = [
      { texts: Array.from({ length: 41 }, (_, at) => `Sentence ${at} of the river.`), speed: 1 },
      { texts: ["x".repeat(1201)], speed: 1 },
      { texts: "Sentence 1 of the river.", speed: 1 },
      { texts: ["Sentence 1 of the river.", 2], speed: 1 },
      { texts: ["Sentence 1 of the river."], speed: 3 },
      { speed: 1 },
    ];
    for (const body of refused) expect((await ahead(id, body)).status).toBe(400);
    expect((await ahead("no-such-book-00000000", { texts: ["Sentence 1 of the river."], speed: 1 })).status).toBe(404);
    await settled();
    expect(texts).toHaveLength(1);
  });

  it("should read a shared book to the reader it is shared with, in its owner's space, and stop when the share ends", async () => {
    const passkey = "a long admin passkey for tests, ".repeat(3);
    const profiles = createProfiles({ store: createLocalStore(dataDir), dataDir, limit: null, adminPasskey: passkey, adminName: "Arafat" });
    const { box, texts, letGo } = slowBox();
    const shared = createApp({
      accounts: { profiles, sessionKey: sessionKey(await loadSessionSecret(dataDir), passkey) },
      parsePdf: fakeParsePdf,
      renderCover: async () => null,
      llm: noLlm,
      quickTranslate: async (text) => text,
      voice: box,
    });
    const send = (method: string, path: string, cookie: string, body?: BodyInit, headers: Record<string, string> = {}) =>
      shared.request(path, { method, headers: { ...(cookie && { cookie }), ...headers }, body });
    const signIn = async (profileId: string, code: string) =>
      ((await post("/api/session", { profileId, code }, shared)).headers.get("set-cookie") ?? "").split(";")[0] ?? "";
    const owner = ((await (await send("GET", "/api/profiles", "")).json()) as Array<{ id: string }>)[0]!.id;
    const ownerCookie = await signIn(owner, passkey);
    const mina = ((await (await post("/api/admin/profiles", { name: "Mina", code: "246810", preset: "cat-rose" }, shared, ownerCookie)).json()) as { id: string }).id;
    const minaCookie = await signIn(mina, "246810");
    const form = new FormData();
    form.set("file", new File([`%PDF-1.4\n${JSON.stringify(book)}`], "book.pdf", { type: "application/pdf" }));
    const id = ((await (await send("POST", "/api/books", ownerCookie, form)).json()) as { id: string }).id;
    const hers = `${owner}--${id}`;
    const sentence = { text: "The Nellie swung to her anchor.", speed: 1 };

    // Not hers to hear until it is shared with her.
    expect((await speak(hers, sentence, shared, minaCookie)).status).toBe(404);
    expect((await ahead(hers, { texts: [sentence.text], speed: 1 }, shared, minaCookie)).status).toBe(404);
    expect((await send("PUT", `/api/books/${id}/shares/${mina}`, ownerCookie)).status).toBe(204);

    // Her list is made for her, and what is made is the owner's too: asked once for both.
    const coming = ["Sentence 0 of the river.", "Sentence 1 of the river.", "Sentence 2 of the river."];
    expect(await (await ahead(hers, { texts: [sentence.text, ...coming], speed: 1 }, shared, minaCookie)).json()).toEqual({ queued: 4 });
    await vi.waitFor(() => expect(texts).toHaveLength(1));
    letGo();
    expect(await heard(speak(id, sentence, shared, ownerCookie))).toBe(mp3Of(sentence.text, 1).toString());
    await vi.waitFor(() => expect(texts).toEqual([sentence.text, coming[0]]));

    // The share ends while the voice box has her next sentence: nothing more of the book is made for her, or sent to her.
    expect((await send("DELETE", `/api/books/${id}/shares/${mina}`, ownerCookie)).status).toBe(204);
    letGo();
    await settled();
    expect(texts).toEqual([sentence.text, coming[0]]);
    expect((await speak(hers, sentence, shared, minaCookie)).status).toBe(404);
    await profiles.flush();
  });

  it("should not know the addresses on a server without a voice box", async () => {
    const id = await addBook();
    expect((await speak(id, { text: "Hello.", speed: 1 }, appWith(undefined))).status).toBe(404);
    expect((await ahead(id, { texts: ["The Thames"], speed: 1 }, appWith(undefined))).status).toBe(404);
  });
});
