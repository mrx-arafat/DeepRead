import { PDF_LEARNED, PDF_READING } from "../../server/parser/pdf-reading.ts";
import { shortTitle } from "./bookText.ts";
import "./fix-notice.css";
import type { FixRun } from "./fixText.ts";

type Props = {
  /** How many old PDFs it offers to fix, while no run has begun. */
  count: number;
  run: FixRun | null;
  onFix: () => void;
  onLater: () => void;
  onStop: () => void;
  onClose: () => void;
};

const named = (title: string): string => `“${shortTitle(title)}”`;
const list = new Intl.ListFormat("en-GB");

/** One line for each reason, with the names of the books it holds for. */
function leftLines(left: FixRun["left"]): string[] {
  return [...new Set(left.map(({ why }) => why))].map((why) => {
    const names = left.filter((book) => book.why === why).map(({ title }) => named(title));
    return `Left as ${names.length === 1 ? "it was" : "they were"}: ${list.format(names)}. ${why}`;
  });
}

function Said({ count, run }: Pick<Props, "count" | "run">) {
  if (!run) {
    return (
      <>
        <p><strong>{count} of your PDFs were added before DeepRead learned to {PDF_LEARNED[PDF_READING]}.</strong></p>
        <p className="fix-notice-more">
          Fixing reads each PDF again, one after another. Your place and notes stay. It takes a minute or two for each book. Changed
          paragraphs are translated again when you open them.
        </p>
      </>
    );
  }
  const { books, at, stopping, fixed, left, unread, rest } = run;
  if (at !== null) {
    return (
      <>
        <p><strong>Fixing the text of your PDFs: {at + 1} of {books.length}</strong></p>
        <p className="fix-notice-more">
          Now: {named(books[at]?.title ?? "")}. {stopping ? "DeepRead stops after this book." : "You can go on reading your other books meanwhile."}
        </p>
      </>
    );
  }
  return (
    <>
      <p>
        {fixed.length > 0 ? (
          <><strong>{fixed.length} of your PDFs {fixed.length === 1 ? "is" : "are"} fixed.</strong> Your place and notes are where you left them.</>
        ) : (
          <strong>{left.length > 0 || rest ? "No PDF was fixed." : "Nothing was left to fix."}</strong>
        )}
      </p>
      {[...leftLines(left), ...unread, ...(rest ? [`${rest.why}, so ${rest.ids.length} more ${rest.ids.length === 1 ? "is" : "are"} still to do.`] : [])].map((line) => (
        <p key={line} className="fix-notice-more">{line}</p>
      ))}
    </>
  );
}

/** Above the books: the PDFs DeepRead could read better now, all fixed with one press, how far that is, and what came of it. */
export function FixNotice({ count, run, onFix, onLater, onStop, onClose }: Props) {
  const running = run !== null && run.at !== null;
  const stopping = running && run.stopping;
  return (
    <div className="fix-notice">
      <div role="status">
        <Said count={count} run={run} />
      </div>
      {run && run.at !== null && (
        <div className="fix-notice-bar" role="progressbar" aria-label="Books done" aria-valuemin={0} aria-valuemax={run.books.length} aria-valuenow={run.at}>
          <i style={{ width: `${(run.at / run.books.length) * 100}%` }} />
        </div>
      )}
      <div className="fix-notice-actions">
        {/* One button through all three, so the focus stays on it. The second press of a double one is not a Stop. */}
        <button
          type="button"
          className={run ? "quiet-button" : "button"}
          aria-disabled={stopping || undefined}
          onClick={(event) => {
            if (!run) onFix();
            else if (!running) onClose();
            else if (!stopping && event.detail < 2) onStop();
          }}
        >
          {!run ? "Fix their text" : !running ? "Close" : stopping ? "Stopping after this book" : "Stop after this book"}
        </button>
        {!run && <button type="button" className="quiet-button" onClick={onLater}>Not now</button>}
      </div>
    </div>
  );
}
