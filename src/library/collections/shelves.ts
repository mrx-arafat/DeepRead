// What the Collections sources have answered so far, kept outside the window so that it opens where it was. Every list is
// kept under the question it answers (a source, and a shelf of it or the words typed), so an answer that comes late files
// itself where it belongs and never replaces the answer to a newer question.
import type { CollectionsSource, SourceEntry, SourcePage, SourceShelf } from "../../../shared/collections.ts";
import { fromEntry, GUTENBERG } from "./books.ts";
import type { ShelfBook } from "./books.ts";

/** One question to one source. */
export interface Question {
  source: string;
  /** A shelf of the source, or null when it is asked for words. */
  shelf: string | null;
  words: string;
}

export interface List extends Question {
  key: string;
  books: ShelfBook[];
  total: number | null;
  cursor: string | null;
  state: "loading" | "ready" | "failed";
  /** The page after the ones held: nothing going on, on its way, or not to be had. */
  more: "idle" | "loading" | "failed";
  /** Why the list or its next page did not come. */
  message: string;
}

export interface Shown {
  /** Null until the server has said. */
  sources: CollectionsSource[] | null;
  /** Why it could not. */
  failed: string | null;
  /** Each source's shelves, once it has said them. */
  shelves: ReadonlyMap<string, SourceShelf[]>;
  lists: ReadonlyMap<string, List>;
  /** What a source says about single books: the summary, for the spotlight. Null where it could not say. */
  details: ReadonlyMap<string, ShelfBook | null>;
}

export interface Ask {
  sources(): Promise<CollectionsSource[]>;
  shelves(source: string): Promise<SourceShelf[]>;
  browse(source: string, shelf: string, cursor: string | undefined, signal: AbortSignal): Promise<SourcePage>;
  search(source: string, words: string, cursor: string | undefined, signal: AbortSignal): Promise<SourcePage>;
  book(source: string, id: string): Promise<SourceEntry>;
}

/** Words shorter than this are not asked about: one letter matches a third of any library. */
export const WORDS_AT_LEAST = 2;
/** Gutenberg's list is on this server and answers at once. The others are far away, and are asked once typing has settled. */
const NEAR = { atLeast: WORDS_AT_LEAST, pauseMs: 150 };
const FAR = { atLeast: 3, pauseMs: 600 };
const reach = (source: string): typeof NEAR => (source === GUTENBERG ? NEAR : FAR);
/** Lists kept for turning back to. */
const KEEP = 60;

export const plainWords = (typed: string): string => typed.trim().replace(/\s+/g, " ").toLowerCase();
export const longEnough = (source: string, words: string): boolean => words.length >= reach(source).atLeast;
export const listKey = ({ source, shelf, words }: Question): string => (shelf === null ? `${source}?${words}` : `${source}/${shelf}`);

const reason = (error: unknown): string => (error instanceof Error ? error.message : "It did not answer. Try again in a moment.");

export class Shelves {
  private shown: Shown = { sources: null, failed: null, shelves: new Map(), lists: new Map(), details: new Map() };
  private readonly ask: Ask;
  private readonly watchers = new Set<() => void>();
  private readonly stops = new Map<string, () => void>();
  private readonly asked = new Set<string>();
  private opening = false;

  constructor(ask: Ask) {
    this.ask = ask;
  }

  readonly read = (): Shown => this.shown;
  readonly watch = (watcher: () => void): (() => void) => {
    this.watchers.add(watcher);
    return () => void this.watchers.delete(watcher);
  };

  private change(next: Partial<Shown>): void {
    this.shown = { ...this.shown, ...next };
    for (const watcher of this.watchers) watcher();
  }

  private file(key: string, next: Partial<List>): void {
    const list = this.shown.lists.get(key);
    if (list) this.change({ lists: new Map(this.shown.lists).set(key, { ...list, ...next }) });
  }

  /** Asks which sources there are, and each for its shelves; what is known already is not asked again. */
  async open(): Promise<void> {
    if (this.opening) return;
    this.opening = true;
    try {
      const sources = this.shown.sources ?? (await this.ask.sources());
      this.change({ sources, failed: null });
      await Promise.all(
        sources.map(async ({ name, browses }) => {
          if (!browses || this.shown.shelves.has(name)) return;
          // Without its shelves a source can still be searched; they are asked for again the next time the window opens.
          const shelves = await this.ask.shelves(name).catch(() => null);
          if (shelves) this.change({ shelves: new Map(this.shown.shelves).set(name, shelves) });
        }),
      );
    } catch (error) {
      this.change({ failed: reason(error) });
    } finally {
      this.opening = false;
    }
  }

  /** These are the lists on screen: the missing ones are asked for, and a search nobody is waiting for any more is stopped. */
  want(questions: Question[]): void {
    const wanted = new Map(questions.map((question) => [listKey(question), question]));
    const lists = new Map(this.shown.lists);
    for (const [key, list] of lists) {
      if (wanted.has(key) || list.state !== "loading") continue;
      this.stops.get(key)?.();
      this.stops.delete(key);
      lists.delete(key);
    }
    const fresh: List[] = [];
    for (const [key, question] of wanted) {
      const had = lists.get(key);
      if (had && had.state !== "failed") {
        // To the end of the line, so the lists let go are those looked at longest ago.
        lists.delete(key);
        lists.set(key, had);
        continue;
      }
      const list: List = { ...question, key, books: [], total: null, cursor: null, state: "loading", more: "idle", message: "" };
      lists.delete(key);
      lists.set(key, list);
      fresh.push(list);
    }
    for (const key of lists.keys()) {
      if (lists.size <= KEEP) break;
      if (!wanted.has(key)) lists.delete(key);
    }
    if (fresh.length === 0 && lists.size === this.shown.lists.size) return;
    this.change({ lists });
    for (const list of fresh) this.load(list, list.shelf === null ? reach(list.source).pauseMs : 0);
  }

  private load(list: List, afterMs: number): void {
    const stop = new AbortController();
    const go = (): void => {
      const { source, shelf, words, cursor } = list;
      const from = cursor ?? undefined;
      const page = shelf === null ? this.ask.search(source, words, from, stop.signal) : this.ask.browse(source, shelf, from, stop.signal);
      page.then(
        (answer) => {
          if (stop.signal.aborted) return;
          this.stops.delete(list.key);
          const held = this.shown.lists.get(list.key)?.books ?? [];
          const known = new Set(held.map((book) => book.key));
          const fresh = answer.entries.map((entry) => fromEntry(entry, source)).filter((book) => !known.has(book.key) && known.add(book.key));
          this.file(list.key, { books: [...held, ...fresh], cursor: answer.cursor, total: answer.total ?? null, state: "ready", more: "idle", message: "" });
        },
        (error: unknown) => {
          if (stop.signal.aborted) return;
          this.stops.delete(list.key);
          this.file(list.key, list.state === "loading" ? { state: "failed", message: reason(error) } : { more: "failed", message: reason(error) });
        },
      );
    };
    const timer = afterMs > 0 ? setTimeout(go, afterMs) : undefined;
    this.stops.set(list.key, () => {
      clearTimeout(timer);
      stop.abort();
    });
    if (timer === undefined) go();
  }

  /** The next page of a list, when it has one and it is not on its way already. */
  more(key: string): void {
    const list = this.shown.lists.get(key);
    if (!list || list.state !== "ready" || !list.cursor || list.more === "loading") return;
    this.file(key, { more: "loading" });
    this.load(list, 0);
  }

  /** What the source says about one book, asked once; a failure is asked again the next time. */
  detail(book: Pick<ShelfBook, "key" | "source" | "id">): void {
    if (this.asked.has(book.key)) return;
    this.asked.add(book.key);
    const file = (said: ShelfBook | null): void => this.change({ details: new Map(this.shown.details).set(book.key, said) });
    this.ask.book(book.source, book.id).then(
      (entry) => file(fromEntry(entry, book.source)),
      () => {
        this.asked.delete(book.key);
        file(null);
      },
    );
  }
}
