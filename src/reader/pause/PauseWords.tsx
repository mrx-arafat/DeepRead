import { useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import type { KeptWord } from "../../../shared/types.ts";
import { MarkedLine } from "../../words/MarkedLine.tsx";
import { TranslationLater } from "../../words/TranslationLater.tsx";
import { showPart } from "./showPart.ts";

/** The words the reader kept in this chapter. A tap shows what one meant there, and hides it again: first the word, then the check. */
export function PauseWords({ words }: { words: KeptWord[] }): ReactElement {
  const [openId, setOpenId] = useState<string | null>(null);
  const answer = useId();
  const label = useId();
  const open = words.find((word) => word.id === openId);
  const part = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (openId !== null && part.current) showPart(part.current);
  }, [openId]);
  return (
    <div ref={part} className="pause-words">
      <p id={label} className="pause-label">
        {words.length === 1 ? "The word you kept here" : `The ${words.length} words you kept here`}
        <span className="pause-hint">Do you still know {words.length === 1 ? "it" : "them"}? Tap to check.</span>
      </p>
      <ul role="list" aria-labelledby={label}>
        {words.map((word) => (
          <li key={word.id}>
            <button type="button" className="pause-word" aria-expanded={word === open} aria-controls={answer} onClick={() => setOpenId(word === open ? null : word.id)}>
              {word.word}
            </button>
          </li>
        ))}
      </ul>
      <div id={answer} className="pause-meaning" aria-live="polite">
        {open && (
          <>
            {open.native ? (
              <p className="pause-native" lang={open.lang} dir="auto">
                {open.native}
              </p>
            ) : (
              <TranslationLater />
            )}
            {open.meaning && <p>{open.meaning}</p>}
            <q>
              <MarkedLine record={open} />
            </q>
          </>
        )}
      </div>
    </div>
  );
}
