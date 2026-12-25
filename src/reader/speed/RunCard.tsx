// The card a run of speed reading ends in, in the page under the last paragraph read: how fast it went, 3 questions on
// what stayed, one at a time, and the speed to try next. After "Find my speed" it says the reader's own speed instead.

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from "react";
import type { QuizQuestion } from "../../../shared/types.ts";
import { useDeviceTier } from "../../deviceTier.ts";
import { scrollBehavior } from "../../motion.ts";
import { useReadingLayout } from "../../prefs.ts";
import { bringIn } from "../bringIn.ts";
import { clearBottom, pageRoom } from "../paging.ts";
import { topbarBottom } from "../readerViewport.ts";
import { MAX_OWN_SPEED, onPace, ownSpeed, scoreRun, suggestedSpeed, useSpeedRuns, type SpeedRun } from "./practice.ts";
import type { SpeedCheck } from "./useSpeedCheck.ts";
import "./practice.css";

export type RunCardProps = {
  run: SpeedRun;
  /** The questions on the run's text. Null when none can be asked (no AI helper, offline, too little text): the card then says nothing about them. */
  check: SpeedCheck | null;
  onStartAt: (wpm: number) => void;
  onShowPractice: () => void;
  onClose: () => void;
};

/** Where the reader is in the questions `of` the run that ended at `run`: the question shown, and the answers given so far. */
type Step = { run: number; of: QuizQuestion[]; at: number; picks: number[]; done: boolean };
const start = (run: number, of: QuizQuestion[]): Step => ({ run, of, at: 0, picks: [], done: false });

const NO_QUESTIONS: QuizQuestion[] = [];
// Runs whose card has shown itself. The page lets go of far text and draws it again when the reader comes back: a card
// drawn again must not pull the page to itself.
const revealed = new Set<number>();

const count = (n: number, one: string): string => `${n} ${one}${n === 1 ? "" : "s"}`;

/** "45 seconds", "2 minutes", "2 minutes and 30 seconds": exact, so that the words, the time and the speed agree. */
function timeInWords(ms: number): string {
  const seconds = Math.max(1, Math.round(ms / 1000));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes === 0) return count(rest, "second");
  return rest === 0 ? count(minutes, "minute") : `${count(minutes, "minute")} and ${count(rest, "second")}`;
}

// The first sentence is about this run's answers, the second about the next speed. The next speed goes by the last few
// runs together (suggestedSpeed), so the second follows from that number, never from this run alone.
const STAYED = { all: "It all stayed.", most: "Most of it stayed.", little: "Much of it slipped by." };
const NEXT = { "1": "You can go a little faster.", "0": "Keep this speed once more.", "-1": "A little slower will hold more." };

function resultInWords(right: number, asked: number, wpm: number, next: number | null): string {
  const stayed = right === asked ? STAYED.all : right * 3 >= asked * 2 ? STAYED.most : STAYED.little;
  return `${stayed} ${NEXT[String(next === null ? 0 : Math.sign(next - onPace(wpm))) as keyof typeof NEXT]}`;
}

/** A title, one line under it, and what the reader can do next. */
function Screen(props: { title: string; titleRef: Ref<HTMLHeadingElement>; line: string; failed?: boolean; children: ReactNode }): ReactNode {
  return (
    <>
      <h3 ref={props.titleRef} tabIndex={-1} className="run-card-title">
        {props.title}
      </h3>
      {/* One element for every line, so that a change of it (the wait, then a failure) is said aloud. */}
      <p className="run-card-line" data-failed={props.failed || undefined} aria-live="polite">
        {props.line}
      </p>
      <div className="run-card-actions">{props.children}</div>
    </>
  );
}

type QuizProps = {
  question: QuizQuestion;
  number: number;
  total: number;
  /** The option the reader chose, once they have. */
  pick: number | undefined;
  titleRef: Ref<HTMLHeadingElement>;
  onAnswer: (option: number) => void;
  onNext: () => void;
  onClose: () => void;
};

/** One question. Once it is answered the right option is named in words, the reader's own too if it was another, with the reason under them. */
function Quiz({ question, number, total, pick, titleRef, onAnswer, onNext, onClose }: QuizProps): ReactNode {
  const answered = pick !== undefined;
  const right = pick === question.answer;
  return (
    <>
      <p className="run-card-count">{`Question ${number} of ${total}`}</p>
      <h3 ref={titleRef} tabIndex={-1} className="run-card-title run-card-question">
        {question.question}
      </h3>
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
      <div className="run-card-after">
        {/* On the page before the answer, empty, so that a screen reader says what comes into it. */}
        <p className="run-card-why" aria-live="polite">
          {answered && (
            <>
              <strong>{right ? "Right." : "Not right."}</strong> {!right && <span className="visually-hidden">{`The right answer: ${question.options[question.answer]}. `}</span>}
              {question.why}
            </>
          )}
        </p>
        <div className="run-card-actions">
          {answered && (
            <button type="button" className="button" onClick={onNext}>
              {number < total ? "Next question" : "See the result"}
            </button>
          )}
          <button type="button" className="link-button" onClick={onClose}>
            Keep reading
          </button>
        </div>
      </div>
    </>
  );
}

/**
 * What a run came to. `check` is asked only when the reader presses "Check what stayed"; the run is scored once, at the
 * last answer (scoreRun), and the card ends with the speed to start the next run at. A card for another run starts anew.
 */
export function RunCard({ run, check, onStartAt, onShowPractice, onClose }: RunCardProps): ReactNode {
  const runs = useSpeedRuns();
  const layout = useReadingLayout();
  const tier = useDeviceTier();
  const card = useRef<HTMLElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const questions = check?.status === "ready" ? check.questions : NO_QUESTIONS;
  const [held, setStep] = useState<Step>(start(run.at, questions));
  // Answers belong to the questions they were given to: another run, or other questions on this one, start from the first.
  const step = held.run === run.at && held.of === questions ? held : start(run.at, questions);
  // The run this card scored. A press happens once, and so does the score, whatever is drawn in between.
  const scoredRun = useRef<number | null>(null);

  const kept = runs.find((one) => one.at === run.at) ?? run;
  const question = questions[step.at];
  const rightSoFar = step.picks.filter((pick, at) => pick === questions[at]?.answer).length;
  // The result is the one kept with the run: it is there when the card is drawn again later, and when the questions
  // can no longer be had. Counted here only for a run that could not be kept.
  const scored = kept.right !== undefined && kept.asked !== undefined ? { right: kept.right, asked: kept.asked } : step.done ? { right: rightSoFar, asked: questions.length } : null;
  // The last answer and its reason stay up until the reader moves on.
  const result = question && step.picks.length > 0 && !step.done ? null : scored;
  const view = run.mode === "measure" ? "measure" : result ? "end" : question ? "quiz" : check?.status === "loading" ? "loading" : check?.status === "error" ? "error" : "result";
  const screen = view === "quiz" ? `quiz ${step.at}` : view;
  const answered = view === "quiz" && step.picks.length > step.at;
  const glide = (): ScrollBehavior => (tier === "low" || layout === "pages" ? "auto" : scrollBehavior());

  // The card shows itself, once: where the run ended may be under a bar, or on another page of the Pages layout.
  useLayoutEffect(() => {
    const element = card.current;
    if (!element || revealed.has(run.at)) return;
    revealed.add(run.at);
    // Pages turn at once, as for a note there; a slow phone and a reader who asked for less motion get no glide either.
    element.scrollIntoView({ block: layout === "pages" ? "nearest" : "center", behavior: glide() });
    title.current?.focus({ preventScroll: true });
  }, [run.at]);

  // The card grows with a question, and again with the reason under its answer: what the reader does next stays in
  // view. Where there is no room for the whole card that is the reason with its button after an answer, and the question
  // before it.
  const grown = useRef(`${screen} ${answered}`);
  useLayoutEffect(() => {
    const before = grown.current;
    grown.current = `${screen} ${answered}`;
    const element = card.current;
    if (!element || before === grown.current) return;
    const fits = element.offsetHeight <= (layout === "pages" ? pageRoom() : clearBottom() - topbarBottom());
    bringIn((answered && !fits && element.querySelector(".run-card-after")) || element, glide());
  }, [screen, answered]);

  // A press that takes its own button away (the next question, the result) would leave the keyboard at the top of the
  // page: it goes on from the card's new title. Not when the reader has gone to work elsewhere while the questions came.
  const shownScreen = useRef(screen);
  useEffect(() => {
    if (shownScreen.current === screen) return;
    shownScreen.current = screen;
    const heading = title.current;
    if (!heading) return;
    const active = document.activeElement;
    if (active && active !== document.body && !card.current?.contains(active)) return;
    heading.focus({ preventScroll: true });
  }, [screen]);

  function answer(option: number): void {
    if (step.picks.length > step.at) return;
    const picks = [...step.picks, option];
    setStep({ ...step, picks });
    if (picks.length < questions.length || scoredRun.current === run.at) return;
    scoredRun.current = run.at;
    scoreRun(run.at, picks.filter((pick, at) => pick === questions[at]?.answer).length, questions.length);
  }

  const keepReading = (className: string): ReactNode => (
    <button type="button" className={className} onClick={onClose}>
      Keep reading
    </button>
  );
  const startAt = (wpm: number | null): ReactNode =>
    wpm !== null && (
      <button type="button" className="button" onClick={() => onStartAt(wpm)}>
        {`Start at ${wpm}`}
      </button>
    );
  const seePractice = (
    <button type="button" className="quiet-button" onClick={onShowPractice}>
      See your practice
    </button>
  );
  const speed = `${run.wpm} words a minute`;
  const read = `You read ${run.words.toLocaleString("en-US")} words in ${timeInWords(run.ms)}.`;

  let body: ReactNode;
  if (view === "quiz" && question) {
    body = (
      <Quiz
        question={question}
        number={step.at + 1}
        total={questions.length}
        pick={step.picks[step.at]}
        titleRef={title}
        onAnswer={answer}
        onNext={() => setStep(step.at + 1 < questions.length ? { ...step, at: step.at + 1 } : { ...step, done: true })}
        onClose={onClose}
      />
    );
  } else if (view === "measure") {
    const own = ownSpeed(runs) ?? run.wpm;
    // A little above the reader's own speed, whatever their practice so far would suggest: the card is about that speed.
    const first = startAt(suggestedSpeed(runs.filter((one) => one.mode === "measure")));
    body =
      run.wpm > MAX_OWN_SPEED ? (
        <Screen titleRef={title} title="That was too quick to measure" line="Read every word down to the line, then press Done.">
          {first}
          {keepReading("quiet-button")}
        </Screen>
      ) : (
        <Screen titleRef={title} title={`Your own speed: ${own} words a minute`} line={`${own === run.wpm ? "" : `This reading was ${run.wpm}. `}A good first practice speed is a little above it.`}>
          {first}
          {keepReading("quiet-button")}
        </Screen>
      );
  } else if (result) {
    const next = suggestedSpeed(runs);
    body = (
      <Screen titleRef={title} title={`${result.right} of ${result.asked} right`} line={resultInWords(result.right, result.asked, kept.wpm, next)}>
        {startAt(next)}
        {seePractice}
        {keepReading("link-button")}
      </Screen>
    );
  } else if (view === "loading") {
    body = (
      <Screen titleRef={title} title={speed} line="Writing your questions...">
        {keepReading("quiet-button")}
      </Screen>
    );
  } else if (view === "error" && check) {
    body = (
      <Screen titleRef={title} title={speed} line={check.error ?? "The questions could not be loaded."} failed>
        <button type="button" className="button" onClick={check.ask}>
          Try again
        </button>
        {keepReading("quiet-button")}
      </Screen>
    );
  } else if (check) {
    body = (
      <Screen titleRef={title} title={speed} line={`${read} Three short questions show how much of it stayed.`}>
        <button type="button" className="button" onClick={check.ask}>
          Check what stayed
        </button>
        {keepReading("quiet-button")}
      </Screen>
    );
  } else {
    body = (
      <Screen titleRef={title} title={speed} line={read}>
        {keepReading("button")}
        {seePractice}
      </Screen>
    );
  }

  return (
    <section ref={card} className="run-card" aria-label="Your practice run" data-view={view}>
      {body}
    </section>
  );
}
