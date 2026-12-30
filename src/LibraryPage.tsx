import { reviewPending } from "../shared/pdf-review.ts";
import { ArrowUpDown, Blend, BookA, FileUp, LayoutGrid, LibraryBig, List, Plus, X } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "wouter";
import { formatBytes } from "../shared/bytes.ts";
import { LANGUAGES } from "../shared/types.ts";
import type { BookSummary, BookUpdate, ReadingStatus } from "../shared/types.ts";
import { api } from "./api.ts";
import { batchSummary, cancelBatch, dismissBatch, readBatch, startBatch, watchBatch } from "./library/batchUpload.ts";
import { AddsNotice } from "./library/collections/AddsNotice.tsx";
import { CollectionsDialog } from "./library/collections/CollectionsDialog.tsx";
import { COLLECTIONS_PATH } from "./library/collections/place.ts";
import { Mark } from "./Mark.tsx";
import { BookRow } from "./library/BookRow.tsx";
import type { Mode } from "./library/BookRow.tsx";
import { addFailure, filterBooks, latestRead, shortTitle, splitPinned } from "./library/bookText.ts";
import type { StartedBook } from "./library/bookText.ts";
import { LibrarySearch } from "./library/LibrarySearch.tsx";
import { LibrarySidebar } from "./library/LibrarySidebar.tsx";
import { loadReader } from "./loadReader.ts";
import { ContinueCard } from "./library/ContinueCard.tsx";
import { UpNextCard } from "./library/UpNextCard.tsx";
import { ResumeContext } from "./library/ResumeContext.tsx";
import { addBook, dropBook, patchBook, readerKey, readShelf, rememberBooks, rememberStorage, watchShelves } from "./library/shelfCache.ts";
import { titleFromFileName, UploadPanel } from "./library/UploadPanel.tsx";
import type { UploadState } from "./library/UploadPanel.tsx";
import { useFileDrop } from "./library/useFileDrop.ts";
import { APP_NAME, useDocumentTitle } from "./pageTitle.ts";
import { usePrefs } from "./prefs.ts";
import { AppearanceMenu } from "./library/appearance-menu.tsx";
import { ProfileMenu } from "./profiles/ProfileMenu.tsx";
import { ReadingAs } from "./profiles/ReadingAs.tsx";
import { useSession } from "./profiles/session.tsx";
import { forgetHeldNotes, noteOwner } from "./reader/noteSync.ts";
import { flushPlaces } from "./reader/placeStore.ts";
import { useConnections } from "./connections/connectionsStore.ts";
import { CONNECTIONS_PATH, KeptHead, WORDS_PATH } from "./library/KeptHead.tsx";
import type { KeptPage } from "./library/KeptHead.tsx";
import { entriesOf } from "./words/entries.ts";
import { useWords } from "./words/wordsStore.ts";

// Fetched the first time it is opened, so the shelf does not wait for it.
const ConnectionsView = lazy(() => import("./connections/ConnectionsView.tsx").then((module) => ({ default: module.ConnectionsView })));
const WordsView = lazy(() => import("./words/WordsView.tsx").then((module) => ({ default: module.WordsView })));

const ADD_BUTTON = "add";
const READER_AFTER_MS = 500;
/** Where this device remembers whether the shelf is drawn as covers or as a list. */
const VIEW_KEY = "deepread.libraryView";
const STATUS_FILTERS: { value: ReadingStatus | "all"; label: string }[] = [
  { value: "all", label: "All books" },
  { value: "reading", label: "Reading" },
  { value: "saved", label: "Saved for later" },
  { value: "finished", label: "Finished" },
];

/** Marks the page before the Collections window as this library, which closing the window can go back to. */
const OPENED_HERE = { collections: "opened here" };

/** The one row that is being edited or asked to confirm its removal. */
type Active = { kind: "edit" | "share" | "again"; id: string } | { kind: "delete"; id: string; error: string | null };

export function LibraryPage() {
  const [path, navigate] = useLocation();
  // The Collections window has an address of its own: a reload, a copied link and Back all find it where it was.
  const collecting = path === COLLECTIONS_PATH;
  const keptPage: KeptPage | null = path === WORDS_PATH ? "words" : path === CONNECTIONS_PATH ? "connections" : null;
  useDocumentTitle(`${keptPage === "words" ? "My words" : keptPage ? "My connections" : collecting ? "Collections" : "Your books"} - ${APP_NAME}`);
  const { lang } = usePrefs();
  const { info, changedWhy, dismissChangedWhy } = useSession();
  // Null with no profiles (nobody to show or switch) and while nobody is signed in (App shows the profiles then).
  const session = info?.mode === "profiles" ? info.session : null;
  const reader = readerKey(info);
  const { list: keptWords } = useWords(reader);
  const connectionCount = useConnections(reader).list?.length ?? null;
  const wordCount = useMemo(() => (keptWords ? entriesOf(keptWords).length : null), [keptWords]);
  // Coming back paints the shelf as it was last time, while the request below brings it up to date. It is read from the
  // cache, not kept in state, so a progress save that is still on its way as this page opens lands on it as well.
  const { books, storage } = useSyncExternalStore(watchShelves, () => readShelf(reader));
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<"recent" | "title" | "progress">("recent");
  const [statusFilter, setStatusFilter] = useState<ReadingStatus | "all">("all");
  const [view, setView] = useState<"grid" | "list">(() => (localStorage.getItem(VIEW_KEY) === "list" ? "list" : "grid"));
  const chooseView = (next: "grid" | "list") => {
    setView(next);
    localStorage.setItem(VIEW_KEY, next);
  };
  const [focusFilterAfterStatus, setFocusFilterAfterStatus] = useState(false);
  const [context, setContext] = useState<{ book: StartedBook; reader: string } | null>(null);
  const searchedBooks = useMemo(() => filterBooks(books ?? [], query), [books, query]);
  const visibleBooks = useMemo(() => {
    const filtered = filterBooks(searchedBooks, "", statusFilter);
    if (sort === "title") filtered.sort((a, b) => a.title.localeCompare(b.title));
    if (sort === "progress") filtered.sort((a, b) => (b.progress?.percent ?? 0) - (a.progress?.percent ?? 0));
    return filtered;
  }, [searchedBooks, statusFilter, sort]);
  // Pinned books get a shelf of their own above the others, which stay in the order the server lists them.
  const { pinned, rest } = useMemo(() => splitPinned(visibleBooks), [visibleBooks]);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /** The book the reader tried to add again, which the library already holds. */
  const [already, setAlready] = useState<{ id: string; title: string } | null>(null);
  /** The books whose PDF is being read again, and the one that was read last. */
  const [rereading, setRereading] = useState<ReadonlySet<string>>(new Set());
  const [mended, setMended] = useState<{ id: string; title: string } | null>(null);
  const [upload, setUpload] = useState<UploadState | null>(null);
  const stopUpload = useRef<AbortController | null>(null);
  // Several books at once (batchUpload.ts). Another reader's batch is not shown here.
  const anyBatch = useSyncExternalStore(watchBatch, readBatch);
  const batch = anyBatch?.reader === reader ? anyBatch : null;
  const batchRunning = Boolean(batch?.running);
  // Someone else's batch does not go on once another reader is here.
  const othersBatch = anyBatch?.running != null && anyBatch.reader !== reader;
  useEffect(() => {
    if (othersBatch) cancelBatch(true);
  }, [othersBatch]);
  const [active, setActive] = useState<Active | null>(null);
  const [pending, setPending] = useState<string | null>(null);
  // Where keyboard focus goes once a removed row is gone: a book's id, or "add". Set for one render.
  const [focusAfterRemoval, setFocusAfterRemoval] = useState<string | null>(null);
  // The book whose row just moved between the Pinned and Your books lists: focus goes to its "More actions" button. Set for one render.
  const [focusMenuOf, setFocusMenuOf] = useState<string | null>(null);
  const wasBatchRunning = useRef(batchRunning);
  useEffect(() => {
    if (wasBatchRunning.current && !batchRunning) setFocusAfterRemoval(ADD_BUTTON);
    wasBatchRunning.current = batchRunning;
  }, [batchRunning]);
  // The rows' actions are the same functions on every render, each calling this render's handler, so a row whose own
  // props are unchanged is not drawn again when something else on the page changes (an upload's progress, the storage line).
  const latest = useRef({ show, togglePin, setReadingStatus, save, changeCover, resetCover, remove, readAgain, retryReview });
  useLayoutEffect(() => {
    latest.current = { show, togglePin, setReadingStatus, save, changeCover, resetCover, remove, readAgain, retryReview };
  });
  const rowActions = useMemo(
    () => ({
      onMode: (id: string, mode: Mode) => latest.current.show(id, mode),
      onPin: (book: BookSummary) => void latest.current.togglePin(book),
      onStatus: (book: BookSummary, status: ReadingStatus) => void latest.current.setReadingStatus(book, status),
      onSave: (id: string, update: BookUpdate) => latest.current.save(id, update),
      onCoverChange: (id: string, picture: Blob) => latest.current.changeCover(id, picture),
      onCoverReset: (id: string) => latest.current.resetCover(id),
      onRemove: (id: string) => latest.current.remove(id),
      onReadAgain: (book: BookSummary) => latest.current.readAgain(book),
      onRetry: (book: BookSummary) => latest.current.retryReview(book),
    }),
    [],
  );
  const input = useRef<HTMLInputElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const selectedFilter = useRef<HTMLButtonElement>(null);
  const uploadingNow = useRef(false);
  // A file dropped on a dialog over the shelf is not meant for the shelf.
  const showingContext = context?.reader === reader && books?.some((book) => book.id === context.book.id) === true;
  const inDialog = active?.kind === "edit" || active?.kind === "share" || showingContext || collecting;
  const dragging = useFileDrop(onDrop, !inDialog && !keptPage);

  useEffect(() => {
    // `current` drops the answer of a request the reader has already replaced by pressing "Try again".
    let current = true;
    setLoadError(null);
    api
      .listBooks()
      .then((list) => {
        if (!current) return;
        rememberBooks(reader, list);
        // A place the server never got (the page was closed before the network came back) goes now, whether or not that book is opened again.
        flushPlaces(list);
      })
      .catch((err: Error) => current && setLoadError(err.message));
    // Only a line under the shelf: the shelf does not wait for it, and without it the shelf works the same.
    api
      .storage()
      .then((usage) => current && rememberStorage(reader, usage))
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [attempt, reader]);

  const reviewing = books?.some(book => reviewPending(book.review)) ?? false;
  useEffect(() => {
    if (!reviewing) return;
    let current = true;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      try {
        const pending = readShelf(reader).books?.filter(book => reviewPending(book.review)) ?? [];
        const found = new Map((await api.listBooks()).map(book => [book.id, book]));
        if (!current) return;
        for (const before of pending) {
          const latest = readShelf(reader).books?.find(book => book.id === before.id);
          if (latest?.addedAt !== before.addedAt || !reviewPending(latest.review)) continue;
          const book = found.get(before.id);
          if (book) patchBook(reader, book.id, { review: book.review, wordCount: book.wordCount });
          else dropBook(reader, before.id);
        }
      } catch { /* A temporary connection failure is retried on the next poll. */ }
      if (current) timer = setTimeout(() => void refresh(), 2500);
    }
    timer = setTimeout(() => void refresh(), 2500);
    return () => { current = false; clearTimeout(timer); };
  }, [reviewing, reader]);

  // The installed app's "Continue reading" shortcut (public/manifest.webmanifest) lands here: open the book read last.
  useEffect(() => {
    if (!books || !new URLSearchParams(location.search).has("continue")) return;
    const last = latestRead(books);
    navigate(last ? `/book/${last.id}` : "/", { replace: true });
  }, [books, navigate]);

  const shelfShown = books !== null;
  useEffect(() => {
    if (!shelfShown) return;
    // The reader's code, asked for once the shelf is up (not before: the list and the covers come first), so opening a
    // book does not wait for it.
    const later = setTimeout(() => loadReader().catch(() => {}), READER_AFTER_MS);
    return () => clearTimeout(later);
  }, [shelfShown]);

  useEffect(() => {
    if (focusAfterRemoval === null) return;
    if (focusAfterRemoval === ADD_BUTTON) addButton.current?.focus();
    // The row that wanted focus has taken it by now (children's effects run first).
    setFocusAfterRemoval(null);
  }, [focusAfterRemoval]);

  useEffect(() => {
    // The row that wanted focus has taken it by now (children's effects run first).
    if (focusMenuOf !== null) setFocusMenuOf(null);
  }, [focusMenuOf]);

  useEffect(() => {
    if (!focusFilterAfterStatus) return;
    selectedFilter.current?.focus();
    setFocusFilterAfterStatus(false);
  }, [focusFilterAfterStatus, visibleBooks]);

  function closeCollections(): void {
    // Closed by Back, or by opening a book from it: the page has gone where it should already.
    if (location.pathname !== COLLECTIONS_PATH) return;
    if ((history.state as typeof OPENED_HERE | null)?.collections) history.back();
    else navigate("/", { replace: true });
  }

  function onDrop(files: FileList) {
    if (inDialog) return;
    if (uploadingNow.current || readBatch()?.running) {
      setError("A book is still being added. Drop it again when the upload finishes.");
      return;
    }
    choose(Array.from(files));
  }

  /** One file is added and opened as ever; several are queued, and none opens by itself. */
  function choose(files: File[]) {
    if (uploadingNow.current || readBatch()?.running) return setError("A book is still being added. Try again when it finishes.");
    if (files.length < 2) return void add(files[0]);
    setError(null);
    setAlready(null);
    setUpload(null);
    void startBatch(reader, files);
  }

  function add(file: File | undefined) {
    if (!file) return;
    void arrive({ fileName: file.name, size: file.size, sent: 0, phase: "sending" }, (signal) =>
      api.uploadBook(file, {
        // Another tab may have signed someone else in: the server then refuses the book rather than give it to them.
        reader,
        signal,
        // Once the last byte has gone, the wait is DeepRead reading the book.
        onSent: (sent, total) =>
          setUpload((now) => now && { ...now, sent: total > 0 ? sent / total : 0, phase: sent >= total ? "reading" : "sending" }),
      }),
    );
  }

  /** One book on its way onto the shelf, shown in the upload card. */
  async function arrive(
    from: Pick<UploadState, "fileName" | "size" | "sent" | "phase">,
    send: (signal: AbortSignal) => ReturnType<typeof api.uploadBook>,
  ) {
    if (uploadingNow.current) return;
    uploadingNow.current = true;
    dismissBatch(reader);
    setError(null);
    setAlready(null);
    const stop = new AbortController();
    stopUpload.current = stop;
    setUpload({ ...from, startedAt: Date.now(), readyAt: null, book: null });
    const finish = () => {
      setUpload(null);
      stopUpload.current = null;
      uploadingNow.current = false;
    };
    try {
      const { book, alreadyHad } = await send(stop.signal);
      if (alreadyHad) {
        // Stay on the shelf: the reader asked to add a book, not to open one, and nothing was added.
        setAlready({ id: book.id, title: book.title });
        finish();
        return;
      }
      // On the shelf at once, so the card can be closed and the book is still there.
      addBook(reader, book);
      // The finished card shows the book in its own cover with an Open button, and opens it by itself after a few
      // seconds unless the reader stays. Another book can be added meanwhile; it takes this card's place.
      setUpload((now) => now && { ...now, sent: 1, phase: "ready", readyAt: Date.now(), book });
      stopUpload.current = null;
      uploadingNow.current = false;
    } catch (err) {
      // Cancelled before the whole file was sent: DeepRead never had the book, so there is nothing to report.
      if (stop.signal.aborted) {
        finish();
        addButton.current?.focus();
        return;
      }
      setError(addFailure(from.fileName, err));
      finish();
    }
  }

  function show(id: string, mode: Mode) {
    setAlready(null);
    setMended(null);
    setActive(mode === "view" ? null : mode === "delete" ? { kind: "delete", id, error: null } : { kind: mode, id });
  }

  /** Rejects with the server's message, which the edit form shows and keeps itself open for. */
  async function save(id: string, update: BookUpdate): Promise<void> {
    setPending(id);
    try {
      const saved = await api.updateBook(id, update);
      patchBook(reader, id, { title: saved.title, author: saved.author });
    } finally {
      setPending(null);
    }
  }

  /** The reader's own picture for the cover: the shelf shows it at once. Rejects with the server's message. */
  async function changeCover(id: string, picture: Blob): Promise<void> {
    setPending(id);
    try {
      const saved = await api.setCover(id, picture);
      patchBook(reader, id, { hasCover: saved.hasCover, coverAt: saved.coverAt });
    } finally {
      setPending(null);
    }
  }

  /** Back to the book's own cover; `coverAt` goes with the reader's picture. */
  async function resetCover(id: string): Promise<void> {
    setPending(id);
    try {
      const saved = await api.resetCover(id);
      patchBook(reader, id, { hasCover: saved.hasCover, coverAt: saved.coverAt });
    } finally {
      setPending(null);
    }
  }

  /** Once it waits again the row shows how far it is, and the shelf's polling follows it as it does a new upload. */
  async function retryReview(book: BookSummary): Promise<void> {
    const { review } = await api.retryBookReview(book.id);
    patchBook(reader, book.id, { review });
  }

  /** The other books stay usable meanwhile: a long book takes minutes. */
  async function readAgain(book: BookSummary): Promise<void> {
    const { id } = book;
    setError(null);
    setMended(null);
    setRereading((ids) => new Set(ids).add(id));
    try {
      const { progress, pageCount, chapterCount, wordCount, openingChapterId, textVersion } = await api.readBookAgain(id);
      patchBook(reader, id, { progress, pageCount, chapterCount, wordCount, openingChapterId, textVersion, review: undefined });
      setMended({ id, title: book.title });
    } catch (err) {
      setError(`“${shortTitle(book.title)}” is as it was. ${err instanceof Error ? err.message : "It could not be read again. Please try again."}`);
    } finally {
      setRereading((ids) => new Set([...ids].filter((other) => other !== id)));
    }
  }

  async function remove(id: string): Promise<void> {
    setActive({ kind: "delete", id, error: null });
    setPending(id);
    try {
      await api.deleteBook(id);
      // Only now: if the request failed the book is still here, and so are its notes.
      forgetHeldNotes(id, noteOwner(info));
      // The row the reader was on is about to vanish, and focus would fall to the page: hand it to a neighbour, in the order the shelf shows.
      const shown = [...pinned, ...rest];
      const at = shown.findIndex((book) => book.id === id);
      setFocusAfterRemoval(shown[at + 1]?.id ?? shown[at - 1]?.id ?? ADD_BUTTON);
      dropBook(reader, id);
      setActive(null);
      api.storage().then((usage) => rememberStorage(reader, usage), () => {});
    } catch (err) {
      const message = err instanceof Error ? err.message : "That book could not be removed. Please try again.";
      setActive({ kind: "delete", id, error: message });
    } finally {
      setPending(null);
    }
  }

  /** Moves the book at once and tells the server after; if the server refuses, the book goes back where it was. */
  async function togglePin(book: BookSummary): Promise<void> {
    const { id } = book;
    const before = book.pinnedAt;
    const pinning = before === undefined;
    const guess = pinning ? new Date().toISOString() : undefined;
    // Whether the shelf still shows what this request put there: the reader may have changed their mind while it was on its way.
    const unchanged = () => readShelf(reader).books?.find((each) => each.id === id)?.pinnedAt === guess;
    // The row moves to the other list and starts again there, and focus would fall to the page: hand it to the book's "More actions" button.
    function move(pinnedAt: string | undefined) {
      setFocusMenuOf(id);
      patchBook(reader, id, { pinnedAt });
    }
    setError(null);
    move(guess);
    try {
      if (pinning) {
        // The server's own time, so the order on the shelf is the one the next list will give.
        const pinnedAt = await api.pinBook(id);
        if (unchanged()) patchBook(reader, id, { pinnedAt });
      } else {
        await api.unpinBook(id);
      }
    } catch {
      if (!unchanged()) return;
      move(before);
      setError(`That book could not be ${pinning ? "pinned" : "unpinned"}. Please try again.`);
    }
  }

  async function setReadingStatus(book: BookSummary, status: ReadingStatus): Promise<void> {
    if (book.readingStatus === status) return;
    const { id, readingStatus: before } = book;
    const unchanged = () => readShelf(reader).books?.find((each) => each.id === id)?.readingStatus === status;
    setError(null);
    setPending(id);
    if (statusFilter !== "all" && statusFilter !== status) setFocusFilterAfterStatus(true);
    patchBook(reader, id, { readingStatus: status });
    try {
      const saved = await api.setReadingStatus(id, status);
      if (unchanged()) patchBook(reader, id, { readingStatus: saved });
    } catch {
      if (unchanged()) patchBook(reader, id, { readingStatus: before });
      setError(`The reading status for "${shortTitle(book.title)}" could not be saved. Please try again.`);
    } finally {
      setPending(null);
    }
  }

  const empty = books?.length === 0;
  const resume = books && latestRead(books);
  const upNext = books?.find((book) => book.readingStatus === "saved" && book.id !== resume?.id);
  const finishedCount = books?.filter((book) => book.readingStatus === "finished").length ?? 0;
  // The books from Collections already on the shelf, by their catalogue number. A book someone else shared is not the reader's copy.
  const fromCollections = useMemo(
    () => new Map((books ?? []).flatMap<[string, string]>((book) => (book.catalogId && !book.sharedBy ? [[book.catalogId, book.id]] : []))),
    [books],
  );
  const showResume = Boolean(resume && !query.trim() && (statusFilter === "all" || statusFilter === "reading"));
  const showUpNext = Boolean(upNext && !query.trim() && statusFilter === "all");
  // A shelf with books on it gets the sidebar; a first visit keeps the welcome.
  const shelf = Boolean(books && books.length > 0);

  function row(book: BookSummary) {
    const mine = active?.id === book.id ? active : null;
    return (
      <BookRow
        key={book.id}
        book={book}
        mode={mine?.kind ?? "view"}
        pending={pending}
        deleteError={mine?.kind === "delete" ? mine.error : null}
        rereading={rereading.has(book.id)}
        focusLink={focusAfterRemoval === book.id}
        focusMenu={focusMenuOf === book.id}
        readerId={session?.profile.id ?? null}
        current={resume?.id === book.id}
        {...rowActions}
      />
    );
  }

  const storageLine = storage && (
    <p className="library-storage">
      {/* Only this reader's books: the limit is enforced on upload, and what others keep is not their business. */}
      Your books take {formatBytes(storage.used)},{" "}
      {storage.where === "r2" ? "kept in Cloudflare R2" : "kept on this computer"}.
    </p>
  );

  // A book on its way holds the Add button; the finished card does not, and the next book takes its place.
  const adding = batchRunning || (upload !== null && upload.phase !== "ready");
  const uploadPanel = batch?.running ? (
    <UploadPanel upload={batch.running.upload} batch={batch.running} onCancel={() => cancelBatch()} onOpen={() => {}} onClose={() => {}} />
  ) : upload && (
    <UploadPanel
      upload={upload}
      onCancel={() => stopUpload.current?.abort()}
      onOpen={(bookId) => navigate(`/book/${bookId}`)}
      onClose={() => {
        setUpload(null);
        setFocusAfterRemoval(ADD_BUTTON);
      }}
    />
  );

  const changedNotice = changedWhy && (
    <div className="inline-notice adds-notice">
      <div>
        <p role="alert">{changedWhy}</p>
      </div>
      <button type="button" className="quiet-button" onClick={() => { dismissChangedWhy(); setFocusAfterRemoval(ADD_BUTTON); }}>Dismiss</button>
    </div>
  );

  return (
    <>
      {session?.impersonatedBy && <ReadingAs session={session} admin={session.impersonatedBy} />}
      <main className="library" data-shelf={shelf || undefined} data-dragging={dragging || undefined}>
        {shelf && (
          <LibrarySidebar
            filters={STATUS_FILTERS}
            selected={keptPage ? null : statusFilter}
            selectedRef={selectedFilter}
            onSelect={(value) => {
              setStatusFilter(value);
              if (keptPage) navigate("/");
            }}
            words={wordCount}
            connections={connectionCount}
            kept={keptPage}
            count={(value) => (value === "all" ? searchedBooks.length : searchedBooks.filter((book) => book.readingStatus === value).length)}
          >
            {(showResume || showUpNext) && (
              <div className="library-side-foot">
                {showResume && resume && <ContinueCard book={resume} onContext={() => setContext({ book: resume, reader })} />}
                {showUpNext && upNext && <UpNextCard book={upNext} />}
              </div>
            )}
          </LibrarySidebar>
        )}
        {keptPage ? (
          <div className="library-body">
            <KeptHead page={keptPage} alone={!shelf} />
            {changedNotice}
            <Suspense fallback={<p className="words-loading" role="status">Loading...</p>}>
              {keptPage === "words" ? <WordsView reader={reader} books={books} /> : <ConnectionsView reader={reader} books={books} reading={resume ?? null} />}
            </Suspense>
          </div>
        ) : (
        <div className="library-body" data-view={view}>
        {/* Held back until the list has loaded: a first visit turns this into the welcome below, and showing the add button first would make it jump. */}
        <div className="library-top" data-empty={empty || undefined} data-profiles={session ? true : undefined} data-waiting={(books === null && !loadError) || undefined}>
          {books && books.length > 0 ? (
            <LibrarySearch query={query} onQuery={setQuery} count={visibleBooks.length} />
          ) : (
            <header className="library-head">
              <h1>
                <Mark size={44} /> DeepRead
              </h1>
            </header>
          )}
          {empty && (
            <div className="library-intro">
              <p>Read a book in English. Tap any word, select any passage, and get it explained right there.</p>
              <p>Meanings in {LANGUAGES[lang]} and simple English. Read a PDF or a DRM-free, reflowable EPUB.</p>
            </div>
          )}
          <div className="drop" data-dragging={dragging || undefined}>
            <input
              ref={input}
              type="file"
              multiple
              accept="application/pdf,.pdf,application/epub+zip,.epub"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                // Copied out first: clearing the input empties its list.
                choose(Array.from(event.target.files ?? []));
                event.target.value = "";
              }}
            />
            {empty && (
              <span className="drop-mark">
                <Mark size={152} />
              </span>
            )}
            <div className="drop-body">
              {empty && !upload && !batchRunning && (
                <>
                  <p className="library-empty">No books yet. Add a PDF or EPUB to start reading.</p>
                  <p className="library-empty-more">
                    Each book gets a cover here, and the one you read last waits under Continue reading, so you can pick up where you stopped.
                  </p>
                </>
              )}
              {/* An empty shelf has room for the arriving book in its own box; a full one shows it under the header. */}
              {empty && upload && !batchRunning ? (
                uploadPanel
              ) : (
                <div className="drop-actions">
                  {/* aria-disabled, not disabled: the button keeps keyboard focus while the book it started is on its way. */}
                  <button
                    ref={addButton}
                    type="button"
                    className="button"
                    title="Add a PDF or EPUB book"
                    aria-disabled={adding || undefined}
                    onClick={() => {
                      if (!adding) input.current?.click();
                    }}
                  >
                    {shelf ? <Plus size={18} aria-hidden /> : <FileUp size={18} aria-hidden />} Add a book
                  </button>
                  <button
                    type="button"
                    className="quiet-button classics-button"
                    onClick={() => navigate(COLLECTIONS_PATH, { state: OPENED_HERE })}
                  >
                    <LibraryBig size={18} aria-hidden /> Collections
                  </button>
                  {/* With no book left there is no sidebar, and what the reader kept still needs a way in. */}
                  {empty && Boolean(wordCount) && (
                    <Link href={WORDS_PATH} className="quiet-button">
                      <BookA size={18} aria-hidden /> My words
                    </Link>
                  )}
                  {empty && Boolean(connectionCount) && (
                    <Link href={CONNECTIONS_PATH} className="quiet-button">
                      <Blend size={18} aria-hidden /> My connections
                    </Link>
                  )}
                  <span className="drop-hint">
                    {dragging ? "Drop PDF or EPUB files to add them" : empty ? "or drop PDF or EPUB files here" : "or drop PDF or EPUB files anywhere"}
                  </span>
                </div>
              )}
            </div>
          </div>
          <AppearanceMenu />
          {session && <ProfileMenu session={session} />}
        </div>

        {changedNotice}

        {(!empty || batchRunning) && uploadPanel}

        {batch?.result && (
          <div className="inline-notice batch-summary">
            <p role="status">{batchSummary(batch.result)}</p>
            {batch.result.failures.length + batch.result.unsure.length > 0 && (
              <ul>
                {[...batch.result.unsure, ...batch.result.failures].map((failure, at) => (
                  <li key={at} className="inline-error">{failure}</li>
                ))}
              </ul>
            )}
            <button type="button" className="quiet-button" onClick={() => { dismissBatch(reader); setFocusAfterRemoval(ADD_BUTTON); }}>Dismiss</button>
          </div>
        )}

        {!collecting && <AddsNotice reader={reader} />}

        {error && (
          <p className="inline-error" role="alert">
            {error}
          </p>
        )}

        {already && (
          <p className="inline-notice" role="status">
            “{shortTitle(already.title)}” is already in your library, so nothing was added.{" "}
            <Link href={`/book/${already.id}`}>Open it</Link>
          </p>
        )}

        {mended && (
          <p className="inline-notice" role="status">
            The text of “{shortTitle(mended.title)}” is fixed. Your place and notes are where you left them.{" "}
            <Link href={`/book/${mended.id}`}>Open it</Link>
          </p>
        )}

        {loadError && (
          <div className="library-retry">
            <p className="inline-error" role="alert">
              {loadError}
            </p>
            <button type="button" className="quiet-button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}

        {shelf && (
          <div className="library-heading">
            <div className="library-heading-title">
              <h2>{query.trim() ? "Results" : STATUS_FILTERS.find((item) => item.value === statusFilter)?.label}</h2>
              {books && !query.trim() && statusFilter === "all" && (
                <p className="library-tally">{books.length} {books.length === 1 ? "book" : "books"}, {finishedCount} finished</p>
              )}
            </div>
            <div className="library-sort">
              <ArrowUpDown size={16} aria-hidden />
              <label htmlFor="library-sort" className="visually-hidden">Sort by</label>
              <select id="library-sort" value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
                <option value="recent">Recently added</option>
                <option value="title">Title A–Z</option>
                <option value="progress">Reading progress</option>
              </select>
            </div>
            <div className="library-views" role="group" aria-label="Layout">
              <button type="button" className="icon-button" aria-pressed={view === "grid"} aria-label="Grid" title="Grid" onClick={() => chooseView("grid")}>
                <LayoutGrid size={18} aria-hidden />
              </button>
              <button type="button" className="icon-button" aria-pressed={view === "list"} aria-label="List" title="List" onClick={() => chooseView("list")}>
                <List size={18} aria-hidden />
              </button>
            </div>
          </div>
        )}

        {books && books.length > 0 && visibleBooks.length === 0 && (
          <div className="library-no-results">
            <p role="status">{query.trim() ? `No ${statusFilter === "all" ? "" : STATUS_FILTERS.find((item) => item.value === statusFilter)?.label.toLowerCase() + " "}books match "${query.trim()}".` : `No books marked ${STATUS_FILTERS.find((item) => item.value === statusFilter)?.label.toLowerCase()}.`}</p>
            <button type="button" className="quiet-button" onClick={() => { setQuery(""); setStatusFilter("all"); }}><X size={16} aria-hidden /> Show all books</button>
          </div>
        )}

        {pinned.length > 0 && (
          <section aria-label="Pinned">
            <h2 className="library-section">Pinned</h2>
            <ul className="shelf">{pinned.map(row)}</ul>
            {rest.length === 0 && storageLine}
          </section>
        )}

        {rest.length > 0 && (
          <section aria-label="Your books">
            <h2 className={pinned.length > 0 ? "library-section" : "visually-hidden"}>Your books</h2>
            <ul className="shelf">{rest.map(row)}</ul>
        {storageLine}
          </section>
        )}
        {collecting && <CollectionsDialog reader={reader} owned={fromCollections} onClose={closeCollections} />}
        </div>
        )}
        {showingContext && context && <ResumeContext key={`${reader}:${context.book.id}`} book={context.book} onClose={() => setContext(null)} />}
      </main>
    </>
  );
}
