import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { KeptWord } from "../../shared/types.ts";
import { applyWordChange } from "../../shared/words.ts";
import type { WordChange } from "../../shared/words.ts";
import { api, ApiFailure, streamText } from "../api.ts";
import { setReader } from "../library/shelfCache.ts";
import { markStoredCopy } from "../offline/bookStore.ts";
import { changeWords, dismissWords, followWords, forgetWords, loadWords, readWords } from "./wordsStore.ts";

vi.mock("../api.ts", async (original) => ({ ...(await original<typeof import("../api.ts")>()), api: { getWords: vi.fn(), changeWord: vi.fn(), translate: vi.fn() }, streamText: vi.fn() }));

const word = (id: string, offset: number): KeptWord => ({ id, word: id, native: "x", lang: "bn", line: id, lineOffset: 0, bookId: "b", bookTitle: "B", chapterId: "c1", chapterTitle: "One", blockId: "p1", offset, keptAt: "2026-12-27T00:00:00.000Z" });
const put = (id: string, offset: number): WordChange => ({ kind: "put", word: word(id, offset) });
const ids = (reader = "me") => readWords(reader).list?.map((kept) => kept.id) ?? null;
const waiting = (reader = "me") => [...readWords(reader).waiting];

function later(): { promise: Promise<void>; done: () => void; fail: (error: Error) => void } {
  let done!: () => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<void>((resolve, reject) => [done, fail] = [resolve, reject]);
  return { promise, done, fail };
}

/** localStorage, kept in a Map. */
function memoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => void map.set(key, value),
    removeItem: (key) => void map.delete(key),
    clear: () => map.clear(),
  };
}

const offline = () => new ApiFailure("unreachable", "You are offline.", 0);

/** DeepRead with its list, taking changes until `fails` says otherwise; `sent` is every change that reached it. */
function deepRead(...list: KeptWord[]) {
  const server = { list, fails: null as (() => Error) | null, sent: [] as string[] };
  vi.mocked(api.getWords).mockImplementation(async () => {
    if (server.fails) throw server.fails();
    return server.list;
  });
  vi.mocked(api.changeWord).mockImplementation(async (change, reader) => {
    if (server.fails) throw server.fails();
    server.sent.push(`${reader}: ${change.kind} ${change.kind === "put" ? change.word.id : change.id}`);
    server.list = applyWordChange(server.list, change);
  });
  return server;
}

describe("wordsStore", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("localStorage", memoryStorage());
    forgetWords();
    setReader("me");
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("should keep a word still being saved when the list is asked for again in the meantime", async () => {
    const first = later();
    const second = later();
    vi.mocked(api.changeWord).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.mocked(api.getWords).mockResolvedValue([word("a", 0)]);
    await loadWords("me");

    const one = changeWords("me", put("b", 5));
    const two = changeWords("me", put("c", 9));
    vi.mocked(api.getWords).mockResolvedValue([word("a", 0), word("b", 5)]);
    first.done();
    await one;
    await vi.waitFor(() => expect(api.getWords).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(ids()).toEqual(["a", "b", "c"]);

    vi.mocked(api.getWords).mockResolvedValue([word("a", 0), word("b", 5), word("c", 9)]);
    second.done();
    await two;
    expect(ids()).toEqual(["a", "b", "c"]);
  });

  it("should take back only the change DeepRead refused, and fetch a list it never had", async () => {
    const refused = later();
    vi.mocked(api.changeWord).mockReturnValueOnce(refused.promise);
    vi.mocked(api.getWords).mockResolvedValue([word("a", 0)]);

    const change = changeWords("me", put("b", 5));
    expect(ids()).toEqual(["b"]);
    refused.fail(new ApiFailure("words_full", "My words is full.", 409));
    await expect(change).rejects.toThrow("My words is full.");
    await vi.waitFor(() => expect(ids()).toEqual(["a"]));
    expect(readWords("me").unsent).toEqual([]);
  });

  it("should hold a word kept with no DeepRead to reach, for its reader alone, through a reload, and send it once", async () => {
    const server = deepRead(word("a", 0));
    await loadWords("me");
    server.fails = offline;
    await changeWords("me", put("b", 5));
    expect([ids(), waiting()]).toEqual([["a", "b"], ["b"]]);

    // A reload, still offline and with no kept copy of the list; and someone else at this browser.
    forgetWords();
    await loadWords("me");
    expect([ids(), waiting()]).toEqual([["b"], ["b"]]);
    server.fails = null;
    setReader("ana");
    await loadWords("ana");
    // A page of mine that is still open sends nothing while she is here.
    await loadWords("me");
    expect([ids("ana"), waiting("ana"), server.sent]).toEqual([["a"], [], []]);

    setReader("me");
    await loadWords("me");
    await loadWords("me");
    expect([ids(), waiting(), server.sent]).toEqual([["a", "b"], [], ["me: put b"]]);
  });

  it("should keep a waiting word through answers that mean not now, and give it back with the reason when it is refused", async () => {
    const server = deepRead(word("a", 0));
    await loadWords("me");
    server.fails = offline;
    await changeWords("me", put("b", 5));
    for (const [code, status] of [["sign_in_required", 401], ["reader_changed", 409], ["busy", 429], ["internal", 500]] as const) {
      server.fails = () => new ApiFailure(code, "Not now.", status);
      await loadWords("me");
      expect([code, waiting()]).toEqual([code, ["b"]]);
    }

    server.fails = null;
    vi.mocked(api.changeWord).mockRejectedValueOnce(new ApiFailure("words_full", "My words is full.", 409));
    await loadWords("me");
    forgetWords();
    await loadWords("me");
    expect([ids(), waiting()]).toEqual([["a"], []]);
    const [unsent] = readWords("me").unsent;
    expect(unsent).toMatchObject({ said: "My words is full.", change: put("b", 5) });
    dismissWords("me", unsent!.id);
    expect(readWords("me").unsent).toEqual([]);
  });

  it("should hold a new word for its reader when someone else is signed in by now, or nobody", async () => {
    const server = deepRead();
    for (const [code, status] of [["reader_changed", 409], ["sign_in_required", 401]] as const) {
      setReader("me");
      await loadWords("me");
      vi.mocked(api.changeWord).mockImplementationOnce(async () => {
        // What the session does as it hears of the refusal.
        forgetWords();
        setReader("ana");
        throw new ApiFailure(code, "Not you.", status);
      });
      await changeWords("me", put(code, status));
      expect([code, waiting(), readWords("me").why, waiting("ana")]).toEqual([code, [code], "sign-in", []]);
    }
    setReader("me");
    await loadWords("me");
    expect([waiting(), server.sent]).toEqual([[], ["me: put reader_changed", "me: put sign_in_required"]]);
  });

  it("should take a word away for good when its answer was lost and it was removed offline", async () => {
    const server = deepRead();
    await loadWords("me");
    vi.mocked(api.changeWord).mockImplementationOnce(async (change) => {
      server.list = applyWordChange(server.list, change);
      server.fails = offline;
      throw offline();
    });
    await changeWords("me", put("b", 5));
    await changeWords("me", { kind: "remove", id: "b" });
    expect(ids()).toEqual([]);
    server.fails = null;
    await loadWords("me");
    expect([ids(), server.list, server.sent]).toEqual([[], [], ["me: remove b"]]);
  });

  it("should ask again by itself for a list it never had, or has an old copy of, and stop once it has it", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", Object.assign(new EventTarget(), { visibilityState: "visible" }));
    const server = deepRead(word("hers", 1));
    server.fails = offline;
    const stop = followWords("me");
    await vi.advanceTimersByTimeAsync(1_000);
    expect([ids(), readWords("me").error]).toEqual([null, "You are offline."]);
    // Then from the copy kept on this device, which is no newer than when it was kept.
    const copy = [word("mine", 2)];
    markStoredCopy(copy);
    vi.mocked(api.getWords).mockImplementation(async () => (server.fails ? copy : server.list));
    await vi.advanceTimersByTimeAsync(10_000);
    expect(ids()).toEqual(["mine"]);
    server.fails = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect([ids(), readWords("me").error]).toEqual([["hers"], null]);
    const asked = vi.mocked(api.getWords).mock.calls.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(vi.mocked(api.getWords).mock.calls.length).toBe(asked);
    stop();
  });

  it("should have a word kept without a translation translated as it is sent, and not hold up the others when nobody can", async () => {
    const server = deepRead();
    server.fails = offline;
    const bare = (id: string, offset: number): WordChange => ({ kind: "put", word: { ...word(id, offset), native: "" } });
    for (const [at, id] of ["neither", "tutor", "dictionary", "marks"].entries()) await changeWords("me", bare(id, at));
    forgetWords();
    await loadWords("me");
    expect([ids(), vi.mocked(streamText).mock.calls]).toEqual([["neither", "tutor", "dictionary", "marks"], []]);

    server.fails = null;
    vi.mocked(streamText).mockImplementation(async (_path, body) => {
      const { selection } = body as { selection: string };
      if (selection === "tutor") return "Bangla: **shikkhok**\nMeaning: One who *teaches*.";
      if (selection === "marks") return "Bangla: ****";
      throw new ApiFailure("ai_refused", "Today's limit is used up.", 409);
    });
    vi.mocked(api.translate).mockImplementation(async (text, lang) => {
      if (text !== "neither") return { text, lang, translation: "obhidhan" };
      throw new ApiFailure("translate_unavailable", "Not now.", 502);
    });
    await loadWords("me");
    await loadWords("me");
    expect(server.list.map(({ id, native, meaning }) => [id, native, meaning])).toEqual([["tutor", "shikkhok", "One who teaches."], ["dictionary", "obhidhan", undefined], ["marks", "obhidhan", undefined]]);
    expect([ids(), waiting(), readWords("me").why]).toEqual([["tutor", "dictionary", "marks", "neither"], ["neither"], "later"]);
    expect(vi.mocked(streamText).mock.calls.map(([path, body]) => [path, body])).toEqual(
      ["neither", "tutor", "dictionary", "marks"].map((selection) => ["/api/ai/explain", { bookId: "b", chapterId: "c1", blockId: "p1", selection, mode: "word", lang: "bn" }]),
    );
  });

  it("should send what another tab holds too, and lose neither tab's", async () => {
    const server = deepRead();
    // The same page a second time, over the one localStorage.
    vi.resetModules();
    vi.doMock("../api.ts", () => ({ api, ApiFailure, unreachable: (error: unknown) => error instanceof ApiFailure && error.status === 0 }));
    const tab = await import("./wordsStore.ts");
    await Promise.all([loadWords("me"), tab.loadWords("me")]);
    server.fails = offline;
    await Promise.all([changeWords("me", put("b", 5)), tab.changeWords("me", put("c", 9))]);
    server.fails = null;
    await Promise.all([loadWords("me"), tab.loadWords("me")]);
    expect([...server.sent].sort()).toEqual(["me: put b", "me: put c"]);
    expect([ids()?.sort(), tab.readWords("me").list?.length]).toEqual([["b", "c"], 2]);
  });
});
