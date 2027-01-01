import type { BookPlaces, ShelfPlaces } from "../shared/search.ts";
import type { BookReview, ReviewChoice, ReviewSettingsPatch, ReviewSettingsView, ReviewSource, ReviewTest } from "../shared/pdf-review.ts";
import type { ConnectionChange, SavedPassages } from "../shared/connections.ts";
import type { WordChange } from "../shared/words.ts";
import type { ReadingDay, ReadingRecord, ReadingState } from "../shared/readingDays.ts";
import type { NoteChange } from "../shared/notes.ts";
import type { ExplainBackRequest } from "../shared/explain-back.ts";
import type { Heard, HearLang, HearOffer } from "../shared/hear.ts";
import type { CollectionsSource, SourceEntry, SourcePage, SourceShelf } from "../shared/collections.ts";
import { MAX_ASK_NEXT } from "../shared/types.ts";
import type {
  AdminTranslationSettings,
  AdminProfile,
  AdminShare,
  AiProviderId,
  AiRequest,
  AiStatus,
  ApiServicePatch,
  ApiError,
  AskRequest,
  AskSource,
  AskAnswerer,
  AskTurn,
  BookDetail,
  BookShare,
  Friend,
  BookSummary,
  BookUpdate,
  Chapter,
  ChapterAid,
  ChapterAidRequest,
  ChapterTranslation,
  HandoffSettings,
  Connection,
  KeptWord,
  LangCode,
  NewProfile,
  Note,
  NewApiService,
  OpenRouterAdminView,
  OpenRouterModel,
  OpenRouterPatch,
  OpenRouterTest,
  ProfileUpdate,
  PublicProfile,
  QuickTranslation,
  QuizQuestion,
  PlaceSeen,
  ReadingProgress,
  ReadingStatus,
  ResumeContextResponse,
  Session,
  SessionInfo,
  SharingOverview,
  SpeedCheckRequest,
  StorageView,
  TranslationSettings,
  TranslatorPick,
  TranslationTest,
} from "../shared/types.ts";
import { readyCovers } from "./library/readyCovers.ts";
import { currentReader, progressFiler, readShelf } from "./library/shelfCache.ts";
import { heard } from "./offline/heard.ts";
import { bookStore, COVER_AT_HEADER, coverPath, markStoredCopy, READER_HEADER } from "./offline/bookStore.ts";
import type { Put } from "./offline/bookStore.ts";
import { orKept } from "./offline/weakLine.ts";

export class ApiFailure extends Error {
  readonly code: string;
  readonly status: number;

  constructor(code: string, message: string, status: number) {
    super(message);
    this.name = "ApiFailure";
    this.code = code;
    this.status = status;
  }
}

export const NOT_REACHABLE = "DeepRead is not answering. Check your connection, then try again in a minute.";
export const OFFLINE = "You are offline. This needs a connection.";

/** What to say when a request never reached DeepRead: the device's own lack of a network, when it knows of it. */
const noAnswer = (): ApiFailure => new ApiFailure("unreachable", globalThis.navigator?.onLine === false ? OFFLINE : NOT_REACHABLE, 0);

// The answers of a proxy with no DeepRead behind it, Cloudflare's own (520 to 530) among them; public/sw.js has the same.
const noServer = (status: number): boolean => [502, 503, 504].includes(status) || (status >= 520 && status <= 530);

/** No DeepRead answered: no network, or a proxy saying so with a page of its own. Only then is a kept copy used. */
export const unreachable = (error: unknown): boolean =>
  error instanceof ApiFailure && (error.status === 0 || (noServer(error.status) && error.message === NOT_REACHABLE));

async function failure(res: Response): Promise<ApiFailure> {
  const body = (await res.json().catch(() => null)) as Partial<ApiError> | null;
  // No JSON sentence means no DeepRead answered: a proxy or a stopped server replied with a page of its own.
  return new ApiFailure(body?.error ?? "unknown", body?.message ?? NOT_REACHABLE, res.status);
}

/** `fetch`, except that a request which never reached DeepRead fails with a sentence, not the browser's "Failed to fetch". */
async function connect(path: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(path, init);
  } catch (error) {
    // A request the caller cancelled is not a failure to report.
    if (init?.signal?.aborted) throw error;
    throw noAnswer();
  }
}

/** Fired on window when DeepRead answers that nobody is signed in (the session ended): App shows the profiles. */
export const SIGNED_OUT_EVENT = "deepread:signed-out";

/** Fired on window for each request refused because someone else is signed in by now; `detail.message` says it to the reader. */
export const READER_CHANGED_EVENT = "deepread:reader-changed";

/** What an upload reports while it runs: the bytes the browser has sent of the whole request. */
export interface UploadWatch {
  onSent?: (sent: number, total: number) => void;
  signal?: AbortSignal;
  /** Who the file is meant for (readerKey): the server refuses it when someone else is signed in by now. */
  reader?: string;
}

/**
 * `connect` for a body worth watching: XMLHttpRequest reports the bytes it has sent, which fetch cannot. The answer comes
 * back as a Response, so it is read the same way as any other. An abort rejects with the same AbortError fetch gives.
 */
function connectWatched(path: string, body: FormData, { onSent, signal, reader }: UploadWatch): Promise<Response> {
  return new Promise((resolve, reject) => {
    const aborted = () => new DOMException("The upload was cancelled.", "AbortError");
    if (signal?.aborted) return reject(aborted());
    const xhr = new XMLHttpRequest();
    xhr.open("POST", path);
    if (reader) xhr.setRequestHeader("x-deepread-reader", reader);
    xhr.responseType = "blob";
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) onSent?.(event.loaded, event.total);
    };
    // The last progress event can come before the whole body has gone, so the end of the upload is told on its own.
    xhr.upload.onload = (event) => onSent?.(event.total || event.loaded, event.total || event.loaded);
    xhr.onload = () => resolve(new Response(xhr.status === 204 ? null : (xhr.response as Blob), { status: xhr.status }));
    xhr.onerror = () => reject(noAnswer());
    xhr.onabort = () => reject(aborted());
    signal?.addEventListener("abort", () => xhr.abort(), { once: true });
    xhr.send(body);
  });
}

/** The response, when DeepRead answered with success; anything else throws an ApiFailure. */
async function accepted(res: Response): Promise<Response> {
  if (!res.ok) {
    const error = await failure(res);
    if (error.code === "sign_in_required") {
      await sessionChanging();
      window.dispatchEvent(new Event(SIGNED_OUT_EVENT));
    }
    if (error.code === "reader_changed") window.dispatchEvent(new CustomEvent(READER_CHANGED_EVENT, { detail: { message: error.message } }));
    throw error;
  }
  return res;
}

/** How often the shelf asks whether a long read has ended, and how many unanswered asks in a row it sits through. */
const UPLOAD_ASK_MS = 3_000;
const UPLOAD_MISSES = 40;

/** A pause that a cancelled upload cuts short, with the AbortError fetch gives. */
const pause = (ms: number, signal?: AbortSignal): Promise<void> =>
  new Promise((resolve, reject) => {
    const abort = (): void => {
      clearTimeout(timer);
      reject(new DOMException("The upload was cancelled.", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      resolve();
    }, ms);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });

/**
 * The answer about an upload, once there is one. A large book is read for longer than a proxy waits, so DeepRead answers
 * 202 with an id and the answer is asked for. An ask that DeepRead did not answer is asked again: a sleeping laptop or a
 * proxy's own error page says nothing about the book.
 */
async function uploadAnswer(res: Response, signal?: AbortSignal): Promise<Response> {
  if (res.status !== 202) return res;
  const { uploadId } = (await res.json()) as { uploadId: string };
  let missed = 0;
  for (;;) {
    await pause(UPLOAD_ASK_MS, signal);
    try {
      const next = await accept(`/api/books/uploads/${uploadId}`, { signal });
      if (next.status !== 202) return next;
      missed = 0;
    } catch (error) {
      if (!(error instanceof ApiFailure) || (error.message !== NOT_REACHABLE && error.message !== OFFLINE) || ++missed >= UPLOAD_MISSES) throw error;
    }
  }
}

/** The response of a request DeepRead answered with success; anything else throws an ApiFailure. */
async function accept(path: string, init?: RequestInit): Promise<Response> {
  return accepted(await connect(path, init));
}

/** The JSON of an answer. One cut off on its way, or a page from someone else's network, is no answer from DeepRead. */
async function readJson<T>(res: Response, signal?: AbortSignal | null): Promise<T> {
  let value: T;
  try {
    value = (await res.json()) as T;
  } catch (error) {
    if (signal?.aborted) throw error;
    throw noAnswer();
  }
  heard();
  return value;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await accept(path, init);
  if (res.status === 204) return undefined as T;
  return readJson<T>(res, init?.signal);
}

const json = (method: string, body: unknown, headers: Record<string, string> = {}): RequestInit => ({
  method,
  headers: { "content-type": "application/json", ...headers },
  body: JSON.stringify(body),
});

/** Names who a request is for: the server refuses it when someone else is signed in by now. */
const meantFor = (reader: string): Record<string, string> => ({ [READER_HEADER]: reader });

/**
 * A request that changes something for the reader this page is open for, and names them. Another tab may have signed
 * someone else in since, and the server must not change that reader's books instead. Names nobody until the session has
 * said who reads.
 */
const mine = (init: RequestInit): RequestInit => {
  const reader = currentReader();
  return reader ? { ...init, headers: { ...(init.headers as Record<string, string> | undefined), ...meantFor(reader) } } : init;
};

/** A book from Collections for `reader`: the server refuses it, as it does an upload, when someone else is signed in by now. */
const addFor = (reader: string): RequestInit => ({ method: "POST", headers: { "x-deepread-reader": reader } });

// Only wait for saves that can affect this read: all books for the shelf, this book for its detail. Keep every pending
// save, since requests can finish out of order. An unrelated book should open without waiting for the one just left.
const saving = new Map<string, Set<Promise<void>>>();
const SAVE_WAIT_MS = 2000;

async function afterSaving(bookId?: string): Promise<void> {
  const pending = bookId === undefined ? [...saving.values()].flatMap((saves) => [...saves]) : [...(saving.get(bookId) ?? [])];
  if (!pending.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.all(pending), new Promise((resolve) => (timer = setTimeout(resolve, SAVE_WAIT_MS)))]);
  clearTimeout(timer);
}

// Whose answer each shelf and book is, as the server said when it sent it.
const answeredFor = new WeakMap<object, string>();

/** Whether the server sent this shelf or book for someone other than the reader of this tab: another tab signed them in. */
export function ofAnotherReader(value: object): boolean {
  const reader = answeredFor.get(value);
  return reader !== undefined && reader !== currentReader();
}

function bookDetail(id: string): Promise<BookDetail> {
  const path = `/api/books/${id}`;
  const answer = afterSaving(id).then(() =>
    keptBook<BookDetail>(path, undefined, (book, reader) => {
      if (book.hasCover) void keepCover(book);
      void listOnShelf(id, reader);
    }),
  );
  return orKept(answer, copyAt(path));
}

// Asked as the app starts. A first visit's shelf can answer before it, so storing waits to hear who is signed in.
let sessionAsked: Promise<unknown> = Promise.resolve();

// Figures and covers are fetched by <img>, which this module never sees, so they are fetched again to be kept.

/** A figure is named after its content, so one kept already is the right one. */
async function keepFigure(path: string, reader: string): Promise<void> {
  if (await bookStore.read(reader, path)) return;
  try {
    await bookStore.keep(path, await fetch(path), false);
  } catch {
    // Offline by now: the picture is missing when the book is next read offline.
  }
}

/** The picture at a cover's address can be replaced, so the server is asked. Resolves with whether it answered. */
async function keepCover(book: Pick<BookSummary, "id" | "coverAt">): Promise<boolean> {
  try {
    const path = coverPath(book.id);
    const answer = await fetch(path, { cache: "no-cache" });
    // The copy kept here, which the service worker gives when DeepRead is out of reach: it can be of the cover before.
    if (answer.headers.has(COVER_AT_HEADER)) return false;
    const headers = new Headers(answer.headers);
    headers.set(COVER_AT_HEADER, book.coverAt ?? "");
    await bookStore.keep(path, new Response(answer.body, { status: answer.status, headers }), false);
    return !noServer(answer.status);
  } catch {
    // Offline by now: the shelf shows the cover it makes itself.
    return false;
  }
}

// The sign-in the shelf's covers are being kept for, while they are: the shelf can load again meanwhile.
let keepingCovers: string | null = null;

/** The shelf's covers, so it looks the same offline. One at a time, behind the pictures on the page. */
async function keepCovers(books: BookSummary[], reader: string): Promise<void> {
  const turn = sessionTurn();
  if (keepingCovers === turn) return;
  keepingCovers = turn;
  try {
    for (const book of await bookStore.missingCovers(reader, books)) {
      if (turn !== sessionTurn() || !(await keepCover(book))) return;
    }
  } finally {
    if (keepingCovers === turn) keepingCovers = null;
  }
}

/** What is kept here of an answer to `reader`, marked as the copy it is. */
async function keptCopy<T>(path: string, reader: string): Promise<T | undefined> {
  const saved = await bookStore.read(reader, path);
  const value = saved && ((await saved.json()) as T);
  // An empty kept shelf has nothing to read, and "No books yet" would be a guess: the failure is told instead.
  if (!value || (path === "/api/books" && Array.isArray(value) && value.length === 0)) return undefined;
  if (typeof value === "object") markStoredCopy(value);
  return value;
}

/** For `orKept`: the copy of whoever asks now, unless the reader has changed by the time it is wanted. */
function copyAt<T>(path: string): () => Promise<T | undefined> {
  const asked = currentReader();
  const turn = sessionTurn();
  return async () => {
    const reader = asked ?? (await bookStore.owner());
    const copy = reader ? await keptCopy<T>(path, reader) : undefined;
    return turn === sessionTurn() ? copy : undefined;
  };
}

/**
 * A request about the reader's books that is also kept on this device (offline/bookStore.ts): the server is always asked
 * first, and the kept copy answers only when no DeepRead does. `kept` runs once an answer has been stored. An answer that
 * is not `whole` is not kept, and leaves the one that is here.
 */
async function keptBook<T>(path: string, init?: RequestInit, kept?: (value: T, reader: string) => void, whole: (value: T) => boolean = () => true): Promise<T> {
  // Who asked: an answer that comes after a switch of reader is not read back for the new one.
  const asked = currentReader();
  const turn = sessionTurn();
  try {
    const res = await accept(path, init);
    const reader = res.headers?.get(READER_HEADER);
    const copy = reader ? res.clone() : null;
    const value = await readJson<T>(res, init?.signal);
    if (reader && typeof value === "object" && value !== null) answeredFor.set(value, reader);
    if (reader && copy && whole(value)) {
      void sessionAsked
        .catch(() => {})
        // Asked before a sign-in or sign-out: it says nothing about who reads now.
        .then(() => turn === sessionTurn() && bookStore.keep(path, copy, true))
        .then((done) => done && kept?.(value, reader));
    }
    return value;
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    const reader = asked ?? (await bookStore.owner());
    const value = reader && unreachable(error) ? await keptCopy<T>(path, reader) : undefined;
    if (value) return value;
    const bookId = /^\/api\/books\/([^/]+)/.exec(path)?.[1];
    if (reader && bookId && error instanceof ApiFailure && error.code === "book_not_found") await bookStore.forgetBook(reader, bookId);
    throw error;
  }
}

/** A book added since the shelf was last asked for is not on the kept one, so offline it could not be found: ask again. */
async function listOnShelf(id: string, reader: string): Promise<void> {
  try {
    const kept = await bookStore.read(reader, "/api/books");
    if (!kept || !((await kept.json()) as BookSummary[]).some((book) => book.id === id)) await shelfList();
  } catch {
    // Offline by now: the shelf is kept the next time it is shown.
  }
}

/** The shelf, dropping the kept copies of books that are no longer on it and bringing the others' places up to date. */
const shelfList = (): Promise<BookSummary[]> => {
  const path = "/api/books";
  const copy = copyAt<BookSummary[]>(path);
  // Nothing is on the page yet: the covers of the shelf as it was last time are made ready meanwhile.
  if (!readShelf(currentReader() ?? "").books) void copy().then((books) => books && readyCovers(books)).catch(() => {});
  const answer = keptBook<BookSummary[]>(path, undefined, (books, reader) => {
    void bookStore
      .keepOnly(reader, books.map((book) => book.id))
      .then(() => bookStore.freshenPlaces(reader, books))
      .then(() => keepCovers(books, reader));
  });
  return orKept(answer, copy);
};

const chapterPath = (bookId: string, chapterId: string): string => `/api/books/${bookId}/chapters/${chapterId}`;
const translationPath = (bookId: string, chapterId: string): string => `/api/books/${bookId}/chapters/${encodeURIComponent(chapterId)}/translation`;
const figurePath = (bookId: string, src: string): string => `/api/books/${encodeURIComponent(bookId)}/${src}`;

/**
 * One thing of a book that is brought whole to this device: asked for in `reader`'s name, and stored at `at` before this
 * resolves. `bytes` is null when the server had nothing to give.
 */
async function bring(reader: string, path: string, signal: AbortSignal, at = path): Promise<{ put: Put; bytes: ArrayBuffer | null }> {
  const res = await accept(path, { signal, headers: meantFor(reader), priority: "low" });
  if (res.status === 204) return { put: "kept", bytes: null };
  const from = res.headers.get(READER_HEADER);
  // Another network's own page in place of the answer.
  if (!from) throw noAnswer();
  let bytes: ArrayBuffer;
  try {
    bytes = await res.arrayBuffer();
    if (!path.includes("/figures/")) JSON.parse(new TextDecoder().decode(bytes));
  } catch (error) {
    if (signal.aborted) throw error;
    // Cut off on its way: half a chapter is not kept.
    throw noAnswer();
  }
  const headers = { [READER_HEADER]: from, "content-type": res.headers.get("content-type") ?? "application/json" };
  return { put: await bookStore.put(at, new Response(bytes, { headers })), bytes };
}

async function bringJson<T>(reader: string, path: string, signal: AbortSignal, at?: string): Promise<{ put: Put; value: T | null }> {
  const { put, bytes } = await bring(reader, path, signal, at);
  return { put, value: bytes && (JSON.parse(new TextDecoder().decode(bytes)) as T) };
}

// Moves on with every sign-in, sign-out and switch, in any tab: an answer to a question asked before one is out of date.
const TURN_KEY = "deepread.sessionTurn";
let turns = 0;

function sessionTurn(): string {
  try {
    return `${turns}:${localStorage.getItem(TURN_KEY) ?? ""}`;
  } catch {
    return String(turns);
  }
}

function nextTurn(): void {
  turns += 1;
  try {
    localStorage.setItem(TURN_KEY, `${Date.now()}.${Math.random()}`);
  } catch {
    // Storage refused: other tabs are not told, this one still knows.
  }
}

/**
 * Signs in, out or as someone. The books go before (whether or not the server can be told, they must not stay) and once
 * more after, as an answer about the last reader may have come meanwhile. After a failure the server is asked who is
 * signed in: a wrong code changes nothing, but a lost answer may have, and only the server knows.
 */
async function sessionChange<T>(path: string, init: RequestInit): Promise<T> {
  await sessionChanging();
  try {
    const answer = await request<T>(path, init);
    await sessionChanging();
    return answer;
  } catch (error) {
    api.session().catch(() => {});
    throw error;
  }
}

async function signedInBy(path: string, init: RequestInit): Promise<Session> {
  const session = await sessionChange<Session>(path, init);
  await bookStore.remember({ mode: "profiles", session });
  return session;
}

/**
 * Asks who is signed in, and again when that changed before the answer came: a late one must not bring a reader back.
 * `wentOn`: whether the page has started with the copy kept here meanwhile.
 */
async function askSession(wentOn = () => false): Promise<SessionInfo> {
  for (;;) {
    const turn = sessionTurn();
    let info: SessionInfo;
    try {
      info = await request<SessionInfo>("/api/session");
      if (turn === sessionTurn()) await bookStore.remember(info, wentOn());
    } catch (error) {
      const kept = unreachable(error) ? await bookStore.session() : null;
      if (!kept) throw error;
      info = kept;
    }
    if (turn === sessionTurn()) return info;
  }
}

// A book's details asked for as the reader opens it from the library, before the reader page has drawn: the page takes
// this answer instead of asking again. Taken once, by the same reader, within EARLY_MS. Anything this browser changes in
// the book drops it, so the page never gets details older than what its own request would have brought.
const early = new Map<string, { reader: string | null; at: number; detail: Promise<BookDetail> }>();
const EARLY_MS = 5000;

function changing(id: string): void {
  early.delete(id);
}

// The shelf asked for as the app starts, beside the session question rather than after it: the server answers for the
// browser's cookie, so the list needs nothing from that answer. The library's first list takes it, once. Signing in,
// out or as someone else drops it, as it is then another reader's; a failure is asked again, never reported from here.
let startupList: Promise<BookSummary[]> | null = null;

/** The books kept for offline reading go too: whoever is next must not find them. */
function sessionChanging(): Promise<void> {
  startupList = null;
  nextTurn();
  return bookStore.wipe();
}

export const api = {
  /** Asks for the shelf now, as the app starts on the library: its first `listBooks` takes the answer. */
  prefetchBooks: (): void => {
    startupList = shelfList();
    startupList.catch(() => {});
  },
  listBooks: async () => {
    const asked = startupList;
    startupList = null;
    if (asked) {
      try {
        return await asked;
      } catch {
        // Asked again below, for the reader signed in now.
      }
    }
    await afterSaving();
    return shelfList();
  },
  getBook: (id: string): Promise<BookDetail> => {
    const asked = early.get(id);
    early.delete(id);
    if (asked && asked.reader === currentReader() && Date.now() - asked.at < EARLY_MS) return asked.detail;
    return bookDetail(id);
  },
  /** Asks for the book's details now, for the reader page that is about to open it (`getBook` takes the answer). */
  prefetchBook: (id: string): void => {
    const detail = bookDetail(id);
    // Nobody may take it: a failure is the page's to report when it asks again.
    detail.catch(() => {});
    early.set(id, { reader: currentReader(), at: Date.now(), detail });
  },
  updateBook: (id: string, update: BookUpdate) => {
    changing(id);
    return request<BookDetail>(`/api/books/${id}`, mine(json("PATCH", update)));
  },
  deleteBook: (id: string) => {
    changing(id);
    const reader = currentReader();
    return request<void>(`/api/books/${id}`, mine({ method: "DELETE" })).then(async () => {
      if (reader) await bookStore.forgetBook(reader, id);
    });
  },
  /** Replaces the book's cover with a picture the reader chose (see src/library/coverImage.ts); resolves with the book. */
  setCover: (id: string, picture: Blob) => {
    changing(id);
    const form = new FormData();
    form.append("file", picture, "cover.jpg");
    return request<BookDetail>(`/api/books/${id}/cover`, mine({ method: "PUT", body: form }));
  },
  /** Back to the PDF's own first page as the cover (or the made one, when that page is not a cover). */
  resetCover: async (id: string) => {
    changing(id);
    const reader = currentReader();
    const book = await request<BookDetail>(`/api/books/${id}/cover`, mine({ method: "DELETE" }));
    // The book has the version it had before the picture. A copy made for that one while the picture was on it
    // (keepCovers has a whole shelf to go through) shows the picture, and would be taken for the right one from here on.
    if (reader) await bookStore.forget(reader, coverPath(id));
    return book;
  },
  /** Has the book's own PDF read again. What the reader kept in it moves with the words. It can take minutes. */
  readBookAgain: async (id: string) => {
    changing(id);
    const answer = await uploadAnswer(await accept(`/api/books/${id}/read-again`, mine({ method: "POST" })));
    changing(id);
    return readJson<BookDetail>(answer);
  },
  /** Pins the book to the top of the reader's shelf. Resolves with the time the server pinned it. */
  pinBook: async (id: string) => {
    changing(id);
    return (await request<{ pinnedAt: string }>(`/api/books/${id}/pin`, mine({ method: "PUT" }))).pinnedAt;
  },
  unpinBook: (id: string) => {
    changing(id);
    return request<void>(`/api/books/${id}/pin`, mine({ method: "DELETE" }));
  },
  setReadingStatus: async (id: string, status: ReadingStatus): Promise<ReadingStatus> => {
    changing(id);
    return (await request<{ readingStatus: ReadingStatus }>(`/api/books/${id}/reading-status`, mine(json("PUT", { status })))).readingStatus;
  },
  getChapter: (bookId: string, chapterId: string, signal?: AbortSignal) => {
    const path = chapterPath(bookId, chapterId);
    const answer = keptBook<Chapter>(path, { signal }, (chapter, reader) => {
      for (const { image } of chapter.blocks) if (image) void keepFigure(figurePath(bookId, image.src), reader);
    });
    return orKept(answer, copyAt(path));
  },
  /**
   * The parts of a book that is kept whole on this device (src/offline/keepBooks.ts), each stored before it resolves. They
   * reject as any request does, and say when there was no room.
   */
  bringBook: async (reader: string, id: string, signal: AbortSignal): Promise<{ put: Put; value: BookDetail | null }> => {
    const brought = await bringJson<BookDetail>(reader, `/api/books/${id}`, signal);
    if (brought.put === "kept" && brought.value && (await bookStore.missingCovers(reader, [brought.value])).length > 0) await keepCover(brought.value);
    return brought;
  },
  bringChapter: (reader: string, bookId: string, chapterId: string, signal: AbortSignal) => bringJson<Chapter>(reader, chapterPath(bookId, chapterId), signal),
  /** A figure is named after its content, so one that is here already is not asked for. One the book has lost is left out. */
  bringFigure: async (reader: string, bookId: string, src: string, signal: AbortSignal): Promise<Put> => {
    const path = figurePath(bookId, src);
    if (await bookStore.read(reader, path)) return "kept";
    try {
      return (await bring(reader, path, signal)).put;
    } catch (error) {
      if (error instanceof ApiFailure && error.code === "figure_not_found") return "kept";
      throw error;
    }
  },
  /** The chapter's translation when the server has it already: it makes none for this. One that is out of date here goes. */
  bringTranslation: async (reader: string, bookId: string, chapterId: string, lang: LangCode, signal: AbortSignal): Promise<Put> => {
    const path = translationPath(bookId, chapterId);
    const at = `${path}?lang=${lang}`;
    const { put, value } = await bringJson<ChapterTranslation>(reader, `${path}/kept?lang=${lang}`, signal, at);
    if (!value) await bookStore.forget(reader, at);
    return put;
  },
  /** Every place in one book that holds the words. */
  searchBook: (bookId: string, query: string, signal?: AbortSignal) =>
    request<BookPlaces>(`/api/search/books/${bookId}?${new URLSearchParams({ q: query })}`, { signal }),
  /** Which of the reader's books hold the words: one part of the shelf, the one after the book `after`. */
  searchShelf: (query: string, after: string | null, signal?: AbortSignal, lines = 0) =>
    request<ShelfPlaces>(`/api/search/books?${new URLSearchParams({ q: query, ...(after ? { after } : {}), ...(lines ? { lines: String(lines) } : {}) })}`, { signal }),
  getResumeContext: (bookId: string, progress: ReadingProgress, signal?: AbortSignal) => {
    const query = new URLSearchParams({ chapterId: progress.chapterId, blockId: progress.blockId, offset: String(progress.offset ?? 0) });
    return request<ResumeContextResponse>(`/api/books/${bookId}/resume?${query}`, { signal });
  },
  uploadBook: async (file: File, watch: UploadWatch = {}): Promise<{ book: BookDetail; alreadyHad: boolean }> => {
    const form = new FormData();
    form.append("file", file);
    const first = await accepted(await connectWatched("/api/books", form, watch));
    const res = await uploadAnswer(first, watch.signal);
    // 201 is a new book; 200 means this exact file is already in the library and nothing was added.
    return { book: (await res.json()) as BookDetail, alreadyHad: res.status === 200 };
  },
  /**
   * The server fetches the book from its source and adds it as an upload: same answers, the 202 included. `reader`: who
   * it is meant for, as in UploadWatch.
   */
  addClassic: async (classicId: string, reader: string): Promise<{ book: BookDetail; alreadyHad: boolean }> => {
    const res = await uploadAnswer(await accept(`/api/books/catalog/${classicId}`, addFor(reader)));
    return { book: (await res.json()) as BookDetail, alreadyHad: res.status === 200 };
  },
  /** The Collections sources the server offers, with how big each is and whether adding works. */
  collectionsSources: (signal?: AbortSignal) => request<CollectionsSource[]>("/api/collections", { signal }),
  /** One search page of one source; `cursor` came from the page before it and is sent back as it came. */
  collectionsSearch: (source: string, query: string, cursor?: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ q: query, ...(cursor ? { cursor } : {}) });
    return request<SourcePage>(`/api/collections/${encodeURIComponent(source)}/search?${params}`, { signal });
  },
  /** One page of one shelf of a source ("new" is its newest arrivals). */
  collectionsBrowse: (source: string, category: string | null, cursor?: string, signal?: AbortSignal) => {
    const params = new URLSearchParams({ ...(category ? { category } : {}), ...(cursor ? { cursor } : {}) });
    return request<SourcePage>(`/api/collections/${encodeURIComponent(source)}/browse?${params}`, { signal });
  },
  /** What a source says about one of its books. */
  collectionsBook: (source: string, id: string) => request<SourceEntry>(`/api/collections/${encodeURIComponent(source)}/book/${encodeURIComponent(id)}`),
  /** The categories a source browses by, in the order to offer them. */
  collectionsShelves: (source: string, signal?: AbortSignal) => request<SourceShelf[]>(`/api/collections/${encodeURIComponent(source)}/shelves`, { signal }),
  /** A book from any Collections source, added for `reader` as an upload is: the same answers, the 202 included. */
  addFromSource: async (source: string, sourceId: string, reader: string): Promise<{ book: BookDetail; alreadyHad: boolean }> => {
    const res = await uploadAnswer(await accept(`/api/books/from/${encodeURIComponent(source)}/${encodeURIComponent(sourceId)}`, addFor(reader)));
    return { book: (await res.json()) as BookDetail, alreadyHad: res.status === 200 };
  },
  /** `textVersion`: that of the book as this page shows it (`BookDetail.textVersion`); the server refuses a place in an older text. `seen`: what this browser knows of the place it replaces. */
  saveProgress: (bookId: string, chapterId: string, blockId: string, offset: number, textVersion?: string, seen?: PlaceSeen) => {
    changing(bookId);
    const file = progressFiler();
    const reader = currentReader();
    // `keepalive`: the save made as the page closes is still delivered.
    const done = request<ReadingProgress>(`/api/books/${bookId}/progress`, mine({ ...json("PUT", { chapterId, blockId, offset, textVersion: textVersion ?? null, seen }), keepalive: true })).then(
      (progress) => {
        file(bookId, progress);
        if (reader) void bookStore.patchProgress(reader, bookId, progress);
        return progress;
      },
    );
    let saves = saving.get(bookId);
    if (!saves) saving.set(bookId, (saves = new Set()));
    const settled = done.then(() => {}, () => {}).finally(() => {
      saves.delete(settled);
      if (!saves.size) saving.delete(bookId);
    });
    saves.add(settled);
    return done;
  },
  /** `reader`: whose notes the page holds (noteSync.ts), so nobody else's are taken for theirs, nor changed. */
  getNotes: (bookId: string, reader: string) => request<Note[]>(`/api/books/${bookId}/notes`, { headers: meantFor(reader) }),
  changeNote: (bookId: string, change: NoteChange, reader: string) =>
    change.kind === "put"
      ? request<void>(`/api/books/${bookId}/notes/${encodeURIComponent(change.note.id)}`, json("PUT", { note: change.note, before: change.before }, meantFor(reader)))
      : request<void>(`/api/books/${bookId}/notes/${encodeURIComponent(change.id)}`, { method: "DELETE", headers: meantFor(reader) }),
  storage: () => request<StorageView>("/api/storage"),
  /** The words the reader kept; the copy on this device answers when DeepRead cannot be reached. */
  getWords: (reader: string) => keptBook<KeptWord[]>("/api/words", { headers: meantFor(reader) }),
  changeWord: (change: WordChange, reader: string) =>
    change.kind === "put"
      ? request<void>(`/api/words/${encodeURIComponent(change.word.id)}`, json("PUT", change.word, meantFor(reader)))
      : request<void>(`/api/words/${encodeURIComponent(change.id)}`, { method: "DELETE", headers: meantFor(reader) }),
  /** The passages the reader connected; as with the words, a copy is kept on this device. */
  getConnections: (reader: string) => keptBook<Connection[]>("/api/connections", { headers: meantFor(reader) }),
  changeConnection: (change: ConnectionChange, reader: string) =>
    change.kind === "put"
      ? request<void>(`/api/connections/${encodeURIComponent(change.connection.id)}`, json("PUT", change.connection, meantFor(reader)))
      : request<void>(`/api/connections/${encodeURIComponent(change.id)}`, { method: "DELETE", headers: meantFor(reader) }),
  /** How long the reader read on each day; as with the words, a copy is kept on this device. */
  getReading: (reader: string) => keptBook<ReadingRecord>("/api/reading", { headers: meantFor(reader) }),
  /** This device's totals. `keepalive`: they are sent as the reader leaves the page. */
  sendReadingDays: (clears: number, days: readonly ReadingDay[], reader: string) =>
    request<ReadingState>("/api/reading/days", { ...json("PUT", { clears, days }, meantFor(reader)), keepalive: true }),
  countReading: (on: boolean, reader: string) => request<ReadingRecord>("/api/reading/on", json("PUT", { on }, meantFor(reader))),
  clearReading: (reader: string) => request<ReadingRecord>("/api/reading", { method: "DELETE", headers: meantFor(reader) }),
  /** What the reader saved in their books: one part of the shelf, the one after the book `after`. */
  savedPassages: (after: string | null, signal?: AbortSignal) =>
    request<SavedPassages>(`/api/connections/passages${after === null ? "" : `?${new URLSearchParams({ after })}`}`, { signal }),
  /** The languages this server understands when a reader speaks instead of typing: none when it cannot listen. */
  hearOffer: () => request<HearOffer>("/api/hear"),
  /** One phrase of the reader's voice, as shared/hear.ts says to send it, turned into words. Empty when nothing was understood. */
  hear: (lang: HearLang, sound: Uint8Array<ArrayBuffer>, signal?: AbortSignal) =>
    request<Heard>(`/api/hear?${new URLSearchParams({ lang })}`, { method: "POST", headers: { "content-type": "application/octet-stream" }, body: sound, signal }),
  /** Whether this DeepRead server reads the natural voice itself (it has a voice box), so devices load nothing for it. */
  voice: () => request<{ server: boolean }>("/api/voice"),
  /** A sentence of the book read aloud by the server's natural voice: the MP3's bytes. */
  voiceClip: async (bookId: string, text: string, speed: number, signal?: AbortSignal): Promise<ArrayBuffer> =>
    (await accept(`/api/books/${bookId}/voice`, { ...json("POST", { text, speed }), signal })).arrayBuffer(),
  /**
   * The coming sentences of the book, in reading order (at most 40, each at most 1200 letters): the server makes them
   * one after another and has them ready, so `voiceClip` gets each without waiting. A new list replaces the reader's
   * earlier one, and `[]` stops it. Sentences that are not in the book are left out of `queued`. A server from before
   * this address answers 404.
   */
  voiceAhead: (bookId: string, texts: string[], speed: number, signal?: AbortSignal) =>
    request<{ queued: number }>(`/api/books/${bookId}/voice/ahead`, { ...json("POST", { texts, speed }), signal }),

  /** Who one of the reader's own books is shared with. */
  bookShares: (bookId: string) => request<BookShare[]>(`/api/books/${bookId}/shares`),
  shareBook: (bookId: string, profileId: string) => request<void>(`/api/books/${bookId}/shares/${profileId}`, mine({ method: "PUT" })),
  /** Their notes and place in it are kept, hidden, in case it is shared with them again. */
  unshareBook: (bookId: string, profileId: string) => request<void>(`/api/books/${bookId}/shares/${profileId}`, mine({ method: "DELETE" })),
  sharing: () => request<SharingOverview>("/api/shares"),
  /** The other side of a shared book, with the highlights they show `reader`. Never kept on the device: a friend may take them back. */
  getFriends: (bookId: string, reader: string) => request<Friend[]>(`/api/books/${bookId}/friends`, { cache: "no-store", headers: meantFor(reader) }),
  chooseFriend: (bookId: string, friendId: string, choice: { showing: boolean } | { looking: boolean }, reader: string, signal: AbortSignal) =>
    request<Friend>(`/api/books/${bookId}/friends/${friendId}`, { ...json("PUT", choice, meantFor(reader)), signal }),

  /** Who is signed in. With no DeepRead to ask, whoever was when it was last reached, while their sign-in lasts. */
  session: (): Promise<SessionInfo> => {
    const answer = askSession();
    sessionAsked = answer;
    return answer;
  },
  /**
   * The same, as the app starts: on a weak line it starts with the copy kept here. What DeepRead says after that
   * (`lateAnswer`) signs nobody out by itself and deletes nothing.
   */
  startSession: (): Promise<SessionInfo> => {
    let started = false;
    const turn = sessionTurn();
    const answer = orKept(askSession(() => started), async () => {
      const kept = turn === sessionTurn() ? await bookStore.session() : null;
      started = kept !== null;
      return kept;
    });
    sessionAsked = answer;
    return answer;
  },
  profiles: () => request<PublicProfile[]>("/api/profiles"),
  /** Signs in for 30 days. Rejects with code "wrong_code" (401) or "too_many_tries" (429). */
  signIn: (profileId: string, code: string) => signedInBy("/api/session", json("POST", { profileId, code })),
  signOut: () => sessionChange<void>("/api/session", { method: "DELETE" }),

  adminProfiles: () => request<AdminProfile[]>("/api/admin/profiles"),
  createProfile: (profile: NewProfile) => request<AdminProfile>("/api/admin/profiles", json("POST", profile)),
  updateProfile: (id: string, update: ProfileUpdate) => request<AdminProfile>(`/api/admin/profiles/${id}`, json("PATCH", update)),
  /** A PNG, JPEG or WebP of up to 5 MB; DeepRead keeps a square copy. */
  uploadProfilePhoto: (id: string, file: File) => {
    const form = new FormData();
    form.append("file", file);
    return request<AdminProfile>(`/api/admin/profiles/${id}/photo`, { method: "PUT", body: form });
  },
  removeProfilePhoto: (id: string) => request<AdminProfile>(`/api/admin/profiles/${id}/photo`, { method: "DELETE" }),
  /** Removes the profile and every book, note and answer it has. */
  deleteProfile: (id: string) => request<void>(`/api/admin/profiles/${id}`, { method: "DELETE" }),
  /** Signs the profile out on every device it is signed in on. Rejects with 400 for the admin's own profile. */
  signOutProfile: (id: string) => request<void>(`/api/admin/profiles/${id}/sign-out`, { method: "POST" }),
  /** The admin reads as `id` until stopImpersonating. */
  impersonate: (id: string) => signedInBy(`/api/admin/impersonate/${id}`, { method: "POST" }),
  stopImpersonating: () => signedInBy("/api/admin/impersonate", { method: "DELETE" }),
  adminShares: () => request<AdminShare[]>("/api/admin/shares"),
  adminStopShare: (share: AdminShare) =>
    request<void>(`/api/admin/shares/${share.owner.id}/${share.bookId}/${share.recipient.id}`, { method: "DELETE" }),
  translate: (text: string, lang: LangCode, signal?: AbortSignal) =>
    request<QuickTranslation>(
      `/api/translate?q=${encodeURIComponent(text)}&lang=${lang}`,
      { signal },
    ),
  /**
   * The quiet line after a chapter, sent whole rather than streamed. Anything but a line of text (a failure, a limit
   * reached, an answer of another shape) rejects, so the caller can show its own line instead.
   */
  chapterClosing: async (bookId: string, chapterId: string, lang: LangCode, signal?: AbortSignal): Promise<string> => {
    const body: ChapterAidRequest = { bookId, chapterId, kind: "closing", lang };
    const aid = await request<ChapterAid | undefined>("/api/ai/chapter", mine({ ...json("POST", body), signal }));
    if (aid?.kind !== "closing" || typeof aid.text !== "string" || !aid.text.trim()) {
      throw new ApiFailure("closing_invalid", "No closing line came this time. Try again.", 502);
    }
    return aid.text.trim();
  },
  /**
   * "Last time you read", on the text before a saved place, which the server cuts itself. Sent whole like the closing
   * line. An empty text: there is none for this place, and with `writable` one can be asked for. Rejects with a sentence to show; code "ai_limit" when the
   * reader's requests are used up for today.
   */
  reminder: async (place: Omit<Extract<ChapterAidRequest, { kind: "reminder" }>, "kind">, signal?: AbortSignal): Promise<RecapText & { writable?: true }> => {
    const body: ChapterAidRequest = { ...place, kind: "reminder" };
    const aid = await request<ChapterAid | undefined>("/api/ai/chapter", mine({ ...json("POST", body), signal }));
    if (aid?.kind !== "reminder" || typeof aid.text !== "string" || !Array.isArray(aid.sources)) {
      throw new ApiFailure("reminder_invalid", "No recap came this time. Try again.", 502);
    }
    return { text: aid.text, sources: aid.sources, ...(aid.writable && { writable: true }) };
  },
  /** Questions on a whole chapter, sent whole like the closing line and kept by the server for the next time. */
  chapterQuiz: async (bookId: string, chapterId: string, lang: LangCode, signal?: AbortSignal): Promise<QuizQuestion[]> => {
    const body: ChapterAidRequest = { bookId, chapterId, kind: "quiz", lang };
    const aid = await request<ChapterAid | undefined>("/api/ai/chapter", mine({ ...json("POST", body), signal }));
    if (aid?.kind !== "quiz" || !Array.isArray(aid.questions) || aid.questions.length === 0) {
      throw new ApiFailure("quiz_invalid", "The question did not come back. Please try again.", 502);
    }
    return aid.questions;
  },
  /**
   * The questions after a run of speed reading, on the text between two places of a chapter: the server cuts that text
   * itself. Sent whole like the closing line, and anything but a list of questions rejects with a sentence to show.
   */
  speedCheck: async (stretch: SpeedCheckRequest, signal?: AbortSignal): Promise<QuizQuestion[]> => {
    const body: ChapterAidRequest = { ...stretch, kind: "check" };
    const aid = await request<ChapterAid | undefined>("/api/ai/chapter", mine({ ...json("POST", body), signal }));
    if (aid?.kind !== "check" || !Array.isArray(aid.questions) || aid.questions.length === 0) {
      throw new ApiFailure("quiz_invalid", "The questions did not come back. Please try again.", 502);
    }
    return aid.questions;
  },
  aiStatus: () => request<AiStatus>("/api/ai/providers"),
  chooseAi: (id: AiProviderId) => request<AiStatus>("/api/ai/provider", mine(json("PUT", { id }))),
  /** Asks the admin for a helper the reader was not given. */
  requestAi: (id: AiProviderId) => request<AiStatus>("/api/ai/request", mine(json("POST", { id }))),
  /** What readers have asked the admin for, oldest first. */
  aiRequests: () => request<AiRequest[]>("/api/admin/ai-requests"),
  /**
   * Gives the reader the helper they asked for, at once. Rejects with 409 when this server does not have it. The API Model
   * is given by sharing services, so there `services` says which: at least one.
   */
  approveAiRequest: (profileId: string, helper: AiProviderId, services?: string[]) =>
    request<AdminProfile>(`/api/admin/ai-requests/${profileId}/${helper}/approve`, services ? json("POST", { services }) : { method: "POST" }),
  /** Turns the request down without giving anything. */
  declineAiRequest: (profileId: string, helper: AiProviderId) =>
    request<AdminProfile>(`/api/admin/ai-requests/${profileId}/${helper}`, { method: "DELETE" }),
  bookReview: (id: string) => request<{ review: BookReview | null }>(`/api/books/${id}/review`),
  cancelBookReview: (id: string) => {
    changing(id);
    return request<{ review: BookReview | null }>(`/api/books/${id}/review/cancel`, mine({ method: "POST" }));
  },
  /** Checks a book again whose check did not finish. Its owner only. */
  retryBookReview: (id: string) => {
    changing(id);
    return request<{ review: BookReview }>(`/api/books/${id}/review/retry`, mine({ method: "POST" }));
  },
  adminPdfReview: () => request<ReviewSettingsView>("/api/admin/pdf-review"),
  savePdfReview: (patch: ReviewSettingsPatch) => request<ReviewSettingsView>("/api/admin/pdf-review", json("PUT", patch)),
  /** Tries a model on a sample picture and, if it can read it, makes it the one that checks PDFs. */
  choosePdfReviewModel: (source: ReviewSource) => request<ReviewChoice>("/api/admin/pdf-review/source", json("PUT", source)),
  /** Tries the model in use once more. */
  testPdfReview: () => request<ReviewTest>("/api/admin/pdf-review/test", { method: "POST" }),
  /**
   * Shares one API service with one reader, which also answers their request for the API Model. `models` gives them these
   * models of it and no other, on offer or not, or with "all" every one on offer; without it, chosen models stay as they are.
   */
  shareService: (profileId: string, service: string, models?: readonly string[] | "all") =>
    request<AdminProfile>(`/api/admin/profiles/${profileId}/services/${encodeURIComponent(service)}`, models === undefined ? { method: "PUT" } : json("PUT", { models })),
  stopSharingService: (profileId: string, service: string) =>
    request<AdminProfile>(`/api/admin/profiles/${profileId}/services/${encodeURIComponent(service)}`, { method: "DELETE" }),
  adminApiModel: () => request<OpenRouterAdminView>("/api/admin/openrouter"),
  saveApiModel: (patch: OpenRouterPatch) => request<OpenRouterAdminView>("/api/admin/openrouter", json("PUT", patch)),
  addApiService: (service: NewApiService) => request<OpenRouterAdminView>("/api/admin/openrouter/services", json("POST", service)),
  changeApiService: (id: string, patch: ApiServicePatch) =>
    request<OpenRouterAdminView>(`/api/admin/openrouter/services/${encodeURIComponent(id)}`, json("PUT", patch)),
  removeApiService: (id: string) => request<OpenRouterAdminView>(`/api/admin/openrouter/services/${encodeURIComponent(id)}`, { method: "DELETE" }),
  /** Makes a model ("service:model") the one that answers unless a reader picks another. */
  setUsualModel: (id: string) => request<OpenRouterAdminView>("/api/admin/openrouter/usual", json("PUT", { id })),
  testApiModel: (id: string) => request<OpenRouterTest>("/api/admin/openrouter/test", json("POST", { id })),
  apiModelList: (service: string) => request<OpenRouterModel[]>(`/api/admin/openrouter/models?service=${encodeURIComponent(service)}`),
  /**
   * A chapter in the reader's language, paragraph by paragraph. 403 translation_off when the admin turned it off for readers.
   * A whole one is kept on this device with the chapter.
   */
  chapterTranslation: (bookId: string, chapterId: string, lang: LangCode, signal?: AbortSignal) => {
    const path = `${translationPath(bookId, chapterId)}?lang=${lang}`;
    return orKept(keptBook<ChapterTranslation>(path, { signal }, undefined, ({ complete }) => complete !== false), copyAt(path), true);
  },
  /** Which model translates this book, and the ones the admin may choose. Refused to anyone else. */
  bookTranslationModel: (bookId: string) => request<TranslatorPick>(`/api/books/${bookId}/translation-model`),
  saveBookTranslationModel: (bookId: string, model: string | null) =>
    request<TranslatorPick>(`/api/books/${bookId}/translation-model`, mine(json("PUT", { model }))),
  /** Whether this reader may show translations, and which service makes them. */
  translationSettings: (bookId: string) => request<TranslationSettings>(`/api/translation?book=${bookId}`),
  /** Whether this reader gets the button that opens a deep dive in an outside chat (Open in ChatGPT). */
  handoffSettings: () => request<HandoffSettings>("/api/handoff"),
  adminHandoff: () => request<HandoffSettings>("/api/admin/handoff"),
  saveAdminHandoff: (patch: Partial<HandoffSettings>) => request<HandoffSettings>("/api/admin/handoff", json("PUT", patch)),
  adminTranslation: () => request<AdminTranslationSettings>("/api/admin/translation"),
  saveAdminTranslation: (patch: Partial<TranslationSettings & { model: string | null }>) => request<AdminTranslationSettings>("/api/admin/translation", json("PUT", patch)),
  /** Translates one sample sentence with the chosen service, so the admin sees it work. */
  testAdminTranslation: (lang: LangCode) => request<TranslationTest>("/api/admin/translation/test", json("POST", { lang })),
};

const CUT_OFF = "The answer stopped before it was finished.";

/**
 * POST to a streaming AI route and hand over its events as they come, "done" last, each with its data as it was sent.
 * Resolves once the server says it is done; rejects if the server reports an error mid-stream, or if the stream ends
 * or breaks without that word, so a half answer never passes for a whole one.
 */
async function streamEvents(path: string, body: unknown, onEvent: (event: string, data: string) => void, signal?: AbortSignal): Promise<void> {
  const res = await accept(path, mine({ ...json("POST", body), signal }));
  if (!res.body) throw new ApiFailure("no_stream", "No answer came. Try again.", 502);

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read().catch((error: unknown) => {
      // A lost connection (the server stopped, the network dropped) reads as the browser's bare "network error".
      if (signal?.aborted) throw error;
      throw new ApiFailure("cut_off", CUT_OFF, 502);
    });
    if (done) throw new ApiFailure("cut_off", CUT_OFF, 502);
    buffer += value.replaceAll("\r\n", "\n");
    let end: number;
    while ((end = buffer.indexOf("\n\n")) !== -1) {
      const frame = buffer.slice(0, end);
      buffer = buffer.slice(end + 2);
      let event = "message";
      let data = "";
      for (const line of frame.split("\n")) {
        if (line.startsWith("event:")) event = line.slice(6).trim();
        else if (line.startsWith("data:")) data += line.slice(5).replace(/^ /, "");
      }
      if (event === "error") {
        const { message, retry } = JSON.parse(data) as { message: string; retry?: boolean };
        // `retry: false`: a second try cannot help (the day's limit is used up, there is no helper). It fails as a
        // refusal made before the stream does, with a 4xx; anything else is a passing failure.
        throw retry === false ? new ApiFailure("ai_refused", message, 409) : new ApiFailure("ai_failed", message, 502);
      }
      onEvent(event, data);
      if (event === "done") return;
    }
  }
}

/** POST to a streaming AI route and report the text as it grows. Resolves with the full text; rejects as `streamEvents` does. */
export async function streamText(
  path: string,
  body: unknown,
  onText: (textSoFar: string) => void,
  signal?: AbortSignal,
): Promise<string> {
  let text = "";
  await streamEvents(path, body, (event, data) => {
    if (event !== "delta") return;
    text += (JSON.parse(data) as { text: string }).text;
    onText(text);
  }, signal);
  return text;
}

/** What has come of an answer about the book: its text, with "[[1]]" where source 1 stands, and its sources in that order. */
export type AskAnswered = Pick<AskTurn, "answer" | "sources">;

/** Reads one line of the book that an answer draws on. A source that would leave a gap before it has no place, and no mark will show. */
function addSource(sources: AskSource[], data: string): void {
  const { n, chapterId, blockId, offset, quote, before, after, part } = JSON.parse(data) as AskSource & { n: number };
  if (Number.isInteger(n) && n >= 1 && n <= sources.length + 1) sources[n - 1] = { chapterId, blockId, offset, quote, before, after, part };
}

/** A summary so far: its text, with "[[1]]" where line 1 of `sources` stands. */
export type RecapText = { text: string; sources: AskSource[] };

/** A text with marks for lines of the book, from a route that answers in a summary's events, as it grows. */
async function streamMarked(path: string, body: unknown, onText: (soFar: RecapText) => void, signal?: AbortSignal): Promise<RecapText> {
  let text = "";
  const sources: AskSource[] = [];
  await streamEvents(path, body, (event, data) => {
    if (event === "source") addSource(sources, data);
    else if (event === "delta") {
      text += (JSON.parse(data) as { text: string }).text;
      onText({ text, sources: [...sources] });
    }
  }, signal);
  return { text, sources };
}

/** Asks for the summary of a chapter, and gives it as it grows. */
export async function streamRecap(body: ChapterAidRequest, onText: (soFar: RecapText) => void, signal?: AbortSignal): Promise<RecapText> {
  return streamMarked("/api/ai/chapter", body, onText, signal);
}

/** Sets a reader's own telling of a chapter beside the chapter (shared/explain-back.ts), and gives the answer as it grows, in a summary's form. */
export async function streamExplainBack(body: ExplainBackRequest, onText: (soFar: RecapText) => void, signal?: AbortSignal): Promise<RecapText> {
  return streamMarked("/api/ai/explain-back", body, onText, signal);
}

/**
 * Asks the book a question and reports the answer as it grows. A source always comes before the mark that names it.
 * Resolves with the whole answer, the questions it leads on to (`next`, none when the server sends none) and the model
 * that wrote it (`by`); rejects as `streamEvents` does.
 */
export async function streamAsk(body: AskRequest, onAnswer: (soFar: AskAnswered) => void, signal?: AbortSignal): Promise<AskAnswered & { next: string[]; by?: AskAnswerer }> {
  let answer = "";
  const sources: AskSource[] = [];
  let next: string[] = [];
  let by: AskAnswerer | undefined;
  await streamEvents("/api/ai/ask", body, (event, data) => {
    if (event === "source") {
      addSource(sources, data);
    } else if (event === "delta") {
      answer += (JSON.parse(data) as { text: string }).text;
      onAnswer({ answer, sources: [...sources] });
    } else if (event === "next") {
      const { questions } = JSON.parse(data) as { questions?: unknown };
      if (Array.isArray(questions)) next = questions.filter((question): question is string => typeof question === "string" && question.trim() !== "").slice(0, MAX_ASK_NEXT);
    } else if (event === "done" && data) {
      by = (JSON.parse(data) as { by?: AskAnswerer | null }).by ?? undefined;
    }
  }, signal);
  return { answer, sources, next, ...(by && { by }) };
}
