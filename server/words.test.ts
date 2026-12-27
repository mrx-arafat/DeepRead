import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_KEPT_WORDS } from "../shared/words.ts";
import type { KeptWord } from "../shared/types.ts";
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

  it("should never write over a list it could not read", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    await writeFile(file(), "[{");
    expect((await app.request("/api/words")).status).toBe(500);
    expect((await put(word("w1"))).status).toBe(500);
    expect(await readFile(file(), "utf8")).toBe("[{");
  });
});
