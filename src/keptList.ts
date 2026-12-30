// A list the reader keeps on DeepRead (their words, their connections) as this page knows it, per reader. DeepRead's own
// list is in memory only, like the shelf (library/shelfCache.ts). A change shows at once, and waits in this browser
// (waitingChanges.ts) until DeepRead has answered it: one made with no DeepRead to reach is sent when there is one again,
// and one DeepRead refuses is taken back.
import { useEffect, useSyncExternalStore } from "react";
import { ApiFailure, unreachable } from "./api.ts";
import { currentReader } from "./library/shelfCache.ts";
import { isStoredCopy } from "./offline/bookStore.ts";
import { createHeldList } from "./waitingChanges.ts";
import type { Held } from "./waitingChanges.ts";

/** A change that waited and then was not made. `said`: why, for the reader. */
export type Unsent<C> = Held & { change: C; said: string };

/** Why a change waits: no DeepRead to reach, its reader not signed in now, or not ready to go (NotYet) with DeepRead there. */
export type HeldFor = "connection" | "sign-in" | "later";

export type Kept<T, C> = {
  /** With the changes still on their way. Null: not fetched yet. */
  list: readonly T[] | null;
  /** Why it could not be fetched. */
  error: string | null;
  /** The ids of what was changed while DeepRead could not take it. It is sent by itself. */
  waiting: ReadonlySet<string>;
  /** What stopped the last try to send them; null when nothing waits. */
  why: HeldFor | null;
  /** Whether what waits outlives this page. */
  durable: boolean;
  /** Until the reader dismisses them. */
  unsent: readonly Unsent<C>[];
};

type Item = { id: string };

/** Said where `durable` is false, in the words the notes use. */
export const KEEP_OPEN = "Keep this page open. Closing it may lose unsaved changes.";

/** What a change waits for, in the words the notes use. */
export const waitsFor = (why: HeldFor | null): string => (why === "sign-in" ? "Waiting until you are signed in again." : "Waiting for connection.");

/** A change DeepRead has not answered. One an item: a later change to it takes the place of the earlier. */
type Waiting<C> = Held & {
  change: C;
  /** Whether DeepRead had the item: gone by the time this is sent, it was removed on another device. */
  known: boolean;
  /** What was written in the item before, as this page showed it: anything else was written on another device. */
  seen: string[];
};

type Source<T extends Item, C> = {
  /** Names what waits in this browser's storage. */
  name: string;
  load: (reader: string) => Promise<T[]>;
  /** Resolves to the change as DeepRead got it, where that is not as it was made. Throws NotYet for one that must wait. */
  save: (change: C, reader: string) => Promise<C | void>;
  /** The function DeepRead applies the change with as well (shared/). */
  apply: (list: readonly T[], change: C) => T[];
  /** The one the change puts, or the id of the one it removes. */
  target: (change: C) => T | string;
  /** Whether the two are one for the reader, so that putting one replaces the other. */
  same: (a: T, b: T) => boolean;
  /** For items the reader writes in, and can write in again on another device. */
  written?: {
    in: (item: T) => string;
    /** Why a change that waited was not made: `now` is what another device left in its place, null when it took the item away. */
    overtaken: (change: C, now: T | null) => string;
  };
  loadFailed: string;
};

export type KeptList<T, C> = {
  read: (reader: string) => Kept<T, C>;
  /** Sends what waits, then asks for the list. */
  load: (reader: string) => Promise<void>;
  /**
   * One kept, changed or let go. Resolves once DeepRead has it, or it waits: DeepRead could not be reached, or its reader is not signed in now.
   * Rejects, with the list as it was, when DeepRead did not take it.
   */
  change: (reader: string, change: C) => Promise<void>;
  /** The reader has seen why a change was not made. */
  dismiss: (reader: string, id: string) => void;
  /** On sign out: the next person at this browser sees none of it. What waits stays, for its own reader alone. */
  forget: () => void;
  /** Loads the list, and again until DeepRead has every change and has given its list. Returns how to stop. */
  follow: (reader: string) => () => void;
  /** The list as it stands, redrawn when it changes. */
  useKept: (reader: string) => Kept<T, C>;
  /** The list as it stands, followed for as long as the page that shows it is open. */
  useFresh: (reader: string) => Kept<T, C>;
};

/** What this page has from DeepRead. `why`: what stopped the last try to send, so that what is here waits. */
type State<T> = {
  theirs: readonly T[] | null;
  error: string | null;
  why: HeldFor | null;
  /** DeepRead did not answer the last time it was asked: what is here can be the copy kept on this device. */
  old: boolean;
};

/** A change made on this page, still to be answered for the first time. */
type Asking<C> = {
  answer: (refused: Error | null) => void;
  /** Made while something waited: this page may not know what was changed on another device since. */
  behind: boolean;
  /** The one that waited, whose place it took. */
  previous: Waiting<C> | undefined;
};

const RETRY_MS = 4_000;
const LAST_RETRY_MS = 60_000;

/** Nobody is signed in any more, or someone else: this page goes over to them, so a change not taken now waits for its own reader. */
export const readerAway = (error: unknown): boolean => error instanceof ApiFailure && (error.status === 401 || error.code === "reader_changed");

/** Thrown by `save` for a change that cannot be sent yet. It waits, and the others go on without it. */
export class NotYet extends Error {}

/** For a change that waits already: whether DeepRead may still take it later, as when it is in trouble. */
const notNow = (error: unknown): boolean => !(error instanceof ApiFailure) || error.status >= 500 || error.status === 408 || error.status === 429;

export function createKeptList<T extends Item, C>(source: Source<T, C>): KeptList<T, C> {
  const nothing: Kept<T, C> = { list: null, error: null, waiting: new Set(), why: null, durable: true, unsent: [] };
  const unknown: State<T> = { theirs: null, error: null, why: null, old: false };
  const outbox = createHeldList<Waiting<C>>(`deepread.pending${source.name}`);
  const aside = createHeldList<Unsent<C>>(`deepread.unsent${source.name}`);
  const states = new Map<string, State<T>>();
  // What `read` gives, made once for each change, so that a component can read it as it renders.
  const shown = new Map<string, Kept<T, C>>();
  const watchers = new Set<() => void>();
  const asking = new Map<string, Asking<C>>();
  // Moves on with every change DeepRead takes: a list asked for before one may not have it.
  let turn = 0;
  // Two changes made in the same millisecond are still two.
  let lastOrder = 0;
  // One round of sending after another, so that changes arrive in the order they were made.
  let queue: Promise<void> = Promise.resolve();

  const stateOf = (reader: string): State<T> => states.get(reader) ?? unknown;
  const tag = ({ id, order }: Held): string => `${order}.${id}`;
  const isHere = (reader: string): boolean => (currentReader() ?? reader) === reader;

  /** Whether an item is the one the change is about, or the same to the reader. */
  function about(change: C): (item: T) => boolean {
    const target = source.target(change);
    return typeof target === "string" ? ({ id }) => id === target : (item) => item.id === target.id || source.same(item, target);
  }

  function read(reader: string): Kept<T, C> {
    const known = shown.get(reader);
    if (known) return known;
    const { theirs, error, why } = stateOf(reader);
    const waiting = outbox.read(reader);
    const list = waiting.reduce<readonly T[]>((now, { change }) => source.apply(now, change), theirs ?? []);
    const kept: Kept<T, C> = {
      // Only removals waiting say nothing of what is left.
      list: theirs === null && list.length === 0 ? null : list,
      error,
      waiting: new Set(why ? waiting.map(({ id }) => id) : []),
      why,
      durable: outbox.durable(reader),
      unsent: aside.read(reader),
    };
    shown.set(reader, kept);
    return kept;
  }

  function watch(watcher: () => void): () => void {
    watchers.add(watcher);
    return () => void watchers.delete(watcher);
  }

  function redraw(reader: string): void {
    shown.delete(reader);
    for (const watcher of watchers) watcher();
  }

  function set(reader: string, state: Partial<State<T>>): void {
    states.set(reader, { ...stateOf(reader), ...state });
    redraw(reader);
  }

  /** Why a change that waited must not be made any more, as it would lose what was written on another device; null when it may. */
  function overtaken(theirs: readonly T[], { change, known, seen }: Waiting<C>): { said: string | null } | null {
    if (!source.written) return null;
    const target = source.target(change);
    const mine = typeof target === "string" ? null : source.written.in(target);
    const now = theirs.find(about(change)) ?? null;
    const text = now && source.written.in(now);
    if (now === null ? mine === null || !known : !text || text === mine || seen.includes(text)) return null;
    // With nothing new of the reader's own in it, nothing is lost either.
    const lost = mine === null || (mine !== "" && !seen.includes(mine));
    return { said: lost ? source.written.overtaken(change, now) : null };
  }

  /** Asks for the list before sending, where the change depends on it. False when DeepRead cannot be reached. */
  async function catchUp(reader: string): Promise<boolean> {
    const list = await source.load(reader);
    const old = isStoredCopy(list);
    turn += 1;
    set(reader, { theirs: old ? (stateOf(reader).theirs ?? list) : list, error: null, old });
    return !old;
  }

  function setAside(reader: string, { order, change }: Waiting<C>, said: string): void {
    aside.keep(reader, { id: newId(), order, change, said });
  }

  /** Sends what waits, oldest first, until nothing does or DeepRead cannot take it now. Resolves to what stopped it; null when it all went. */
  async function sendAll(reader: string): Promise<HeldFor | null> {
    let upToDate = false;
    // One the browser will not let go of, or that cannot go yet, is not sent over and over.
    const settled = new Set<string>();
    let left: HeldFor | null = null;
    for (;;) {
      const next = outbox.read(reader).find((one) => !settled.has(tag(one)));
      if (!next) return left;
      if (!isHere(reader)) return "sign-in";
      const asker = asking.get(tag(next));
      const settle = (refused: Error | null, said: string | null): void => {
        settled.add(tag(next));
        outbox.drop(reader, next);
        // Whoever made it is still there to hear of it; otherwise it is said where the list is.
        if (!asker && said !== null) setAside(reader, next, said);
        asker?.answer(refused);
      };
      let sent = false;
      let done = next.change;
      try {
        const late = !asker || asker.behind;
        const { theirs } = stateOf(reader);
        if (theirs === null || (late && source.written && !upToDate)) {
          // Had, and gone again: its reader signed out meanwhile.
          if (upToDate) return "sign-in";
          if (!(await catchUp(reader))) return "connection";
          upToDate = true;
          // A later change may have taken its place meanwhile.
          continue;
        }
        const gone = late ? overtaken(theirs, next) : null;
        if (gone) {
          settle(gone.said === null ? null : new Error(gone.said), gone.said);
          redraw(reader);
          continue;
        }
        sent = true;
        done = (await source.save(next.change, reader)) ?? next.change;
      } catch (error) {
        if (error instanceof NotYet) {
          settled.add(tag(next));
          left = "later";
          continue;
        }
        // A list that could not be had says nothing about the change.
        if (readerAway(error)) return "sign-in";
        if (unreachable(error) || (!asker && (!sent || notNow(error)))) return "connection";
        const refused = error instanceof Error ? error : new Error("That could not be saved. Please try again.");
        settle(refused, refused.message);
        // It had taken the place of one that still waits.
        if (asker?.previous && !outbox.read(reader).some(({ id }) => id === next.id)) outbox.keep(reader, asker.previous);
        redraw(reader);
        continue;
      }
      turn += 1;
      settle(null, null);
      const { theirs } = stateOf(reader);
      // Null: signed out while it was on its way.
      if (theirs) set(reader, { theirs: source.apply(theirs, done) });
    }
  }

  function send(reader: string): Promise<void> {
    const round = async (): Promise<void> => {
      const locks = globalThis.navigator?.locks;
      // One tab at a time. Without locks (a plain http address) two may send the same change, which does no harm.
      const work = (): Promise<HeldFor | null> => sendAll(reader);
      const why = outbox.read(reader).length === 0 ? null : await (locks ? locks.request(`deepread.pending${source.name}.${reader}`, work) : work());
      if (why !== stateOf(reader).why) set(reader, { why });
    };
    const done = queue.then(round);
    queue = done.catch(() => {});
    return done;
  }

  async function pull(reader: string): Promise<void> {
    const asked = turn;
    const current = () => asked === turn && isHere(reader);
    try {
      const list = await source.load(reader);
      // This device's own copy is no newer than what DeepRead told this page.
      const old = isStoredCopy(list);
      if (current()) set(reader, { theirs: old ? (stateOf(reader).theirs ?? list) : list, error: null, old });
    } catch (error) {
      // A list already here stays: only a page with nothing to show says why.
      if (current()) set(reader, stateOf(reader).theirs === null ? { error: error instanceof Error ? error.message : source.loadFailed } : { old: true });
    }
  }

  async function load(reader: string): Promise<void> {
    await send(reader);
    await pull(reader);
  }

  function change(reader: string, asked: C): Promise<void> {
    const target = source.target(asked);
    const id = typeof target === "string" ? target : target.id;
    const { theirs, why } = stateOf(reader);
    const waiting = outbox.read(reader);
    const previous = waiting.find((one) => one.id === id);
    const before = source.written ? (read(reader).list ?? []).filter(about(asked)).map(source.written.in) : [];
    lastOrder = Math.max(Date.now(), lastOrder + 1, ...waiting.map(({ order }) => order + 1));
    const next: Waiting<C> = {
      id,
      order: lastOrder,
      change: asked,
      known: previous?.known === true || theirs?.some((item) => item.id === id) === true,
      seen: [...new Set([...(previous?.seen ?? []), ...before])],
    };
    outbox.keep(reader, next);
    redraw(reader);
    return new Promise((resolve, reject) => {
      const answer = (refused: Error | null): void => {
        asking.delete(tag(next));
        if (refused) reject(refused);
        else resolve();
        // Asked again, so the copy kept for reading offline has the change too.
        void pull(reader);
      };
      asking.set(tag(next), { answer, behind: why !== null || previous !== undefined, previous });
      // Not answered by its own round: it waits.
      void send(reader).finally(() => {
        if (asking.delete(tag(next))) resolve();
      });
    });
  }

  function dismiss(reader: string, id: string): void {
    for (const one of aside.read(reader)) if (one.id === id) aside.drop(reader, one);
    redraw(reader);
  }

  function forget(): void {
    turn += 1;
    states.clear();
    shown.clear();
    for (const watcher of watchers) watcher();
  }

  const useKept = (reader: string): Kept<T, C> => useSyncExternalStore(watch, () => read(reader), () => nothing);

  function follow(reader: string): () => void {
    const behind = (): boolean => {
      const { theirs, old } = stateOf(reader);
      return theirs === null || old || outbox.read(reader).length > 0;
    };
    let pause = RETRY_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // The browser says when the network is back, but not when a stopped DeepRead is.
    const again = (): void => {
      if (!behind()) {
        clearTimeout(timer);
        timer = undefined;
        pause = RETRY_MS;
        return;
      }
      timer ??= setTimeout(() => {
        timer = undefined;
        if (document.visibilityState === "visible") void load(reader);
        pause = Math.min(pause * 2, LAST_RETRY_MS);
        again();
      }, pause);
    };
    // Another tab holds something new, or has sent or dismissed what it held.
    const moved = ({ key, newValue }: StorageEvent): void => {
      if (!outbox.has(reader, key) && !aside.has(reader, key)) return;
      if (newValue === null) void load(reader);
      else redraw(reader);
    };
    // Whichever tab it was made in: that one may be closed by now.
    const back = (): void => {
      if (document.visibilityState === "visible" && behind()) void load(reader);
    };
    const unwatch = watch(again);
    window.addEventListener("storage", moved);
    window.addEventListener("online", back);
    document.addEventListener("visibilitychange", back);
    void load(reader);
    again();
    return () => {
      clearTimeout(timer);
      unwatch();
      window.removeEventListener("storage", moved);
      window.removeEventListener("online", back);
      document.removeEventListener("visibilitychange", back);
    };
  }

  function useFresh(reader: string): Kept<T, C> {
    useEffect(() => follow(reader), [reader]);
    return useKept(reader);
  }

  return { read, load, change, dismiss, forget, follow, useKept, useFresh };
}

/** A new one's id. Not crypto.randomUUID alone: it is missing on a plain http address, as a phone on the home network uses. */
export const newId = (): string => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
