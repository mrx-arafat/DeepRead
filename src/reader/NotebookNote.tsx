import { ArrowLeft, Blend, Bookmark, Highlighter, Lightbulb, MapPin, MessagesSquare, Pencil, PencilLine, Trash2, Undo2 } from "lucide-react";
import { useId, type ReactNode } from "react";
import type { AskSource, Note, ReflectionNote } from "../../shared/types.ts";
import { connectedWith, LinkedPassages } from "../connections/ConnectionParts.tsx";
import type { NotebookConnections } from "../connections/useReaderConnections.tsx";
import { AskAnswer } from "./ask/AskAnswer.tsx";
import { AskSlip } from "./ask/AskSlip.tsx";
import { marksIn } from "./ask/askText.ts";
import { entryKind, entryLabel, entryNoun, type EntryKind } from "./notebookEntries.ts";
import { RichText } from "./RichText.tsx";

const ICONS: Record<EntryKind, typeof Highlighter> = { highlight: Highlighter, answer: Lightbulb, reflection: PencilLine, bookmark: Bookmark };

/** The entry's kind as a small icon and its name, as the list and the open note both show it. */
export function EntryTag({ note }: { note: Note }) {
  const kind = entryKind(note);
  const Icon = note.mode === "ask" ? MessagesSquare : ICONS[kind];
  return (
    <span className="notebook-tag" data-kind={kind}>
      {note.mode === "highlight" ? <span className="notebook-swatch" data-color={note.color} aria-hidden /> : <Icon size={14} aria-hidden />}
      {entryLabel(note)}
    </span>
  );
}

type Props = {
  note: Note;
  chapterTitle: string;
  /** Back to the list, where the list and the note do not fit side by side. */
  onBack: () => void;
  onOpenSource: () => void;
  /** Opens a line of the book a saved answer stands on: from its mark in the answer, or from its slip under it. */
  onOpenLine?: (source: AskSource) => void;
  /** A chapter's name, for a line from another chapter than the entry's. */
  titleOf?: (chapterId: string) => string | undefined;
  onEdit: (note: ReflectionNote) => void;
  onRemove: () => void;
  /** What the passage is connected with. */
  connections?: NotebookConnections;
  /** Connects the passage with another. */
  onConnect?: () => void;
  /** Why the passage could not be opened, shown with the actions. */
  error?: ReactNode;
};

const noLine = () => {};
const noTitle = () => undefined;

/**
 * One Notebook entry in full: the passage, then the reader's words, the saved answer, or every question of a saved ask
 * with its answer as in the margin and, under it, each line of the book the answer stands on, on its slip.
 */
export function NotebookNote({ note, chapterTitle, onBack, onOpenSource, onOpenLine = noLine, titleOf = noTitle, onEdit, onRemove, connections, onConnect, error }: Props) {
  const titleId = useId();
  const noun = entryNoun(note);
  const links = connections?.linksOf(note) ?? [];
  const unlinked = connections?.removedOf(note) ?? null;
  return (
    <article className="notebook-note" aria-labelledby={titleId}>
      <button type="button" className="link-button notebook-note__back" onClick={onBack}>
        <ArrowLeft size={16} aria-hidden /> All notes
      </button>
      <header className="notebook-note__head">
        <h3 id={titleId}><EntryTag note={note} /></h3>
        <p>{chapterTitle}</p>
      </header>
      {/* A question or a thought about a chapter as a whole has no passage to show. */}
      {note.quote && <blockquote className="notebook-note__quote" data-color={note.mode === "highlight" ? note.color : undefined}>{note.quote}</blockquote>}
      {note.mode === "ask" ? (
        <div className="notebook-note__words notebook-note__asks">
          {note.turns.map((turn, at) => {
            // Only the lines of the book whose mark stands in the answer, as their marks come.
            const lines = marksIn(turn.answer, turn.sources.length);
            const openMark = (n: number) => {
              const source = turn.sources[n - 1];
              if (source) onOpenLine(source);
            };
            return (
              <section className="ask-turn" key={at} data-again={turn.again}>
                {/* Another model's answer stands under the question it shares. */}
                {!turn.again && <h4 className="ask-question" dir="auto">{turn.question}</h4>}
                {turn.by && <p className="ask-by">{turn.by.name}</p>}
                <AskAnswer turn={turn} onPick={openMark} />
                {lines.length > 0 && (
                  <ol role="list" className="notebook-note__lines" aria-label="Lines from the book">
                    {lines.map((n) => {
                      const source = turn.sources[n - 1]!;
                      return (
                        <li key={n}>
                          <AskSlip source={source} chapter={source.chapterId === note.chapterId ? undefined : titleOf(source.chapterId)} onOpen={onOpenLine} />
                        </li>
                      );
                    })}
                  </ol>
                )}
              </section>
            );
          })}
        </div>
      ) : note.mode === "reflection" ? (
        <div className="notebook-note__words notebook-note__reflection">
          {note.text.split(/\n{2,}/).map((part, index) => <p key={index}>{part}</p>)}
        </div>
      ) : note.mode !== "highlight" && note.mode !== "bookmark" && note.savedAnswer ? (
        <div className="notebook-note__words"><RichText text={note.savedAnswer} /></div>
      ) : null}
      {connections && (links.length > 0 || unlinked) && (
        <section className="notebook-note__connected">
          {links.length > 0 && <h4><Blend size={18} aria-hidden /> {connectedWith(links.length)}</h4>}
          {links.length > 0 && <LinkedPassages links={links} {...connections.parts} held={connections.held} />}
          {/* Here, where it was taken off, and for as long as it can be put back: over the list it pushed every row down. */}
          {unlinked && <p className="notebook-note__unlinked" role="status">{unlinked} <button type="button" className="link-button" onClick={connections.undo}><Undo2 size={16} aria-hidden /> Undo</button></p>}
        </section>
      )}
      {error}
      <div className="notebook-note__actions">
        <button type="button" className="quiet-button" onClick={onOpenSource}><MapPin size={17} aria-hidden /> Open passage</button>
        {/* A question or a thought about a chapter as a whole has no passage to connect. */}
        {onConnect && note.quote && <button type="button" className="quiet-button" onClick={onConnect}><Blend size={17} aria-hidden /> Connect</button>}
        {note.mode === "reflection" && <button type="button" className="quiet-button" onClick={() => onEdit(note)}><Pencil size={17} aria-hidden /> Edit</button>}
        <button type="button" className="icon-button" aria-label={`Remove ${noun}`} title={`Remove ${noun}`} onClick={onRemove}><Trash2 size={18} aria-hidden /></button>
      </div>
    </article>
  );
}
