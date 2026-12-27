import { beforeEach, describe, expect, it, vi } from "vitest";
import type { KeptWord } from "../../shared/types.ts";
import { api } from "../api.ts";
import { changeWords, forgetWords, loadWords, readWords } from "./wordsStore.ts";

vi.mock("../api.ts", () => ({ api: { getWords: vi.fn(), changeWord: vi.fn() } }));

const word = (id: string, offset: number): KeptWord => ({ id, word: id, native: "x", lang: "bn", line: id, lineOffset: 0, bookId: "b", bookTitle: "B", chapterId: "c1", chapterTitle: "One", blockId: "p1", offset, keptAt: "2026-12-27T00:00:00.000Z" });
const ids = () => readWords("me").list?.map((kept) => kept.id) ?? null;

function later(): { promise: Promise<void>; done: () => void; fail: (error: Error) => void } {
  let done!: () => void;
  let fail!: (error: Error) => void;
  const promise = new Promise<void>((resolve, reject) => [done, fail] = [resolve, reject]);
  return { promise, done, fail };
}

describe("wordsStore", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    forgetWords();
  });

  it("should keep a word still being saved when the list is asked for again in the meantime", async () => {
    const first = later();
    const second = later();
    vi.mocked(api.changeWord).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    vi.mocked(api.getWords).mockResolvedValue([word("a", 0)]);
    await loadWords("me");

    const one = changeWords("me", { kind: "put", word: word("b", 5) });
    const two = changeWords("me", { kind: "put", word: word("c", 9) });
    first.done();
    await one;
    await vi.waitFor(() => expect(api.getWords).toHaveBeenCalledTimes(2));
    await Promise.resolve();
    expect(ids()).toEqual(["a", "b", "c"]);

    vi.mocked(api.getWords).mockResolvedValue([word("a", 0), word("b", 5), word("c", 9)]);
    second.done();
    await two;
  });

  it("should take back only the change DeepRead refused, and fetch a list it never had", async () => {
    const refused = later();
    vi.mocked(api.changeWord).mockReturnValueOnce(refused.promise);
    vi.mocked(api.getWords).mockResolvedValue([word("a", 0)]);

    const change = changeWords("me", { kind: "put", word: word("b", 5) });
    refused.fail(new Error("DeepRead is not reachable."));
    await expect(change).rejects.toThrow("not reachable");
    await vi.waitFor(() => expect(ids()).toEqual(["a"]));
  });
});
