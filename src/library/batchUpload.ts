import { unreadSentence } from "../../shared/unread-pages.ts";
import { api, ApiFailure } from "../api.ts";
import { addFailure, shortTitle } from "./bookText.ts";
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
  /** A sentence for each file that may be on the shelf or not: cut off while being sent, or contact lost while it was read. */
  unsure: string[];
  /** A sentence for each book added with pages that could not be read, naming it and them. Absent when there is none. */
  unread?: string[];
  /** Files never sent to DeepRead. */
  unsent: number;
  /** Why they were not: someone else reading now, or (absent) the reader cancelled. */
  readerChanged?: boolean;
}

export interface BatchState {
  reader: string;
  /** The book on its way; null once the batch has ended. */
  running: { index: number; total: number; upload: UploadState; stopping: boolean } | null;
  result: BatchResult | null;
}

/** "Added 28 books. 2 were already in your library." The failed files are listed after it. */
export function batchSummary({ added, already, failures, unsure, unsent, readerChanged }: BatchResult): string {
  const books = (count: number) => (count === 1 ? "1 book" : `${count} books`);
  const sentences = [added === 0 ? "No new books were added." : `Added ${books(added)}.`];
  if (already > 0) sentences.push(`${already} ${already === 1 ? "was" : "were"} already in your library.`);
  const files = (count: number) => (count === 1 ? "1 file" : `${count} files`);
  const why = readerChanged ? "The sign-in changed" : "You cancelled";
  if (unsent > 0) sentences.push(`${why}, so ${files(unsent)} ${unsent === 1 ? "was" : "were"} not added.`);
  if (unsure.length > 0) sentences.push(`${files(unsure.length)} may still arrive. Check your library.`);
  if (failures.length > 0) sentences.push(`${files(failures.length)} could not be added:`);
  return sentences.join(" ");
}

let state: BatchState | null = null;
const watchers = new Set<() => void>();
// Of the file being sent now.
let abort: AbortController | null = null;
let sentAll = false;
let stopped = false;
let readerChanged = false;

// How often a file is offered again while other people's uploads fill the server's queue, and how long between.
const BUSY_TRIES = 20;
const BUSY_WAIT_MS = 15_000;
// After the whole file has gone, these say nothing about whether DeepRead kept it.
const SAYS_NOTHING = new Set(["unreachable", "upload_unknown", "sign_in_required"]);

const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => {
      clearTimeout(timer);
      reject(signal.reason);
    }, { once: true });
  });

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

/** Puts `reader`'s summary away. Another reader's stays until they have seen it. */
export function dismissBatch(reader: string): void {
  if (!state?.running && state?.reader === reader) change(null);
}

/**
 * Stops the batch. A file still being sent is cut off; one DeepRead already has will arrive whatever the browser does,
 * so its answer is waited for and counted, and nothing after it is sent. The browser reports its progress late, so a
 * file cut off may have reached DeepRead whole: the summary says it may still arrive.
 */
export function cancelBatch(becauseReaderChanged = false): void {
  if (!state?.running) return;
  stopped = true;
  readerChanged ||= becauseReaderChanged;
  if (sentAll) changeRunning(() => ({ stopping: true }));
  else abort?.abort();
}

export async function startBatch(reader: string, files: File[], send = api.uploadBook, busyWaitMs = BUSY_WAIT_MS): Promise<void> {
  if (state?.running) return;
  const result: BatchResult = { added: 0, already: 0, failures: [], unsure: [], unsent: 0 };
  stopped = false;
  readerChanged = false;
  for (const [at, file] of files.entries()) {
    // Someone else is reading now (signed out, or switched): the rest must not land on their shelf. The server is told
    // whose batch this is too, as another tab can change who is signed in without this one knowing.
    if ((currentReader() ?? reader) !== reader) stopped = readerChanged = true;
    if (stopped) break;
    abort = new AbortController();
    const { signal } = abort;
    const upload: UploadState = { fileName: file.name, size: file.size, sent: 0, phase: "sending", startedAt: Date.now(), readyAt: null, book: null };
    // Offered to the server and not turned away: only then can it have the file.
    let offered = false;
    const show = () => change({ reader, running: { index: at + 1, total: files.length, upload, stopping: false }, result: null });
    try {
      for (let tries = 1; ; tries++) {
        sentAll = false;
        show();
        offered = true;
        try {
          const { book, alreadyHad } = await send(file, {
            reader,
            signal,
            onSent: (sent, total) => {
              sentAll = sent >= total;
              changeRunning((now) => ({ upload: { ...now.upload, sent: total > 0 ? sent / total : 0, phase: sentAll ? "reading" : "sending" } }));
            },
          });
          if (alreadyHad) result.already += 1;
          else {
            result.added += 1;
            addBook(reader, book);
            const unread = unreadSentence(book, shortTitle(book.title ?? ""));
            if (unread) (result.unread ??= []).push(unread);
          }
          break;
        } catch (error) {
          // Turned away unread because others are uploading: nothing was kept, so the same file is offered again.
          if (!(error instanceof ApiFailure) || error.code !== "busy" || tries >= BUSY_TRIES || stopped) throw error;
          sentAll = false;
          offered = false;
          await pause(busyWaitMs, signal);
        }
      }
    } catch (error) {
      if (signal.aborted) {
        if (offered) result.unsure.push(`${file.name} was cut off while being sent. It may still arrive. Check your library.`);
        break;
      }
      const code = error instanceof ApiFailure ? error.code : "";
      if (code === "reader_changed" || code === "sign_in_required") stopped = readerChanged = true;
      // Refused before the file was looked at: it is one of those not added.
      if (code === "reader_changed") break;
      if (sentAll && SAYS_NOTHING.has(code)) result.unsure.push(`${file.name} may still arrive. Check your library.`);
      else result.failures.push(addFailure(file.name, error));
    }
  }
  result.unsent = files.length - result.added - result.already - result.failures.length - result.unsure.length;
  if (readerChanged && result.unsent > 0) result.readerChanged = true;
  abort = null;
  change({ reader, running: null, result });
}
