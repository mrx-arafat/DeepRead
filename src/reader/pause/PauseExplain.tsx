// Explaining the chapter back: the reader tells it in their own words, spoken or typed, and is shown what they have,
// what they left out and where the book says otherwise (shared/explain-back.ts). Nothing is sent before the reader has
// checked their words and asks for it, and nothing is scored.
import { MessageSquare } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { EXPLAIN_BACK_MAX_CHARS } from "../../../shared/explain-back.ts";
import type { AskSource, LangCode } from "../../../shared/types.ts";
import { streamExplainBack, type RecapText } from "../../api.ts";
import { Speak } from "../../hear/Speak.tsx";
import { TextKeep } from "../chapterCache.ts";
import { RecapParts } from "../recap/Recap.tsx";
import { showPart } from "./showPart.ts";
import { useHeldPage } from "./useHeldPage.ts";
import "./pause-explain.css";

/** Whether the part is open, the words in the box, and the last answer with the words it was written for. */
type Told = { open: boolean; draft: string; checked: { said: string; answer: RecapText } | null };

const NOTHING: Told = { open: false, draft: "", checked: null };
const NO_WORDS: RecapText = { text: "", sources: [] };
const NO_ANSWER = "No answer came. Please try again.";

// Kept while the page lives: a chapter leaves it and comes back as the reader moves, and what was said and answered stays.
const told = new TextKeep<Told>();

type Props = {
  /** Whose telling, of which chapter. */
  storeKey: string;
  bookId: string;
  chapterId: string;
  lang: LangCode;
  /** The reader has the page in their own language, so the answer is written in it, as the chapter's summary would be. */
  own: boolean;
  chapterTitle: (chapterId: string) => string | undefined;
  /** Goes to a line of the book. */
  onOpen: (source: AskSource) => void;
};

/**
 * The chapter told back, only when the reader asks for it. Their words wait in the box until they have checked them;
 * the answer then comes as it is written and can be stopped, and a failure leaves the words where they were.
 */
export function PauseExplain({ storeKey, bookId, chapterId, lang, own, chapterTitle, onOpen }: Props): ReactElement {
  const field = useId();
  const [state, setState] = useState<Told>(() => told.get(bookId, storeKey) ?? NOTHING);
  /** The answer while it is written, and the words it is written for. */
  const [coming, setComing] = useState<{ said: string; answer: RecapText } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const part = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const title = useRef<HTMLParagraphElement>(null);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  const writing = coming !== null;
  const { said, answer } = coming ?? state.checked ?? {};
  const screen = !state.open ? "closed" : answer ? "answer" : "box";
  useHeldPage(part, [answer?.text, writing]);

  // What took the place of the button that was pressed has the keyboard, and stays in view as the part grows.
  const before = useRef({ screen, error });
  useLayoutEffect(() => {
    const was = before.current;
    before.current = { screen, error };
    if (was.screen === screen && was.error === error) return;
    if (was.screen !== screen) (screen === "closed" ? opener : screen === "box" ? box : title).current?.focus({ preventScroll: true });
    if (screen !== "closed" && part.current) showPart(part.current);
  }, [screen, error]);

  // From what it is now, not from what it was when the page was last drawn: a phrase still being heard can come from
  // the microphone after the answer has, and must not take the answer away.
  const now = useRef(state);
  function change(next: Partial<Told>): void {
    now.current = { ...now.current, ...next };
    told.set(bookId, storeKey, now.current);
    setState(now.current);
  }

  async function check(event: FormEvent): Promise<void> {
    event.preventDefault();
    const words = now.current.draft.trim();
    if (!words || writing) return;
    const mine = new AbortController();
    request.current = mine;
    setError(null);
    setComing({ said: words, answer: NO_WORDS });
    try {
      const whole = await streamExplainBack({ bookId, chapterId, text: words, lang, own }, (soFar) => !mine.signal.aborted && setComing({ said: words, answer: soFar }), mine.signal);
      if (mine.signal.aborted) return;
      if (!whole.text.trim()) throw new Error(NO_ANSWER);
      // The words stay with their answer, and the box is empty for the next telling.
      change({ draft: "", checked: { said: words, answer: whole } });
    } catch (failure) {
      // The words are still in the box.
      if (!mine.signal.aborted) setError(failure instanceof Error ? failure.message : NO_ANSWER);
    } finally {
      if (!mine.signal.aborted) setComing(null);
    }
  }

  function stop(): void {
    request.current?.abort();
    setComing(null);
  }

  if (screen === "closed") {
    return (
      <div ref={part} className="pause-explain">
        <button ref={opener} type="button" className="quiet-button" onClick={() => change({ open: true })}>
          <MessageSquare size={18} aria-hidden /> Explain it back
        </button>
      </div>
    );
  }
  if (!answer) {
    return (
      <div ref={part} className="pause-explain" data-open>
        <form onSubmit={(event) => void check(event)}>
          <label className="pause-label" htmlFor={field}>
            Explain it back
            <span className="pause-hint">Tell the chapter in your own words, in any language. Nothing is scored.</span>
          </label>
          <div className="pause-explain-write">
            <textarea ref={box} id={field} rows={3} dir="auto" maxLength={EXPLAIN_BACK_MAX_CHARS} placeholder="This chapter is about..." value={state.draft} onChange={(event) => change({ draft: event.target.value })} />
            <Speak value={state.draft} onWords={(draft) => change({ draft })} max={EXPLAIN_BACK_MAX_CHARS} seconds={180} card={part} />
          </div>
          <p className="inline-error" role="alert">
            {error}
          </p>
          <div className="pause-actions">
            <button type="submit" className="quiet-button" disabled={!state.draft.trim()}>
              Check it
            </button>
            <button type="button" className="link-button" onClick={() => change({ open: false })}>
              Not now
            </button>
          </div>
        </form>
      </div>
    );
  }
  return (
    <div ref={part} className="pause-explain" data-open>
      <p ref={title} tabIndex={-1} className="pause-label pause-explain-title">
        Explain it back
      </p>
      {said && (
        <details className="pause-explain-said">
          <summary>What you said</summary>
          <p dir="auto">{said}</p>
        </details>
      )}
      {answer.text.trim() ? (
        <RecapParts value={answer} writing={writing} chapterTitle={chapterTitle} onOpen={onOpen} />
      ) : (
        <p className="pause-hint" role="status">
          Reading what you said beside the chapter...
        </p>
      )}
      <div className="pause-actions">
        {writing ? (
          <button type="button" className="quiet-button" onClick={stop}>
            Stop
          </button>
        ) : (
          <>
            <button type="button" className="quiet-button" onClick={() => change({ draft: "", checked: null })}>
              Explain it again
            </button>
            <button type="button" className="link-button" onClick={() => change({ open: false })}>
              Close
            </button>
          </>
        )}
      </div>
    </div>
  );
}
