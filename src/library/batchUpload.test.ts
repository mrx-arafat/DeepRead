import { afterEach, describe, expect, it } from "vitest";
import type { BookDetail } from "../../shared/types.ts";
import { ApiFailure } from "../api.ts";
import type { api } from "../api.ts";
import { batchSummary, cancelBatch, dismissBatch, readBatch, startBatch } from "./batchUpload.ts";

const files = (...names: string[]) => names.map((name) => new File(["x"], name));
const answer = (alreadyHad = false) => ({ book: { id: "b" } as BookDetail, alreadyHad });
type Send = typeof api.uploadBook;

describe("adding several books", () => {
  afterEach(() => dismissBatch("single"));

  it("should count added, already there and failed books, and list each failure", async () => {
    const send: Send = async (file) => {
      if (file.name === "notes.txt") throw new Error("Not a book.");
      return answer(file.name === "again.epub");
    };
    await startBatch("single", files("a.epub", "again.epub", "notes.txt", "b.epub"), send);
    const result = readBatch()!.result!;
    expect(result).toEqual({ added: 2, already: 1, failures: ["notes.txt could not be added. Not a book."], unsure: [], unsent: 0 });
    expect(batchSummary(result)).toBe("Added 2 books. 1 was already in your library. 1 file could not be added:");
    expect(batchSummary({ added: 0, already: 2, failures: [], unsure: [], unsent: 0 })).toBe("No new books were added. 2 were already in your library.");
  });

  it("should name the pages of a book that could not be read", async () => {
    await startBatch("single", files("a.pdf", "b.pdf"), async (file) =>
      file.name === "a.pdf" ? { book: { id: "a", title: "Walden", unreadPages: [41] } as BookDetail, alreadyHad: false } : answer());
    expect(readBatch()!.result).toMatchObject({ added: 2, failures: [], unread: ["In \u201CWalden\u201D, page 41 could not be read. The book has a link to the original page in its place."] });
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

  it("should offer a file again while the server is busy", async () => {
    let tries = 0;
    await startBatch("single", files("a.epub", "b.epub"), async () => {
      if (++tries === 1) throw new ApiFailure("busy", "Busy.", 503);
      return answer();
    }, 0);
    expect(tries).toBe(3);
    expect(readBatch()!.result).toMatchObject({ added: 2, failures: [] });
  });

  it("should not call a book failed when contact is lost while DeepRead reads it", async () => {
    await startBatch("single", files("a.epub", "b.epub"), async (_file, watch) => {
      watch!.onSent!(1, 1);
      throw new ApiFailure("sign_in_required", "Sign in.", 401);
    });
    expect(batchSummary(readBatch()!.result!)).toBe("No new books were added. The sign-in changed, so 1 file was not added. 1 file may still arrive. Check your library.");
  });

  it("should cut off a file still being sent, and say it may have got there all the same", async () => {
    await startBatch("single", files("a.epub", "b.epub"), async (_file, watch) => {
      watch!.onSent!(1, 2);
      cancelBatch();
      watch!.signal!.throwIfAborted();
      return answer();
    });
    expect(readBatch()!.result).toEqual({
      added: 0,
      already: 0,
      failures: [],
      unsure: ["a.epub was cut off while being sent. It may still arrive. Check your library."],
      unsent: 1,
    });
  });

  it("should not doubt a file the busy server turned away before the reader cancelled", async () => {
    await startBatch("single", files("a.epub", "b.epub"), async () => {
      // Cancel lands during the wait that follows.
      setTimeout(cancelBatch);
      throw new ApiFailure("busy", "Busy.", 503);
    }, 1000);
    expect(readBatch()!.result).toMatchObject({ unsure: [], unsent: 2 });
  });
});
