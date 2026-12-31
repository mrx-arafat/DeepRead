import { afterEach, describe, expect, it, vi, onTestFinished } from "vitest";
import type { AskRequest } from "../shared/types.ts";
import { api, ofAnotherReader, READER_CHANGED_EVENT, streamAsk, streamText } from "./api.ts";
import { setReader } from "./library/shelfCache.ts";

afterEach(() => {
  vi.unstubAllGlobals();
  setReader("");
});

describe("requests that change something for a reader", () => {
  const note = { id: "n1", chapterId: "c1", blockId: "b1", quote: "q", mode: "word", lang: "bn" } as const;
  const writes: Record<string, () => Promise<unknown>> = {
    place: () => api.saveProgress("a-b", "c1", "b1", 0),
    "the notes, read": () => api.getNotes("a-b", "ann"),
    note: () => api.changeNote("a-b", { kind: "put", note, before: null }, "ann"),
    "note removed": () => api.changeNote("a-b", { kind: "remove", id: "n1" }, "ann"),
    status: () => api.setReadingStatus("a-b", "finished"),
    pin: () => api.pinBook("a-b"),
    unpin: () => api.unpinBook("a-b"),
    edition: () => api.updateBook("a-b", { title: "T" }),
    cover: () => api.setCover("a-b", new Blob(["x"])),
    "cover reset": () => api.resetCover("a-b"),
    "read again": () => api.readBookAgain("a-b"),
    "delete": () => api.deleteBook("a-b"),
    share: () => api.shareBook("a-b", "ben"),
    unshare: () => api.unshareBook("a-b", "ben"),
    "check cancelled": () => api.cancelBookReview("a-b"),
    "check again": () => api.retryBookReview("a-b"),
    "translation model": () => api.saveBookTranslationModel("a-b", null),
    "AI helper": () => api.chooseAi("claude"),
    "AI helper asked for": () => api.requestAi("claude"),
    "closing line": () => api.chapterClosing("a-b", "c1", "bn"),
    quiz: () => api.chapterQuiz("a-b", "c1", "bn"),
    "speed check": () => api.speedCheck({ bookId: "a-b", chapterId: "c1", lang: "bn", from: { blockId: "b1", start: 0 }, to: { blockId: "b1", start: 9 } }),
    explain: () => streamText("/api/ai/explain", {}, () => {}),
  };

  it.each(Object.entries(writes))("should name the reader the page is for, and tell the page once when someone else is here: %s", async (_, write) => {
    setReader("ann");
    const page = new EventTarget();
    const told: unknown[] = [];
    page.addEventListener(READER_CHANGED_EVENT, (event) => told.push((event as CustomEvent).detail));
    vi.stubGlobal("window", page);
    const named: (string | null)[] = [];
    vi.stubGlobal("fetch", async (_path: string, init?: RequestInit) => {
      named.push(new Headers(init?.headers).get("x-deepread-reader"));
      return new Response(JSON.stringify({ error: "reader_changed", message: "Someone else is signed in now." }), { status: 409 });
    });

    await expect(write()).rejects.toMatchObject({ code: "reader_changed", status: 409 });
    expect(named).toEqual(["ann"]);
    expect(told).toEqual([{ message: "Someone else is signed in now." }]);
  });

  it.each([["ann", false], ["ben", true]])("should know whose shelf it was given: %s's, in Ann's tab", async (sentFor, another) => {
    setReader("ann");
    vi.stubGlobal("fetch", async () => new Response("[]", { headers: { "x-deepread-reader": sentFor } }));
    expect(ofAnotherReader(await api.listBooks())).toBe(another);
  });
});

describe("api requests that fail", () => {
  it("should say DeepRead is not answering when the request never gets an answer", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));

    await expect(api.listBooks()).rejects.toMatchObject({
      message: "DeepRead is not answering. Check your connection, then try again in a minute.",
    });
  });

  it("should say the same without an HTTP code when a proxy answers with a page instead of JSON", async () => {
    vi.stubGlobal("fetch", () => Promise.resolve(new Response("<html>Bad gateway</html>", { status: 502 })));

    const error = await api.listBooks().catch((err: Error) => err);

    expect(error).toMatchObject({ message: "DeepRead is not answering. Check your connection, then try again in a minute." });
    expect((error as Error).message).not.toMatch(/\d{3}/);
  });

  it("should keep the server's own sentence when it sends one", async () => {
    const body = JSON.stringify({ error: "invalid_title", message: "The title cannot be empty. Type a title for this book." });
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(body, { status: 400 })));

    await expect(api.updateBook("a-b", { title: "" })).rejects.toMatchObject({
      code: "invalid_title",
      message: "The title cannot be empty. Type a title for this book.",
    });
  });

  it("should pass a cancelled request on untouched when the caller aborted it", async () => {
    const controller = new AbortController();
    controller.abort();
    const aborted = new DOMException("The operation was aborted.", "AbortError");
    vi.stubGlobal("fetch", () => Promise.reject(aborted));

    await expect(api.getChapter("a-b", "c1", controller.signal)).rejects.toBe(aborted);
  });
});

describe("api.uploadBook", () => {
  const file = new File(["%PDF-1.4"], "book.pdf", { type: "application/pdf" });
  const bookJson = JSON.stringify({ id: "book-12345678", title: "Book" });

  type Progress = { lengthComputable: boolean; loaded: number; total: number };

  /** XMLHttpRequest as the browser drives it: the body goes in two halves, then the server answers (or the network fails). */
  const fakeXhr = (answer: { status: number; body: string } | "network-error" | "never") =>
    class {
      upload: { onprogress: ((event: Progress) => void) | null; onload: ((event: Progress) => void) | null } = { onprogress: null, onload: null };
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      onabort: (() => void) | null = null;
      status = 0;
      response: Blob | null = null;
      responseType = "";
      open() {}
      abort() {
        this.onabort?.();
      }
      send() {
        if (answer === "never") return;
        queueMicrotask(() => {
          if (answer === "network-error") return this.onerror?.();
          this.upload.onprogress?.({ lengthComputable: true, loaded: 500, total: 1000 });
          this.upload.onload?.({ lengthComputable: true, loaded: 1000, total: 1000 });
          this.status = answer.status;
          this.response = new Blob([answer.body]);
          this.onload?.();
        });
      }
    };

  it("should say the library already held the book when the server answers 200", async () => {
    vi.stubGlobal("XMLHttpRequest", fakeXhr({ status: 200, body: bookJson }));

    await expect(api.uploadBook(file)).resolves.toMatchObject({ book: { id: "book-12345678" }, alreadyHad: true });
  });

  it("should say the book is new and report every byte sent when the server answers 201", async () => {
    vi.stubGlobal("XMLHttpRequest", fakeXhr({ status: 201, body: bookJson }));
    const sent: number[] = [];

    const result = await api.uploadBook(file, { onSent: (bytes, total) => sent.push(bytes / total) });

    expect(result).toMatchObject({ book: { id: "book-12345678" }, alreadyHad: false });
    expect(sent).toEqual([0.5, 1]);
  });

  it("should say DeepRead is not answering when a proxy answers with its own error page", async () => {
    vi.stubGlobal("XMLHttpRequest", fakeXhr({ status: 500, body: "<html>500 Internal Server Error</html>" }));

    await expect(api.uploadBook(file)).rejects.toMatchObject({
      status: 500,
      message: "DeepRead is not answering. Check your connection, then try again in a minute.",
    });
  });

  it("should say DeepRead is not answering when the upload never gets an answer", async () => {
    vi.stubGlobal("XMLHttpRequest", fakeXhr("network-error"));

    await expect(api.uploadBook(file)).rejects.toMatchObject({ code: "unreachable" });
  });

  it("should keep asking until a long read ends, past an answer that was not DeepRead's", async () => {
    vi.useFakeTimers();
    onTestFinished(() => void vi.useRealTimers());
    vi.stubGlobal("XMLHttpRequest", fakeXhr({ status: 202, body: '{"uploadId":"u1"}' }));
    const asked = vi
      .fn()
      .mockResolvedValueOnce(new Response('{"uploadId":"u1"}', { status: 202 }))
      .mockResolvedValueOnce(new Response("<html>bad gateway</html>", { status: 502 }))
      .mockResolvedValueOnce(new Response(bookJson, { status: 201 }));
    vi.stubGlobal("fetch", asked);

    const upload = api.uploadBook(file);
    await vi.waitFor(async () => {
      await vi.advanceTimersByTimeAsync(3_000);
      expect(asked).toHaveBeenCalledTimes(3);
    });

    await expect(upload).resolves.toMatchObject({ book: { id: "book-12345678" }, alreadyHad: false });
    expect(asked.mock.calls.map(([path]) => path)).toEqual(Array(3).fill("/api/books/uploads/u1"));
  });

  it("should stop with an AbortError when the reader cancels the upload", async () => {
    vi.stubGlobal("XMLHttpRequest", fakeXhr("never"));
    const stop = new AbortController();

    const upload = api.uploadBook(file, { signal: stop.signal });
    stop.abort();

    await expect(upload).rejects.toMatchObject({ name: "AbortError" });
  });
});

/** A streamed answer that sends `frames`, then closes normally or breaks off like a lost connection. */
const answer = (frames: string[], end: "close" | "break") =>
  new Response(
    new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(new TextEncoder().encode(frame));
      },
      // The ending comes a moment after the text, as it does over a real connection.
      async pull(controller) {
        await new Promise((resolve) => setTimeout(resolve, 10));
        if (end === "close") controller.close();
        else controller.error(new TypeError("network error"));
      },
    }),
  );

describe("streamText", () => {
  it("should fail with a sentence when the answer stops before the server says it is done", async () => {
    for (const end of ["close", "break"] as const) {
      vi.stubGlobal("fetch", () => Promise.resolve(answer(['event: delta\ndata: {"text":"In sim"}\n\n'], end)));
      const seen: string[] = [];

      await expect(streamText("/api/ai/explain", {}, (text) => seen.push(text))).rejects.toMatchObject({
        code: "cut_off",
        message: "The answer stopped before it was finished.",
      });
      expect(seen).toEqual(["In sim"]);
    }
  });
});

describe("streamAsk", () => {
  const question: AskRequest = { bookId: "a-b", chapterId: "c1", blockId: "c1-b9", quote: "", question: "Who tells it?", scope: "read", history: [], lang: "bn" };

  it("should give the answer with each line of the book at the number its mark names, and the questions it leads on to", async () => {
    const frames = [
      'event: source\ndata: {"n":1,"chapterId":"c1","blockId":"c1-b4","offset":12,"quote":"Call me Ishmael.","before":"","after":" Some years ago…","part":0.02}\n\n',
      'event: delta\ndata: {"text":"He gives his name [[1]]"}\n\n',
      'event: source\ndata: {"n":2,"chapterId":"c1","blockId":"c1-b5","offset":0,"quote":"Some years ago","before":"…Ishmael. ","after":"","part":0.4}\n\n',
      'event: delta\ndata: {"text":" and when [[2]]."}\n\n',
      'event: next\ndata: {"questions":["Why does he go to sea?"," ",7,"Who is with him?","And a third?"]}\n\n',
      "event: done\ndata: {}\n\n",
    ];
    vi.stubGlobal("fetch", () => Promise.resolve(answer(frames, "close")));
    const seen: string[] = [];
    const whole = {
      answer: "He gives his name [[1]] and when [[2]].",
      sources: [
        { chapterId: "c1", blockId: "c1-b4", offset: 12, quote: "Call me Ishmael.", before: "", after: " Some years ago…", part: 0.02 },
        { chapterId: "c1", blockId: "c1-b5", offset: 0, quote: "Some years ago", before: "…Ishmael. ", after: "", part: 0.4 },
      ],
    };

    // Only questions, and no more of them than an answer may lead on to.
    await expect(streamAsk(question, (soFar) => seen.push(`${soFar.answer} (${soFar.sources.length})`))).resolves.toEqual({ ...whole, next: ["Why does he go to sea?", "Who is with him?"] });
    expect(seen).toEqual(["He gives his name [[1]] (1)", "He gives his name [[1]] and when [[2]]. (2)"]);
    // The server may send none.
    vi.stubGlobal("fetch", () => Promise.resolve(answer(frames.filter((frame) => !frame.startsWith("event: next")), "close")));
    await expect(streamAsk(question, () => {})).resolves.toEqual({ ...whole, next: [] });
  });

  it("should fail with the sentence the server gives when it cannot answer", async () => {
    const frames = ['event: delta\ndata: {"text":"He"}\n\n', 'event: error\ndata: {"message":"You do not have an AI helper yet."}\n\n'];
    vi.stubGlobal("fetch", () => Promise.resolve(answer(frames, "close")));

    await expect(streamAsk(question, () => {})).rejects.toMatchObject({ message: "You do not have an AI helper yet." });
  });

  it("should fail as a refusal when the server says a second try cannot help, and as a passing failure when it does not say", async () => {
    const failing = (data: string) => vi.stubGlobal("fetch", () => Promise.resolve(answer([`event: error\ndata: ${data}\n\n`], "close")));

    failing('{"message":"You have used up today\'s questions.","retry":false}');
    await expect(streamAsk(question, () => {})).rejects.toMatchObject({ message: "You have used up today's questions.", status: 409 });
    failing('{"message":"The AI took too long to answer."}');
    await expect(streamAsk(question, () => {})).rejects.toMatchObject({ message: "The AI took too long to answer.", status: 502 });
  });
});

describe("api.prefetchBook", () => {
  const counting = (calls: string[]) =>
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      return Promise.resolve(new Response(JSON.stringify({ id: "a-b", asked: calls.length })));
    });

  it("should give the reader page the details asked for as the book was opened, without asking again", async () => {
    const calls: string[] = [];
    counting(calls);
    api.prefetchBook("a-b");
    await expect(api.getBook("a-b")).resolves.toEqual({ id: "a-b", asked: 1 });
    expect(calls).toEqual(["GET /api/books/a-b"]);
  });

  it("should ask again when the book changed after its details were asked for", async () => {
    const calls: string[] = [];
    counting(calls);
    api.prefetchBook("a-b");
    await api.saveProgress("a-b", "c1", "c1-b1", 0);
    await expect(api.getBook("a-b")).resolves.toEqual({ id: "a-b", asked: 3 });
    expect(calls.filter((call) => call === "GET /api/books/a-b")).toHaveLength(2);
  });
});

describe("api.prefetchBooks", () => {
  const counting = (calls: string[]) =>
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      return Promise.resolve(new Response(path === "/api/books" ? JSON.stringify([{ asked: calls.length }]) : "{}"));
    });

  it("should give the library's first list the shelf asked for as the app started, without asking again", async () => {
    const calls: string[] = [];
    counting(calls);
    api.prefetchBooks();
    await expect(api.listBooks()).resolves.toEqual([{ asked: 1 }]);
    expect(calls).toEqual(["GET /api/books"]);
  });

  it("should ask again for the reader who signed in after the app started", async () => {
    const calls: string[] = [];
    counting(calls);
    api.prefetchBooks();
    await api.signIn("p1", "1234");
    await expect(api.listBooks()).resolves.toEqual([{ asked: 3 }]);
    expect(calls).toEqual(["GET /api/books", "POST /api/session", "GET /api/books"]);
  });
});

describe("api.saveProgress", () => {
  it("should open another book immediately while waiting for saves to the book just left", async () => {
    const calls: string[] = [];
    const answerSaves: (() => void)[] = [];
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (init?.method === "PUT") return new Promise<Response>((resolve) => answerSaves.push(() => resolve(new Response("{}"))));
      return Promise.resolve(new Response("{}"));
    });

    const firstSave = api.saveProgress("a-b", "c1", "c1-b1", 0);
    const secondSave = api.saveProgress("a-b", "c1", "c1-b2", 0);
    const reopened = api.getBook("a-b");
    await api.getBook("other-book");
    expect(calls).toEqual(["PUT /api/books/a-b/progress", "PUT /api/books/a-b/progress", "GET /api/books/other-book"]);

    // A faster newer save must not hide an older request still being written.
    answerSaves[1]!();
    await secondSave;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).not.toContain("GET /api/books/a-b");
    answerSaves[0]!();
    await firstSave;
    await reopened;
    expect(calls.at(-1)).toBe("GET /api/books/a-b");
  });

  it("should wait for pending saves across books before refreshing the shelf", async () => {
    const calls: string[] = [];
    const answerSaves: (() => void)[] = [];
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (init?.method === "PUT") return new Promise<Response>((resolve) => answerSaves.push(() => resolve(new Response("{}"))));
      return Promise.resolve(new Response("[]"));
    });
    const firstSave = api.saveProgress("a-b", "c1", "c1-b1", 0);
    const secondSave = api.saveProgress("other-book", "c1", "c1-b1", 0);
    const listed = api.listBooks();
    answerSaves[1]!();
    await secondSave;
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(calls).not.toContain("GET /api/books");
    answerSaves[0]!();
    await firstSave;
    await listed;
    expect(calls.at(-1)).toBe("GET /api/books");
  });

  it("should release a book waiting for a rejected save", async () => {
    let rejectSave: (reason: Error) => void = () => {};
    vi.stubGlobal("fetch", (_path: string, init?: RequestInit) =>
      init?.method === "PUT"
        ? new Promise<Response>((_resolve, reject) => (rejectSave = reject))
        : Promise.resolve(new Response("{}")),
    );
    const saved = api.saveProgress("a-b", "c1", "c1-b1", 0).catch(() => {});
    const reopened = api.getBook("a-b");
    rejectSave(new TypeError("Failed to fetch"));
    await saved;
    await expect(reopened).resolves.toEqual({});
  });

  it("should be on its way before the library asks for the books, so the shelf shows the place just left", async () => {
    const calls: string[] = [];
    let answerSave: () => void = () => {};
    vi.stubGlobal("fetch", (path: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${path}`);
      if (init?.method === "PUT") return new Promise<Response>((resolve) => (answerSave = () => resolve(new Response("{}", { status: 200 }))));
      return Promise.resolve(new Response("[]", { status: 200 }));
    });

    const saved = api.saveProgress("a-b", "c1", "c1-b1", 0);
    const listed = api.listBooks();
    await Promise.resolve();
    expect(calls).toEqual(["PUT /api/books/a-b/progress"]);

    answerSave();
    await saved;
    await listed;
    expect(calls).toEqual(["PUT /api/books/a-b/progress", "GET /api/books"]);
  });

  it("should not hold the library up when the save fails", async () => {
    vi.stubGlobal("fetch", (_path: string, init?: RequestInit) =>
      init?.method === "PUT" ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve(new Response("[]", { status: 200 })),
    );

    await api.saveProgress("a-b", "c1", "c1-b1", 0).catch(() => {});
    await expect(api.listBooks()).resolves.toEqual([]);
  });
});
