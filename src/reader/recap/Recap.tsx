import { ArrowRight, CornerDownRight, Quote } from "lucide-react";
import { useMemo, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { streamRecap, type RecapText } from "../../api.ts";
import { LANGUAGES, type AskSource, type ChapterAidRequest, type LangCode } from "../../../shared/types.ts";
import { MarkedWords } from "../ask/AskAnswer.tsx";
import { AskSlip } from "../ask/AskSlip.tsx";
import { AidBox, AidError } from "../ChapterAid.tsx";
import { scrollBehavior } from "../../motion.ts";
import { bringIn } from "../bringIn.ts";
import { TextKeep } from "../chapterCache.ts";
import { inPages, pageRoom, showOnPage } from "../paging.ts";
import { useStreamed } from "../useAiStream.ts";
import { recapParts, type RecapPart } from "./recapParts.ts";
import "./recap.css";

type Props = {
  bookId: string;
  chapterId: string;
  lang: LangCode;
  /** The reader has the page in their own language, so the summary is written in it too. */
  own: boolean;
  chapterTitle: (chapterId: string) => string | undefined;
  /** Goes to a line of the book. */
  onOpen: (source: AskSource) => void;
};

type Asked = { lang: LangCode; own: boolean; open: boolean };
/** What was asked for since the app was opened, and what came: a summary is there again, at once, when its chapter comes back onto the page. */
const kept = new TextKeep<Asked>();
const written = new TextKeep<RecapText>();

const NOTHING: RecapText = { text: "", sources: [] };

async function askRecap(body: ChapterAidRequest, onSoFar: (soFar: RecapText) => void, signal: AbortSignal): Promise<RecapText> {
  const whole = await streamRecap(body, onSoFar, signal);
  written.set(body.bookId, JSON.stringify(body), whole);
  return whole;
}

/** How much of a line of the book names its mark to a screen reader. */
const NAME_CHARS = 60;

/**
 * Brings the line of the book that was just opened under its point into view. In pages the whole point: with the line
 * it may no longer fit on its page and be on the next one, and the reader goes there with it.
 */
function showSlip(point: Element): void {
  const slip = point.querySelector(".ask-slip");
  if (!slip) return;
  const whole = inPages() && !point.matches(".recap-words") && point.getBoundingClientRect().height <= pageRoom();
  bringIn(whole ? point : slip, scrollBehavior());
}

/**
 * The summary after a chapter: the whole of it in a few sentences, then every point, what led to what, and where earlier
 * chapters spoke of the same. Written only when asked for. Each point can show the line of the book it stands on.
 */
export function Recap({ bookId, chapterId, lang, own, chapterTitle, onOpen }: Props) {
  // Asked in the language picked when the reader opened it: picking another one later must not ask again.
  const [asked, setAskedNow] = useState<Asked | null>(() => kept.get(bookId, chapterId) ?? null);
  const setAsked = (value: Asked) => {
    kept.set(bookId, chapterId, value);
    setAskedNow(value);
  };
  const request: ChapterAidRequest = { bookId, chapterId, kind: "recap", lang: asked?.lang ?? lang, own: asked?.own ?? own };
  const whole = written.get(bookId, JSON.stringify(request));
  const coming = useStreamed(askRecap, request, NOTHING, asked !== null && !whole);
  const answer = whole ? { ...coming, value: whole, status: "done" as const, error: null } : coming;
  const writing = answer.status === "loading";

  return (
    <AidBox title="What you just read" action="Get a summary" reopen="Show summary" asked={asked !== null} onAsk={() => setAsked(asked ?? { lang, own, open: true })}
      opened={asked?.open} onOpen={(open) => setAsked({ ...(asked ?? { lang, own }), open })} inline busy={writing}>
      {answer.value.text.trim() ? (
        // The other language is another summary: no line of this one stays open over it.
        <RecapParts key={`${request.lang} ${request.own}`} value={answer.value} writing={writing} chapterTitle={chapterTitle} onOpen={onOpen} />
      ) : (
        writing && <p className="aid-wait">Reading the chapter again for you...</p>
      )}
      <AidError {...answer} />
      {asked && answer.status === "done" && (
        <p className="recap-other">
          <button type="button" className="link-button" onClick={(event) => {
            const box = event.currentTarget.closest(".aid");
            // The other one is read from its beginning, and may be shorter: the page would be left somewhere past it.
            flushSync(() => setAsked({ ...asked, own: !asked.own }));
            if (box && inPages()) showOnPage(box.getBoundingClientRect());
            else box?.scrollIntoView({ block: "start", behavior: "instant" });
          }}>
            {asked.own ? "Read it in English" : `Read it in ${LANGUAGES[asked.lang]}`}
          </button>
        </p>
      )}
    </AidBox>
  );
}

/**
 * A summary's parts as they are read: each under its name, each point with the small mark that opens the line of the
 * book it stands on, one line at a time. Nothing while there is nothing to show. A reader's own telling of the chapter
 * is answered in the same form (pause/PauseExplain.tsx), so it is drawn by this too.
 */
export function RecapParts({ value: { text, sources }, writing, chapterTitle, onOpen }: Pick<Props, "chapterTitle" | "onOpen"> & { value: RecapText; writing: boolean }) {
  const parts = useMemo(() => recapParts(text, sources, writing), [text, sources, writing]);
  // The line of the book on view: one at a time, under the point it belongs to.
  const [shown, setShown] = useState<number | null>(null);

  const mark = (n: number): ReactNode => {
    const source = sources[n - 1];
    return source && (
      <button type="button" className="recap-mark" aria-label={`The line in the book: ${source.quote.slice(0, NAME_CHARS)}`} aria-expanded={shown === n} onClick={(event) => {
        const point = event.currentTarget.closest("[data-recap-line]");
        flushSync(() => setShown(shown === n ? null : n));
        if (point) showSlip(point);
      }}>
        <Quote size={11} aria-hidden />
      </button>
    );
  };

  if (parts.length === 0) return null;
  return (
    <div className="recap">
      {parts.map((part, at) => (
        <section className="recap-part" data-kind={part.kind} key={part.name || at}>
          {part.name && <h4 className="recap-name">{part.name}</h4>}
          <Part part={part} mark={mark} shown={shown} sources={sources} chapterTitle={chapterTitle} onOpen={onOpen} />
          {writing && at === parts.length - 1 && <span className="writing" aria-hidden />}
        </section>
      ))}
    </div>
  );
}

type PartProps = Pick<Props, "chapterTitle" | "onOpen"> & { part: RecapPart; mark: (n: number) => ReactNode; shown: number | null; sources: AskSource[] };

function Part({ part, mark, shown, sources, chapterTitle, onOpen }: PartProps) {
  /** Words, and under them the line of the book that one of their marks was pressed for. */
  const words = (pieces: (string | number)[]): ReactNode => {
    const source = shown !== null && pieces.includes(shown) ? sources[shown - 1] : undefined;
    return (
      <>
        <MarkedWords pieces={pieces} mark={mark} />
        {source && <AskSlip source={source} chapter={chapterTitle(source.chapterId)} onOpen={onOpen} />}
      </>
    );
  };

  switch (part.kind) {
    case "points":
      return <ol className="recap-points">{part.lines.map((line, at) => <li dir="auto" key={at} data-recap-line={`point-${at}`}>{words(line)}</li>)}</ol>;
    case "causes":
      return (
        <ul className="recap-causes">
          {part.rows.map(({ cause, effect }, at) => (
            <li dir="auto" key={at} data-recap-line={`cause-${at}`}>
              <div>{words(cause)}</div>
              {effect && <div className="recap-effect"><CornerDownRight size={16} aria-label="leads to" /><div>{words(effect)}</div></div>}
            </li>
          ))}
        </ul>
      );
    case "links":
      return (
        <ul className="recap-links">
          {part.rows.map(({ words: said, source }, at) => (
            <li dir="auto" key={at} data-recap-line={`link-${at}`}>
              <p><MarkedWords pieces={said} mark={mark} /></p>
              {source && (
                <button type="button" className="recap-link" dir="auto" onClick={() => onOpen(source)}>
                  <span className="recap-link-chapter">{chapterTitle(source.chapterId)}</span>
                  <span className="recap-link-line">{source.quote}</span>
                  <ArrowRight size={16} aria-hidden />
                </button>
              )}
            </li>
          ))}
        </ul>
      );
    case "who":
      return (
        <dl className="recap-who">
          {part.rows.map((row, at) => (
            <div dir="auto" key={at} data-recap-line={`who-${at}`}>
              {row.name && <dt>{row.name}</dt>}
              <dd>{words(row.words)}</dd>
            </div>
          ))}
        </dl>
      );
    case "lines":
      return (
        <ul className="recap-lines">
          {part.rows.map(({ words: why, source }, at) => (
            <li key={at} data-recap-line={`line-${at}`}>
              <button type="button" className="recap-line" dir="auto" onClick={() => onOpen(source)}>
                <q>{source.quote}</q>
              </button>
              <p dir="auto"><MarkedWords pieces={why} mark={mark} /></p>
            </li>
          ))}
        </ul>
      );
    default:
      return part.lines.map((line, at) => <div className="recap-words" dir="auto" key={at} data-recap-line={`${part.kind}-${at}`}>{words(line)}</div>);
  }
}
