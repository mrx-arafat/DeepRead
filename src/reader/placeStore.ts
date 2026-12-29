// Where the reader stopped, kept on this device first and on the server second. A phone loses the network, and the
// browser kills a tab, at the moments a reader leaves a book: a place sent only to the server was then lost for good (a
// failed save was dropped, and the same place was never sent again), and the book opened at an older one. Here the place
// is written to the device before any request, remembered as "not on the server yet" until the server says it has it,
// sent again when the page comes back, the network does, or a timer says so, and the newer of the two places opens the book.
import type { ReadingProgress } from "../../shared/types.ts";
import { api } from "../api.ts";
import { currentReader } from "../library/shelfCache.ts";

export type KeptPlace = { chapterId: string; blockId: string; offset: number };

type Record = KeptPlace & {
  /** When this device kept it (ms since 1970). */
  at: number;
  /** The server has it. */
  synced: boolean;
  /** The text of the book it was kept in (`BookDetail.textVersion`). */
  textVersion?: string;
};

/**
 * How far the device's clock may be behind the server's before a place the server never got stops looking newer than the
 * one it has. Reading takes longer than this between two saves, and another device's later save is hours away, not seconds.
 */
const CLOCK_SLACK_MS = 120_000;
/** The wait before sending a place again after a failure: 4 s, doubling, up to a minute. */
const RETRY_FIRST_MS = 4_000;
const RETRY_LAST_MS = 60_000;

const storageKey = (bookId: string): string => `deepread.place:${currentReader() ?? ""}:${bookId}`;
const same = (a: KeptPlace, b: KeptPlace): boolean => a.chapterId === b.chapterId && a.blockId === b.blockId && a.offset === b.offset;

// Storage may be blocked, full or private: the place is then kept in memory for as long as the page lives, so a save that
// fails is still sent again, and a book opens at the server's place, as it always did, in the next session.
const memory = new Map<string, Record>();

function read(bookId: string): Record | null {
  const key = storageKey(bookId);
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof value === "object" && value !== null) {
      const { chapterId, blockId, offset, at, synced, textVersion } = value as Partial<Record>;
      if (typeof chapterId === "string" && chapterId !== "" && typeof blockId === "string" && blockId !== "" &&
        typeof offset === "number" && Number.isInteger(offset) && offset >= 0 && typeof at === "number" && Number.isFinite(at) && typeof synced === "boolean") {
        return { chapterId, blockId, offset, at, synced, ...(typeof textVersion === "string" && { textVersion }) };
      }
    }
    return null;
  } catch {
    return memory.get(key) ?? null;
  }
}

function write(bookId: string, record: Record): void {
  const key = storageKey(bookId);
  memory.set(key, record);
  try {
    localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Nothing to keep it in beyond this page.
  }
}

/** Lets go of the place kept for a book (the server has a newer one). */
export function forgetPlace(bookId: string): void {
  memory.delete(storageKey(bookId));
  try {
    localStorage.removeItem(storageKey(bookId));
  } catch {
    // Nothing kept, nothing to let go of.
  }
}

/**
 * Where a book opens: the place kept here when the server never got it and it is the newer, else the server's. A place
 * kept in another text of the book than `textVersion` is no place in this one.
 */
export function resumeAt(bookId: string, server: Pick<ReadingProgress, "chapterId" | "blockId" | "offset" | "updatedAt"> | null, textVersion?: string): { place: KeptPlace; fromDevice: boolean; unsynced: boolean } | null {
  const held = read(bookId);
  const kept = held?.textVersion === textVersion ? held : null;
  const theirs: KeptPlace | null = server ? { chapterId: server.chapterId, blockId: server.blockId, offset: server.offset ?? 0 } : null;
  if (kept && !kept.synced) {
    const serverAt = server ? Date.parse(server.updatedAt) : Number.NaN;
    // The server's place is later only when its clock says it is later by more than the clocks can differ.
    if (!theirs || !(serverAt > kept.at + CLOCK_SLACK_MS)) return { place: { chapterId: kept.chapterId, blockId: kept.blockId, offset: kept.offset }, fromDevice: true, unsynced: true };
  }
  return theirs ? { place: theirs, fromDevice: false, unsynced: false } : kept ? { place: { chapterId: kept.chapterId, blockId: kept.blockId, offset: kept.offset }, fromDevice: true, unsynced: false } : null;
}

/** The request out for each book. One at a time: two in flight can land in either order, and the older place would win. */
const inFlight = new Map<string, { token: object; at: number }>();
/** A request that has not answered in this long is given up on, so a stuck connection does not hold the book's saves forever. */
const STUCK_MS = 20_000;
const attempts = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function markSynced(bookId: string, place: KeptPlace): void {
  const kept = read(bookId);
  // A newer place kept meanwhile stays waiting for its own turn.
  if (kept && same(kept, place)) write(bookId, { ...kept, synced: true });
  attempts.delete(bookId);
  const timer = timers.get(bookId);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(bookId);
}

function later(bookId: string): void {
  if (timers.has(bookId)) return;
  const tries = attempts.get(bookId) ?? 0;
  attempts.set(bookId, tries + 1);
  timers.set(bookId, setTimeout(() => {
    timers.delete(bookId);
    retryPlace(bookId);
  }, Math.min(RETRY_LAST_MS, RETRY_FIRST_MS * 2 ** tries)));
}

/** The server has another text of the book by now, so the page shows one that is gone: the book opens again, in the new text. */
function leaveOldText(bookId: string, textVersion = "first"): void {
  forgetPlace(bookId);
  if (!globalThis.location?.pathname.startsWith(`/book/${bookId}/`)) return;
  try {
    // Once for each text left: a page that comes back with the same one would open again and again.
    const key = `deepread.leftText:${bookId}`;
    if (sessionStorage.getItem(key) === textVersion) return;
    sessionStorage.setItem(key, textVersion);
  } catch {
    return;
  }
  location.replace(`/book/${bookId}`);
}

function send(bookId: string, place: KeptPlace, urgent = false, textVersion?: string): void {
  const out = inFlight.get(bookId);
  // A request is out: the newest place kept goes when it answers. A reader who is leaving cannot wait for it.
  if (!urgent && out && Date.now() - out.at < STUCK_MS) return;
  const mine = { token: {}, at: Date.now() };
  inFlight.set(bookId, mine);
  const done = (): boolean => {
    if (inFlight.get(bookId)?.token !== mine.token) return false;
    inFlight.delete(bookId);
    return true;
  };
  const text: [] | [string] = textVersion === undefined ? [] : [textVersion];
  api.saveProgress(bookId, place.chapterId, place.blockId, place.offset, ...text).then(
    () => {
      markSynced(bookId, place);
      // Anything kept while this one was out goes now, in order.
      if (done()) retryPlace(bookId);
    },
    // Not lost: it stays kept as not on the server, and goes again (retryPlace) when the page or the network is back.
    (error: { code?: string }) => {
      if (!done()) return;
      if (error.code === "text_changed") leaveOldText(bookId, textVersion);
      else later(bookId);
    },
  );
}

/**
 * Keeps the reader's place on this device, then sends it to the server (and again until the server has it). `urgent`:
 * the reader is leaving, so it goes at once, though another request is out (the page may not be there when it answers).
 */
export function savePlace(bookId: string, place: KeptPlace, urgent = false, textVersion?: string): void {
  const held = read(bookId);
  const kept = held?.textVersion === textVersion ? held : null;
  if (kept?.synced && same(kept, place)) return;
  // The same place still waiting keeps the time it was first kept.
  if (!(kept && !kept.synced && same(kept, place))) write(bookId, { chapterId: place.chapterId, blockId: place.blockId, offset: place.offset, at: Date.now(), synced: false, ...(textVersion !== undefined && { textVersion }) });
  send(bookId, place, urgent, textVersion);
}

/** Sends the place kept here if the server does not have it yet: for when the page returns, the network does, or a book opens. */
export function retryPlace(bookId: string): void {
  const kept = read(bookId);
  if (kept && !kept.synced) send(bookId, kept, false, kept.textVersion);
}

/**
 * For the books the server has just listed: sends each place kept here that the server never got, or lets go of it when
 * the server's is later, as opening the book would. The shelf says where the reader stopped, and it should be right even
 * if the reader never opens that book again (the page that kept the place may have been closed before the network came back).
 */
export function flushPlaces(books: ReadonlyArray<{ id: string; progress: Pick<ReadingProgress, "chapterId" | "blockId" | "offset" | "updatedAt"> | null; textVersion?: string }>): void {
  for (const book of books) {
    if (!read(book.id)) continue;
    const resume = resumeAt(book.id, book.progress, book.textVersion);
    if (resume?.fromDevice && resume.unsynced) retryPlace(book.id);
    else if (resume) forgetPlace(book.id);
  }
}

/** Forgets what is in flight and waiting (for tests). */
export function resetPlaces(): void {
  memory.clear();
  inFlight.clear();
  attempts.clear();
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}
