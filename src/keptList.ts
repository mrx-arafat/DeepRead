// A list the reader keeps on DeepRead (their words, their connections) as this page knows it. In memory only, per reader,
// like the shelf (library/shelfCache.ts). A change shows at once and is taken back if DeepRead did not take it.
import { useEffect, useSyncExternalStore } from "react";
import { currentReader } from "./library/shelfCache.ts";

/** `list` null: not fetched yet. `error`: why it could not be. */
export type Kept<T> = { list: readonly T[] | null; error: string | null };

type Item = { id: string };
type Source<T extends Item, C> = {
  load: () => Promise<T[]>;
  save: (change: C) => Promise<void>;
  /** The function DeepRead applies the change with as well (shared/). */
  apply: (list: readonly T[], change: C) => T[];
  put: (item: T) => C;
  remove: (id: string) => C;
  /** The one the change puts, or the id of the one it removes. */
  target: (change: C) => T | string;
  /** Whether the two are one for the reader, so that putting one replaces the other. */
  same: (a: T, b: T) => boolean;
  loadFailed: string;
};

export type KeptList<T, C> = {
  read: (reader: string) => Kept<T>;
  load: (reader: string) => Promise<void>;
  /** One kept, changed or let go. Rejects, with the list as it was, when DeepRead did not take it. */
  change: (reader: string, change: C) => Promise<void>;
  /** On sign out: the next person at this browser sees none of it. */
  forget: () => void;
  /** The list as it stands, redrawn when it changes. */
  useKept: (reader: string) => Kept<T>;
  /** The list, asked for again as the page that shows it opens. */
  useFresh: (reader: string) => Kept<T>;
};

export function createKeptList<T extends Item, C>(source: Source<T, C>): KeptList<T, C> {
  const nothing: Kept<T> = { list: null, error: null };
  const known = new Map<string, Kept<T>>();
  const watchers = new Set<() => void>();
  // Moves on with every change made here: an answer asked for before one must not undo it.
  let turn = 0;
  // Changes DeepRead has not answered yet: its list may not have them.
  let saving = 0;

  const read = (reader: string): Kept<T> => known.get(reader) ?? nothing;

  function watch(watcher: () => void): () => void {
    watchers.add(watcher);
    return () => void watchers.delete(watcher);
  }

  function set(reader: string, kept: Kept<T>): void {
    known.set(reader, kept);
    for (const watcher of watchers) watcher();
  }

  async function load(reader: string): Promise<void> {
    const asked = turn;
    const current = () => asked === turn && saving === 0 && (currentReader() ?? reader) === reader;
    try {
      const list = await source.load();
      if (current()) set(reader, { list, error: null });
    } catch (error) {
      // A list already here stays: only a page with nothing to show says why.
      if (current() && read(reader).list === null) set(reader, { list: null, error: error instanceof Error ? error.message : source.loadFailed });
    }
  }

  async function change(reader: string, asked: C): Promise<void> {
    const before = read(reader).list;
    const target = source.target(asked);
    const id = typeof target === "string" ? target : target.id;
    const gone = (before ?? []).filter((item) => item.id === id || (typeof target !== "string" && source.same(item, target)));
    turn += 1;
    set(reader, { list: source.apply(before ?? [], asked), error: null });
    saving += 1;
    try {
      await source.save(asked);
    } catch (error) {
      turn += 1;
      // Only this change is taken back: others made meanwhile stay.
      let list = source.apply(read(reader).list ?? [], source.remove(id));
      for (const item of gone) list = source.apply(list, source.put(item));
      set(reader, { list: before === null ? null : list, error: null });
      // There was no list to go back to, and one asked for meanwhile was set aside.
      if (before === null) void load(reader);
      throw error;
    } finally {
      saving -= 1;
    }
    // Asked again, so the copy kept for reading offline has the change too.
    void load(reader);
  }

  function forget(): void {
    turn += 1;
    known.clear();
    for (const watcher of watchers) watcher();
  }

  const useKept = (reader: string): Kept<T> => useSyncExternalStore(watch, () => read(reader), () => nothing);

  function useFresh(reader: string): Kept<T> {
    const kept = useKept(reader);
    useEffect(() => void load(reader), [reader]);
    return kept;
  }

  return { read, load, change, forget, useKept, useFresh };
}

/** A new one's id. Not crypto.randomUUID alone: it is missing on a plain http address, as a phone on the home network uses. */
export const newId = (): string => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
