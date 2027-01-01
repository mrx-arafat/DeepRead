// The end of a main chapter: a place to stop for a moment, or to pass by. The words kept in the chapter, one thought for
// the notebook, and for who wants them a question or the chapter told back. Nothing here has to be touched to read on.
import { ArrowDown } from "lucide-react";
import { useMemo, useRef, type ComponentProps, type MouseEvent, type ReactElement } from "react";
import { Link } from "wouter";
import type { Block, ChapterSummary, LangCode, ReflectionNote } from "../../../shared/types.ts";
import { scrollBehavior } from "../../motion.ts";
import { usePrefs } from "../../prefs.ts";
import { useKeptWords } from "../../words/wordsStore.ts";
import { useAiStatus, useReaderKey } from "../aiStatusStore.ts";
import { kindOf, nextInFlow } from "../book.ts";
import { chapterWords } from "./chapterWords.ts";
import { PauseExplain } from "./PauseExplain.tsx";
import { PauseQuestion } from "./PauseQuestion.tsx";
import { PauseThought } from "./PauseThought.tsx";
import { PauseWords } from "./PauseWords.tsx";
import { useHeldPage } from "./useHeldPage.ts";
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
  /** What explaining the chapter back takes from the chapter's summary: its language and the way to a line of the book. Without it that part is not there. */
  explain?: Pick<ComponentProps<typeof PauseExplain>, "own" | "chapterTitle" | "onOpen">;
};

/** The card, unless the reader turned the notes after a chapter off. */
export function ChapterPause(props: Props): ReactElement | null {
  return usePrefs().chapterNotes ? <Pause {...props} /> : null;
}

function Pause({ bookId, chapterId, blocks, end, reflections, onSave, lang, explain }: Props): ReactElement {
  const reader = useReaderKey();
  const { list } = useKeptWords(reader);
  const helped = Boolean(useAiStatus()?.active);
  const words = useMemo(() => chapterWords(list ?? [], bookId, chapterId, blocks.map((block) => block.id)), [list, bookId, chapterId, blocks]);
  // Two devices may each have kept one: the newest is shown here, and the notebook has both.
  const kept = reflections.findLast((note) => note.chapterId === chapterId && note.quote === "");
  const card = useRef<HTMLElement>(null);
  useHeldPage(card, [words.length, kept, helped]);
  const key = `${reader}\n${bookId}\n${chapterId}`;
  return (
    <section ref={card} className="pause" data-pause={chapterId} aria-label="Before you go on">
      {words.length > 0 && <PauseWords words={words} />}
      <PauseThought draftKey={`deepread.thought\n${key}`} kept={kept} onSave={(text, id) => onSave({ chapterId, blockId: end.id, quote: "", offset: end.text.length }, text, id)} />
      {helped && (
        <div className="pause-helps">
          <PauseQuestion storeKey={`${key}\n${lang}`} bookId={bookId} chapterId={chapterId} lang={lang} />
          {explain && <PauseExplain storeKey={key} bookId={bookId} chapterId={chapterId} lang={lang} {...explain} />}
        </div>
      )}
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
