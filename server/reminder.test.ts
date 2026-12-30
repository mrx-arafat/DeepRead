// "Last time you read": written from what the reader has read and nothing after it, with every sentence on a line of the book, and asked for once.
import { Hono } from "hono";
import { beforeEach, describe, expect, it } from "vitest";
import type { Chapter, ParsedBook } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { LlmError } from "./llm.ts";
import { provenSentences, readSoFar } from "./reminder.ts";
import { aiRoutes } from "./routes-ai.ts";

const chapter = (id: string, texts: string[], kind: Chapter["kind"] = "body"): Chapter => ({
  id, title: `Title ${id}`, kind, startPage: 1, endPage: 1, blocks: texts.map((text, at) => ({ id: `${id}-b${at}`, type: "paragraph", text, page: 1 })),
});
const filler = (words: number): string => "the tide went out again ".repeat(words / 5).trim();
const STOPPED = "He tied the boat to the old pier. The kraken pulled the ship under.";
const STOP = STOPPED.indexOf(" The kraken");
const BOOK = {
  title: "The Voyage",
  chapters: [
    chapter("c1", ["All rights reserved."], "front"),
    chapter("c2", ["The harbour was empty.", filler(600)]),
    chapter("c3", ["Mara sold her house for the boat.", STOPPED, "Nobody came home."]),
    chapter("c4", ["The end."]),
  ],
} as unknown as ParsedBook;

describe("what the reminder is written from", () => {
  it("ends at the very letter the reader stopped at, and goes back into the chapter before when this one is just begun", () => {
    const read = readSoFar(BOOK, BOOK.chapters[2]!, { blockId: "c3-b1", start: STOP });
    expect(read?.map((one) => one.block.id)).toEqual(["c2-b0", "c2-b1", "c3-b0", "c3-b1"]);
    expect(read?.at(-1)?.block.text).toBe("He tied the boat to the old pier.");
    const long = chapter("c9", Array.from({ length: 40 }, () => filler(100)));
    const last = readSoFar({ ...BOOK, chapters: [BOOK.chapters[1]!, long] }, long, { blockId: "c9-b39", start: 0 });
    expect(last?.every((one) => one.chapter.id === "c9")).toBe(true);
    expect(last?.at(-1)?.block.id).toBe("c9-b38");
    expect(last?.map((one) => one.block.text).join("").length).toBeLessThan(13_000);
  });

  it("refuses a place that is not in the chapter", () => {
    expect(readSoFar(BOOK, BOOK.chapters[2]!, { blockId: "c4-b0", start: 0 })).toBeNull();
    expect(readSoFar(BOOK, BOOK.chapters[2]!, { blockId: "c3-b1", start: STOPPED.length + 1 })).toBeNull();
  });
});

describe("the sentences that stand", () => {
  it("are those with a line of the book, whether each has its own row or not", () => {
    expect(provenSentences("Mara sold her house. [[1]]\nShe will drown.\n- Mr. Bell ties the boat [[2]].")).toBe("Mara sold her house. [[1]] Mr. Bell ties the boat. [[2]]");
    expect(provenSentences("She will drown. Mr. Bell ties the boat. [[1]] And that is all.")).toBe("Mr. Bell ties the boat. [[1]]");
    expect(provenSentences("Will she drown? Oh no! Mr. Bell ties the boat. [[1]]")).toBe("Mr. Bell ties the boat. [[1]]");
    expect(provenSentences("সে ডুবে যাবে। সে নৌকা বাঁধে। [[1]]")).toBe("সে নৌকা বাঁধে। [[1]]");
  });
});

describe("POST /chapter, kind reminder", () => {
  let asked: string[];
  let helped: boolean;
  let reply: () => Promise<string>;
  let send: (more?: Record<string, unknown>) => Promise<Response>;

  beforeEach(() => {
    asked = [];
    helped = true;
    reply = async () => "<answer>Mara sold her house. [[3: sold her house for the boat]]\nThe kraken comes. [[4: The kraken pulled the ship under]]</answer>";
    const cache = new Map<string, unknown>();
    const llm = {
      ensureStatus: async () => {},
      model: () => "fake",
      answerer: () => (helped ? { id: "claude", name: "Claude Code" } : null),
      streamText: async function* ({ user }: { user: string }) {
        asked.push(user);
        yield await reply();
      },
    } as unknown as Ai;
    const app = new Hono<AppEnv>();
    app.use("*", async (c, next) => {
      c.set("library", {
        book: async () => BOOK,
        readCache: async (_id: string, key: string) => cache.get(key) ?? null,
        writeCache: async (_id: string, key: string, value: unknown) => void cache.set(key, value),
      } as unknown as AppEnv["Variables"]["library"]);
      await next();
    });
    app.route("/", aiRoutes({ llm }));
    send = async (more = {}) =>
      app.request("/chapter", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ bookId: "0123456789abcdef", chapterId: "c3", kind: "reminder", lang: "bn", at: { blockId: "c3-b1", start: STOP }, ...more }),
      });
  });

  it("sends nothing past the reader's place, and drops a sentence that stands on what comes after it", async () => {
    const answer = await (await send()).json();
    expect(answer).toMatchObject({ kind: "reminder", text: "Mara sold her house. [[1]]", sources: [{ blockId: "c3-b0", quote: "sold her house for the boat" }] });
    expect(asked[0]).toContain("He tied the boat");
    expect(asked[0]).not.toMatch(/kraken|Nobody came home|The end/);
  });

  it("asks once for a place: together, again later, and when only a kept one is wanted", async () => {
    expect(await (await send({ keptOnly: true })).json()).toEqual({ kind: "reminder", text: "", sources: [], writable: true });
    expect(asked).toHaveLength(0);
    await Promise.all([send(), send()]);
    expect(await (await send({ keptOnly: true })).json()).toMatchObject({ text: "Mara sold her house. [[1]]" });
    expect(asked).toHaveLength(1);
    await send({ refresh: true });
    expect(asked).toHaveLength(2);
    // The same paragraph at another width: the first line on the page begins at another letter.
    expect(await (await send({ keptOnly: true, at: { blockId: "c3-b1", start: 3 } })).json()).toMatchObject({ text: "Mara sold her house. [[1]]" });
    expect(await (await send({ keptOnly: true, at: { blockId: "c3-b2", start: 0 } })).json()).toMatchObject({ text: "", writable: true });
  });

  it("keeps an answer none of which stood, so that opening the shelf again does not ask again", async () => {
    reply = async () => "<answer>She will drown.</answer>";
    for (const _ of [1, 2]) {
      const response = await send();
      expect([response.status, ((await response.json()) as { error: string }).error]).toEqual([502, "reminder_invalid"]);
    }
    expect(asked).toHaveLength(1);
    expect(await (await send({ keptOnly: true })).json()).toEqual({ kind: "reminder", text: "", sources: [] });
  });

  it("has nothing for a reader with no helper, though one is kept from when they had it", async () => {
    await send();
    helped = false;
    expect(await (await send({ keptOnly: true })).json()).toEqual({ kind: "reminder", text: "", sources: [] });
  });

  it("asks nothing when little was read, and says when the day's requests are used up", async () => {
    expect(await (await send({ chapterId: "c2", at: { blockId: "c2-b1", start: 0 } })).json()).toEqual({ kind: "reminder", text: "", sources: [] });
    expect(asked).toHaveLength(0);
    reply = async () => Promise.reject(new LlmError("limit", "You have used today's 100 requests."));
    const response = await send();
    expect([response.status, await response.json()]).toEqual([429, { error: "ai_limit", message: "You have used today's 100 requests." }]);
  });
});
