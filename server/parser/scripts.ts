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
