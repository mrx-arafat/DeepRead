import { Quote } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { AskSource } from "../../shared/types.ts";
import { MarkedWords } from "../reader/ask/AskAnswer.tsx";
import { AskSlip } from "../reader/ask/AskSlip.tsx";
import { pieces } from "../reader/ask/askText.ts";
import type { LastTime as Last } from "./lastTime.ts";
import "../reader/recap/recap.css";
import "./lastTime.css";

/** How much of a line of the book names its mark to a screen reader. */
const NAME_CHARS = 60;

interface Props {
  last: Last;
  onAgain: () => void;
  /** Goes to a line of the book. */
  onOpen: (source: AskSource) => void;
}

/**
 * Two or three sentences on what the reader read last, over the book's own words. A kept recap is there from the start.
 * For a new one there is a single row, of one height whatever it says, so that the words under it stay where they are
 * being read: the recap opens when the reader presses. Each sentence has a mark that shows the line it stands on.
 */
export function LastTime({ last, onAgain, onOpen }: Props): ReactElement | null {
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [opened, setOpened] = useState(false);
  const [shown, setShown] = useState<number | null>(null);
  // The button that was pressed is gone: the keyboard goes on from the recap.
  useEffect(() => {
    if (opened) heading.current?.focus({ preventScroll: true });
  }, [opened]);
  if (last.status === "unknown" || last.status === "none") return null;
  if (last.status !== "done" || (last.fresh && !opened)) {
    return (
      <p className="last-time-row" role="status">
        {last.status === "writing" && <span>Writing a short recap<span className="writing" aria-hidden /></span>}
        {last.status === "done" && <><span>Your recap is ready</span><button type="button" className="link-button last-time-press" onClick={() => setOpened(true)}>Read it</button></>}
        {last.status === "failed" && <><span>{last.message}</span>{last.again && <button type="button" className="link-button last-time-press" onClick={onAgain}>Try again</button>}</>}
      </p>
    );
  }
  const { sources } = last;
  const source = shown === null ? undefined : sources[shown - 1];
  const mark = (n: number): ReactNode => {
    const line = sources[n - 1];
    return line && (
      <button type="button" className="recap-mark" aria-label={`The line in the book: ${line.quote.slice(0, NAME_CHARS)}`} aria-expanded={shown === n} onClick={() => setShown(shown === n ? null : n)}>
        <Quote size={11} aria-hidden />
      </button>
    );
  };
  return (
    <section className="last-time" aria-labelledby={headingId}>
      <h3 id={headingId} ref={heading} tabIndex={-1}>Last time you read</h3>
      <p className="last-time-words" dir="auto"><MarkedWords pieces={pieces(last.text, sources.length)} mark={mark} /></p>
      {source && <AskSlip source={source} chapter={undefined} onOpen={onOpen} />}
      <p className="last-time-by">
        Written by your AI helper. Each mark shows the book's own line.{" "}
        <button type="button" className="link-button last-time-press" onClick={() => { setShown(null); setOpened(false); onAgain(); }}>Write it again</button>
      </p>
    </section>
  );
}
