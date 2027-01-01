import { ArrowLeft, ChevronLeft, ChevronRight, CloudOff, Headphones, Keyboard, List, NotebookPen, Search, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Link, useLocation } from "wouter";
import { LANGUAGES, type BookDetail, type ExplainMode, type HighlightNote, type Note, type QuestionNote } from "../../shared/types.ts";
import { api, NOT_REACHABLE, OFFLINE, ofAnotherReader, unreachable } from "../api.ts";
import { refreshDeviceTier } from "../deviceTier.ts";
import { APP_NAME, readerTitle, useDocumentTitle } from "../pageTitle.ts";
import { setPrefs, usePrefs } from "../prefs.ts";
import { bookStore } from "../offline/bookStore.ts";
import { lateAnswer } from "../offline/weakLine.ts";
import { chapterName, readableBlocks } from "./book.ts";
import { useAiStatus } from "./aiStatusStore.ts";
import { FindBar, VisitActions } from "./find/FindBar.tsx";
import { useFind } from "./find/useFind.ts";
import { blockInHash, copyLink, linkBookId, openLinkedPassage, passageHref, resolvePassage, shareLink } from "./passageLink.ts";
import { isBookmark } from "../../shared/notes.ts";
import { useSession } from "../profiles/session.tsx";
import { openShortcuts } from "../ShortcutsSheet.tsx";
import { keptEntries } from "./notebookEntries.ts";
import { reviewPending } from "../../shared/pdf-review.ts";
import { ReviewWait } from "./ReviewWait.tsx";
import { chapterCache, chapterKey, forgetBookChapters, forgetOldText, loadChapter } from "./chapterCache.ts";
import { HANDOFF_TARGETS, handoffLink, type HandoffLink, type HandoffTarget } from "./handoff.ts";
import type { SentPassage } from "./HandoffCard.tsx";
import { lastAsked, markFreshNote } from "./freshNote.ts";
import { HighlightCard } from "./HighlightCard.tsx";
import { highlightTarget, noteOn, pressOnHighlight, quoteStart } from "./highlights.ts";
import { ChapterList } from "./ChapterList.tsx";
import { ChapterSection } from "./ChapterSection.tsx";
import type { TextActions } from "./ChapterText.tsx";
import { ChapterJump } from "./jump/ChapterJump.tsx";
import { ListenBar } from "./ListenBar.tsx";
import { ReaderDock } from "./ReaderDock.tsx";
import { needsReader } from "./noteSync.ts";
import { NoteSyncStatus } from "./NoteSyncStatus.tsx";
import { LastRead, useLeftPlace } from "./LastRead.tsx";
import { NoticeToast } from "./NoticeToast.tsx";
import { NoteBox, takeUnsaved, type NoteDraft } from "./NoteBox.tsx";
import { Notebook, type NotebookDraft } from "./Notebook.tsx";
import { PASSAGE_GONE, type NotebookSource } from "./notebookSource.ts";
import { useSourceVisits } from "./ask/sourceVisits.ts";
import { useAsks } from "./ask/useAsks.ts";
import { listenBlocks } from "./listenBlocks.ts";
import { lookupTipDone, markLookupTipDone } from "./lookupTip.ts";
import { FinishBook } from "./FinishBook.tsx";
import { blockElement, ensureMounted, pin, subscribeMounts } from "./mountRegistry.ts";
import { ReadingSettings } from "./ReadingSettings.tsx";
import { useCompactReader } from "./readerViewport.ts";
import { SelectionBar } from "./SelectionBar.tsx";
import { SpeedBars, SpeedStage } from "./speed/SpeedReading.tsx";
import { useSpeedReading } from "./speed/useSpeedReading.ts";
import { openedOriginal, openOriginal, uncover } from "./tongue/covered.ts";
import { usePickedWash } from "./tongue/picked.ts";
import { TongueSwitch } from "./tongue/TongueSwitch.tsx";
import { usePageTongue } from "./tongue/usePageTongue.ts";
import { blockOf, putBack, rangeInBlock, setHighlight } from "./textRanges.ts";
import { offsetInBlock } from "./domText.ts";
import { UndoToast } from "./UndoToast.tsx";
import { useChapterFlow } from "./useChapterFlow.ts";
import { lookupStart, useHighlightChoice } from "./useHighlightChoice.ts";
import { useListen } from "./useListen.ts";
import { useCanListen, useNaturalVoice } from "./useNaturalVoice.ts";
import { useNoteMarks } from "./useNoteMarks.ts";
import { useWordMarks } from "../words/useWordMarks.ts";
import { useFriendMarks, whoMarked } from "./friends/friendMarks.ts";
import { useFriends } from "./friends/useFriends.ts";
import { useWords } from "../words/wordsStore.ts";
import { useReaderConnections } from "../connections/useReaderConnections.tsx";
import { readerKey } from "../library/shelfCache.ts";
import { useNotes } from "./useNotes.ts";
import { usePages } from "./usePages.ts";
import { useReadingCount } from "./stats/useReadingCount.ts";
import { useBackCloses } from "./useBackCloses.ts";
import { onBarePaper, useQuietBars } from "./useQuietBars.ts";
import { opensElsewhere, resumeAt, sawPlace } from "./placeStore.ts";
import { blockAtLine, detourIn, eyeLine, READER_INPUT, useReadingPosition } from "./useReadingPosition.ts";
import { WordPopover, type Lookup } from "./WordPopover.tsx";
import { overlayOpen } from "../overlayOpen.ts";
import "./phone.css";

type Props = { bookId: string; chapterId: string | null };

// The bar's icons never change: made once, React skips them when the reader re-renders as the reading position moves.
const ICON = {
  back: <ArrowLeft size={20} aria-hidden />,
  chapters: <List size={20} aria-hidden />,
  notebook: <NotebookPen size={20} aria-hidden />,
  search: <Search size={20} aria-hidden />,
  keys: <Keyboard size={20} aria-hidden />,
  listen: <Headphones size={18} aria-hidden />,
  tools: <SlidersHorizontal size={17} aria-hidden />,
  previous: <ChevronLeft size={22} aria-hidden />,
  next: <ChevronRight size={22} aria-hidden />,
};

/** How long the chapter has left, as an e-reader's footer says it. */
/** Where a highlight's words are, or those of a note being written: as a note or a connection is told it. */
const placeOf = ({ chapterId, blockId, quote, offset }: NotebookDraft): NotebookDraft => ({ chapterId, blockId, quote, offset });

function timeLeft(minutes: number | null): string {
  if (minutes === null) return "";
  return minutes === 0 ? "Less than a minute left in chapter" : `${minutes} min left in chapter`;
}

/** The same, counted in pages, for a reader turning them. */
function pagesLeftText(pages: number): string {
  if (pages === 0) return "Last page";
  return pages === 1 ? "1 page left" : `About ${pages} pages left`;
}

/** `away`: what DeepRead has to be reached for, so that trying again can help; null when it did answer. */
type Problem = { heading: string; message: string; away: "book" | "chapter" | null };

/** What the page says, and its tab is called, when the book or the chapter it opens at could not be shown. */
export function pageProblem(bookError: string | null, chapterError: string | null): Problem | null {
  const message = bookError ?? chapterError;
  if (message === null) return null;
  const away = message !== OFFLINE && message !== NOT_REACHABLE ? null : bookError === null ? "chapter" : "book";
  return { heading: away === "chapter" ? "This chapter is not on this device" : "This book can't be opened", message, away };
}

/** The chapters that open without DeepRead: read on this page, or kept on this device since they were opened. */
export async function chaptersHere(book: Pick<BookDetail, "id" | "chapters">, reader: string, read = bookStore.read): Promise<BookDetail["chapters"]> {
  const here = await Promise.all(
    book.chapters.map(async ({ id }) => chapterCache.has(chapterKey(book.id, id)) || (await read(reader, `/api/books/${book.id}/chapters/${id}`)) !== undefined),
  );
  return book.chapters.filter((_, at) => here[at]);
}

type NotOpenedProps = { problem: Problem; book: BookDetail | null; reader: string; onBackToPassage: (() => void) | null; onRetry: () => void };

/** The page in place of the text. With only this chapter out of reach, the ones that can be read are a tap away. */
function NotOpened({ problem, book, reader, onBackToPassage, onRetry }: NotOpenedProps) {
  const [here, setHere] = useState<BookDetail["chapters"]>([]);
  const [listOpen, setListOpen] = useState(false);
  const chapterAway = problem.away === "chapter";
  useEffect(() => {
    if (!chapterAway || !book) return;
    let current = true;
    void chaptersHere(book, reader).then((found) => current && setHere(found));
    return () => {
      current = false;
    };
  }, [chapterAway, book, reader]);
  const nothing = () => {};
  return (
    <>
      <main className="page-message">
        <h1>{problem.heading}</h1>
        <p role="alert">{problem.message}</p>
        {onBackToPassage && (
          <button type="button" className="button" onClick={onBackToPassage}>Back to passage</button>
        )}
        {problem.away && (
          <button type="button" className="button" onClick={onRetry}>Try again</button>
        )}
        {here.length > 0 && (
          <button type="button" className="quiet-button" aria-haspopup="dialog" onClick={() => setListOpen(true)}>Chapters on this device</button>
        )}
        <Link href="/" className={problem.away ? "quiet-button" : "button"}>
          Back to your books
        </Link>
      </main>
      {listOpen && book && <ChapterList book={{ ...book, chapters: here }} currentId={null} onClose={() => setListOpen(false)}
        bookmarks={[]} bookmarksMissing={null} canRestore={false} onOpenBookmark={nothing} onRemoveBookmark={nothing} onRestore={nothing} />}
    </>
  );
}

/** How long the text is on the page before its reader counts as reading, also when they have touched nothing. */
const LOOKING_MS = 3000;

/** Whether the reader has begun to read, from when on nothing may move the page under them. */
function useBegun(shown: boolean): { current: boolean } {
  const begun = useRef(false);
  useEffect(() => {
    const begin = () => {
      begun.current = true;
    };
    for (const input of READER_INPUT) window.addEventListener(input, begin, { passive: true, capture: true });
    return () => {
      for (const input of READER_INPUT) window.removeEventListener(input, begin, { capture: true });
    };
  }, []);
  useEffect(() => {
    if (!shown) return;
    const timer = window.setTimeout(() => (begun.current = true), LOOKING_MS);
    return () => window.clearTimeout(timer);
  }, [shown]);
  return begun;
}

/**
 * Trying again after a failure opens the book from the start: its details may be what is missing by now, not only the
 * chapter. So does an answer that came after this device's copy was shown (`said`), when it opens the book somewhere else.
 */
export function ReaderPage(props: Props) {
  const [opening, setOpening] = useState<{ tries: number; said: BookDetail | null }>({ tries: 0, said: null });
  const again = (said: BookDetail | null) => setOpening(({ tries }) => ({ tries: tries + 1, said }));
  return <OpenBook key={opening.tries} {...props} said={opening.said} onRetry={() => again(null)} onSaid={again} />;
}

/** The book read start to finish as one flow: chapters follow each other as the reader scrolls. */
function OpenBook({ bookId, chapterId, said, onRetry, onSaid }: Props & { said: BookDetail | null; onRetry: () => void; onSaid: (book: BookDetail) => void }) {
  useEffect(() => { if (new URLSearchParams(location.search).get("perf") !== "1") return; let dispose: (() => void) | undefined; let closed = false; void import("./perf-report.ts").then(({ startPerfReport }) => { if (!closed) dispose = startPerfReport(); }); return () => { closed = true; dispose?.(); }; }, []);
  const prefs = usePrefs();
  const compact = useCompactReader();
  const [detail, setDetail] = useState<BookDetail | null>(null);
  // Ends with the page, and with it whatever a linked passage was still waiting for.
  const opening = useRef(new AbortController());
  const openDetail = useCallback((found: BookDetail) => {
    setError(null);
    if (found.review?.state === "done") forgetBookChapters(found.id);
    setDetail(found);
  }, []);
  const waiting = detail?.review && reviewPending(detail.review) ? detail.review : undefined;
  const book = waiting ? null : detail;
  const [error, setError] = useState<string | null>(null);
  const [tocOpen, setTocOpen] = useState(false);
  const [notebookOpen, setNotebookOpen] = useState(false);
  const [sourceTarget, setSourceTarget] = useState<NotebookSource | null>(null);
  // A linked paragraph is marked only for a moment.
  const [briefMark, setBriefMark] = useState<NotebookSource | null>(null);
  const [, navigate] = useLocation();
  const [word, setWord] = useState<Lookup | null>(null);
  const [selection, setSelection] = useState<Lookup | null>(null);
  // A press on a highlight opens the highlight's own card, not the word's, until the reader asks there for the meaning.
  const [meaningAsked, setMeaningAsked] = useState(false);
  /** The highlight a pressed word lies in, and the one whose card is open: for the press that comes next. */
  const highlightOf = useRef<(lookup: Lookup) => HighlightNote | null>(() => null);
  const openHighlight = useRef<string | null>(null);
  const openedAt = useRef(0);
  // The reader's own note being written at a passage (NoteBox.tsx), and the note it changes if they wrote one there before.
  const [writing, setWriting] = useState<(NoteDraft & { saved?: string; editId?: string }) | null>(null);
  // Until the reader has looked something up, a tip beside the first chapter shows how.
  const [tipOpen, setTipOpen] = useState(() => !lookupTipDone());
  const { allNotes, notes, highlights, reflections, addNote, addHighlight, saveReflection, addBookmark, saveAnswer, keepAnswer, changeWith, removeNote, removed, restoreNote, forgetRemoved, syncState, retryNotes, discardRejectedNotes } = useNotes(bookId, prefs.lang);
  const [undoFocus, setUndoFocus] = useState(false);
  // What takes focus back after Undo, when focus was on it.
  const focusAfterUndo = useRef<string | null>(null);
  const flow = useChapterFlow(bookId, book ? chapterId : null, book);
  // The chapters are on the page only once the book's details are in as well.
  const shown = useMemo(() => (book ? flow.chapters : []), [book, flow.chapters]);
  // Chapters after the one the page opened at arrive below the reader (ChapterText opens them as it nears them).
  const startAt = flow.chapters.findIndex((chapter) => chapter === flow.start);
  const position = useReadingPosition(bookId, chapterId, book, flow.start);
  // Only then a box over the text. Offline, with everything safe in this browser, the top bar says so.
  const noteNeedsAttention = Boolean(book && needsReader(syncState));
  const turning = prefs.layout === "pages";
  const pages = usePages(turning, Boolean(book && flow.start), Boolean(word || selection));
  const quiet = useQuietBars(compact && !turning && Boolean(book));
  // Whether the admin lets readers show translations: asked once for the page, for the Aa menu. Null until known.
  const [readersTranslate, setReadersTranslate] = useState<boolean | null>(null);
  // Whether the admin lets readers hand a passage to an outside chat (Open in ChatGPT): null until known, and offered meanwhile.
  const [readersHandoff, setReadersHandoff] = useState<boolean | null>(null);
  // A passage handed to a chat from the bar: a card beside its paragraph holds the reader's place until the answer is pasted.
  const [sent, setSent] = useState<SentPassage | null>(null);
  // A line at the foot of the window about what just happened ("Prompt copied...").
  const [notice, setNotice] = useState<string | null>(null);
  // Someone else was signed in from another tab: this book stays open, and its reader is told once.
  const { bookNotice } = useSession();
  useEffect(() => {
    if (bookNotice) setNotice(bookNotice);
  }, [bookNotice]);

  // Resolved again as the reader page opens: coming here from the library is when long frames are measured.
  useEffect(() => {
    refreshDeviceTier();
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .translationSettings(bookId)
      .then((settings) => !cancelled && setReadersTranslate(settings.enabled))
      .catch(() => {
        // Unknown, the switch stays usable: the server still refuses a reader it would not translate for.
      });
    return () => {
      cancelled = true;
    };
  }, [bookId]);

  useEffect(() => {
    let cancelled = false;
    api
      .handoffSettings()
      .then((settings) => !cancelled && setReadersHandoff(settings.enabled))
      .catch(() => {
        // Unknown, the button stays: it needs nothing from the server to work.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // The server refused a chapter's translation: the admin has turned it off since. The switch shows why, and the next chapter
  // does not ask again. The reader's own setting stays: another book of theirs may still be translated.
  const refuseTranslation = useCallback(() => {
    setReadersTranslate(false);
  }, []);

  /** A book whose address names a passage is opened as a visit to it, before any of its text is on the page. */
  const arrive = useCallback(
    async (found: BookDetail, signal: AbortSignal) => {
      // First: the linked passage below is looked up in a chapter kept here.
      forgetOldText(found.id, found.textVersion);
      if (!(found.review && reviewPending(found.review))) {
        // A linked chapter this device cannot reach does not stop the book from opening: the reader is told instead.
        const linked = await openLinkedPassage(found, chapterId, signal).catch((error: unknown) => {
          if (signal.aborted || !unreachable(error)) throw error;
          return error as Error;
        });
        if (linked === "missing" || linked instanceof Error) {
          navigate(`/book/${found.id}`, { replace: true });
          setNotice(linked === "missing" ? "That passage is not in this book any more." : linked.message);
        } else if (linked) {
          setSourceTarget(linked.mark);
          if (linked.brief) setBriefMark(linked.mark);
        }
        // With no chapter in the address the book opens at the reader's place.
        if ((chapterId === null || linked === "missing" || linked instanceof Error) && !ofAnotherReader(found)) sawPlace(found.id, found.progress, found.textVersion);
      }
      openDetail(found);
    },
    // The chapter only counts as the page opens.
    [openDetail, navigate],
  );

  const begun = useBegun(flow.start !== undefined);
  // The chapter in the address as the book was opened; none opens it at the reader's place.
  const [address] = useState(chapterId);
  /** What the server says of the book after this device's copy was shown: a newer place wins, until its reader has begun. */
  const saidLate = useEffectEvent(async (shown: BookDetail, late: BookDetail, signal: AbortSignal) => {
    const stays = () => signal.aborted || begun.current || detourIn(history.state, late.id) !== null;
    if (stays() || !opensElsewhere(shown, late, address)) return;
    const place = resumeAt(late.id, late.progress, late.textVersion)?.place;
    // Its chapter first, so the page goes from one text to the other.
    if (place && shown.textVersion === late.textVersion) await loadChapter(late.id, place.chapterId, signal);
    if (stays()) return;
    // This page is gone before its address changes, so it neither follows that nor saves a place there.
    flushSync(() => onSaid(late));
    navigate(`/book/${late.id}${address === null ? "" : `/${address}`}`, { replace: true });
  });
  useEffect(() => {
    const controller = new AbortController();
    opening.current = controller;
    const { signal } = controller;
    (said?.id === bookId ? Promise.resolve(said) : api.getBook(bookId))
      .then((found) => {
        if (signal.aborted) return;
        lateAnswer(found)?.then((late) => saidLate(found, late, signal)).catch(() => {});
        return arrive(found, signal);
      })
      .catch((err: Error) => !signal.aborted && setError(err.message));
    return () => controller.abort();
  }, [bookId, said, arrive]);

  // Everything read aloud, in reading order: listening carries on from one chapter's end into the next one's title.
  const blocks = useMemo(() => listenBlocks(flow.chapters), [flow.chapters]);
  const nextChapter = useMemo(
    () => ({ coming: flow.hasMore, error: flow.nextError, open: flow.loadNext }),
    [flow.hasMore, flow.nextError, flow.loadNext],
  );
  useNaturalVoice(prefs.voice, bookId);
  const canListen = useCanListen();
  const listen = useListen(blocks, prefs.rate, nextChapter);
  const { active: listenActive, stop: stopListen } = listen;
  const listenButton = useRef<HTMLButtonElement>(null);
  const notebookButton = useRef<HTMLButtonElement>(null);
  const playButton = useRef<HTMLButtonElement>(null);
  const focusPlayer = useRef(false);

  // The book restarted at another chapter: open popovers would point into text that is gone.
  // A tip the reader has already used (and that was only fading) goes now, rather than reappearing here.
  useEffect(() => {
    setWord(null);
    setSelection(null);
    setSent(null);
    if (lookupTipDone()) setTipOpen(false);
  }, [flow.start]);

  useEffect(() => {
    setHighlight("dr-word", word?.range ?? null);
    return () => setHighlight("dr-word", null);
  }, [word]);
  // The bar opened on translated words is about their whole paragraphs: those stay washed for as long as it is open.
  usePickedWash(selection?.paragraphs);

  // Visits to a kept passage or to a line under an answer. A line already on screen is marked where it stands, with no visit.
  const visits = useSourceVisits({ bookId, position, mark: sourceTarget, onMark: setSourceTarget, onNotice: setNotice });
  const visiting = position.detour !== null || visits.here;
  const { left: leftPlace, settle: settleLeftPlace } = useLeftPlace(bookId, book?.progress?.left, visiting, sourceTarget);
  const findButton = useRef<HTMLButtonElement>(null);
  const find = useFind({
    book, chapters: flow.chapters, position, mark: sourceTarget, onMark: setSourceTarget,
    onClosed: () => findButton.current?.focus({ preventScroll: true }),
  });
  const finding = find.open;

  // A browser that cannot mark words in the text (Safari before 17.2) shows the paragraph for a moment instead.
  useEffect(() => {
    if (!sourceTarget || !visiting || "highlights" in CSS) return;
    blockElement(sourceTarget.blockId)?.animate([{ background: "var(--found)" }, { background: "transparent" }], { duration: 2_500, easing: "ease-in" });
  }, [sourceTarget, flow.chapters, visiting]);

  // The text a word card or the bar is about, and the passage being visited, stay on the page while they are open:
  // their ranges must not point at rows the chunk window has let go, and the flow must not trim their chapters.
  useEffect(() => {
    pin("lookup", [word, selection].flatMap((lookup) => (lookup ? [{ chapterId: lookup.chapterId, blockId: lookup.blockId }] : [])));
  }, [word, selection]);
  useEffect(() => {
    pin("detour", sourceTarget && visiting ? [{ chapterId: sourceTarget.chapterId, blockId: sourceTarget.blockId }] : []);
  }, [sourceTarget, visiting]);
  useEffect(
    () => () => {
      pin("lookup", []);
      pin("detour", []);
    },
    [],
  );

  const dismiss = useCallback(() => {
    setWord(null);
    setSelection(null);
  }, []);
  // The rows of the text are put in anew when the window crosses the width where notes go to the margin, and when a phone
  // turns out to be slow. That empties every range in them: the word is found again in the new rows, and its card stands by
  // it there. What the reader had selected, the browser has let go of, so its bar goes.
  useEffect(() => {
    const lookup = word ?? selection;
    if (!lookup) return;
    const { range, blockId } = lookup;
    const start = lookupStart(lookup);
    const words = range.toString();
    return subscribeMounts(() => {
      if (range.toString() === words) return;
      if (word && putBack(range, blockId, start, words)) setWord({ ...word });
      else dismiss();
    });
  }, [word, selection, dismiss]);
  const cardOpen = word !== null || selection !== null;
  useBackCloses(cardOpen ? "card" : finding ? "find" : null, cardOpen ? dismiss : find.close);
  const reader = readerKey(useSession().info);
  const connections = useReaderConnections({
    reader, book, chapters: shown, notes: allNotes, compact, onNotice: setNotice,
    onVisit: (passage) => (setNotebookOpen(false), setNotice(null), visits.visitPassage(passage, PASSAGE_GONE)),
    onHighlight: ({ chapterId, blockId, quote, offset = 0 }) => addHighlight({ chapterId, blockId, quote, offset, color: prefs.highlight }),
  });
  const speed = useSpeedReading({ prefs, bookId, chapters: flow.chapters, blocks, nextChapter, listen, busy: cardOpen || tocOpen || notebookOpen || connections.busy, finding });
  useReadingCount({ bookId, book, chapters: shown, listening: listen.playing, pacer: speed.pacer });
  const tongue = usePageTongue({ bookId, reader, chapterId: position.chapterId ?? flow.start?.id, prefs, allowed: readersTranslate !== false, following: listen.active || Boolean(speed.bar), onTurn: dismiss, onTell: setNotice });

  // Painted again as chunks of text come and go on the page (the chunk window), straight from the signal: no render.
  useEffect(() => {
    if (!sourceTarget || !visiting) return;
    // Among the found words, the one the reader is at has to stand out more than a passage visited by itself.
    const name = finding ? "dr-found-now" : "dr-search";
    // In a page in the reader's language alone the passage lies under its translation: that one is opened, also when the
    // translation of a chapter just gone to has not come yet and will cover it.
    if (tongue.view === "only") openOriginal(sourceTarget.blockId);
    const paint = () => setHighlight(name, rangeInBlock(sourceTarget.blockId, { start: sourceTarget.offset, end: sourceTarget.offset + sourceTarget.matchLength }));
    paint();
    const unsubscribe = subscribeMounts(paint);
    return () => {
      unsubscribe();
      setHighlight(name, null);
    };
  }, [sourceTarget, flow.chapters, visiting, finding, tongue.view]);
  // A run of speed reading keeps its bar: Pause and Leave are on it.
  const barsAway = (turning ? pages.barAway : quiet.away) && !tocOpen && !speed.running;
  const aa = <ReadingSettings label={compact ? "Display" : undefined} bookId={bookId} prefs={prefs} readersTranslate={readersTranslate} readIn={tongue.readIn} readersHandoff={readersHandoff} speed={speed.panel} />;

  // Stopping from inside the player must not drop a keyboard reader's focus into the page body.
  const stopListening = useCallback(() => {
    const inPlayer = playButton.current?.closest(".listen-bar")?.contains(document.activeElement);
    stopListen();
    if (inPlayer) listenButton.current?.focus({ preventScroll: true });
  }, [stopListen]);

  // A tap on bare paper brings a phone's bars, or sends them away. One that closed a card or a panel has done its work.
  const toggleBars = turning ? pages.toggleToolbar : quiet.toggle;
  const bars = useRef({ cardOpen, toggle: toggleBars });
  bars.current = { cardOpen, toggle: toggleBars };
  const openAtPress = useRef(false);
  const blank = useCallback(() => {
    dismiss();
    if (compact && !openAtPress.current) bars.current.toggle();
  }, [compact, dismiss]);
  useEffect(() => {
    if (!compact) return;
    const onPress = () => {
      openAtPress.current = bars.current.cardOpen || overlayOpen();
    };
    // In Pages the window's own press handler decides what the margins do.
    const onClick = (event: MouseEvent) => {
      if (!turning && onBarePaper(event.target) && window.getSelection()?.isCollapsed !== false) blank();
    };
    window.addEventListener("pointerdown", onPress, true);
    window.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("pointerdown", onPress, true);
      window.removeEventListener("click", onClick);
    };
  }, [blank, compact, turning]);

  // Escape closes the topmost thing: a popover first, then the search, then a run of speed reading or its card, then the player.
  // The chapter list is a modal dialog that closes itself and puts focus back, so it is left to do that.
  const onEscape = useEffectEvent(() => {
    if (tocOpen || overlayOpen()) return;
    if (word || selection) dismiss();
    else if (finding) find.escape();
    else if (openedOriginal()) openOriginal(null);
    else if (!speed.escape() && listenActive) stopListening();
  });
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onEscape();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // A press anywhere outside the word card or the Explain bar closes it, like any popover: the margin, a gap
  // between paragraphs, a title, the top bar. A press on the book text is left to ChapterText, which opens the
  // next word or selection there, or closes them, once the press ends.
  useEffect(() => {
    if (!word && !selection) return;
    const onPointerDown = (event: PointerEvent) => {
      if (event.button !== 0 || !(event.target instanceof Element)) return;
      if (event.target.closest(".word-popover, .selection-bar, [data-block]")) return;
      dismiss();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [dismiss, word, selection]);

  // A keyboard reader who starts listening lands on the player, so Pause and Next are right there.
  useEffect(() => {
    if (!focusPlayer.current || !playButton.current) return;
    focusPlayer.current = false;
    playButton.current.focus();
  });

  const closeTip = useCallback(() => {
    markLookupTipDone();
    setTipOpen(false);
  }, []);

  // A word looked up or an explanation asked for means the tip has done its job. A mere selection does not:
  // the reader may still be adjusting it with the handles.
  const handleWord = useCallback((lookup: Lookup) => {
    markLookupTipDone();
    setSelection(null);
    // A second press on a highlight closes the card the first one opened; a double-click is one press (highlights.ts).
    const next = pressOnHighlight(openHighlight.current, highlightOf.current(lookup)?.id ?? null, performance.now() - openedAt.current);
    if (next === "keep") return;
    if (next === "close") return setWord(null);
    setMeaningAsked(false);
    openedAt.current = performance.now();
    setWord(lookup);
  }, []);

  const handleSelect = useCallback((lookup: Lookup) => {
    setWord(null);
    setSelection(lookup);
  }, []);

  // A keyboard reader's focus was on the card's Remove button, which is gone: it goes to Undo, not the page body.
  const closeNote = useCallback(
    (id: string, byKeyboard: boolean) => {
      setUndoFocus(byKeyboard);
      removeNote(id);
    },
    [removeNote],
  );

  // Removed in the Notebook, where Undo is in the entry's own row: when the Notebook closes, the keyboard goes back to its button.
  const closeEntry = useCallback((id: string) => closeNote(id, false), [closeNote]);

  // The reader's own questions: the kept ones and, in this page's memory only, the ones not answered yet.
  const aiStatus = useAiStatus();
  const askModels = aiStatus?.ask;
  const { asks, latest: latestNoteId, actions: askActions, onAskAloud } = useAsks({ bookId, lang: prefs.lang, notes: allNotes, changeWith, book, onRemoveKept: closeNote, onOpenSource: visits.openSource, models: askModels });
  // A question asked aloud from the player is answered by the reader's AI helper: without one the player has no microphone.
  const helped = Boolean(aiStatus?.active);
  const listenAsks = useMemo(() => (helped ? { asks, onAskAloud, onRemove: askActions.onRemove } : undefined), [helped, asks, onAskAloud, askActions]);
  useNoteMarks(notes, highlights, shown, asks);
  useWordMarks(useWords(reader).list, bookId, shown);
  const friends = useFriends(book ? bookId : null);
  useFriendMarks(friends.friends, shown);

  /**
   * Puts the removed note back. Focus on Undo goes back to the note's Remove button, as if it had never gone, or, for a
   * highlight, to its paragraph, where the reader was.
   */
  function undoRemove() {
    if (removed && document.activeElement?.closest(".toast")) {
      // The paragraph may be in a chunk that is only a placeholder by now: it is brought back before focus goes to it.
      if (removed.mode === "highlight") uncover(ensureMounted(removed.chapterId, removed.blockId));
      focusAfterUndo.current =
        removed.mode === "highlight"
          ? `[data-block="${CSS.escape(removed.blockId)}"]`
          : `[data-note="${removed.id}"] button[aria-label="Remove note"]`;
    }
    restoreNote();
  }

  useEffect(() => {
    if (!focusAfterUndo.current) return;
    document.querySelector<HTMLElement>(focusAfterUndo.current)?.focus();
    focusAfterUndo.current = null;
  });

  /** The link that hands a passage to the reader's chosen chat, built from the page alone: the chapter, its paragraph and the one before. */
  const handoffFor = useCallback(
    (chapterId: string, blockId: string, quote: string): HandoffLink | null => {
      if (!book || readersHandoff === false) return null;
      const chapter = flow.chapters.find((item) => item.id === chapterId);
      if (!chapter) return null;
      const blocks = readableBlocks(chapter).filter((block) => block.type !== "image");
      const at = blocks.findIndex((block) => block.id === blockId);
      const block = blocks[at];
      if (!block) return null;
      const before = blocks.slice(0, at).findLast((item) => item.type === "paragraph")?.text ?? null;
      return handoffLink(prefs.handoff, { bookTitle: book.title, author: book.author, chapterTitle: chapter.title, language: LANGUAGES[prefs.lang], before, paragraph: block.text, selection: quote });
    },
    [book, readersHandoff, flow.chapters, prefs.handoff, prefs.lang],
  );
  const noteHandoff = useCallback((note: QuestionNote) => handoffFor(note.chapterId, note.blockId, note.quote), [handoffFor]);

  /** Said once the prompt is on the clipboard, or could not be: the chat may open with an empty box. */
  const sentNotice = useCallback((link: HandoffLink, copied: Promise<boolean>) => {
    const { name, open } = HANDOFF_TARGETS[link.target];
    void copied.then((ok) =>
      setNotice(
        !ok
          ? "The prompt could not be copied."
          : link.target === "copy"
            ? "Prompt copied. Paste it into your chat."
            : !open
              ? `Prompt copied. ${name} cannot take it from a link: paste it into its box (⌘V or Ctrl+V, or long-press and Paste), then send.`
              : "Prompt copied. Paste it if the chat opens empty.",
      ),
    );
  }, []);
  const clearNotice = useCallback(() => setNotice(null), []);
  // Picked from the control's menu, on the bar or a card: kept with the reading preferences, so every control follows.
  const chooseHandoff = useCallback((target: HandoffTarget) => setPrefs({ handoff: target }), []);

  /** Where a question's passage starts in its paragraph, for a reflection kept on it; found again for a question saved before offsets were. */
  const anchorOf = useCallback(
    (note: QuestionNote): number => {
      if (note.offset !== undefined) return note.offset;
      const chapter = flow.chapters.find((item) => item.id === note.chapterId);
      return (chapter && quoteStart(readableBlocks(chapter), note.blockId, note.quote, 0)?.offset) ?? 0;
    },
    [flow.chapters],
  );
  const deeper = useCallback(
    (note: QuestionNote) => addNote({ chapterId: note.chapterId, blockId: note.blockId, quote: note.quote, mode: "deep", ...(note.offset === undefined ? {} : { offset: note.offset }) }),
    [addNote],
  );
  const saveNoteReflection = useCallback(
    (note: QuestionNote, text: string) => {
      saveReflection({ chapterId: note.chapterId, blockId: note.blockId, quote: note.quote, offset: anchorOf(note) }, text);
      setNotice("Answer saved to notebook.");
    },
    [saveReflection, anchorOf],
  );
  const closeSent = useCallback(() => setSent(null), []);
  const saveSent = useCallback(
    (passage: SentPassage, text: string) => {
      saveReflection({ chapterId: passage.chapterId, blockId: passage.blockId, quote: passage.quote, offset: passage.offset }, text);
      setSent(null);
      setNotice("Answer saved to notebook.");
    },
    [saveReflection],
  );

  const actions = useMemo<TextActions>(
    () => ({
      onWord: handleWord,
      onSelect: handleSelect,
      onDismiss: dismiss,
      onBlank: blank,
      onCloseNote: closeNote,
      onSaveAnswer: saveAnswer,
      onKeepAnswer: keepAnswer,
      onDeeper: deeper,
      handoffFor: noteHandoff,
      onSent: sentNotice,
      onChooseHandoff: chooseHandoff,
      onSaveReflection: saveNoteReflection,
      onCloseSent: closeSent,
      onSaveSent: saveSent,
    }),
    [handleWord, handleSelect, dismiss, blank, closeNote, saveAnswer, keepAnswer, deeper, noteHandoff, sentNotice, chooseHandoff, saveNoteReflection, closeSent, saveSent],
  );

  const selectionDraft = useMemo<NotebookDraft | null>(() => {
    if (!selection) return null;
    const chapter = flow.chapters.find((item) => item.id === selection.chapterId);
    if (!chapter) return null;
    const source = quoteStart(readableBlocks(chapter), selection.blockId, selection.text, lookupStart(selection));
    return source ? { chapterId: chapter.id, blockId: source.blockId, quote: selection.text, offset: source.offset } : null;
  }, [selection, flow.chapters]);

  const markedBy = useMemo(() => whoMarked(friends.friends, shown, selectionDraft), [friends.friends, shown, selectionDraft]);

  /** A card opens at the passage for the reader's own question, and the bar goes. */
  function ask() {
    if (!selectionDraft) return;
    markLookupTipDone();
    askActions.onAsk(selectionDraft);
    closeLookup();
  }

  function explain(mode: ExplainMode) {
    if (!selection) return;
    markLookupTipDone();
    addNote({ chapterId: selection.chapterId, blockId: selection.blockId, quote: selection.text, mode,
      ...(selectionDraft ? { offset: selectionDraft.offset } : {}) });
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }

  // The bar's chat link, for the selection as it stands.
  const selectionHandoff = useMemo(() => (selection ? handoffFor(selection.chapterId, selection.blockId, selection.text) : null), [selection, handoffFor]);

  /** The passage is off to the chat: the bar goes, and a card beside the paragraph waits for the answer. */
  function sendFromBar(link: HandoffLink, copied: Promise<boolean>) {
    sentNotice(link, copied);
    markLookupTipDone();
    if (selectionDraft) setSent({ ...selectionDraft, target: link.target });
    window.getSelection()?.removeAllRanges();
    setSelection(null);
  }

  // A highlight made, changed or removed closes the bar or the card that offered it, as Explain does.
  const closeLookup = useCallback(() => {
    window.getSelection()?.removeAllRanges();
    dismiss();
  }, [dismiss]);
  const highlighting = { highlights, addHighlight, removeNote };
  const selectionHighlight = useHighlightChoice(selection, flow.chapters, highlighting, closeLookup);
  const wordHighlight = useHighlightChoice(word, flow.chapters, highlighting, closeLookup);
  const highlightAt = useCallback(
    (lookup: Lookup | null): HighlightNote | null => {
      const chapter = lookup && flow.chapters.find((item) => item.id === lookup.chapterId);
      return chapter ? (highlightTarget(readableBlocks(chapter), highlights, { blockId: lookup.blockId, quote: lookup.text, from: lookupStart(lookup) })?.around ?? null) : null;
    },
    [flow.chapters, highlights],
  );
  const pressedHighlight = useMemo(() => highlightAt(word), [highlightAt, word]);
  const highlightCard = word && pressedHighlight && !meaningAsked ? { range: word.range, word: word.text, highlight: pressedHighlight } : null;
  useEffect(() => {
    highlightOf.current = highlightAt;
    openHighlight.current = highlightCard?.highlight.id ?? null;
  });

  /** Opens the small box at a passage for the reader's own note on it, or with the note they wrote there before. */
  function writeNote(at: NotebookDraft) {
    closeLookup();
    // The box is at this passage already.
    if (writing && writing.blockId === at.blockId && writing.offset === at.offset && writing.quote === at.quote) return;
    // One box is on the page: words typed in the one that goes are kept as its note.
    const typed = writing && takeUnsaved(writing.id, writing.saved);
    if (writing && typed) {
      saveReflection(placeOf(writing), typed, writing.editId);
      setNotice("The note you were writing was saved.");
    }
    const old = noteOn(reflections, at);
    // An id of its own, not the old note's: the cards beside the text fold for what was asked last (cardFold.ts).
    const id = crypto.randomUUID();
    markFreshNote(id);
    setWriting({ ...at, id, saved: old?.text, editId: old?.id });
  }
  const saveWritten = useCallback(
    (text: string) => {
      if (!writing) return;
      saveReflection(placeOf(writing), text, writing.editId);
      setWriting(null);
      setNotice("Note saved to notebook.");
    },
    [writing, saveReflection],
  );
  const cancelWritten = useCallback(() => setWriting(null), []);
  const writingLatest = writing !== null && lastAsked() === writing.id;
  // Beside its paragraph, in the place of a connected passage's card while it is open: the page puts one card there.
  const noteBox = useMemo(
    () => writing && { chapterId: writing.chapterId, blockId: writing.blockId, node: <NoteBox key={writing.id} draft={writing} saved={writing.saved} latest={writingLatest} onSave={saveWritten} onCancel={cancelWritten} /> },
    [writing, writingLatest, saveWritten, cancelWritten],
  );
  const besideCard = noteBox ?? connections.beside;

  function bookmark() {
    if (!selectionDraft) return;
    markLookupTipDone();
    addBookmark(selectionDraft);
    setNotice("Bookmark added.");
    closeLookup();
  }

  function connect() {
    if (!selectionDraft) return;
    markLookupTipDone();
    connections.connect(selectionDraft);
    closeLookup();
  }

  const session = useSession().info;
  /** Copies or shares the selection's paragraph as an address anyone who can read the book may open. */
  function sendLink(how: "copy" | "share") {
    if (!selection || !book) return;
    const me = session?.mode === "profiles" ? (session.session?.profile.id ?? null) : null;
    const url = `${location.origin}${passageHref(linkBookId(book.id, me), selection.chapterId, selectionDraft?.blockId ?? selection.blockId)}`;
    // Called while the press still counts as the reader's: browsers refuse the clipboard and share sheet after it.
    void (how === "copy" ? copyLink(url) : shareLink(url, book.title)).then((said) => said && setNotice(said));
    closeLookup();
  }

  const bookmarks = useMemo(() => (book ? keptEntries(allNotes, book.chapters).filter(isBookmark) : []), [allNotes, book]);

  function reflect() {
    if (!selectionDraft) return;
    markLookupTipDone();
    writeNote(selectionDraft);
  }

  /** Whoever starts listening from the keyboard should find the player under their fingers. */
  function rememberKeyboardStart() {
    focusPlayer.current = document.activeElement?.matches(":focus-visible") ?? false;
  }

  function listenFrom(lookup: Lookup) {
    rememberKeyboardStart();
    listen.startAt(lookup.blockId, lookupStart(lookup));
    window.getSelection()?.removeAllRanges();
    dismiss();
  }

  function listenFromView() {
    // Past the last text on the page, that text: the voice goes on from it into the next chapter.
    const start = blockAtLine(blocks) ?? blocks.at(-1);
    if (!start) return;
    rememberKeyboardStart();
    listen.startAtLine(start.id, eyeLine());
  }

  /** From the player, whose button for it goes once the voice is where the reader is: the focus stays in the player. */
  function listenHere() {
    listenFromView();
    playButton.current?.focus({ preventScroll: true });
  }

  // Painted as long as the visit, but a linked paragraph fades from the page's attention after a few seconds.
  useEffect(() => {
    if (!briefMark || sourceTarget !== briefMark || !flow.start) return;
    const timer = window.setTimeout(() => setSourceTarget(null), 5_000);
    return () => window.clearTimeout(timer);
  }, [briefMark, sourceTarget, flow.start]);

  // A passage address typed or pasted over this book's own: only the part after # changes, so the page does not reload.
  const visitLinked = useEffectEvent(() => {
    const blockId = blockInHash(location.hash);
    const linkedChapter = location.pathname.split("/")[3];
    // Back and Forward come here too: those pages of history have their state, and no address keeps its #.
    if (!blockId || !book || history.state !== null) return position.backFromVisit();
    const held = position.holdForLink();
    if (!held) return;
    const signal = opening.current.signal;
    const giveUp = (said: string) => {
      if (signal.aborted) return;
      setNotice(said);
      held.giveUp();
    };
    const known = book.chapters.some((item) => item.id === linkedChapter);
    void (known ? loadChapter(bookId, linkedChapter!, signal) : Promise.resolve(null)).then(
      (chapter) => {
        if (signal.aborted) return;
        const passage = chapter && resolvePassage(chapter, blockId);
        if (!passage || !position.visitPlace(passage, { replace: true })) return giveUp("That passage is not in this book any more.");
        setSourceTarget(passage);
        setBriefMark(passage);
      },
      (error: unknown) => giveUp(unreachable(error) ? (error as Error).message : "That passage could not be opened. Try the link again."),
    );
  });
  useEffect(() => {
    const changed = () => visitLinked();
    // popstate comes before the browser scrolls to the passage, and capturing hears it before the router does.
    window.addEventListener("popstate", changed, true);
    return () => window.removeEventListener("popstate", changed, true);
  }, []);

  function openNotebook() {
    setNotebookOpen(true);
  }

  function toggleListening() {
    if (listen.active) stopListening();
    else listenFromView();
  }

  const problem = pageProblem(error, flow.error);
  // The player and the search stand where the footer and the page's own buttons are.
  const footTaken = listen.active || finding;
  const currentTitle = book && position.chapterId ? chapterName(book, position.chapterId) : undefined;
  // The tab and the history menu name the book and the chapter being read, so several tabs do not look alike.
  // Memoized: it segments both titles into letters, and the reader re-renders as the reading position moves.
  const documentTitle = useMemo(
    () => (problem ? `${problem.heading} - ${APP_NAME}` : readerTitle(book?.title, currentTitle)),
    [problem?.heading, book?.title, currentTitle],
  );
  useDocumentTitle(documentTitle);

  if (detail && waiting) {
    return <ReviewWait book={detail} review={waiting} shared={Boolean(detail.sharedBy)} onReady={(found) => void arrive(found, opening.current.signal).catch((err: Error) => !opening.current.signal.aborted && setError(err.message))} />;
  }

  if (problem) {
    return <NotOpened problem={problem} book={book} reader={reader} onRetry={onRetry}
      onBackToPassage={flow.error && position.detour?.returning ? position.cancelReturn : null} />;
  }

  // At the thumb's corner of a phone; on a computer with the other things to do with the page, beside Listen.
  const tongueSwitch = book && tongue.control && <TongueSwitch lang={prefs.lang} {...tongue.control} />;

  return (
    <div className="reader" data-compact={compact || undefined} data-side={tongue.side ? "" : undefined} data-bars={compact && (barsAway || finding) ? "away" : undefined}>
      <header className={barsAway ? "topbar topbar-away" : "topbar"}>
        {speed.bar ? <SpeedBars speed={speed} place="top" settings={compact ? null : aa} title={book?.title} /> : (
          <>
            <Link href="/" className="icon-button" aria-label="Back to your books" title="Back to your books">
              {ICON.back}
            </Link>
            {!compact && (
              <button type="button" className="icon-button" aria-label="Chapters" title="Chapters" aria-expanded={tocOpen} onClick={() => setTocOpen(true)}>
                {ICON.chapters}
              </button>
            )}
            {/* Put the hover title on the spans so a screen reader hears the book name once. */}
            <h1 className="topbar-title">
              <span className="topbar-book" title={[book?.title, currentTitle].filter(Boolean).join(" · ")}>{book?.title ?? ""}</span>
              {currentTitle && (
                <span className="topbar-chapter" aria-hidden title={[book?.title, currentTitle].filter(Boolean).join(" · ")}>
                  <span className="topbar-dot"> {"\u00b7"} </span>
                  {currentTitle}
                </span>
              )}
            </h1>
            {/* Always there, so a screen reader hears it as it changes; with nothing to say it takes no room. */}
            {compact && book && (
              <span className="topbar-offline" role="status">
                {syncState.phase === "offline" && !noteNeedsAttention && <><CloudOff size={16} aria-hidden /><span className="visually-hidden">Waiting for connection</span></>}
              </span>
            )}
            {book && (
              <span className="topbar-percent" aria-hidden>
                {position.percent}%
              </span>
            )}
            {compact && tongueSwitch}
            {!compact && (
              <div className="topbar-tools">
                <section className="topbar-actions">
                  {book && !noteNeedsAttention && <NoteSyncStatus quiet state={syncState} onRetry={retryNotes} onDiscard={discardRejectedNotes} />}
                  {book && (
                    <button ref={notebookButton} type="button" className="icon-button" aria-label="Notebook" title="Notebook" onClick={openNotebook}>
                      {ICON.notebook}
                    </button>
                  )}
                  {book && (
                    <button ref={findButton} type="button" className="icon-button" aria-label="Find in this book" title="Find in this book (/)" aria-keyshortcuts="/ Control+f Meta+f" aria-expanded={finding} onClick={() => (finding ? find.close() : find.show())}>
                      {ICON.search}
                    </button>
                  )}
                  <button type="button" className="icon-button" aria-label="Keyboard shortcuts" title="Keyboard shortcuts (?)" aria-keyshortcuts="?" onClick={openShortcuts}>
                    {ICON.keys}
                  </button>
                  {tongueSwitch}
                  {canListen && (
                    <button
                      ref={listenButton}
                      type="button"
                      className="quiet-button topbar-listen"
                      title={listen.active ? "Stop listening" : "Listen to this book"}
                      aria-label={listen.active ? "Stop listening" : "Listen"}
                      onClick={toggleListening}
                      aria-pressed={listen.active}
                    >
                      {ICON.listen}
                      Listen
                    </button>
                  )}
                </section>
                {aa}
              </div>
            )}
          </>
        )}
        {book && (
          <div
            className="reading-progress"
            role="progressbar"
            aria-label="Read so far"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={position.percent}
          >
            <span style={{ width: `${position.percent}%` }} />
          </div>
        )}
      </header>

      {compact && book && (
        <ReaderDock
          away={barsAway || finding}
          listen={canListen ? { active: listen.active, button: listenButton, onPress: toggleListening } : undefined}
          findButton={findButton}
          finding={finding}
          notebookButton={notebookButton}
          tocOpen={tocOpen}
          onChapters={() => setTocOpen(true)}
          onFind={find.show}
          onNotebook={openNotebook}
          settings={aa}
          bar={speed.bar && <SpeedBars speed={speed} place="dock" settings={aa} />}
        />
      )}

      <SpeedStage speed={speed} />
      {finding && book && <FindBar find={find} position={position} reading={bookId} />}

      {(noteNeedsAttention || (position.detour && !finding)) && (
        <div className="reader-overlays">
          {noteNeedsAttention && <NoteSyncStatus state={syncState} onRetry={retryNotes} onDiscard={discardRejectedNotes} />}
          {position.detour && !finding && (
            <section className="reading-detour" aria-label="Source visit">
              <p>Visiting a passage</p>
              {position.detourError && <p className="inline-error" role="alert">{position.detourError}</p>}
              <VisitActions position={position} onReadHere={visits.readHere} />
            </section>
          )}
        </div>
      )}

      {book && flow.start && <LastRead book={book} start={flow.start} visiting={visiting} quiet={footTaken || noteNeedsAttention || Boolean(speed.bar || word || selection)} left={leftPlace} here={position.chapterId} onSettle={settleLeftPlace} onOpen={(passage) => visits.visitPassage(passage, PASSAGE_GONE)} />}

      {/* Right after the top bar in the page order, so a keyboard reader reaches it in a Tab or two. It is fixed to the window, so it looks the same. */}
      {listen.active && <ListenBar listen={listen} rate={prefs.rate} playRef={playButton} onListenHere={listenHere} onStop={stopListening} ask={listenAsks} />}

      {tocOpen && book && <ChapterList book={book} currentId={position.chapterId ?? chapterId} onClose={() => setTocOpen(false)}
        bookmarks={bookmarks}
        // Notes are not kept for offline reading, so without this the saved bookmarks would look gone, also beside one just added.
        bookmarksMissing={syncState.phase === "offline" ? (navigator.onLine === false ? OFFLINE : NOT_REACHABLE) : null}
        canRestore={removed?.mode === "bookmark"}
        onOpenBookmark={(mark) => visits.visitPassage(mark, "That passage is not in this book any more.")}
        onRemoveBookmark={removeNote}
        onRestore={restoreNote}
      />}
      {notebookOpen && book && <Notebook
        book={book}
        entries={allNotes}
        initialDraft={null}
        removed={removed}
        syncState={syncState}
        connections={connections.notebook}
        friends={friends}
        actions={{ saveReflection, remove: closeEntry, restore: restoreNote, openSource: visits.openPassage, retry: retryNotes, discard: discardRejectedNotes }}
        onClose={() => { setNotebookOpen(false); notebookButton.current?.focus({ preventScroll: true }); }}
      />}

      <main className="page" inert={speed.flash} style={{ paddingBottom: listen.active ? "calc(9rem + var(--foot))" : finding ? "calc(4rem + var(--foot))" : undefined }}>
        {!book || !flow.start ? (
          <p className="page-wait">Opening the chapter...</p>
        ) : (
          <>
            {flow.previousError ? (
              <p className="flow-back">
                <span className="inline-error">
                  {flow.previousError}{" "}
                  <button type="button" className="link-button" onClick={flow.loadPrevious}>
                    Try again
                  </button>
                </span>
              </p>
            ) : (
              flow.hasEarlier && (
                <p ref={flow.topSentinel} className="flow-back">
                  {flow.loadingPrevious ? "Opening the previous chapter..." : ""}
                </p>
              )
            )}
            {flow.chapters.map((chapter, index) => (
              <ChapterSection
                key={chapter.id}
                ahead={startAt >= 0 && index > startAt}
                chapter={chapter}
                book={book}
                notes={notes}
                highlights={highlights}
                reflections={reflections} onSaveThought={saveReflection}
                lang={prefs.lang}
                actions={actions}
                asks={asks}
                latestNoteId={latestNoteId}
                askActions={askActions}
                onDismissTip={chapter === flow.start && tipOpen ? closeTip : undefined}
                translate={tongue.on}
                view={tongue.view}
                side={tongue.side}
                resting={tongue.resting}
                translateNow={chapter.id === (position.chapterId ?? flow.start?.id)}
                onTranslationRefused={refuseTranslation}
                sent={sent?.chapterId === chapter.id ? sent : null}
                under={speed.under?.chapterId === chapter.id ? speed.under : null}
                beside={besideCard?.chapterId === chapter.id ? besideCard : null}
              />
            ))}
            {flow.nextError ? (
              <p className="flow-end">
                <span className="inline-error">
                  {flow.nextError}{" "}
                  <button type="button" className="link-button" onClick={flow.loadNext}>
                    Try again
                  </button>
                </span>
              </p>
            ) : flow.hasMore ? (
              <p ref={flow.sentinel} className="flow-end">
                {flow.loadingNext ? "Opening the next chapter..." : ""}
              </p>
            ) : (
              <section className="flow-end" aria-labelledby="book-end-title">
                <div className="book-end">
                  <h2 id="book-end-title">End of the book</h2>
                  <p>You have reached the end of {book.title}.</p>
                  <div className="book-end-actions">
                    <FinishBook bookId={book.id} status={book.readingStatus} />
                    <Link href="/" className="quiet-button">
                      <ArrowLeft size={18} aria-hidden /> Back to your books
                    </Link>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </main>

      {turning && book && (
        <>
          {pages.barAway && !speed.running && compact && (
            <button type="button" className="page-toolbar-reveal" aria-label="Reading tools" onClick={pages.showToolbar}>
              <span>{currentTitle}</span>
              {ICON.tools}
            </button>
          )}
          {pages.barAway && !speed.running && !compact && (
            <div className="page-toolbar-reveal">
              <span title={currentTitle ?? undefined}>{currentTitle}</span>
              <button type="button" className="quiet-button" onClick={pages.showToolbar}>
                {ICON.tools} Reading tools
              </button>
            </div>
          )}
          <nav className={`page-turn-controls${footTaken ? "" : " reading-footer page-turn-dock"}`} aria-label="Page navigation">
            <button type="button" className="page-turn-button page-turn-previous" aria-label="Previous page" title="Previous page (←)" aria-keyshortcuts="ArrowLeft PageUp" disabled={!pages.canPrevious} onClick={pages.previous}>
              {ICON.previous}<span className="page-turn-label">Previous</span>
            </button>
            {!footTaken && (
              <div className="page-turn-status">
                <p>{position.completed ? "End of the book" : pages.left !== null ? <>{pagesLeftText(pages.left)}<span className="page-turn-where"> in chapter</span></> : "Reading chapter"}</p>
                <span>{position.percent}% of book</span>
                <span className="page-turn-track" aria-hidden><span style={{ width: `${position.percent}%` }} /></span>
              </div>
            )}
            <button type="button" className="page-turn-button page-turn-next" aria-label="Next page" title="Next page (→)" aria-keyshortcuts="ArrowRight PageDown" disabled={!pages.canNext} onClick={pages.next}>
              <span className="page-turn-label">Next</span>{ICON.next}
            </button>
          </nav>
        </>
      )}

      {/* Scroll mode keeps its quiet time estimate; Pages includes progress in its navigation dock. */}
      {book && !footTaken && !turning && (
        <footer className="reading-footer" aria-hidden>
          <p className="reading-footer-line">
            <span>{position.completed ? "End of the book" : timeLeft(position.minutesLeft)}</span>
            {/* A wider window has it in the top bar, which is always there. */}
            {compact && <span>{position.percent}%</span>}
          </p>
        </footer>
      )}

      {/* Pages turns a page at a time: nothing scrolls fast there. */}
      {book && !turning && <ChapterJump on={!word && !selection && !finding && !speed.running && !tocOpen && !notebookOpen} />}

      {/* Paper over the top margin and over the bottom of the page from the first line that does not fit whole,
          so a page never shows a line cut in half. */}
      {pages.end !== null && (
        <>
          <div className="page-mask page-mask-top" aria-hidden />
          <div className="page-mask page-mask-bottom" style={{ top: pages.end }} aria-hidden />
        </>
      )}

      {/* Always on the page, so a screen reader hears "Note removed" the moment it appears. While the Notebook is over
          the page it says what was removed itself, in the row or the note it went from: Undo is offered here once it is closed. */}
      <div role="status">
        {!notebookOpen && connections.toast}
        {!notebookOpen && !connections.toast && removed && (
          <UndoToast
            key={removed.id}
            message={removed.mode === "highlight" ? "Highlight removed" : removed.mode === "bookmark" ? "Bookmark removed" : removed.mode === "ask" ? "Question removed" : "Note removed"}
            autoFocus={undoFocus}
            onUndo={undoRemove}
            onTimeout={forgetRemoved}
          />
        )}
        {!connections.toast && !removed && notice && <NoticeToast message={notice} onTimeout={clearNotice} />}
      </div>
      {connections.overlay}

      {highlightCard && wordHighlight && (
        <HighlightCard
          key={highlightCard.highlight.id}
          press={highlightCard}
          note={noteOn(reflections, highlightCard.highlight)}
          compact={compact}
          choice={wordHighlight}
          onNote={() => writeNote(placeOf(highlightCard.highlight))}
          onConnect={() => {
            connections.connect(placeOf(highlightCard.highlight));
            closeLookup();
          }}
          onMeaning={() => setMeaningAsked(true)}
          onClose={dismiss}
        />
      )}
      {word && !highlightCard && (
        <WordPopover
          key={`${word.blockId}-${offsetInBlock(blockOf(word.range.startContainer), word.range.startContainer, word.range.startOffset)}-${word.text}`}
          lookup={word}
          bookId={bookId}
          bookTitle={book?.title ?? ""}
          chapterTitle={flow.chapters.find((chapter) => chapter.id === word.chapterId)?.title ?? ""}
          lang={prefs.lang}
          onListenFromHere={() => listenFrom(word)}
          onClose={dismiss}
          highlight={pressedHighlight ? undefined : wordHighlight}
        />
      )}
      {selection && (
        <SelectionBar
          compact={compact}
          range={selection.range}
          lang={prefs.lang}
          autoFocus={selection.via === "keyboard"}
          touch={selection.via === "touch"}
          onExplain={explain}
          onAsk={selectionDraft ? ask : undefined}
          onListen={() => listenFrom(selection)}
          onReflect={selectionDraft ? reflect : undefined}
          onConnect={selectionDraft ? connect : undefined}
          onBookmark={selectionDraft ? bookmark : undefined}
          onCopyLink={() => sendLink("copy")}
          onShare={() => sendLink("share")}
          highlight={selectionHighlight}
          markedBy={markedBy}
          handoff={selectionHandoff}
          onSent={sendFromBar}
          onChooseHandoff={chooseHandoff}
        />
      )}
    </div>
  );
}
