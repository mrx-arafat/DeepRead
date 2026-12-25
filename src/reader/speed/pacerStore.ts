// The pacer as a store the reader page can look into one thing at a time.

import { useSyncExternalStore } from "react";
import { createPacer, type PacerEngine, type PacerInput, type PacerState } from "./usePacer.ts";

/**
 * The pacer, kept outside the page's state: Flash changes its words up to four times a second, and only the part of the
 * screen that shows them may be drawn again for it.
 */
export type PacerStore = { engine: PacerEngine; get: () => PacerState; subscribe: (changed: () => void) => () => void };

export function createPacerStore(first: PacerInput): PacerStore {
  let state: PacerState = { active: false, playing: false, waiting: false, step: null, ended: false, away: null };
  const watchers = new Set<() => void>();
  const engine = createPacer(first, (next) => {
    state = next;
    for (const watcher of watchers) watcher();
  });
  return {
    engine,
    get: () => state,
    subscribe(changed) {
      watchers.add(changed);
      return () => void watchers.delete(changed);
    },
  };
}

/** One thing about the pacer. Whoever asks is drawn again only when that thing changes: `pick` gives a plain value. */
export function usePacerState<T>(store: PacerStore, pick: (state: PacerState) => T): T {
  return useSyncExternalStore(store.subscribe, () => pick(store.get()));
}
