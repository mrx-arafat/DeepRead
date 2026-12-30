// Your reading: how long the reader read this week and in the last twelve, from what their own devices counted. It says
// what it does not know, praises nothing, and is quiet about a week without reading.
import { ArrowLeft } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { CSSProperties, ReactElement } from "react";
import { Link } from "wouter";
import { useSession } from "../../profiles/session.tsx";
import { localDay, PAGE_WORDS, spentInWords, weeksInRow, weeksOf } from "./summary.ts";
import type { Week } from "./summary.ts";
import { useReading } from "./useReading.ts";
import "./reading.css";

const WEEKS = 12;

type Row = { key: string; when: string; read: number; listened: number };

// Days are dates and not moments: read as UTC and written as UTC, they stay the date they are.
const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone: "UTC" });

const count = (many: number, one: string): string => `${many.toLocaleString()} ${one}${many === 1 ? "" : "s"}`;

/** To two figures: the words are counted by how far the reader got, not one by one. */
function about(words: number): number {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(words, 1))) - 1);
  return Math.round(words / step) * step;
}

/** A bar for each day or week, on one scale, with its time in words beside it. */
function Rows({ rows, label }: { rows: Row[]; label: string }): ReactElement {
  const most = Math.max(...rows.map(({ read, listened }) => read + listened), 1);
  const share = (seconds: number): CSSProperties => ({ "--share": seconds / most }) as CSSProperties;
  return (
    <ol className="reading-rows" aria-label={label}>
      {rows.map((row) => (
        <li key={row.key}>
          <span className="reading-when">{row.when}</span>
          <span className="reading-amount">{row.read + row.listened > 0 ? spentInWords(row) : "None"}</span>
          <span className="reading-bar" aria-hidden>
            {row.read > 0 && <span style={share(row.read)} />}
            {row.listened > 0 && <span data-listened style={share(row.listened)} />}
          </span>
        </li>
      ))}
    </ol>
  );
}

function ThisWeek({ week, inRow, since, today }: { week: Week; inRow: number; since: string; today: string }): ReactElement {
  const words = about(week.words);
  const days = week.days.filter(({ day }) => day >= since && day <= today);
  return (
    <section aria-labelledby="reading-week">
      <h2 id="reading-week">This week</h2>
      <p className="reading-figure">{week.read + week.listened > 0 ? spentInWords(week) : "Nothing yet"}</p>
      <p className="reading-facts">
        {week.daysRead > 0 && <span>{`Read on ${count(week.daysRead, "day")} this week.`}</span>}
        {inRow > 1 && <span>{`${inRow} weeks in a row.`}</span>}
        {words >= PAGE_WORDS && <span>{`About ${words.toLocaleString()} words, about ${count(Math.round(words / PAGE_WORDS), "page")} at ${PAGE_WORDS} words a page.`}</span>}
      </p>
      <Rows label="Each day this week" rows={days.map((day) => ({ ...day, key: day.day, when: day.day === today ? "Today" : weekday.format(dateOf(day.day)) }))} />
    </section>
  );
}

export function ReadingView({ reader, watched }: { reader: string; /** The admin is reading as this reader. */ watched: boolean }): ReactElement {
  return (
    <div className="admin reading-page">
      <header className="admin-head">
        <div className="admin-title">
          <Link href="/" className="admin-home" aria-label="Back to the library" title="Back to the library">
            <ArrowLeft size={20} aria-hidden />
          </Link>
          <h1>Your reading</h1>
        </div>
      </header>
      {watched ? <p className="sharing-intro">How much someone reads is for that reader alone. Nothing is counted while you read as them.</p> : <Own reader={reader} />}
    </div>
  );
}

function Own({ reader }: { reader: string }): ReactElement {
  const { on, days, error, retry, turn, clear } = useReading(reader);
  const profiles = useSession().info?.mode === "profiles";
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [said, setSaid] = useState("");
  const clearButton = useRef<HTMLButtonElement>(null);
  const switchButton = useRef<HTMLButtonElement>(null);
  const switchId = useId();

  if (on === null) {
    return error ? (
      <div className="library-retry">
        <p className="inline-error" role="alert">
          {error}
        </p>
        <button type="button" className="quiet-button" onClick={retry}>
          Try again
        </button>
      </div>
    ) : (
      <p className="admin-quiet" role="status">
        Loading...
      </p>
    );
  }

  const today = localDay();
  const since = days.reduce<string | null>((first, { day }) => (first === null || day < first ? day : first), null);
  const weeks = weeksOf(days, today, WEEKS);
  const counted = weeks.filter(({ days: of }) => since !== null && of.at(-1)!.day >= since);

  async function act(work: () => Promise<void>, done: string): Promise<boolean> {
    setBusy(true);
    setFailed(null);
    try {
      await work();
      setSaid(done);
      return true;
    } catch (reason) {
      setFailed(reason instanceof Error ? reason.message : "That could not be saved. Please try again.");
      return false;
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <p className="sharing-intro">
        {since === null ? (on ? "Nothing counted yet. Open a book and read for a minute, and it shows here." : "Your reading is not being counted.") : `Counted since ${longDate.format(dateOf(since))}.`}
        {since !== null && !on && " Counting is off now."}
      </p>

      {since !== null && (
        <>
          <ThisWeek week={weeks.at(-1)!} inRow={weeksInRow(days, today)} since={since} today={today} />
          {days.some(({ listened }) => listened > 0) && (
            <p className="reading-key" aria-hidden>
              <span>Read</span>
              <span data-listened>Listened</span>
            </p>
          )}
          {counted.length > 1 && (
            <section aria-labelledby="reading-weeks">
              <h2 id="reading-weeks">{counted.length === WEEKS ? `Last ${WEEKS} weeks` : "Week by week"}</h2>
              <Rows
                label="Each week, the newest first"
                rows={[...counted].reverse().map((week) => ({ ...week, key: week.start, when: `${shortDate.format(dateOf(week.start))} to ${shortDate.format(dateOf(week.days.at(-1)!.day))}` }))}
              />
            </section>
          )}
        </>
      )}

      <section aria-labelledby="reading-how">
        <h2 id="reading-how">How it is counted</h2>
        <ul className="reading-how">
          <li>Time counts while a book is open in front of you. When you stop scrolling, turning pages or tapping, it goes on for as long as the text on the screen takes a slow reader, 5 minutes at most.</li>
          <li>Listening counts while the voice reads, with the screen off too, and never as reading as well.</li>
          <li>Words are the ones you read on past, about. Jumps, and pages you have been through already in one sitting, are left out.</li>
          <li>One day of a minute or more makes a week. Days are kept for 400 days.</li>
          <li>Which book you read, and at what time of day, is not kept.</li>
        </ul>
      </section>

      <section aria-labelledby="reading-yours">
        <h2 id="reading-yours">{profiles ? "Yours alone" : "Who can see it"}</h2>
        <p className="reading-note">
          {profiles
            ? "DeepRead shows this to nobody else, and refuses it to an admin who reads as you. Whoever runs this DeepRead could still open the file it is kept in, or reset your code and sign in as you."
            : "This DeepRead has no profiles, so whoever can open it can open this page too."}
        </p>
        <div className="reading-switch">
          <label htmlFor={switchId}>Count my reading</label>
          <button
            ref={switchButton}
            id={switchId}
            type="button"
            role="switch"
            className="switch"
            aria-checked={on}
            aria-describedby={`${switchId}-hint`}
            disabled={busy}
            onClick={() => void act(() => turn(!on), on ? "Counting is off." : "Counting is on.")}
          >
            <span className="switch-track" aria-hidden />
          </button>
          <p id={`${switchId}-hint`}>On all your devices, each one as soon as it has a connection.</p>
        </div>
        {since !== null &&
          (asking ? (
            <div className="reading-clear" role="group" aria-labelledby="reading-clear">
              <p id="reading-clear">Clear everything counted so far, on all your devices? It cannot be brought back.</p>
              <button
                type="button"
                className="quiet-button reading-danger"
                disabled={busy}
                onClick={() =>
                  void act(clear, "Your reading is cleared.").then((done) => {
                    if (!done) return;
                    setAsking(false);
                    // Both buttons go, so the keyboard goes on from the switch above them.
                    requestAnimationFrame(() => switchButton.current?.focus());
                  })
                }
              >
                Clear it
              </button>
              <button
                type="button"
                className="quiet-button"
                autoFocus
                onClick={() => {
                  setAsking(false);
                  requestAnimationFrame(() => clearButton.current?.focus());
                }}
              >
                Keep it
              </button>
            </div>
          ) : (
            <button ref={clearButton} type="button" className="quiet-button" onClick={() => setAsking(true)}>
              Clear my reading
            </button>
          ))}
        {failed && (
          <p className="inline-error" role="alert">
            {failed}
          </p>
        )}
        <p className="visually-hidden" role="status">
          {said}
        </p>
      </section>
    </>
  );
}
