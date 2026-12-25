// What the reader page draws for speed reading: the bar that stands in the place of its own bars, the stage of Flash,
// and what stands in the page after a run. All of it goes by useSpeedReading.

import { useLayoutEffect, useSyncExternalStore, type MouseEvent, type ReactNode } from "react";
import type { LangCode } from "../../../shared/types.ts";
import { useAiStatus } from "../aiStatusStore.ts";
import { inPages, showOnPage } from "../paging.ts";
import { FlashStage } from "./FlashStage.tsx";
import { usePacerState, type PacerStore } from "./pacerStore.ts";
import { RunCard } from "./RunCard.tsx";
import { minutesLeft } from "./runText.ts";
import { SpeedBar, type SpeedBarProps } from "./SpeedBar.tsx";
import { useSpeedCheck } from "./useSpeedCheck.ts";
import type { RunCardAt, SpeedReading } from "./useSpeedReading.ts";
import "./speed.css";

/** A line in the bar's own place: the wait for the next chapter, or the way back to a mark the reader scrolled from. */
function noteFor(waiting: boolean, failed: boolean, away: "above" | "below" | null, { engine }: PacerStore): SpeedBarProps["note"] {
  if (waiting && failed) return { text: "The next chapter did not open.", action: { label: "Try again", run: engine.retry } };
  if (waiting) return { text: "Opening the next chapter..." };
  if (away) return { text: away === "above" ? "The mark is earlier in the text." : "The mark is later in the text.", action: { label: "Back to the mark", run: engine.showPlace } };
  return null;
}

type BarsProps = {
  speed: SpeedReading;
  place: SpeedBarProps["place"];
  /**
   * The Aa button with its panels, in the bar that has the buttons. Null in a phone's top bar, which has only a line of
   * text: the buttons, the notes and the keyboard's place are in its dock.
   */
  settings: ReactNode;
  /** The book's name, for the top bar: the heading of the page stays when the bar's own title gives way. */
  title?: string;
};

/**
 * The bar of the way of reading that is on, in the place of the reader's own top bar or of a phone's dock. It follows the
 * mark by itself: the page it stands on is not drawn again as the mark moves.
 */
export function SpeedBars({ speed, place, settings, title }: BarsProps): ReactNode {
  const { bar, pacer, rest, wpm } = speed;
  const playing = usePacerState(pacer, (state) => state.playing);
  const waiting = usePacerState(pacer, (state) => state.waiting);
  const away = usePacerState(pacer, (state) => state.away);
  // A whole number of minutes: it changes a few times in a chapter, however often the mark steps.
  const minutes = usePacerState(pacer, (state) => (rest && state.step ? minutesLeft(rest, state.step, wpm) : null));
  if (bar === null) return null;
  const lineOnly = place === "top" && settings === null;
  return (
    <>
      {place === "top" && <h1 className="visually-hidden">{title}</h1>}
      <SpeedBar
        place={place}
        mode={bar}
        playing={playing}
        wpm={wpm}
        minutesLeft={minutes}
        note={lineOnly ? null : noteFor(waiting, speed.failed, away, pacer)}
        onToggle={pacer.engine.toggle}
        onPrevious={pacer.engine.previous}
        onNext={pacer.engine.next}
        onPace={speed.setPace}
        onLeave={speed.leave}
        onDone={speed.done}
        playRef={lineOnly ? null : speed.playRef}
        settings={settings}
      />
    </>
  );
}

/** A press on the stage is the stage's own. Under it lies the page, where the same press would turn it or move its bars. */
const keepPress = (event: MouseEvent): void => event.stopPropagation();

/** The stage of Flash. Only this is drawn again for each group of words. */
function Flash({ pacer }: { pacer: PacerStore }): ReactNode {
  const step = usePacerState(pacer, (state) => state.step);
  const playing = usePacerState(pacer, (state) => state.playing);
  return (
    <div className="flash-holder" onClick={keepPress}>
      <FlashStage text={step?.text ?? ""} sentence={step?.sentence ?? ""} paused={!playing} onPress={pacer.engine.toggle} />
    </div>
  );
}

/** Over the page, as a child of the reader: the stage while Flash is on, and what a screen reader is told of a run. */
export function SpeedStage({ speed }: { speed: SpeedReading }): ReactNode {
  return (
    <>
      {speed.flash && <Flash pacer={speed.pacer} />}
      <p role="status" className="visually-hidden">
        {speed.said}
      </p>
    </>
  );
}

/** The line a timed reading goes down to. */
export function StopLine(): ReactNode {
  return <p className="speed-stop">Stop here</p>;
}

function subscribeOnline(changed: () => void): () => void {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
}

/** Opens the Aa panel at the reader's practice, and puts the keyboard there. */
function showPractice(): void {
  const settings = document.querySelector<HTMLElement>(".speed-settings");
  const panel = settings?.closest<HTMLElement>("[popover]");
  if (!settings || !panel) return;
  try {
    panel.showPopover();
  } catch {
    // Open already.
  }
  const practice = panel.querySelector<HTMLElement>(".practice") ?? settings;
  practice.scrollIntoView({ block: "nearest" });
  (practice.querySelector<HTMLElement>("button") ?? settings.querySelector<HTMLElement>("input:checked"))?.focus({ preventScroll: true });
}

// The run whose card was turned to in Pages. Text far from the reader is let go and drawn again when they come back:
// a card drawn again must not turn the page to itself.
let turnedTo: number | null = null;

type RunUnderProps = { card: RunCardAt; lang: LangCode; onStartAt: (wpm: number) => void; onClose: () => void };

/**
 * The card of the run just ended, under the last paragraph read. Questions are offered only when they can be had: with
 * an AI helper, a network, and enough text read to ask about. Everything else on the card works without them.
 */
export function RunUnder({ card, lang, onStartAt, onClose }: RunUnderProps): ReactNode {
  const status = useAiStatus();
  const helper = status !== null && status.active !== null;
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine !== false, () => true);
  const check = useSpeedCheck(card.part && helper && online ? { bookId: card.run.bookId, lang, ...card.part } : null);
  const at = card.run.at;

  // The card brings itself into view. A book in pages is turned to the page the card starts, never moved by a part of one.
  useLayoutEffect(() => {
    const box = document.querySelector(".row-under .run-card")?.getBoundingClientRect();
    if (!box || !inPages() || turnedTo === at) return;
    turnedTo = at;
    showOnPage(box);
  }, [at]);

  return <RunCard run={card.run} check={check} onStartAt={onStartAt} onShowPractice={showPractice} onClose={onClose} />;
}
