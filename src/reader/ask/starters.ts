// The questions a card offers before the reader has typed one: a tap asks.
import type { AskNote, LangCode } from "../../../shared/types.ts";

// "What does this mean?" and "What is this chapter about?" in each language a reader can choose as their own.
const OWN: Record<LangCode, readonly [passage: string, chapter: string]> = {
  bn: ["এর মানে কী?", "এই অধ্যায়টা কী নিয়ে?"],
  hi: ["इसका क्या मतलब है?", "यह अध्याय किस बारे में है?"],
  ur: ["اس کا کیا مطلب ہے؟", "یہ باب کس بارے میں ہے؟"],
  ar: ["ما معنى هذا؟", "عمَّ يتحدث هذا الفصل؟"],
  es: ["¿Qué significa esto?", "¿De qué trata este capítulo?"],
  fr: ["Qu'est-ce que cela veut dire ?", "De quoi parle ce chapitre ?"],
  id: ["Apa artinya ini?", "Bab ini tentang apa?"],
  tr: ["Bu ne anlama geliyor?", "Bu bölüm ne hakkında?"],
};

// Letters of another script than Latin. Punctuation and spaces of every kind are not letters.
const OTHER_SCRIPT = /[^\u0000-\u024F\u1E00-\u20CF]/;
// A word, with what holds it together inside: "Moby-Dick", "Ahab's".
const WORD = /[A-Za-z\u00C0-\u024F]+(?:['\u2019-][A-Za-z\u00C0-\u024F]+)*/g;
// A short title's dot does not end a sentence: "Mr. Starbuck" is one name.
const TITLE_DOT = /\b(Mr|Mrs|Ms|Dr|St)\.(?=\s)/g;
// What goes before a name and is none alone.
const TITLES = new Set(["Mr", "Mrs", "Ms", "Miss", "Dr", "St", "Sir", "Madam", "Lord", "Lady", "Captain"]);
// Written with a capital and still no name to ask about: days, months, and the commonest words for peoples, languages and faiths.
const NOT_NAMES = new Set(
  ("Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December " +
    "English British French German Spanish Italian Russian Greek Roman Latin Dutch Irish Scottish Welsh American Indian Chinese Japanese European African Asian " +
    "Christian Jewish Muslim Catholic").split(" "),
);
const MOST_WORDS = 3;

/**
 * A name in a passage, to ask about: one to three words in a row that each begin with a capital letter, inside a
 * sentence. Null when there is none, and whenever it is not sure: the first word of a sentence, of the passage or of a
 * speech has its capital for that, and so has every word that follows it in the same row; a word all in capitals is a
 * shout or a heading; "I", a day, a month or a title alone is no name. Only a passage in Latin letters is read.
 */
export function nameIn(quote: string): string | null {
  if (OTHER_SCRIPT.test(quote)) return null;
  const text = quote.replace(TITLE_DOT, "$1");
  // The row of capital words being read, and whether it may be a name still.
  let row: string[] = [];
  let sure = false;
  let end = 0;
  const name = () => (sure && row.length <= MOST_WORDS && row.some((word) => !TITLES.has(word)) ? row.join(" ").replace(/['\u2019]s$/, "") : null);
  for (const match of text.matchAll(WORD)) {
    const word = match[0];
    const gap = text.slice(end, match.index);
    end = match.index + word.length;
    const capital = word[0] !== word[0]!.toLowerCase();
    // Only spaces between two words keep them in one row.
    const joins = row.length > 0 && /^[^\S\n]+$/.test(gap);
    if (!capital || !joins) {
      const found = name();
      if (found) return found;
      row = [];
    }
    if (!capital) continue;
    // A row begins inside a sentence when only spaces or a comma part it from the word before.
    if (row.length === 0) sure = match.index > 0 && /^[^\S\n]*,?[^\S\n]*$/.test(gap);
    // "I" also as "I'm" and "I'll".
    if (/^I(['\u2019]|$)/.test(word) || word.length === 1 || word === word.toUpperCase() || NOT_NAMES.has(word)) sure = false;
    row.push(word);
  }
  return name();
}

/** The first questions a card offers: about its passage, or about its chapter when it has no passage. The last is in the reader's own language. */
export function starters(note: Pick<AskNote, "quote" | "lang">): string[] {
  const [passage, chapter] = OWN[note.lang];
  if (!note.quote) return ["What is this chapter about?", "Who is in this chapter?", "What should I remember?", chapter];
  const name = nameIn(note.quote);
  return ["What does this mean?", ...(name ? [`Tell me about ${name}`] : []), "Why does this matter here?", passage];
}
