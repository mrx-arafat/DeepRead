import { ArrowRight } from "lucide-react";
import type { AskSource } from "../../../shared/types.ts";
import "./ask.css";

export type AskSlipProps = {
  source: AskSource;
  /** The name of the chapter the line is in. */
  chapter: string | undefined;
  /** The other answers to the same question that stand on this line too, by name. */
  also?: string;
  onOpen: (source: AskSource) => void;
};

/** One line of the book on a slip of paper: the line, marked, with the words around it, and the way to where it stands. */
export function AskSlip({ source, chapter, also, onOpen }: AskSlipProps) {
  return (
    <div className="ask-slip" dir="ltr">
      <button type="button" onClick={() => onOpen(source)}>
        <span className="ask-slip-line" dir="auto">
          <span className="ask-slip-before">{source.before}</span>
          <mark>{source.quote}</mark>
          {source.after}
        </span>
        <span className="ask-slip-foot">
          <span className="ask-slip-chapter">{chapter}</span>
          {also && <span className="ask-slip-also">Also in {also}</span>}
          <span className="ask-slip-go">
            Read it there <ArrowRight size={14} aria-hidden />
          </span>
        </span>
      </button>
    </div>
  );
}
