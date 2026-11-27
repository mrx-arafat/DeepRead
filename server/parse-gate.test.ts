// Uploads taken in one at a time: the gate on its own with fake timers, then over HTTP with a parser that waits until
// it is told to finish, on real disk storage in a temp dir.
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ApiError, ParsedBook } from "../shared/types.ts";
import type { Ai } from "./ai.ts";
import { createApp } from "./app.ts";
import { createLibrary } from "./library.ts";
import { COVER_GRACE_MS, createParseGate, PARSE_GATE, releaseWhenDone } from "./parse-gate.ts";

describe("releaseWhenDone", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("gives the turn back when the work is done, and only once", async () => {
    const release = vi.fn();
    let finish!: () => void;
    releaseWhenDone(new Promise<void>((resolve) => { finish = resolve; }), release);
    expect(release).not.toHaveBeenCalled();
    finish();
    await Promise.resolve();
    await Promise.resolve();
    expect(release).toHaveBeenCalledTimes(1);
  });

  it("gives the turn back anyway when the work never finishes, so one hung cover cannot block every upload for good", async () => {
    vi.useFakeTimers();
    const release = vi.fn();
    releaseWhenDone(new Promise(() => {}), release);
    await vi.advanceTimersByTimeAsync(COVER_GRACE_MS - 1);
    expect(release).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(release).toHaveBeenCalledTimes(1);
  });
});

describe("createParseGate", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("should let in one at a time, the next in the order they came as each turn is given back", async () => {
    const gate = createParseGate({ slots: 1, maxWaiting: 2, waitMs: 1_000 });
    const first = await gate.enter();
    expect(first).not.toBeNull();
    const order: string[] = [];
    const second = gate.enter().then((turn) => (order.push("second"), turn));
    const third = gate.enter().then((turn) => (order.push("third"), turn));
    await Promise.resolve();
    expect(order).toEqual([]);
    first!();
    // Given back twice is given back once.
    first!();
    (await second)!();
    (await third)!();
    expect(order).toEqual(["second", "third"]);
    // All given back: the next is let in at once.
    expect(await gate.enter()).not.toBeNull();
  });

  it("should turn one away at once when too many are waiting, and after waiting too long", async () => {
    vi.useFakeTimers();
    const gate = createParseGate({ slots: 1, maxWaiting: 1, waitMs: 1_000 });
    const first = await gate.enter();
    const waiting = gate.enter();
    expect(await gate.enter()).toBeNull();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await waiting).toBeNull();
    // The one that gave up does not take a turn given back later.
    first!();
    expect(await gate.enter()).not.toBeNull();
  });
});

describe("uploads over HTTP", () => {
  let dataDir: string;

  afterEach(async () => {
    await rm(dataDir, { recursive: true, force: true, maxRetries: 5 });
  });

  it("should parse one upload at a time, and tell one that cannot wait that DeepRead is busy", async () => {
    dataDir = await mkdtemp(join(tmpdir(), "deepread-parse-gate-test-"));
    let parsing = 0;
    let most = 0;
    const finish: Array<() => void> = [];
    const app = createApp({
      library: createLibrary(dataDir),
      parsePdf: async (path) => {
        parsing++;
        most = Math.max(most, parsing);
        await new Promise<void>((resolve) => finish.push(resolve));
        parsing--;
        return JSON.parse((await readFile(path, "utf8")).split("\n")[1] ?? "") as ParsedBook;
      },
      renderCover: async () => null,
      llm: {} as Ai,
      quickTranslate: async (text) => text,
    });
    const upload = (n: number) => {
      const book: ParsedBook = { title: `Book ${n}`, author: null, pageCount: 1, warnings: [], chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "c1-b1", type: "paragraph", text: `Text ${n}.`, page: 1 }] }] };
      const form = new FormData();
      form.set("file", new File([`%PDF-1.4\n${JSON.stringify(book)}`], `book-${n}.pdf`, { type: "application/pdf" }));
      return app.request("/api/books", { method: "POST", body: form });
    };

    // One parsing and as many waiting as may: one more is turned away at once.
    const taken = Array.from({ length: 1 + PARSE_GATE.maxWaiting }, (_, n) => upload(n));
    await vi.waitFor(() => expect(finish).toHaveLength(1));
    const busy = await upload(99);
    expect(busy.status).toBe(503);
    expect(busy.headers.get("retry-after")).toBe("60");
    expect(((await busy.json()) as ApiError).error).toBe("busy");

    // Each waiting upload is parsed once the one before it has finished, never two at once.
    for (let done = 0; done < taken.length; done++) {
      await vi.waitFor(() => expect(finish).toHaveLength(done + 1));
      finish[done]!();
    }
    expect((await Promise.all(taken)).map((answer) => answer.status)).toEqual(taken.map(() => 201));
    expect(most).toBe(1);
  });
});
