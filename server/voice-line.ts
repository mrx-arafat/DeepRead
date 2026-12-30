// The line to the voice box. Every sentence this server has read goes through it, and the box is sent only as many as
// it makes at the same time (it says how many in each answer): the rest wait here, where they can be put in order,
// which a line inside the box cannot. A sentence a reader waits for now goes first. Then come the sentences readers
// will get to (the lists their pages send), one reader after another in turns, so that one reader's forty sentences do
// not hold up another's. Of a box's places one is kept free of sentences made ahead when it has two or more, so the
// sentence wanted now is begun at once and not after the one being made ahead. A sentence is looked for where clips
// are kept before the box is asked, and is made once however many ask for it.
import { VoiceUnreachable } from "./voice.ts";
import type { Voice, VoiceClip } from "./voice.ts";

/** A sentence to read. `name` is its clip's own: the same sentence of the same book at the same speed, whoever asks. */
export type Sentence = { name: string; text: string; speed: number };

/** A sentence's MP3, and whether it was kept already or the voice box made it for this ask. */
export type Found = { mp3: Buffer; from: "kept" | "made" };

/** The asker has had as many new sentences made as they may for now. */
export class VoiceOverLimit extends Error {}

/** Someone waiting for a sentence now. */
type Waiter = { resolve(found: Found): void; reject(error: unknown): void; pay?: () => boolean };

/** A reader's list: what its sentences are called, in reading order, and the reader's two answers (see `ahead`). */
type List = { names: string[]; reads(): Promise<boolean>; pay(): boolean };

type Entry<S> = {
  sentence: S;
  /** looking: where clips are kept. waiting: not kept, so to be made when its turn comes. making: the box has it. */
  state: "looking" | "waiting" | "making";
  waiters: Set<Waiter>;
  /** Already counted against someone: a sentence is counted once. */
  paid: boolean;
  /** Settles when the look is over, whatever it found. Never rejects. */
  looked: Promise<void>;
};

export type VoiceLine<S extends Sentence> = {
  /**
   * The sentence, for someone who waits for it now: before everything made ahead, after those already waited for.
   * One that is being looked for or made is shared, not started again. `pay` is called when this ask is what has a new
   * sentence made, and answers whether the asker may: when not, this rejects with VoiceOverLimit. A kept sentence, and
   * one somebody else is already having made, cost nothing. When `signal` aborts the asker has gone: this rejects
   * with its reason, and a sentence nobody else wants is not sent to the box. Rejects with VoiceUnavailable when the
   * box cannot make it.
   */
  now(sentence: S, asker?: { signal?: AbortSignal; pay?: () => boolean }): Promise<Found>;
  /**
   * The sentences `reader` will get to, in reading order, in place of the ones they sent before; none stops their list.
   * Each is looked for where clips are kept, and the ones not kept are made when it is this reader's turn. Before each
   * is sent to the box, `reads` says whether the book is still theirs to hear (the list ends when not) and `pay`
   * whether they may have another made (their turn passes when not).
   */
  ahead(reader: string, sentences: S[], asker: { reads(): Promise<boolean>; pay(): boolean }): void;
};

export function createVoiceLine<S extends Sentence>(deps: {
  voice: Voice;
  /** The clip of the sentence if it is kept already, in memory or with the book. Null when it has to be made. */
  kept(sentence: S): Promise<Buffer | null>;
  /**
   * Called with every clip the voice box made, before those waiting for it have it. Answers whether the clip is kept.
   * When it is not, the lists end: a sentence that is not kept is made again at its turn, so making it ahead only keeps
   * the box from the sentence someone waits for.
   */
  made(sentence: S, clip: VoiceClip): boolean;
}): VoiceLine<S> {
  const entries = new Map<string, Entry<S>>();
  /** The sentences waited for now, in the order they came to be. */
  const first: Entry<S>[] = [];
  /** By reader, in the order their turns come. */
  const lists = new Map<string, List>();
  /** The reader whose list a sentence was last taken from. */
  let served = "";
  /** How many sentences the box makes at the same time, as its last answer said. One until it has answered. */
  let places = 1;
  /** How many sentences the box has now, and how many of them were sent as ones made ahead. */
  let atBox = 0;
  let aheadAtBox = 0;
  let running = false;
  let called = false;

  const live = (entry: Entry<S>): boolean => entries.get(entry.sentence.name) === entry;
  const listed = (name: string): boolean => [...lists.values()].some((list) => list.names.includes(name));

  /** The sentence is found, made or failed: it leaves the line, and everyone waiting for it is told. */
  function settle(entry: Entry<S>, tell: (waiter: Waiter) => void): void {
    const { name } = entry.sentence;
    if (live(entry)) entries.delete(name);
    for (const [reader, list] of lists) {
      list.names = list.names.filter((other) => other !== name);
      if (list.names.length === 0) lists.delete(reader);
    }
    for (const waiter of entry.waiters) tell(waiter);
    entry.waiters.clear();
  }

  /** Lets go of a sentence the box does not have yet and nobody wants any more. */
  function letGo(entry: Entry<S> | undefined): void {
    if (entry && live(entry) && entry.state === "waiting" && entry.waiters.size === 0 && !listed(entry.sentence.name)) entries.delete(entry.sentence.name);
  }

  function endList(reader: string): void {
    const list = lists.get(reader);
    lists.delete(reader);
    for (const name of list?.names ?? []) letGo(entries.get(name));
  }

  /** Starts looking for the sentence where clips are kept. Only when it is not there does it wait for the box. */
  function look(sentence: S): Entry<S> {
    const entry: Entry<S> = { sentence, state: "looking", waiters: new Set(), paid: false, looked: Promise.resolve() };
    entries.set(sentence.name, entry);
    entry.looked = deps
      .kept(sentence)
      // A place that cannot be read is like one with no clip in it: the sentence is made.
      .catch(() => null)
      .then((mp3) => {
        if (mp3) return settle(entry, (waiter) => waiter.resolve({ mp3, from: "kept" }));
        // It has to be made. The first of those waiting who may have a sentence made has this one made, and the ones
        // after them share it; one who may not is told so.
        for (const waiter of entry.waiters) {
          if (entry.paid) break;
          if (!waiter.pay || waiter.pay()) entry.paid = true;
          else {
            entry.waiters.delete(waiter);
            waiter.reject(new VoiceOverLimit());
          }
        }
        entry.state = "waiting";
        if (entry.waiters.size > 0) first.push(entry);
        letGo(entry);
        run();
      });
    return entry;
  }

  /** Looks for each sentence of a list in reading order, one at a time: what is not kept then waits for the reader's turn. */
  async function prepare(reader: string, list: List, sentences: S[]): Promise<void> {
    for (const sentence of sentences) {
      if (lists.get(reader) !== list) return;
      await (entries.get(sentence.name) ?? look(sentence)).looked;
    }
  }

  function nextWanted(): Entry<S> | null {
    for (let entry = first.shift(); entry; entry = first.shift()) if (live(entry) && entry.state === "waiting" && entry.waiters.size > 0) return entry;
    return null;
  }

  /** The next sentence of a list: each reader's first that is not made yet, starting after the reader served last. */
  async function nextAhead(): Promise<{ entry: Entry<S>; reader: string } | null> {
    const readers = [...lists.keys()];
    const from = readers.indexOf(served) + 1;
    for (let step = 0; step < readers.length; step++) {
      const reader = readers[(from + step) % readers.length]!;
      const list = lists.get(reader);
      const entry = list?.names.map((name) => entries.get(name)).find((one) => one?.state === "waiting");
      if (!list || !entry) continue;
      // The book may have left the reader's shelf since their list came: a share that ended, a book removed.
      const reads = await list.reads().catch(() => false);
      // Their page sent another list meanwhile: that one has its turn the next time round.
      if (lists.get(reader) !== list) continue;
      if (!reads) {
        endList(reader);
        continue;
      }
      if (!live(entry) || entry.state !== "waiting") continue;
      if (!entry.paid && !list.pay()) continue;
      entry.paid = true;
      return { entry, reader };
    }
    return null;
  }

  async function make(entry: Entry<S>): Promise<void> {
    entry.state = "making";
    try {
      const clip = await deps.voice.clip(entry.sentence.text, entry.sentence.speed);
      places = clip.places;
      const keeps = deps.made(entry.sentence, clip);
      settle(entry, (waiter) => waiter.resolve({ mp3: clip.mp3, from: "made" }));
      if (!keeps) for (const reader of [...lists.keys()]) endList(reader);
    } catch (error) {
      settle(entry, (waiter) => waiter.reject(error));
      if (!(error instanceof VoiceUnreachable)) return;
      // The box did not answer at all. Everyone waiting would find the same, each after as long a wait, so they are
      // all told now, and nothing is made ahead until a reader's page asks again: that ask finds out whether it is back.
      lists.clear();
      for (const other of [...entries.values()]) if (other.state === "waiting") settle(other, (waiter) => waiter.reject(error));
    }
  }

  /**
   * Sends the box what waits, while it has a place for it. Sentences made ahead take all but one of the places, or the
   * one there is. Called whenever a sentence comes to wait or a place comes free.
   */
  function run(): void {
    called = true;
    if (running) return;
    running = true;
    void (async () => {
      try {
        while (called) {
          called = false;
          while (atBox < places) {
            let entry = nextWanted();
            let madeAhead = false;
            if (!entry) {
              if (aheadAtBox >= Math.max(1, places - 1)) break;
              const ahead = await nextAhead();
              // A sentence someone came to wait for meanwhile goes before it.
              entry = nextWanted();
              if (!entry && ahead) {
                served = ahead.reader;
                entry = ahead.entry;
                madeAhead = true;
              }
            }
            if (!entry) break;
            atBox++;
            if (madeAhead) aheadAtBox++;
            void make(entry).finally(() => {
              atBox--;
              if (madeAhead) aheadAtBox--;
              run();
            });
          }
        }
      } finally {
        running = false;
      }
    })().catch((error: unknown) => console.error("the line to the voice box stopped, and starts again with the next sentence:", error));
  }

  return {
    now(sentence, asker = {}) {
      const { signal, pay } = asker;
      return new Promise<Found>((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const entry = entries.get(sentence.name) ?? look(sentence);
        if (entry.state === "waiting" && !entry.paid) {
          // It was to be made ahead when its turn came. This asker has it made now, so it counts as theirs.
          if (pay && !pay()) return reject(new VoiceOverLimit());
          entry.paid = true;
        }
        const waiter: Waiter = { resolve, reject, pay };
        entry.waiters.add(waiter);
        if (entry.state === "waiting") {
          if (!first.includes(entry)) first.push(entry);
          run();
        }
        signal?.addEventListener(
          "abort",
          () => {
            if (!entry.waiters.delete(waiter)) return;
            reject(signal.reason);
            letGo(entry);
          },
          { once: true },
        );
      });
    },

    ahead(reader, sentences, asker) {
      const before = lists.get(reader)?.names ?? [];
      const list: List = { names: sentences.map((sentence) => sentence.name), ...asker };
      if (sentences.length > 0) lists.set(reader, list);
      else lists.delete(reader);
      // What only the earlier list wanted is not made.
      for (const name of before) letGo(entries.get(name));
      if (sentences.length > 0) void prepare(reader, list, sentences);
      run();
    },
  };
}
