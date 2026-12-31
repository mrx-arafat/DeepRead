import { Check, CloudOff, LoaderCircle, RotateCw, Trash2, TriangleAlert } from "lucide-react";
import type { ReactElement } from "react";
import type { NoteSyncState } from "./noteSync.ts";

interface NoteSyncStatusProps {
  state: NoteSyncState;
  /** One line of the page's own top bar: the notebook says the rest, and has the buttons. */
  quiet?: boolean;
  onRetry: () => void;
  onDiscard: () => void;
}

const KEPT_HERE = "Kept in this browser until DeepRead can save. Other devices do not have these changes yet.";

/** Shows where changes are safe and offers recovery when DeepRead has not saved them. */
export function NoteSyncStatus({ state, quiet = false, onRetry, onDiscard }: NoteSyncStatusProps): ReactElement {
  const { phase, pending, durable, reason } = state;
  const Icon = phase === "saved" ? Check : phase === "saving" ? LoaderCircle : phase === "offline" ? CloudOff : TriangleAlert;
  const label = phase === "saved" ? "Notes saved" : phase === "saving" ? "Notes saving" : phase === "rejected" ? "Some note changes could not be saved" :
    phase === "storage-unavailable" ? "Unsaved notes have no backup" : reason === "sign-in" ? "Waiting until you are signed in again" : "Waiting for connection";
  const recovery = pending > 0 && phase !== "saving" && phase !== "saved";
  if (quiet) {
    const all = recovery ? `${label}. ${KEPT_HERE}` : label;
    return (
      <div className={phase === "offline" ? "note-sync note-sync--waiting" : "note-sync"} role="status" aria-live="polite" aria-atomic="true" aria-label={all} title={all}>
        <span className="note-sync__summary"><Icon size={14} aria-hidden="true" /><span className="note-sync__label">{label}</span></span>
      </div>
    );
  }

  return (
    <div className={`note-sync note-sync--${phase}`} role="status" aria-live="polite" aria-atomic="true" aria-label={label} title={label}>
      <span className="note-sync__summary"><Icon size={14} aria-hidden="true" /><span className="note-sync__label">{label}</span></span>
      {recovery && <span className="note-sync__detail">{durable ? KEPT_HERE : "Keep this page open. Closing it may lose unsaved changes."}</span>}
      {phase === "storage-unavailable" && pending === 0 && <span className="note-sync__detail">This browser would not let DeepRead keep a copy. Notes that already waited here were not touched.</span>}
      {(recovery || phase === "storage-unavailable" || phase === "offline") && <button type="button" className="note-sync__retry" onClick={onRetry} title="Try to save again"><RotateCw size={14} aria-hidden="true" />Try again</button>}
      {phase === "rejected" && <button type="button" className="note-sync__discard" onClick={onDiscard} title="Discard only the changes that could not be saved"><Trash2 size={14} aria-hidden="true" />Discard these changes</button>}
    </div>
  );
}
