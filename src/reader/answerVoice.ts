// An answer read aloud for a reader who asked while the book was read to them (useListenAsk.ts): in the voice the book
// has, a sentence at a time as the book is read, and without the marks for its sources.
import type { Block } from "../../shared/types.ts";
import { plainAnswer } from "./ask/askText.ts";
import { canSpeak, prepareSpeech, speak, type Coming } from "./speech.ts";
import { sentencesOf, type Sentence } from "./textRanges.ts";
import { forSpeech, pauseBetween, type Spoken } from "./voicing.ts";

/** How many of an answer's coming sentences the natural voice makes while one is read, as it does for the book. */
const AHEAD = 3;
/** This much of an answer's letters in English's own script, and it is read as English. */
const MOSTLY = 0.8;

/** The voice that reads an answer: the book's own, or with `lang` this device's voice for that language. */
export type AnswerVoice = { lang?: string };

/**
 * The voice for the answer to a question that was spoken in `spoke`. The helper answers in the language of the question
 * (server/prompts.ts); the book's voice reads English, as it reads the book, and any other language needs a voice of
 * this device. Null where there is none: the answer is then only shown.
 */
export function voiceFor(answer: string, spoke: string): AnswerVoice | null {
  const letters = answer.match(/\p{L}/gu)?.length ?? 0;
  const latin = answer.match(/\p{Script=Latin}/gu)?.length ?? 0;
  // Words in another script are not English, whatever was spoken.
  if (spoke === "en") return latin >= letters * MOSTLY ? {} : null;
  if (!canSpeak) return null;
  const has = speechSynthesis.getVoices().some((voice) => voice.lang.toLowerCase().split(/[-_]/)[0] === spoke);
  return has ? { lang: spoke } : null;
}

/** What is said of an answer: its lines as sentences, with no marks, no bold and no list signs. */
export function answerSentences(answer: string): Sentence[] {
  const lines = plainAnswer(answer)
    .split("\n")
    .map((line) => line.replace(/^(?:[-*\u2022]|\d+[.)])\s+/, "").trim())
    .filter(Boolean);
  return sentencesOf(lines.map((text, at): Block => ({ id: `answer-${at}`, type: "paragraph", text, page: 0 })));
}

const spoken = (one: Sentence): Spoken => ({ blockId: one.blockId, kind: "text", length: one.end - one.start, text: one.text });

/**
 * Reads `answer` aloud. `onEnd` when it was read to its end; `onStopped` when it could not be, or something else took
 * the voice or the sound. Returns a function that stops it, after which neither is called.
 */
export function readAloud(answer: string, { rate, lang, onEnd, onStopped }: AnswerVoice & { rate: number; onEnd: () => void; onStopped: () => void }): () => void {
  const sentences = answerSentences(answer);
  let at = 0;
  let over = false;
  let cancel = (): void => {};
  const end = (told: () => void): void => {
    if (over) return;
    over = true;
    cancel();
    told();
  };
  const say = (): void => {
    const one = sentences[at];
    if (!one) return end(onEnd);
    const before = sentences[at - 1];
    cancel = speak(forSpeech(one.text).text, {
      rate,
      silence: before ? pauseBetween(spoken(before), spoken(one)) : 0,
      ...(lang && { lang, engine: "device" as const }),
      onEnd: () => {
        if (over) return;
        at++;
        say();
      },
      onInterrupted: () => end(onStopped),
      onCut: (gone) => gone && end(onStopped),
      onError: () => end(onStopped),
    });
    if (lang) return;
    const coming: Coming[] = [];
    for (let next = at + 1; next < sentences.length; next++) {
      coming.push({ text: forSpeech(sentences[next]!.text).text, silence: pauseBetween(spoken(sentences[next - 1]!), spoken(sentences[next]!)) });
    }
    prepareSpeech(coming, Math.min(coming.length, AHEAD));
  };
  say();
  return () => {
    if (over) return;
    over = true;
    cancel();
  };
}
