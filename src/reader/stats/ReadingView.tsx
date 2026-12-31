// Your reading: how long the reader read this week and in the weeks before it, from what their own devices counted. It
// speaks of what was read and never of what was not: a day without reading is an empty place, no week is held against
// another, and nothing is praised.
import { ArrowLeft, ChevronLeft, ChevronRight } from "lucide-react";
import { useId, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, ReactElement } from "react";
import { Link } from "wouter";
import { useSession } from "../../profiles/session.tsx";
import { counted, hasTime, latestRead, localDay, nextRead, PAGE_WORDS, spentInWords, weeksOf } from "./summary.ts";
import type { Week } from "./summary.ts";
import { useReading } from "./useReading.ts";
import "./reading.css";

/** This week and the eleven before it. */
const WEEKS = 12;

/** A day or a week as an upright bar. */
type Bar = { key: string; /** Under the bar. */ name: string; /** Where its time is said. */ when: string; today?: boolean; read: number; listened: number };

// Days are dates and not moments: read as UTC and written as UTC, they stay the date they are.
const dateOf = (day: string): Date => new Date(`${day}T00:00:00Z`);
const shortDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short", timeZone: "UTC" });
const longDate = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const weekday = new Intl.DateTimeFormat(undefined, { weekday: "long", timeZone: "UTC" });
const shortWeekday = new Intl.DateTimeFormat(undefined, { weekday: "short", timeZone: "UTC" });
const fromTo = (week: Week): string => `${shortDate.format(dateOf(week.start))} to ${shortDate.format(dateOf(week.days[6]!.day))}`;

const count = (many: number, one: string): string => `${many.toLocaleString()} ${one}${many === 1 ? "" : "s"}`;

/** To two figures: the words are counted by how far the reader got, not one by one. */
function about(words: number): number {
  const step = 10 ** Math.max(0, Math.floor(Math.log10(Math.max(words, 1))) - 1);
  return Math.round(words / step) * step;
}

/**
 * Which bar's time is said: the one the mouse points at, else the chosen one. Until the reader chooses, that is the latest
 * with some time in it. Bars are known by their day, so a record that comes in again leaves the choice where it was.
 */
function useChosen(bars: Bar[]): { chosen: number; shown: number; choose: (at: number) => void; point: (at: number | null) => void } {
  const [picked, setPicked] = useState<string | null>(null);
  const [pointed, setPointed] = useState<string | null>(null);
  const at = (key: string | null): number => (key === null ? -1 : bars.findIndex((bar) => bar.key === key && hasTime(bar)));
  const chosen = at(picked) >= 0 ? at(picked) : latestRead(bars);
  return {
    chosen,
    shown: at(pointed) >= 0 ? at(pointed) : chosen,
    choose: (to) => setPicked(bars[to]?.key ?? null),
    point: (to) => setPointed(to === null ? null : bars[to]!.key),
  };
}

/** "45 min read" and "16 min listened", each with the colour it has in the bars: the figures are the key to them. */
function Parts(of: { read: number; listened: number }): ReactElement {
  const { read, listened } = counted(of);
  return (
    <>
      {read > 0 && <span>{spentInWords({ read, listened: 0 })}</span>}
      {listened > 0 && <span data-listened>{spentInWords({ read: 0, listened })}</span>}
    </>
  );
}

/** The time of one bar in words. The line keeps its place while no bar has any. */
function Readout({ bar, live = false }: { bar: Bar | undefined; /** Said aloud when it changes: it answers a button. */ live?: boolean }): ReactElement {
  return (
    <p className="reading-readout" aria-hidden={live ? undefined : true} aria-live={live ? "polite" : undefined}>
      {bar && (
        <>
          <strong>{bar.when}</strong> <Parts read={bar.read} listened={bar.listened} />
        </>
      )}
    </p>
  );
}

/** What was read stands on the line, what was listened to on top of it, as high as its share of the longest. Nothing for nothing. */
function Stack({ bar, most, at }: { bar: Bar; most: number; at: number }): ReactElement {
  return (
    <span className="reading-rise">
      {hasTime(bar) && (
        <span className="reading-stack" style={{ "--share": (bar.read + bar.listened) / most, "--at": at } as CSSProperties}>
          {bar.read > 0 && <span style={{ flexGrow: bar.read }} />}
          {bar.listened > 0 && <span data-listened style={{ flexGrow: bar.listened }} />}
        </span>
      )}
    </span>
  );
}

const mostOf = (bars: Bar[]): number => Math.max(...bars.map(({ read, listened }) => read + listened), 1);

function ThisWeek({ week, today, soon }: { week: Week; today: string; /** What will stand here, said while nothing does. */ soon: string }): ReactElement {
  const bars: Bar[] = week.days.map(({ day, read, listened }) => {
    const name = day === today ? "Today" : null;
    return { key: day, name: name ?? shortWeekday.format(dateOf(day)), when: name ?? weekday.format(dateOf(day)), today: day === today, ...counted({ read, listened }) };
  });
  const { chosen, shown, choose, point } = useChosen(bars);
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  const most = mostOf(bars);
  const pages = Math.round(about(week.words) / PAGE_WORDS);

  // One stop for the Tab key, and the arrows from day to day: only the days that were read are stops.
  function onKeyDown(event: KeyboardEvent): void {
    const to = { ArrowLeft: nextRead(bars, chosen, -1), ArrowRight: nextRead(bars, chosen, 1), Home: nextRead(bars, -1, 1), End: latestRead(bars) }[event.key];
    if (to === undefined || to < 0) return;
    event.preventDefault();
    buttons.current[to]?.focus();
  }

  return (
    <section className="reading-week" aria-labelledby="reading-week">
      <div className="reading-sum">
        <h2 id="reading-week">This week</h2>
        <p className="reading-range">{fromTo(week)}</p>
        {hasTime(week) ? (
          <p className="reading-time">
            <Parts read={week.read} listened={week.listened} />
          </p>
        ) : (
          <p className="reading-soon">{soon}</p>
        )}
        {hasTime(week) && pages >= 1 && (
          <p className="reading-pages">
            {`About ${count(pages, "page")}`} <span>{`at ${PAGE_WORDS} words a page`}</span>
          </p>
        )}
      </div>
      <div className="reading-chart">
        {chosen >= 0 && <Readout bar={bars[shown]} />}
        <div className="reading-bars" data-empty={chosen < 0 || undefined} role="group" aria-label="Each day this week" onKeyDown={onKeyDown}>
          {bars.map((bar, at) =>
            hasTime(bar) ? (
              <button
                key={bar.key}
                ref={(button) => void (buttons.current[at] = button)}
                type="button"
                className="reading-col"
                data-today={bar.today || undefined}
                tabIndex={at === chosen ? 0 : -1}
                aria-pressed={at === chosen}
                aria-label={`${bar.when}: ${spentInWords(bar)}`}
                onClick={() => choose(at)}
                onFocus={() => choose(at)}
                onPointerEnter={(event) => event.pointerType === "mouse" && point(at)}
                onPointerLeave={() => point(null)}
              >
                <Stack bar={bar} most={most} at={at} />
                <span className="reading-name">{bar.name}</span>
              </button>
            ) : (
              <span key={bar.key} className="reading-col" data-today={bar.today || undefined}>
                <Stack bar={bar} most={most} at={at} />
                <span className="reading-name">{bar.name}</span>
              </span>
            ),
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * The weeks before this one, folded shut: a look back for whoever wants one. The bars are for the eye and the finger, the two
 * buttons for the keyboard and a finger that wants more room, and the table says the same to a screen reader.
 */
function Earlier({ weeks }: { weeks: Week[] }): ReactElement {
  const bars: Bar[] = weeks.map((week) => ({ key: week.start, name: shortDate.format(dateOf(week.start)), when: fromTo(week), ...counted(week) }));
  const { chosen, shown, choose, point } = useChosen(bars);
  const most = mostOf(bars);
  const [before, after] = [nextRead(bars, chosen, -1), nextRead(bars, chosen, 1)];

  return (
    <details className="reading-fold">
      <summary>
        <ChevronRight size={18} aria-hidden /> Earlier weeks
      </summary>
      <div className="reading-step">
        <Readout bar={bars[shown]} live />
        {/* Not disabled at the ends: a disabled button drops the keyboard's place on the page. */}
        <button type="button" className="reading-to" aria-label="The week before" aria-disabled={before === chosen || undefined} onClick={() => choose(before)}>
          <ChevronLeft size={20} aria-hidden />
        </button>
        <button type="button" className="reading-to" aria-label="The week after" aria-disabled={after === chosen || undefined} onClick={() => choose(after)}>
          <ChevronRight size={20} aria-hidden />
        </button>
      </div>
      <div className="reading-bars" data-weeks aria-hidden style={{ "--bars": bars.length } as CSSProperties}>
        {bars.map((bar, at) => (
          <span
            key={bar.key}
            className="reading-col"
            data-read={hasTime(bar) || undefined}
            data-chosen={at === chosen || undefined}
            onClick={() => hasTime(bar) && choose(at)}
            onPointerEnter={(event) => event.pointerType === "mouse" && hasTime(bar) && point(at)}
            onPointerLeave={() => point(null)}
          >
            <Stack bar={bar} most={most} at={at} />
            <span className="reading-name">{bar.name}</span>
          </span>
        ))}
      </div>
      {/* In a box of its own: a table is as wide as what is in it, whatever width it is given, and would widen the page. */}
      <div className="visually-hidden">
        <table>
          <caption>Earlier weeks, the newest first</caption>
          <thead>
            <tr>
              <th scope="col">Week</th>
              <th scope="col">Time</th>
            </tr>
          </thead>
          <tbody>
            {[...bars]
              .reverse()
              .filter(hasTime)
              .map((bar) => (
                <tr key={bar.key}>
                  <th scope="row">{bar.when}</th>
                  <td>{spentInWords(bar)}</td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

export function ReadingView({ reader, watched }: { reader: string; /** The admin is reading as this reader. */ watched: boolean }): ReactElement {
  return (
    <div className="admin reading-page">
      <header className="admin-head">
        <div className="admin-title">
          <Link href="/" className="admin-home" aria-label="Back to your books" title="Back to your books">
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
  const week = weeks[weeks.length - 1]!;
  // Only the weeks since the first day counted: what was read before that is not guessed at.
  const earlier = weeks.slice(0, -1).filter((week) => since !== null && week.days[6]!.day >= since);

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
      {since !== null && (
        <p className="sharing-intro">
          {`Counted since ${longDate.format(dateOf(since))}.`}
          {/* An empty week says so itself, in the sentence that stands in it. */}
          {!on && hasTime(week) && " Counting is off now."}
        </p>
      )}
      {/* The week stands here whatever there is to show, and its two sentences are of one length, so the switch under it does not move as it is turned. */}
      <ThisWeek
        week={week}
        today={today}
        soon={on ? "Open a book and read for a minute, and your week takes shape here." : "Counting is off. Turn it on below, and your week takes shape here."}
      />
      {earlier.some(hasTime) && <Earlier weeks={earlier} />}

      <section className="reading-counting" aria-label="Counting">
        <div className="reading-own">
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
        </div>

        <div className="reading-kept">
          <h2>{profiles ? "Yours alone" : "Who can see it"}</h2>
          <p className="reading-note">
            {profiles
              ? "DeepRead shows this to nobody else, and refuses it to an admin who reads as you. Whoever runs this DeepRead could still open the file it is kept in, or reset your code and sign in as you."
              : "This DeepRead has no profiles, so whoever can open it can open this page too."}
          </p>
          <details className="reading-fold">
            <summary>
              <ChevronRight size={18} aria-hidden /> How it is counted
            </summary>
            <ul className="reading-how">
              <li>Time counts while a book is open in front of you. When you stop scrolling, turning pages or tapping, it goes on for as long as the text on the screen takes a slow reader, 5 minutes at most.</li>
              <li>Listening counts while the voice reads, with the screen off too, and never as reading as well.</li>
              <li>Words are the ones you read on past, about. Jumps, and pages you have been through already in one sitting, are left out.</li>
              <li>Days are kept for 400 days.</li>
              <li>Which book you read, and at what time of day, is not kept.</li>
            </ul>
          </details>
        </div>
      </section>
    </>
  );
}
