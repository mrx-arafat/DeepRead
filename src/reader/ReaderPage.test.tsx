import { expect, it, vi } from "vitest";
import { NOT_REACHABLE, OFFLINE } from "../api.ts";
import { chaptersHere, pageProblem } from "./ReaderPage.tsx";

vi.mock("../prefs.ts", () => ({ usePrefs: () => ({}), setPrefs: () => {}, useReadingLayout: () => "scroll" }));

it("says that only the chapter is missing when the book is here and DeepRead cannot be reached", () => {
  for (const message of [OFFLINE, NOT_REACHABLE]) {
    expect(pageProblem(null, message)).toEqual({ heading: "This chapter is not on this device", message, away: "chapter" });
    // The book itself never came: nothing of it can be read, but it can be asked for again.
    expect(pageProblem(message, null)).toEqual({ heading: "This book can't be opened", message, away: "book" });
  }
  // DeepRead answered, so asking again would bring the same answer.
  expect(pageProblem(null, "This book has no chapters to read.")).toEqual({ heading: "This book can't be opened", message: "This book has no chapters to read.", away: null });
  expect(pageProblem(null, null)).toBeNull();
});

it("offers the chapters kept on this device for this reader, in book order", async () => {
  const chapters = ["c1", "c2", "c3"].map((id) => ({ id, title: id, startPage: 1, endPage: 1, kind: "body" as const, wordCount: 1 }));
  const kept = new Set(["/api/books/book/chapters/c3", "/api/books/book/chapters/c1"]);
  const read = async (reader: string, path: string) => (reader === "ana" && kept.has(path) ? new Response("{}") : undefined);
  expect((await chaptersHere({ id: "book", chapters }, "ana", read)).map(({ id }) => id)).toEqual(["c1", "c3"]);
  expect(await chaptersHere({ id: "book", chapters }, "ben", read)).toEqual([]);
});
