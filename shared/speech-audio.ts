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
export const VOICE_MAKE = "2";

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
  const wanted = LOUDNESS / Math.sqrt(voiced / samples);
  const gain = Math.min(PEAK / peak, Math.min(MOST_GAIN, Math.max(1 / MOST_GAIN, wanted)));
  for (let i = 0; i < audio.length; i++) audio[i]! *= gain;
  return audio;
}

/** Pieces of `text` of at most `max` characters, cut at the last pause or space before the limit. */
export function chunksOf(text: string, max: number): string[] {
  const chunks: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max + 1);
    let cut = Math.max(head.lastIndexOf(". "), head.lastIndexOf("? "), head.lastIndexOf("! "), head.lastIndexOf("; "), head.lastIndexOf(": "));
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
  Prof: "Professor", St: "Saint", Mt: "Mount", Messrs: "Messers", Rev: "Reverend", Capt: "Captain",
  Col: "Colonel", Gen: "General", Lt: "Lieutenant", Sgt: "Sergeant",
};
const BEFORE_A_NUMBER: Record<string, string> = { No: "Number", p: "page", pp: "pages", vol: "volume", Vol: "Volume", ch: "chapter", Ch: "Chapter", fig: "figure", Fig: "Figure" };
const ANYWHERE: Record<string, string> = { "e.g": "for example", "i.e": "that is", cf: "compare", viz: "namely", vs: "versus", Jr: "Junior", Sr: "Senior" };
const NAMED = new RegExp(`\\b(${Object.keys(BEFORE_A_NAME).join("|")})\\.(?=\\s+\\p{Lu})`, "gu");
const NUMBERED = new RegExp(`\\b(${Object.keys(BEFORE_A_NUMBER).join("|")})\\.(?=\\s*\\d)`, "g");
/** A word that names the number after it ("p." in "p. 12", "Fig." in "Fig. 3"): no sentence ends between the two. */
export const NUMBER_WORD = new RegExp(`^(?:${Object.keys(BEFORE_A_NUMBER).join("|")})\\.$`);
/** Whether `before` ends in a name or a number that is not the text's first word: "St." after it is a street ("Baker St."), not a saint. */
const namesAStreet = (before: string): boolean => /\S\s+["'(\[\u2018\u201c]*[\p{Lu}\p{N}]\S*\s+$/u.test(before);
const ABBREVIATED = new RegExp(`\\b(${Object.keys(ANYWHERE).join("|").replace(/\./g, "\\.")})\\.`, "g");
// The initials before a name ("J. R. R." in "J. R. R. Tolkien", "E. A." in "E. A. Poe"), with what stands before them.
// "I." or "A." by itself before a word is more often the end of a sentence ("So did I. Mary laughed.", "Plan A.").
const INITIALS = /(^|[^\p{L}\p{N}])(\p{Lu}\.(?:\s+\p{Lu}\.)*)(?=\s+\p{Lu})/gu;

/**
 * `text` as the natural voice should be given it. The voice reads every full stop as the end of a sentence and knows
 * three dots only as one mark, so the full stops that end nothing are taken out and the abbreviations said in full.
 * The words the reader sees marked are still the book's: this is only what the voice is handed.
 */
export function forVoice(text: string): string {
  return (
    text
      // "..." and ". . ." are one trailing off, not three sentences ending.
      .replace(/\.(?:\s?\.){2,}/g, "\u2026")
      // "1685\u20131753" is read "to" by the voice when the dash is a hyphen.
      .replace(/(\d)\u2013(?=\d)/g, "$1-")
      .replace(INITIALS, (all, before: string, initials: string) => (/^[AI]\.$/.test(initials) ? all : before + initials.replace(/\./g, "")))
      // "Baker St." is left to the voice, as it always was: said as "Saint" it would be a wrong word.
      .replace(NAMED, (whole: string, word: string, at: number, all: string) => (word === "St" && namesAStreet(all.slice(0, at)) ? whole : (BEFORE_A_NAME[word] ?? word)))
      .replace(NUMBERED, (_, word: string) => BEFORE_A_NUMBER[word] ?? word)
      // One that ends the text keeps the full stop the sentence ends with.
      .replace(ABBREVIATED, (whole: string, word: string, at: number, all: string) => (ANYWHERE[word] ?? word) + (/^["'\u201d\u2019)\]]*\s*$/.test(all.slice(at + whole.length)) ? "." : ""))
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
