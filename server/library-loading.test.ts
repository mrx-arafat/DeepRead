import { afterEach, describe, expect, it } from "vitest";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ParsedBook } from "../shared/types.ts";
import { copyBooks } from "./copy-books.ts";
import { createEncryptedStore, startsSealed } from "./encrypted-store.ts";
import type { BookDiagnostics } from "../shared/diagnostics.ts";
import { createLibrary } from "./library.ts";
import { createLocalStore } from "./storage.ts";

const fixture = (text = "Original passage."): ParsedBook => ({
  title: "Loading", author: null, pageCount: 1, warnings: [],
  chapters: [{ id: "c1", title: "One", startPage: 1, endPage: 1,
    blocks: [{ id: "c1-b1", type: "paragraph", page: 1, text }] }],
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((ready, failed) => { resolve = ready; reject = failed; });
  return { promise, resolve, reject };
}

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })));
});

async function setup(parsed = fixture()) {
  const dir = await mkdtemp(join(tmpdir(), "deepread-loading-"));
  folders.push(dir);
  const raw = createLocalStore(dir);
  const initial = createLibrary(dir, { store: raw });
  const uploadPath = await initial.newUploadPath("Loading");
  await writeFile(uploadPath, "%PDF-fixture");
  const { id } = await initial.add({ uploadPath, sha256: "a".repeat(64), parsed, cover: null });
  await initial.close();
  const started = deferred<Buffer | null>();
  const release = deferred<Buffer | null>();
  let reads = 0;
  const store = { ...raw, async read(key: string) {
    const data = await raw.read(key);
    if (key === `books/${id}/book.json` && ++reads === 1) {
      started.resolve(data);
      return release.promise;
    }
    return data;
  } };
  return { id, dir, library: createLibrary(dir, { store }), started, release, reads: () => reads };
}

describe("concurrent parsed book loading", () => {
  it("shares one cold read between opening details and chapter text", async () => {
    const state = await setup();
    const opening = Promise.all([state.library.detail(state.id), state.library.book(state.id)]);
    const data = await state.started.promise;
    state.release.resolve(data);
    const [detail, book] = await opening;
    expect(detail?.chapters[0]?.id).toBe("c1");
    expect(detail).not.toHaveProperty("pageLabels");
    expect(book).toEqual(fixture());
    expect(state.reads()).toBe(1);
    expect(await state.library.book(state.id)).toEqual(book);
    expect(state.reads()).toBe(1);
  });

  it("serves stored printed page labels, and what each part it made opens with, when a book opens again", async () => {
    const pageLabels = { "1": "xii" };
    const state = await setup({ ...fixture("The river ran slowly past the old mill and nobody said why."), pageLabels, madeParts: true });
    const opening = state.library.detail(state.id);
    state.release.resolve(await state.started.promise);
    expect(await opening).toMatchObject({ pageLabels, madeParts: true, chapters: [{ opening: "The river ran slowly past the old mill..." }] });
    expect(await state.library.book(state.id)).toHaveProperty("pageLabels", pageLabels);
    expect((await state.library.list())[0]).not.toHaveProperty("pageLabels");
  });

  it("retries a failed shared read rather than retaining its rejection", async () => {
    const state = await setup();
    const opening = Promise.allSettled([state.library.detail(state.id), state.library.book(state.id)]);
    await state.started.promise;
    state.release.reject(new Error("Storage temporarily unavailable"));
    expect((await opening).map((result) => result.status)).toEqual(["rejected", "rejected"]);
    expect(state.reads()).toBe(1);
    expect(await state.library.book(state.id)).toEqual(fixture());
    expect(state.reads()).toBe(2);
  });

  it("keeps the book being read parsed, and more than four small books with it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "deepread-loading-"));
    folders.push(dir);
    const raw = createLocalStore(dir);
    const reads: string[] = [];
    const library = createLibrary(dir, { store: { ...raw, read: (key) => (reads.push(key), raw.read(key)) } });
    const ids: string[] = [];
    for (let n = 0; n < 6; n++) {
      const uploadPath = await library.newUploadPath(`Book ${n}`);
      await writeFile(uploadPath, "%PDF-fixture");
      ids.push((await library.add({ uploadPath, sha256: String(n).repeat(64), parsed: { ...fixture(), title: `Book ${n}` }, cover: null })).id);
    }
    const bookReads = () => reads.filter((key) => key.endsWith("/book.json")).length;
    // The first book is read between each of the others, as a reader goes back to it.
    for (const id of ids) {
      await library.book(id);
      await library.book(ids[0]!);
    }
    expect(bookReads()).toBe(6);
    for (const id of ids) await library.book(id);
    expect(bookReads()).toBe(6);
  });

  it("does not publish a stale read after deletion and reimport of the same ID", async () => {
    const state = await setup();
    const old = state.library.book(state.id);
    const oldData = await state.started.promise;
    expect(await state.library.remove(state.id)).toBe(true);
    const uploadPath = await state.library.newUploadPath("Loading");
    await writeFile(uploadPath, "%PDF-fixture");
    const added = await state.library.add({ uploadPath, sha256: "a".repeat(64), parsed: fixture("Replacement passage."), cover: null });
    expect(added.id).toBe(state.id);
    expect(await state.library.book(state.id)).toEqual(fixture("Replacement passage."));
    state.release.resolve(oldData);
    expect(await old).toBeNull();
    expect(await state.library.book(state.id)).toEqual(fixture("Replacement passage."));
    expect(state.reads()).toBe(2);
  });
});

it("stores import diagnostics separately, counts their bytes, and copies and removes them with the book", async () => {
  const dir = await mkdtemp(join(tmpdir(), "deepread-diagnostics-"));
  folders.push(dir);
  const raw = createLocalStore(dir);
  const store = createEncryptedStore(raw, Buffer.alloc(32, 7));
  const library = createLibrary(dir, { store });
  const diagnostics: BookDiagnostics = { version: 1, pages: [{ page: 1, source: "native", coverage: 1, flags: [] }],
    blocks: { "c1-b1": { boxes: [{ page: 1, x0: 0, y0: 0, x1: 1, y1: 1 }], flags: [] } } };
  const parsed = { ...fixture(), diagnostics };
  const uploadPath = await library.newUploadPath("Test");
  await writeFile(uploadPath, "%PDF-fixture");
  const upload = { uploadPath, sha256: "a".repeat(64), parsed, cover: null };
  const { id } = await library.add(upload);
  const key = `books/${id}/diagnostics.json`;
  expect(await store.read(key)).toEqual(Buffer.from(JSON.stringify(diagnostics)));
  expect(startsSealed((await raw.read(key))!)).toBe(true);
  expect(await library.book(id)).toEqual(fixture());
  expect(JSON.parse((await store.read(`books/${id}/book.json`))!.toString())).toEqual(fixture());
  const used = (await library.usage()).used;
  const copy = createLocalStore(join(dir, "copy"));
  await copyBooks(store, copy, { tempDir: dir, limit: used });
  expect(await copy.read(key)).toEqual(await store.read(key));
  expect(await library.remove(id)).toBe(true);
  expect(await store.read(key)).toBeNull();
  expect((await library.usage()).used).toBe(0);

  const limited = createLibrary(dir, { store, limit: used - 1 });
  const again = await limited.newUploadPath("Test");
  await writeFile(again, "%PDF-fixture");
  await expect(limited.add({ ...upload, uploadPath: again })).rejects.toMatchObject({ name: "StorageFullError" });
  expect(await limited.list()).toEqual([]);
  const legacy = await limited.add({ ...upload, uploadPath: again, parsed: fixture() });
  expect(await limited.diagnostics(legacy.id)).toBeNull();
  expect((await limited.usage()).used + Buffer.byteLength(JSON.stringify(diagnostics))).toBe(used);
});
