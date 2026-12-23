import { api, ApiFailure } from "../api.ts";
import { addFailure } from "./bookText.ts";
import { addBook, currentReader } from "./shelfCache.ts";
import type { UploadState } from "./UploadPanel.tsx";

/**
 * Several books added at once, sent one after another: the server reads one at a time and turns a crowd away. Kept out
 * of the library page's own state, so opening a book meanwhile neither stops the batch nor loses its summary.
 */
export interface BatchResult {
  added: number;
  already: number;
  /** A sentence for each file that could not be added, naming it. */
  failures: string[];
  /** Files never sent, or cut off while being sent, because the reader cancelled. */
  unsent: number;
}

export interface BatchState {
  reader: string;
  /** The book on its way; null once the batch has ended. */
  running: { index: number; total: number; upload: UploadState; stopping: boolean } | null;
  result: BatchResult | null;
}

/** "Added 28 books. 2 were already in your library." The failed files are listed after it. */
export function batchSummary({ added, already, failures, unsent }: BatchResult): string {
  const books = (count: number) => (count === 1 ? "1 book" : `${count} books`);
  const sentences = [added === 0 ? "No new books were added." : `Added ${books(added)}.`];
  if (already > 0) sentences.push(`${already} ${already === 1 ? "was" : "were"} already in your library.`);
  if (unsent > 0) sentences.push(`You cancelled, so ${unsent === 1 ? "1 file was" : `${unsent} files were`} not added.`);
  if (failures.length > 0) sentences.push(`${failures.length === 1 ? "1 file" : `${failures.length} files`} could not be added:`);
  return sentences.join(" ");
}

let state: BatchState | null = null;
const watchers = new Set<() => void>();
// Of the file being sent now.
let abort: AbortController | null = null;
let sentAll = false;
let stopped = false;

function change(next: BatchState | null): void {
  state = next;
  for (const watcher of watchers) watcher();
}

function changeRunning(update: (running: NonNullable<BatchState["running"]>) => Partial<NonNullable<BatchState["running"]>>): void {
  if (state?.running) change({ ...state, running: { ...state.running, ...update(state.running) } });
}

export function watchBatch(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

export const readBatch = (): BatchState | null => state;

export function dismissBatch(): void {
  if (!state?.running) change(null);
}

/**
 * Stops the batch. A file still being sent is cut off; one DeepRead already has will arrive whatever the browser does,
 * so its answer is waited for and counted, and nothing after it is sent.
 */
export function cancelBatch(): void {
  if (!state?.running) return;
  stopped = true;
  if (sentAll) changeRunning(() => ({ stopping: true }));
  else abort?.abort();
}

export async function startBatch(reader: string, files: File[], send = api.uploadBook): Promise<void> {
  if (state?.running) return;
  const result: BatchResult = { added: 0, already: 0, failures: [], unsent: 0 };
  stopped = false;
  for (const [at, file] of files.entries()) {
    // Someone else is reading now (signed out, or switched): the rest must not land on their shelf.
    if ((currentReader() ?? reader) !== reader) stopped = true;
    if (stopped) break;
    abort = new AbortController();
    sentAll = false;
    const upload: UploadState = { fileName: file.name, size: file.size, sent: 0, phase: "sending", startedAt: Date.now(), readyAt: null, book: null };
    change({ reader, running: { index: at + 1, total: files.length, upload, stopping: false }, result: null });
    try {
      const { book, alreadyHad } = await send(file, {
        signal: abort.signal,
        onSent: (sent, total) => {
          sentAll = sent >= total;
          changeRunning((now) => ({ upload: { ...now.upload, sent: total > 0 ? sent / total : 0, phase: sentAll ? "reading" : "sending" } }));
        },
      });
      if (alreadyHad) result.already += 1;
      else {
        result.added += 1;
        addBook(reader, book);
      }
    } catch (error) {
      if (abort.signal.aborted) break;
      result.failures.push(addFailure(file.name, error));
      if (error instanceof ApiFailure && error.code === "sign_in_required") stopped = true;
    }
  }
  result.unsent = files.length - result.added - result.already - result.failures.length;
  abort = null;
  change({ reader, running: null, result });
}
