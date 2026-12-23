// The parts of the natural voice that are plain arithmetic: where the sound is in a sentence of audio, where each word
// falls in it, and whether a computer is quick enough to use the voice.

export type WordTime = {
  /** Where the word starts in the text. */
  start: number;
  length: number;
  /** Seconds after the audio begins. */
  at: number;
};

/** Where the voice is heard in a clip, in seconds: a clip has silence at both ends, and the voice's own pauses inside. */
export type Voiced = { from: number; to: number; pauses: Array<{ from: number; to: number }> };

/** Quieter than this is silence (the level trimSilence cuts at). */
const SILENT = 0.01;
/** A silence this long is the voice pausing. Shorter ones are inside words: the lips closed for a "p" or a "t". */
const PAUSE_SECONDS = 0.09;

/** Where the voice is heard in `audio`. All of it, when there is no sound at all. */
export function voicedIn(audio: Float32Array, sampleRate: number): Voiced {
  const step = Math.max(1, Math.round(sampleRate * 0.005));
  const pauses: Voiced["pauses"] = [];
  let first = -1;
  let last = 0;
  for (let from = 0; from < audio.length; from += step) {
    const end = Math.min(from + step, audio.length);
    let power = 0;
    for (let i = from; i < end; i++) power += audio[i]! * audio[i]!;
    if (power < SILENT * SILENT * step) continue;
    if (first < 0) first = from;
    else if (from - last >= PAUSE_SECONDS * sampleRate) pauses.push({ from: last / sampleRate, to: from / sampleRate });
    last = end;
  }
  if (first < 0) return { from: 0, to: audio.length / sampleRate, pauses: [] };
  return { from: first / sampleRate, to: last / sampleRate, pauses };
}

/** A word that ends a phrase, where a voice may pause. */
const PHRASE_END = /[.!?,;:\u2026\u2013\u2014]["'\u201d\u2019)\]]*$/;
/** A mark a voice hardly ever runs over without a pause. */
const FIRM_END = /(?:[!?;:\u2026]|\.\.)["'\u201d\u2019)\]]*$/;
/** A single full stop. Before the sentence's last word it is an abbreviation's or an initial's ("Rev. Smith"). */
const STOP_END = /\.["'\u201d\u2019)\]]*$/;
/** How odd it is that the voice does not pause after `word`, which ends in a mark but not the sentence: it reads straight on past "Rev." */
const oddWithoutPause = (word: string): number => (FIRM_END.test(word) ? 2 : STOP_END.test(word) ? 0 : 0.4);

/** How long a word takes to say, in letters: one more than it has, four for a digit ("1685"), and a phrase's last word is drawn out. */
function lengthOf(word: string): number {
  const digits = word.match(/\p{N}/gu)?.length ?? 0;
  const letters = word.match(/\p{L}/gu)?.length ?? 0;
  return 1 + letters + 4 * digits + (PHRASE_END.test(word) ? 1 : 0);
}

/**
 * When each word of `text` starts in a clip that says exactly that text. The voice reports no word positions, so they
 * are worked out: its pauses are matched to the text's commas and stops, and between two of them the words share the
 * time by their length. Every matched pause puts the marked word right again, so it cannot drift through a sentence.
 */
export function wordTimes(text: string, voiced: Voiced): WordTime[] {
  const words = [...text.matchAll(/\S+/g)].map((match) => ({ start: match.index, length: match[0].length, word: match[0] }));
  if (words.length === 0) return [];
  const { pauses } = voiced;
  // The amount said before each word, and the time the voice spent speaking (not pausing) before each pause.
  const said = [0];
  words.forEach(({ word }, index) => said.push(said[index]! + lengthOf(word)));
  const spokenBefore: number[] = [];
  let silent = 0;
  for (const pause of pauses) {
    spokenBefore.push(pause.from - voiced.from - silent);
    silent += pause.to - pause.from;
  }
  const speaking = voiced.to - voiced.from - silent;
  const pace = speaking / said[words.length]!;

  // The places the voice can be known to be at: the start, any pause at the end of a phrase, and the end.
  type Known = { word: number; pause: number; spoken: number };
  const ends = words.flatMap(({ word }, index) => (index < words.length - 1 && PHRASE_END.test(word) ? [index + 1] : []));
  const start: Known = { word: 0, pause: -1, spoken: 0 };
  const finish: Known = { word: words.length, pause: pauses.length, spoken: speaking };
  const missed = [0];
  for (let i = 0; i < words.length; i++) missed.push(missed[i]! + (ends.includes(i + 1) ? oddWithoutPause(words[i]!.word) : 0));
  // A pause left unmatched costs more the longer it is: a long one belongs to a mark.
  const unused = [0];
  pauses.forEach((pause, index) => unused.push(unused[index]! + Math.min(2, (pause.to - pause.from) * 6)));

  // The cheapest way through: each stretch between two known places should take about the time its words do.
  const places: Array<Known & { cost: number; before: number }> = [{ ...start, cost: 0, before: -1 }];
  const reach = (to: Known) => {
    let cost = Infinity;
    let before = 0;
    places.forEach((from, index) => {
      if (from.word >= to.word || from.pause >= to.pause) return;
      const wanted = (said[to.word]! - said[from.word]!) * pace;
      const off = (to.spoken - from.spoken - wanted) / (0.1 + 0.2 * wanted);
      const skipped = missed[to.word - 1]! - missed[from.word]! + unused[to.pause]! - unused[from.pause + 1]!;
      const total = from.cost + off * off + skipped;
      if (total < cost) {
        cost = total;
        before = index;
      }
    });
    if (cost < Infinity) places.push({ ...to, cost, before });
  };
  for (const word of ends) pauses.forEach((_, pause) => reach({ word, pause, spoken: spokenBefore[pause]! }));
  reach(finish);

  const known: Known[] = [];
  for (let index = places.length - 1; index >= 0; index = places[index]!.before) known.unshift(places[index]!);

  /** The clip's time once the voice has spoken for `spoken` seconds: past every pause it has made by then. */
  const timeOf = (spoken: number): number => {
    let time = voiced.from + spoken;
    pauses.forEach((pause, index) => {
      if (spokenBefore[index]! <= spoken + 1e-6) time += pause.to - pause.from;
    });
    return time;
  };
  let at = 0;
  return words.map(({ start: from, length }, index) => {
    while (index >= known[at + 1]!.word) at++;
    const a = known[at]!;
    const b = known[at + 1]!;
    const share = (said[index]! - said[a.word]!) / (said[b.word]! - said[a.word]!);
    return { start: from, length, at: timeOf(a.spoken + share * (b.spoken - a.spoken)) };
  });
}

// Cutting a voice's audio and text is the same on the device and on the voice box, so it lives with both.
export { chunksOf, trimSilence } from "../../shared/speech-audio.ts";

/** A computer keeps ahead of the voice if making a second of speech takes under 0.7 s (the rest is room for a busy one). */
export const fastEnough = (secondsToMakeASecond: number): boolean => secondsToMakeASecond < 0.7;
