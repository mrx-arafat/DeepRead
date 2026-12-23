import { afterEach, describe, expect, it } from "vitest";
import type { BookDetail } from "../../shared/types.ts";
import type { api } from "../api.ts";
import { batchSummary, cancelBatch, dismissBatch, readBatch, startBatch } from "./batchUpload.ts";

const files = (...names: string[]) => names.map((name) => new File(["x"], name));
const answer = (alreadyHad = false) => ({ book: { id: "b" } as BookDetail, alreadyHad });
type Send = typeof api.uploadBook;

describe("adding several books", () => {
  afterEach(dismissBatch);

  it("should count added, already there and failed books, and list each failure", async () => {
    const send: Send = async (file) => {
      if (file.name === "notes.txt") throw new Error("Not a book.");
      return answer(file.name === "again.epub");
    };
    await startBatch("single", files("a.epub", "again.epub", "notes.txt", "b.epub"), send);
    const result = readBatch()!.result!;
    expect(result).toEqual({ added: 2, already: 1, failures: ["notes.txt could not be added. Not a book."], unsent: 0 });
    expect(batchSummary(result)).toBe("Added 2 books. 1 was already in your library. 1 file could not be added:");
    expect(batchSummary({ added: 0, already: 2, failures: [], unsent: 0 })).toBe("No new books were added. 2 were already in your library.");
  });

  it("should count the book DeepRead is already reading when cancelled, and send no more", async () => {
    const sent: string[] = [];
    await startBatch("single", files("a.epub", "b.epub", "c.epub"), async (file, watch) => {
      sent.push(file.name);
      watch!.onSent!(1, 1);
      cancelBatch();
      expect(watch!.signal!.aborted).toBe(false);
      expect(readBatch()!.running!.stopping).toBe(true);
      return answer();
    });
    expect(sent).toEqual(["a.epub"]);
    expect(batchSummary(readBatch()!.result!)).toBe("Added 1 book. You cancelled, so 2 files were not added.");
  });

  it("should cut off a file still being sent", async () => {
    await startBatch("single", files("a.epub", "b.epub"), async (_file, watch) => {
      watch!.onSent!(1, 2);
      cancelBatch();
      watch!.signal!.throwIfAborted();
      return answer();
    });
    expect(readBatch()!.result).toEqual({ added: 0, already: 0, failures: [], unsent: 2 });
  });
});
