// My connections: the reader's own thoughts, one under the other, each with the two passages it came from.
import { Blend, BookOpen, ChevronDown, Pencil, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { useLocation } from "wouter";
import type { BookSummary, ConnectedPassage, Connection } from "../../shared/types.ts";
import { UndoToast } from "../reader/UndoToast.tsx";
import { KeptStatus } from "../words/KeptStatus.tsx";
import { bookGone, openConnected, OpenPassage, PassageSource, useWriting, WhyEditor } from "./ConnectionParts.tsx";
import { dismissConnections, heldSaid, loadConnections, useKeptConnections } from "./connectionsStore.ts";
import { useConnectionChanges } from "./useConnectionChanges.ts";
import "./connections.css";

type Props = {
  reader: string;
  /** The shelf, to tell a book that has gone from one not heard of yet (null). */
  books: BookSummary[] | null;
  /** The book the reader would go on with, if any. */
  reading: Pick<BookSummary, "id"> | null;
};

type ThoughtProps = {
  connection: Connection;
  books: BookSummary[] | null;
  open: boolean;
  /** Said of one changed while DeepRead could not take it. */
  held: string;
  onToggle: () => void;
  onOpen: (passage: ConnectedPassage) => void;
  onRewrite: (connection: Connection, why: string) => Promise<boolean>;
  onRemove: (connection: Connection, byKeyboard: boolean) => void;
};

const thoughtId = (id: string): string => `thought-${id}`;

/** The two books of a connection, or the one they are both from. */
const booksOf = ({ ends }: Connection): string => [...new Set(ends.map(({ bookTitle }) => bookTitle))].join(" and ");

function Thought({ connection, books, open, held, onToggle, onOpen, onRewrite, onRemove }: ThoughtProps): ReactElement {
  const { writing: started, start, stop, opener } = useWriting();
  const { why, ends } = connection;
  const writing = open && started;
  return (
    <li className="thought" id={thoughtId(connection.id)}>
      {writing ? (
        <WhyEditor
          why={why ?? ""}
          onSave={async (next) => {
            const saved = await onRewrite(connection, next);
            if (saved) stop();
            return saved;
          }}
          onCancel={stop}
        />
      ) : (
        <h2>
          <button type="button" className="thought-say" aria-expanded={open} data-unwritten={why === undefined || undefined} onClick={onToggle}>
            <strong>{why ?? "No thought written yet"}</strong>
            <ChevronDown size={20} aria-hidden />
            {!open && (
              <span className="thought-from">
                {ends.map((passage, at) => (
                  <span key={at}>
                    <PassageSource passage={passage} />
                    <span className="thought-line">{passage.quote}</span>
                  </span>
                ))}
              </span>
            )}
          </button>
        </h2>
      )}
      {held && !writing && <p className="thought-held">{held}</p>}
      {open && (
        <div className="thought-two">
          {ends.map((passage, at) => (
            <figure key={at}>
              <figcaption>
                <PassageSource passage={passage} />
              </figcaption>
              <blockquote>{passage.quote}</blockquote>
              <OpenPassage passage={passage} gone={bookGone(books, passage.bookId)} onOpen={onOpen} />
            </figure>
          ))}
          {!writing && (
            <div className="thought-foot">
              <button ref={opener} type="button" className="quiet-button" onClick={start}>
                <Pencil size={18} aria-hidden /> {why === undefined ? "Write my thought" : "Edit my thought"}
              </button>
              <button type="button" className="quiet-button" onClick={(event) => onRemove(connection, event.detail === 0)}>
                <Trash2 size={18} aria-hidden /> Remove
              </button>
            </div>
          )}
        </div>
      )}
    </li>
  );
}

export function ConnectionsView({ reader, books, reading }: Props): ReactElement {
  const kept = useKeptConnections(reader);
  const { list, error } = kept;
  const changes = useConnectionChanges(reader);
  const [, navigate] = useLocation();
  // The newest first; one put back with Undo stands where it stood.
  const shown = useMemo(() => [...(list ?? [])].sort((a, b) => b.madeAt.localeCompare(a.madeAt)), [list]);
  const [open, setOpen] = useState<string | null>(null);
  const { removed } = changes;

  /** From the keyboard, on to the thought that is back: the button that was pressed is gone. */
  function undo(): void {
    const back = document.activeElement?.closest(".toast") ? removed : null;
    changes.undo();
    if (back) requestAnimationFrame(() => document.getElementById(thoughtId(back.connection.id))?.querySelector("button")?.focus());
  }

  return (
    <div className="connections">
      <header className="connections-head">
        <h1>My connections</h1>
        {shown.length > 0 && error === null && (
          <p>
            {shown.length} {shown.length === 1 ? "connection" : "connections"}
          </p>
        )}
      </header>

      {changes.failed && (
        <p className="inline-error" role="alert">
          {changes.failed}
        </p>
      )}

      <KeptStatus
        kept={kept}
        onRetry={() => void loadConnections(reader)}
        onDismiss={(id) => dismissConnections(reader, id)}
        about={(change) => {
          const connection = change.kind === "put" ? change.connection : list?.find(({ id }) => id === change.id);
          return { title: connection ? booksOf(connection) : "A connection you removed", text: change.kind === "put" ? change.connection.why : undefined };
        }}
      />

      {list === null ? (
        error ? (
          <div className="connections-state">
            <p className="inline-error" role="alert">
              {error}
            </p>
            <button type="button" className="quiet-button" onClick={() => void loadConnections(reader)}>
              Try again
            </button>
          </div>
        ) : (
          <p className="connections-state" role="status">
            Loading...
          </p>
        )
      ) : shown.length === 0 ? (
        <div className="connections-zero">
          <Blend size={52} strokeWidth={1.4} aria-hidden />
          <h2>Two lines, one thought</h2>
          <p>When a line reminds you of another one, even in a different book, connect them and write why.</p>
          <p>Select a line while you read, tap More, then Connect.</p>
          {reading && (
            <button type="button" className="button" onClick={() => navigate(`/book/${reading.id}`)}>
              <BookOpen size={18} aria-hidden /> Continue reading
            </button>
          )}
        </div>
      ) : (
        <ul className="thoughts">
          {shown.map((connection) => (
            <Thought
              key={connection.id}
              connection={connection}
              books={books}
              open={open === connection.id}
              held={heldSaid(kept, connection.id)}
              onToggle={() => setOpen((now) => (now === connection.id ? null : connection.id))}
              onOpen={(passage) => openConnected(passage, "Back to connections", navigate)}
              onRewrite={changes.rewrite}
              onRemove={changes.remove}
            />
          ))}
        </ul>
      )}

      <div role="status">
        {removed && <UndoToast key={removed.connection.id} message={heldSaid(kept, removed.connection.id, "Connection removed.")} autoFocus={removed.byKeyboard} onUndo={undo} onTimeout={changes.forgetRemoved} />}
      </div>
    </div>
  );
}
