import { Minus, Pause, Play, Plus, SkipBack, SkipForward, X } from "lucide-react";
import type { MouseEvent, ReactNode, Ref } from "react";
import { PACE } from "./pace.ts";
import { useHold } from "./useHold.ts";
import "./speed-bar.css";

export type SpeedBarProps = {
  /**
   * "top" fills the reader's top bar and "dock" fills a phone's dock. A phone's own top bar can hold the "top" one too,
   * with no note, ref or settings: there it shows only its line of text (the time left, or what to do).
   */
  place: "top" | "dock";
  mode: "pacer" | "flash" | "skim" | "measure";
  playing: boolean;
  wpm: number;
  minutesLeft: number | null;
  /** A line in the bar's own place: waiting for the next chapter (with a retry), or the way back to the mark. */
  note: { text: string; action?: { label: string; run: () => void } } | null;
  onToggle: () => void;
  onPrevious: () => void;
  onNext: () => void;
  onPace: (wpm: number) => void;
  onLeave: () => void;
  onDone: () => void;
  /** The bar's main button: Play, or Done while the reader's own speed is measured. Skim has none. */
  playRef: Ref<HTMLButtonElement>;
  /** The Aa button and its panels. */
  settings: ReactNode;
};

const LEAVE = { pacer: "Leave Pacer", flash: "Leave Flash", skim: "Leave Skim", measure: "Cancel" } as const;

function timeLeft(minutes: number | null): string | null {
  if (minutes === null) return null;
  return minutes < 1 ? "Under a minute left" : `About ${Math.round(minutes)} min left`;
}

/** What the bar says beside its buttons, when there is no note. */
function lineFor(mode: SpeedBarProps["mode"], minutesLeft: number | null): string | null {
  if (mode === "skim") return "Press a paragraph to bring all of it back";
  if (mode === "measure") return "Read as you normally do, down to the line";
  return timeLeft(minutesLeft);
}

/** A press with the mouse leaves the keyboard where it was: Space must pause after it, and not press this button again. */
const keepFocus = (event: MouseEvent): void => event.preventDefault();

function PaceButton({ by, wpm, onPace }: { by: number } & Pick<SpeedBarProps, "wpm" | "onPace">): ReactNode {
  const faster = by > 0;
  const end = faster ? PACE.max : PACE.min;
  const hold = useHold(() => {
    if (wpm === end) return false;
    const next = Math.min(PACE.max, Math.max(PACE.min, wpm + by));
    onPace(next);
    return next !== end;
  });
  return (
    <button
      type="button"
      className="icon-button speed-bar-button"
      aria-label={faster ? "Faster" : "Slower"}
      title={faster ? "Faster (Up)" : "Slower (Down)"}
      aria-keyshortcuts={faster ? "ArrowUp" : "ArrowDown"}
      // Not `disabled`: a disabled button that has the focus swallows every key, the ones that pause and leave too.
      aria-disabled={wpm === end || undefined}
      onMouseDown={keepFocus}
      {...hold}
    >
      {faster ? <Plus size={18} aria-hidden /> : <Minus size={18} aria-hidden />}
    </button>
  );
}

function Stepper({ wpm, onPace }: Pick<SpeedBarProps, "wpm" | "onPace">): ReactNode {
  return (
    <div className="speed-bar-stepper" role="group" aria-label="Speed">
      <PaceButton by={-PACE.step} wpm={wpm} onPace={onPace} />
      <output className="speed-bar-value">
        <b className="speed-bar-number">{wpm}</b> <span className="speed-bar-unit"><span className="speed-bar-words">words </span>a minute</span>
      </output>
      <PaceButton by={PACE.step} wpm={wpm} onPace={onPace} />
    </div>
  );
}

/** Reading at a chosen speed, in the place of the reader's own bar. */
export function SpeedBar({ place, mode, playing, wpm, minutesLeft, note, onToggle, onPrevious, onNext, onPace, onLeave, onDone, playRef, settings }: SpeedBarProps): ReactNode {
  const dock = place === "dock";
  const timed = mode === "pacer" || mode === "flash";
  /** While the mark moves a phone's dock is one line, and all of it pauses. A note with something to press comes first. */
  const quiet = dock && timed && playing && !note?.action;
  /** The buttons beside Play give way to a note in a dock, which has no room for both. */
  const steps = !quiet && !(dock && note);
  const line = lineFor(mode, minutesLeft);
  const toggleName = playing ? "Pause" : "Play";
  const leave = LEAVE[mode];
  const leaveTitle = timed ? `${leave} (Esc)` : undefined;

  return (
    <div className="speed-bar" data-place={place} data-mode={mode} data-quiet={quiet || undefined}>
      {/* Always here, so that a screen reader hears what is written into it. The same words on the bar are hidden from it. */}
      <span role="status" className="visually-hidden">{note?.text}</span>

      {!quiet &&
        (dock && timed ? (
          <button type="button" className="icon-button speed-bar-button speed-bar-leave" aria-label={leave} title={leaveTitle} onClick={onLeave}>
            <X size={20} aria-hidden />
          </button>
        ) : (
          <button type="button" className="quiet-button speed-bar-leave" title={leaveTitle} onClick={onLeave}>
            <X size={20} aria-hidden />
            {leave}
          </button>
        ))}

      {timed && (
        <div className="speed-bar-moves">
          {steps && (
            <button type="button" className="icon-button speed-bar-button" aria-label="Previous sentence" title="Previous sentence (Left)" aria-keyshortcuts="ArrowLeft" onMouseDown={keepFocus} onClick={onPrevious}>
              <SkipBack size={18} aria-hidden />
            </button>
          )}
          {/* One button however the dock changes around it, so the keyboard does not lose its place on Play. */}
          <button
            ref={playRef}
            type="button"
            className={quiet ? "speed-bar-pause" : "icon-button speed-bar-button speed-bar-play"}
            aria-label={quiet ? note ? `Pause. ${note.text}` : undefined : toggleName}
            title={quiet ? undefined : `${toggleName} (Space)`}
            aria-keyshortcuts="Space"
            onClick={onToggle}
          >
            {quiet ? note?.text ?? "Press the page to pause" : playing ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
          </button>
          {steps && (
            <button type="button" className="icon-button speed-bar-button" aria-label="Next sentence" title="Next sentence (Right)" aria-keyshortcuts="ArrowRight" onMouseDown={keepFocus} onClick={onNext}>
              <SkipForward size={18} aria-hidden />
            </button>
          )}
        </div>
      )}
      {!dock && !timed && <p className="speed-bar-line">{line}</p>}

      {!quiet && (
        <div className="speed-bar-end">
          {note ? (
            <div className="speed-bar-note">
              <span aria-hidden>{note.text}</span>
              {note.action && (
                <button type="button" className="link-button" onClick={note.action.run}>{note.action.label}</button>
              )}
            </div>
          ) : (
            timed && (
              <>
                {!dock && line && <p className="speed-bar-line">{line}</p>}
                <Stepper wpm={wpm} onPace={onPace} />
              </>
            )
          )}
          {mode === "measure" && <button ref={playRef} type="button" className="button speed-bar-done" onClick={onDone}>Done</button>}
          {mode !== "measure" && !(dock && timed) && <div className="topbar-tools">{settings}</div>}
        </div>
      )}
    </div>
  );
}
