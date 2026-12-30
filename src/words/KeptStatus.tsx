// Over My words and My connections: what waits in this browser for DeepRead, said as it is for notes, and what could not
// be saved in the end.
import type { ReactElement } from "react";
import { KEEP_OPEN, type Kept } from "../keptList.ts";
import { NoteSyncStatus } from "../reader/NoteSyncStatus.tsx";
import "./kept-status.css";

type Props<C> = {
  kept: Pick<Kept<unknown, C>, "list" | "error" | "waiting" | "why" | "durable" | "unsent">;
  onRetry: () => void;
  onDismiss: (id: string) => void;
  /** What a change was about, and what the reader wrote in it, to copy. */
  about: (change: C) => { title: string; text?: string };
};

export function KeptStatus<C>({ kept: { list, error, waiting, why, durable, unsent }, onRetry, onDismiss, about }: Props<C>): ReactElement | null {
  if (waiting.size === 0 && unsent.length === 0) return null;
  return (
    <div className="kept-status">
      {waiting.size > 0 && why !== "later" && (
        <NoteSyncStatus state={{ phase: "offline", pending: waiting.size, durable, reason: why ?? "connection" }} onRetry={onRetry} onDiscard={() => {}} />
      )}
      {waiting.size > 0 && why === "later" && (
        <p role="status">
          {waiting.size === 1 ? "1 word is waiting for a translation." : `${waiting.size} words are waiting for a translation.`} DeepRead will ask again.{" "}
          {durable ? "Kept in this browser only until then." : KEEP_OPEN}
        </p>
      )}
      {/* With nothing of its own to show, the page says why instead. */}
      {list !== null && error !== null && <p>The rest cannot be shown until DeepRead is reachable.</p>}
      {unsent.length > 0 && (
        <ul role="list" aria-label="Not saved">
          {unsent.map(({ id, change, said }) => {
            const { title, text } = about(change);
            return (
              <li key={id}>
                <h2>{title}</h2>
                <p>{said}</p>
                {text && <blockquote>{text}</blockquote>}
                <button type="button" className="quiet-button" aria-label={`Dismiss: ${title}`} onClick={() => onDismiss(id)}>
                  Dismiss
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
