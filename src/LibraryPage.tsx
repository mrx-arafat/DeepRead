import { reviewPending } from "../shared/pdf-review.ts";
import { ArrowUpDown, LayoutGrid, List, X } from "lucide-react";
import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Link, useLocation } from "wouter";
import { formatBytes } from "../shared/bytes.ts";
import type { BookSummary, BookUpdate, ReadingStatus } from "../shared/types.ts";
import { unreadSentence } from "../shared/unread-pages.ts";
import { api, ApiFailure } from "./api.ts";
import { batchSummary, cancelBatch, dismissBatch, readBatch, startBatch, watchBatch } from "./library/batchUpload.ts";
import { AddsNotice } from "./library/collections/AddsNotice.tsx";
import { CollectionsDialog } from "./library/collections/CollectionsDialog.tsx";
import { COLLECTIONS_PATH, stepsOver } from "./library/collections/place.ts";
import { BookRow } from "./library/BookRow.tsx";
import type { Mode } from "./library/BookRow.tsx";
import { addFailure, filterBooks, latestRead, nextUp, shortTitle, splitPinned } from "./library/bookText.ts";
import type { StartedBook } from "./library/bookText.ts";
import { EditionPage } from "./library/EditionPage.tsx";
import { FixNotice } from "./library/FixNotice.tsx";
import { bookKey, closeFixes, fixBook, fixTags, notNow, offeredFixes, readFixes, startFixes, stopFixes, watchFixes } from "./library/fixText.ts";
import { framePage } from "./library/framePage.ts";
import type { FramePage } from "./library/framePage.ts";
import { LibrarySidebar } from "./library/LibrarySidebar.tsx";
import { LibraryTop } from "./library/LibraryTop.tsx";
import { AwayNotice, NoRoomNotice } from "./library/OnDevice.tsx";
import type { DeviceAction } from "./library/OnDevice.tsx";
import { SharingPage } from "./library/SharingPage.tsx";
import { loadReader } from "./loadReader.ts";
import { ContinueCard } from "./library/ContinueCard.tsx";
import { UpNextCard } from "./library/UpNextCard.tsx";
import { FIRST_COVERS } from "./library/readyCovers.ts";
import { ResumeContext } from "./library/ResumeContext.tsx";
import { addBook, dropBook, patchBook, readerKey, readShelf, rememberBooks, rememberStorage, watchShelves } from "./library/shelfCache.ts";
import { titleFromFileName, UploadPanel } from "./library/UploadPanel.tsx";
import type { UploadState } from "./library/UploadPanel.tsx";
import { useFileDrop } from "./library/useFileDrop.ts";
import { isStoredCopy } from "./offline/bookStore.ts";
import { keeper } from "./offline/keepBooks.ts";
import { lateAnswer } from "./offline/weakLine.ts";
import { APP_NAME, useDocumentTitle } from "./pageTitle.ts";
import { usePrefs } from "./prefs.ts";
import { ReadingAs } from "./profiles/ReadingAs.tsx";
import { useSession } from "./profiles/session.tsx";
import { forgetHeldNotes, noteOwner } from "./reader/noteSync.ts";
import { flushPlaces } from "./reader/placeStore.ts";
import { ReadingTally } from "./reader/stats/ReadingTally.tsx";
import { useConnections } from "./connections/connectionsStore.ts";
import { KeptHead } from "./library/KeptHead.tsx";
import { entriesOf } from "./words/entries.ts";
import { useWords } from "./words/wordsStore.ts";

// Fetched the first time it is opened, so the shelf does not wait for it.
const ConnectionsView = lazy(() => import("./connections/ConnectionsView.tsx").then((module) => ({ default: module.ConnectionsView })));
const ReadingView = lazy(() => import("./reader/stats/ReadingView.tsx").then((module) => ({ default: module.ReadingView })));
const WordsView = lazy(() => import("./words/WordsView.tsx").then((module) => ({ default: module.WordsView })));
// Only the admin opens it, so readers never download it.
const AdminDashboard = lazy(() => import("./admin/AdminDashboard.tsx").then((module) => ({ default: module.AdminDashboard })));

const ADD_BUTTON = "add";
const READER_AFTER_MS = 500;
/** How often a shelf shown from this device's copy asks whether DeepRead is back. */
const BACK_MS = 30_000;
/** Whether the shelf last shown was the copy kept on this device. */
let shelfWasKept = false;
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

const TITLES: Record<FramePage["page"], string> = {
  shelf: "Your books",
  words: "My words",
  connections: "My connections",
  reading: "Your reading",
  sharing: "Sharing",
  edition: "Edition and sources",
  admin: "Admin",
};

/** The one row that is being edited or asked to confirm its removal. */
type Active = { kind: "edit" | "share" | "again"; id: string } | { kind: "delete"; id: string; error: string | null };

/**
 * The library: the shelf, and the pages beside it (My words, My connections, Your reading, Sharing, a book's edition, the
 * admin's page) in one frame. It stays as the page in it changes, so the books are asked for once, and the search, the filter and a
 * book on its way are still there on the way back.
 */
export function LibraryPage() {
  const [path, navigate] = useLocation();
  // The Collections window has an address of its own: a reload, a copied link and Back all find it where it was.
  const collecting = path === COLLECTIONS_PATH;
  const place = framePage(path);
  const { page } = place;
  const home = page === "shelf";
  useDocumentTitle(`${collecting ? "Collections" : TITLES[page]} - ${APP_NAME}`);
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
  // The shelf is this device's copy: DeepRead is out of reach. Back from a book, it still is until DeepRead answers.
  const [away, setAway] = useState(shelfWasKept);
  const [error, setError] = useState<string | null>(null);
  /** The book the reader tried to add again, which the library already holds. */
  const [already, setAlready] = useState<{ id: string; title: string } | null>(null);
  // The PDFs being read again (fixText.ts): one from its menu, or the old ones one after another.
  const fixes = useSyncExternalStore(watchFixes, readFixes);
  const fixRun = fixes.runs.get(reader) ?? null;
  const searching = query.trim() !== "";
  // A search is not the moment to offer it, and without DeepRead nothing can be fixed: neither the notice nor the marks on the books.
  const noOffer = searching || away;
  const oldPdfs = useMemo(() => (noOffer ? [] : offeredFixes(reader, books ?? [])), [reader, books, fixes, noOffer]);
  const tags = useMemo(() => fixTags(fixRun, oldPdfs), [fixRun, oldPdfs]);
  // The books kept on this device (keepBooks.ts). The admin reading as someone keeps nothing for them.
  const kept = useSyncExternalStore(keeper.watch, () => keeper.read(reader));
  const { lang } = usePrefs();
  const ownDevice = !session?.impersonatedBy;
  useEffect(() => {
    if (books && ownDevice) void keeper.look(reader, books, lang);
  }, [reader, books, lang, ownDevice]);
  const noRoom = kept?.noRoom ? books?.find((book) => book.id === kept.noRoom) : undefined;
  const noRoomDevice = noRoom && kept?.books.get(noRoom.id);
  /** The book that was fixed last from its menu. */
  const [mended, setMended] = useState<{ id: string; title: string; unread: string | null } | null>(null);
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
  const latest = useRef({ show, togglePin, setReadingStatus, save, changeCover, resetCover, remove, readAgain, retryReview, changeDevice });
  useLayoutEffect(() => {
    latest.current = { show, togglePin, setReadingStatus, save, changeCover, resetCover, remove, readAgain, retryReview, changeDevice };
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
      onDevice: (book: BookSummary, action: DeviceAction) => latest.current.changeDevice(book, action),
    }),
    [],
  );
  const addButton = useRef<HTMLButtonElement>(null);
  const selectedFilter = useRef<HTMLButtonElement>(null);
  const uploadingNow = useRef(false);
  // A file dropped on a dialog over the shelf is not meant for the shelf.
  const showingContext = context?.reader === reader && books?.some((book) => book.id === context.book.id) === true;
  const inDialog = active?.kind === "edit" || active?.kind === "share" || showingContext || collecting;
  const dragging = useFileDrop(onDrop, !inDialog && home);

  // Each page opens at its top, and the shelf where it was left. The first page is left to the browser, which knows
  // where it was before a reload or a book.
  const shelfAt = useRef(0);
  const shownPage = useRef(page);
  useLayoutEffect(() => {
    if (shownPage.current !== page) window.scrollTo(0, home ? shelfAt.current : 0);
    shownPage.current = page;
    if (!home) return;
    const follow = () => {
      shelfAt.current = window.scrollY;
    };
    window.addEventListener("scroll", follow, { passive: true });
    return () => window.removeEventListener("scroll", follow);
  }, [page, home]);

  // The finished card opens its book after a few seconds. Whoever has gone to another page meanwhile is not taken along.
  const arrived = upload?.phase === "ready";
  useEffect(() => {
    if (!home && arrived) setUpload(null);
  }, [home, arrived]);

  useEffect(() => {
    // `current` drops the answer of a request the reader has already replaced by pressing "Try again".
    let current = true;
    setLoadError(null);
    const show = (list: BookSummary[]): void => {
      if (!current) return;
      setAway(isStoredCopy(list));
      rememberBooks(reader, list);
      // A place the server never got (the page was closed before the network came back) goes now, whether or not that book is opened again.
      flushPlaces(list);
      lateAnswer(list)?.then(show, () => {});
    };
    api
      .listBooks()
      .then(show)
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

  useEffect(() => {
    shelfWasKept = away;
    if (!away) return;
    const again = () => setAttempt((n) => n + 1);
    const timer = setInterval(again, BACK_MS);
    window.addEventListener("online", again);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", again);
    };
  }, [away]);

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

  /** Quietly: the shelf stays as it is until the new list is here. */
  const askAgain = () => setAttempt((n) => n + 1);

  function closeCollections(): void {
    // Closed by Back, or by opening a book from it: the page has gone where it should already.
    if (location.pathname !== COLLECTIONS_PATH) return;
    // A book opened from a grid of them added a step of its own: back past those too, to the page before the window.
    const over = stepsOver(history.state);
    const home = () => navigate("/", { replace: true });
    if ((history.state as typeof OPENED_HERE | null)?.collections) history.go(-1 - over);
    else if (over === 0) home();
    else {
      // Come to by its address, there is no page before the window: its first step becomes the library.
      window.addEventListener("popstate", home, { once: true });
      history.go(-over);
    }
  }

  function onDrop(files: FileList) {
    if (inDialog) return;
    if (uploadingNow.current || readBatch()?.running) {
      setError("A book is still being added. Drop it again when the upload finishes.");
      return;
    }
    choose(Array.from(files));
  }

  function search(next: string) {
    setQuery(next);
    // The books that match are on the shelf, from its top.
    if (home || !next) return;
    shelfAt.current = 0;
    navigate("/");
  }

  /** One file is added and opened as ever; several are queued, and none opens by itself. */
  function choose(files: File[]) {
    if (files.length === 0) return;
    // What becomes of it is told on the shelf, where the book lands.
    if (!home) navigate("/");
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
    try {
      setMended({ id, title: book.title, unread: unreadSentence(await fixBook(reader, id)) });
    } catch (err) {
      // This answer says itself that the book is as it was.
      const said = err instanceof ApiFailure && err.code === "page_unread" ? ":" : " is as it was.";
      setError(`“${shortTitle(book.title)}”${said} ${err instanceof Error ? err.message : "It could not be read again. Please try again."}`);
    }
  }

  function changeDevice(book: BookSummary, action: DeviceAction): void {
    if (action === "keep") void keeper.keep(reader, book);
    else if (action === "stop") void keeper.stop(reader, book.id);
    else void keeper.remove(reader, book.id);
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
  const upNext = books && nextUp(books, resume);
  // The books from Collections already on the shelf, by their catalogue number. A book someone else shared is not the reader's copy.
  const fromCollections = useMemo(
    () => new Map((books ?? []).flatMap<[string, string]>((book) => (book.catalogId && !book.sharedBy ? [[book.catalogId, book.id]] : []))),
    [books],
  );
  const showResume = Boolean(resume && !query.trim() && (statusFilter === "all" || statusFilter === "reading"));
  const showUpNext = Boolean(upNext && !query.trim() && statusFilter === "all");
  // A shelf with books on it gets the sidebar; a first visit keeps the welcome.
  // Another page has it before the list comes: it seldom turns out to be empty, and the page would jump aside.
  const shelf = books ? books.length > 0 : !home;

  /** `at`: how many books the page shows before it. */
  function row(book: BookSummary, at: number) {
    const mine = active?.id === book.id ? active : null;
    return (
      <BookRow
        key={book.id}
        book={book}
        mode={mine?.kind ?? "view"}
        pending={pending}
        deleteError={mine?.kind === "delete" ? mine.error : null}
        rereading={fixes.reading.has(bookKey(reader, book.id)) || (fixRun !== null && fixRun.at !== null && fixRun.books[fixRun.at]?.id === book.id)}
        tag={tags.get(book.id)}
        device={ownDevice ? kept?.books.get(book.id) : undefined}
        away={away}
        expiresAt={session?.expiresAt ?? null}
        focusLink={focusAfterRemoval === book.id}
        focusMenu={focusMenuOf === book.id}
        readerId={session?.profile.id ?? null}
        current={resume?.id === book.id}
        first={at < FIRST_COVERS}
        {...rowActions}
      />
    );
  }

  const storageLine = storage && (
    <p className="library-storage">
      {/* Only this reader's books: the limit is enforced on upload, and what others keep is not their business. */}
      Your books take {formatBytes(storage.used)},{" "}
      {storage.where === "r2" ? "kept online" : "kept on this computer"}.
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

  const found = (value: ReadingStatus | "all") => (value === "all" ? searchedBooks.length : searchedBooks.filter((book) => book.readingStatus === value).length);

  return (
    <>
      {session?.impersonatedBy && <ReadingAs session={session} admin={session.impersonatedBy} />}
      <main className="library" data-page={page} data-shelf={shelf || undefined} data-dragging={dragging || undefined}>
        {shelf && (
          <LibrarySidebar
            filters={STATUS_FILTERS}
            selected={home ? statusFilter : null}
            selectedRef={selectedFilter}
            onSelect={(value) => {
              if (value !== statusFilter) shelfAt.current = 0;
              setStatusFilter(value);
              if (!home) navigate("/");
            }}
            words={wordCount}
            connections={connectionCount}
            ownReading={!session?.impersonatedBy}
            page={page}
            count={(value) => books && found(value)}
          >
            {(showResume || showUpNext) && (
              <div className="library-side-foot">
                {showResume && resume && <ContinueCard book={resume} onContext={() => setContext({ book: resume, reader })} />}
                {showUpNext && upNext && <UpNextCard book={upNext} />}
              </div>
            )}
          </LibrarySidebar>
        )}
        <div className="library-body" data-view={home ? view : undefined}>
        <LibraryTop
          home={home}
          empty={empty}
          shelf={shelf}
          waiting={books === null && !loadError && home}
          session={session}
          query={query}
          onQuery={search}
          found={visibleBooks.length}
          adding={adding}
          dragging={dragging}
          arriving={empty && !batchRunning && uploadPanel}
          addButton={addButton}
          onFiles={choose}
          onCollections={() => navigate(COLLECTIONS_PATH, { state: OPENED_HERE })}
          words={wordCount}
          connections={connectionCount}
        />

        {changedNotice}

        {!home ? (
          <Suspense fallback={<p className="words-loading" role="status">Loading...</p>}>
            {(page === "words" || page === "connections") && <KeptHead page={page} alone={!shelf} />}
            {page === "words" && <WordsView reader={reader} books={books} />}
            {page === "connections" && <ConnectionsView reader={reader} books={books} reading={resume ?? null} />}
            {page === "reading" && <ReadingView reader={reader} watched={Boolean(session?.impersonatedBy)} />}
            {page === "sharing" && <SharingPage onShelfChanged={askAgain} />}
            {place.page === "edition" && <EditionPage key={place.bookId} bookId={place.bookId} />}
            {/* App sends nobody else here: without the admin signed in, /admin asks for the passkey. */}
            {page === "admin" && session?.admin && <AdminDashboard session={session} onShelfChanged={askAgain} />}
          </Suspense>
        ) : (
        <>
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
            {batch.result.unread?.map((sentence) => <p key={sentence}>{sentence}</p>)}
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
            The text of “{shortTitle(mended.title)}” {mended.unread ? `was read again. ${mended.unread}` : "is fixed."} Your place and notes are where you left them.{" "}
            <Link href={`/book/${mended.id}`}>Open it</Link>
          </p>
        )}

        {loadError && (
          <div className="library-retry">
            <p className="inline-error" role="alert">
              {loadError}
            </p>
            <button type="button" className="quiet-button" onClick={askAgain}>
              Try again
            </button>
          </div>
        )}

        {shelf && (
          <div className="library-heading">
            <div className="library-heading-title">
              <h2>{query.trim() ? "Results" : STATUS_FILTERS.find((item) => item.value === statusFilter)?.label}</h2>
              {books && !query.trim() && statusFilter === "all" && (
                <p className="library-tally">{books.length} {books.length === 1 ? "book" : "books"}{!session?.impersonatedBy && <ReadingTally reader={reader} />}</p>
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

        {shelf && away && kept && <AwayNotice kept={kept} />}

        {noRoom && noRoomDevice && (
          <NoRoomNotice book={noRoom} device={noRoomDevice} onClose={() => { keeper.closeNoRoom(); setFocusAfterRemoval(ADD_BUTTON); }} />
        )}

        {(fixRun || oldPdfs.length > 0) && (
          <FixNotice
            count={oldPdfs.length}
            run={fixRun}
            onFix={() => void startFixes(reader, books ?? [])}
            onStop={() => stopFixes(reader)}
            onLater={() => { notNow(reader); setFocusAfterRemoval(ADD_BUTTON); }}
            onClose={() => { closeFixes(reader); setFocusAfterRemoval(ADD_BUTTON); }}
          />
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
            <ul className="shelf">{rest.map((book, at) => row(book, pinned.length + at))}</ul>
        {storageLine}
          </section>
        )}
        {collecting && <CollectionsDialog reader={reader} owned={fromCollections} onFiles={choose} onClose={closeCollections} />}
        </>
        )}
        </div>
        {showingContext && context && <ResumeContext key={`${reader}:${context.book.id}`} book={context.book} onClose={() => setContext(null)} />}
      </main>
    </>
  );
}
