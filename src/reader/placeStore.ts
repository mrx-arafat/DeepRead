// Where the reader stopped, kept on this device first and on the server second. A phone loses the network, and the
// browser kills a tab, at the moments a reader leaves a book: a place sent only to the server was then lost for good (a
// failed save was dropped, and the same place was never sent again), and the book opened at an older one. Here the place
// is written to the device before any request, remembered as "not on the server yet" until the server says it has it,
// sent again when the page comes back, the network does, or a timer says so, and the newer of the two places opens the book.
//
// Another device may have saved a place meanwhile that this one has never seen. The last save wins all the same, so each
// save says which of the server's places this browser knows (`PlaceSeen`); the server keeps the one that was replaced
// beside the new one, and the reader is told of it once (LastRead.tsx).
import { LEFT_PLACE_DAYS } from "../../shared/types.ts";
import type { BookSummary, LeftPlace, PlaceSeen, ReadingProgress } from "../../shared/types.ts";
import { api, ofAnotherReader } from "../api.ts";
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

/**
 * After a reader has been told of a replaced place, nothing more is said for this long: with the book open on two devices
 * at once, each save replaces the other's, and a line at every one would be a quarrel.
 */
const TOLD_QUIET_MS = 30 * 60_000;

/** Where a place is kept: by its reader, then the book. What is sent, answered and tried again goes by it too. */
const storageKey = (bookId: string): string => `deepread.place:${currentReader() ?? ""}:${bookId}`;
const same = (a: KeptPlace, b: KeptPlace): boolean => a.chapterId === b.chapterId && a.blockId === b.blockId && a.offset === b.offset;

// Storage may be blocked, full or private: the place is then kept in memory for as long as the page lives, so a save that
// fails is still sent again, and a book opens at the server's place, as it always did, in the next session.
const memory = new Map<string, Record>();

function read(key: string): Record | null {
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

function write(key: string, record: Record): void {
  memory.set(key, record);
  try {
    localStorage.setItem(key, JSON.stringify(record));
  } catch {
    // Nothing to keep it in beyond this page.
  }
}

function forget(key: string): void {
  memory.delete(key);
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing kept, nothing to let go of.
  }
}

/** What this browser says of the server's places with each save, and when its reader was last done with a replaced one. */
type Seen = PlaceSeen & { settledOn?: number };

// Beside the place, not in it: the place goes when the shelf is opened, in another tab too, and this is still true then.
const seenKey = (placeKey: string): string => placeKey.replace("deepread.place:", "deepread.seen:");
const seenHere = new Map<string, Seen>();

function readSeen(placeKey: string): Seen {
  const key = seenKey(placeKey);
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    if (typeof value !== "object" || value === null) return {};
    const { known, mark, settled, settledOn } = value as Partial<Seen>;
    return {
      ...((known === null || typeof known === "string") && { known }),
      ...(typeof mark === "string" && { mark }),
      ...(typeof settled === "string" && { settled }),
      ...(typeof settledOn === "number" && { settledOn }),
    };
  } catch {
    return seenHere.get(key) ?? {};
  }
}

function writeSeen(placeKey: string, change: Seen): void {
  const key = seenKey(placeKey);
  const seen = { ...readSeen(placeKey), ...change };
  seenHere.set(key, seen);
  try {
    localStorage.setItem(key, JSON.stringify(seen));
  } catch {
    // Known for as long as this page lives.
  }
}

/**
 * The server's place as this browser now knows it; false when it knew a later one already (a copy kept on the device, or
 * two saves answered in the wrong order). Its next saves share a new mark, until one of them is answered.
 */
function know(placeKey: string, known: string | null): boolean {
  if ((known ?? "") < (readSeen(placeKey).known ?? "")) return false;
  writeSeen(placeKey, { known, mark: Math.random().toString(36).slice(2) });
  return true;
}

/**
 * The book opened at the server's place, or it had none: from here on, a save replaces a place the reader has seen. Not
 * for a book that opened at this device's own place, nor for the shelf's list: the reader has not been at that one.
 */
export function sawPlace(bookId: string, server: Parameters<typeof resumeAt>[1], textVersion?: string): void {
  if (!resumeAt(bookId, server, textVersion)?.fromDevice) know(storageKey(bookId), server?.updatedAt ?? null);
}

/** Whether to tell the reader of a place that was replaced: not of one they are done with, soon after another, or an old one. */
export function worthTelling(bookId: string, left: LeftPlace): boolean {
  const { settled, settledOn = 0 } = readSeen(storageKey(bookId));
  return left.at !== settled && Date.now() - settledOn >= TOLD_QUIET_MS && Date.now() - Date.parse(left.at) < LEFT_PLACE_DAYS * 86_400_000;
}

/** The reader is done with a replaced place. The next save says so, and the server lets go of it. */
export function settleLeft(bookId: string, left: LeftPlace): void {
  writeSeen(storageKey(bookId), { settled: left.at, settledOn: Date.now() });
}

type Heard = (bookId: string, left: LeftPlace | null) => void;
const listeners = new Set<Heard>();

/** Calls `heard` with what each answered save says of a replaced place. Returns how to stop. */
export function onLeftPlace(heard: Heard): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}

/** Lets go of the place kept for a book (the server has a newer one). */
export function forgetPlace(bookId: string): void {
  forget(storageKey(bookId));
}

/**
 * Where a book opens: the place kept here when the server never got it and it is the newer, else the server's. A place
 * kept in another text of the book than `textVersion` is no place in this one.
 */
export function resumeAt(bookId: string, server: Pick<ReadingProgress, "chapterId" | "blockId" | "offset" | "updatedAt"> | null, textVersion?: string): { place: KeptPlace; fromDevice: boolean; unsynced: boolean } | null {
  const held = read(storageKey(bookId));
  const kept = held?.textVersion === textVersion ? held : null;
  const theirs: KeptPlace | null = server ? { chapterId: server.chapterId, blockId: server.blockId, offset: server.offset ?? 0 } : null;
  if (kept && !kept.synced) {
    const serverAt = server ? Date.parse(server.updatedAt) : Number.NaN;
    // The server's place is later only when its clock says it is later by more than the clocks can differ.
    if (!theirs || !(serverAt > kept.at + CLOCK_SLACK_MS)) return { place: { chapterId: kept.chapterId, blockId: kept.blockId, offset: kept.offset }, fromDevice: true, unsynced: true };
  }
  return theirs ? { place: theirs, fromDevice: false, unsynced: false } : kept ? { place: { chapterId: kept.chapterId, blockId: kept.blockId, offset: kept.offset }, fromDevice: true, unsynced: false } : null;
}

/**
 * Whether a book shown from this device's copy opens somewhere else by what the server said after all: the reader read on
 * on another device, or its text is another one now. `address`: the chapter the page was opened at by name, which stays.
 */
export function opensElsewhere(shown: Opened, said: Opened, address: string | null): boolean {
  if (shown.textVersion !== said.textVersion) return true;
  const [here, there] = [shown, said].map(({ id, progress, textVersion }) => resumeAt(id, progress, textVersion)?.place);
  return there !== undefined && !(here && same(here, there)) && (address === null || address === there.chapterId);
}
type Opened = Pick<BookSummary, "id" | "textVersion"> & { progress: Parameters<typeof resumeAt>[1] };

/** The request out for each reader's book. One at a time: two in flight can land in either order, and the older place would win. */
const inFlight = new Map<string, { token: object; at: number }>();
/** A request that has not answered in this long is given up on, so a stuck connection does not hold the book's saves forever. */
const STUCK_MS = 20_000;
const attempts = new Map<string, number>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();

function markSynced(key: string, place: KeptPlace): void {
  const kept = read(key);
  // A newer place kept meanwhile stays waiting for its own turn.
  if (kept && same(kept, place)) write(key, { ...kept, synced: true });
  attempts.delete(key);
  const timer = timers.get(key);
  if (timer !== undefined) clearTimeout(timer);
  timers.delete(key);
}

function later(key: string, bookId: string): void {
  if (timers.has(key)) return;
  const tries = attempts.get(key) ?? 0;
  attempts.set(key, tries + 1);
  timers.set(key, setTimeout(() => {
    timers.delete(key);
    // With someone else reading in this tab by now it waits for its reader, whose shelf or book sends it.
    if (key === storageKey(bookId)) retryPlace(bookId);
  }, Math.min(RETRY_LAST_MS, RETRY_FIRST_MS * 2 ** tries)));
}

/** The server has another text of the book by now, so the page shows one that is gone: the book opens again, in the new text. */
function leaveOldText(key: string, bookId: string, textVersion = "first"): void {
  forget(key);
  if (key !== storageKey(bookId) || !globalThis.location?.pathname.startsWith(`/book/${bookId}/`)) return;
  try {
    // Once for each text left: a page that comes back with the same one would open again and again.
    const left = `deepread.leftText:${bookId}`;
    if (sessionStorage.getItem(left) === textVersion) return;
    sessionStorage.setItem(left, textVersion);
  } catch {
    return;
  }
  location.replace(`/book/${bookId}`);
}

function send(bookId: string, place: KeptPlace, urgent = false, textVersion?: string): void {
  // Asked once: the answer can come after someone else has signed in, and is about the reader who asked.
  const key = storageKey(bookId);
  const out = inFlight.get(key);
  // A request is out: the newest place kept goes when it answers. A reader who is leaving cannot wait for it.
  if (!urgent && out && Date.now() - out.at < STUCK_MS) return;
  const mine = { token: {}, at: Date.now() };
  inFlight.set(key, mine);
  const done = (): boolean => {
    if (inFlight.get(key)?.token !== mine.token) return false;
    inFlight.delete(key);
    return true;
  };
  const { settledOn: _on, ...seen } = readSeen(key);
  const says: [string?, PlaceSeen?] = Object.keys(seen).length > 0 ? [textVersion, seen] : textVersion === undefined ? [] : [textVersion];
  api.saveProgress(bookId, place.chapterId, place.blockId, place.offset, ...says).then(
    (saved) => {
      markSynced(key, place);
      if (typeof saved.updatedAt === "string" && know(key, saved.updatedAt) && key === storageKey(bookId)) {
        for (const heard of listeners) heard(bookId, saved.left ?? null);
      }
      // Anything kept while this one was out goes now, in order.
      if (done() && key === storageKey(bookId)) retryPlace(bookId);
    },
    // Not lost: it stays kept as not on the server, and goes again (retryPlace) when the page, the network or, with
    // someone else signed in, its reader is back.
    (error: { code?: string }) => {
      if (!done()) return;
      if (error.code === "text_changed") leaveOldText(key, bookId, textVersion);
      else later(key, bookId);
    },
  );
}

/**
 * Keeps the reader's place on this device, then sends it to the server (and again until the server has it). `urgent`:
 * the reader is leaving, so it goes at once, though another request is out (the page may not be there when it answers).
 */
export function savePlace(bookId: string, place: KeptPlace, urgent = false, textVersion?: string): void {
  const key = storageKey(bookId);
  const held = read(key);
  const kept = held?.textVersion === textVersion ? held : null;
  if (kept?.synced && same(kept, place)) return;
  // The same place still waiting keeps the time it was first kept.
  if (!(kept && !kept.synced && same(kept, place))) write(key, { chapterId: place.chapterId, blockId: place.blockId, offset: place.offset, at: Date.now(), synced: false, ...(textVersion !== undefined && { textVersion }) });
  send(bookId, place, urgent, textVersion);
}

/** Sends the place kept here if the server does not have it yet: for when the page returns, the network does, or a book opens. */
export function retryPlace(bookId: string): void {
  const kept = read(storageKey(bookId));
  if (kept && !kept.synced) send(bookId, kept, false, kept.textVersion);
}

/**
 * For the books the server has just listed: sends each place kept here that the server never got, or lets go of it when
 * the server's is later, as opening the book would. The shelf says where the reader stopped, and it should be right even
 * if the reader never opens that book again (the page that kept the place may have been closed before the network came back).
 * Someone else's list, sent because another tab signed them in, says nothing about this reader's places.
 */
export function flushPlaces(books: ReadonlyArray<{ id: string; progress: Pick<ReadingProgress, "chapterId" | "blockId" | "offset" | "updatedAt"> | null; textVersion?: string }>): void {
  if (ofAnotherReader(books)) return;
  for (const book of books) {
    if (!read(storageKey(book.id))) continue;
    const resume = resumeAt(book.id, book.progress, book.textVersion);
    if (resume?.fromDevice && resume.unsynced) retryPlace(book.id);
    else if (resume) forgetPlace(book.id);
  }
}

/** Forgets what is in flight and waiting (for tests). */
export function resetPlaces(): void {
  memory.clear();
  seenHere.clear();
  listeners.clear();
  inFlight.clear();
  attempts.clear();
  for (const timer of timers.values()) clearTimeout(timer);
  timers.clear();
}
