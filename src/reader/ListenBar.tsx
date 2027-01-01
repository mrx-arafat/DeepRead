import { ArrowDown, ArrowUp, AudioWaveform, Pause, Play, SkipBack, SkipForward, Timer, X } from "lucide-react";
import { useRef, type Ref } from "react";
import { Speak } from "../hear/Speak.tsx";
import { RATES, setPrefs } from "../prefs.ts";
import { panelButton } from "./panel.ts";
import type { Listen } from "./useListen.ts";
import { useListenAsk, type ListenAsks } from "./useListenAsk.ts";

/** How long to go on for, in minutes, when the reader wants the voice to stop by itself. */
const STOP_AFTER = [15, 30];

/** Player controls, pinned to the bottom of the window while listening. */
export function ListenBar({
  listen,
  rate,
  playRef,
  onListenHere,
  onStop,
  ask,
}: {
  listen: Listen;
  rate: number;
  playRef: Ref<HTMLButtonElement>;
  /** Read on from where the reader is now, instead of from the sentence they have left. */
  onListenHere: () => void;
  onStop: () => void;
  /** What asking aloud takes from the page. Left out for a reader with no AI helper: the player then has no microphone. */
  ask?: ListenAsks;
}) {
  // The voice card of a question lies over the player itself (hear/Speak.tsx).
  const bar = useRef<HTMLDivElement>(null);
  const asking = useListenAsk(listen, rate, ask);
  return (
    <div ref={bar} className="listen-bar" role="region" aria-label="Read aloud">
      {/* Above the controls and out of their flow, so a message never moves the button the reader reaches for. */}
      {(listen.error || listen.cut || listen.late || listen.instead || listen.away || listen.waiting || listen.stopped || asking.asked || asking.line) && (
        <div className="listen-status">
          {asking.asked && (
            <div className="listen-asked" role="status">
              <p className={asking.asked.send ? "listen-note listen-look" : "listen-note"}>
                {asking.asked.send ? "Check your question:" : "You asked:"} <q dir="auto">{asking.asked.question}</q>
              </p>
              <div className="listen-ways">
                {asking.asked.send && (
                  <button type="button" className="listen-back listen-send" onClick={asking.asked.send}>
                    Ask
                  </button>
                )}
                <button type="button" className="listen-back" onClick={asking.asked.change}>
                  Change
                </button>
                <button type="button" className="listen-back" onClick={asking.asked.cancel}>
                  Cancel
                </button>
              </div>
            </div>
          )}
          {asking.line && (
            <p className="listen-note" role="status">
              {asking.line}
            </p>
          )}
          {listen.error && (
            <p className="listen-note listen-error" role="alert">
              {listen.error}
            </p>
          )}
          {listen.cut && (
            <p className="listen-note" role="status">
              The sound was cut off. Press Play to go on.
            </p>
          )}
          {listen.late && (
            <p className="listen-note" role="status">
              Getting the voice ready...
            </p>
          )}
          {listen.instead && (
            <p className="listen-note" role="status">
              {listen.instead} This device's voice reads for now.
            </p>
          )}
          {listen.stopped && (
            <p className="listen-note" role="status">
              {listen.stopped === "chapter" ? "End of the chapter." : `${listen.stopped} minutes are up.`} Press Play to go on.
            </p>
          )}
          {listen.waiting === "opening" && <p className="listen-note">Opening the next chapter...</p>}
          {listen.waiting === "failed" && (
            <p className="listen-note">
              The next chapter did not open. Reading goes on when it does.{" "}
              <button type="button" className="link-button" onClick={listen.retry}>
                Try again
              </button>
            </p>
          )}
          {/* Not while the reader asks, hears an answer or has a microphone open: these are about the book's voice. */}
          {listen.away && !asking.occupied && (
            <div className="listen-ways">
              <button type="button" className="listen-back" onClick={listen.showSentence}>
                {listen.away === "above" ? <ArrowUp size={16} aria-hidden /> : <ArrowDown size={16} aria-hidden />}
                Back to the voice
              </button>
              <button type="button" className="listen-back" onClick={onListenHere}>
                Listen from here
              </button>
            </div>
          )}
        </div>
      )}
      <div className="listen-controls">
        {/* Icons alone, to fit a phone; the titles name them for a mouse reader, the labels for a screen reader. */}
        <button type="button" className="icon-button" aria-label="Previous sentence" title="Previous sentence" onClick={listen.previous}>
          <SkipBack size={18} aria-hidden />
        </button>
        <button
          ref={playRef}
          type="button"
          className="icon-button listen-play"
          aria-label={listen.playing ? "Pause" : "Play"}
          title={listen.playing ? "Pause" : "Play"}
          onClick={listen.toggle}
        >
          {listen.playing ? <Pause size={20} aria-hidden /> : <Play size={20} aria-hidden />}
        </button>
        <button type="button" className="icon-button listen-next" aria-label="Next sentence" title="Next sentence" onClick={listen.next}>
          <SkipForward size={18} aria-hidden />
        </button>
        {/* A question about the sentence being read: the voice stops for it, and goes on after its answer. */}
        {ask && <Speak {...asking.speak} card={bar} />}
        <label className="listen-rate">
          <span className="visually-hidden">Speed</span>
          <select value={rate} title="Reading speed" onChange={(event) => setPrefs({ rate: Number(event.target.value) })}>
            {RATES.map((value) => (
              <option key={value} value={value}>
                {value}x
              </option>
            ))}
          </select>
        </label>
        <StopAtChoice listen={listen} />
        <button type="button" className="icon-button listen-voice" aria-label="Voice settings" title="Voice settings" {...panelButton("reading-voice")}>
          <AudioWaveform size={18} aria-hidden />
        </button>
        <button type="button" className="icon-button" aria-label="Stop listening" title="Stop listening" onClick={onStop}>
          <X size={18} aria-hidden />
        </button>
      </div>
    </div>
  );
}

/** An icon until it is used, then where the voice will stop. The list itself lies over it unseen, so a phone opens its own. */
function StopAtChoice({ listen: { stopAt, setStopAt } }: { listen: Listen }) {
  const counting = typeof stopAt === "number";
  return (
    <span className="listen-until" data-on={stopAt !== null || undefined}>
      <Timer size={18} aria-hidden />
      {stopAt !== null && <span aria-hidden>{counting ? `${stopAt} min` : "Chapter"}</span>}
      <select
        aria-label="When to stop"
        title="When to stop"
        value={counting ? "left" : (stopAt ?? "")}
        onChange={({ target: { value } }) => {
          if (value !== "left") setStopAt(value === "" ? null : value === "chapter" ? value : Number(value));
        }}
      >
        <option value="">Keep going</option>
        <option value="chapter">Stop at the end of the chapter</option>
        {/* A choice of its own, so the same time can be picked again to start it over. */}
        {counting && <option value="left">{stopAt} min left</option>}
        {STOP_AFTER.map((minutes) => (
          <option key={minutes} value={minutes}>
            Stop in {minutes} minutes
          </option>
        ))}
      </select>
    </span>
  );
}
