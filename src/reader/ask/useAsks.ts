import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { bookMap, partOfChapter, placeInBook, type BookMap } from "../../../shared/bookPlace.ts";
import { isAsk, isQuestion } from "../../../shared/notes.ts";
import type { NoteChange } from "../../../shared/notes.ts";
import { MAX_ASK_TURNS, type AskModels, type AskNote, type AskSource, type AskTurn, type Block, type BookDetail, type LangCode, type Note } from "../../../shared/types.ts";
import { chapterName } from "../book.ts";
import { lastAsked, markAskedAloud, markFreshNote } from "../freshNote.ts";
import { blockElement, pin } from "../mountRegistry.ts";
import { quoteSpans } from "../textRanges.ts";
import { askGroups } from "./answers.ts";
import type { AskCardProps } from "./AskCard.tsx";
import { askAloud, type AloudEvent } from "./useAsk.ts";

/** Where a question is asked: a passage, or, with an empty quote, the end of a chapter. */
export type AskPassage = Pick<AskNote, "chapterId" | "blockId" | "quote" | "offset">;

/** What an ask's card can do, and how a new one is opened. One object for every chapter on the page, so it stays the same. */
export type AskActions = Pick<AskCardProps, "onTurns" | "onSave" | "onRemove" | "onOpenSource" | "onBusy"> & {
  /** Opens a card to ask about a passage, or goes to the one already open there. */
  onAsk: (passage: AskPassage) => void;
  /** A chapter's name, for the line of a source. */
  titleOf: (chapterId: string) => string | undefined;
  /** Where each chapter stands in the book, for the page edge every card draws. */
  pages: BookMap;
  /** The models a question may be put to, where there is a choice. */
  models?: AskModels;
};

/**
 * Where the text an answer may use ends, as a place in the book from 0 to 1: the ribbon on a card's page edge. It is the
 * end of the block the asked words end in, which the server lets an answer use whole, and the chapter's end for a
 * question about the chapter itself. `all` are the chapter's own blocks, every one, as the server counts a source's
 * place over them; `shown` are those the reader sees, in which the words are found the way their mark is
 * (markRanges.ts). Words that are not found end with the block they were asked in.
 */
export function askHere(pages: BookMap, all: readonly Block[], shown: Block[], ask: Pick<AskNote, "chapterId" | "blockId" | "quote" | "offset">): number {
  const last = ask.quote ? (quoteSpans(shown, ask.blockId, ask.quote, ask.offset).at(-1)?.blockId ?? ask.blockId) : null;
  // Past a block's end is its end (partOfChapter).
  const part = last === null ? 1 : partOfChapter(all, last, Infinity);
  return placeInBook(pages, ask.chapterId, part) ?? 0;
}

/**
 * Every ask to show: the kept ones in the order of the notes, then the drafts not kept yet. One list, and a kept note
 * wins over the draft it came from, so the card of a draft stays the same card when its first answer is kept.
 */
export function shownAsks(notes: readonly Note[], drafts: readonly AskNote[]): AskNote[] {
  const kept = notes.filter(isAsk);
  return drafts.length === 0 ? kept : [...kept, ...drafts.filter((draft) => !kept.some((note) => note.id === draft.id))];
}

/** The last explanation or question beside the text that was kept. */
const lastKept = (notes: readonly Note[]): string | undefined => notes.findLast((note) => isQuestion(note) || (isAsk(note) && note.quote !== ""))?.id;

/**
 * The card beside the text that was asked for last: the only one that is open by itself in the margin. The one asked for
 * since the book opened, though it may be gone by now, or be a note the reader is writing: no older answer opens for that.
 * With none, the last one kept as the book opened (`kept`). `opened`: what was asked for last before that, in any book.
 */
export function latestCard(notes: readonly Note[], asks: readonly AskNote[], opened: string | undefined, kept = lastKept(notes)): string | undefined {
  const last = lastAsked();
  return last !== opened || notes.some((note) => note.id === last) || asks.some((note) => note.id === last) ? last : kept;
}

/**
 * The change that keeps a thread's answers. The first one adds the draft as a note; a later one puts the note again in
 * its own place. Null for a thread that was removed while its answer came: a late answer must not bring it back.
 */
export function askTurnsChange(notes: readonly Note[], draft: AskNote | undefined, id: string, turns: AskTurn[]): NoteChange | null {
  if (turns.length === 0) return null;
  const at = notes.findIndex((note) => note.id === id);
  const current = notes[at];
  if (current) return current.mode === "ask" ? { kind: "put", note: { ...current, turns }, before: notes[at + 1]?.id ?? null } : null;
  return draft ? { kind: "put", note: { ...draft, turns }, before: null } : null;
}

/** The change that puts a kept ask in the notebook, or takes it out, without moving it. Null for a draft. */
export function askSavedChange(notes: readonly Note[], id: string, saved: boolean): NoteChange | null {
  const at = notes.findIndex((note) => note.id === id);
  const current = notes[at];
  if (!current || current.mode !== "ask") return null;
  const note: AskNote = { ...current };
  if (saved) note.saved = true;
  else delete note.saved;
  return { kind: "put", note, before: notes[at + 1]?.id ?? null };
}

/** Gives the keyboard to the question box of a card that is already open, and so brings it into view. */
function focusCard(id: string): void {
  document.querySelector<HTMLElement>(`[data-note="${id}"] textarea`)?.focus();
}

type Held = { bookId: string; drafts: AskNote[]; busy: string[] };

/**
 * Asks a question that was spoken while the book was read aloud (useListenAsk.ts), about the sentence the voice was
 * stopped in: with no tap, in the thread that sentence has if it has room for one more, else in a new card (`made`),
 * which does not take the keyboard. `told` hears how it goes, as useAsk.ts says; `focus` gives the keyboard to the
 * card's box. With `toBox` the question is not asked, but put into that box to be corrected.
 */
export type AskAloud = (passage: AskPassage, question: string, told: (event: AloudEvent) => void, toBox: boolean) => { id: string; made: boolean; stop: () => void; end: () => void; focus: () => void };

type Options = {
  bookId: string;
  /** New questions are asked in this language. */
  lang: LangCode;
  /** The reader's notes for the book. */
  notes: readonly Note[];
  /** Makes a change from the notes as they are now (useNotes). */
  changeWith: (make: (notes: Note[]) => NoteChange | null) => void;
  /** For the chapters' names; null until the book's details are in. */
  book: Pick<BookDetail, "title" | "chapters"> | null;
  /** Removes a kept ask the way every card goes, so the reader can undo it. */
  onRemoveKept: (id: string, byKeyboard: boolean) => void;
  onOpenSource: (source: AskSource) => void;
  models?: AskModels;
};

/**
 * The reader's own questions about the book: the kept ones, and the drafts, which live only in this page's memory until
 * their first answer has finished. A draft's id is the note's id, so its card is the same card before and after.
 */
export function useAsks({ bookId, lang, notes, changeWith, book, onRemoveKept, onOpenSource, models }: Options): { asks: AskNote[]; latest: string | undefined; actions: AskActions; onAskAloud: AskAloud } {
  // Read by the cards' actions, which must not change as drafts come and go. Written only when the reader does something.
  const [shown, setShown] = useState<Held>({ bookId, drafts: [], busy: [] });
  const held = useRef(shown);
  const update = useCallback(
    (change: (held: Held) => Held) => {
      // Another book's drafts are not this book's: its chapters may carry the same ids.
      held.current = change(held.current.bookId === bookId ? held.current : { bookId, drafts: [], busy: [] });
      setShown(held.current);
    },
    [bookId],
  );
  const { drafts, busy } = shown.bookId === bookId ? shown : NOTHING;
  const asks = useMemo(() => shownAsks(notes, drafts), [notes, drafts]);
  // Looked at in every render: a note the reader starts to write is asked for last, and is not among these yet.
  const [opened] = useState(lastAsked);
  const [first, setFirst] = useState<string>();
  const kept = first ?? lastKept(notes);
  if (kept !== first) setFirst(kept);
  const latest = latestCard(notes, asks, opened, kept);

  // A draft leaves the memory once its note is among the notes, not before: a render with neither would remount its card.
  useEffect(() => {
    if (drafts.some((draft) => notes.some((note) => note.id === draft.id))) update((now) => ({ ...now, drafts: now.drafts.filter((draft) => !notes.some((note) => note.id === draft.id)) }));
  }, [notes, drafts, update]);

  // A draft's card holds what the reader has typed, and a card whose answer is coming holds the answer so far: their
  // text stays on the page, and the flow does not trim their chapters.
  useEffect(() => {
    pin("asks", asks.filter((ask) => ask.turns.length === 0 || busy.includes(ask.id)).map((ask) => ({ chapterId: ask.chapterId, blockId: ask.blockId })));
  }, [asks, busy]);
  useEffect(() => () => pin("asks", []), []);

  const openSource = useRef(onOpenSource);
  // The cards as they are when a question is spoken, for actions that stay the same while cards come and go.
  const cards = useRef(asks);
  useEffect(() => {
    openSource.current = onOpenSource;
    cards.current = asks;
  });

  const actions = useMemo<AskActions>(
    () => ({
      onAsk: (passage) => {
        const open = held.current.bookId === bookId && held.current.drafts.find((draft) => draft.chapterId === passage.chapterId && draft.blockId === passage.blockId && draft.quote === passage.quote && draft.offset === passage.offset);
        if (open) return focusCard(open.id);
        const id = crypto.randomUUID();
        // Its card takes the keyboard and brings itself into view when it appears: the reader pressed Ask to write.
        markFreshNote(id, passage.quote !== "");
        update((now) => ({ ...now, drafts: [...now.drafts, { ...passage, id, lang, mode: "ask", turns: [] }] }));
      },
      onTurns: (note, turns) => {
        const draft = held.current.drafts.find((item) => item.id === note.id);
        changeWith((now) => askTurnsChange(now, draft, note.id, turns));
      },
      onSave: (note, saved) => changeWith((now) => askSavedChange(now, note.id, saved)),
      onRemove: (note) => {
        const byKeyboard = document.activeElement?.matches(":focus-visible") ?? false;
        const draft = held.current.drafts.some((item) => item.id === note.id);
        // A draft has nothing to put back, so no Undo takes the keyboard: it goes to where the card was opened from.
        if (draft && byKeyboard) {
          (note.quote ? blockElement(note.blockId) : document.querySelector<HTMLElement>(`[data-chapter-ask="${CSS.escape(note.chapterId)}"] button`))?.focus({ preventScroll: true });
        }
        if (draft || held.current.busy.includes(note.id)) update((now) => ({ ...now, drafts: now.drafts.filter((item) => item.id !== note.id), busy: now.busy.filter((id) => id !== note.id) }));
        // Nothing happens for an id that is not among the notes, which is a draft with no answer yet.
        onRemoveKept(note.id, byKeyboard);
      },
      onOpenSource: (source) => openSource.current(source),
      onBusy: (id, isBusy) => {
        if (held.current.busy.includes(id) !== isBusy) update((now) => ({ ...now, busy: isBusy ? [...now.busy, id] : now.busy.filter((item) => item !== id) }));
      },
      titleOf: (chapterId) => (book ? chapterName(book, chapterId) : undefined),
      pages: bookMap(book?.chapters ?? []),
      models,
    }),
    [bookId, lang, update, changeWith, onRemoveKept, book, models],
  );

  const onAskAloud = useCallback<AskAloud>(
    (passage, question, told, toBox) => {
      const thread = cards.current.find(
        (ask) => ask.chapterId === passage.chapterId && ask.blockId === passage.blockId && ask.quote === passage.quote && ask.offset === passage.offset && askGroups(ask.turns).length < MAX_ASK_TURNS,
      );
      const id = thread?.id ?? crypto.randomUUID();
      // The one card open by itself, as the last one asked for is, though it was not marked as fresh (freshNote.ts).
      markAskedAloud(id);
      if (!thread) update((now) => ({ ...now, drafts: [...now.drafts, { ...passage, id, lang, mode: "ask", turns: [] }] }));
      return { id, made: !thread, ...askAloud(id, question, told, toBox), focus: () => focusCard(id) };
    },
    [lang, update],
  );

  return { asks, latest, actions, onAskAloud };
}

const NOTHING: Pick<Held, "drafts" | "busy"> = { drafts: [], busy: [] };
