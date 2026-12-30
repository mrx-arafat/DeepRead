import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_KEPT_WORDS } from "../shared/words.ts";
import type { Block, KeptWord } from "../shared/types.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import { createLibrary } from "./library.ts";

const word = (id: string, extra: Partial<KeptWord> = {}): KeptWord => ({
  id,
  word: "scrutiny",
  native: "খুঁটিয়ে দেখা",
  meaning: "a very close look",
  lang: "bn",
  line: "On a closer scrutiny, they are full of contradictions.",
  lineOffset: 12,
  bookId: "problems-of-philosophy-12345678",
  bookTitle: "The Problems of Philosophy",
  chapterId: "c1",
  chapterTitle: "Appearance and Reality",
  blockId: "c1-b1",
  offset: 82,
  keptAt: "2026-12-27T10:00:00.000Z",
  ...extra,
});

const unused = async (): Promise<never> => {
  throw new Error("not asked for here");
};

describe("the words a reader keeps", () => {
  let dataDir: string;
  let app: Hono<AppEnv>;
  /** DeepRead starting (again) on the same data folder. */
  const start = (): void => {
    app = createApp({
      library: createLibrary(dataDir),
      parsePdf: unused,
      renderCover: unused,
      quickTranslate: unused,
      llm: { streamText: unused, model: () => "none", status: unused, ensureStatus: unused, statusFor: unused, for: unused, answerer: () => null, choose: unused, close() {} } as never,
    });
  };
  const words = async (): Promise<KeptWord[]> => (await (await app.request("/api/words")).json()) as KeptWord[];
  const put = (body: unknown, id = (body as KeptWord).id) =>
    app.request(`/api/words/${id}`, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const remove = (id: string) => app.request(`/api/words/${id}`, { method: "DELETE" });
  const file = () => join(dataDir, "words.json");

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-words-"));
    start();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dataDir, { recursive: true, force: true });
  });

  it("should keep words one at a time, across a restart, and let one go", async () => {
    expect(await words()).toEqual([]);
    const [first, second] = [word("w1"), word("w2", { word: "contradictions", lineOffset: 39, offset: 130 })];
    expect((await put(first)).status).toBe(204);
    expect((await put(second)).status).toBe(204);
    start();
    expect(await words()).toEqual([first, second]);

    expect((await remove("w1")).status).toBe(204);
    // Removed already, on another device: that is what was asked for.
    expect((await remove("w1")).status).toBe(204);
    start();
    expect(await words()).toEqual([second]);
  });

  it("should hold a word once when two devices keep it at the same place, and twice when it is met in two", async () => {
    await put(word("phone"));
    await put(word("laptop"));
    await put(word("elsewhere", { bookId: "mina-bbbbbb--meditations-87654321", bookTitle: "Meditations", blockId: "c4-b9" }));
    expect((await words()).map(({ id }) => id)).toEqual(["laptop", "elsewhere"]);
  });

  it("should refuse what is not a kept word, and keep nothing of it", async () => {
    const refused: unknown[] = [
      { ...word("w1"), lineOffset: 3 },
      { ...word("w1"), lang: "xx" },
      { ...word("w1"), bookId: "../secrets" },
      { ...word("w1"), native: "" },
      { ...word("w1"), line: "scrutiny ".repeat(100), lineOffset: 0 },
      { ...word("w1"), keptAt: "yesterday" },
      { ...word("w1"), more: true },
    ];
    for (const body of refused) expect((await put(body)).status).toBe(400);
    expect((await put(word("w1"), "another-id")).status).toBe(400);
    expect(await words()).toEqual([]);
  });

  it("should say the list is full rather than drop a word, and still take a change to one already there", async () => {
    const full = Array.from({ length: MAX_KEPT_WORDS }, (_, at) => word(`w${at}`, { offset: at }));
    await writeFile(file(), JSON.stringify(full));
    const response = await put(word("one-more", { offset: MAX_KEPT_WORDS }));
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: "words_full" });
    expect((await put(word("again", { offset: 0 }))).status).toBe(204);
    expect(await words()).toHaveLength(MAX_KEPT_WORDS);
  });

  it("should give and take words only for the reader the request names, and tell them to switch back", async () => {
    const asked = (reader: string, method = "GET", body?: KeptWord) =>
      app.request(body ? "/api/words/w1" : "/api/words", { method, headers: { "content-type": "application/json", "x-deepread-reader": reader }, body: body && JSON.stringify(body) });
    const refused = await asked("someone-else", "PUT", word("w1"));
    expect([refused.status, await refused.json()]).toMatchObject([409, { error: "reader_changed" }]);
    expect((await asked("someone-else")).status).toBe(409);
    expect(await words()).toEqual([]);
    expect((await asked("single", "PUT", word("w1"))).status).toBe(204);
    expect(await (await asked("single")).json()).toEqual([word("w1")]);
  });

  it("should find a word again by its line when its book was read again while it waited, and leave it where there is no telling", async () => {
    const paragraph = (id: string, text: string): Block => ({ id, type: "paragraph", page: 1, text });
    const uploadPath = join(dataDir, "walks.pdf");
    await writeFile(uploadPath, "%PDF-1.4 walks");
    // As a scan was read before, the first paragraph was four, and "powerful" was cut in two.
    const { id: bookId } = await createLibrary(dataDir).add({ uploadPath, sha256: "ab".repeat(32), cover: null, parsed: { title: "Walks", author: null, pageCount: 1, warnings: [], chapters: [
      { id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [paragraph("c1-b1", "The river was quiet, and it seemed as powerful to the walkers as the hills."), paragraph("c1-b2", "They went home by the long road, all of them.")] },
      { id: "c2", title: "Two", startPage: 1, endPage: 1, blocks: [paragraph("c2-b1", "And so they slept again. And so they slept again.")] },
    ] } });
    const kept = (id: string, text: string, line: string, chapterId: string, blockId: string, offset: number) =>
      word(id, { bookId, word: text, line, lineOffset: line.indexOf(text), chapterId, blockId, offset });
    const waited = [
      kept("mended", "walkers", "…seemed as power ful to the walkers as the…", "c1", "c1-b3", 11),
      kept("other-paragraph", "home", "They went home by the long road, all of them.", "c1", "c1-b1", 10),
      kept("still-there", "slept", "And so they slept again.", "c2", "c2-b1", 37),
      kept("twice", "slept", "And so they slept again.", "c2", "c2-b9", 12),
      kept("not-there", "meadow", "Beyond the meadow stood a mill.", "c1", "c1-b1", 11),
    ];
    for (const each of waited) expect((await put(each)).status).toBe(204);
    expect((await words()).map(({ id, blockId, offset }) => [id, blockId, offset])).toEqual([
      ["mended", "c1-b1", 54],
      ["other-paragraph", "c1-b2", 10],
      ["still-there", "c2-b1", 37],
      ["twice", "c2-b9", 12],
      ["not-there", "c1-b1", 11],
    ]);
  });

  it("should never write over a list it could not read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await writeFile(file(), "[{");
    expect((await app.request("/api/words")).status).toBe(500);
    expect((await put(word("w1"))).status).toBe(500);
    expect(await readFile(file(), "utf8")).toBe("[{");
  });
});
