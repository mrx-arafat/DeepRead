// The end of a main chapter: a place to stop for a moment, or to pass by. The words kept in the chapter, one thought for
// the notebook, and a question for who wants one. Nothing here has to be touched to read on.
import { ArrowDown } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, type MouseEvent, type ReactElement, type RefObject } from "react";
import { Link } from "wouter";
import type { Block, ChapterSummary, LangCode, ReflectionNote } from "../../../shared/types.ts";
import { scrollBehavior } from "../../motion.ts";
import { usePrefs } from "../../prefs.ts";
import { useKeptWords } from "../../words/wordsStore.ts";
import { useAiStatus, useReaderKey } from "../aiStatusStore.ts";
import { kindOf, nextInFlow } from "../book.ts";
import { inPages } from "../paging.ts";
import { eyeLine } from "../useReadingPosition.ts";
import { chapterWords } from "./chapterWords.ts";
import { PauseQuestion } from "./PauseQuestion.tsx";
import { PauseThought } from "./PauseThought.tsx";
import { PauseWords } from "./PauseWords.tsx";
import "./pause.css";

export type SaveThought = (at: Pick<ReflectionNote, "chapterId" | "blockId" | "quote" | "offset">, text: string, id?: string) => void;

type Props = {
  bookId: string;
  chapterId: string;
  /** The chapter's blocks in reading order. */
  blocks: Block[];
  /** The chapter's last block with words: a thought about the chapter as a whole is kept at its end. */
  end: Block;
  /** The reader's own words on the whole book; the ones on no passage are thoughts about their chapter. */
  reflections: ReflectionNote[];
  onSave: SaveThought;
  lang: LangCode;
};

/**
 * The words, the thought and the helper can come after the chapter is on the page, and each changes how tall the card is.
 * Under a reader who is past the card the page then goes along by as much, so that the line being read stays where it is.
 * A book in pages does so by itself (usePages.ts).
 */
function useHeldPage(words: number, kept: ReflectionNote | undefined, helped: boolean): RefObject<HTMLElement | null> {
  const card = useRef<HTMLElement>(null);
  const tall = useRef<number | null>(null);
  useLayoutEffect(() => {
    const box = card.current;
    const before = tall.current;
    if (!box) return;
    const { top, height } = box.getBoundingClientRect();
    tall.current = height;
    if (before === null || height === before || inPages() || top + before > eyeLine()) return;
    const root = document.documentElement;
    // The browser's own hold, where it acts, would move the page a second time.
    root.style.overflowAnchor = "none";
    window.scrollBy({ top: height - before, behavior: "instant" });
    requestAnimationFrame(() => root.style.removeProperty("overflow-anchor"));
  }, [words, kept, helped]);
  // What the reader opens or types in the card changes its height too: that is theirs, and only noted.
  useEffect(() => {
    const box = card.current;
    if (!box) return;
    const seen = new ResizeObserver(() => {
      tall.current = box.getBoundingClientRect().height;
    });
    seen.observe(box);
    return () => seen.disconnect();
  }, []);
  return card;
}

/** The card, unless the reader turned the notes after a chapter off. */
export function ChapterPause(props: Props): ReactElement | null {
  return usePrefs().chapterNotes ? <Pause {...props} /> : null;
}

function Pause({ bookId, chapterId, blocks, end, reflections, onSave, lang }: Props): ReactElement {
  const reader = useReaderKey();
  const { list } = useKeptWords(reader);
  const helped = Boolean(useAiStatus()?.active);
  const words = useMemo(() => chapterWords(list ?? [], bookId, chapterId, blocks.map((block) => block.id)), [list, bookId, chapterId, blocks]);
  // Two devices may each have kept one: the newest is shown here, and the notebook has both.
  const kept = reflections.findLast((note) => note.chapterId === chapterId && note.quote === "");
  const card = useHeldPage(words.length, kept, helped);
  const key = `${reader}\n${bookId}\n${chapterId}`;
  return (
    <section ref={card} className="pause" data-pause={chapterId} aria-label="Before you go on">
      {words.length > 0 && <PauseWords words={words} />}
      <PauseThought draftKey={`deepread.thought\n${key}`} kept={kept} onSave={(text, id) => onSave({ chapterId, blockId: end.id, quote: "", offset: end.text.length }, text, id)} />
      {helped && <PauseQuestion storeKey={`${key}\n${lang}`} bookId={bookId} chapterId={chapterId} lang={lang} />}
    </section>
  );
}

/** The way on, last of all. Reading on does the same: this is for who has stopped to write or to answer. A book in pages has Next at the foot of every one. */
export function NextChapter({ bookId, chapterId, chapters }: { bookId: string; chapterId: string; chapters: ChapterSummary[] }): ReactElement | null {
  const { chapterNotes, layout } = usePrefs();
  const next = nextInFlow(chapters, chapterId);
  if (!chapterNotes || layout === "pages" || !next || kindOf(next) !== "body") return null;

  // As the contents do it: a chapter already on the page is gone to, any other is opened by its address.
  function go(event: MouseEvent): void {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    const section = document.querySelector(`[data-chapter="${CSS.escape(next!.id)}"]`);
    if (!section) return;
    event.preventDefault();
    section.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  }

  return (
    <p className="pause-next">
      <Link href={`/book/${bookId}/${next.id}`} className="button" aria-label={`Next chapter: ${next.title}`} onClick={go}>
        Next chapter <ArrowDown size={18} aria-hidden />
      </Link>
    </p>
  );
}
