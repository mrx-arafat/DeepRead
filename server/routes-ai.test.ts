// Functional test of explaining a chapter back over HTTP: the real route, the real prompt and the real checking of
// lines against the book on disk in a temp dir, with the PDF parser and the model replaced by fakes (no AI call).
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPLAIN_BACK_MAX_CHARS } from "../shared/explain-back.ts";
import type { ApiError, Chapter, ParsedBook } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import type { AppEnv } from "./app-env.ts";
import { createApp } from "./app.ts";
import type { ParsePdf } from "./deps.ts";
import { createLibrary } from "./library.ts";
import { LlmError } from "./llm.ts";
import type { LlmRequest } from "./llm.ts";
import { createProfiles } from "./profiles.ts";
import { sessionKey } from "./session-token.ts";
import { loadSessionSecret } from "./sessions.ts";
import { createLocalStore } from "./storage.ts";

const chapter = (id: string, title: string, texts: string[]): Chapter => ({
  id, title, startPage: 1, endPage: 1, blocks: texts.map((text, at) => ({ id: `${id}-b${at}`, type: "paragraph", text, page: 1 })),
});
const BOOK: ParsedBook = {
  title: "The Gate",
  author: "",
  pageCount: 1,
  warnings: [],
  chapters: [
    chapter("c1", "The House", ["The gate of the house was always open."]),
    chapter("c2", "The Road", ["The ferry had gone, so he walked to the bridge.", "The gate was shut when he came home."]),
    chapter("c3", "The End", ["He never saw the gate again."]),
  ],
};
const fakeParsePdf: ParsePdf = async (path) => JSON.parse((await readFile(path, "utf8")).split("\n")[1] ?? "") as ParsedBook;

/** What the reader says: words nobody else could have written, so they are found wherever they went. */
const SAID = "He woked to the brij because the ferry was gone, and zanzibar plums grew by the road.";

describe("explaining a chapter back", () => {
  let dataDir: string;
  let app: Hono<AppEnv>;
  let bookId: string;
  /** What the model was asked, and what it does: its reply in small pieces unless the test says otherwise. */
  let asked: LlmRequest[];
  let reply: string | Error;

  const llm: Ai = {
    model: () => "test",
    // With profiles a reader is answered by the helper the admin gave them: here the same one.
    ensureStatus: async () => {},
    for: () => llm,
    streamText: async function* (request: LlmRequest) {
      asked.push(request);
      if (reply instanceof Error) throw reply;
      yield* reply.match(/[\s\S]{1,7}/g) ?? [];
    },
  } as unknown as Ai;
  const bookFile = (): FormData => {
    const form = new FormData();
    form.set("file", new File([`%PDF-1.4\n${JSON.stringify(BOOK)}`], "book.pdf", { type: "application/pdf" }));
    return form;
  };
  const explain = (body: unknown) => app.request("/api/ai/explain-back", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  /** The events of an answer, in order. */
  const events = async (answer: Response): Promise<Array<{ event: string; data: Record<string, unknown> }>> =>
    (await answer.text()).split("\n\n").filter(Boolean).map((one) => ({
      event: /^event: (.*)$/m.exec(one)?.[1] ?? "",
      data: JSON.parse(/^data: (.*)$/m.exec(one)?.[1] ?? "{}") as Record<string, unknown>,
    }));
  const textOf = (all: Array<{ event: string; data: Record<string, unknown> }>): string => all.filter((one) => one.event === "delta").map((one) => one.data.text).join("");

  beforeEach(async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-explain-back-test-"));
    app = createApp({ library: createLibrary(dataDir), parsePdf: fakeParsePdf, renderCover: async () => null, llm, quickTranslate: async (text) => text });
    bookId = ((await (await app.request("/api/books", { method: "POST", body: bookFile() })).json()) as { id: string }).id;
    asked = [];
    reply = "";
  });
  afterEach(() => rm(dataDir, { recursive: true, force: true, maxRetries: 5 }));

  it("should answer in the summary's events with lines of this chapter only, from this chapter and those before it, and keep nothing", async () => {
    reply = [
      // Thinking before the answer and a score after it: neither is inside the answer, so neither is sent.
      "Let me think about the reader.",
      "<answer>**You have it:**",
      "- He walked to the bridge because the ferry had gone. [[1: he walked to the bridge]]",
      "**You left out:**",
      // A line of the chapter before, one of the chapter after, and one the book does not have: none is a line of this chapter.
      "- The gate used to stand open. [[9: gate of the house was always open]]",
      "- He never came back. [[2: He never saw the gate again]]",
      "- The gate was shut when he came home. [[2: gate was shut when he came home]]",
      "**Look again:**",
      "- You said he took the ferry. He walked. [[1: The ferry had flown away]]</answer> 9 out of 10.",
    ].join("\n");

    const all = await events(await explain({ bookId, chapterId: "c2", text: SAID, lang: "bn" }));
    expect(all.filter((one) => one.event === "source").map((one) => [one.data.n, one.data.chapterId, one.data.blockId, one.data.quote])).toEqual([
      [1, "c2", "c2-b0", "he walked to the bridge"],
      [2, "c2", "c2-b1", "gate was shut when he came home"],
    ]);
    expect(textOf(all)).toBe([
      "**You have it:**",
      "- He walked to the bridge because the ferry had gone. [[1]]",
      "**You left out:**",
      "- The gate used to stand open.",
      "- He never came back.",
      "- The gate was shut when he came home. [[2]]",
      "**Look again:**",
      "- You said he took the ferry. He walked.",
    ].join("\n"));
    expect(all.at(-1)).toEqual({ event: "done", data: {} });

    // The model was asked once, as the summary's writer is, with the chapter, the one before it, and what was said.
    expect(asked).toHaveLength(1);
    expect(asked[0]?.task).toBe("recap");
    expect(asked[0]?.user).toContain(`<said>\n${SAID}\n</said>`);
    expect(asked[0]?.user).toContain("[2] The gate was shut when he came home.");
    expect(asked[0]?.user).toContain("The gate of the house was always open.");
    expect(asked[0]?.user).not.toContain("He never saw the gate again.");
    // Not in the page's language: the summary is in English until the reader has the page in their own.
    expect(asked[0]?.system).toContain("- In English, for someone still learning it");
    await explain({ bookId, chapterId: "c2", text: SAID, lang: "bn", own: true });
    expect(asked[1]?.system).toContain("- In Bangla, in its own script");
    // The same words again were a new question to the model: nothing of the first answer was kept.
    expect(asked).toHaveLength(2);
  });

  it("should leave what the reader said out of every log, also when the model fails with those words in its error", async () => {
    const logged: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((level) => vi.spyOn(console, level).mockImplementation((...said: unknown[]) => void logged.push(said.map(String).join(" "))));
    try {
      reply = "<answer>**Start here:**\nThat is a short start.\nWhy did he walk to the bridge?</answer>";
      expect(textOf(await events(await explain({ bookId, chapterId: "c2", text: SAID, lang: "bn" })))).toBe("**Start here:**\nThat is a short start.\nWhy did he walk to the bridge?");

      reply = new TypeError(`could not send: ${SAID}`);
      const failed = await events(await explain({ bookId, chapterId: "c2", text: SAID, lang: "bn" }));
      expect(failed).toEqual([{ event: "error", data: { message: "Something went wrong while the AI was answering. Please try again.", retry: true } }]);
      expect(logged).toEqual(["unexpected error while setting a reader's telling beside the chapter: TypeError"]);

      // What a helper says of its own failure may quote what it was sent, and for a reader who does not run DeepRead
      // that is written to the log on every other route. Here the reader gets the words meant for them and the log the kind.
      const passkey = "a long admin passkey for tests, ".repeat(3);
      const profiles = createProfiles({ store: createLocalStore(dataDir), dataDir, limit: null, adminPasskey: passkey, adminName: "Arafat" });
      const shared = createApp({ accounts: { profiles, sessionKey: sessionKey(await loadSessionSecret(dataDir), passkey) }, parsePdf: fakeParsePdf, renderCover: async () => null, llm, quickTranslate: async (text) => text });
      const post = (path: string, body: unknown, cookie = "") =>
        shared.request(path, { method: "POST", headers: { "content-type": "application/json", ...(cookie && { cookie }) }, body: JSON.stringify(body) });
      const signIn = async (profileId: string, code: string) => ((await post("/api/session", { profileId, code })).headers.get("set-cookie") ?? "").split(";")[0] ?? "";
      const owner = ((await (await shared.request("/api/profiles")).json()) as Array<{ id: string }>)[0]!.id;
      const mina = ((await (await post("/api/admin/profiles", { name: "Mina", code: "246810", preset: "cat-rose" }, await signIn(owner, passkey))).json()) as { id: string }).id;
      const cookie = await signIn(mina, "246810");
      const hers = ((await (await shared.request("/api/books", { method: "POST", headers: { cookie }, body: bookFile() })).json()) as { id: string }).id;
      logged.length = 0;
      reply = new LlmError("failed", `The AI could not answer: ${SAID}`, "The AI helper cannot answer right now.");
      const told = await events(await post("/api/ai/explain-back", { bookId: hers, chapterId: "c2", text: SAID, lang: "bn" }, cookie));
      expect(told).toEqual([{ event: "error", data: { message: "The AI helper cannot answer right now.", retry: true } }]);
      expect(logged).toEqual(["the AI helper failed for a reader who told a chapter back: failed"]);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it("should refuse what cannot be checked before the model is asked", async () => {
    const refused = async (body: unknown): Promise<[number, string]> => {
      const answer = await explain(body);
      return [answer.status, ((await answer.json()) as ApiError).error];
    };
    expect(await refused({ bookId, chapterId: "c2", text: "  \n ", lang: "bn" })).toEqual([400, "invalid_request"]);
    expect(await refused({ bookId, chapterId: "c2", lang: "bn" })).toEqual([400, "invalid_request"]);
    expect(await refused({ bookId, chapterId: "c2", text: "x".repeat(EXPLAIN_BACK_MAX_CHARS + 1), lang: "bn" })).toEqual([400, "explain_back_too_long"]);
    expect(await refused({ bookId, chapterId: "c2", text: SAID, lang: "xx" })).toEqual([400, "invalid_lang"]);
    expect((await explain({ bookId, chapterId: "c9", text: SAID, lang: "bn" })).status).toBe(404);
    expect(asked).toEqual([]);
    // The longest one is taken.
    reply = "<answer>**You have it:**\n- He walked. [[1: he walked to the bridge]]</answer>";
    expect((await explain({ bookId, chapterId: "c2", text: "x".repeat(EXPLAIN_BACK_MAX_CHARS), lang: "bn" })).status).toBe(200);
    expect(asked).toHaveLength(1);
  });
});
