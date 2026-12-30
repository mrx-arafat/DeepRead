// What this browser holds for a reader until DeepRead has it (keptList.ts): one localStorage key for each thing, so two
// tabs never write over each other's. Each is filed under the reader it belongs to: nobody else at this browser is shown
// it, and it is sent for nobody else. As with waiting notes (reader/noteSync.ts), it stays when they sign out, and goes
// on when they are back.

/** `order` tells which of two came first, and whether the one here is still the one that was read. */
export type Held = { id: string; order: number };

export type HeldList<E extends Held> = {
  /** Oldest first. */
  read: (reader: string) => E[];
  /** Holds one, in the place of an older one with its id. */
  keep: (reader: string, held: E) => void;
  /** Lets one go, unless a newer one has taken its place meanwhile. */
  drop: (reader: string, held: E) => void;
  /** Whether all of it outlives this page: a browser may store nothing (blocked, or full). */
  durable: (reader: string) => boolean;
  /** Whether a localStorage key is one of this reader's; null is every key at once. */
  has: (reader: string, key: string | null) => boolean;
};

export function createHeldList<E extends Held>(name: string): HeldList<E> {
  // What the browser would not store lasts as long as this page.
  const unstored = new Map<string, E>();
  const prefixOf = (reader: string): string => `${name}.${reader}.`;
  const keyOf = (reader: string, { id }: Held): string => prefixOf(reader) + id;

  /** The one stored at `key`; null when there is none, it cannot be read, or the browser refuses. */
  function stored(key: string): E | null {
    try {
      const held = JSON.parse(localStorage.getItem(key) ?? "null") as E | null;
      return held && typeof held.id === "string" && Number.isFinite(held.order) ? held : null;
    } catch {
      return null;
    }
  }

  function storedKeys(reader: string): string[] {
    try {
      const prefix = prefixOf(reader);
      return Array.from({ length: localStorage.length }, (_, at) => localStorage.key(at)).filter((key) => key !== null && key.startsWith(prefix)) as string[];
    } catch {
      return [];
    }
  }

  return {
    read(reader) {
      const held = new Map<string, E>();
      for (const key of storedKeys(reader)) {
        const one = stored(key);
        if (one) held.set(key, one);
      }
      for (const [key, one] of unstored) if (key.startsWith(prefixOf(reader)) && !((held.get(key)?.order ?? 0) > one.order)) held.set(key, one);
      return [...held.values()].sort((a, b) => a.order - b.order || (a.id < b.id ? -1 : 1));
    },

    keep(reader, held) {
      const key = keyOf(reader, held);
      try {
        localStorage.setItem(key, JSON.stringify(held));
        unstored.delete(key);
      } catch {
        unstored.set(key, held);
      }
    },

    drop(reader, held) {
      const key = keyOf(reader, held);
      if ((unstored.get(key)?.order ?? Infinity) <= held.order) unstored.delete(key);
      try {
        if ((stored(key)?.order ?? Infinity) <= held.order) localStorage.removeItem(key);
      } catch (error) {
        console.warn("could not let go of a change that was sent:", error);
      }
    },

    durable: (reader) => ![...unstored.keys()].some((key) => key.startsWith(prefixOf(reader))),
    has: (reader, key) => key === null || key.startsWith(prefixOf(reader)),
  };
}
