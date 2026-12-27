// The reader's kept words as this page knows them. In memory only, per reader, like the shelf (library/shelfCache.ts).
// A change shows at once and is taken back if DeepRead did not take it.
import { useEffect, useSyncExternalStore } from "react";
import type { KeptWord } from "../../shared/types.ts";
import { applyWordChange, sameWordPlace } from "../../shared/words.ts";
import type { WordChange } from "../../shared/words.ts";
import { api } from "../api.ts";
import { currentReader } from "../library/shelfCache.ts";

/** `list` null: not fetched yet. `error`: why it could not be. */
export type Words = { list: readonly KeptWord[] | null; error: string | null };

const NOTHING: Words = { list: null, error: null };
const known = new Map<string, Words>();
const watchers = new Set<() => void>();
// Moves on with every change made here: an answer asked for before one must not undo it.
let turn = 0;
// Changes DeepRead has not answered yet: its list may not have them.
let saving = 0;

function watch(watcher: () => void): () => void {
  watchers.add(watcher);
  return () => void watchers.delete(watcher);
}

export const readWords = (reader: string): Words => known.get(reader) ?? NOTHING;

function set(reader: string, words: Words): void {
  known.set(reader, words);
  for (const watcher of watchers) watcher();
}

export async function loadWords(reader: string): Promise<void> {
  const asked = turn;
  const current = () => asked === turn && saving === 0 && (currentReader() ?? reader) === reader;
  try {
    const list = await api.getWords();
    if (current()) set(reader, { list, error: null });
  } catch (error) {
    // A list already here stays: only a page with nothing to show says why.
    if (current() && readWords(reader).list === null) set(reader, { list: null, error: error instanceof Error ? error.message : "Your words could not be loaded." });
  }
}

/** One word kept or let go. Rejects, with the list as it was, when DeepRead did not take it. */
export async function changeWords(reader: string, change: WordChange): Promise<void> {
  const before = readWords(reader).list;
  const gone = (before ?? []).filter((word) => (change.kind === "put" ? word.id === change.word.id || sameWordPlace(word, change.word) : word.id === change.id));
  turn += 1;
  set(reader, { list: applyWordChange(before ?? [], change), error: null });
  saving += 1;
  try {
    await api.changeWord(change);
  } catch (error) {
    turn += 1;
    // Only this change is taken back: others made meanwhile stay.
    let list = applyWordChange(readWords(reader).list ?? [], { kind: "remove", id: change.kind === "put" ? change.word.id : change.id });
    for (const word of gone) list = applyWordChange(list, { kind: "put", word });
    set(reader, { list: before === null ? null : list, error: null });
    // There was no list to go back to, and one asked for meanwhile was set aside.
    if (before === null) void loadWords(reader);
    throw error;
  } finally {
    saving -= 1;
  }
  // Asked again, so the copy kept for reading offline has the change too.
  void loadWords(reader);
}

/** On sign out: the next person at this browser sees none of the words. */
export function forgetWords(): void {
  turn += 1;
  known.clear();
  for (const watcher of watchers) watcher();
}

/** The words as they stand, redrawn when they change. */
export function useKeptWords(reader: string): Words {
  return useSyncExternalStore(watch, () => readWords(reader), () => NOTHING);
}

/** The words, asked for again as the page that shows them opens. */
export function useWords(reader: string): Words {
  const words = useKeptWords(reader);
  useEffect(() => void loadWords(reader), [reader]);
  return words;
}
