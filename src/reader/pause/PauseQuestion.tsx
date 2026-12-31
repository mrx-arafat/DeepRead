import { CircleHelp } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import type { LangCode, QuizQuestion } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { TextKeep } from "../chapterCache.ts";
import { QuizOptions, QuizWhy } from "../QuizAnswer.tsx";
import { showPart } from "./showPart.ts";

/** The chapter's questions, the one shown, and the reader's answers. */
type Asked = { questions: QuizQuestion[]; at: number; picks: Record<number, number>; open: boolean };

// Kept while the page lives: a chapter leaves it and comes back as the reader moves, and an answer given stays given.
const asked = new TextKeep<Asked>();

type Props = {
  /** Whose questions, on which chapter. */
  storeKey: string;
  bookId: string;
  chapterId: string;
  lang: LangCode;
};

/**
 * A question on the chapter, written only when the reader asks for one. They come one at a time, each with the reason for
 * its answer, and the reader stops when they like: nothing is counted, scored or kept.
 */
export function PauseQuestion({ storeKey, bookId, chapterId, lang }: Props): ReactElement {
  const [state, setState] = useState<Asked | null>(() => asked.get(bookId, storeKey) ?? null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLParagraphElement>(null);
  const again = useRef<HTMLButtonElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  function show(next: Asked): void {
    asked.set(bookId, storeKey, next);
    setState(next);
  }

  async function ask(): Promise<void> {
    if (loading) return;
    if (state) return show({ ...state, open: true });
    const mine = new AbortController();
    request.current = mine;
    setLoading(true);
    setError(null);
    try {
      const questions = await api.chapterQuiz(bookId, chapterId, lang, mine.signal);
      if (!mine.signal.aborted) show({ questions, at: 0, picks: {}, open: true });
    } catch (failure) {
      if (!mine.signal.aborted) setError(failure instanceof Error ? failure.message : "The question could not be written. Please try again.");
    } finally {
      if (!mine.signal.aborted) setLoading(false);
    }
  }

  const question = state?.open ? state.questions[state.at] : undefined;
  const pick = state?.picks[state.at];
  const screen = question ? state!.at : -1;

  // A new question takes the keyboard's place, and what the reader does next stays in view as the card grows.
  const before = useRef({ screen, answered: pick !== undefined, error });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { screen, answered: pick !== undefined, error };
    if (was.screen === screen && was.answered === before.current.answered && was.error === error) return;
    if (was.screen !== screen) (question ? title : again).current?.focus({ preventScroll: true });
    if ((question || error) && box.current) showPart(box.current);
  }, [screen, pick, error]);

  if (!question || !state) {
    return (
      <div ref={box} className="pause-question">
        <button ref={again} type="button" className="quiet-button" aria-disabled={loading || undefined} onClick={() => void ask()}>
          <CircleHelp size={18} aria-hidden /> {loading ? "Writing a question..." : error ? "Try again" : "Ask me a question"}
        </button>
        <p className="inline-error" role="alert">
          {error}
        </p>
      </div>
    );
  }
  return (
    <div ref={box} className="pause-question" data-open>
      <p ref={title} tabIndex={-1} className="pause-asked">
        {question.question}
      </p>
      <QuizOptions question={question} pick={pick} onAnswer={(option) => pick === undefined && show({ ...state, picks: { ...state.picks, [state.at]: option } })} />
      <QuizWhy question={question} pick={pick} />
      <div className="pause-actions">
        {pick !== undefined && state.at + 1 < state.questions.length && (
          <button type="button" className="quiet-button" onClick={() => show({ ...state, at: state.at + 1 })}>
            Another question
          </button>
        )}
        <button type="button" className="link-button" onClick={() => show({ ...state, open: false })}>
          {pick === undefined ? "Not now" : "Close"}
        </button>
      </div>
    </div>
  );
}
