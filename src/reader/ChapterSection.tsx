import { memo, useMemo, useState } from "react";
import { LANGUAGES, type AskNote, type BookDetail, type Chapter, type HighlightNote, type LangCode, type QuestionNote, type ReflectionNote } from "../../shared/types.ts";
import { ChapterAsk } from "./ask/ChapterAsk.tsx";
import { askHere, type AskActions } from "./ask/useAsks.ts";
import { chapterPosition, kindOf, minutes, readableBlocks, repeatedChapterTitle } from "./book.ts";
import { ChapterPreview } from "./ChapterAid.tsx";
import { ChapterClosing } from "./ChapterClosing.tsx";
import { ChapterText, formattedText, type TextActions, type UnderBlock } from "./ChapterText.tsx";
import { ChapterFootnotes } from "./Footnotes.tsx";
import type { SentPassage } from "./HandoffCard.tsx";
import { titleId } from "./listenBlocks.ts";
import { LookupTip } from "./LookupTip.tsx";
import { lastTextBlock } from "./notebookSource.ts";
import { OriginalPage } from "./OriginalPage.tsx";
import { ChapterPause, NextChapter, type SaveThought } from "./pause/ChapterPause.tsx";
import { resumeAt } from "./placeStore.ts";
import { Recap } from "./recap/Recap.tsx";
import { useTellChapterTongue } from "./tongue/bookTongue.ts";
import { TONGUES, type PageView } from "./tongue/pageView.ts";
import { inPairs } from "./tongue/sideBySide.ts";
import { useChapterTranslation } from "./useChapterTranslation.ts";
import { useChapterTranslationEligibility } from "./useChapterTranslationEligibility.ts";

type Props = {
  chapter: Chapter;
  book: BookDetail;
  notes: QuestionNote[];
  /** The book's highlights, for the line after the chapter. The same array until one changes, so the memo holds. */
  highlights: HighlightNote[];
  /** The reader's own words on the book, for the pause after the chapter, and how one is kept. As `highlights`: the same array until one changes. */
  reflections: ReflectionNote[];
  onSaveThought: SaveThought;
  lang: LangCode;
  actions: TextActions;
  /** The reader's own questions for the whole book, drafts too. As `notes`: the same array until a note or a draft changes. */
  asks?: AskNote[];
  /** The card of either kind that was asked for last. */
  latestNoteId?: string;
  /** What their cards can do, the same for every chapter. Without it the chapter offers no questions. */
  askActions?: AskActions;
  /** Shows the how-to-look-things-up tip above the text; closing it calls this. */
  onDismissTip?: () => void;
  /** The chapter is made in `lang` too (the reader's choice under Read in). */
  translate: boolean;
  /** How the page is drawn now, once translated: as the book has it, with both languages, or in the reader's alone. */
  view?: PageView;
  /** With both languages: side by side, in two columns (tongue/sideBySide.ts). */
  side?: boolean;
  /** The page is in the book's language for now: a chapter not asked for yet waits. */
  resting?: boolean;
  /** Start the chapter currently being read immediately; nearby chapters wait until approached. */
  translateNow?: boolean;
  /** The server said the admin turned translation off. The same function for every chapter, so the memo holds. */
  onTranslationRefused: () => void;
  /** Comes after the chapter the page opened at, below it. Fixed for a chapter while the page stays open there, so the memo holds. */
  ahead?: boolean;
  /** A passage of this chapter handed to an outside chat, waiting for its answer; null for the other chapters, so the memo holds. */
  sent?: SentPassage | null;
  /** What the page puts under one block of this chapter; null for the other chapters, so the memo holds. */
  under?: UnderBlock | null;
  /** The card the page puts beside one block of this chapter; null for the other chapters, so the memo holds. */
  beside?: UnderBlock | null;
};

// Below this (about three minutes), a section is read faster than a preview of it, and a box before and after it
// would take more room than its text.
const AID_MIN_WORDS = 500;
/** Fewer words are a title page or a dedication ("by Ambrose Bierce"): there is nothing to ask about. */
const ASK_MIN_WORDS = 50;

/**
 * One chapter as the book flows past: where it sits, its title, a preview, the text, a recap, a pause and a closing line.
 * Memoized: scrolling and popovers re-render the reader, and a long book must not re-render every chapter with it.
 */
export const ChapterSection = memo(function ChapterSection({ chapter, book, notes, highlights, reflections, onSaveThought, lang, actions, asks, latestNoteId, askActions, onDismissTip, translate, view = "both", side = false, resting = false, translateNow = false, onTranslationRefused, ahead, sent = null, under = null, beside = null }: Props) {
  const blocks = useMemo(() => readableBlocks(chapter), [chapter]);
  const translationEligibility = useChapterTranslationEligibility(book.id, chapter.id, lang, translate, translateNow, resting);
  const translation = useChapterTranslation(book.id, chapter.id, lang, translationEligibility.eligible && blocks.length > 0, onTranslationRefused, book.textVersion);
  // The top bar's switch speaks for the chapter being read: it has to know what this one has.
  useTellChapterTongue(chapter.id, translation);
  const translated = translation.status === "ready" ? translation.blocks : null;
  // Only the visible heading removed as a duplicate chapter title supplies the title translation and its footnote markers.
  const titleBlock = repeatedChapterTitle(chapter);
  const titleTranslation = translated && titleBlock && view !== "book" ? translated[titleBlock.id] : undefined;
  const shown = useMemo(() => (translated && view !== "book" ? { lang, blocks: translated, view } : undefined), [translated, lang, view]);
  // Two columns from the start, the second one empty until its words come, so the English never moves for them. A
  // chapter that will not get any (it failed, or the admin turned translation off) keeps to one column, with why.
  const paired = side && view === "both" && inPairs(translation.status, blocks.length);
  const summary = book.chapters.find((item) => item.id === chapter.id);
  const kind = kindOf(summary ?? chapter);
  const position = chapterPosition(book.chapters, chapter.id);
  const headingId = titleId(chapter.id);
  // A title page or a licence needs no preview or summary, and neither does a one-page preface.
  const aids = kind === "body" && (summary?.wordCount ?? 0) >= AID_MIN_WORDS;
  // The chapter's text as counted for progress, and its last block, so a reading place needs no walk over the rows,
  // which may be off the page (ChapterText keeps only the rows near the reader on a phone).
  const text = useMemo(() => {
    const readable = blocks.filter((block) => block.type !== "image");
    return { chars: readable.reduce((sum, block) => sum + block.text.length, 0), last: readable.at(-1)?.id };
  }, [blocks]);
  // A question about the chapter as a whole is kept at the last block with words, and shown in the box after the text.
  const endBlock = useMemo(() => lastTextBlock(chapter), [chapter]);
  const askAt = endBlock?.id;
  const chapterAsks = useMemo(() => (asks ?? []).filter((ask) => ask.chapterId === chapter.id && !ask.quote), [asks, chapter.id]);
  // The reader's saved place in this chapter, so its rows are on the page before the opening scroll looks for them.
  // Once, as the chapter opens: the place kept on this device when the server never got it, else the server's.
  const [openAt] = useState(() => {
    const place = resumeAt(book.id, book.progress ?? null, book.textVersion)?.place;
    return place?.chapterId === chapter.id ? place.blockId : undefined;
  });

  return (
    <article ref={translationEligibility.ref} className="chapter" data-side={paired ? lang : undefined} data-chapter={chapter.id} data-chars={text.chars} data-last-block={text.last} aria-labelledby={headingId}>
      <header className="chapter-head">
        <p className="chapter-meta">
          {kind === "front"
            ? "Before the main text"
            : kind === "back"
              ? "After the main text"
              : position
                ? `Chapter ${position.number} of ${position.count} · about ${minutes(summary?.wordCount ?? 0)} min`
                : text.chars > 0 && `About ${minutes(summary?.wordCount ?? 0)} min`}
        </p>
        {titleTranslation && view === "only" ? (
          <>
            <h2 id={headingId} className="chapter-title-alone" lang={lang} dir={TONGUES[lang].dir}>{titleTranslation}</h2>
            <p className="chapter-original" lang="en">{chapter.title}</p>
          </>
        ) : <h2 id={headingId}>{titleBlock?.noteRefs?.length ? (
          <ChapterFootnotes bookId={book.id} chapterId={chapter.id} blocks={chapter.blocks} dismiss={actions.onDismiss} onOpen={askActions?.onOpenSource}>
            <span id={titleBlock.id}>{formattedText(titleBlock)}</span>
          </ChapterFootnotes>
        ) : chapter.title}</h2>}
        {book.sourceFormat !== "epub" && <OriginalPage bookId={book.id} startPage={chapter.startPage} pageCount={book.pageCount} pageLabels={book.pageLabels} />}
        {/* Outside the title: the voice highlights the title's own text node as it reads it. */}
        {titleTranslation && view === "both" && (
          <p className="chapter-title-translation" lang={lang} dir="auto">
            {titleTranslation}
          </p>
        )}
      </header>
      {/* Always there, so a screen reader hears the line as it changes; with nothing to say it takes no room. */}
      <div className="translation-status" role="status">
        {translation.status === "loading" && <p>Getting this chapter in {LANGUAGES[lang]}...</p>}
        {translation.status === "ready" && translation.translating && <p>Translating the rest of this chapter into {LANGUAGES[lang]}...</p>}
        {translation.status === "ready" && translation.stalled && (
          <p>
            {translation.stalled.message}{" "}
            <button type="button" className="link-button" onClick={translation.stalled.retry}>
              Try again
            </button>
          </p>
        )}
        {translation.status === "failed" && translation.message && (
          <p>
            {translation.message}{" "}
            {!translation.quiet && (
              <button type="button" className="link-button" onClick={translation.retry}>
                Try again
              </button>
            )}
          </p>
        )}
        {translation.status === "refused" && <p>The admin has turned translation off.</p>}
      </div>

      {aids && <ChapterPreview bookId={book.id} chapterId={chapter.id} lang={lang} />}
      {onDismissTip && view !== "only" && <LookupTip onDismiss={onDismissTip} />}
      <ChapterText
        hasSourcePages={book.sourceFormat !== "epub"}
        pageCount={book.pageCount}
        blocks={blocks}
        pageLabels={book.pageLabels}
        allBlocks={chapter.blocks}
        notes={notes}
        asks={asks}
        latestNoteId={latestNoteId}
        askActions={askActions}
        bookId={book.id}
        chapterId={chapter.id}
        actions={actions}
        translation={shown}
        side={paired}
        highlights={highlights}
        openAt={openAt}
        ahead={ahead}
        sent={sent}
        under={under}
        beside={beside}
      />
      {aids && askActions && <Recap bookId={book.id} chapterId={chapter.id} lang={lang} own={view === "only"} chapterTitle={askActions.titleOf} onOpen={askActions.onOpenSource} />}
      {/* Every chapter with some text to ask about, also one too short for a preview and a summary; and any that has questions already. */}
      {askActions && askAt && ((summary?.wordCount ?? 0) >= ASK_MIN_WORDS || chapterAsks.length > 0) && (
        <ChapterAsk bookId={book.id} chapterId={chapter.id} anchor={askAt} asks={chapterAsks} actions={askActions}
          // A question about the chapter itself may use the chapter whole: the ribbon of its cards stands at the chapter's end.
          here={askHere(askActions.pages, chapter.blocks, blocks, { chapterId: chapter.id, blockId: askAt, quote: "" })} />
      )}
      {aids && endBlock && <ChapterPause bookId={book.id} chapterId={chapter.id} blocks={blocks} end={endBlock} reflections={reflections} onSave={onSaveThought} lang={lang}
        explain={askActions ? { own: view === "only", chapterTitle: askActions.titleOf, onOpen: askActions.onOpenSource } : undefined} />}
      {aids && (
        <ChapterClosing
          bookId={book.id}
          chapterId={chapter.id}
          chapters={book.chapters}
          blocks={blocks}
          notes={notes}
          highlights={highlights}
          lang={lang}
        />
      )}
      {aids && <NextChapter bookId={book.id} chapterId={chapter.id} chapters={book.chapters} />}
    </article>
  );
});
