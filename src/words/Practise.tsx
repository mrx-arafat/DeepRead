// Practise: each word in the line it was kept with. Nothing is scored, stored or scheduled.
import { X } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import type { KeptWord } from "../../shared/types.ts";
import type { Entry } from "./entries.ts";
import { MarkedLine } from "./MarkedLine.tsx";

function shuffled(entries: readonly Entry[]): KeptWord[] {
  const words = entries.map((entry) => entry.records[0]!);
  for (let at = words.length - 1; at > 0; at -= 1) {
    const other = Math.floor(Math.random() * (at + 1));
    [words[at], words[other]] = [words[other]!, words[at]!];
  }
  return words;
}

export function Practise({ entries, onClose }: { entries: readonly Entry[]; onClose: () => void }): ReactElement {
  const dialog = useRef<HTMLDialogElement>(null);
  const [queue, setQueue] = useState(() => shuffled(entries));
  const [shown, setShown] = useState(false);
  const [turn, setTurn] = useState(0);
  const word = queue[0];

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    // React's autoFocus runs before the dialog is open and is lost, which would leave the focus on the X.
    box?.querySelector<HTMLButtonElement>("[data-main]")?.focus();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  function next(words: KeptWord[]): void {
    setQueue(words);
    setShown(false);
    setTurn((now) => now + 1);
  }

  return (
    <dialog
      ref={dialog}
      className="words-practice"
      aria-label="Practise your words"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <header>
        <span role="status">{queue.length > 1 ? `${queue.length} words left` : queue.length === 1 ? "Last word" : ""}</span>
        <button type="button" className="icon-button" aria-label="Stop practising" onClick={onClose}>
          <X size={20} aria-hidden />
        </button>
      </header>
      {word ? (
        <>
          <div className="words-practice-mid">
            <blockquote>
              <MarkedLine record={word} />
            </blockquote>
            <p className="words-practice-source">{word.bookTitle}</p>
            <div className="words-practice-answer" aria-live="polite">
              {shown ? (
                <>
                  <p className="words-practice-native" lang={word.lang}>
                    {word.native}
                  </p>
                  {word.meaning && <p>{word.meaning}</p>}
                </>
              ) : (
                <p className="words-practice-ask">What does it mean in this line?</p>
              )}
            </div>
          </div>
          {/* Keyed, so each new button takes the focus its neighbour held. */}
          {shown ? (
            <div className="words-practice-two">
              <button key={`again-${turn}`} type="button" className="words-big" onClick={() => next([...queue.slice(1), word])}>
                Show it again
              </button>
              <button key={`knew-${turn}`} type="button" className="words-big" data-main autoFocus onClick={() => next(queue.slice(1))}>
                I knew it
              </button>
            </div>
          ) : (
            <button key={`show-${turn}`} type="button" className="words-big" data-main autoFocus onClick={() => setShown(true)}>
              Show the meaning
            </button>
          )}
        </>
      ) : (
        <>
          <div className="words-practice-mid">
            <h2>That is all of them.</h2>
            <p className="words-practice-ask">Nothing is scored, and nothing waits for you tomorrow.</p>
          </div>
          <div className="words-practice-two">
            <button type="button" className="words-big" onClick={() => next(shuffled(entries))}>
              Once more
            </button>
            <button type="button" className="words-big" data-main autoFocus onClick={onClose}>
              Back to My words
            </button>
          </div>
        </>
      )}
    </dialog>
  );
}
