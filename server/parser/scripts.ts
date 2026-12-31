// What a parser written for English has to know of other scripts, Bangla first: their digits, and the words that name a
// chapter, a part or a list of notes.

/** Every digit as 0 to 9, whatever script it is written in ("১২" is "12"). The text keeps its length, so places in it stay right. */
export const plainDigits = (text: string): string =>
  text.replace(/[^\p{ASCII}]/gu, (letter) => {
    if (letter.length > 1 || !/\p{Nd}/u.test(letter)) return letter;
    let value = 0; // the digits of a script stand in a row, from nought
    while (value < 9 && /\p{Nd}/u.test(String.fromCharCode(letter.charCodeAt(0) - value - 1))) value++;
    return String(value);
  });

const LETTERS = "((?:[\\u0995-\\u09b9]\\u09bc?\\u09cd)*[\\u0995-\\u09b9]\\u09bc?)";
const DRAWN_BEFORE = new RegExp(`([\\u09bf\\u09c7\\u09c8])${LETTERS}(\\u09be|\\u09d7)?`, "gu");
/** Many PDFs give a Bangla sign that stands before its letter there too, as it is drawn: "\u09bf\u09a6\u09cd\u09ac\u09a4\u09c0\u09df" for "দ্বিতীয়". This puts it behind, as it is written. */
export const asWritten = (text: string): string =>
  text.normalize("NFC").replace(DRAWN_BEFORE, (_, sign: string, letters: string, after = "") => (letters + sign + after).normalize("NFC"));

type Piece = { s: string; x: number; w: number; fontName?: string; twins?: Piece[] };
type PrintedLine = { text: string; parts: { text: string; item: Piece }[] };
const LETTER = "\\u0995-\\u09b9\\u09dc\\u09dd\\u09df\\u09f0\\u09f1";
/** A sign that is written behind its letter where no letter is: at the start of a word or after another vowel sign. Only drawn order puts one there. */
const AS_DRAWN = new RegExp(`(?:(?<![\\p{L}\\p{M}\\u200c\\u200d])|(?<=[\\u09be-\\u09cc\\u09d7]))[\\u09bf\\u09c7\\u09c8](?=[${LETTER}])`, "gu");
/** One at the end of a word: only written order puts one there. A letter the PDF cannot name is no end of a word. */
const AS_WRITTEN = new RegExp(`(?<=[${LETTER}]\\u09bc?)[\\u09bf\\u09c7\\u09c8](?=[\\s\\u0964,;:!?.'"\u2019\u201d)\\]-]|$)`, "gu");
const SIGN_FIRST = new RegExp(`([\\u09bf\\u09c7\\u09c8])((?:[${LETTER}]\\u09bc?\\u09cd\\u200d?)*[${LETTER}]\\u09bc?)([\\u09be\\u09d7])?`, "gu");

/** For each letter of the line, the part it came in and its place there. None when the line was put together in another way. */
function placesIn({ text, parts }: PrintedLine): ({ part: number; at: number } | undefined)[] | null {
  const places: ({ part: number; at: number } | undefined)[] = [];
  let [part, at] = [0, 0];
  for (const letter of text.split("")) {
    if (/\s/.test(letter)) {
      places.push(undefined);
      continue;
    }
    while (part < parts.length && (at >= parts[part]!.text.length || /\s/.test(parts[part]!.text[at]!))) [part, at] = at < parts[part]!.text.length ? [part, at + 1] : [part + 1, 0];
    if (parts[part]?.text[at] !== letter) return null;
    places.push({ part, at: at++ });
  }
  return places;
}

/**
 * Puts the Bangla signs that a PDF stores as they are drawn ("\u09c7\u0995\u0989") behind their letters ("\u0995\u09c7\u0989"), in the pieces the
 * lines were made of; true when the lines have to be made again. Each font is judged by all its text in the file, and
 * one that is too short to tell by the whole file: without plain proof nothing moves, for this would break a third of
 * the words of a text that is right.
 */
export function putSignsInOrder(lines: PrintedLine[]): boolean {
  const bangla = lines.filter((line) => /[\u09bf\u09c7\u09c8]/.test(line.text)).flatMap((line) => {
    const places = placesIn(line);
    return places ? [{ line, places }] : [];
  });
  const seen = new Map<string | undefined, { drawn: number; written: number }>();
  const all = { drawn: 0, written: 0 };
  for (const { line, places } of bangla) for (const [order, pattern] of [["drawn", AS_DRAWN], ["written", AS_WRITTEN]] as const) {
    for (const { index } of line.text.matchAll(pattern)) {
      const font = line.parts[places[index]!.part]!.item.fontName;
      if (!seen.has(font)) seen.set(font, { drawn: 0, written: 0 });
      seen.get(font)![order]++;
      all[order]++;
    }
  }
  const proven = ({ drawn, written }: typeof all) => drawn >= 5 && drawn >= 20 * written;
  const isDrawn = (font: string | undefined) => {
    const own = seen.get(font) ?? { drawn: 0, written: 0 };
    return proven(own) || (own.drawn < 5 && !own.written && proven(all));
  };
  let moved = false;
  for (const { line, places } of bangla) {
    const letters = line.parts.map((part) => part.text.split(""));
    const touched = new Set<number>();
    for (const { index, 1: sign, 2: cluster, 3: after } of line.text.matchAll(SIGN_FIRST)) {
      const from = places[index]!;
      if (!isDrawn(line.parts[from.part]!.item.fontName)) continue;
      const to = places[index + cluster!.length]!;
      letters[from.part]![from.at] = "";
      letters[to.part]![to.at] += (sign! + (after ?? "")).normalize("NFC");
      const rest = after ? places[index + cluster!.length + 1]! : to;
      if (after) letters[rest.part]![rest.at] = "";
      for (let part = from.part; part <= rest.part; part++) touched.add(part);
      // A piece left with nothing goes, and the piece beside it takes its room: a gap would part the word.
      for (const [gone, beside] of [[from.part, places[index + 1]!.part], [rest.part, to.part]] as const) {
        if (gone === beside || letters[gone]!.join("").trim()) continue;
        const [{ x, w }, home] = [line.parts[gone]!.item, line.parts[beside]!.item];
        const end = Math.max(home.x + home.w, x + w);
        home.x = Math.min(home.x, x);
        home.w = end - home.x;
      }
    }
    for (const part of touched) {
      const { item } = line.parts[part]!;
      item.s = letters[part]!.join("").normalize("NFC");
      for (const twin of item.twins ?? []) Object.assign(twin, { s: item.s, x: item.x, w: item.w });
      moved = true;
    }
  }
  return moved;
}

/** A letter like \u09af\u09bc can be one code or two: compared in one form. */
const same = (text: string): string => plainDigits(text.normalize("NFC").trim());
/** The first match of `pattern` in the text as it stands, or with its signs behind their letters. */
const read = (pattern: RegExp, text: string): RegExpExecArray | null =>
  /[\u0980-\u09ff]/.test(text) ? pattern.exec(same(text)) ?? pattern.exec(same(asWritten(text))) : null; // no work for a line of another script
const either = (words: string): string => `(?:${words.normalize("NFC").split(" ").join("|")})`;

const ORDINAL = either("প্রথম দ্বিতীয় তৃতীয় চতুর্থ পঞ্চম ষষ্ঠ সপ্তম অষ্টম নবম দশম একাদশ দ্বাদশ ত্রয়োদশ চতুর্দশ পঞ্চদশ ষোড়শ সপ্তদশ অষ্টাদশ ঊনবিংশ বিংশ শেষ");
const NUMBER = `(?:\\d{1,3}|${either("এক দুই তিন চার পাঁচ ছয় সাত আট নয় দশ এগারো বারো")})`;
const CHAPTER = either("অধ্যায় পরিচ্ছেদ পর্ব");
const PART = either("খণ্ড খন্ড ভাগ");
const END = "(?![\\p{L}\\p{M}\\p{N}])";
/** Alone, or with a mark between it and the title: "অধ্যায় ১ এ বলা হয়েছে" is a sentence, and these scripts have no capital to tell. */
const named = (word: string): RegExp => new RegExp(`^(?:${word}\\s*[-:\\u2013]?\\s*${NUMBER}|${ORDINAL}\\s+${word})(?=\\s*(?:$|[-:.\\u0964\\u2013\\u2014]))`, "u");
const [NAMES_CHAPTER, NAMES_PART] = [named(CHAPTER), named(PART)];
const LABEL_WORD = new RegExp(`^(?:${CHAPTER}|${PART})$`, "u");
const NUMBERED_LABEL = new RegExp(`^(?:(${CHAPTER}|${PART})\\s*[-:\\u2013]?\\s*(${NUMBER})|(${ORDINAL})\\s+(${CHAPTER}|${PART}))${END}`, "u");
const MATTER = new RegExp(`^(?:${either("ভূমিকা মুখবন্ধ প্রস্তাবনা প্রাককথন উপসংহার পরিশিষ্ট টীকা তথ্যসূত্র গ্রন্থপঞ্জি নির্ঘণ্ট উৎসর্গ")})$`, "u");
const NOTES = new RegExp(`^(?:${either("টীকা টিকা পাদটীকা পাদটিকা তথ্যসূত্র")}(?:\\s+ও\\s+${either("তথ্যসূত্র সূত্র")})?)[.:]?$`, "u");

/** "অধ্যায় ১", "প্রথম অধ্যায়": what "Chapter 1" is in English. */
export const namesChapter = (text: string): boolean => read(NAMES_CHAPTER, text) !== null;
export const namesPart = (text: string): boolean => read(NAMES_PART, text) !== null;
/** The word alone, without its number. */
export const isLabelWord = (text: string): boolean => read(LABEL_WORD, text) !== null;
/** The word and the number of such a label, to tell two of them apart. */
export function labelIn(text: string): { word: string; number: string } | null {
  const match = read(NUMBERED_LABEL, text);
  return match && { word: match[1] ?? match[4]!, number: match[2] ?? match[3]! };
}
/** A title that opens front or back matter. */
export const namesMatter = (text: string): boolean => read(MATTER, text) !== null;
/** The heading over a list of notes. */
export const namesNotes = (text: string): boolean => read(NOTES, text) !== null;
