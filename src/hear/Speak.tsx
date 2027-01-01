// Speaking instead of typing, for any box a reader writes in: one round microphone button. A tap floods the box's card
// with blue, out of the button; the voice stands in it as yellow bars, about as wide as its words will be, and at each
// pause the bars fold up and the words rise in their place, in white. The same button stops it, and the words go into
// the box after what was typed, where the reader checks them before anything is sent or saved.
import { Mic, X } from "lucide-react";
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { HearLang } from "../../shared/hear.ts";
import { scrollBehavior } from "../motion.ts";
import { AIR, bringIn } from "../reader/bringIn.ts";
import { clearBottom, inPages } from "../reader/paging.ts";
import { topbarBottom } from "../reader/readerViewport.ts";
import {
  beginHearing,
  cancelHearing,
  dropPhrase,
  HEAR_SECONDS,
  hearAgain,
  heardNow,
  hearIn,
  keepHeard,
  leaveHearing,
  sendAgain,
  stopHearing,
  useHearing,
  watchLevel,
  type Hearing,
  type Phrase,
} from "./hearing.ts";
import "./hear.css";
import { inSight, ownLang, SPOKEN } from "./languages.ts";
import { markHearTold, setHearLang, useHearOffer } from "./offer.ts";
import { strokes } from "./phrases.ts";
import { clock, roomAfter, withSaid } from "./words.ts";

/** One bar for each 50 ms of sound, this many pixels apart, in a line this tall. */
const PITCH = 6;
const TALL = 32;
const FLOOD_MS = 480;
const EBB_MS = 340;
const EASE = "cubic-bezier(0.3, 0.7, 0.1, 1)";
/** The button shows the voice's bars this long before the middle one becomes the stop square. */
const WAVE_MS = 1600;
/** A second tap this soon after the one that stopped the speaking is the same thumb, not a wish to leave the last words. */
const SAME_TAP_MS = 700;

export type SpeakProps = {
  /** What the box holds. */
  value: string;
  /** The box's new words: what it held, then what was said. Nothing is sent or saved here: the reader checks them first. */
  onWords: (value: string) => void;
  /** The most characters the box holds. */
  max: number;
  /** The card that turns blue while the reader speaks. */
  card: RefObject<HTMLElement | null>;
  /** The words of the book this is about. */
  quote?: string;
  /** Seconds of speaking one tap holds. */
  seconds?: number;
  /** The box takes no words just now. */
  busy?: boolean;
  /** The box itself, where it is one the reader types in: after the speaking the end of what was said is in sight in it. */
  field?: RefObject<HTMLTextAreaElement | null>;
  /** Told inside the tap that starts a speaking, before the microphone is asked for (the player stops its voice there). */
  onTap?: () => void;
  /** Told when that speaking is over and the microphone is off: `words` is whether any were put into the box. */
  onOver?: (words: boolean) => void;
  /** What a screen reader hears when the words are in, where they do not go into a box (the player sends them as a question). */
  doneLine?: string;
};

/** No animation: the reader asked their device for less motion, or the device is a slow one (deviceTier.ts). */
const still = (): boolean => window.matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.dataset.tier === "low";

function bars(levels: readonly number[], top: number): string {
  const width = levels.length * PITCH;
  const path = levels.map((level, i) => {
    const tall = 3 + (TALL - 8) * Math.min(1, level / top) ** 2.2;
    return `M${i * PITCH + PITCH / 2} ${((TALL - tall) / 2).toFixed(1)}v${tall.toFixed(1)}`;
  });
  return `<svg width="${width}" height="${TALL}" viewBox="0 0 ${width} ${TALL}" aria-hidden="true"><path d="${path.join("")}"/></svg>`;
}

/** Draws a phrase's bars in `line`, a group for each word-sized piece. Only the groups from the last one drawn on can have changed. */
function drawBars(line: HTMLElement, levels: readonly number[], drawn: number): number {
  const groups = strokes(levels);
  const top = Math.max(0.01, ...levels);
  for (let i = Math.max(0, drawn - 1); i < groups.length; i += 1) {
    let group = line.children[i] as HTMLElement | undefined;
    if (!group) {
      group = document.createElement("span");
      group.style.animationDelay = `${i * 110}ms`;
      line.append(group);
    }
    group.innerHTML = bars(groups[i]!, Math.max(0.75 * top, ...groups[i]!));
  }
  while (line.children.length > groups.length) line.lastElementChild?.remove();
  return groups.length;
}

/** The bars of a phrase fold up where they stood, one word after the other, while its words rise. */
function fold(line: HTMLElement, ghosts: HTMLElement): void {
  const from = ghosts.getBoundingClientRect();
  Array.from(line.children).forEach((group, i, all) => {
    const spot = group.getBoundingClientRect();
    const ghost = document.createElement("span");
    ghost.className = "hear-ghost";
    ghost.append(...group.childNodes);
    ghost.style.cssText = `left:${spot.left - from.left}px;top:${spot.top - from.top}px;animation-delay:${Math.round((i / all.length) * 320)}ms`;
    ghost.addEventListener("animationend", () => ghost.remove());
    ghosts.append(ghost);
  });
}

function PhraseView({ phrase, ghosts }: { phrase: Phrase; ghosts: RefObject<HTMLElement | null> }): ReactNode {
  const line = useRef<HTMLSpanElement>(null);
  const { state, levels } = phrase;

  useEffect(() => {
    const at = line.current;
    if (state !== "speaking" || !at) return;
    let drawn = 0;
    const draw = (): void => {
      drawn = drawBars(at, levels, drawn);
    };
    draw();
    return watchLevel(draw);
  }, [state, levels]);

  // The bars are this component's own: React draws none of them, so it never takes one away.
  useLayoutEffect(() => {
    const at = line.current;
    if (!at || state === "speaking") return;
    if (state === "heard") {
      if (!still() && ghosts.current) fold(at, ghosts.current);
      at.replaceChildren();
    } else if (at.childElementCount > 0) drawBars(at, levels, 0);
    at.hidden = state === "heard" || state === "lost" || at.childElementCount === 0;
  }, [state, levels, ghosts]);

  const words = phrase.text.split(/\s+/).filter(Boolean);
  return (
    <span className="hear-phrase" data-state={state}>
      <span className="hear-bars" ref={line} />
      {words.map((word, i) => (
        <Fragment key={i}>
          {i > 0 && " "}
          {/* Each word waits until the bars that stood there are down. */}
          <span className="hear-word" style={{ animationDelay: `${Math.round((i / words.length) * 360) + 190}ms` }}>
            {word}
          </span>
        </Fragment>
      ))}
      {state === "lost" && (
        <button type="button" className="hear-chip" onClick={() => dropPhrase(phrase.id)}>
          Not caught. Say it again
          <X size={16} aria-hidden />
        </button>
      )}
    </span>
  );
}

type Phase = "on" | "full" | "going";
type Spot = { x: number; y: number; wide: number };

/** Where the middle of `part` is, seen from the top left corner of `frame`. */
function spotIn(part: Element, frame: Element): Spot {
  const one = part.getBoundingClientRect();
  const all = frame.getBoundingClientRect();
  return { x: one.left + one.width / 2 - all.left, y: one.top + one.height / 2 - all.top, wide: one.width };
}

type LayerProps = {
  hearing: Hearing;
  phase: Phase;
  onPhase: (phase: Phase | null) => void;
  card: RefObject<HTMLElement | null>;
  mic: RefObject<HTMLElement | null>;
  typed: string;
  quote: string | undefined;
  seconds: number;
  /** Listens again, after a microphone that did not start or heard nothing. Called inside the tap. */
  onAgain: () => void;
};

function Layer({ hearing, phase, onPhase, card, mic, typed, quote, seconds, onAgain }: LayerProps): ReactNode {
  const offer = useHearOffer();
  const [own] = useState(ownLang);
  const layer = useRef<HTMLDivElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLDivElement>(null);
  const ghosts = useRef<HTMLSpanElement>(null);
  const time = useRef<HTMLSpanElement>(null);
  const line = useRef<HTMLElement>(null);
  const live = useRef<HTMLElement>(null);
  const wave = useRef<HTMLSpanElement>(null);
  const ring = useRef<HTMLElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const stopped = useRef(0);
  const tall = useRef(0);
  const [more, setMore] = useState(false);
  const [waved, setWaved] = useState(false);
  const { state, phrases, trouble } = hearing;
  const lang = hearing.lang ?? "en";

  // The blue comes out of the round button and goes back into it, while the card takes the height the speaking needs.
  useLayoutEffect(() => {
    const frame = card.current;
    const blue = layer.current;
    const round = stop.current;
    const button = mic.current;
    if (!frame || !blue || !round || phase === "full") return;
    const opening = phase === "on";
    const end = (): void => onPhase(opening ? "full" : null);
    const timing = { duration: opening ? FLOOD_MS : EBB_MS, easing: EASE };
    const measure = (): { tall: number; from: Spot | null; to: Spot } => ({
      tall: frame.offsetHeight,
      from: button && spotIn(button, blue),
      to: spotIn(round, blue),
    });
    const home = (at: { from: Spot | null; to: Spot }): string =>
      at.from ? `translate(${at.from.x - at.to.x}px, ${at.from.y - at.to.y}px) scale(${at.from.wide / at.to.wide})` : "none";
    const circle = (size: number, at: Spot | null): string => `circle(${Math.ceil(size)}px at ${at?.x ?? 0}px ${at?.y ?? 0}px)`;
    const reach = (at: Spot | null): number => {
      const box = blue.getBoundingClientRect();
      return at ? Math.hypot(Math.max(at.x, box.width - at.x), Math.max(at.y, box.height - at.y)) : Math.hypot(box.width, box.height);
    };

    if (opening) {
      // A card that scrolls is held where it is.
      place(frame, blue);
      frame.style.overflow = "hidden";
      if (getComputedStyle(frame).position === "static") frame.style.position = "relative";
      // As much room at the foot as the card keeps for itself: a sheet at the bottom of a phone stays clear of the home bar.
      const foot = parseFloat(getComputedStyle(frame).paddingBottom);
      if (foot > parseFloat(getComputedStyle(blue).paddingBottom)) blue.style.paddingBottom = `${foot}px`;
      const before = measure();
      frame.style.minHeight = `${roomFor(blue)}px`;
      place(frame, blue);
      const after = measure();
      round.focus({ preventScroll: true });
      if (still()) return end();
      if (after.tall > before.tall) frame.animate([{ minHeight: `${before.tall}px` }, { minHeight: `${after.tall}px` }], timing);
      blue.animate([{ clipPath: circle(24, before.from) }, { clipPath: circle(reach(after.from), after.from) }], timing);
      round.animate([{ transform: home(before) }, { transform: "none" }], timing);
      const done = setTimeout(end, FLOOD_MS);
      return () => clearTimeout(done);
    }

    if (blue.contains(document.activeElement) || document.activeElement === document.body) button?.focus({ preventScroll: true });
    if (still()) return end();
    // Once the box has taken the height its new words need: the card's own layout runs after this one.
    let done = 0;
    const frameAsked = requestAnimationFrame(() => {
      const before = measure();
      const reached = reach(before.from);
      frame.style.minHeight = "";
      const after = measure();
      if (before.tall !== after.tall) frame.animate([{ minHeight: `${before.tall}px` }, { minHeight: `${after.tall}px` }], timing);
      blue.animate([{ clipPath: circle(reached, before.from) }, { clipPath: circle(0, after.from) }], { ...timing, fill: "forwards" });
      round.animate([{ transform: "none" }, { transform: home(after) }], { ...timing, fill: "forwards" });
      done = window.setTimeout(end, EBB_MS);
    });
    return () => {
      cancelAnimationFrame(frameAsked);
      clearTimeout(done);
    };
  }, [phase, card, mic, onPhase]);

  // The card is the reader's again when the blue is gone, or when the box goes away under it.
  useLayoutEffect(() => {
    const frame = card.current;
    if (!frame) return;
    frame.dataset.hear = phase;
    return () => {
      delete frame.dataset.hear;
    };
  }, [phase, card]);
  useLayoutEffect(() => {
    const frame = card.current;
    return () => {
      if (!frame) return;
      frame.style.minHeight = "";
      frame.style.overflow = "";
      if (frame.style.position === "relative") frame.style.position = "";
    };
  }, [card]);

  // The card grows with what the blue holds, as far as the window lets it; after that the words scroll, the last ones
  // in sight. `all`: a part of the blue came or went (a notice, a language), so its height is measured whatever the words do.
  function follow(all = false): void {
    const box = stage.current;
    const frame = card.current;
    const blue = layer.current;
    if (!box || !frame || !blue || (!all && box.scrollHeight === tall.current)) return;
    if (blue.dataset.phase === "full") {
      const need = roomFor(blue);
      if (need > frame.offsetHeight) {
        frame.style.minHeight = `${need}px`;
        place(frame, blue);
        keepInSight(frame);
      }
    }
    tall.current = box.scrollHeight;
    box.scrollTop = box.scrollHeight;
    const mid = middle.current;
    if (mid) mid.scrollTop = mid.scrollHeight;
    // Where the first lines have gone up out of sight, the edge they went under is soft (hear.css). A part of a pixel
    // is the browser's rounding, not a line that has gone.
    blue.toggleAttribute("data-over", box.scrollTop > 1 || (mid !== null && mid.scrollTop > 1));
  }

  // The stop button is never below the window, and a turned phone does not leave the card taller than its window.
  useEffect(() => {
    const frame = card.current;
    const blue = layer.current;
    if (phase !== "full" || !frame || !blue) return;
    // What was said while the blue came in has its room now.
    follow(true);
    keepInSight(frame);
    const fit = (): void => {
      frame.style.minHeight = `${roomFor(blue)}px`;
      place(frame, blue);
      keepInSight(frame);
    };
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `follow` reads the parts through their refs
  }, [phase, card]);

  // Escape closes the speaking, and nothing around it: not the card, not the page's own keys.
  useEffect(() => {
    if (phase === "going") return;
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelHearing();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [phase]);

  // The voice itself, 20 times a second: drawn here and not by React, which would draw the whole card for each.
  useEffect(() => {
    const moving = !still();
    return watchLevel(() => {
      const { level, seconds: listened } = heardNow();
      if (time.current) time.current.textContent = clock(listened);
      if (line.current) line.current.style.transform = `scaleX(${Math.min(1, listened / seconds)})`;
      const loud = moving ? Math.min(1, level * 1.6) : 0.3;
      const now = performance.now();
      Array.from(live.current?.children ?? []).forEach((bar, i) => {
        (bar as HTMLElement).style.transform = `scaleY(${(0.14 + loud * (0.45 + 0.4 * Math.sin(now / 90 + i * 1.9))).toFixed(2)})`;
      });
      // The bars of a phrase being said reach a new line.
      follow();
      if (!moving) return;
      Array.from(wave.current?.children ?? []).forEach((bar, i) => {
        (bar as HTMLElement).style.transform = `scaleY(${(0.2 + loud * (0.5 + 0.3 * Math.sin(now / 80 + i * 1.7))).toFixed(2)})`;
      });
      if (ring.current) ring.current.style.transform = `scale(${(1.12 + 0.34 * loud + 0.03 * Math.sin(now / 420)).toFixed(3)})`;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `follow` reads the parts through their refs
  }, [seconds]);

  useLayoutEffect(() => {
    if (state !== "listening" && ring.current) ring.current.style.transform = "";
    follow(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `follow` reads the parts through their refs
  }, [state, phrases, trouble, more]);

  useEffect(() => {
    if (state !== "listening") return setWaved(false);
    const shown = setTimeout(() => setWaved(true), WAVE_MS);
    return () => clearTimeout(shown);
  }, [state]);

  const failed = state === "failed";
  const unsent = !failed && trouble !== null;
  const look = state === "finishing" ? "busy" : state === "listening" ? (waved || still() ? "stop" : "wave") : "mic";
  const round = failed ? "Speak" : state === "finishing" ? "Use the words so far" : "Stop";
  const says = failed
    ? "Not listening"
    : state === "asking"
      ? "Allow the microphone"
      : hearing.full === "room"
        ? "The box is full"
        : hearing.full === "time"
          ? "That is all the time"
          : state === "finishing"
            ? "Writing the last words"
            : phrases.length === 0
              ? "Speak now"
              : "Listening";
  const shown = more ? offer.languages : inSight(offer.languages, lang, own);
  const last = phrases[phrases.length - 1];
  // After a change of language: the words said just before it may have been meant in the new one.
  const again = state === "listening" && last && (last.state === "heard" || last.state === "lost") && last.lang !== lang ? last : null;

  function pick(next: HearLang): void {
    hearIn(next);
    setHearLang(next);
  }

  function tap(): void {
    if (failed) return onAgain();
    if (state === "finishing") {
      if (Date.now() - stopped.current > SAME_TAP_MS) keepHeard();
      return;
    }
    stopped.current = Date.now();
    stopHearing();
  }

  return (
    // `data-panel-open`: the page's own keys, and the Escape that closes a docked card, leave an open panel alone (overlayOpen.ts).
    <div className="hear" ref={layer} role="group" aria-label="Speaking" data-panel-open="" data-phase={phase} data-state={state}>
      <div className="hear-top">
        <p className="hear-state">
          <b>{says}</b>
          {!failed && state !== "asking" && (
            <span className="hear-time" ref={time}>
              0:00
            </span>
          )}
        </p>
        {!failed && offer.languages.length > 1 && (
          <div className="hear-langs" role="group" aria-label="Language you speak">
            {shown.map((one) => (
              <button key={one} type="button" lang={one} aria-pressed={one === lang} onClick={() => pick(one)}>
                {SPOKEN[one]}
              </button>
            ))}
            {!more && shown.length < offer.languages.length && (
              <button type="button" onClick={() => setMore(true)}>
                More
              </button>
            )}
          </div>
        )}
      </div>
      {quote && !failed && <p className="hear-quote">{quote}</p>}
      <div className="hear-middle" ref={middle}>
        <div className="hear-stage" ref={stage} dir="auto">
          <span className="hear-ghosts" ref={ghosts} aria-hidden="true" />
          {failed ? (
            <p className="hear-trouble" role="alert">
              {trouble?.words}
            </p>
          ) : (
            <>
              {typed.trim() && <span className="hear-before">{typed.trim()} </span>}
              {phrases.map((phrase) => (
                <Fragment key={phrase.id}>
                  <PhraseView phrase={phrase} ghosts={ghosts} />{" "}
                </Fragment>
              ))}
              {again && (
                <button type="button" className="hear-chip" onClick={() => hearAgain(again.id)}>
                  Hear that again in <span lang={lang}>{SPOKEN[lang]}</span>
                </button>
              )}
              <i className="hear-live" ref={live} aria-hidden="true">
                <i />
                <i />
                <i />
                <i />
              </i>
            </>
          )}
        </div>
        {!offer.told && !failed && <p className="hear-told">Your voice is turned into words on DeepRead's server. It is not kept.</p>}
        {unsent && (
          <div className="hear-unsent" role="alert">
            <p>{trouble.words} What you said is kept.</p>
            <button type="button" className="hear-chip" onClick={sendAgain}>
              Send it again
            </button>
            {state === "finishing" && phrases.some((phrase) => phrase.state === "heard") && (
              <button type="button" className="hear-chip" onClick={keepHeard}>
                Use the words so far
              </button>
            )}
          </div>
        )}
      </div>
      <div className="hear-foot">
        <button type="button" className="hear-cancel" onClick={cancelHearing}>
          {failed ? "Close" : "Cancel"}
        </button>
        <button type="button" className="hear-stop" ref={stop} aria-label={round} title={round} data-look={look} onClick={tap}>
          <i className="hear-ring" ref={ring} />
          <span className="hear-disc" aria-hidden="true">
            <Mic size={24} />
            <span className="hear-wave" ref={wave}>
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <i className="hear-square" />
            <i className="hear-busy" />
          </span>
        </button>
      </div>
      <i className="hear-line" ref={line} aria-hidden="true" />
    </div>
  );
}

/**
 * The stop button is never below the window, nor under one of its bars. A sheet or a docked card stands still in the
 * window and scrolls in itself; a card in the page moves with it, its foot first: that is where the button is.
 */
function keepInSight(frame: HTMLElement): void {
  const behavior = scrollBehavior();
  if (!movesWithPage(frame)) return frame.scrollIntoView({ block: "nearest", behavior });
  if (inPages()) return bringIn(frame, behavior);
  const box = frame.getBoundingClientRect();
  const under = box.bottom + AIR - clearBottom();
  const over = box.top - AIR - topbarBottom();
  if (under > 0) window.scrollBy({ top: under, behavior });
  else if (over < 0) window.scrollBy({ top: Math.max(over, under), behavior });
}

/** Whether the card is part of the page and scrolls with it: not a sheet, a dialog or a card docked to the window. */
function movesWithPage(frame: HTMLElement): boolean {
  let held: Element | null = frame;
  while (held instanceof HTMLElement && held.offsetParent) held = held.offsetParent;
  return held === document.body;
}

/** The most room the window has for a card that is spoken into: between its bars where the card is part of the page, else all of it. */
function roomIn(frame: HTMLElement): number {
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
  const free = (window.visualViewport?.height ?? window.innerHeight) - rem;
  return movesWithPage(frame) ? Math.min(free, clearBottom() - topbarBottom() - 2 * AIR) : free;
}

/**
 * Lays the blue over the card: over what is in sight of a card that scrolls in itself, and over the foot of one that is
 * taller than the window has room for, so that the state, the language, the words and the stop button are in sight together.
 */
function place(frame: HTMLElement, blue: HTMLElement): void {
  const scrolled = frame.scrollTop;
  const above = Math.max(0, frame.clientHeight - roomIn(frame));
  blue.style.top = `${scrolled + above}px`;
  blue.style.bottom = `${-scrolled}px`;
}

/** The height the card needs while it is spoken into: what the blue holds, and never more than the window has room for. */
function roomFor(blue: HTMLElement): number {
  const frame = blue.parentElement;
  const most = frame ? roomIn(frame) : window.innerHeight;
  const measure = (): number => {
    const { top, bottom } = blue.style;
    // Let go of the card's edges for a moment, it is as tall as its own parts.
    blue.style.bottom = "auto";
    // Rounded up: a part of a pixel too little, and the words would scroll by that part under a scroll bar.
    const tall = Math.ceil(blue.getBoundingClientRect().height);
    blue.style.top = top;
    blue.style.bottom = bottom;
    return tall;
  };
  delete blue.dataset.short;
  let tall = measure();
  // A low window: first the passage's line gives its room to the words, then the first-time line, and what still does
  // not fit scrolls between the top line and the foot (hear.css).
  for (const short of ["quote", "all"]) {
    if (tall <= most) break;
    blue.dataset.short = short;
    tall = measure();
  }
  return Math.min(tall, most);
}

/**
 * The round microphone button of a box. It is there only where the server understands a language, the browser can
 * record and the device is online, and that is decided when the box appears: an answer that comes later never moves a box.
 */
export function Speak({ value, onWords, max, card, quote, seconds = HEAR_SECONDS, busy = false, field, onTap, onOver, doneLine = "Done. The words are in the box." }: SpeakProps): ReactNode {
  const offer = useHearOffer();
  const [slot, setSlot] = useState(() => offer.languages.length > 0);
  const hearing = useHearing();
  const [me] = useState(() => ({}));
  const mine = hearing.by === me;
  const [shown, setShown] = useState(hearing);
  const [phase, setPhase] = useState<Phase | null>(null);
  const [typed, setTyped] = useState("");
  const [told, setTold] = useState("");
  const [landed, setLanded] = useState(0);
  const mic = useRef<HTMLButtonElement>(null);
  const latest = useRef({ onWords, max, onOver, doneLine });
  const announced = useRef(new Set<number>());
  /** Whether the speaking going on has put words into the box. */
  const gave = useRef(false);

  // What was last seen of this box's speaking stays drawn while the blue goes back into the button.
  if (mine && shown !== hearing) setShown(hearing);
  if (mine && (phase === null || phase === "going")) setPhase("on");
  if (!mine && (phase === "on" || phase === "full")) setPhase("going");

  useLayoutEffect(() => {
    latest.current = { onWords, max, onOver, doneLine };
  });
  useEffect(() => () => leaveHearing(me), [me]);
  useEffect(() => {
    if (mine) return () => latest.current.onOver?.(gave.current);
  }, [mine]);

  // An answer that comes late never moves a box in sight. A card that is put away takes it, for when it is opened again:
  // looked at after each drawing, since being put away changes nothing here.
  useEffect(() => {
    const can = offer.languages.length > 0;
    if (can !== slot && !card.current?.getClientRects().length) setSlot(can);
  });

  // The words are in the box, which has taken the height they need: the end of what was said is in sight in it, and
  // the card's foot with the box is in the window.
  useEffect(() => {
    if (landed === 0) return;
    const box = field?.current;
    if (box) box.scrollTop = box.scrollHeight;
    if (card.current) keepInSight(card.current);
  }, [landed, field, card]);

  // For a screen reader: that it listens, then the words as they come. "Done" is said where the words are put in.
  useEffect(() => {
    if (!mine) return;
    if (hearing.state === "listening" && hearing.phrases.length === 0) setTold("Listening");
    for (const phrase of hearing.phrases) {
      if (phrase.state !== "heard" || announced.current.has(phrase.id)) continue;
      announced.current.add(phrase.id);
      setTold(phrase.text);
    }
  }, [mine, hearing]);

  const filled = value.trim() !== "";
  const room = roomAfter(value, max);
  const label = room === 0 ? "This box is full" : filled ? "Speak more" : "Speak";

  function begin(): void {
    const lang = offer.lang;
    if (!lang || busy || room === 0) return;
    const before = value;
    gave.current = false;
    onTap?.();
    setTyped(before);
    setTold("");
    beginHearing(me, {
      lang,
      seconds,
      room,
      done: (said) => {
        gave.current = true;
        latest.current.onWords(withSaid(before, said, latest.current.max));
        setLanded((count) => count + 1);
        // The first-time line counts as read only where the window had room to show it.
        if (card.current?.querySelector(".hear-told")?.getClientRects().length) markHearTold();
        setTold(latest.current.doneLine);
      },
    });
  }

  if (!slot) return null;
  const offered = offer.languages.length > 0 || phase !== null;
  return (
    <>
      {offered ? (
        <button
          ref={mic}
          type="button"
          className="hear-mic"
          data-filled={filled || undefined}
          aria-label={label}
          title={label}
          aria-disabled={busy || room === 0 || undefined}
          onClick={begin}
        >
          <Mic size={20} aria-hidden />
        </button>
      ) : (
        // Offline, or the server stopped listening: the button's place stays, so the box does not move.
        <span className="hear-mic" data-away="" aria-hidden="true" />
      )}
      <span className="visually-hidden" role="status">
        {told}
      </span>
      {phase !== null &&
        card.current &&
        createPortal(
          <Layer hearing={shown} phase={phase} onPhase={setPhase} card={card} mic={mic} typed={typed} quote={quote} seconds={seconds} onAgain={begin} />,
          card.current,
        )}
    </>
  );
}
