// Asking while the book is read aloud. A tap on the player's microphone stops the voice at once; at Stop the question
// goes to the book by itself, in an ordinary Ask card on the sentence that was being read; its answer is read aloud;
// then the book goes on from the beginning of that sentence. Anything the reader does with the player meanwhile wins.
// A question in a language that is often misheard (hear/languages.ts, LOOKED_OVER) is shown first, and waits for a tap.
// And while any other microphone on the page is on, the voice is held too: it would hear the book.
import { useEffect, useRef, useState } from "react";
import { MAX_ASK_QUESTION_CHARS, type AskNote } from "../../shared/types.ts";
import { cancelHearing, useHearing } from "../hear/hearing.ts";
import { LOOKED_OVER } from "../hear/languages.ts";
import { useHearOffer } from "../hear/offer.ts";
import type { SpeakProps } from "../hear/Speak.tsx";
import { readAloud, voiceFor } from "./answerVoice.ts";
import type { AloudEvent } from "./ask/useAsk.ts";
import type { AskActions, AskAloud } from "./ask/useAsks.ts";
import type { Listen } from "./useListen.ts";

/** What the page gives the player so that it can ask: its Ask cards, and the ways to ask in one and to take one away. */
export type ListenAsks = { asks: readonly AskNote[]; onAskAloud: AskAloud; onRemove: AskActions["onRemove"] };

export type ListenAsking = {
  /** For the player's microphone button (hear/Speak.tsx): its words are the question, and nothing is typed there. */
  speak: Pick<SpeakProps, "value" | "onWords" | "max" | "quote" | "busy" | "onTap" | "onOver" | "doneLine">;
  /**
   * The question on its way to its answer, with the ways to correct it and to take it back. With `send` it is not on
   * its way yet: the reader looks over what was heard, and sends it with that.
   */
  asked: { question: string; send: (() => void) | null; change: () => void; cancel: () => void } | null;
  /** One short line on where things are: the answer is read, or why the book waits for Play. */
  line: string | null;
  /**
   * A question is being asked or its answer read aloud, or a microphone on the page is open, the player's or any other:
   * what the player says about the book's own voice ("Back to the voice") has no place meanwhile, and would lie over the
   * card the reader speaks or writes in.
   */
  occupied: boolean;
};

/** The keys that move the page. */
const PAGE_KEYS = new Set(["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "]);

type Stage =
  | { at: "speaking" }
  /** The question is shown as it was heard, and goes nowhere until the reader says so. */
  | { at: "look"; question: string }
  | { at: "asked"; question: string }
  /** The question is in its card's box, to be corrected and sent from there. */
  | { at: "changing" }
  | { at: "answer" }
  | { at: "told"; line: string };

const LINES = {
  answer: "Reading the answer. The book goes on after it.",
  changing: "Your question is in its card. Send it there, or press Play to go on.",
  none: "No answer came. Press Play to go on.",
  voice: "This device has no voice for the answer, so it is only shown. Press Play to go on.",
  stopped: "The answer could not be read aloud. Press Play to go on.",
};

/**
 * What the player needs to let its reader ask aloud. `page` is left out where nothing can be asked (no AI helper): the
 * voice is still held while another microphone is on.
 */
export function useListenAsk(listen: Listen, rate: number, page: ListenAsks | undefined): ListenAsking {
  const [stage, setStage] = useState<Stage | null>(null);
  const hearing = useHearing();
  const offer = useHearOffer();
  const on = hearing.by !== null;
  const now = useRef({ listen, rate, page, on });
  now.current = { listen, rate, page, on };
  /** The question that is on its way: what is told of an older one is not heard. */
  const open = useRef<object | null>(null);
  /** Ends the hold this question has on the voice. */
  const release = useRef<((goOn: boolean) => void) | null>(null);
  /** The card the question is in, and whether it has been seen among the page's cards yet. */
  const card = useRef<(ReturnType<AskAloud> & { seen: boolean }) | null>(null);
  /** Stops the answer's voice. */
  const voice = useRef<(() => void) | null>(null);
  /** The player's own microphone is on. */
  const own = useRef(false);
  const about = useRef<Listen["sentence"]>(null);
  /** The language the question was spoken in: the helper answers in it. */
  const spoke = useRef<string>("en");
  if (own.current) spoke.current = hearing.lang ?? offer.lang ?? spoke.current;
  /** The card's box is to take the keyboard once the question is in it. */
  const toBox = useRef(false);
  /**
   * A question was sent, and its card may have taken the page to itself: when the book is read again, its sentence
   * comes back into view, unless the reader has moved the page themselves since the answer came (`moved`).
   */
  const bring = useRef<{ moved: boolean } | null>(null);

  /** What the voice was held for is over: with `goOn` the book reads on by itself, else it waits for Play, and `line` says why. */
  function finish(goOn: boolean, line: string | null = null): void {
    voice.current?.();
    voice.current = null;
    open.current = null;
    card.current?.end();
    card.current = null;
    const go = release.current;
    release.current = null;
    go?.(goOn);
    setStage(line ? { at: "told", line } : null);
  }

  /** The reader has used the player, or the voice is held for something newer: nothing of this goes on over that. */
  function taken(): void {
    release.current = null;
    // A microphone left on would hear the book.
    if (own.current) cancelHearing();
    finish(false);
  }

  /** Gives the question to its card: to ask it at once, or with `boxed` to have it in its box for the reader to correct. */
  function pass(question: string, boxed: boolean): void {
    const passage = about.current;
    if (!passage || !now.current.page) return finish(false, LINES.none);
    const mine = {};
    open.current = mine;
    const asked = now.current.page.onAskAloud(passage, question, (event) => open.current === mine && told(event), boxed);
    // It is over already where its card could not take it (an answer is still written there).
    if (open.current !== mine) return asked.end();
    card.current = { ...asked, seen: false };
    bring.current = { moved: false };
    // A card that is on the page has begun to ask by now, and said so. One that is to have it in its box says when it has.
    if (!boxed) setStage((was) => (was?.at === "asked" ? was : { at: "asked", question }));
  }

  function told(event: AloudEvent): void {
    if (event.kind === "asking") {
      // A next question in the card while its last answer is read: that voice stops for it.
      voice.current?.();
      voice.current = null;
      return setStage({ at: "asked", question: event.question });
    }
    if (event.kind === "none") return event.message === null ? setStage({ at: "changing" }) : finish(false, LINES.none);
    // From here on the page is the reader's: where they take it, it stays.
    if (bring.current) bring.current.moved = false;
    // A microphone that is on would hear the answer.
    if (now.current.on) return finish(false, LINES.stopped);
    const how = voiceFor(event.turn.answer, spoke.current);
    if (!how) return finish(false, LINES.voice);
    setStage({ at: "answer" });
    voice.current = readAloud(event.turn.answer, { rate: now.current.rate, ...how, onEnd: () => finish(true), onStopped: () => finish(false, LINES.stopped) });
  }

  // Another microphone on the page is on while the book is read (a note, a thought, the chapter told back): the voice
  // stops for as long, and reads on from the beginning of its sentence when the microphone is off and the words are in.
  useEffect(() => {
    // The player's own microphone has held the voice in its tap, and holds it for the answer too.
    if (!on || own.current) return;
    // Nothing is heard: the book waits already, and no answer is read.
    if (!now.current.listen.playing && !voice.current) return;
    // An answer that is read stops for it as well (taken), and the book goes on in its place.
    const end = now.current.listen.hold();
    return () => end(true);
  }, [on]);

  // The card was taken away: there is nothing to wait for.
  const asks = page?.asks;
  useEffect(() => {
    const mine = card.current;
    if (!mine || !asks) return;
    if (asks.some((ask) => ask.id === mine.id)) mine.seen = true;
    else if (mine.seen) finish(false);
  }, [asks]);

  // The question is in its card's box, which is drawn by now: the keyboard goes there.
  useEffect(() => {
    if (stage?.at !== "changing" || !toBox.current) return;
    toBox.current = false;
    card.current?.focus();
  }, [stage]);

  // The book is read again, by itself after the answer or with Play: a line that said why it waited has been read,
  // and the sentence is in view again, as "Back to the voice" brings it, for a reader who did not go elsewhere.
  useEffect(() => {
    if (!listen.playing) return;
    setStage((was) => (was?.at === "told" ? null : was));
    const asked = bring.current;
    bring.current = null;
    if (asked && !asked.moved) now.current.listen.showSentence();
  }, [listen.playing]);

  // The reader moves the page themselves: with the wheel, a finger or the keys.
  useEffect(() => {
    const moved = (): void => void (bring.current && (bring.current.moved = true));
    const key = (event: KeyboardEvent): void => void (PAGE_KEYS.has(event.key) && moved());
    window.addEventListener("wheel", moved, { passive: true });
    window.addEventListener("touchmove", moved, { passive: true });
    window.addEventListener("keydown", key);
    return () => {
      window.removeEventListener("wheel", moved);
      window.removeEventListener("touchmove", moved);
      window.removeEventListener("keydown", key);
    };
  }, []);

  useEffect(
    () => () => {
      voice.current?.();
      card.current?.end();
    },
    [],
  );

  return {
    speak: {
      value: "",
      max: MAX_ASK_QUESTION_CHARS,
      quote: listen.sentence?.quote,
      busy: !listen.sentence,
      doneLine: LOOKED_OVER.has(spoke.current) ? "Done. Look over your question." : "Done. Your question is sent.",
      onTap: () => {
        about.current = now.current.listen.sentence;
        // An earlier question of this player is told that it was taken (taken), inside this call.
        release.current = now.current.listen.hold(taken);
        own.current = true;
        setStage({ at: "speaking" });
      },
      onWords: (said) => {
        const question = said.trim();
        if (!question || !about.current || !now.current.page) return;
        if (!LOOKED_OVER.has(spoke.current)) return pass(question, false);
        // The voice stays held for as long as the reader looks.
        open.current = {};
        setStage({ at: "look", question });
      },
      onOver: () => {
        own.current = false;
        // Nothing was said, or the reader took it back: the blue has said so, and the book waits for Play.
        if (release.current && !open.current) finish(false);
      },
    },
    asked:
      stage?.at === "asked" || stage?.at === "look"
        ? {
            question: stage.question,
            send: stage.at === "look" ? () => pass(stage.question, false) : null,
            change: () => {
              toBox.current = true;
              if (stage.at === "look") pass(stage.question, true);
              else card.current?.stop();
            },
            cancel: () => {
              const mine = card.current;
              mine?.end();
              mine?.stop();
              // A card made for this question alone goes with it.
              const note = mine?.made ? now.current.page?.asks.find((ask) => ask.id === mine.id) : undefined;
              if (note && note.turns.length === 0) now.current.page?.onRemove(note);
              finish(false);
            },
          }
        : null,
    line: stage?.at === "answer" ? LINES.answer : stage?.at === "changing" ? LINES.changing : stage?.at === "told" ? stage.line : null,
    occupied: on || (stage !== null && stage.at !== "told"),
  };
}
