// The way of reading, first in the Aa panel: Normal, Pacer, Skim or Flash, and for the two that move at a speed, that
// speed, the two ways to start, and the reader's practice so far.

import { Minus, Plus } from "lucide-react";
import { useId, useState, type MouseEvent, type ReactNode } from "react";
import { setPrefs, type Prefs } from "../../prefs.ts";
import { CAN_MARK } from "./canMark.ts";
import { PACE } from "./pace.ts";
import { ownSpeed, useSpeedRuns } from "./practice.ts";
import { PracticeChart } from "./PracticeChart.tsx";
import { useHold } from "./useHold.ts";
import type { SpeedPanel } from "./useSpeedReading.ts";
import "./speed.css";

type Mode = Prefs["readingMode"];

const MODES: { value: Mode; label: string; hint: string }[] = [
  { value: "normal", label: "Normal", hint: "Read at your own pace." },
  { value: "pacer", label: "Pacer", hint: "A mark moves through the page. Keep your eyes on it." },
  { value: "skim", label: "Skim", hint: "First sentences stand out. Press a paragraph to bring all of it back." },
  { value: "flash", label: "Flash", hint: "The words come to you, a few at a time." },
];

/** Pacer and Skim mark the page itself. */
const marks = (mode: Mode): boolean => mode === "pacer" || mode === "skim";

const REFUSED = {
  start: "There is no text to read at this place. Scroll to a paragraph first.",
  measure: "Too little text is left here to time. Go back a few pages first.",
};

/** A page of three lines, drawn the way each way of reading shows it. */
function ModeIcon({ mode }: { mode: Mode }): ReactNode {
  return (
    <svg className="speed-mode-icon" viewBox="0 0 24 24" aria-hidden focusable="false">
      {mode === "normal" && <path d="M4 6h16M4 12h16M4 18h11" />}
      {mode === "pacer" && (
        <>
          <path className="rest" d="M4 6h16M4 12h2.5M17.5 12H20M4 18h11" />
          <path className="mark" d="M9.5 12h5" />
        </>
      )}
      {mode === "skim" && (
        <>
          <path className="lead" d="M4 6h16" />
          <path className="rest" d="M4 12h16M4 18h11" />
        </>
      )}
      {mode === "flash" && (
        <>
          <path className="rest" d="M4 5h16M4 19h16" />
          <path className="mark" d="M8.5 12h7" />
        </>
      )}
    </svg>
  );
}

/** The speed, set against the reader's own once that is known. */
export function paceHint(wpm: number, own: number | null): string {
  if (wpm >= 500) return "This fast, expect to catch only the main points.";
  if (own === null) return "Find my speed shows how fast you read now.";
  const faster = Math.round((wpm / own - 1) * 100);
  return `Your own speed is ${own}.${faster > 0 ? ` This is ${faster}% faster.` : faster < 0 ? ` This is ${-faster}% slower.` : ""}`;
}

/** Slower or Faster: one step for a press, and on while it is held. */
function PaceStep({ by, pace }: { by: number; pace: number }): ReactNode {
  const faster = by > 0;
  const end = faster ? PACE.max : PACE.min;
  const hold = useHold(() => {
    if (pace === end) return false;
    const next = Math.min(PACE.max, Math.max(PACE.min, pace + by));
    setPrefs({ pace: next });
    return next !== end;
  });
  return (
    // Not `disabled` at the end of the range: a held button that turns disabled drops the keyboard's place.
    <button type="button" className="icon-button" aria-label={faster ? "Faster" : "Slower"} aria-disabled={pace === end || undefined} {...hold}>
      {faster ? <Plus size={18} aria-hidden /> : <Minus size={18} aria-hidden />}
    </button>
  );
}

type Props = {
  /** The way of reading that is saved. */
  mode: Mode;
  /** The speed, in words a minute. */
  pace: number;
  speed: SpeedPanel;
};

/**
 * The choice of a way to read. Pacer and Flash never start by themselves: the reader sets the speed here and presses
 * Start. Where the page cannot be marked, Pacer and Skim cannot be chosen, and the panel says why.
 */
export function SpeedSettings({ mode, pace, speed }: Props): ReactNode {
  const runs = useSpeedRuns();
  const id = useId();
  const [refused, setRefused] = useState<keyof typeof REFUSED | null>(null);
  // A choice kept from a browser that could show it is not on in one that cannot.
  const shown = CAN_MARK || !marks(mode) ? mode : "normal";
  const timed = shown === "pacer" || shown === "flash";

  /** Starts, and gets the panel out of the way of the text. When nothing started the panel stays, and says why. */
  function go(event: MouseEvent<HTMLButtonElement>, what: keyof typeof REFUSED): void {
    const panel = event.currentTarget.closest<HTMLElement>("[popover]");
    const started = speed[what]();
    setRefused(started ? null : what);
    if (started) panel?.hidePopover();
  }

  return (
    <>
      <fieldset className="settings-group speed-settings">
        <legend className="settings-label">Reading mode</legend>
        <div className="segmented settings-illustrated speed-modes">
          {MODES.map((option) => (
            <label key={option.value}>
              <input
                type="radio"
                name={`${id}mode`}
                value={option.value}
                aria-label={option.label}
                aria-describedby={`${id}hint`}
                checked={shown === option.value}
                disabled={!CAN_MARK && marks(option.value)}
                onChange={() => {
                  setRefused(null);
                  setPrefs({ readingMode: option.value });
                }}
              />
              <ModeIcon mode={option.value} />
              <span className="choice-caption">{option.label}</span>
            </label>
          ))}
        </div>
        <p id={`${id}hint`} className="settings-hint" aria-live="polite">
          {MODES.find((option) => option.value === shown)?.hint}
        </p>
        {!CAN_MARK && <p className="settings-hint">Pacer and Skim need a newer browser. Flash works in this one.</p>}
      </fieldset>

      {timed && (
        <div className="settings-group speed-pace" role="group" aria-labelledby={`${id}pace`}>
          <p id={`${id}pace`} className="settings-label speed-pace-label">
            Speed
            <output className="settings-value speed-pace-value">
              <b>{pace}</b> words a minute
            </output>
          </p>
          <div className="speed-pace-row">
            <PaceStep by={-PACE.step} pace={pace} />
            <input
              type="range"
              className="size-slider"
              aria-label="Speed"
              min={PACE.min}
              max={PACE.max}
              step={PACE.step}
              value={pace}
              aria-valuetext={`${pace} words a minute`}
              onChange={(event) => setPrefs({ pace: Number(event.target.value) })}
            />
            <PaceStep by={PACE.step} pace={pace} />
          </div>
          <p className="settings-hint">{paceHint(pace, ownSpeed(runs))}</p>
          <div className="speed-actions">
            <button type="button" className="button" onClick={(event) => go(event, "start")}>
              Start here
            </button>
            <button type="button" className="quiet-button" onClick={(event) => go(event, "measure")}>
              Find my speed
            </button>
          </div>
          {/* On the page before it has anything to say, so that a screen reader says what comes into it. */}
          <p className="settings-hint speed-refused" role="status">
            {refused && REFUSED[refused]}
          </p>
        </div>
      )}

      {timed && (
        <>
          <hr className="settings-divider" />
          <PracticeChart runs={runs} />
        </>
      )}
      <hr className="settings-divider" />
    </>
  );
}
