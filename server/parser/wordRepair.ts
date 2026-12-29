// The bundled word lists are public domain, from Grady Ward's Moby Words II.
// Source and generation notes are in the header of english-words.txt.br.
import { readFileSync } from "node:fs";
import { brotliDecompressSync } from "node:zlib";
import type { CompactOcrItem } from "./pdfVisuals.mjs";

type WordCounts = ReadonlyMap<string, number>;

let dictionary: { spellings: Set<string>; priors: Map<string, number> } | undefined;

function englishWords() {
  if (dictionary) return dictionary;
  const file = readFileSync(new URL("./english-words.txt.br", import.meta.url));
  const rows = brotliDecompressSync(file).toString("ascii").replace(/^(?:#[^\n]*\n)+/, "").trimEnd();
  const firstBreak = rows.indexOf("\n");
  const ranked = rows.slice(0, firstBreak).split(" ");
  const spellings = new Set(rows.slice(firstBreak + 1).split("\n"));
  for (const word of ["online", "offline", "website", "webpage", "email"]) spellings.add(word);
  const priors = new Map<string, number>();
  for (const [rank, word] of ranked.entries()) {
    priors.set(word, rank < 100 ? 64 : rank < 400 ? 32 : 16);
  }
  // The source ranks base forms. Include frequent pronouns and inflections in running text.
  const forms = "am are been being books did does doing gone had has her hers him his its me my our ours saw their theirs them took us was went were yours";
  for (const word of forms.split(" ")) if (!priors.has(word)) priors.set(word, 16);
  dictionary = { spellings, priors };
  return dictionary;
}

export function englishWordRepairsEnabled(ocrLanguage: string, pdfLanguage: string | null | undefined, items: { s: string }[]): boolean {
  if (ocrLanguage !== "eng") return false;
  if (pdfLanguage) return /^(?:en|eng)(?:[-_]|$)/i.test(pdfLanguage);
  // Untagged French or German prose can also be entirely ASCII. Look for two independent
  // English cues on the page before repairing it with an English dictionary.
  let first = "";
  for (const { s } of items) {
    for (const match of s.matchAll(/\b(?:the|and|with|this|that|these|those|their|they|them|here|today|below|there|every|which|would|could|should|from|was|were|have|has|had|who|when|where|what|your|you|for|not|but|our|its|into|than|then|how|his|her)\b/gi)) {
      const word = match[0].toLowerCase();
      if (first && word !== first) return true;
      first = word;
    }
  }
  return false;
}

/** Whether `word`, in lowercase, is in the bundled English word list. */
export function isEnglishWord(word: string): boolean {
  const { spellings, priors } = englishWords();
  return spellings.has(word) || priors.has(word);
}

/** Whether `word`, in lowercase, is an English word or a regular form of one the list leaves out ("protesters", "headstands"). */
export function isEnglishWordForm(word: string): boolean {
  const stem = word.replace(/['\u2019]s?$/, "");
  return isEnglishWord(stem) || ["s", "es", "ed", "er", "ers", "ing", "ly", "ness"].some((ending) => stem.length > ending.length + 3 && stem.endsWith(ending) && isEnglishWord(stem.slice(0, -ending.length)));
}

const otherScript = /(?!\p{Script=Latin})\p{L}/u;
const wrappedWord = /^([("'“‘\[]*)([a-zA-Z0-9]{1,36})([.,!?:;)"'”’\]]*)$/;

function known(word: string, counts: WordCounts): boolean {
  return isEnglishWord(word) || (/^[a-z]+$/.test(word) && (counts.get(word) ?? 0) >= 2);
}

function frequency(part: string, counts: WordCounts): number {
  if (part.length === 1 && part !== "a" && part !== "I") return 0;
  const word = part.toLowerCase();
  return (counts.get(word) ?? 0) + (englishWords().priors.get(word) ?? 0);
}

function splitWord(word: string, counts: WordCounts): string {
  const lower = word.toLowerCase();
  const { spellings, priors } = englishWords();
  if (spellings.has(lower) || priors.has(lower)) return word;
  // The dictionary omits some ordinary derived forms, for example "selectable".
  const stem = /^([a-z]{3,})(?:able|less|ness|ful|ing|ed|s)$/.exec(lower)?.[1];
  if ((stem && spellings.has(stem)) || (lower.endsWith("men") && spellings.has(lower.slice(0, -3) + "man"))) return word;
  // For names and mixed case, only an actual lowercase-to-uppercase transition can be a cut.
  const hasCap = /[A-Z]/.test(word);
  const cuts: number[] = [];
  for (let i = 1; i < word.length; i++) {
    if (!hasCap || (/[a-z]/.test(word[i - 1]!) && /[A-Z]/.test(word[i]!))) cuts.push(i);
  }
  let best = -Infinity;
  // Repeated sightings in this book also count as evidence to keep the original word.
  let next = Math.log2(1 + (counts.get(lower) ?? 0));
  let result = word;
  const consider = (parts: string[], rarest: number) => {
    const score = Math.log2(rarest) - (parts.length - 1);
    if (score > best) {
      next = Math.max(next, best);
      best = score;
      result = parts.join(" ");
    } else if (score > next) next = score;
  };
  for (const [index, i] of cuts.entries()) {
    const first = word.slice(0, i);
    const firstCount = frequency(first, counts);
    if (!firstCount) continue;
    const tail = word.slice(i);
    consider([first, tail], Math.min(firstCount, frequency(tail, counts)));
    for (let j = index + 1; j < cuts.length; j++) {
      const middle = word.slice(i, cuts[j]);
      const last = word.slice(cuts[j]);
      consider([first, middle, last], Math.min(firstCount, frequency(middle, counts), frequency(last, counts)));
    }
  }
  // A two-word split needs eight observations of each part, a three-word split sixteen.
  // The winner must beat the next reading by a factor of two after the extra-space penalty.
  return best >= 2 && best - next >= 1 ? result : word;
}

/**
 * Whether "first second" is one English word cut in two by a wrong letter gap or a line end without its hyphen
 * ("exam ples", "m agnificent"). Two real words can also spell a third ("the rapist", "post mortem"), so unless neither
 * half is a word, the whole word must be a common one or stand elsewhere in the book.
 */
export function isCutWord(first: string, second: string, counts: WordCounts): boolean {
  if (!/^[A-Za-z][a-z]*$/.test(first) || !/^[a-z]+$/.test(second)) return false;
  const left = first.toLowerCase();
  const whole = left + second;
  if (whole.length < 4 || /^[aio]$/.test(left) || !isEnglishWordForm(whole)) return false;
  const seen = (word: string): number => counts.get(word) ?? 0;
  const { priors } = englishWords();
  const stands = (word: string): boolean => isEnglishWordForm(word) || seen(word) >= 3;
  const expected = seen(whole) > 0 || priors.has(whole);
  // A lone letter is no word, but it can be a name in "A and B and C": there "band" would have to be far more usual than "and".
  if (left.length === 1) return stands(second) ? seen(whole) >= 10 * Math.max(1, seen(second)) : expected || whole.length >= 6;
  if (!stands(second)) return expected || !stands(left);
  if (!stands(left)) return expected && first === left; // "th ey", but not "Main St and"
  return !priors.has(left) && seen(left) <= 2 && seen(whole) >= 10;
}

/** Close the false spaces inside the words of a line. */
export function joinCutWords(text: string, counts: WordCounts): string {
  if (otherScript.test(text)) return text;
  return text.replace(/(?<![\p{L}\p{N}'\u2019.&-])([A-Za-z]+) (?=([a-z]+)(?![\p{L}\p{N}'\u2019-]))/gu, (pair, first: string, second: string) =>
    isCutWord(first, second, counts) ? first : pair);
}

/** Read a letter-spaced heading as its words: "T h e L ong W a y H ome" is "The Long Way Home". A line it cannot solve whole stays as it is. */
export function joinLetterSpaced(text: string): string {
  const tokens = text.split(" ");
  const letters = tokens.filter((token) => /^[a-z]$/i.test(token)).length;
  if (text.length > 80 || letters < 2 || letters < tokens.length * 0.3 || letters === tokens.length) return text;
  const isWord = (joined: string): boolean => joined.toLowerCase().split("-").every((part) => part.length > 2 && isEnglishWordForm(part));
  const words: string[] = [];
  for (let at = 0; at < tokens.length;) {
    let end = at + 1;
    let joined = "";
    let fragment = false;
    for (let i = at; i < tokens.length && /^[A-Za-z-]+$/.test(tokens[i]!); i++) {
      const token = tokens[i]!;
      if (i > at && /^[A-Z]/.test(token) && !joined.endsWith("-")) break; // a capital begins the next word
      joined += token;
      fragment ||= token.length === 1 ? !/^[aio]$/i.test(token) : !isWord(token) && !isEnglishWord(token.toLowerCase());
      if (i > at && fragment && isWord(joined)) end = i + 1;
    }
    words.push(tokens.slice(at, end).join(""));
    at = end;
  }
  return words.some((word) => /^[a-z]$/i.test(word) && !/^[aAIO]$/.test(word)) ? text : words.join(" ");
}

/** On otherwise legible native lines, require two different spacing errors before editing. */
export function splitGluedWords(text: string, counts: WordCounts, requireMultiple = false): string {
  if (otherScript.test(text)) return text;
  let firstChange = "";
  let multiple = false;
  const fixed = text.replace(/\S+/gu, (token) => {
    // Match the whole token to leave hyphenations, URLs, identifiers and numbers alone.
    const match = wrappedWord.exec(token);
    if (!match || !/^[a-z]{5,}$/i.test(match[2]!)) return token;
    const word = match[2]!;
    const split = splitWord(word, counts);
    if (split === word) return token;
    if (!firstChange) firstChange = word.toLowerCase();
    else if (firstChange !== word.toLowerCase()) multiple = true;
    return match[1] + split + match[3];
  });
  return requireMultiple && !multiple ? text : fixed;
}

// A close spelling helps distinguish a real correction from an unrelated, stale hidden layer.
// Allow a missing, extra, or substituted glyph, including the common rn/m OCR confusion.
function closeSpelling(a: string, b: string): boolean {
  if (a === b) return false;
  if (a.replaceAll("0", "o").replaceAll("1", "l").replaceAll("5", "s") === b) return true;
  let start = 0;
  while (start < a.length && a[start] === b[start]) start++;
  let endA = a.length, endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }
  const left = a.slice(start, endA), right = b.slice(start, endB);
  return (left.length <= 1 && right.length <= 1) ||
    (left === "rn" && right === "m") || (left === "m" && right === "rn");
}

export function applyHiddenWordHints<T extends CompactOcrItem>(
  ocr: T[], native: CompactOcrItem[], counts: WordCounts,
): T[] {
  if (!native.length || ocr.some((item) => otherScript.test(item.s))) return ocr;
  // PDF.js can give us one item for a whole line. Estimate its word widths from character
  // positions and require agreement with the actual OCR box in both axes.
  const hints: CompactOcrItem[] = [];
  for (const item of native) {
    if (!item.w || otherScript.test(item.s)) continue;
    for (const match of item.s.matchAll(/\S+/g)) {
      const token = wrappedWord.exec(match[0]);
      if (!token || !/^[a-z]+$/i.test(token[2]!) || !known(token[2]!.toLowerCase(), counts)) continue;
      const s = token[2]!;
      const offset = match.index + token[1]!.length;
      const x = item.x + item.w * offset / item.s.length;
      const w = item.w * s.length / item.s.length;
      hints.push({ s, x, y: item.y, w, size: item.size });
    }
  }
  if (!hints.length) return ocr;
  hints.sort((a, b) => a.y - b.y);
  return ocr.map((word) => {
    const token = wrappedWord.exec(word.s);
    if (!token || token[2]!.length < 2 || !/[a-z]/i.test(token[2]!) || known(token[2]!.toLowerCase(), counts)) return word;
    let hint: string | undefined;
    // Only visit nearby baselines, even on a page with many small words.
    const tolerance = word.size / 2;
    let low = 0, high = hints.length;
    while (low < high) {
      const mid = Math.floor((low + high) / 2);
      if (hints[mid]!.y < word.y - tolerance) low = mid + 1;
      else high = mid;
    }
    for (let i = low; i < hints.length; i++) {
      const h = hints[i]!;
      if (h.y > word.y + tolerance) break;
      const height = Math.min(h.y + h.size, word.y + word.size) - Math.max(h.y, word.y);
      if (height < 0.5 * Math.max(h.size, word.size)) continue;
      const width = Math.min(h.x + h.w, word.x + word.w) - Math.max(h.x, word.x);
      if (width < 0.65 * Math.max(h.w, word.w)) continue;
      if (hint && hint !== h.s) return word;
      hint = h.s;
    }
    if (!hint || !closeSpelling(token[2]!.toLowerCase(), hint.toLowerCase())) return word;
    return { ...word, s: token[1] + hint + token[3] };
  });
}
