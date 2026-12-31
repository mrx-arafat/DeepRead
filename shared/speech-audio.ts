// How a sentence becomes a clip of the natural voice, the same wherever the voice runs: on the reader's device
// (src/reader/naturalWorker.ts) or on the voice box (server/voice-box.ts). The text is made ready for the voice, a long
// sentence is read in pieces with a breath between them, and the sound is cut to the voice itself, faded at both ends
// and brought to one loudness, so every clip can be played after any other without a click, a jump in volume or a
// silence nobody chose.

/** A voice: the sound of `text` read at `speed` (1 is its own pace). The model, or a stand-in in tests. */
export type Speak = (text: string, speed: number) => Promise<{ audio: Float32Array; sampleRate: number }>;

/**
 * Names how a clip sounds apart from the voice itself: the text handed to the voice, the trimming, the loudness, the
 * breaths and how the voice box packs it. Clips are kept under it (server/routes-voice.ts), and the voice box says
 * which one it made, so a change here never serves or files an older clip as a new one. Raise it with every such change.
 */
export const VOICE_MAKE = "3";

/**
 * The speed the voice is asked for when the reader listens at `rate`; whoever plays the clip makes up the rest
 * (`rate` / the clip's speed, pitch kept), which is also what a change of speed does with the clips already made.
 * Faster than its own pace the voice talks faster itself: the clip is then shorter to make, and a voice box that is
 * only a little quicker than speech could not keep ahead of a reader using up clips made at its own pace one and a
 * half times as fast. Slower, it is asked for its own pace and the clip is stretched: one clip then serves every slow
 * speed, the box has less to make, and the voice never drawls.
 */
export const voiceSpeed = (rate: number): number => Math.round(Math.min(2, Math.max(1, rate)) * 100) / 100;

/** The longest piece the voice is given at once; its limit is about 500 characters. */
const PIECE = 300;
/** A stretch this loud (RMS) is surely the voice. */
const SURE = 0.01;
/** A stretch this loud may be the soft start or end of a word (an "h", the tail of an "s"), if it touches the voice. */
const FAINT = 0.0015;
/** How far from the sure voice its soft start and end are looked for, and the longest silence inside them, in ms. */
const SOFT_START = { reach: 200, gap: 60 };
// A "t" or a "k" that ends a word is let go after as much as a tenth of a second of nothing.
const SOFT_END = { reach: 400, gap: 120 };
/**
 * What a clip keeps, faded, before its first sound and after its last. More before: an "h" or an "f" may begin under
 * even the faint level, and whoever plays the clip counts its pauses from the sound itself, so the room costs nothing.
 */
const LEAD_MS = 40;
const TAIL_MS = 20;

/** Where the voice is in `audio`, soft start and end included, in samples; null when it is all silence. */
function voiceIn(audio: Float32Array, sampleRate: number): { from: number; to: number } | null {
  // Loudness every 5 ms, each over 10 ms.
  const hop = Math.max(1, Math.round(sampleRate * 0.005));
  const count = Math.ceil(audio.length / hop);
  const energy = new Float64Array(count + 1);
  for (let i = 0; i < audio.length; i++) energy[Math.floor(i / hop)]! += (audio[i] ?? 0) ** 2;
  const level = (at: number): number => Math.sqrt(((energy[at] ?? 0) + (energy[at + 1] ?? 0)) / Math.max(1, Math.min(audio.length, (at + 2) * hop) - at * hop));

  let first = 0;
  while (first < count && level(first) < SURE) first++;
  if (first === count) return null;
  let last = count - 1;
  while (level(last) < SURE) last--;

  // What counts as soft sound is measured against this clip's own silence: a voice or a decoder that leaves a hiss
  // must not have the hiss taken for the end of a word.
  let quietest = Infinity;
  for (let at = 0; at < count; at++) if (at < first || at > last + 1) quietest = Math.min(quietest, level(at));
  const faint = Math.min(SURE / 2, Math.max(FAINT, quietest === Infinity ? 0 : quietest * 3));
  let from = first;
  for (let at = first - 1; at >= 0 && first - at <= SOFT_START.reach / 5 && from - at <= SOFT_START.gap / 5; at--) if (level(at) >= faint) from = at;
  let to = last;
  for (let at = last + 1; at < count && at - last <= SOFT_END.reach / 5 && at - to <= SOFT_END.gap / 5; at++) if (level(at) >= faint) to = at;
  return { from: from * hop, to: Math.min(audio.length, (to + 2) * hop) };
}

/**
 * The audio cut to the voice: without the silence a voice (or an MP3) leaves before and after a sentence, so the pauses
 * between sentences are the ones DeepRead chooses and not those plus the voice's own. The soft start and end of a word
 * are kept, then a moment of what was there (LEAD_MS, TAIL_MS), faded from and to nothing, so no cut clicks. A pause
 * inside the sentence is left as it is.
 */
export function trimSilence(audio: Float32Array, sampleRate: number): Float32Array<ArrayBuffer> {
  const lead = Math.round((sampleRate * LEAD_MS) / 1000);
  const tail = Math.round((sampleRate * TAIL_MS) / 1000);
  const voice = voiceIn(audio, sampleRate);
  // All silence: a moment of it, so what is played is still an utterance.
  if (!voice) return new Float32Array(lead + tail);
  const trimmed = new Float32Array(lead + voice.to - voice.from + tail);
  const start = voice.from - lead;
  for (let i = 0; i < trimmed.length; i++) trimmed[i] = audio[start + i] ?? 0;
  for (let i = 0; i < lead; i++) trimmed[i]! *= Math.sin((Math.PI / 2) * (i / lead)) ** 2;
  for (let i = 0; i < tail; i++) trimmed[trimmed.length - 1 - i]! *= Math.sin((Math.PI / 2) * (i / tail)) ** 2;
  return trimmed;
}

/** The loudness (RMS) the voiced parts of every clip are brought to: -17 dB, about where spoken word is published. */
const LOUDNESS = 0.14;
/** No sample goes past this (-1 dB), so nothing is clipped, also not after an MP3 has rounded the peaks. */
const PEAK = 0.89;
/** A clip is made at most this much louder or quieter: one that needs more is not a spoken sentence. */
const MOST_GAIN = 4;
/** How far to each side of a sample past PEAK the sound is turned down for it, in ms: too short to hear as a change. */
const BURST_MS = 2;

/**
 * Turns `audio` down round each sample past PEAK, just as far as that sample needs, in place. The burst of a "p" or a
 * "t" stands many times above the voice (up to 14 times its loudness, measured on the natural voice): keeping it under
 * PEAK by making the whole clip quieter left one sentence in five more than 2 dB quieter than the next.
 */
function holdBursts(audio: Float32Array, sampleRate: number): void {
  const reach = Math.max(1, Math.round((sampleRate * BURST_MS) / 1000));
  // What each sample may be multiplied by: the least any sample within reach needs.
  const least = new Float32Array(audio.length).fill(1);
  for (let i = 0; i < audio.length; i++) {
    const level = Math.abs(audio[i] ?? 0);
    if (level <= PEAK) continue;
    const to = Math.min(audio.length - 1, i + reach);
    for (let at = Math.max(0, i - reach); at <= to; at++) least[at] = Math.min(least[at] ?? 1, PEAK / level);
  }
  // Its average over the same reach changes smoothly, and is still no more than any sample's own.
  const sums = new Float64Array(audio.length + 1);
  for (let i = 0; i < audio.length; i++) sums[i + 1] = (sums[i] ?? 0) + (least[i] ?? 1);
  for (let i = 0; i < audio.length; i++) {
    const from = Math.max(0, i - reach);
    const to = Math.min(audio.length, i + reach + 1);
    audio[i]! *= ((sums[to] ?? 0) - (sums[from] ?? 0)) / (to - from);
  }
}

/**
 * `audio` at the loudness of every other clip, changed in place: the voice reads a short sentence louder or quieter
 * than a long one, and a listener hears that as the reader moving nearer and further away. Only the voiced stretches
 * are measured, so a sentence with long pauses in it is not made louder for them.
 */
export function evenLoudness(audio: Float32Array<ArrayBuffer>, sampleRate: number): Float32Array<ArrayBuffer> {
  const window = Math.max(1, Math.round(sampleRate * 0.02));
  let voiced = 0;
  let samples = 0;
  let peak = 0;
  for (let from = 0; from < audio.length; from += window) {
    const end = Math.min(from + window, audio.length);
    let sum = 0;
    for (let i = from; i < end; i++) {
      const value = audio[i] ?? 0;
      sum += value * value;
      peak = Math.max(peak, Math.abs(value));
    }
    if (Math.sqrt(sum / (end - from)) >= SURE) {
      voiced += sum;
      samples += end - from;
    }
  }
  if (samples === 0) return audio;
  const gain = Math.min(MOST_GAIN, Math.max(1 / MOST_GAIN, LOUDNESS / Math.sqrt(voiced / samples)));
  for (let i = 0; i < audio.length; i++) audio[i]! *= gain;
  if (peak * gain > PEAK) holdBursts(audio, sampleRate);
  return audio;
}

/** A full stop after a title or one capital letter ("Mr. Holmes", "Dr. B. might") ends no sentence: no breath is taken there. */
const NO_BREATH = /(?:\b(?:Mr|Mrs|Ms|Dr|St)|(?:^|[^\p{L}\p{N}])\p{Lu})$/u;

/** Pieces of `text` of at most `max` characters, cut at the last pause or space before the limit. */
export function chunksOf(text: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    let stop = head.lastIndexOf(". ");
    while (stop > 0 && NO_BREATH.test(head.slice(0, stop))) stop = head.lastIndexOf(". ", stop - 1);
    let cut = Math.max(stop, head.lastIndexOf("? "), head.lastIndexOf("! "), head.lastIndexOf("; "), head.lastIndexOf(": "));
    if (cut < max * 0.4) cut = Math.max(cut, head.lastIndexOf(", "));
    if (cut < max * 0.4) cut = Math.max(cut, head.lastIndexOf(" ") - 1);
    // A pause cut keeps its mark; the space after it goes.
    const end = cut < 1 ? max : cut + 1;
    chunks.push(rest.slice(0, end).trim());
    rest = rest.slice(end).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

/**
 * The silence in ms a reader leaves after `piece` of a long sentence before going on, by the mark it was cut at: a
 * breath at a comma, longer at a semicolon, longest where a sentence ends inside it, and next to nothing where it had
 * to be cut between two words. Shorter at a faster speed, like every pause the voice makes itself.
 */
function breathAfter(piece: string, speed: number): number {
  const mark = /([.!?\u2026;:,])["'\u201d\u2019)\]]*$/.exec(piece)?.[1];
  const breath = mark === undefined ? 60 : mark === "," ? 180 : mark === ";" || mark === ":" ? 300 : 420;
  return breath / speed;
}

/** `pieces` of one sentence, each already trimmed, played one after another with the silence of `breaths` (ms) between them. */
function joinPieces(pieces: readonly Float32Array[], sampleRate: number, breaths: readonly number[]): Float32Array<ArrayBuffer> {
  // Each piece brings its own faded edges, which are part of the breath.
  const gaps = breaths.map((breath) => Math.round((sampleRate * Math.max(0, breath - TAIL_MS - LEAD_MS)) / 1000));
  const audio = new Float32Array(pieces.reduce((sum, piece) => sum + piece.length, 0) + gaps.reduce((sum, gap) => sum + gap, 0));
  let at = 0;
  pieces.forEach((piece, index) => {
    audio.set(piece, at);
    at += piece.length + (gaps[index] ?? 0);
  });
  return audio;
}

// Titles and citation words the voice's own reading of text (kokoro-js) does not know. It takes the full stop after
// them for the end of a sentence: its melody falls and it stops, in the middle of "Prof. Smith said". Said in full
// there is no full stop to fall at. "Mr.", "Mrs.", "Ms.", "Dr." and "etc." it knows.
const BEFORE_A_NAME: Record<string, string> = {
  Prof: "Professor", St: "Saint", ST: "SAINT", Mt: "Mount", Messrs: "Messers", Rev: "Reverend", Capt: "Captain",
  Col: "Colonel", Gen: "General", Lt: "Lieutenant", Sgt: "Sergeant",
};
const BEFORE_A_NUMBER: Record<string, string> = { No: "Number", p: "page", pp: "pages", vol: "volume", Vol: "Volume", ch: "chapter", Ch: "Chapter", fig: "figure", Fig: "Figure" };
const ANYWHERE: Record<string, string> = { "e.g": "for example", "i.e": "that is", cf: "compare", viz: "namely", vs: "versus", Jr: "Junior", Sr: "Senior" };
const NAMED = new RegExp(`\\b(${Object.keys(BEFORE_A_NAME).join("|")})\\.(?=\\s+\\p{Lu})`, "gu");
const NUMBERED = new RegExp(`\\b(${Object.keys(BEFORE_A_NUMBER).join("|")})\\.(?=\\s*\\d)`, "g");
/** A word that names the number after it ("p." in "p. 12", "Fig." in "Fig. 3"): no sentence ends between the two. */
export const NUMBER_WORD = new RegExp(`^(?:${Object.keys(BEFORE_A_NUMBER).join("|")})\\.$`);
/**
 * Whether `before` ends in a house number and the one or two words of a street's name: "St." after them is a street
 * ("221B Baker St."). Before a name it is a saint everywhere else, also after another name ("Neville St. Clair",
 * "Lord St. Simon"), where the voice mumbled it and stopped.
 */
const namesAStreet = (before: string): boolean => /\d\S*\s+(?:(?!(?:Lord|Lady|Sir|Mrs?|Miss|Dr)\b)\p{Lu}\S*\s+){1,2}$/u.test(before);
/** Text that ends here: nothing but closing quotes and brackets follows. An abbreviation said in full keeps the sentence's full stop. */
const ENDS = /^["'\u201d\u2019)\]]*\s*$/;
const ABBREVIATED = new RegExp(`\\b(${Object.keys(ANYWHERE).join("|").replace(/\./g, "\\.")})\\.`, "g");
// The initials before a name ("J. R. R." in "J. R. R. Tolkien", "E. A." in "E. A. Poe"), with what stands before them.
// "I." or "A." by itself before a word is more often the end of a sentence ("So did I. Mary laughed.", "Plan A.").
const INITIALS = /(^|[^\p{L}\p{N}])(\p{Lu}\.(?:\s+\p{Lu}\.)*)(?=\s+\p{Lu})/gu;

// Roman numerals. The voice says "roman four" for "IV", spells "XLII" out and reads "I" as the word, so they are
// handed to it as the numbers they are.
const ROMAN = /^M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})$/;
const ROMAN_DIGIT: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
/** The number `letters` stand for as a Roman numeral, or 0 when they are not one ("IIX", "CIVIC"). */
function roman(letters: string): number {
  if (!ROMAN.test(letters)) return 0;
  let value = 0;
  for (let at = 0; at < letters.length; at++) {
    const digit = ROMAN_DIGIT[letters[at] ?? ""] ?? 0;
    value += digit < (ROMAN_DIGIT[letters[at + 1] ?? ""] ?? 0) ? -digit : digit;
  }
  return value;
}
/** A heading that is a numeral, alone or before a title in capitals ("VI.", "V. THE FIVE ORANGE PIPS"): not an initial ("V. S. Naipaul"). */
const NUMBERED_HEADING = /^([IVX])\.(?!\s+\p{Lu}\.)(?=\s|$)/u;
/** The number of a part of a book ("CHAPTER IV", "Part XLII", "Act V"). */
const PART = /\b(Chapter|CHAPTER|Book|BOOK|Part|PART|Volume|VOLUME|Act|ACT|Scene|SCENE|Section|SECTION|Canto|CANTO|Appendix|APPENDIX)(\s+)([IVXLCDM]+)\b(?!['\u2019]\p{L})/gu;
// Kings, queens and popes, whose numeral is said "the Eighth". With the full stop old books print after it ("Henry VIII., or").
const REIGNED =
  "Henry|Charles|Louis|George|Edward|William|Richard|James|John|Elizabeth|Mary|Philip|Frederick|Francis|Ferdinand|Alexander|Nicholas|Peter|Catherine|Paul|Pius|Leo|Benedict|Gregory|Innocent|Clement|Urban|Napoleon|Wilhelm|Constantine|Ptolemy|Otto|Leopold|Gustav|Ivan|Alfonso";
const REIGN = new RegExp(`\\b(${REIGNED})(\\s+)([IVX]+)\\b(?:\\.(?=[,;:]|\\s+\\p{Ll}))?`, "gu");
const ORDINALS = "First Second Third Fourth Fifth Sixth Seventh Eighth Ninth Tenth Eleventh Twelfth Thirteenth Fourteenth Fifteenth Sixteenth Seventeenth Eighteenth Nineteenth Twentieth".split(" ");
/** "Eighth" for 8, up to "Twenty-ninth"; nothing past that. */
const ordinal = (value: number): string => (value > 20 && value < 30 ? `Twenty-${(ORDINALS[value - 21] ?? "").toLowerCase()}` : (ORDINALS[value - 1] ?? ""));

// A footnote's number stuck to the text ("...along the quay.1 Later", "the war,4 which"): a book's file that does not
// mark it as a note (a PDF) hands it over as a plain digit. The voice read it out, "quay point one later", and no
// sentence ended there. Only what cannot be a real number is taken for one: one left in is better than one swallowed.
/** A word a number belongs to, however it is written ("No.1", "fig.2", "Sept.3"): the digits after its full stop are not a note. */
const TAKES_A_NUMBER = new Set([...Object.keys(BEFORE_A_NUMBER).map((word) => word.toLowerCase()), ..."nos figs vols chap ca approx sept".split(" ")]);
/** One a number belongs to only with its capital ("Art.5", "Sec.4", "Jan.3"): in small letters a sentence ends in it ("a work of art.5 The"). */
const TAKES_A_NUMBER_AS_A_TITLE = new Set("Sec Sect Par Para Col Tab Ver Rev Ed Pt Bk App Art Eq Ex Op Jan Feb Mar Apr Jun Jul Aug Sep Oct Nov Dec".split(" "));
/** A word or a closing quote or bracket, then a sentence's end mark or a comma, then up to three digits (plain or raised) before the next word or the end. */
const NOTE =
  /([\p{L}\p{M}]+|["'\u201d\u2019)\]])(?:([.!?]["'\u201d\u2019)\]]*)([\d\u00b9\u00b2\u00b3\u2070\u2074-\u2079]{1,3})(?=\s+["'\u201c\u2018(\[]*\p{Lu}|\s*$)|([,;])([\d\u00b9\u00b2\u00b3\u2070\u2074-\u2079]{1,3})(?=\s+["'\u201c\u2018(\[]*\p{L}))/gu;

/** The same in Bangla: "কলকাতা।১ তারপর", "শহরে,২ যেখানে". */
const BANGLA_NOTE = /([\p{L}\p{M}]{2}["'\u201d\u2019)\]]*)(?:([\u0964!?]["'\u201d\u2019)\]]*)([\u09e6-\u09ef]{1,3})(?=\s+["'\u201c\u2018(\[]*\p{L}|\s*$)|([,;])([\u09e6-\u09ef]{1,3})(?=\s+["'\u201c\u2018(\[]*\p{L}))/gu;
/**
 * Bangla has no capital to tell a note from a number that starts a sentence, so the word after it does: "হল।১২ জন" is
 * twelve people. In doubt it is a number: the voice does not say a note's, and a lost number is worse than one too many.
 */
const COUNTED = /^\s+(?:জন|বছর|দিন|মাস|সপ্তাহ|ঘণ্টা|ঘন্টা|মিনিট|সেকেন্ড|টাকা|টি|টা|খানা|শত|শো|হাজার|লক্ষ|লাখ|কোটি|ভাগ|নম্বর|নং|সাল|তারিখ|মাইল|মিটার|কিলো|কেজি|ফুট|ইঞ্চি|গুণ|বার|থেকে|জানু|ফেব্রু|মার্চ|এপ্রিল|জুন|জুলাই|আগস্ট|সেপ্টে|অক্টো|নভে|ডিসে|বৈশাখ|জ্যৈষ্ঠ|আষা|শ্রাবণ|ভাদ্র|আশ্বিন|কার্তিক|অগ্রহা|পৌষ|মাঘ|ফাল্গুন|চৈত্র|(?:মে|ও|বা|পৃ)(?![\p{L}\p{M}]))/u;
/** A text typed with no space after its marks ("এল।তারপর"): there a number after one is most likely the next sentence's. */
const UNSPACED = /[\u0964,;]\p{L}/u;

/**
 * Where the footnote numbers stuck to `text` are, and whether a sentence ends after each ("quay.1 Later") or goes on
 * ("the war,4 which"). The voice is not given them, and the page ends a sentence after one.
 */
export function noteNumbers(text: string): Array<{ start: number; end: number; ends: boolean }> {
  const found: Array<{ start: number; end: number; ends: boolean }> = [];
  for (const match of text.matchAll(NOTE)) {
    const [, before = "", stop, afterStop, comma = "", afterComma = ""] = match;
    // Capitals with stops ("the U.S.2 Her", "the A.R.P.2 The") are a name, and a sentence ends in it like in any other.
    const capitals = /^\p{Lu}$/u.test(before) && /\p{Lu}\.$/u.test(text.slice(0, match.index));
    if (/^\p{L}/u.test(before) && !capitals) {
      // One letter names a part or a page ("Appendix A.1", "p.4", "x,2"), and a word after a digit or a full stop is
      // part of something longer ("v1b.2", "p.m.3", "example.com.2").
      if (before.length < 2 || /[\p{N}.@/_]/u.test(text[match.index - 1] ?? "")) continue;
      if (stop !== undefined && (TAKES_A_NUMBER.has(before.toLowerCase()) || TAKES_A_NUMBER_AS_A_TITLE.has(before))) continue;
    }
    const start = match.index + before.length + (stop ?? comma).length;
    found.push({ start, end: start + (afterStop ?? afterComma).length, ends: stop !== undefined });
  }
  if (!/[\u09e6-\u09ef]/.test(text)) return found;
  for (const match of text.matchAll(BANGLA_NOTE)) {
    const [, before = "", stop, afterStop, comma = "", afterComma = ""] = match;
    const start = match.index + before.length + (stop ?? comma).length;
    const end = start + (afterStop ?? afterComma).length;
    const after = text.slice(end);
    if (after.trim() && (COUNTED.test(after) || UNSPACED.test(text))) continue;
    found.push({ start, end, ends: stop !== undefined });
  }
  found.sort((a, b) => a.start - b.start);
  return found;
}

/**
 * `text` as the natural voice should be given it. The voice reads every full stop as the end of a sentence and knows
 * three dots only as one mark, so the full stops that end nothing are taken out and the abbreviations said in full.
 * The words the reader sees marked are still the book's: this is only what the voice is handed.
 */
export function forVoice(text: string): string {
  // Without the footnote numbers stuck to it. A sentence one of them ends is said as a sentence of its own, also where
  // the page did not cut it there: "the U.S.2 Her brother" keeps the full stop "the U.S. Army" loses.
  const sentences = [""];
  let from = 0;
  for (const note of noteNumbers(text)) {
    sentences[sentences.length - 1] += text.slice(from, note.start);
    from = note.end;
    if (note.ends) sentences.push("");
  }
  sentences[sentences.length - 1] += text.slice(from);
  return sentences.map((sentence) => sentence.replace(/\S[\s\S]*$/, said)).join("");
}

/** One sentence as the voice is to say it. */
function said(text: string): string {
  return (
    text
      // "..." and ". . ." are one trailing off, not three sentences ending.
      .replace(/\.(?:\s?\.){2,}/g, "\u2026")
      // "1685\u20131753" is read "to" by the voice when the dash is a hyphen.
      .replace(/(\d)\u2013(?=\d)/g, "$1-")
      // A pound or dollar sign, a space, then the digits ("$ 8.03") are an amount to the voice only without the space: "four pounds", not "pound four".
      .replace(/([$\u00a3])\s+(?=\d)/g, "$1")
      .replace(NUMBERED_HEADING, (whole: string, letter: string, _at: number, all: string) => (/\p{Ll}/u.test(all) ? whole : `${roman(letter)}.`))
      // "I" by itself is the word far more often ("the Book I read"): a number at the head of the text or before a mark.
      .replace(PART, (whole: string, word: string, space: string, letters: string, at: number, all: string) => {
        const sure = letters !== "I" || at === 0 || /^(?:[.,;:)\]]|\s*$)/.test(all.slice(at + whole.length));
        // One letter past "X" is a letter ("Section C", "Appendix D").
        return sure && /^(?:[IVX]|.{2,})$/.test(letters) && roman(letters) ? `${word}${space}${roman(letters)}` : whole;
      })
      // "I", "V" and "X" after a name are more often the word or an initial ("I told Mary I was late", "John X. Smith").
      .replace(REIGN, (whole: string, name: string, space: string, letters: string, at: number, all: string) => {
        const sure = letters.length > 1 || /^(?:['\u2019]s|[,;:)]|\s+of\b)/.test(all.slice(at + name.length + space.length + letters.length));
        return sure && ordinal(roman(letters)) ? `${name}${space}the ${ordinal(roman(letters))}` : whole;
      })
      // Any other numeral the voice would call "roman two" ("World War II"). "XXX" is left: it is seldom thirty.
      .replace(/\b(?!XXX\b)[IVX]{2,}\b/g, (letters: string) => (roman(letters) ? String(roman(letters)) : letters))
      .replace(INITIALS, (all, before: string, initials: string) => (/^[AI]\.$/.test(initials) ? all : before + initials.replace(/\./g, "")))
      // "221B Baker St. London": a street, where "Saint" would be a wrong word.
      .replace(NAMED, (_, word: string, at: number, all: string) => (word === "St" && namesAStreet(all.slice(0, at)) ? "Street." : (BEFORE_A_NAME[word] ?? word)))
      // No name after it, "St." is a street too ("down Baker St. and turned").
      .replace(/\bSt\.(?!\s+\p{Lu})/gu, (whole: string, at: number, all: string) => `Street${ENDS.test(all.slice(at + whole.length)) ? "." : ""}`)
      .replace(NUMBERED, (_, word: string) => BEFORE_A_NUMBER[word] ?? word)
      // One that ends the text keeps the full stop the sentence ends with.
      .replace(ABBREVIATED, (whole: string, word: string, at: number, all: string) => (ANYWHERE[word] ?? word) + (ENDS.test(all.slice(at + whole.length)) ? "." : ""))
      // "&c." is read "and see", and the voice takes the full stop of "etc." away, also where a sentence ends with it.
      .replace(/(?:&c\b\.?|\betc\.)/g, (whole: string, at: number, all: string) => {
        const after = all.slice(at + whole.length);
        return `et cetera${ENDS.test(after) || /^\s+\p{Lu}/u.test(after) ? "." : ""}`;
      })
  );
}

/**
 * The clip of `text` read at `speed`: made ready for the voice, read in pieces when it is long, each piece cut to the
 * voice and the pieces joined with the breath a reader would take there, then brought to the loudness of every clip.
 */
export async function makeClip(text: string, speed: number, speak: Speak): Promise<{ audio: Float32Array<ArrayBuffer>; sampleRate: number }> {
  // Marks alone ("...", "* * *") are nothing to say: the voice is not asked, and the clip is a moment of silence.
  const pieces = chunksOf(forVoice(text), PIECE).filter((piece) => /[\p{L}\p{N}]/u.test(piece));
  const sounds: Float32Array[] = [];
  let sampleRate = 24000;
  for (const piece of pieces) {
    const made = await speak(piece, speed);
    sampleRate = made.sampleRate;
    sounds.push(trimSilence(made.audio, sampleRate));
  }
  if (sounds.length === 0) return { audio: trimSilence(new Float32Array(0), sampleRate), sampleRate };
  const breaths = pieces.slice(0, -1).map((piece) => breathAfter(piece, speed));
  return { audio: evenLoudness(joinPieces(sounds, sampleRate, breaths), sampleRate), sampleRate };
}
