// My words as a dictionary: one entry a word, however many lines of however many books it was kept from, in A to Z.
import type { KeptWord } from "../../shared/types.ts";
import { wordKey } from "../../shared/words.ts";

/** `records` newest first; `word` is the headword. */
export type Entry = { key: string; word: string; records: KeptWord[] };
export type LetterGroup = { letter: string; entries: Entry[] };

export function entriesOf(words: readonly KeptWord[]): Entry[] {
  const byKey = new Map<string, KeptWord[]>();
  for (const word of words) {
    const key = wordKey(word.word);
    byKey.set(key, [...(byKey.get(key) ?? []), word]);
  }
  return [...byKey]
    .map(([key, records]) => {
      records.sort((a, b) => b.keptAt.localeCompare(a.keptAt));
      // "Insolent" at the start of a sentence is headed "insolent"; a name, only ever capital, keeps its capital.
      const word = records.find((record) => record.word === key)?.word ?? records[0]!.word;
      return { key, word, records };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** The letter an entry is filed under; accents do not make a letter of their own, and what is no letter goes under #. */
export function letterOf(key: string): string {
  const first = key.normalize("NFD").charAt(0).toUpperCase();
  return /\p{L}/u.test(first) ? first : "#";
}

export function lettersOf(entries: readonly Entry[]): LetterGroup[] {
  const groups: LetterGroup[] = [];
  for (const entry of entries) {
    const letter = letterOf(entry.key);
    const last = groups.find((group) => group.letter === letter);
    if (last) last.entries.push(entry);
    else groups.push({ letter, entries: [entry] });
  }
  return groups;
}

/** The words to ask in practice, one an entry: the newest of those whose translation is known. */
export const askable = (entries: readonly Entry[]): KeptWord[] => entries.flatMap(({ records }) => records.find(({ native }) => native) ?? []);

/** Whether what was typed is in the word, in what it means, or in a line or book it was kept from. */
export function matchesEntry(entry: Entry, query: string): boolean {
  const sought = wordKey(query);
  if (!sought) return true;
  return entry.records.some((record) => [record.word, record.native, record.meaning ?? "", record.line, record.bookTitle].some((text) => wordKey(text).includes(sought)));
}
