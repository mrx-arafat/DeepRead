// How the book is voiced so it sounds read by a person: the pauses a reader makes at punctuation and between sentences.
// Browsers ignore SSML, so the pauses come from the text the voice is given and from silences between utterances.

// A dash joining words ("philosophy\u2014for", "real--or", "matter \u2013 something", "matter - something") is a pause a
// reader makes, but voices often run straight over it. A dash inside a number range ("1685\u20131753"), a hyphen inside
// a word ("sea-reach") and a minus ("5 - 3") are left alone.
const JOINING_DASH = /\s*(?:\u2014|--)\s*|\s+\u2013\s+|\s+-\s+(?!\d)/g;

/** `text` as the voice should read it, and a way back from an offset in it to the same place in `text`. */
export function forSpeech(text: string): { text: string; original: (offset: number) => number } {
  // Where each stretch of the spoken text starts, and where the same stretch starts in the book's text.
  const stretches: Array<{ spoken: number; book: number }> = [{ spoken: 0, book: 0 }];
  let spoken = "";
  let from = 0;
  for (const match of text.matchAll(JOINING_DASH)) {
    spoken += `${text.slice(from, match.index)}, `;
    from = match.index + match[0].length;
    stretches.push({ spoken: spoken.length, book: from });
  }
  spoken += text.slice(from);
  return {
    text: spoken,
    original(offset) {
      const stretch = stretches.findLast((candidate) => candidate.spoken <= offset) ?? { spoken: 0, book: 0 };
      return stretch.book + offset - stretch.spoken;
    },
  };
}

/** Silences in milliseconds at the normal speed, from the last sound of a sentence to the first of the next. */
const PAUSES = {
  // Longer than the 300 ms or so a narrator leaves at a comma, and growing with the length of the phrase.
  shortSentence: 450,
  longSentence: 600,
  paragraph: 1100,
  // Between two words of one sentence, when a picture or a badly made file puts them in two paragraphs.
  sameSentence: 120,
  // Audiobook standards leave about 2.5 s after a chapter title.
  heading: 1800,
  title: 2500,
};

/** A sentence this long (about ten syllables) or longer is taken a breath after. */
const LONG_SENTENCE_CHARS = 45;

export type Spoken = { blockId: string; kind: "text" | "heading" | "title"; length: number; text?: string };

/** Whether `next` carries on the sentence `ended` stopped in: no end mark before it, and it starts with a small letter that is not a list's "a." or a footnote's "f". */
const carriesOn = (ended = "", next = ""): boolean => /[\p{L},-]$/u.test(ended) && /^\p{Ll}(?![.)\s])/u.test(next);

/** How long to stay silent after `ended` before `next` begins, as a reader would. The voice shortens it at a faster speed. */
export function pauseBetween(ended: Spoken, next: Spoken): number {
  if (ended.kind === "title") return PAUSES.title;
  if (ended.kind === "heading" || next.kind !== "text") return PAUSES.heading;
  if (ended.blockId !== next.blockId) return carriesOn(ended.text, next.text) ? PAUSES.sameSentence : PAUSES.paragraph;
  return Math.max(ended.length, next.length) >= LONG_SENTENCE_CHARS ? PAUSES.longSentence : PAUSES.shortSentence;
}

export type VoiceInfo = { name: string; lang: string; localService: boolean };

// Voices that ship with macOS for fun or as old robot voices. They are listed first alphabetically, so with no better
// voice to separate them one of them would be read to the reader.
const NOVELTY = /^(Albert|Bad News|Bahh|Bells|Boing|Bubbles|Cellos|Fred|Good News|Jester|Junior|Kathy|Organ|Ralph|Superstar|Trinoids|Whisper|Wobble|Zarvox)\b/;

/**
 * The most natural-sounding English voice. One that runs on this computer comes first: network voices cut a long
 * sentence off after about fifteen seconds in Chrome and, like every Android voice, may report no word positions,
 * which the highlight needs.
 */
export function pickVoice<T extends VoiceInfo>(voices: T[]): T | null {
  const score = (voice: VoiceInfo) =>
    (voice.localService ? 4 : 0) +
    (/premium|enhanced|natural/i.test(voice.name) ? 3 : 0) +
    (/samantha|ava|allison|daniel/i.test(voice.name) ? 2 : 0) +
    (voice.lang === "en-US" ? 1 : 0) -
    (NOVELTY.test(voice.name) ? 20 : 0);
  return voices.filter((voice) => voice.lang.startsWith("en")).sort((a, b) => score(b) - score(a))[0] ?? null;
}
