import type { CSSProperties, ReactNode } from "react";
import "./speed-bar.css";

/**
 * About how wide a line of text is, in sizes of its own type. It is a little more than either book face needs, so what is
 * made to fit by it does fit. Writing without capitals (Chinese, Bangla) counts a whole size for each letter.
 */
export function widthInEms(text: string): number {
  let ems = 0;
  for (const letter of text) ems += /\p{Lo}/u.test(letter) ? 1 : /\p{Lu}/u.test(letter) ? 0.8 : 0.6;
  return ems;
}

export type FlashStageProps = {
  /** The words shown now. */
  text: string;
  /** The whole sentence they are in, shown under them on a pause. */
  sentence: string;
  paused: boolean;
  onPress: () => void;
};

/** Flash: the words come to the reader, a few at a time, in the middle of an empty page. A press anywhere on it is `onPress`. */
export function FlashStage({ text, sentence, paused, onPress }: FlashStageProps): ReactNode {
  return (
    <section className="flash-stage" aria-label="Flash" onClick={onPress}>
      {/* Not for a screen reader: it cannot say the words as fast as they change, and has the sentence on a pause. */}
      <p className="flash-line" aria-hidden>
        <span className="flash-words" style={{ "--ems": widthInEms(text) } as CSSProperties}>{text}</span>
      </p>
      {paused && <p className="flash-sentence">{sentence}</p>}
    </section>
  );
}
