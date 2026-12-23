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
import { VoiceUnavailable } from "./voice.ts";
import type { Voice } from "./voice.ts";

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
      return { mp3: mp3Of(text, speed), make };
    },
  };
  let app: Hono<AppEnv>;
  const appWith = (box: Voice | undefined) => createApp({ library, parsePdf: fakeParsePdf, renderCover: async () => null, llm: noLlm, quickTranslate: async (text) => text, voice: box });

  const addBook = async (): Promise<string> => {
    const form = new FormData();
    form.set("file", new File([`%PDF-1.4\n${JSON.stringify(book)}`], "book.pdf", { type: "application/pdf" }));
    return ((await (await app.request("/api/books", { method: "POST", body: form })).json()) as { id: string }).id;
  };
  const speak = (id: string, body: unknown, on: Hono<AppEnv> = app) =>
    on.request(`/api/books/${id}/voice`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-voice-test-"));
    library = createLibrary(dataDir);
    asked = [];
    down = false;
    make = VOICE_MAKE;
    app = appWith(voice);
  });

  afterEach(async () => {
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

    expect(Buffer.from(await (await speak(id, sentence)).arrayBuffer())).toEqual(mp3Of(sentence.text, 1));
    expect(Buffer.from(await (await speak(id, sentence)).arrayBuffer())).toEqual(mp3Of(sentence.text, 1));
    // Asked of the box both times: nothing of its make is kept under this DeepRead's name.
    expect(asked).toEqual([sentence, sentence]);
    expect(kept).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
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

  it("should not know the address on a server without a voice box", async () => {
    const id = await addBook();
    expect((await speak(id, { text: "Hello.", speed: 1 }, appWith(undefined))).status).toBe(404);
  });
});
