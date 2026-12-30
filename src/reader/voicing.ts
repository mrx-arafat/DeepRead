// How the book is voiced so it sounds read by a person: the pauses a reader makes at punctuation and between sentences.
// Browsers ignore SSML, so the pauses come from the text the voice is given and from silences between utterances.

// A dash joining words ("philosophy\u2014for", "real--or", "matter \u2013 something", "matter - something") is a pause a
// reader makes, but voices often run straight over it. A dash inside a number range ("1685\u20131753"), a hyphen inside
// a word ("sea-reach") and a minus ("5 - 3") are left alone. Several dashes together are one pause. So are stars that
// stand by themselves for lines left out ("rays * * * * Man was born"), which a voice would read out as "asterisk".
const BREAK = /(?:\s*(?:\u2014|--))+\s*|\s+\u2013\s+|\s+-\s+(?!\d)|(?:^|\s+)\*(?:\s*\*)*(?=\s|$)\s*/g;
/** The text before a break already ends in a mark the voice pauses at, with or without a closing quote after it. */
const MARKED = /[,;:.!?\u2026]["'\u201d\u2019)\]]*$/;
/** What follows a break closes a quote or a bracket: a straight quote does when no word follows it. */
const CLOSES = /^(?:[\u201d\u2019)\]]|["'](?![\p{L}\p{N}]))/u;

/** What the voice is given for a break between `before` and `after`: one pause, and never a second mark beside the book's own. */
function pauseFor(before: string, after: string): string {
  if (before === "" || /^[,;:.!?\u2026]/.test(after)) return "";
  const last = after === "" || CLOSES.test(after);
  // A full stop before a small letter ended no sentence ("etc.\u2014which"), so the pause is still to be made.
  if (MARKED.test(before)) return last ? "" : /\.["'\u201d\u2019)\]]*$/.test(before) && /^\p{Ll}/u.test(after) ? ", " : " ";
  // A sentence broken off ("And that is\u2014") keeps its comma with the word, inside the quote.
  return last ? "," : ", ";
}

/** `text` as the voice should read it, and a way back from an offset in it to the same place in `text`. */
export function forSpeech(text: string): { text: string; original: (offset: number) => number } {
  // Where each stretch of the spoken text starts, and where the same stretch starts in the book's text.
  const stretches: Array<{ spoken: number; book: number }> = [{ spoken: 0, book: 0 }];
  let spoken = "";
  let from = 0;
  // Marks alone ("\u2014\u2014\u2014", "* * *") are nothing to say, and are left as they are.
  for (const match of /[\p{L}\p{N}]/u.test(text) ? text.matchAll(BREAK) : []) {
    const end = match.index + match[0].length;
    spoken += text.slice(from, match.index) + pauseFor(text.slice(0, match.index), text.slice(end));
    from = end;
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
  // Two short lines, each its own paragraph ("Frequently." / "How often?"): the full silence would be longer than the
  // lines. As much longer than a short sentence's breath as a paragraph's is than a long one's.
  shortParagraph: 800,
  // Between two words of one sentence, when a picture or a badly made file puts them in two paragraphs.
  sameSentence: 120,
  // Audiobook standards leave about 2.5 s after a chapter title.
  heading: 1800,
  title: 2500,
};

/** A sentence this long (about ten syllables) or longer is taken a breath after. */
const LONG_SENTENCE_CHARS = 45;

export type Spoken = { blockId: string; kind: "text" | "heading" | "title"; length: number; text?: string };

/** A line all in capitals ("THE END", a heading the book's file did not mark) is a title of some kind, not a line of a conversation. */
const inCapitals = (text = ""): boolean => /\p{Lu}[^\p{Ll}]*\p{Lu}/u.test(text) && !/\p{Ll}/u.test(text);
/** Whether `next` carries on the sentence `ended` stopped in: no end mark before it, and it starts with a small letter that is not a list's "a." or a footnote's "f". */
const carriesOn = (ended = "", next = ""): boolean => /[\p{L},-]$/u.test(ended) && /^\p{Ll}(?![.)\s])/u.test(next);

/** How long to stay silent after `ended` before `next` begins, as a reader would. The voice shortens it at a faster speed. */
export function pauseBetween(ended: Spoken, next: Spoken): number {
  if (ended.kind === "title") return PAUSES.title;
  if (ended.kind === "heading" || next.kind !== "text") return PAUSES.heading;
  const long = Math.max(ended.length, next.length) >= LONG_SENTENCE_CHARS;
  if (ended.blockId === next.blockId) return long ? PAUSES.longSentence : PAUSES.shortSentence;
  if (carriesOn(ended.text, next.text)) return PAUSES.sameSentence;
  return long || inCapitals(ended.text) || inCapitals(next.text) ? PAUSES.paragraph : PAUSES.shortParagraph;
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
