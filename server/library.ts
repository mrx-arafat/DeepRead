// The books, kept in an ObjectStore (storage.ts): the data folder on this computer, or an R2 bucket.
// Each book is books/<id>/{source.pdf|source.epub, book.json, meta.json, notes.json, cache/<key>.json}, plus a cover,
// translations/<lang>/<chapter id>.json for each chapter translated (chapter-translation.ts), and
// style/<lang>.json, the translator's notes that keep names and respect levels the same in every translation (translation-style.ts).
// meta.json is written last and removed first, so a book exists exactly while its meta.json does: a crash in between
// leaves files no listing shows, and the next start clears them away. meta.json carries everything the list view
// needs, so listing never opens book.json. Once read, the list of books and each meta.json are kept in
// memory, so listing again asks the store nothing. pins.json, at the root of the store, says when the reader pinned each
// book to the top of the library, and is kept in memory the same way. words.json, beside it, holds the words the reader
// kept: theirs, not a book's, so removing a book leaves them. reading.json says how long they read on each day (reading-record.ts).
// A PDF read again with a newer parser keeps its new text in text/<time>.json, which meta.json names in one step.
// Uploads are parsed from <dataDir>/tmp on this computer whatever the store, because the parser reads a file.
import { createHash, randomUUID } from "node:crypto";
import { EventEmitter, once } from "node:events";
import { mkdir, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { reviewPending } from "../shared/pdf-review.ts";
import type { BookDiagnostics } from "../shared/diagnostics.ts";
import type { PageReview, ReviewPlan, ReviewRecords } from "./pdf-review/records.ts";
import { formatBytes } from "../shared/bytes.ts";
import { FIGURE_NAME, separateFigures } from "./book-figures.ts";
import { renderSourcePageIsolated } from "./source-page.ts";
import type { SourcePageImage } from "./source-page.ts";
import { applyNoteChange } from "../shared/notes.ts";
import type { NoteChange } from "../shared/notes.ts";
import { applyConnectionChange, MAX_CONNECTIONS } from "../shared/connections.ts";
import type { ConnectionChange } from "../shared/connections.ts";
import { applyWordChange, MAX_KEPT_WORDS } from "../shared/words.ts";
import type { WordChange } from "../shared/words.ts";
import type { ReadingChange, ReadingRecord } from "../shared/readingDays.ts";
import { LEFT_PLACE_DAYS } from "../shared/types.ts";
import { createReadingRecord } from "./reading-record.ts";
import { openingWords } from "../shared/openingWords.ts";
import { lostPages, unreadPagesOf } from "../shared/unread-pages.ts";
import type {
  BookDetail,
  BookSummary,
  BookUpdate,
  Chapter,
  ChapterSummary,
  Connection,
  KeptWord,
  LangCode,
  LeftPlace,
  Note,
  ParsedBook,
  PlaceSeen,
  ReadingProgress,
  ReadingStatus,
  StorageUsage,
} from "../shared/types.ts";
import { moveTranslations } from "./move-translations.ts";
import type { CoverImage } from "./cover.ts";
import type { RenderCover } from "./deps.ts";
import { isRecord } from "./http.ts";
import { placeMover } from "./move-places.ts";
import { PDF_READING } from "./parser/pdf-reading.ts";
import { plainWeight } from "./parser/plain-weight.ts";
import { describePosition } from "./progress.ts";
import { countedStore, createLocalStore } from "./storage.ts";
import { textFraction } from "../src/reader/book.ts";
import type { ByteRange, ObjectStore, StoredObject } from "./storage.ts";

// Ids are a lowercase slug plus a hash. Anything else cannot be a book, so it never reaches the store.
const BOOK_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const CACHE_KEY = /^[0-9a-f]{64}$/;
// A chapter id the parser makes ("c12") names its translation's file; anything else goes by its hash, which stays in the folder.
const PLAIN_NAME = /^[A-Za-z0-9_-]{1,100}$/;
const MAX_SLUG = 48;
const HASH_CHARS = 8;
const LONG_HASH_CHARS = 16;
// Parsed books kept in memory, counted by the bytes of their book.json (a parsed book takes about 2 to 3.5 times that):
// many small books fit, and a few huge ones cannot fill the memory. The book read last is kept however big it is.
const PARSED_BOOK_BYTES_KEPT = 20 * 1024 * 1024;
// The cover is WebP; JPEG only where this computer's image library cannot write WebP.
const COVER_FILES: Record<CoverImage["type"], string> = { "image/webp": "cover.webp", "image/jpeg": "cover.jpg" };
// EPUB source covers survive a custom-cover change, so reset can restore them without reading the archive again.
const SOURCE_COVER_FILES: Record<CoverImage["type"], string> = { "image/webp": "source-cover.webp", "image/jpeg": "source-cover.jpg" };
type SourceFormat = NonNullable<BookDetail["sourceFormat"]>;
// Not a book id (ids have no spaces), so adding books queues apart from any one book's work.
const ADDING = "adding books";
const META_KEY = /^books\/([^/]+)\/meta\.json$/;
const PINS_KEY = "pins.json";
// Bound full-PDF materialization across profiles before storage downloads or renderer workers start.
let activeSourcePages = 0;
const sourcePageSlots = new EventEmitter();
// Not a book id either, so pin changes queue apart from any one book's work.
const PINNING = "pinning books";
// What the reader keeps beside their books, each a list in a file of its own. What it holds is said when it is damaged.
const WORDS = { key: "words.json", holds: "the kept words" };
const CONNECTIONS = { key: "connections.json", holds: "the connected passages" };

/** The key an answer is cached under: a SHA-256 in hex. */
export const isCacheKey = (key: string): boolean => CACHE_KEY.test(key);

export function isBookId(id: string): boolean {
  return id.length <= 96 && BOOK_ID.test(id);
}

/** The books in a listing of books/: the folders named like a book that hold a meta.json. */
const bookIdsIn = (objects: StoredObject[]): Set<string> =>
  new Set(objects.map((object) => META_KEY.exec(object.key)?.[1]).filter((id): id is string => id !== undefined && isBookId(id)));

/** The pins pins.json holds, by book id: when each was pinned. A file that is not that is damaged, never taken for empty. */
function parsePins(data: Buffer | null): ReadonlyMap<string, string> {
  let parsed: unknown = {};
  if (data) {
    try {
      parsed = JSON.parse(data.toString("utf8"));
    } catch {
      parsed = null;
    }
  }
  if (!isRecord(parsed) || !Object.values(parsed).every((at) => typeof at === "string")) {
    // Treated as empty, the next pin would write over everyone's.
    throw new Error(`${PINS_KEY} is damaged, so the pinned books cannot be read. Restore it from a copy, or mend it by hand.`);
  }
  return new Map(Object.entries(parsed as Record<string, string>));
}

/** The list a file holds. A file that is not a list is damaged, never taken for empty: the next change would write over it. */
function parseList<T>({ key, holds }: typeof WORDS, data: Buffer | null): readonly T[] {
  if (!data) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString("utf8"));
  } catch {
    parsed = null;
  }
  if (!Array.isArray(parsed)) throw new Error(`${key} is damaged, so ${holds} cannot be read. Restore it from a copy, or mend it by hand.`);
  return parsed as T[];
}

/** `fallback` names what has no Latin letters at all (a Bangla or Arabic title). */
export function slugify(title: string, fallback = "book"): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
  // Titles with no Latin letters (Bangla, Arabic...) still get a usable id.
  return slug === "" ? fallback : slug;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  return trimmed === "" ? 0 : trimmed.split(/\s+/).length;
}

function chapterWords(chapter: Chapter): number {
  return chapter.blocks.reduce((sum, block) => sum + countWords(block.text), 0);
}

/** What meta.json holds: the list-view summary plus what dedupe and the detail view need. */
type BookMeta = Omit<BookSummary, "hasCover" | "readingStatus"> & {
  /** Absent for books stored before shelf status was introduced. */
  readingStatus?: ReadingStatus;
  /** What the admin chose to translate this book (the id of a TranslatorChoice). Never sent with the book: it is the admin's to see. */
  translationModel?: string;
  reviewPlan?: ReviewPlan;
  reviewedText?: boolean;
  /** The file of the text when the PDF was read again after it was added: it takes the place of book.json. */
  textFile?: string;
  /** What the PDF import knew when this text was read: PDF_READING then. Absent in a book read before it was kept, which counts as read before all of it. */
  pdfReading?: number;
  /** Set while the reader's places move to a new text: where they were is in moving.json, for a move that stops halfway. */
  moving?: true;
  sha256: string;
  chapterWordCounts: Record<string, number>;
  /** Whether the book has its own cover. Absent in books stored before covers were kept: not looked at yet. */
  cover?: boolean;
};

/** The file that holds the book's text as it is read now. */
/** What moves when a book is read again, as it was in the old text. */
type Moving = { notes: Note[]; words: KeptWord[]; connections: Connection[] };

/** Names the text a book has since its PDF was read again: places made in an older text do not fit it. */
const textVersionOf = (meta: BookMeta): string | undefined => meta.textFile?.slice("text/".length, -".json".length);

const textFileOf = (meta: BookMeta): string => meta.textFile ?? (meta.reviewedText ? "review/book.json" : "book.json");

/** The words of each chapter, and of the book's own text: a title page, an index or a licence is not reading. */
function wordsIn(chapters: Chapter[]): Pick<BookMeta, "chapterWordCounts" | "wordCount"> {
  const chapterWordCounts = Object.fromEntries(chapters.map((chapter) => [chapter.id, chapterWords(chapter)]));
  const body = chapters.filter((chapter) => (chapter.kind ?? "body") === "body");
  return { chapterWordCounts, wordCount: body.reduce((sum, chapter) => sum + (chapterWordCounts[chapter.id] ?? 0), 0) };
}

const sourceFormatOf = (meta: BookMeta): SourceFormat => meta.sourceFormat ?? "pdf";

/** Where a book with no saved place opens: by the reader's own rule (openingChapter in src/reader/book.ts). */
function openingChapterOf(book: ParsedBook): string | undefined {
  return (book.chapters.find((chapter) => (chapter.kind ?? "body") === "body") ?? book.chapters[0])?.id;
}

/** Progress saved before it carried a chapter title and a percentage: those are filled in from the book. */
function lacksDetails(meta: BookMeta): boolean {
  return meta.progress !== null && typeof meta.progress.percent !== "number";
}

function withDetails(meta: BookMeta, book: ParsedBook): BookMeta {
  const { progress } = meta;
  if (!progress || !lacksDetails(meta)) return meta;
  const where = describePosition(book, meta.chapterWordCounts, progress.chapterId, progress.blockId, progress.offset);
  // A spot that is no longer in the book cannot be named, so the library shows the book as unstarted.
  return { ...meta, progress: where && { ...progress, ...where } };
}

const pick = ({ chapterId, blockId, offset }: { chapterId: string; blockId: string; offset?: number }) => ({ chapterId, blockId, offset: offset ?? 0 });

/** Two places closer than this are one to the reader: about two minutes of reading, a page or two in print. */
const SAME_PLACE_WORDS = 500;
/** Enough words to know the line by. */
const LEFT_QUOTE_CHARS = 80;

type Spot = Pick<ReadingProgress, "chapterId" | "blockId" | "offset">;

const blocksOf = (book: ParsedBook, chapterId: string) => book.chapters.find((chapter) => chapter.id === chapterId)?.blocks ?? [];

/** How many words of the book come before a place, its front and back matter counted in. NaN, near to nothing and far from nothing, when it is not in the book. */
function wordsBefore(book: ParsedBook, counts: Record<string, number>, { chapterId, blockId, offset }: Spot): number {
  const blocks = blocksOf(book, chapterId);
  const at = blocks.findIndex((block) => block.id === blockId);
  if (at === -1) return Number.NaN;
  const before = book.chapters.slice(0, book.chapters.findIndex((chapter) => chapter.id === chapterId));
  const share = textFraction(blocks.map((block) => block.text.length), at, offset ?? 0);
  return before.reduce((sum, chapter) => sum + (counts[chapter.id] ?? 0), 0) + share * (counts[chapterId] ?? 0);
}

/** The place `was`, for a reader who may want to go back there. Null when its paragraph is not in the book. */
function leftAt(book: ParsedBook, was: ReadingProgress, at: string): LeftPlace | null {
  const { chapterId, blockId, chapterTitle } = was;
  const text = blocksOf(book, chapterId).find((block) => block.id === blockId)?.text.trimEnd();
  if (!text) return null;
  // At the very end of a paragraph there are no words to know the line by: its first ones, then.
  const offset = (was.offset ?? 0) < text.length ? (was.offset ?? 0) : 0;
  const words = text.slice(offset, offset + LEFT_QUOTE_CHARS);
  // Not in the middle of a word, unless it is all one.
  const end = offset + words.length < text.length ? words.search(/\s\S*$/) : -1;
  return { chapterId, blockId, offset, quote: end > 0 ? words.slice(0, end) : words, chapterTitle, at };
}

/**
 * The place `now` as it is saved over `was`. A place that its page had never seen (another device's, or this one's own
 * page left open for days) goes with it as `left`, and stays through the saves after it: the reader may put the phone
 * away before a word of it is on the page. It goes once they are done with it, are back there, or after a week.
 */
export function savedOver(was: ReadingProgress | null, now: ReadingProgress, seen: PlaceSeen, book: ParsedBook, counts: Record<string, number>): ReadingProgress {
  const far = (place: Spot): boolean => Math.abs(wordsBefore(book, counts, place) - wordsBefore(book, counts, now)) >= SAME_PLACE_WORDS;
  const saved: ReadingProgress = { ...now, ...(seen.mark !== undefined && { mark: seen.mark }) };
  const waiting = was?.left;
  if (waiting && waiting.at !== seen.settled && Date.parse(now.updatedAt) - Date.parse(waiting.at) < LEFT_PLACE_DAYS * 86_400_000 && far(waiting)) return { ...saved, left: waiting };
  const known = seen.known === undefined || seen.known === was?.updatedAt || (seen.mark !== undefined && seen.mark === was?.mark);
  const left = was && !known && far(was) ? leftAt(book, was, now.updatedAt) : null;
  return left ? { ...saved, left } : saved;
}

/**
 * The reader's place in `book`, the same book read again. Its time stays: reading a book again is not reading in it.
 * A place it replaced goes: that one was in the old text.
 */
function movedProgress({ left: _left, ...progress }: ReadingProgress, mover: ReturnType<typeof placeMover>, book: ParsedBook, counts: Record<string, number>): ReadingProgress | null {
  const place = pick(mover.place(progress));
  const blocks = book.chapters.find((chapter) => chapter.id === place.chapterId)?.blocks ?? [];
  const after = blocks.slice(blocks.findIndex((block) => block.id === place.blockId) + 1);
  // A heading that only repeats the chapter's title is not shown: the place is then the paragraph under it.
  for (const spot of [place, ...after.map((block) => ({ ...place, blockId: block.id, offset: 0 }))]) {
    const where = describePosition(book, counts, spot.chapterId, spot.blockId, spot.offset);
    if (where) return { ...progress, ...spot, ...where };
  }
  return null;
}

/** Adding a book would take the library past its storage limit. The message says how full it is. */
export class StorageFullError extends Error {
  readonly usage: StorageUsage;
  readonly needed: number;

  constructor(usage: StorageUsage, needed: number) {
    // With profiles the limit is shared, so other readers' books can be what fills it. The message says so without
    // saying how much they keep: a reader is told their own books, never anyone else's.
    const yours = `your books take ${formatBytes(usage.used)}`;
    const room =
      usage.total > usage.used ? `the space everyone shares is full (${yours})` : `${yours} of the ${formatBytes(usage.limit ?? 0)} they may use`;
    super(`There is no room for it: ${room}, and this one needs ${formatBytes(needed)}. Remove a book to make room.`);
    this.name = "StorageFullError";
    this.usage = usage;
    this.needed = needed;
  }
}

/** The library was closed (its profile removed) while a request still held it, so it takes no more changes. */
export class LibraryClosedError extends Error {
  constructor() {
    super("This library is closed: its profile was removed.");
    this.name = "LibraryClosedError";
  }
}

export type NewBook = {
  reviewPlan?: ReviewPlan;
  /** A finished upload on this computer; it is moved or copied into the store. */
  uploadPath: string;
  sha256: string;
  parsed: ParsedBook & { diagnostics?: BookDiagnostics };
  /** Absent means PDF, as for books stored before EPUB imports. */
  sourceFormat?: SourceFormat;
  /** Page 1 of the PDF, or the cover image supplied by an EPUB. */
  cover: CoverImage | null;
  catalogId?: string;
};

/** A book's PDF: its size, and its bytes when asked for. `stream` is null if the book went in the meantime. */
export type StoredPdf = {
  size: number;
  stream(range?: ByteRange): Promise<ReadableStream<Uint8Array> | null>;
};

/** A figure of a book the reader may read. Each asks the store once; neither caches. */
export type StoredFigure = {
  /** Whether the book has the figure, without reading it: enough to answer a revalidation. */
  stored(): Promise<boolean>;
  /** Its bytes, or null when the book has no such figure. */
  read(): Promise<Uint8Array<ArrayBuffer> | null>;
};

/** One limit for several libraries: each profile's books count against the room everyone shares. */
export type SharedLimit = {
  /** Bytes the books of every library sharing the limit take together. */
  total(): Promise<number>;
  /** Runs `work` once no library sharing the limit is adding a book, so two cannot both fit in the room left for one. */
  adding<T>(work: () => Promise<T>): Promise<T>;
};

export type LibraryOptions = {
  sharedReaderData?: (bookId: string) => Promise<boolean>;
  /** Where the books are kept. The data folder when not given. */
  store?: ObjectStore;
  /** The most bytes the books may take; null or absent for no limit. */
  limit?: number | null;
  /**
   * The folder on this computer that uploads pass through, <dataDir>/tmp when not given. It is emptied on first use, so
   * two libraries must never share one: each would delete the other's upload in flight.
   */
  tempDir?: string;
  /** Absent: this library has the limit to itself. */
  shared?: SharedLimit;
};

export type Library = {
  review: ReviewRecords;
  /** Shared notes and places also use the owner's book lock when a review could replace its chapters. */
  withReaderChange<T>(id: string, write: () => Promise<T>): Promise<T>;
  /**
   * Where the next upload should be written, on this computer.
   * The file is named `title`, which is what the parser calls a book whose PDF has no title of its own.
   */
  newUploadPath(title: string, sourceFormat?: SourceFormat): Promise<string>;
  /** Removes an upload that was not added to the library. */
  discardUpload(uploadPath: string): Promise<void>;
  list(): Promise<BookSummary[]>;
  findBySha(sha256: string): Promise<string | null>;
  /** Throws StorageFullError when `bytes` more would take the books past their limit. */
  assertRoom(bytes: number): Promise<void>;
  /** Throws StorageFullError when there is no room for it. */
  add(book: NewBook): Promise<{ id: string; created: boolean }>;
  /**
   * Reads the book's own PDF again with `parse`, for a book added before the parser learned something, and moves what the
   * reader kept in it to the same words of the new text. Nothing changes unless all of it can: when `parse` throws, when
   * there is no PDF, while someone the book is shared with has a place or notes in it, which are not the owner's to move, or
   * when the new text would miss pages (`lost`) the old one has.
   */
  readAgain(id: string, parse: (pdfPath: string) => Promise<ParsedBook & { diagnostics?: BookDiagnostics }>): Promise<"read" | "missing" | "no_pdf" | "shared" | { lost: number[]; pageLabels: ParsedBook["pageLabels"] }>;
  /** The reader's own book that came from this free classic, if it is still on the shelf. */
  findByCatalogId(catalogId: string): Promise<string | null>;
  detail(id: string): Promise<BookDetail | null>;
  /** The parsed book as the reader sees it: with the title and author the reader last set. */
  /** `passing` (a search) reads it without keeping it in memory. */
  book(id: string, passing?: boolean): Promise<ParsedBook | null>;
  /** Import evidence for an owned book. Older books have none. */
  diagnostics(id: string): Promise<BookDiagnostics | null>;
  pdf(id: string): Promise<StoredPdf | null>;
  /** Null when the book has no cover of its own, or has not been looked at yet. */
  cover(id: string): Promise<CoverImage | null>;
  /**
   * Replaces the cover with a picture the reader chose, and notes when (`coverAt`). False when the book is not here;
   * throws StorageFullError when there is no room for it.
   */
  setCover(id: string, image: CoverImage): Promise<boolean>;
  /** Goes back to the PDF's own page 1 as the cover, or to none when that is not a cover. False when the book is not here. */
  resetCover(id: string, renderCover: (pdfPath: string) => Promise<CoverImage | null>): Promise<boolean>;
  /**
   * A figure of this readable book, whose bytes are read only when they are wanted. Null when the reader has no such book
   * or `name` is not a figure's: filenames are content hashes, never paths.
   */
  figure(id: string, name: string): Promise<StoredFigure | null>;
  /** The original printed page as an image, available through the same permissions as book text. */
  sourcePage(id: string, page: number, imageOnly?: boolean, signal?: AbortSignal): Promise<SourcePageImage | null>;
  /**
   * Books stored before covers were kept have never been looked at: finds theirs, one book at a time, and notes the
   * books without one so they are not looked at again. Never rejects.
   */
  addMissingCovers(renderCover: RenderCover): Promise<void>;
  /**
   * `textVersion`: that of the text the place was read in, null for a book's first one, absent when the app did not say.
   * The last save wins. `seen` is what its page knew of the place it replaces: one it never saw is kept as `left`.
   */
  setProgress(id: string, chapterId: string, blockId: string, offset: number, textVersion?: string | null, seen?: PlaceSeen): Promise<ReadingProgress | "text_changed" | null>;
  /** A manual correction; saving reading progress does not change this. */
  setReadingStatus(id: string, status: ReadingStatus): Promise<ReadingStatus | null>;
  /** What the admin chose to translate this book (the id of a TranslatorChoice), or null for the usual one. */
  translationModel(id: string): Promise<string | null>;
  /** False when there is no such book. */
  setTranslationModel(id: string, model: string | null): Promise<boolean>;
  /** The caller has validated and trimmed `patch`. False when the book does not exist. */
  update(id: string, patch: BookUpdate): Promise<boolean>;
  remove(id: string): Promise<boolean>;
  /** Null when the book does not exist. */
  notes(id: string): Promise<Note[] | null>;
  /** The caller has validated `change`. False when the book does not exist. */
  changeNotes(id: string, change: NoteChange): Promise<boolean>;
  /**
   * When each book was pinned, by id, as the reader's shelf names them. It may hold books that are no longer on the shelf,
   * which are not shown. Never rejects: pins that cannot be read leave the books unpinned, not the library unreadable.
   */
  pins(): Promise<ReadonlyMap<string, string>>;
  /**
   * Pins the book, or moves its pin to now, and says when. Null when the book does not exist.
   * `sharedIds` are the shelf's books that belong to other libraries (a shelf passes them, a plain library has none):
   * those are pinned here under their own ids, and the pins of books that are in neither place are cleared away.
   */
  pin(id: string, sharedIds?: ReadonlySet<string>): Promise<string | null>;
  /** False when the book does not exist; true also when it was not pinned. `sharedIds` as for `pin`. */
  unpin(id: string, sharedIds?: ReadonlySet<string>): Promise<boolean>;
  /** The words the reader kept, oldest first. They stay when the book they came from is removed. */
  words(): Promise<readonly KeptWord[]>;
  /** One word kept or let go (shared/words.ts), never the whole list. False when the list is full. */
  changeWords(change: WordChange): Promise<boolean>;
  /** The passages the reader connected, oldest first. They stay when a book they came from is removed. */
  connections(): Promise<readonly Connection[]>;
  /** One connection made, changed or removed (shared/connections.ts), never the whole list. False when the list is full. */
  changeConnections(change: ConnectionChange): Promise<boolean>;
  /** How long the reader read on each day, and whether that is counted. For that reader alone: see routes-reading.ts. */
  reading(): Promise<ReadingRecord>;
  /** A device's totals put in, the counting turned on or off, or all of it cleared. Resolves to the record as it is then. */
  changeReading(change: ReadingChange): Promise<ReadingRecord>;
  usage(): Promise<StorageUsage>;
  readCache(id: string, key: string): Promise<unknown>;
  writeCache(id: string, key: string, value: unknown): Promise<void>;
  /** What chapter-translation.ts kept of the chapter in `lang`. Null when nothing is kept, or it cannot be read. */
  readTranslation(id: string, lang: LangCode, chapterId: string): Promise<unknown>;
  /**
   * Keeps it with the book, so it goes when the book goes. Never rejects: one not kept is made again next time.
   * `textVersion`: that of the text it was made from. When the book has another by now, what is kept for that one stays.
   */
  writeTranslation(id: string, lang: LangCode, chapterId: string, value: unknown, textVersion?: string | null): Promise<void | "text_changed">;
  /** Which text the book has now: null for its first one, another each time its PDF is read again. */
  textVersion(id: string): Promise<string | null>;
  /** The translator's notes translation-style.ts kept for the book in `lang`. Null when none are kept, or they cannot be read. */
  readStyle(id: string, lang: LangCode): Promise<unknown>;
  /** Keeps them with the book, so they go when the book goes. Never rejects: notes not kept are made again next time. */
  writeStyle(id: string, lang: LangCode, value: unknown): Promise<void>;
  /** A read-aloud clip routes-voice.ts kept for the book under `key`. Null when none is kept, or it cannot be read. */
  readVoice(id: string, key: string): Promise<Buffer | null>;
  /**
   * Keeps the clip with the book, so it goes when the book goes. Never rejects: a clip not kept (the book is gone, or the
   * books have no room left for it) is made again the next time it is asked for.
   */
  writeVoice(id: string, key: string, clip: Uint8Array): Promise<void>;
  /**
   * Stops every change to the books, before a removed profile's files are cleared: resolves once the changes under way
   * (an upload being added, a place being saved) have finished, and every change after that throws LibraryClosedError
   * before it writes anything. Must not be called from inside one of those changes, which it would wait for forever.
   */
  close(): Promise<void>;
};

export function createLibrary(dataDir: string, options: LibraryOptions = {}): Library {
  // The books' bytes are listed once and then counted as they change: the library page asks for them on every visit.
  const store = countedStore(options.store ?? createLocalStore(dataDir), "books/");
  const limit = options.limit ?? null;
  const tempDir = options.tempDir ?? join(dataDir, "tmp");
  const shared = options.shared;

  const keyOf = (id: string, name: string): string => {
    if (!isBookId(id)) throw new Error(`invalid book id: ${JSON.stringify(id)}`);
    return `books/${id}/${name}`;
  };
  const folderOf = (id: string): string => keyOf(id, "");
  const translationOf = (id: string, lang: LangCode, chapterId: string): string =>
    keyOf(id, `translations/${lang}/${PLAIN_NAME.test(chapterId) ? chapterId : createHash("sha256").update(chapterId).digest("hex")}.json`);

  const styleOf = (id: string, lang: LangCode): string => keyOf(id, `style/${lang}.json`);

  const voiceOf = (id: string, key: string): string => {
    if (!PLAIN_NAME.test(key)) throw new Error(`invalid clip key: ${JSON.stringify(key)}`);
    return keyOf(id, `voice/${key}.mp3`);
  };

  async function readJson(key: string): Promise<unknown> {
    const data = await store.read(key);
    return data && JSON.parse(data.toString("utf8"));
  }

  // What the store holds as far as this library knows: which books there are, and the meta.json of each once read.
  // Only one DeepRead may use a store (README) and every change to a book goes through changeMeta, so they stay true.
  let ids: Set<string> | null = null;
  const metas = new Map<string, BookMeta>();
  // Moves on with every change to a book: a read under way meanwhile may have seen it as it was, so it is not kept.
  let changes = 0;

  // Before the first call nothing is in flight, so anything left in tmp/ is debris from a crash, and so is a book
  // folder without its meta.json: a book that was being added or removed when DeepRead stopped.
  // Done on first use rather than at construction, so an unused library never touches the disk or the bucket.
  let initialized: Promise<void> | null = null;
  const ready = (): Promise<void> =>
    (initialized ??= (async () => {
      await rm(tempDir, { recursive: true, force: true });
      await mkdir(tempDir, { recursive: true });
      // Keys only: no size is used here, and a read per object would make the first open of a library wait on all of them.
      const objects = await store.list("books/", { sized: false });
      const complete = bookIdsIn(objects);
      // Only folders named like a book: anything else in there was not put there by DeepRead.
      const folders = objects.map((object) => /^books\/([^/]+)\//.exec(object.key)?.[1]).filter((id) => id !== undefined);
      for (const id of new Set(folders)) {
        if (isBookId(id) && !complete.has(id)) await store.removeAll(folderOf(id));
      }
      // Every change waits for this, so the listing still holds.
      ids = complete;
    })().catch((error: unknown) => {
      initialized = null;
      throw error;
    }));

  // Progress saves, deletes and adds on one book must not interleave their read-modify-write.
  // Every write to the store goes through here, so this is also where a closed library refuses them.
  let closed = false;
  const tails = new Map<string, Promise<unknown>>();
  function serialized<T>(id: string, work: () => Promise<T>): Promise<T> {
    // Checked when the work's turn comes, not when it is queued: it may have been waiting while the library closed.
    const guarded = (): Promise<T> => {
      if (closed) throw new LibraryClosedError();
      return work();
    };
    const run = (tails.get(id) ?? Promise.resolve()).then(guarded, guarded);
    const tail = run.catch(() => {});
    tails.set(id, tail);
    void tail.then(() => {
      if (tails.get(id) === tail) tails.delete(id);
    });
    return run;
  }

  // A reader taps words constantly and each tap needs the whole book; parsing book.json every time adds up.
  // Least recently read first, each with the bytes of its book.json.
  const parsedBooks = new Map<string, { book: ParsedBook; bytes: number }>();
  let parsedBytes = 0;
  // Opening details and chapter text concurrently shares the same download and JSON parse.
  const loadingBooks = new Map<string, Promise<ParsedBook | null>>();
  const sourcePages = new Map<string, SourcePageImage>();
  const drawingPages = new Map<string, Promise<SourcePageImage | null>>();
  function forgetParsed(id: string): void {
    const kept = parsedBooks.get(id);
    if (!kept) return;
    parsedBooks.delete(id);
    parsedBytes -= kept.bytes;
  }
  function remember(id: string, book: ParsedBook, bytes: number): void {
    forgetParsed(id);
    parsedBooks.set(id, { book, bytes });
    parsedBytes += bytes;
    for (const oldest of parsedBooks.keys()) {
      if (parsedBytes <= PARSED_BOOK_BYTES_KEPT || oldest === id) break;
      forgetParsed(oldest);
    }
  }

  async function readMeta(id: string): Promise<BookMeta | null> {
    // A link copied under profiles names a shared book `owner--book`: no book here, not a fault.
    if (!isBookId(id)) return null;
    await ready();
    const key = keyOf(id, "meta.json");
    const known = metas.get(id);
    if (known) return known;
    if (ids && !ids.has(id)) return null;
    const seen = changes;
    // A missing or damaged meta.json is not kept: the next read looks again.
    const meta = (await readJson(key)) as BookMeta | null;
    if (meta && changes === seen) metas.set(id, meta);
    return meta;
  }

  /**
   * Makes a change to a book's meta.json and remembers what it leaves: `after`, or no book when it is null. A change that
   * fails may still have reached the store, so then the book is forgotten and read again.
   */
  async function changeMeta(id: string, after: BookMeta | null, change: () => Promise<void>): Promise<void> {
    try {
      await change();
    } catch (error) {
      metas.delete(id);
      ids = null;
      throw error;
    } finally {
      changes += 1;
    }
    if (after) {
      metas.set(id, after);
      ids?.add(id);
    } else {
      metas.delete(id);
      ids?.delete(id);
    }
  }

  const writeMeta = (meta: BookMeta): Promise<void> =>
    changeMeta(meta.id, meta, () => store.write(keyOf(meta.id, "meta.json"), JSON.stringify(meta)));

  async function exists(id: string): Promise<boolean> {
    if (!isBookId(id)) return false;
    await ready();
    const key = keyOf(id, "meta.json");
    return ids ? ids.has(id) : metas.has(id) || (await store.size(key)) !== null;
  }

  // When each book was pinned, as pins.json holds it once read. Replaced on every change, never changed in place, so a
  // listing under way keeps the pins it began with. Only one DeepRead may use a store, and every change goes through
  // changePin and forgetPin, so what is kept stays true.
  let pinned: ReadonlyMap<string, string> | null = null;
  // Moves on with every write, like `changes`: a read under way meanwhile may be older than the write, so it is not kept.
  let pinWrites = 0;

  async function readPins(): Promise<ReadonlyMap<string, string>> {
    if (pinned) return pinned;
    const seen = pinWrites;
    // Not kept when it fails: the next read looks again, and a write waits for one that works.
    const read = parsePins(await store.read(PINS_KEY));
    if (pinWrites === seen) pinned = read;
    return read;
  }

  /** Makes the pins what `edit` makes of them, unless that is what they are. Only called in the pinning queue. */
  async function writePins(edit: (current: ReadonlyMap<string, string>) => Map<string, string>): Promise<void> {
    const current = await readPins();
    const next = edit(current);
    if (next.size === current.size && [...next].every(([id, at]) => current.get(id) === at)) return;
    try {
      await store.write(PINS_KEY, JSON.stringify(Object.fromEntries(next)));
      pinned = next;
    } catch (error) {
      // It may have reached the store all the same.
      pinned = null;
      throw error;
    } finally {
      pinWrites += 1;
    }
  }

  /** Pins the book at `at`, or unpins it when `at` is null. False when the book does not exist. */
  const changePin = (id: string, at: string | null, sharedIds?: ReadonlySet<string>): Promise<boolean> =>
    serialized(PINNING, async () => {
      // Checked in the queue, so a book removed as it is pinned cannot keep its pin.
      if (!(isBookId(id) ? await exists(id) : sharedIds?.has(id) === true)) return false;
      const books = new Set(await bookIds());
      await writePins((current) => {
        // Also clears away the pins of books that are no longer on the shelf (a share that ended, a book that went).
        const next = new Map([...current].filter(([other]) => other !== id && (isBookId(other) ? books.has(other) : sharedIds?.has(other) === true)));
        if (at !== null) next.set(id, at);
        return next;
      });
      return true;
    });

  /** The book is gone: so is its pin. */
  const forgetPin = (id: string): Promise<void> =>
    serialized(PINNING, () => writePins((current) => new Map([...current].filter(([other]) => other !== id))));

  /**
   * A list the reader keeps beside their books, as its file holds it once read, kept in memory by the same rules as the
   * pins above. It changes one entry at a time; false, and unchanged, when it would grow past `max`.
   */
  function keptList<T, C extends { kind: "put" | "remove" }>(file: typeof WORDS, max: number, apply: (list: readonly T[], change: C) => T[]) {
    let list: readonly T[] | null = null;
    let writes = 0;

    async function read(): Promise<readonly T[]> {
      if (list) return list;
      const seen = writes;
      const stored = parseList<T>(file, await store.read(file.key));
      if (writes === seen) list = stored;
      return stored;
    }

    async function write(next: readonly T[]): Promise<void> {
      try {
        await store.write(file.key, JSON.stringify(next));
        list = next;
      } catch (error) {
        // It may have reached the store all the same.
        list = null;
        throw error;
      } finally {
        writes += 1;
      }
    }

    // Queued under the file's name, which is not a book id either.
    const change = (asked: C): Promise<boolean> =>
      serialized(file.key, async () => {
        const next = apply(await read(), asked);
        if (asked.kind === "put" && next.length > max) return false;
        await write(next);
        return true;
      });

    /** Every entry as `edit` gives it back; one it does not touch comes back as itself. */
    const rewrite = (edit: (entry: T) => T): Promise<void> =>
      serialized(file.key, async () => {
        const had = await read();
        const next = had.map(edit);
        if (next.some((entry, index) => entry !== had[index])) await write(next);
      });

    return { read, change, rewrite };
  }
  const words = keptList<KeptWord, WordChange>(WORDS, MAX_KEPT_WORDS, applyWordChange);
  const connections = keptList<Connection, ConnectionChange>(CONNECTIONS, MAX_CONNECTIONS, applyConnectionChange);
  const reading = createReadingRecord(store, serialized);

  /**
   * Puts the reader's places back where they were in the old text, when a new one never took over: the store failed, or
   * DeepRead stopped halfway. Doing it twice changes nothing.
   */
  async function putPlacesBack(meta: BookMeta): Promise<void> {
    const { id, moving: _moving, ...rest } = meta;
    const had = (await readJson(keyOf(id, "moving.json"))) as Moving | null;
    if (had) {
      const back = <T extends { id: string }>(was: T[]) => {
        const byId = new Map(was.map((entry) => [entry.id, entry]));
        return (entry: T): T => byId.get(entry.id) ?? entry;
      };
      const notes = (await readJson(keyOf(id, "notes.json"))) as Note[] | null;
      if (notes) await store.write(keyOf(id, "notes.json"), JSON.stringify(notes.map(back(had.notes))));
      await words.rewrite(back(had.words));
      await connections.rewrite(back(had.connections));
    }
    await writeMeta({ id, ...rest });
    await clearOldTexts(meta).catch(() => {});
  }

  /** Removes what moving to the text `meta` has left behind. */
  async function clearOldTexts(meta: BookMeta): Promise<void> {
    const texts = (await store.list(keyOf(meta.id, "text/"), { sized: false })).map(({ key }) => key);
    await store.remove([keyOf(meta.id, "moving.json"), ...texts.filter((key) => key !== keyOf(meta.id, textFileOf(meta)))]);
  }

  /**
   * Puts what was translated of the book's old text with the same words in `chapters`, its text now. A translation says which
   * text it was made from, so wherever this stops, a paragraph is at worst translated again, never shown with another's.
   */
  async function keepTranslations(id: string, chapters: Chapter[]): Promise<void> {
    const byLang = new Map<LangCode, string[]>();
    for (const { key } of await store.list(keyOf(id, "translations/"), { sized: false })) {
      const lang = key.split("/").at(-2) as LangCode;
      byLang.set(lang, [...(byLang.get(lang) ?? []), key]);
    }
    for (const [lang, keys] of byLang) {
      // In the order of the chapters: c2 before c10.
      keys.sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
      const files = await Promise.all(keys.map((key) => readJson(key).catch((error: unknown) => {
        // A damaged file holds nothing. A store that does not answer may hold it still, so then all stays where it is.
        if (error instanceof SyntaxError) return null;
        throw error;
      })));
      const moved = moveTranslations(files, chapters);
      for (const [chapterId, value] of moved) await store.write(translationOf(id, lang, chapterId), JSON.stringify(value));
      const written = new Set([...moved.keys()].map((chapterId) => translationOf(id, lang, chapterId)));
      await store.remove(keys.filter((key) => !written.has(key)));
    }
  }

  /** `readMeta` once no new text is taking over: waits for one that is, undoes one that stopped halfway. The book opens even if that fails. */
  async function settledMeta(id: string): Promise<BookMeta | null> {
    const found = await readMeta(id);
    if (!found?.moving) return found;
    try {
      await serialized(id, async () => {
        const meta = await readMeta(id);
        if (meta?.moving) await putPlacesBack(meta);
      });
    } catch (error) {
      console.warn(`could not put the places in book ${id} back yet:`, error);
    }
    return readMeta(id);
  }

  // Whether the PDF of a book read before PDF_READING is still in the store: asked once for each such book, of no other.
  const pdfKept = new Map<string, boolean>();
  const readBefore = (meta: BookMeta): boolean => sourceFormatOf(meta) === "pdf" && (meta.pdfReading ?? 0) < PDF_READING;

  /** Before a summary of the book is made: only a PDF that is still here can be read better. Not known means not said. */
  async function lookForPdf(meta: BookMeta): Promise<void> {
    if (!readBefore(meta) || pdfKept.has(meta.id)) return;
    try {
      pdfKept.set(meta.id, (await store.size(keyOf(meta.id, "source.pdf"))) !== null);
    } catch (error) {
      console.warn(`could not look for the PDF of book ${meta.id}:`, error);
    }
  }

  function toSummary(meta: BookMeta, pinnedAt?: string): BookSummary {
    return {
      id: meta.id,
      ...(meta.review && { review: meta.review }),
      title: meta.title,
      author: meta.author,
      ...(meta.sourceFormat === "epub" ? { sourceFormat: meta.sourceFormat } : {}),
      pageCount: meta.pageCount,
      chapterCount: meta.chapterCount,
      wordCount: meta.wordCount,
      addedAt: meta.addedAt,
      progress: meta.progress,
      readingStatus: meta.readingStatus ?? "reading",
      hasCover: meta.cover === true,
      ...(meta.coverAt === undefined ? {} : { coverAt: meta.coverAt }),
      ...(meta.openingChapterId === undefined ? {} : { openingChapterId: meta.openingChapterId }),
      ...(meta.textFile === undefined ? {} : { textVersion: textVersionOf(meta) }),
      ...(readBefore(meta) && pdfKept.get(meta.id) === true ? { oldReading: true as const } : {}),
      ...(meta.catalogId === undefined ? {} : { catalogId: meta.catalogId }),
      ...(pinnedAt === undefined ? {} : { pinnedAt }),
    };
  }

  /** The pins to show: pins that cannot be read cost the pins on screen, not the library. */
  async function shownPins(): Promise<ReadonlyMap<string, string>> {
    try {
      return await readPins();
    } catch (error) {
      console.warn("could not read the pinned books, so none is shown as pinned:", error);
      return new Map();
    }
  }

  /** Fills in an old meta.json once, so listing never has to open the parsed book again. */
  async function completed(meta: BookMeta): Promise<BookMeta> {
    if (!lacksDetails(meta)) return meta;
    return serialized(meta.id, async () => {
      const fresh = await readMeta(meta.id);
      const book = fresh && (await loadBook(fresh));
      if (!fresh || !book) return meta;
      const next = withDetails(fresh, book);
      if (next.progress) await writeMeta(next);
      return next;
    });
  }

  // Books added before meta.json named the chapter a book opens at get it once, after this library is first listed: in
  // the background, one book at a time, so the shelf can start that chapter on the tap for them too. A book this cannot
  // fill (one changed meanwhile, a read that failed) is tried again the next time DeepRead starts.
  let fillingOpenings = false;
  function fillOpeningChapters(found: BookMeta[]): void {
    if (fillingOpenings) return;
    fillingOpenings = true;
    void (async () => {
      for (const seen of found.filter((meta) => meta.openingChapterId === undefined)) {
        if (closed) return;
        try {
          // Read whole rather than kept among the parsed books, so this pass never pushes out the books being read.
          const book = parsedBooks.get(seen.id)?.book ?? ((await readJson(keyOf(seen.id, "book.json"))) as ParsedBook | null);
          const opening = book ? openingChapterOf(book) : undefined;
          if (opening === undefined) continue;
          await serialized(seen.id, async () => {
            // A change to the book (a removal, a new copy, a saved place) makes a new meta.json: unchanged, the book read
            // is this book.
            if ((await readMeta(seen.id)) === seen) await writeMeta({ ...seen, openingChapterId: opening });
          });
        } catch (error) {
          // Its profile was removed meanwhile: there is nothing left to fill in.
          if (error instanceof LibraryClosedError) return;
          console.warn(`could not note which chapter ${seen.id} opens at:`, error);
        }
      }
    })();
  }

  async function bookIds(): Promise<string[]> {
    await ready();
    if (ids) return [...ids];
    const seen = changes;
    const listed = bookIdsIn(await store.list("books/", { sized: false }));
    // A book added or removed while this was listed may be missing from it, or still in it.
    if (changes === seen) ids = listed;
    return [...listed];
  }

  /** `passing`: read once on the way past (a search), so it does not push out the books being read. */
  /** A book as it was stored. One stored before its plain weight was looked for is put right here. */
  const storedBook = (data: Buffer): ParsedBook => plainWeight(JSON.parse(data.toString("utf8")) as ParsedBook);

  async function loadBook(meta: BookMeta, passing = false): Promise<ParsedBook | null> {
    const id = meta.id;
    const cached = parsedBooks.get(id);
    if (cached) {
      // Read again: the last to be let go.
      parsedBooks.delete(id);
      parsedBooks.set(id, cached);
      return cached.book;
    }
    const loading = loadingBooks.get(id);
    if (loading) return loading;
    const filename = textFileOf(meta);
    if (passing) {
      const data = await store.read(keyOf(id, filename));
      return data && storedBook(data);
    }
    const run = store.read(keyOf(id, filename)).then((data) => {
      const book = data && storedBook(data);
      // Removal invalidates this read, including when the same book was imported again meanwhile.
      if (loadingBooks.get(id) !== run) return null;
      if (book) remember(id, book, data.length);
      return book;
    }).finally(() => {
      // Failures can be retried, without clearing a newer read after removal and reimport.
      if (loadingBooks.get(id) === run) loadingBooks.delete(id);
    });
    loadingBooks.set(id, run);
    return run;
  }

  async function usage(): Promise<StorageUsage> {
    await ready();
    const used = await store.used();
    return { used, total: shared ? await shared.total() : used, limit, where: store.kind };
  }

  async function assertRoom(bytes: number): Promise<void> {
    if (limit === null) return;
    const now = await usage();
    if (now.total + bytes > limit) throw new StorageFullError(now, bytes);
  }

  /** Removes the cover files of every type but `keep`, so the one that is read next is the one just written (or none). */
  async function removeCoverFilesExcept(id: string, keep: CoverImage["type"] | null): Promise<void> {
    const others = (Object.entries(COVER_FILES) as Array<[CoverImage["type"], string]>).filter(([type]) => type !== keep).map(([, name]) => keyOf(id, name));
    if (others.length === 0) return;
    try {
      await store.remove(others);
    } catch (error) {
      console.warn(`could not clear away an old cover of ${id}:`, error);
    }
  }

  /** The book's PDF as a file on this computer (tmp/<random>/<id>/source.pdf) while `work` runs. Null when it has none. */
  async function withLocalPdf<T>(id: string, work: (path: string) => Promise<T>): Promise<T | null> {
    await ready();
    const meta = await readMeta(id);
    if (!meta || sourceFormatOf(meta) !== "pdf") return null;
    const folder = join(tempDir, randomUUID());
    try {
      const path = join(folder, id, "source.pdf");
      await mkdir(dirname(path), { recursive: true });
      return (await store.download(keyOf(id, "source.pdf"), path)) ? await work(path) : null;
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }

  async function hasSourceCover(id: string): Promise<boolean> {
    for (const name of Object.values(SOURCE_COVER_FILES)) {
      if ((await store.size(keyOf(id, name))) !== null) return true;
    }
    return false;
  }

  const watchers = new Map<string, Set<() => void>>();
  function stopReview(id: string) {
    for (const stop of watchers.get(id) ?? []) stop();
    watchers.delete(id);
  }

  const withRoom = shared ? shared.adding : <T>(work: () => Promise<T>) => serialized(ADDING, work);
  const pageKey = (id: string, plan: ReviewPlan, page: number) => keyOf(id, `review/${plan.batch}/${page}.json`);
  async function writeCounted(key: string, json: string) {
    if (limit !== null) await assertRoom(Math.max(0, Buffer.byteLength(json) - ((await store.size(key)) ?? 0)));
    await store.write(key, json);
  }

  /** Whether the book's owner has a place or notes in it. Its text is not changed under them. */
  async function started(meta: BookMeta): Promise<boolean> {
    if (meta.progress) return true;
    const notes = await readJson(keyOf(meta.id, "notes.json"));
    return notes !== null && (!Array.isArray(notes) || notes.length > 0);
  }

  const review: ReviewRecords = {
    async get(id) {
      const meta = await readMeta(id);
      if (!meta) return undefined;
      return meta.reviewPlan && meta.review ? { plan: meta.reviewPlan, status: meta.review } : null;
    },
    async diagnostics(id) {
      return (await readJson(keyOf(id, "diagnostics.json")) as BookDiagnostics | null) ?? undefined;
    },
    async page(id, page) {
      if (!Number.isSafeInteger(page) || page < 1) return null;
      const meta = await readMeta(id);
      return meta?.reviewPlan ? await readJson(pageKey(id, meta.reviewPlan, page)) as PageReview | null : null;
    },
    watch(id, stop) {
      if (closed) stop();
      const set = watchers.get(id) ?? new Set();
      set.add(stop);
      watchers.set(id, set);
      return () => {
        set.delete(stop);
        if (!set.size && watchers.get(id) === set) watchers.delete(id);
      };
    },
    cancel(id) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta?.review || !reviewPending(meta.review)) return;
        await writeMeta({ ...meta, review: { ...meta.review, state: "skipped" } });
        stopReview(id);
      });
    },
    retry(id, plan) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (meta?.review?.state !== "failed" && meta?.review?.state !== "skipped") return "unavailable";
        if (await started(meta)) return "started";
        await writeMeta({ ...meta, reviewPlan: plan, review: { state: "queued", done: 0, total: 0 } });
        return "queued";
      });
    },
    update(id, plan, status, page, edited) {
      return withRoom(() => serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta || meta.reviewPlan?.token !== plan.token || !reviewPending(meta.review)) return false;
        if (page) await writeCounted(pageKey(id, plan, page.page), JSON.stringify(page));
        let next = { ...meta, review: status };
        let bytes = 0;
        if (edited) {
          if (await started(meta) || await options.sharedReaderData?.(id)) {
            next.review = { ...status, fixed: 0, note: "A reader has notes or a saved place. Changes were kept as suggestions." };
          } else {
            const json = JSON.stringify(edited);
            bytes = Buffer.byteLength(json);
            await writeCounted(keyOf(id, "review/book.json"), json);
            next = { ...next, reviewedText: true, ...wordsIn(edited.chapters) };
          }
        }
        // One atomic metadata write publishes both the new text and its counts.
        await writeMeta(next);
        if (edited && next.reviewedText) {
          loadingBooks.delete(id);
          remember(id, edited, bytes);
        }
        return true;
      }));
    },
  };

  return {
    review,
    withReaderChange: serialized,
    async newUploadPath(title, sourceFormat = "pdf") {
      await ready();
      // A folder of its own, so two uploads with the same name never meet.
      const folder = join(tempDir, `upload-${randomUUID()}`);
      await mkdir(folder);
      return join(folder, `${title}.${sourceFormat}`);
    },

    async discardUpload(uploadPath) {
      await rm(dirname(uploadPath), { recursive: true, force: true });
    },

    async list() {
      const pins = await shownPins();
      const metas = await Promise.all(
        (await bookIds()).map(async (id) => {
          try {
            const meta = await settledMeta(id);
            return meta && (await completed(meta));
          } catch (error) {
            console.warn(`skipping unreadable book ${id}:`, error);
            return null;
          }
        }),
      );
      const found = metas.filter((meta) => meta !== null);
      fillOpeningChapters(found);
      found.sort((a, b) => b.addedAt.localeCompare(a.addedAt) || a.id.localeCompare(b.id));
      await Promise.all(found.map(lookForPdf));
      return found.map((meta) => toSummary(meta, pins.get(meta.id)));
    },

    async findBySha(sha256) {
      for (const id of await bookIds()) {
        // The id ends in a prefix of the file hash, which narrows the scan to a name check; meta settles it.
        const suffix = id.slice(id.lastIndexOf("-") + 1);
        if (suffix.length < HASH_CHARS || !sha256.startsWith(suffix)) continue;
        if ((await readMeta(id))?.sha256 === sha256) return id;
      }
      return null;
    },

    async findByCatalogId(catalogId) {
      for (const id of await bookIds()) {
        if ((await readMeta(id).catch(() => null))?.catalogId === catalogId) return id;
      }
      return null;
    },

    assertRoom,

    add({ uploadPath, sha256, parsed, sourceFormat = "pdf", cover, reviewPlan, catalogId }) {
      // One at a time, so two uploads cannot both fit in the room that is left for one.
      return withRoom(async () => {
        await ready();
        const { diagnostics, ...readerBook } = parsed;
        const diagnosticsJson = diagnostics && JSON.stringify(diagnostics);
        const diagnosticsBytes = diagnosticsJson ? Buffer.byteLength(diagnosticsJson) : 0;
        const { book: storedBook, figures } = separateFigures(readerBook);
        const figureBytes = [...figures.values()].reduce((sum, data) => sum + data.byteLength, 0);
        const bookJson = JSON.stringify(storedBook);
        const slug = slugify(parsed.title);
        // 8 hash characters make a collision between two different files vanishingly rare, but never overwrite one.
        for (const chars of [HASH_CHARS, LONG_HASH_CHARS]) {
          const id = `${slug}-${sha256.slice(0, chars)}`;
          // In the book's own queue as well, so a removal of the same book still clearing its files cannot meet the new ones.
          const added = await serialized(id, async () => {
            const existing = await readMeta(id);
            if (existing?.sha256 === sha256) return { id, created: false };
            if (existing) return null;

            const meta: BookMeta = {
              id,
              ...(reviewPlan && { reviewPlan, review: { state: "queued", done: 0, total: 0 } as const }),
              ...(catalogId && { catalogId }),
              title: parsed.title,
              author: parsed.author,
              pageCount: parsed.pageCount,
              chapterCount: parsed.chapters.length,
              ...wordsIn(parsed.chapters),
              addedAt: new Date().toISOString(),
              progress: null,
              readingStatus: "reading",
              sha256,
              sourceFormat,
              ...(sourceFormat === "pdf" && { pdfReading: PDF_READING }),
              cover: cover !== null,
            };
            const opening = openingChapterOf(storedBook);
            if (opening !== undefined) meta.openingChapterId = opening;
            const metaJson = JSON.stringify(meta);
            const pdfBytes = (await stat(uploadPath)).size;
            await assertRoom(pdfBytes + Buffer.byteLength(bookJson) + diagnosticsBytes + figureBytes + (cover?.data.byteLength ?? 0) + Buffer.byteLength(metaJson));

            try {
              // Whatever an earlier copy of this book left behind (old notes, old answers) must not become part of this one.
              await store.removeAll(folderOf(id));
              await store.putFile(keyOf(id, `source.${sourceFormat}`), uploadPath);
              await store.write(keyOf(id, "book.json"), bookJson);
              if (diagnosticsJson) await store.write(keyOf(id, "diagnostics.json"), diagnosticsJson);
              for (const [name, data] of figures) await store.write(keyOf(id, `figures/${name}`), data);
              if (cover) {
                const files = sourceFormat === "epub" ? SOURCE_COVER_FILES : COVER_FILES;
                await store.write(keyOf(id, files[cover.type]), cover.data);
              }
              // Last: the book is in the library from this moment, with everything it needs already stored.
              await writeMeta(meta);
            } catch (error) {
              // Whatever this leaves is cleared at the next start.
              await store.removeAll(folderOf(id)).catch(() => {});
              throw error;
            }
            return { id, created: true };
          });
          if (added) return added;
        }
        throw new Error("could not find a free book id");
      });
    },

    async readAgain(id, parse) {
      const had = await settledMeta(id);
      if (!had) return "missing";
      if (sourceFormatOf(had) !== "pdf") return "no_pdf";
      // Asked before the reading, which can take a minute, and again when it is time to write.
      if (await options.sharedReaderData?.(id)) return "shared";
      const parsed = await withLocalPdf(id, parse);
      if (!parsed) {
        pdfKept.set(id, false);
        return "no_pdf";
      }
      const { diagnostics, ...readerBook } = parsed;
      const { book, figures } = separateFigures(readerBook);
      const json = JSON.stringify(book);
      return withRoom(() => serialized(id, async () => {
        const meta = await readMeta(id);
        const before = meta && (await loadBook(meta));
        if (!meta || !before || meta.sha256 !== had.sha256) return "missing";
        if (meta.moving) throw new Error(`the places in book ${id} are not back from the last reading yet`);
        if (await options.sharedReaderData?.(id)) return "shared";
        const lost = lostPages(before.chapters, book.chapters, (await readJson(keyOf(id, "diagnostics.json"))) as BookDiagnostics | null);
        if (lost.length > 0) return { lost, pageLabels: before.pageLabels ?? book.pageLabels };

        const textFile = `text/${Date.now()}.json`;
        const figureKeys = new Set([...figures.keys()].map((name) => keyOf(id, `figures/${name}`)));
        const oldFigures = (await store.list(keyOf(id, "figures/"), { sized: false })).map(({ key }) => key);
        const newFigures = [...figures].filter(([name]) => !oldFigures.includes(keyOf(id, `figures/${name}`)));
        await assertRoom(Buffer.byteLength(json) + newFigures.reduce((sum, [, data]) => sum + data.byteLength, 0));

        const mover = placeMover(before, book);
        const notes = (await readJson(keyOf(id, "notes.json"))) as Note[] | null;
        const moving: Moving = {
          notes: notes ?? [],
          words: (await words.read()).filter((word) => word.bookId === id),
          connections: (await connections.read()).filter((connection) => connection.ends.some((end) => end.bookId === id)),
        };
        const marked: BookMeta = { ...meta, moving: true };
        let recorded = false;
        const moveNote = (note: Note): Note => {
          const moved = mover.passage(note);
          return moved.mode === "ask" ? { ...moved, turns: moved.turns.map((turn) => ({ ...turn, sources: turn.sources.map((source) => mover.passage(source)) })) } : moved;
        };
        // The AI's check was of the old text, so what it found and changed goes with it.
        const { review: _review, reviewPlan: _plan, reviewedText: _text, openingChapterId: _opening, ...rest } = meta;
        const counts = wordsIn(book.chapters);
        const opening = openingChapterOf(book);
        const next: BookMeta = {
          ...rest,
          ...counts,
          textFile,
          pdfReading: PDF_READING,
          pageCount: book.pageCount,
          chapterCount: book.chapters.length,
          ...(opening !== undefined && { openingChapterId: opening }),
          progress: meta.progress && movedProgress(meta.progress, mover, book, counts.chapterWordCounts),
        };
        try {
          for (const [name, data] of newFigures) await store.write(keyOf(id, `figures/${name}`), data);
          await store.write(keyOf(id, textFile), json);
          await store.write(keyOf(id, "moving.json"), JSON.stringify(moving));
          recorded = true;
          await writeMeta(marked);
          if (notes) await store.write(keyOf(id, "notes.json"), JSON.stringify(notes.map(moveNote)));
          await words.rewrite((word) => (word.bookId === id ? { ...word, ...pick(mover.passage({ ...pick(word), quote: word.word })) } : word));
          await connections.rewrite((connection) => {
            const [from, to] = connection.ends.map((end) => (end.bookId === id ? mover.passage(end) : end));
            return from === connection.ends[0] && to === connection.ends[1] ? connection : { ...connection, ends: [from!, to!] };
          });
          // Last: from this moment the book has its new text.
          await writeMeta(next);
        } catch (error) {
          try {
            // The write of `next` can fail and still reach the store, so the old text is named again before anything goes back.
            if (recorded) {
              await writeMeta(marked);
              await putPlacesBack(marked);
            } else await clearOldTexts(meta);
            await store.remove(newFigures.map(([name]) => keyOf(id, `figures/${name}`)));
          } catch (stillDown) {
            console.warn(`the places in book ${id} go back when it is next opened:`, stillDown);
          }
          throw error;
        }
        stopReview(id);
        loadingBooks.delete(id);
        remember(id, book, Buffer.byteLength(json));
        try {
          await keepTranslations(id, book.chapters);
        } catch (error) {
          console.warn(`some of book ${id} will be translated again:`, error);
        }
        // What only the old text needed. It takes room and nothing else, so a failure here is no failure of the reading.
        try {
          if (diagnostics) await store.write(keyOf(id, "diagnostics.json"), JSON.stringify(diagnostics));
          else await store.remove([keyOf(id, "diagnostics.json")]);
          await clearOldTexts(next);
          await store.remove([keyOf(id, textFileOf(meta)), ...oldFigures.filter((key) => !figureKeys.has(key))]);
          await store.removeAll(keyOf(id, "review/"));
        } catch (error) {
          console.warn(`could not clear away the old text of book ${id}:`, error);
        }
        return "read";
      }));
    },

    async detail(id) {
      const meta = await settledMeta(id);
      const book = meta && (await loadBook(meta));
      if (!meta || !book) return null;
      await lookForPdf(meta);
      const chapters: ChapterSummary[] = book.chapters.map((chapter) => ({
        id: chapter.id,
        title: chapter.title,
        kind: chapter.kind ?? "body",
        startPage: chapter.startPage,
        endPage: chapter.endPage,
        wordCount: meta.chapterWordCounts[chapter.id] ?? chapterWords(chapter),
        ...(book.madeParts && (chapter.kind ?? "body") === "body" ? { opening: openingWords(chapter.blocks) } : {}),
      }));
      const unreadPages = unreadPagesOf(book.chapters);
      return {
        ...toSummary(withDetails(meta, book), (await shownPins()).get(id)),
        chapters,
        warnings: book.warnings,
        ...(unreadPages.length === 0 ? {} : { unreadPages }),
        sourceFormat: sourceFormatOf(meta),
        ...(book.language === undefined ? {} : { language: book.language }),
        ...(book.edition === undefined ? {} : { edition: book.edition }),
        ...(book.pageLabels === undefined ? {} : { pageLabels: book.pageLabels }),
        ...(book.madeParts && { madeParts: true }),
      };
    },

    async book(id, passing) {
      const meta = await readMeta(id);
      const parsed = meta && (await loadBook(meta, passing));
      // meta.json owns the title and author, so an edit never has to rewrite the (large) parsed book.
      return meta && parsed ? { ...parsed, title: meta.title, author: meta.author } : null;
    },

    async diagnostics(id) {
      if (!isBookId(id) || !(await exists(id))) return null;
      return await readJson(keyOf(id, "diagnostics.json")) as BookDiagnostics | null;
    },

    async pdf(id) {
      const meta = await readMeta(id);
      if (!meta || sourceFormatOf(meta) !== "pdf") return null;
      const key = keyOf(id, "source.pdf");
      const size = await store.size(key);
      return size === null ? null : { size, stream: (range) => store.stream(key, range) };
    },

    async sourcePage(id, page, imageOnly = false, signal) {
      const meta = await readMeta(id);
      if (!meta || sourceFormatOf(meta) !== "pdf" || !Number.isInteger(page) || page < 1 || page > meta.pageCount) return null;
      const key = `${id}/${page}${imageOnly ? "/image" : ""}`;
      const known = sourcePages.get(key);
      if (known) return known;
      const drawing = drawingPages.get(key);
      if (drawing) return drawing;
      while (activeSourcePages >= 2) {
        if (!imageOnly) return null;
        await once(sourcePageSlots, "available", { signal });
      }
      signal?.throwIfAborted();
      activeSourcePages++;
      const run = withLocalPdf(id, (path) => renderSourcePageIsolated(path, page, undefined, imageOnly)).then((image) => {
        if (!imageOnly && image && image.data.byteLength <= 8 * 1024 * 1024) {
          sourcePages.set(key, image);
          while (sourcePages.size > 2) sourcePages.delete(sourcePages.keys().next().value!);
        }
        return image;
      }).finally(() => {
        drawingPages.delete(key);
        activeSourcePages--;
        sourcePageSlots.emit("available");
      });
      drawingPages.set(key, run);
      return run;
    },

    async figure(id, name) {
      if (!FIGURE_NAME.test(name) || !(await exists(id))) return null;
      const key = keyOf(id, `figures/${name}`);
      return {
        stored: async () => (await store.size(key)) !== null,
        async read() {
          const data = await store.read(key);
          // A view of the bytes read, not a copy of them: a figure can be megabytes.
          return data && new Uint8Array(data.buffer as ArrayBuffer, data.byteOffset, data.byteLength);
        },
      };
    },

    async cover(id) {
      const meta = await readMeta(id);
      if (!meta) return null;
      const files = meta.sourceFormat === "epub" && !meta.coverAt ? SOURCE_COVER_FILES : COVER_FILES;
      for (const [type, name] of Object.entries(files) as Array<[CoverImage["type"], string]>) {
        const data = await store.read(keyOf(id, name));
        if (data) return { data: new Uint8Array(data), type };
      }
      return null;
    },

    setCover(id, image) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta) return false;
        // Counted in full though it replaces the old one: a little too careful is better than a book that goes over.
        await assertRoom(image.data.byteLength);
        // The image first, so meta.json never promises a cover that is not there.
        await store.write(keyOf(id, COVER_FILES[image.type]), image.data);
        await removeCoverFilesExcept(id, image.type);
        await writeMeta({ ...meta, cover: true, coverAt: new Date().toISOString() });
        return true;
      });
    },

    async resetCover(id, renderCover) {
      await ready();
      // Drawn outside the queue, as addMissingCovers does: saving a place in this book does not wait for the drawing.
      const cover = await withLocalPdf(id, renderCover);
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta) return false;
        const { coverAt: _custom, ...own } = meta;
        if (meta.sourceFormat === "epub") {
          await writeMeta({ ...own, cover: await hasSourceCover(id) });
          await removeCoverFilesExcept(id, null);
          return true;
        }
        if (cover) {
          await assertRoom(cover.data.byteLength);
          await store.write(keyOf(id, COVER_FILES[cover.type]), cover.data);
        }
        await removeCoverFilesExcept(id, cover?.type ?? null);
        await writeMeta({ ...own, cover: cover !== null });
        return true;
      });
    },

    async addMissingCovers(renderCover) {
      try {
        for (const id of await bookIds()) {
          // Its profile was removed meanwhile: every book left would only refuse.
          if (closed) return;
          try {
            if ((await readMeta(id))?.cover !== undefined) continue;
            // Drawn outside the queue: a reader saving their place in this book does not wait for the drawing.
            const cover = await withLocalPdf(id, renderCover);
            await serialized(id, async () => {
              const meta = await readMeta(id);
              // Removed while its cover was being drawn: writing now would bring part of it back.
              if (!meta) return;
              // The image first, so meta.json never promises a cover that is not there.
              if (cover) await store.write(keyOf(id, COVER_FILES[cover.type]), cover.data);
              await writeMeta({ ...meta, cover: cover !== null });
            });
          } catch (error) {
            console.warn(`could not look for the cover of ${id}:`, error);
          }
        }
      } catch (error) {
        console.warn("could not look for the covers of older books:", error);
      }
    },

    setProgress(id, chapterId, blockId, offset, textVersion, seen = {}) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (meta && textVersion !== undefined && (textVersionOf(meta) ?? null) !== textVersion) return "text_changed";
        const book = meta && (await loadBook(meta));
        const where = meta && book && describePosition(book, meta.chapterWordCounts, chapterId, blockId, offset);
        if (!meta || !where) return null;
        const now: ReadingProgress = { chapterId, blockId, offset, updatedAt: new Date().toISOString(), ...where };
        const progress = savedOver(meta.progress, now, seen, book, meta.chapterWordCounts);
        await writeMeta({ ...meta, progress });
        return progress;
      });
    },

    setReadingStatus(id, status) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta) return null;
        await writeMeta({ ...meta, readingStatus: status });
        return status;
      });
    },

    async translationModel(id) {
      return (await readMeta(id))?.translationModel ?? null;
    },

    setTranslationModel(id, model) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta) return false;
        const { translationModel: _before, ...rest } = meta;
        await writeMeta({ ...rest, ...(model !== null && { translationModel: model }) });
        return true;
      });
    },

    update(id, patch) {
      return serialized(id, async () => {
        const meta = await readMeta(id);
        if (!meta) return false;
        await writeMeta({
          ...meta,
          title: patch.title ?? meta.title,
          author: patch.author === undefined ? meta.author : patch.author,
        });
        return true;
      });
    },

    remove(id) {
      return serialized(id, async () => {
        if (!(await exists(id))) return false;
        for (const key of sourcePages.keys()) if (key.startsWith(`${id}/`)) sourcePages.delete(key);
        // meta.json first: the book leaves the library in one step, and the rest of its files go after it.
        await changeMeta(id, null, () => store.remove([keyOf(id, "meta.json")]));
        stopReview(id);
        forgetParsed(id);
        loadingBooks.delete(id);
        // After meta.json, so a pin made meanwhile either saw the book gone or is cleared here.
        await forgetPin(id).catch((error: unknown) => console.warn(`could not clear away the pin of removed book ${id}:`, error));
        try {
          await store.removeAll(folderOf(id));
        } catch (error) {
          // The book is gone already; what is left of its files is cleared at the next start.
          console.warn(`could not clear away all the files of removed book ${id}:`, error);
        }
        return true;
      });
    },

    async notes(id) {
      if (!(await settledMeta(id))) return null;
      return ((await readJson(keyOf(id, "notes.json"))) as Note[] | null) ?? [];
    },

    changeNotes(id, change) {
      // In the book's queue: two devices changing notes at once each keep their change.
      return serialized(id, async () => {
        // Checked in the queue, so a note saved as the book is removed cannot outlive it.
        if (!(await exists(id))) return false;
        const key = keyOf(id, "notes.json");
        const notes = applyNoteChange(((await readJson(key)) as Note[] | null) ?? [], change);
        if (notes.length === 0) await store.remove([key]);
        else await store.write(key, JSON.stringify(notes));
        return true;
      });
    },

    pins: shownPins,

    async pin(id, sharedIds) {
      const at = new Date().toISOString();
      return (await changePin(id, at, sharedIds)) ? at : null;
    },

    unpin: (id, sharedIds) => changePin(id, null, sharedIds),

    words: words.read,
    changeWords: words.change,
    connections: connections.read,
    changeConnections: connections.change,
    reading: reading.read,
    changeReading: reading.change,

    usage,

    async readCache(id, key) {
      if (!CACHE_KEY.test(key)) return null;
      try {
        return await readJson(keyOf(id, `cache/${key}.json`));
      } catch (error) {
        // A damaged cache entry is just a miss; the next answer overwrites it.
        console.warn(`ignoring unreadable cache entry for ${id}:`, error);
        return null;
      }
    },

    async writeCache(id, key, value) {
      if (!CACHE_KEY.test(key)) return;
      try {
        await serialized(id, async () => {
          // If the book was removed while the answer was generating, its answer must not bring part of it back.
          if (await exists(id)) await store.write(keyOf(id, `cache/${key}.json`), JSON.stringify(value));
        });
      } catch (error) {
        // A cache that cannot be written only costs a regeneration next time.
        console.warn(`could not cache answer for ${id}:`, error);
      }
    },

    async readTranslation(id, lang, chapterId) {
      try {
        return await readJson(translationOf(id, lang, chapterId));
      } catch (error) {
        // A damaged translation is just a miss: the chapter is translated again, and written over it.
        console.warn(`ignoring unreadable translation of ${id}:`, error);
        return null;
      }
    },

    async readStyle(id, lang) {
      try {
        return await readJson(styleOf(id, lang));
      } catch (error) {
        // Damaged notes are just a miss: they are made again, and written over.
        console.warn(`ignoring unreadable translator's notes of ${id}:`, error);
        return null;
      }
    },

    async writeStyle(id, lang, value) {
      try {
        await serialized(id, async () => {
          // If the book was removed while its notes were being made, they must not bring part of it back.
          if (await exists(id)) await store.write(styleOf(id, lang), JSON.stringify(value));
        });
      } catch (error) {
        console.warn(`could not keep the translator's notes of ${id}:`, error);
      }
    },

    async readVoice(id, key) {
      try {
        return await store.read(voiceOf(id, key));
      } catch (error) {
        // A clip that cannot be read is just a miss: it is made again, and written over.
        console.warn(`ignoring unreadable read-aloud clip of ${id}:`, error);
        return null;
      }
    },

    async writeVoice(id, key, clip) {
      try {
        await serialized(id, async () => {
          // If the book was removed while its sentence was being read, the clip must not bring part of it back.
          if (!(await exists(id))) return;
          // Clips count as the book's space: when the books are full, the sentence is read without being kept.
          await assertRoom(clip.byteLength);
          await store.write(voiceOf(id, key), clip);
        });
      } catch (error) {
        if (!(error instanceof StorageFullError)) console.warn(`could not keep a read-aloud clip of ${id}:`, error);
      }
    },

    async textVersion(id) {
      const meta = await readMeta(id);
      return (meta && textVersionOf(meta)) ?? null;
    },

    async writeTranslation(id, lang, chapterId, value, textVersion) {
      try {
        return await serialized(id, async () => {
          // If the book was removed while its chapter was translating, the translation must not bring part of it back.
          if (!(await exists(id))) return;
          // Asked in the same turn as the write, so no reading of the PDF can come between.
          const meta = await readMeta(id);
          if (meta && textVersion !== undefined && (textVersionOf(meta) ?? null) !== textVersion) return "text_changed";
          const key = translationOf(id, lang, chapterId);
          const json = JSON.stringify(value);
          // Translations count as the book's space, like its clips: a reader a book is shared with must not take its
          // owner past their limit. Each batch rewrites the chapter's file a little longer, so only what it adds counts.
          if (limit !== null) await assertRoom(Buffer.byteLength(json) - ((await store.size(key)) ?? 0));
          await store.write(key, json);
        });
      } catch (error) {
        // When the books are full the reader still gets the translation; it is made again next time.
        if (!(error instanceof StorageFullError)) console.warn(`could not keep the translation of ${id}:`, error);
      }
    },

    async close() {
      closed = true;
      for (const id of watchers.keys()) stopReview(id);
      // With a shared limit, adds wait in a queue of their own before they reach their book's: drained first, so an
      // add under way has finished (or refused) and whatever it queued on its book is among the tails awaited next.
      if (shared) await shared.adding(async () => {});
      await Promise.all(tails.values());
    },
  };
}
