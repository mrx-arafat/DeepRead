import { ChevronDown, MessagesSquare, Plus } from "lucide-react";
import { useId, useSyncExternalStore } from "react";
import type { AskNote } from "../../../shared/types.ts";
import { askGroups } from "./answers.ts";
import { AskCard } from "./AskCard.tsx";
import type { AskActions } from "./useAsks.ts";
import "./chapterAsk.css";

// The chapters whose box is open, kept while the page lives: a chapter leaves the page and comes back as the reader
// moves through the book, and "Back" from a line of the book must find the box as they left it.
const open = new Set<string>();
const listeners = new Set<() => void>();
const keyOf = (bookId: string, chapterId: string) => `${bookId}\n${chapterId}`;

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function setOpen(key: string, value: boolean): void {
  if (value) open.add(key);
  else open.delete(key);
  for (const listener of listeners) listener();
}

/** Opens a chapter's box: the Notebook's "Open passage" for a question about the chapter leads to it. */
export function showChapterAsk(bookId: string, chapterId: string): void {
  setOpen(keyOf(bookId, chapterId), true);
}

type Props = {
  bookId: string;
  chapterId: string;
  /** The chapter's last block with words: a question about the chapter as a whole is kept at it. */
  anchor: string;
  /** Where the text such a question may use ends in the book, from 0 to 1: the chapter's end. The ribbon on each card's page edge. */
  here: number;
  /** The chapter's questions that have no passage, drafts too, the newest last. */
  asks: AskNote[];
  actions: AskActions;
};

/**
 * After a chapter's text: one slim line, "Ask about this chapter", that opens a box with the reader's questions about
 * the chapter as a whole. Its cards stay on the page while the box is closed, so an answer that is coming is not lost.
 */
export function ChapterAsk({ bookId, chapterId, anchor, here, asks, actions }: Props) {
  const key = keyOf(bookId, chapterId);
  const wanted = useSyncExternalStore(subscribe, () => open.has(key), () => false);
  // With no card there is nothing to hold open: the reader took the last one away.
  const shown = wanted && asks.length > 0;
  const boxId = useId();
  const asked = asks.reduce((sum, ask) => sum + askGroups(ask.turns).length, 0);
  const ask = () => actions.onAsk({ chapterId, blockId: anchor, quote: "" });

  function toggle() {
    if (shown) return setOpen(key, false);
    setOpen(key, true);
    if (asks.length === 0) ask();
  }

  return (
    <section className="chapter-ask" data-chapter-ask={chapterId}>
      <h3 className="chapter-ask-title">
        <button type="button" className="quiet-button" aria-expanded={shown} aria-controls={boxId} onClick={toggle}>
          <MessagesSquare size={18} aria-hidden />
          <span className="chapter-ask-name">Ask about this chapter</span>
          {asked > 0 && <span className="chapter-ask-count">{asked} asked</span>}
          <ChevronDown className="chapter-ask-chevron" size={16} aria-hidden />
        </button>
      </h3>
      <div id={boxId} className="chapter-ask-box" hidden={!shown}>
        {/* One list for drafts and kept asks, keyed by the id they share: a draft's card is not made again when its first
            answer is kept. In the text at every width: a question about the chapter has no line to stand beside. */}
        {asks.map((note) => (
          <AskCard key={note.id} note={note} bookId={bookId} inline pages={actions.pages} models={actions.models} here={here} chapterTitle={actions.titleOf} onTurns={actions.onTurns}
            onSave={actions.onSave} onRemove={actions.onRemove} onOpenSource={actions.onOpenSource} onBusy={actions.onBusy} />
        ))}
        {asks.every((note) => note.turns.length > 0) && (
          <button type="button" className="quiet-button chapter-ask-new" onClick={ask}>
            <Plus size={16} aria-hidden /> New question
          </button>
        )}
      </div>
    </section>
  );
}
