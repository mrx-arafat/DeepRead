import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceEntry, SourcePage } from "../../../shared/collections.ts";
import { listKey, Shelves } from "./shelves.ts";
import type { Ask, Question } from "./shelves.ts";

const entry = (id: string): SourceEntry => ({ id, title: `Book ${id}`, author: null, year: null, summary: null, words: 0, format: "epub", sourceUrl: null });
const page = (ids: string[], cursor: string | null = null, total = ids.length): SourcePage => ({ entries: ids.map(entry), cursor, total });
const shelf = (name: string, source = "gutenberg"): Question => ({ source, shelf: name, words: "" });
const search = (words: string, source = "gutenberg"): Question => ({ source, shelf: null, words });

/** A source answered by hand: each question waits until the test settles it. */
function byHand() {
  const waiting = new Map<string, { answer: (page: SourcePage) => void; fail: (why: string) => void; signal: AbortSignal }>();
  const hold = (key: string, signal: AbortSignal) =>
    new Promise<SourcePage>((answer, reject) => waiting.set(key, { answer, fail: (why) => reject(new Error(why)), signal }));
  const ask: Ask = {
    sources: async () => [],
    shelves: async () => [],
    browse: (source, name, cursor, signal) => hold(`${source}/${name}@${cursor ?? ""}`, signal),
    search: (source, words, cursor, signal) => hold(`${source}?${words}@${cursor ?? ""}`, signal),
    book: async (_source, id) => entry(id),
  };
  return { shelves: new Shelves(ask), waiting };
}

describe("Shelves", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = () => vi.advanceTimersByTimeAsync(0);

  it("should file a late answer under its own shelf, never in the shelf picked after it", async () => {
    const { shelves, waiting } = byHand();
    shelves.want([shelf("Poetry")]);
    const late = waiting.get("gutenberg/Poetry@")!;
    shelves.want([shelf("Novels")]);
    waiting.get("gutenberg/Novels@")!.answer(page(["1"]));
    late.answer(page(["2"]));
    await settle();
    expect(late.signal.aborted).toBe(true);
    expect(shelves.read().lists.get(listKey(shelf("Novels")))?.books.map((book) => book.key)).toEqual(["gutenberg:1"]);
    expect(shelves.read().lists.has(listKey(shelf("Poetry")))).toBe(false);
  });

  it("should show the quick source while the slow one is still looking, and say when it failed", async () => {
    const { shelves, waiting } = byHand();
    const both = [search("dickens"), search("dickens", "archive")];
    const states = () => both.map((question) => shelves.read().lists.get(listKey(question))?.state);
    shelves.want(both);
    await vi.advanceTimersByTimeAsync(150);
    expect([...waiting.keys()]).toEqual(["gutenberg?dickens@"]);
    waiting.get("gutenberg?dickens@")!.answer(page(["98"]));
    await vi.advanceTimersByTimeAsync(450);
    expect(states()).toEqual(["ready", "loading"]);
    waiting.get("archive?dickens@")!.fail("Internet Archive did not answer. Try again in a moment.");
    await settle();
    expect(states()).toEqual(["ready", "failed"]);
    // Asked for again, only the one that failed goes out.
    waiting.clear();
    shelves.want(both);
    await vi.advanceTimersByTimeAsync(600);
    expect([...waiting.keys()]).toEqual(["archive?dickens@"]);
  });

  it("should ask only about the words typing stopped at", async () => {
    const { shelves, waiting } = byHand();
    for (const words of ["di", "dic", "dick"]) {
      shelves.want([search(words)]);
      await vi.advanceTimersByTimeAsync(100);
    }
    await vi.advanceTimersByTimeAsync(100);
    expect([...waiting.keys()]).toEqual(["gutenberg?dick@"]);
  });

  it("should add the next page to a list once, and keep its books when that page does not come", async () => {
    const { shelves, waiting } = byHand();
    const key = listKey(shelf("Novels"));
    const held = () => shelves.read().lists.get(key)!;
    shelves.want([shelf("Novels")]);
    waiting.get("gutenberg/Novels@")!.answer(page(["1", "2"], "2", 4));
    await settle();
    shelves.more(key);
    waiting.get("gutenberg/Novels@2")!.fail("No answer.");
    await settle();
    expect([held().state, held().more, held().books.length]).toEqual(["ready", "failed", 2]);
    shelves.more(key);
    shelves.more(key);
    waiting.get("gutenberg/Novels@2")!.answer(page(["2", "3"], null, 4));
    await settle();
    expect(held().books.map((book) => book.id)).toEqual(["1", "2", "3"]);
    expect([held().more, held().cursor]).toEqual(["idle", null]);
  });
});
