import { createHash, randomUUID } from "node:crypto";
import type { BookDiagnostics } from "../../shared/diagnostics.ts";
import { reviewPending } from "../../shared/pdf-review.ts";
import type { LastReview } from "../../shared/pdf-review.ts";
import type { Block, ParsedBook } from "../../shared/types.ts";
import { LibraryClosedError, StorageFullError } from "../library.ts";
import type { Library } from "../library.ts";
import { reviewPage, ReviewProblem } from "./provider.ts";
import { applyReviewOps } from "./validate.ts";
import type { PageReview, ReviewPlan } from "./records.ts";
import type { ReviewSettings } from "./settings.ts";
import type { ReviewPageInput } from "./types.ts";

function ocrBlock(block: Block): boolean {
  return block.format === "figure-text" || Boolean(block.image?.ocrText) || /^Original scanned page \d+$/.test(block.image?.alt ?? "");
}

export function selectReviewPages(book: ParsedBook, diagnostics: BookDiagnostics | undefined, cap: number): number[] {
  const pages = new Set<number>();
  const add = (page: number) => { if (Number.isSafeInteger(page) && page > 0 && page <= book.pageCount) pages.add(page); };
  if (diagnostics) {
    for (const page of diagnostics.pages) if (page.flags.length) add(page.page);
    for (const block of Object.values(diagnostics.blocks)) if (block.flags.length) for (const box of block.boxes) add(box.page);
  } else {
    for (const chapter of book.chapters) for (const block of chapter.blocks) if (ocrBlock(block)) add(block.page);
    for (const warning of book.warnings) {
      // Coverage warnings list ranges. A book-wide count of OCR pages says nothing about which pages they were.
      for (const match of warning.matchAll(/\bpages?\s+(\d+(?:\s*[-–]\s*\d+)?(?:,\s*\d+(?:\s*[-–]\s*\d+)?)*)/gi)) {
        for (const range of match[1]!.split(",")) {
          const [start, end = start] = range.split(/[-–]/).map(Number);
          if (start === undefined || end === undefined) continue;
          for (let page = Math.max(start, 1); page <= Math.min(end, book.pageCount, start + cap - 1); page++) add(page);
        }
      }
    }
  }
  return [...pages].sort((a, b) => a - b).slice(0, cap);
}

async function cropsFor(page: number, pageImage: Buffer, blocks: Block[], diagnostics?: BookDiagnostics): Promise<ReviewPageInput["crops"]> {
  if (!diagnostics) return [];
  const crops: ReviewPageInput["crops"] = [];
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  let source: Awaited<ReturnType<typeof loadImage>> | undefined;
  for (const block of blocks) {
    const diagnostic = diagnostics.blocks[block.id];
    if (!diagnostic?.flags.length) continue;
    let left = 1, top = 1, right = 0, bottom = 0;
    for (const box of diagnostic.boxes) {
      if (box.page !== page || !(0 <= box.x0 && box.x0 < box.x1 && box.x1 <= 1 && 0 <= box.y0 && box.y0 < box.y1 && box.y1 <= 1)) continue;
      left = Math.min(left, box.x0);
      top = Math.min(top, box.y0);
      right = Math.max(right, box.x1);
      bottom = Math.max(bottom, box.y1);
    }
    if (right <= left || bottom <= top) continue;
    source ??= await loadImage(pageImage);
    const x = Math.floor(left * source.width);
    const y = Math.floor(top * source.height);
    const width = Math.ceil(right * source.width) - x;
    const height = Math.ceil(bottom * source.height) - y;
    const crop = createCanvas(width, height);
    crop.getContext("2d").drawImage(source, x, y, width, height, 0, 0, width, height);
    crops.push({ blockId: block.id, image: await crop.encode("png") });
    if (crops.length === 3) break;
  }
  return crops;
}

/** All a reader is told of a check that failed. Why is the admin's business (`last`). */
const NOT_FINISHED = "The text check did not finish. You can read the book as it is.";

/** Why a check failed, for the admin. A fault of our own may name files, so it goes to the log instead. */
function problemOf(error: unknown): string {
  if (error instanceof ReviewProblem) return error.reason;
  if (error instanceof StorageFullError) return "There is no room to save the repaired text.";
  console.warn(`A PDF review stopped: ${error instanceof Error ? error.message : String(error)}`);
  return "Something went wrong on the server. Its log says more.";
}

type Dependencies = { reviewPage: typeof reviewPage; applyReviewOps: typeof applyReviewOps; render: Library["sourcePage"] };

export function createReviewJobs(settings: Pick<ReviewSettings, "forProfile">, overrides: Partial<Dependencies> = {}) {
  const provider = overrides.reviewPage ?? reviewPage;
  const apply = overrides.applyReviewOps ?? applyReviewOps;
  const scheduled = new Map<string, AbortController>();
  let tail = Promise.resolve();
  let stopped = false;
  let last: LastReview | null = null;

  function plan(owner: string): ReviewPlan | undefined {
    const config = settings.forProfile(owner);
    if (!config) return;
    const { baseUrl, kind, model, maxPages } = config;
    const batch = createHash("sha256").update(JSON.stringify([baseUrl, kind, model])).digest("hex").slice(0, 24);
    return { token: randomUUID(), batch, baseUrl, kind, model, maxPages };
  }

  async function run(owner: string, library: Library, id: string, plan: ReviewPlan, signal: AbortSignal) {
    const { review } = library;
    let done = 0;
    let total = 0;
    function config() {
      const config = settings.forProfile(owner);
      if (!config || config.baseUrl !== plan.baseUrl || config.kind !== plan.kind || config.model !== plan.model) {
        throw new ReviewProblem("settings changed", "PDF review was switched off, or its model was changed, while the book was being checked.");
      }
      return config;
    }
    try {
      signal.throwIfAborted();
      const record = await review.get(id);
      if (!record || record.plan.token !== plan.token || !reviewPending(record.status)) return;
      done = record.status.done;
      total = record.status.total;
      const active = config();
      const book = await library.book(id);
      if (!book) return;
      const diagnostics = await review.diagnostics(id);
      const pages = selectReviewPages(book, diagnostics, Math.min(active.maxPages, plan.maxPages));
      total = pages.length;
      if (!total) {
        await review.update(id, plan, { state: "skipped", done: 0, total });
        return;
      }
      done = Math.min(done, total);
      if (!await review.update(id, plan, { state: "running", done, total })) return;
      const changed = new Map<string, Block>();
      let fixed = 0;
      let unsure = 0;
      const selected = new Set(pages);
      const byPage = new Map<number, Block[]>();
      for (const chapter of book.chapters) for (const block of chapter.blocks) {
        const fragments = diagnostics?.blocks[block.id]?.boxes.map(b => b.page) ?? [];
        for (const p of new Set([block.page, ...fragments])) {
          if (!selected.has(p)) continue;
          const list = byPage.get(p) ?? [];
          list.push(block);
          byPage.set(p, list);
        }
      }
      for (const [index, page] of pages.entries()) {
        signal.throwIfAborted();
        let result = await review.page(id, page);
        let checkpoint: PageReview | undefined;
        if (!result) {
          const image = await (overrides.render ?? library.sourcePage)(id, page, true, signal);
          if (!image) throw new ReviewProblem("render unavailable", `Page ${page} of the PDF could not be drawn.`);
          const pageImage = Buffer.from(image.data.buffer, image.data.byteOffset, image.data.byteLength);
          const blocks = (byPage.get(page) ?? []).map(block => changed.get(block.id) ?? block);
          const crops = await cropsFor(page, pageImage, blocks, diagnostics);
          signal.throwIfAborted();
          const reply = await provider({ page, pageImage, blocks, crops, diagnostics }, config(), signal);
          signal.throwIfAborted();
          const lowConfidenceIds = new Set(blocks.filter(block => {
            const d = diagnostics?.blocks[block.id];
            return d ? (d.minConfidence ?? 100) < 65 || d.flags.some(flag => /low.confidence/i.test(flag)) : !diagnostics;
          }).map(block => block.id));
          const validated = apply(blocks, reply.ops, { lowConfidenceIds });
          const applied = new Set(validated.results.filter(r => r.status === "applied" && r.op.op !== "flag").map(r => r.op.block));
          result = { page, verdict: reply.verdict, results: validated.results, changes: validated.blocks.filter(b => applied.has(b.id)) };
          checkpoint = result;
        }
        if (result.verdict === "needs_human") unsure++;
        else {
          for (const block of result.changes) changed.set(block.id, block);
          // A page where only a picture was described has no words repaired.
          if (result.changes.some(block => block.type !== "image")) fixed++;
        }
        if (checkpoint || index + 1 > done) {
          const completed = Math.max(done, index + 1);
          if (!await review.update(id, plan, { state: "running", done: completed, total }, checkpoint)) return;
          done = completed;
        }
      }
      signal.throwIfAborted();
      const edited = changed.size ? { ...book, chapters: book.chapters.map(chapter => ({
        ...chapter, blocks: chapter.blocks.map(block => changed.get(block.id) ?? block),
      })) } : undefined;
      const note = unsure ? "Pages needing a human check were kept as suggestions." : undefined;
      if (!await review.update(id, plan, { state: "done", done, total, fixed, unsure, ...(note && { note }) }, undefined, edited)) return;
      // Read back: the library puts nothing into a book that somebody has a place or notes in.
      const ended = await review.get(id);
      last = { at: new Date().toISOString(), owner, pages: total, fixed: ended?.status.fixed ?? 0, problem: null };
    } catch (error) {
      if (signal.aborted || error instanceof LibraryClosedError) return;
      last = { at: new Date().toISOString(), owner, pages: total, fixed: 0, problem: problemOf(error) };
      await review.update(id, plan, { state: "failed", done, total, error: NOT_FINISHED });
    }
  }

  function enqueue(owner: string, library: Library, id: string, plan: ReviewPlan) {
    if (stopped || scheduled.has(plan.token)) return;
    const controller = new AbortController();
    scheduled.set(plan.token, controller);
    const unwatch = library.review.watch(id, () => controller.abort());
    tail = tail.then(() => run(owner, library, id, plan, controller.signal)).catch(() => {
      // If storage also refused the failure marker, the durable job can resume at the next start.
      console.warn("Could not save PDF review status.");
    }).finally(() => {
      unwatch();
      scheduled.delete(plan.token);
    });
  }
  return {
    plan, enqueue,
    /** The last check that ended since the server started, for the admin. */
    last: () => last,
    /** A model has just read the sample page, so why the last check failed is over. */
    modelWorks() {
      if (last?.problem) last = null;
    },
    async resume(owner: string, library: Library) {
      for (const book of await library.list()) {
        if (!reviewPending(book.review) || book.sharedBy) continue;
        const record = await library.review.get(book.id);
        if (record) enqueue(owner, library, book.id, record.plan);
      }
    },
    async retry(owner: string, library: Library, id: string) {
      const next = plan(owner);
      if (!next) return "disabled";
      const result = await library.review.retry(id, next);
      if (result === "queued") enqueue(owner, library, id, next);
      return result;
    },
    idle: () => tail,
    stop() {
      stopped = true;
      for (const controller of scheduled.values()) controller.abort();
    },
  };
}

export type ReviewJobs = ReturnType<typeof createReviewJobs>;
