import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createCanvas, loadImage } from "@napi-rs/canvas";
import { afterEach, expect, it, vi } from "vitest";
import type { BookDiagnostics } from "../../shared/diagnostics.ts";
import type { Block, ParsedBook } from "../../shared/types.ts";
import { createLibrary } from "../library.ts";
import type { ObjectStore } from "../storage.ts";
import { createReviewJobs, selectReviewPages } from "./jobs.ts";
import type { ReviewPageInput, ReviewReply } from "./types.ts";
import type { applyReviewOps } from "./validate.ts";
import { ReviewProblem } from "./provider.ts";
import type { reviewPage } from "./provider.ts";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(ready => { resolve = ready; });
  return { promise, resolve };
}

const book: ParsedBook = { title: "Example", author: null, pageCount: 8, warnings: ["Lost text on pages 2, 4–5.", "The PDF has no outline."],
  chapters: [{ id: "c1", title: "First chapter", startPage: 1, endPage: 8,
    blocks: Array.from({ length: 8 }, (_, n): Block => ({ id: 'b' + (n + 1), page: n + 1, type: "paragraph", text: "Text" })) }] };
const diag: BookDiagnostics = { version: 1, pages: [{ page: 3, flags: ["coverage"], source: "native" }],
  blocks: { b1: { flags: ["low-confidence"], minConfidence: 40, boxes: [{ page: 1, x0: 0.25, x1: 0.75, y0: 0.1, y1: 0.6 }] } } };
const config = { baseUrl: "http://localhost:4567/v1", model: "local", kind: "openai" as const, maxImages: 4, timeoutMs: 120000, apiKey: null, maxPages: 50 };
const settings = { forProfile: (owner: string) => owner === "owner" ? config : null };
const png = createCanvas(80, 60).toBuffer("image/png");
const render = async () => ({ width: 80, height: 60, data: new Uint8Array(png), type: "image/png" as const });
const reply = async (page: ReviewPageInput): Promise<ReviewReply> => ({ verdict: "fixed", ops: [{ op: "fix_text", block: page.blocks[0]!.id, text: "Better text" }] });
const apply: typeof applyReviewOps = (blocks, ops) => ({
  blocks: blocks.map(block => {
    const op = ops.find(op => op.block === block.id);
    return op?.op === "fix_text" ? { ...block, text: op.text } : block;
  }), results: ops.map(op => ({ op, status: "applied" })),
});

const dirs: string[] = [];
afterEach(async () => { for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true }); });

async function setup(provider: typeof reviewPage = reply, limit?: number) {
  const files = new Map<string, Buffer>();
  const store: ObjectStore = {
    kind: "local", read: async key => files.get(key) ?? null, size: async key => files.get(key)?.length ?? null,
    list: async prefix => [...files].filter(([key]) => key.startsWith(prefix)).map(([key, bytes]) => ({ key, size: bytes.length })),
    write: async (key, data) => { files.set(key, Buffer.from(data)); },
    putFile: async (key, path) => { files.set(key, await readFile(path)); },
    remove: async keys => { for (const key of keys) files.delete(key); },
    removeAll: async prefix => { for (const key of files.keys()) if (key.startsWith(prefix)) files.delete(key); },
    stream: async () => null, download: async () => false,
  };
  const dir = await mkdtemp(join(tmpdir(), "deepread-review-"));
  dirs.push(dir);
  const library = createLibrary(dir, { store, limit });
  const jobs = createReviewJobs(settings, { reviewPage: provider, applyReviewOps: apply, render });
  const uploadPath = await library.newUploadPath("Example");
  await writeFile(uploadPath, "%PDF-fixture");
  const { id } = await library.add({ uploadPath, sha256: "a".repeat(64), cover: null, parsed: book, reviewPlan: jobs.plan("owner") });
  return { id, library, jobs, store, files, dir };
}

it("selects flagged pages and block boxes, uses OCR and page warnings only without diagnostics, and caps in page order", () => {
  expect(selectReviewPages(book, diag, 1)).toEqual([1]);
  expect(selectReviewPages(book, { version: 1, pages: [], blocks: {} }, 50)).toEqual([]);
  const other = structuredClone(book);
  other.chapters[0]!.blocks[6]!.format = "figure-text";
  expect(selectReviewPages(other, undefined, 50)).toEqual([2, 4, 5, 7]);
});

it("queues on import, crops flagged blocks, saves page results and publishes updated chapters with their counts", async () => {
  const provider = vi.fn(reply);
  const { jobs, library, id, store, files, dir } = await setup(provider);
  expect(jobs.plan("other")).toBeUndefined();
  expect((await library.detail(id))?.review?.state).toBe("queued");
  await store.write('books/' + id + '/diagnostics.json', JSON.stringify(diag));
  await jobs.resume("owner", library);
  await jobs.idle();
  expect(provider.mock.calls.map(([input]) => input.page)).toEqual([1, 3]);
  const crop = provider.mock.calls[0]![0].crops[0]!;
  expect(crop.blockId).toBe("b1");
  expect(await loadImage(crop.image)).toMatchObject({ width: 40, height: 30 });
  expect((await library.detail(id))?.review).toEqual({ state: "done", done: 2, total: 2, fixed: 2, unsure: 0 });
  expect(jobs.last()).toEqual({ at: expect.any(String), owner: "owner", pages: 2, fixed: 2, problem: null });
  expect([...files.keys()].filter(key => /\/review\/.*\/\d+\.json$/.test(key))).toHaveLength(2);
  const reopened = createLibrary(dir, { store });
  expect((await reopened.book(id))?.chapters[0]?.blocks[0]?.text).toBe("Better text");
  expect((await reopened.detail(id))?.wordCount).toBe(10);
});

it("resumes after a restart without sending a finished page twice", async () => {
  const first = vi.fn(reply);
  const s = await setup(first);
  // The first page checkpoint reached storage. The process stopped before the next page completed.
  const secondPage = deferred<void>();
  const stopped = deferred<void>();
  const jobs = createReviewJobs(settings, { render, applyReviewOps: apply, reviewPage: async (input, config, signal) => {
    if (input.page === 4) {
      secondPage.resolve();
      await stopped.promise;
      signal!.throwIfAborted();
    }
    return first(input);
  } });
  await jobs.resume("owner", s.library);
  await secondPage.promise;
  jobs.stop();
  stopped.resolve();
  await jobs.idle();
  const reopened = createLibrary(s.dir, { store: s.store });
  await s.jobs.resume("owner", reopened);
  await s.jobs.idle();
  expect(first.mock.calls.map(([input]) => input.page)).toEqual([2, 4, 5]);
  // The page saved before the restart is counted too.
  expect((await reopened.detail(s.id))?.review).toMatchObject({ state: "done", fixed: 3 });
});

it.each(["cancel", "delete", "close"] as const)("aborts an in-flight provider on %s and ignores its late reply", async action => {
  const started = deferred<AbortSignal>();
  const release = deferred<void>();
  const s = await setup(async (input, _config, signal) => {
    started.resolve(signal!);
    await release.promise;
    return reply(input);
  });
  await s.jobs.resume("owner", s.library);
  const signal = await started.promise;
  if (action === "cancel") await s.library.review.cancel(s.id);
  else if (action === "delete") await s.library.remove(s.id);
  else await s.library.close();
  expect(signal.aborted).toBe(true);
  release.resolve();
  await s.jobs.idle();
  expect((await s.library.detail(s.id))?.review?.state).toBe(action === "cancel" ? "skipped" : action === "close" ? "running" : undefined);
  expect([...s.files.keys()].some(key => key.includes("/review/"))).toBe(false);
});

it.each(["note", "progress"] as const)("keeps suggestions when a %s exists", async anchor => {
  const s = await setup();
  if (anchor === "note") await s.library.changeNotes(s.id, { kind: "put", before: null,
    note: { id: "n1", blockId: "b2", chapterId: "c1", mode: "word", lang: "bn", quote: "Text" } });
  else await s.library.setProgress(s.id, "c1", "b2", 1);
  await s.jobs.resume("owner", s.library);
  await s.jobs.idle();
  expect((await s.library.book(s.id))?.chapters[0]?.blocks[1]?.text).toBe("Text");
  expect((await s.library.detail(s.id))?.review).toMatchObject({ state: "done", fixed: 0, note: expect.stringMatching(/suggestions/i) });
  expect(await s.library.review.page(s.id, 2)).toMatchObject({ results: [{ status: "applied" }] });
});

it("tells the admin why a check failed and the reader only that it did, and tries again until the owner has begun the book", async () => {
  const s = await setup(async () => { throw new ReviewProblem("HTTP 401", "The service refused the key."); });
  await s.jobs.resume("owner", s.library);
  await s.jobs.idle();
  const failed = { state: "failed", error: "The text check did not finish. You can read the book as it is." };
  expect((await s.library.detail(s.id))?.review).toMatchObject(failed);
  expect(s.jobs.last()).toMatchObject({ owner: "owner", fixed: 0, problem: "The service refused the key." });
  s.jobs.modelWorks();
  expect(s.jobs.last()).toBeNull();
  expect(await s.jobs.retry("owner", s.library, s.id)).toBe("queued");
  await s.jobs.idle();
  await s.library.setProgress(s.id, "c1", "b2", 1);
  expect(await s.jobs.retry("owner", s.library, s.id)).toBe("started");
  expect((await s.library.detail(s.id))?.review).toMatchObject(failed);
});

it("counts only saved pages and leaves the imported chapters readable when a result exceeds quota", async () => {
  const s = await setup();
  const limit = (await s.library.usage()).used + 160;
  const limited = createLibrary(s.dir, { store: s.store, limit });
  await s.jobs.resume("owner", limited);
  await s.jobs.idle();
  expect((await limited.detail(s.id))?.review).toMatchObject({ state: "failed", done: 0 });
  expect(s.jobs.last()?.problem).toMatch(/room/);
  expect(await limited.review.page(s.id, 2)).toBeNull();
  expect((await limited.book(s.id))?.chapters).toEqual(book.chapters);
  expect((await limited.usage()).used).toBeLessThanOrEqual(limit);
});

it("runs one provider request at a time across libraries, including identical book ids", async () => {
  const first = await setup(), second = await setup();
  let running = 0, peak = 0;
  const entered = deferred<void>(), release = deferred<void>();
  const provider: typeof reviewPage = async input => {
    running++;
    peak = Math.max(peak, running);
    entered.resolve();
    await release.promise;
    running--;
    return reply(input);
  };
  const jobs = createReviewJobs(settings, { render, reviewPage: provider, applyReviewOps: apply });
  await jobs.resume("owner", first.library);
  await entered.promise;
  await jobs.resume("owner", second.library);
  expect((await second.library.detail(second.id))?.review?.state).toBe("queued");
  release.resolve();
  await jobs.idle();
  expect(peak).toBe(1);
  expect((await second.library.detail(second.id))?.review?.state).toBe("done");
});

it("does not send pixels after profile access is withdrawn during rendering", async () => {
  const s = await setup();
  let enabled = true;
  const provider = vi.fn(reply);
  const jobs = createReviewJobs({ forProfile: () => enabled ? config : null }, {
    render: async () => { enabled = false; return render(); }, reviewPage: provider, applyReviewOps: apply,
  });
  await jobs.resume("owner", s.library);
  await jobs.idle();
  expect(provider).not.toHaveBeenCalled();
  expect((await s.library.detail(s.id))?.review?.state).toBe("failed");
});

it("keeps a page that needs a person as a suggestion even for an unopened book", async () => {
  const s = await setup(async input => ({ ...(await reply(input)), verdict: "needs_human" }));
  await s.jobs.resume("owner", s.library);
  await s.jobs.idle();
  expect((await s.library.detail(s.id))?.review).toMatchObject({ state: "done", fixed: 0, unsure: 3, note: expect.stringMatching(/suggestion/i) });
  expect((await s.library.book(s.id))?.chapters).toEqual(book.chapters);
  expect((await s.library.review.page(s.id, 2))?.verdict).toBe("needs_human");
});
