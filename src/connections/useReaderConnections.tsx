// Connections while a book is read: making one from a line, the marks on the page, and the card or sheet that shows one.
import { useCallback, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { useLocation } from "wouter";
import { kept } from "../../shared/notes.ts";
import { MAX_CONNECTED_CHARS, MAX_CONNECTED_TITLE_CHARS, samePassage, savedPassages } from "../../shared/connections.ts";
import type { SavedBook } from "../../shared/connections.ts";
import type { BookDetail, Chapter, ConnectedPassage, Connection, Note } from "../../shared/types.ts";
import { newId } from "../keptList.ts";
import { readShelf, watchShelves } from "../library/shelfCache.ts";
import { blockElement } from "../reader/mountRegistry.ts";
import { NoticeToast } from "../reader/NoticeToast.tsx";
import { UndoToast } from "../reader/UndoToast.tsx";
import { ConnectDialog } from "./ConnectDialog.tsx";
import type { ConnectDraft } from "./ConnectDialog.tsx";
import { ConnectionCard, ConnectionSheet } from "./ConnectionCard.tsx";
import { openConnected } from "./ConnectionParts.tsx";
import type { LinksProps } from "./ConnectionParts.tsx";
import { heldSaid, readConnections, useConnections } from "./connectionsStore.ts";
import { linksOf, spotsIn } from "./spots.ts";
import type { Link } from "./spots.ts";
import { useConnectionChanges } from "./useConnectionChanges.ts";
import { useConnectionMarks } from "./useConnectionMarks.ts";

type Line = { chapterId: string; blockId: string; quote: string; offset?: number };

type Options = {
  reader: string;
  book: BookDetail | null;
  /** The chapters on the page. */
  chapters: Chapter[];
  notes: readonly Note[];
  compact: boolean;
  /** Takes the reader to a passage of this book. */
  onVisit: (passage: ConnectedPassage) => void;
  onHighlight: (line: ConnectedPassage) => void;
  onNotice: (said: string) => void;
};

export type NotebookConnections = {
  linksOf: (note: Note) => Link[];
  /** Opens the window that connects a note's passage with another. What stops it comes back, to be said in the note: the page's notice would be behind the Notebook. */
  connect: (line: Line) => string | null;
  /** What the "Connected with" part of a note is given. */
  parts: Omit<LinksProps, "links">;
  /** Said under one DeepRead does not have yet. */
  held: (id: string) => string;
  /** Said in the note one was taken off a moment ago, while it can be put back: under any other note it says nothing. */
  removedOf: (note: Note) => string | null;
  undo: () => void;
  /** Said of one just made or rewritten from here: seen in the note itself, and told to a screen reader. */
  said: string;
  /** Why the last change was not saved. The page says nothing while the Notebook is over it. */
  failed: string | null;
  /** The reader has gone on to another note: what `failed` says was about the one they left. */
  clearFailed: () => void;
};

export type ReaderConnections = {
  /** Opens the window that connects a line of this book with another passage. */
  connect: (line: Line) => void;
  /** The card beside a line, on a screen with room for one: the same object until it changes, so the text is not drawn again. */
  beside: { chapterId: string; blockId: string; node: ReactNode } | null;
  /** The window, and a phone's sheet. */
  overlay: ReactNode;
  /** What was just done, for the foot of the page. */
  toast: ReactNode;
  /** The reader is looking at a connection, or making one: the page does not move on under it. */
  busy: boolean;
  notebook: NotebookConnections;
};

const NONE: readonly Connection[] = [];
const NOTHING_CHOSEN: ConnectDraft = { other: null, why: "" };
const named = (title: string): string => title.trim().slice(0, MAX_CONNECTED_TITLE_CHARS) || "Untitled";

const TOO_LONG = "That passage is too long to connect. Choose fewer words.";

export function useReaderConnections({ reader, book, chapters, notes, compact, onVisit, onHighlight, onNotice }: Options): ReaderConnections {
  const mine = useConnections(reader);
  const list = mine.list ?? NONE;
  const changes = useConnectionChanges(reader);
  const books = useSyncExternalStore(watchShelves, () => readShelf(reader).books);
  const [, navigate] = useLocation();
  // The line whose connection is shown, and how far down its paragraph it ends.
  const [open, setOpen] = useState<{ key: string; down: number } | null>(null);
  const [line, setLine] = useState<ConnectedPassage | null>(null);
  // Opened from the Notebook, which stays open over the page and shows what was made itself.
  const inNotebook = useRef(false);
  const [changed, setChanged] = useState<{ id: string; made: boolean } | null>(null);
  const [draft, setDraft] = useState<ConnectDraft & { for: ConnectedPassage | null }>({ ...NOTHING_CHOSEN, for: null });

  const bookId = book?.id ?? null;
  const spots = useMemo(() => (bookId === null ? [] : spotsIn(list, bookId)), [list, bookId]);
  const spot = spots.find(({ key }) => key === open?.key) ?? null;
  const show = useCallback((key: string) => {
    const rings = document.querySelector<HTMLElement>(`[data-connection="${CSS.escape(key)}"]`);
    const block = rings?.closest("[data-block]");
    const down = rings && block ? Math.max(0, Math.round(rings.getBoundingClientRect().top - block.getBoundingClientRect().top - 24)) : 0;
    setOpen({ key, down });
  }, []);
  const openKey = spot?.key ?? null;
  const { ringsOf } = useConnectionMarks(spots, chapters, openKey, (key) => (key === openKey ? setOpen(null) : show(key)));

  // The rings of a line get the keyboard once they are on the page: after a change, that is the next frame.
  const focusRings = useCallback((key: string | null) => void requestAnimationFrame(() => key && ringsOf(key)?.focus({ preventScroll: true })), [ringsOf]);
  const close = useCallback(() => {
    // Closed from inside the card, by its button or with Escape, the keyboard goes back to the rings that opened it.
    if (document.activeElement?.closest(".connected-card")) focusRings(openKey);
    setOpen(null);
  }, [focusRings, openKey]);

  // Kept in a ref, so that the card is given one function for as long as it is open.
  const go = useRef<(passage: ConnectedPassage) => void>(() => {});
  go.current = (passage) => {
    if (!book) return;
    setOpen(null);
    if (passage.bookId === book.id) onVisit(passage);
    else openConnected(passage, `Back to ${book.title}`, navigate);
  };
  const onOpen = useCallback((passage: ConnectedPassage) => go.current(passage), []);
  const notice = useRef(onNotice);
  notice.current = onNotice;
  const { rewrite, remove: onRemove } = changes;
  const onRewrite = useCallback(
    async (connection: Connection, why: string) => {
      const saved = await rewrite(connection, why);
      const held = heldSaid(readConnections(reader), connection.id);
      if (saved && held) notice.current(held);
      return saved;
    },
    [rewrite, reader],
  );
  const parts = useMemo(() => ({ bookId: bookId ?? "", books, onOpen, onRewrite, onRemove }), [bookId, books, onOpen, onRewrite, onRemove]);

  const down = open?.down ?? 0;
  const beside = useMemo(
    () =>
      spot && !compact
        ? { chapterId: spot.passage.chapterId, blockId: spot.passage.blockId, node: <ConnectionCard key={spot.key} links={spot.links} {...parts} down={down} onClose={close} /> }
        : null,
    [spot, compact, parts, down, close],
  );

  const connect = (from: Line): void => {
    if (!book) return;
    if (from.quote.length > MAX_CONNECTED_CHARS) return onNotice(TOO_LONG);
    const { chapterId, blockId, quote, offset } = from;
    const chapterTitle = named(book.chapters.find(({ id }) => id === chapterId)?.title ?? "");
    const next: ConnectedPassage = { bookId: book.id, bookTitle: named(book.title), chapterId, chapterTitle, blockId, ...(offset !== undefined && { offset }), quote };
    changes.clearFailed();
    changes.forgetRemoved();
    // What was chosen and written for this line before the window was closed is still there.
    if (!draft.for || !samePassage(draft.for, next)) setDraft({ ...NOTHING_CHOSEN, for: next });
    inNotebook.current = false;
    setChanged(null);
    setLine(next);
  };
  const connectNote = (from: Line): string | null => {
    if (from.quote.length > MAX_CONNECTED_CHARS) return TOO_LONG;
    connect(from);
    inNotebook.current = true;
    return null;
  };

  // The page's own notice would be behind the Notebook.
  async function rewriteNote(connection: Connection, why: string): Promise<boolean> {
    const saved = await rewrite(connection, why);
    if (saved) setChanged({ id: connection.id, made: false });
    return saved;
  }

  async function save(from: ConnectedPassage, other: ConnectedPassage, why: string): Promise<string | null> {
    const to = { ...other, bookTitle: named(other.bookTitle), chapterTitle: named(other.chapterTitle) };
    const connection: Connection = { id: newId(), ends: [from, to], ...(why && { why }), madeAt: new Date().toISOString() };
    const failed = await changes.make(connection);
    if (failed !== null) return failed;
    setLine(null);
    setDraft({ ...NOTHING_CHOSEN, for: null });
    if (inNotebook.current) {
      setChanged({ id: connection.id, made: true });
      return null;
    }
    onNotice(heldSaid(readConnections(reader), connection.id, "Connected."));
    const place = spotsIn([connection], from.bookId).find(({ passage }) => samePassage(passage, from))?.key ?? null;
    // Once its rings are on the page. A phone shows the page again, with the line and its rings: the sheet would cover them.
    requestAnimationFrame(() => {
      const key = place && ringsOf(place) ? place : null;
      if (key && !compact) show(key);
      focusRings(key);
    });
    return null;
  }

  function leave(): void {
    const block = line && blockElement(line.blockId);
    setLine(null);
    // The bar the window was opened from is gone.
    if (block) requestAnimationFrame(() => document.activeElement === document.body && block.focus({ preventScroll: true }));
  }

  const here = useMemo<SavedBook | null>(
    () => (book && line ? { bookId: book.id, bookTitle: named(book.title), readAt: new Date().toISOString(), passages: savedPassages(notes, book.chapters) } : null),
    [book, line, notes],
  );
  const saved = line !== null && notes.some((note) => kept(note) && samePassage({ ...note, bookId: line.bookId }, line));

  const overlay = (
    <>
      {spot && compact && <ConnectionSheet key={spot.key} links={spot.links} {...parts} onClose={close} />}
      {line && here && (
        <ConnectDialog
          line={line}
          here={here}
          connections={list}
          compact={compact}
          draft={draft}
          onDraft={(next) => setDraft({ ...next, for: line })}
          onSave={(other, why) => save(line, other, why)}
          onHighlight={
            saved
              ? undefined
              : () => {
                  onHighlight(line);
                  leave();
                  onNotice("Highlighted. When you meet the other line, highlight it and tap Connect.");
                }
          }
          onClose={leave}
        />
      )}
    </>
  );

  const { removed } = changes;
  const undo = (): void => {
    if (!removed) return;
    const key = spotsIn([removed.connection], bookId ?? "")[0]?.key ?? null;
    const keyboard = document.activeElement?.closest(".toast") != null;
    changes.undo();
    if (keyboard) focusRings(key);
  };
  const removedSaid = removed && heldSaid(mine, removed.connection.id, "Connection removed.");
  const toast = removed && removedSaid ? (
    <UndoToast key={removed.connection.id} message={removedSaid} autoFocus={removed.byKeyboard} onUndo={undo} onTimeout={changes.forgetRemoved} />
  ) : changes.failed ? (
    <NoticeToast message={changes.failed} onTimeout={changes.clearFailed} />
  ) : null;

  return {
    connect,
    beside,
    overlay,
    toast,
    busy: spot !== null || line !== null,
    notebook: {
      linksOf: (note) => (bookId === null || !note.quote ? [] : linksOf(list, { ...note, bookId })),
      connect: connectNote,
      parts: { ...parts, onRewrite: rewriteNote },
      held: (id) => heldSaid(mine, id),
      removedOf: (note) => (removed && bookId !== null && note.quote && linksOf([removed.connection], { ...note, bookId }).length > 0 ? removedSaid : null),
      undo: changes.undo,
      said: changed ? heldSaid(mine, changed.id, changed.made ? "Connected." : "") : "",
      failed: changes.failed,
      clearFailed: changes.clearFailed,
    },
  };
}
