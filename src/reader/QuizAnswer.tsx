// The parts of a question that a run's card (speed/RunCard.tsx) and the end of a chapter (pause/PauseQuestion.tsx) share.
import type { ReactElement } from "react";
import type { QuizQuestion } from "../../shared/types.ts";
import "./quizAnswer.css";

type Props = {
  question: QuizQuestion;
  /** The option the reader chose, once they have. */
  pick: number | undefined;
};

/** The options. Once one is chosen the right one is named in words, and the reader's own too if it was another. */
export function QuizOptions({ question, pick, onAnswer }: Props & { onAnswer: (option: number) => void }): ReactElement {
  const answered = pick !== undefined;
  return (
    <ol className="run-options">
      {question.options.map((option, at) => {
        const mark = !answered ? undefined : at === question.answer ? "right" : at === pick ? "picked" : undefined;
        return (
          <li key={at}>
            {/* Not `disabled` once answered: a disabled button drops the keyboard's place to the top of the page. */}
            <button type="button" className="run-option" data-mark={mark} aria-disabled={answered || undefined} onClick={() => onAnswer(at)}>
              <span>{option}</span>
              {mark && <span className="run-option-note">{mark === "right" ? "Right answer" : "Your answer"}</span>}
            </button>
          </li>
        );
      })}
    </ol>
  );
}

/** Why the right answer is right. On the page before the answer, empty, so that a screen reader says what comes into it. */
export function QuizWhy({ question, pick }: Props): ReactElement {
  const right = pick === question.answer;
  return (
    <p className="run-card-why" aria-live="polite">
      {pick !== undefined && (
        <>
          <strong>{right ? "Right." : "Not right."}</strong> {!right && <span className="visually-hidden">{`The right answer: ${question.options[question.answer]}. `}</span>}
          {question.why}
        </>
      )}
    </p>
  );
}
