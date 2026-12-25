// The reader's practice as a small chart in the Aa panel: one line for the speed of the last runs, and under each run a
// dot for every question, filled for each right answer. Every run is a button, and the picked one is said in words.

import { useId, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { CHECK_QUESTIONS } from "../../../shared/types.ts";
import type { SpeedRun } from "./practice.ts";
import "./practice.css";

/** The most runs shown: the last ones. */
const MAX_SHOWN = 10;

/** How far down the chart each run's speed is, from 0 (the top) to 100. One scale for all of them. */
export function runHeights(runs: readonly SpeedRun[]): number[] {
  const speeds = runs.map((run) => run.wpm);
  const slowest = Math.min(...speeds);
  const spread = Math.max(...speeds) - slowest;
  // Room above the fastest and under the slowest for the mark of the run itself. It also puts one run, or runs at one
  // speed, in the middle.
  const room = Math.max(12, spread * 0.12);
  return speeds.map((speed) => 100 - ((speed - slowest + room) / (spread + 2 * room)) * 100);
}

/** "Today: 250 words a minute, 2 of 3 right". An earlier day is a date, written the reader's own way. */
export function runInWords(run: SpeedRun, now: number = Date.now()): string {
  const day = new Date(run.at);
  const when = day.toDateString() === new Date(now).toDateString() ? "Today" : day.toLocaleDateString(undefined, { day: "numeric", month: "short" });
  return `${when}: ${run.wpm} words a minute, ${run.asked ? `${run.right ?? 0} of ${run.asked} right` : "no questions answered"}`;
}

/** A dot for each question, the right answers filled from the bottom up. None for a run that was not checked: empty dots would say "none right". */
function dots(run: SpeedRun): ReactNode {
  if (!run.asked) return null;
  const filled = Math.round(((run.right ?? 0) / run.asked) * CHECK_QUESTIONS);
  return (
    <span className="practice-dots">
      {Array.from({ length: CHECK_QUESTIONS }, (_, at) => (
        <span key={at} className="practice-dot" data-filled={CHECK_QUESTIONS - at <= filled || undefined} />
      ))}
    </span>
  );
}

const twoPlaces = (value: number): number => Math.round(value * 100) / 100;

/**
 * The last 10 runs of practice with Pacer and Flash, newest on the right. A timed reading of the reader's own
 * ("measure") is not practice, and is left out. The picked run is the newest until the reader picks another, with a
 * press or with the arrow keys, and again when a new run comes.
 */
export function PracticeChart({ runs }: { runs: readonly SpeedRun[] }): ReactNode {
  const labelId = useId();
  // `newest` is the last run there was when the reader picked: a pick made before a newer run came is no longer theirs.
  const [pick, setPick] = useState<{ at: number; newest: number } | null>(null);

  const shown = runs.filter((run) => run.mode !== "measure").slice(-MAX_SHOWN);
  const newest = shown.at(-1);
  const picked = (pick !== null && pick.newest === newest?.at && shown.find((run) => run.at === pick.at)) || newest;
  const heights = runHeights(shown);
  const now = Date.now();

  /** Left and Right go to the run before and after, Home and End to the first and the last shown: the chart is one stop for Tab. */
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (!picked || !newest) return;
    const from = shown.indexOf(picked);
    const moves: Record<string, number> = { ArrowLeft: from - 1, ArrowRight: from + 1, Home: 0, End: shown.length - 1 };
    const to = moves[event.key];
    if (to === undefined) return;
    // The key is the chart's: it must not also turn the page or scroll the panel.
    event.preventDefault();
    event.stopPropagation();
    const next = shown[to];
    if (!next || next === picked) return;
    setPick({ at: next.at, newest: newest.at });
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-at="${next.at}"]`)?.focus();
  }

  return (
    <div className="settings-group practice" role="group" aria-labelledby={labelId}>
      <p id={labelId} className="settings-label">
        Your practice
      </p>
      {!picked || !newest ? (
        <p className="settings-hint practice-none">Your runs will show here: how fast, and how much stayed.</p>
      ) : (
        <>
          {/* Not a live region: each run's button has the same words as its name, and would be said twice. */}
          <p className="practice-picked">{runInWords(picked, now)}</p>
          <div className="practice-plot" onKeyDown={onKeyDown}>
            {shown.map((run, at) => (
              <button
                key={run.at}
                type="button"
                className="practice-run"
                data-at={run.at}
                aria-label={runInWords(run, now)}
                aria-pressed={run === picked}
                tabIndex={run === picked ? 0 : -1}
                onClick={() => setPick({ at: run.at, newest: newest.at })}
              >
                <span className="practice-point" style={{ "--down": twoPlaces(heights[at] ?? 50) } as CSSProperties} />
                {dots(run)}
              </button>
            ))}
            {/* After the buttons, so the line lies over the picked run's wash and not under it. */}
            <svg className="practice-line" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden focusable="false">
              <polyline points={shown.map((_, at) => `${twoPlaces(((at + 0.5) / shown.length) * 100)},${twoPlaces(heights[at] ?? 50)}`).join(" ")} />
            </svg>
          </div>
          <p className="settings-hint practice-key">{`Line: words a minute. Dots: answers right, out of ${CHECK_QUESTIONS}.`}</p>
        </>
      )}
    </div>
  );
}
