import { Fragment, type ReactNode } from "react";
import type { AskTurn } from "../../../shared/types.ts";
import { inline } from "../RichText.tsx";
import { answerLines, type AskLine } from "./askText.ts";
import "./ask.css";

export type AskAnswerProps = {
  turn: AskTurn;
  /** The answer is still coming in. */
  writing?: boolean;
  /**
   * The number of the line of the book that is picked in this answer, if one is: its mark is filled. Left out where
   * there is nothing to pick, as in the Notebook: a mark there opens its line, so only a press counts.
   */
  picked?: number | null;
  /** The reader pressed a mark or, where a line can be picked, pointed at it with a mouse. */
  onPick: (n: number) => void;
};

/** How much of a line of the book names its mark to a screen reader, as a card's quote names the card. */
const NAME_CHARS = 60;
// A script that is not Latin (Bangla, Hindi, Arabic) needs more room between its lines.
const OTHER_SCRIPT = /[^\u0000-\u024F\u1E00-\u20CF]/;

/** The longest last word that is kept on one line with its number: a longer one may not fit in a card. */
const HELD_CHARS = 24;

/**
 * The word a mark stands right after, with its stop: the two stay on one line, so no number begins a line away from the
 * words it belongs to. "" when it is too long, or when it is only the end of bold words.
 */
function heldWord(piece: string): string {
  const word = /\S*\s*$/.exec(piece)![0];
  return word.length > HELD_CHARS || (word.split("**").length - 1) % 2 === 1 ? "" : word;
}

/** The words of one line, each mark kept with the word before it. `mark` draws the mark of a source. */
export function MarkedWords({ pieces, mark }: { pieces: AskLine["pieces"]; mark: (n: number) => ReactNode }) {
  return pieces.map((piece, at) => {
    const before = pieces[at - 1];
    if (typeof piece === "number") return typeof before === "string" && heldWord(before) ? null : <Fragment key={at}>{mark(piece)}</Fragment>;
    const next = pieces[at + 1];
    const held = typeof next === "number" ? heldWord(piece) : "";
    if (!held) return <Fragment key={at}>{inline(piece)}</Fragment>;
    return (
      <Fragment key={at}>
        {inline(piece.slice(0, piece.length - held.length))}
        <span className="ask-held">
          {inline(held)}
          {mark(next as number)}
        </span>
      </Fragment>
    );
  });
}

/** One answer: its text with a numbered mark where a line of the book stands, and what it drew on. */
export function AskAnswer({ turn, writing = false, picked, onPick }: AskAnswerProps) {
  const lines = answerLines(turn.answer, turn.sources.length);
  // Quiet dots after the last word until the answer is whole, as RichText has them.
  const dots = writing && (
    <>
      {" "}
      <span className="writing" aria-hidden />
    </>
  );

  const mark = (n: number): ReactNode => {
    const source = turn.sources[n - 1];
    return (
      source && (
        <button
          type="button"
          className="ask-mark"
          aria-label={`Line ${n}: ${source.quote.slice(0, NAME_CHARS)}`}
          aria-pressed={picked === undefined ? undefined : picked === n}
          onClick={() => onPick(n)}
          // Pointing picks too, but not where its card holds still (AskCard): there the text would move under the mouse.
          onMouseEnter={(event) => {
            if (picked !== undefined && !event.currentTarget.closest("[data-still]")) onPick(n);
          }}
        >
          {n}
        </button>
      )
    );
  };

  const words = (line: AskLine, last: boolean): ReactNode => (
    <>
      <MarkedWords pieces={line.pieces} mark={mark} />
      {last && dots}
    </>
  );

  // Lines that follow each other as list items make one list.
  const blocks: ReactNode[] = [];
  for (let at = 0; at < lines.length; at++) {
    const line = lines[at]!;
    const last = at === lines.length - 1;
    if (line.kind === "outside") {
      blocks.push(
        <p className="ask-outside" dir="auto" key={at}>
          <span className="ask-outside-label">Outside the book</span>
          {words(line, last)}
        </p>,
      );
    } else if (line.kind === "text") {
      blocks.push(
        <p dir="auto" key={at}>
          {words(line, last)}
        </p>,
      );
    } else {
      const items = [<li dir="auto" key={at}>{words(line, last)}</li>];
      while (lines[at + 1]?.kind === "item") {
        at += 1;
        items.push(<li dir="auto" key={at}>{words(lines[at]!, at === lines.length - 1)}</li>);
      }
      blocks.push(<ul key={`list-${at}`}>{items}</ul>);
    }
  }

  return (
    <div className="ask-answer" data-roomy={OTHER_SCRIPT.test(turn.answer) || undefined}>
      <div className="ask-text">{blocks}</div>
      <p className="ask-drew-on">{turn.scope === "book" ? "From the whole book" : "From the pages up to here"}</p>
    </div>
  );
}
