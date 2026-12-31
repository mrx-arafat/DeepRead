import { ArrowLeft, BookMinus, UserPlus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Link } from "wouter";
import type { SharingOverview } from "../../shared/types.ts";
import { api } from "../api.ts";
import { Avatar } from "../profiles/Avatar.tsx";
import { useSession } from "../profiles/session.tsx";
import { UndoToast } from "../reader/UndoToast.tsx";
import { Cover } from "./Cover.tsx";
import { readShelf } from "./shelfCache.ts";
import { ShareDialog } from "./ShareDialog.tsx";

type Given = SharingOverview["given"][number];
type Person = Given["with"][number]["profile"];
/** A share the reader has just stopped, kept while one press can still bring it back: the book as it was, and where the row and the person stood. */
export type Stopped = { book: Given; at: number; person: Person; personAt: number };

const keyOf = ({ book, person }: Pick<Stopped, "book" | "person">): string => `${book.bookId}/${person.id}`;
const sharedIn = (given: Given[], { book, person }: Pick<Stopped, "book" | "person">): boolean =>
  given.some((each) => each.bookId === book.bookId && each.with.some(({ profile }) => profile.id === person.id));

/** The books as they are once this share has ended: the page shows it before it has been asked for again. */
function without(given: Given[], { book, person }: Stopped): Given[] {
  return given.flatMap((each) => {
    if (each.bookId !== book.bookId) return [each];
    const rest = each.with.filter(({ profile }) => profile.id !== person.id);
    return rest.length > 0 ? [{ ...each, with: rest }] : [];
  });
}

/**
 * The books the reader shares, with every share just stopped still standing in its place, struck out. Nothing moves
 * under the pointer while Undo is there, so a second press lands on no other cross, and a book whose last person went
 * keeps its row.
 */
export function withStopped(given: Given[], stopped: Stopped[]): Array<{ book: Given; people: Array<{ profile: Person; stopped: boolean }> }> {
  const rows = given.map((book) => ({ book, people: book.with.map(({ profile }) => ({ profile, stopped: false })) }));
  // In the order they were stopped: each stood among the ones struck out before it.
  for (const { book, at, person, personAt } of stopped) {
    let row = rows.find((each) => each.book.bookId === book.bookId);
    if (!row) rows.splice(Math.min(at, rows.length), 0, (row = { book, people: [] }));
    // Shared again by another way in the meantime: the person stands there as they are.
    if (!row.people.some(({ profile }) => profile.id === person.id)) row.people.splice(Math.min(personAt, row.people.length), 0, { profile: person, stopped: true });
  }
  return rows;
}

/** "Ravi", "Ravi and Mina", "3 people": short enough for the toast on a narrow phone. */
function whom(stopped: Stopped[]): string {
  const people = [...new Map(stopped.map(({ person }) => [person.id, person.name])).values()];
  return people.length <= 2 ? people.join(" and ") : `${people.length} people`;
}

const sinceText = (iso: string): string =>
  new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/**
 * /sharing: the books the reader shares and with whom, with a way to stop each, and the books others share with them,
 * with a way to take each off their shelf. Sharing itself starts from a book's menu on the shelf, or "Share with more" here.
 * The cross beside a person is one small press, so it can be undone: the book leaves their shelf at once, the person
 * stays on the page struck out, and for a few seconds Undo shares it again with everyone struck out, as it was.
 */
export function SharingPage({ onShelfChanged }: {
  /** The shelf no longer holds the books shared with this reader: it has to be asked for again. */
  onShelfChanged: () => void;
}) {
  const { info } = useSession();
  const readerId = info?.mode === "profiles" ? (info.session?.profile.id ?? null) : null;
  const [overview, setOverview] = useState<SharingOverview | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<string | null>(null);
  const [sharing, setSharing] = useState<Given | null>(null);
  const [stopped, setStopped] = useState<Stopped[]>([]);
  /** The shares Undo is bringing back: the toast has gone, and they stay struck out until they are there again. */
  const [returning, setReturning] = useState<Stopped[]>([]);
  /** The work under way. The next waits for it, so Undo pressed while the page is still being asked for again is not lost. */
  const busy = useRef<Promise<unknown>>(Promise.resolve());
  /** The last cross was pressed from the keyboard: Undo takes the focus the cross leaves. */
  const [byKeyboard, setByKeyboard] = useState(false);
  /** The share that has just come back: the focus returns to its cross. */
  const [restored, setRestored] = useState<string | null>(null);
  const crosses = useRef(new Map<string, HTMLButtonElement>());
  // The same function each time, so that drawing the page again does not start the toast's time over.
  const [forget] = useState(() => () => setStopped([]));

  /** The shelf is beside this page and is not asked for on the way back to it, so what is news here is news there. */
  function take(found: SharingOverview) {
    setOverview(found);
    // Shared again in the meantime, by "Share with more" or by an Undo that got part of the way: nothing left to undo there.
    setStopped((before) => before.filter((share) => !sharedIn(found.given, share)));
    const shelf = readerId === null ? null : readShelf(readerId).books?.flatMap((book) => (book.sharedBy ? [book.id] : []));
    if (shelf && (shelf.length !== found.received.length || found.received.some(({ bookId }) => !shelf.includes(bookId)))) onShelfChanged();
  }

  useEffect(() => {
    let current = true;
    setLoadError(null);
    api
      .sharing()
      .then((found) => current && take(found))
      .catch((err: Error) => current && setLoadError(err.message));
    return () => {
      current = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (restored === null) return;
    crosses.current.get(restored)?.focus();
    setRestored(null);
  }, [restored]);

  /** Whether the work was done. It may be done and the page still be old, when only asking for the page again failed. */
  function act(key: string, work: () => Promise<void>, failure: string): Promise<boolean> {
    const run = busy.current.then(async () => {
      setPending(key);
      setError(null);
      let done = false;
      try {
        await work();
        done = true;
        take(await api.sharing());
      } catch (err) {
        setError(err instanceof Error ? err.message : failure);
      } finally {
        setPending(null);
      }
      return done;
    });
    busy.current = run;
    return run;
  }

  function stop(share: Stopped, fromKeyboard: boolean) {
    const work = async () => {
      await api.unshareBook(share.book.bookId, share.person.id);
      // Before the page is asked for again: the person is struck out, and Undo is there, the moment the share has ended.
      setOverview((before) => before && { ...before, given: without(before.given, share) });
      setStopped((before) => [...before, share]);
      setByKeyboard(fromKeyboard);
    };
    void act(keyOf(share), work, `Could not stop sharing it with ${share.person.name}. Please try again.`);
  }

  async function undo() {
    const shares = stopped;
    // The toast goes at once, as everywhere; the people stay struck out until they are back.
    setStopped([]);
    setReturning(shares);
    const work = async () => {
      for (const { book, person } of shares) await api.shareBook(book.bookId, person.id);
    };
    const done = await act("undo", work, "Could not share it again. Please try again.");
    setReturning([]);
    if (done) {
      const last = shares[shares.length - 1];
      if (last) setRestored(keyOf(last));
    } else {
      // Some may be shared again and some not: the page is asked for as it is, and Undo comes back for the rest.
      setStopped((now) => [...shares, ...now]);
      setAttempt((n) => n + 1);
    }
  }

  const shown = withStopped(overview?.given ?? [], [...returning, ...stopped]);

  if (readerId === null) {
    return (
      <div className="admin admin-narrow">
        <h1>Sharing</h1>
        <p className="admin-note">
          You can share books once each reader has a profile. Whoever set up DeepRead can turn profiles on.{" "}
          <a href="https://github.com/mrx-arafat/DeepRead#turn-profiles-on" target="_blank" rel="noreferrer">
            How to turn them on
          </a>
        </p>
        <Link href="/" className="admin-back">
          Back to your books
        </Link>
      </div>
    );
  }

  return (
    <div className="admin sharing">
      <header className="admin-head">
        <div className="admin-title">
          <Link href="/" className="admin-home" aria-label="Back to your books" title="Back to your books">
            <ArrowLeft size={20} aria-hidden />
          </Link>
          <h1>Sharing</h1>
        </div>
      </header>
      <p className="sharing-intro">Sharing is caring. Whoever you share a book with reads it with their own notes and place, and you can stop at any time.</p>

      {loadError && (
        <div className="library-retry">
          <p className="inline-error" role="alert">
            {loadError}
          </p>
          <button type="button" className="quiet-button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {error && (
        <p className="inline-error admin-error" role="alert">
          {error}
        </p>
      )}
      {overview === null && !loadError && <p className="admin-quiet">Loading...</p>}

      {overview && (
        <>
          <section className="sharing-section" aria-labelledby="sharing-given">
            <h2 id="sharing-given" className="sharing-heading">
              Books you share
            </h2>
            {shown.length === 0 ? (
              <p className="admin-quiet">You are not sharing any books. Share one from the ... menu under its cover in your library.</p>
            ) : (
              <ul className="sharing-list">
                {shown.map(({ book, people }, at) => (
                  <li key={book.bookId} className="sharing-row">
                    <span className="sharing-cover">
                      <Cover book={{ id: book.bookId, title: book.title, author: book.author, hasCover: book.hasCover, coverAt: book.coverAt }} />
                    </span>
                    <div className="sharing-body">
                      <h3 className="sharing-title">{book.title}</h3>
                      <ul className="sharing-people" aria-label="Shared with">
                        {people.map(({ profile, stopped: gone }, personAt) => {
                          const share = { book, at, person: profile, personAt };
                          const key = keyOf(share);
                          // The toast says who it stopped with: this only keeps the place, for the eye and the pointer.
                          if (gone) {
                            return (
                              <li key={profile.id} className="sharing-chip sharing-chip-stopped" aria-hidden="true">
                                <Avatar profile={profile} size={24} />
                                <span>{profile.name}</span>
                              </li>
                            );
                          }
                          return (
                            <li key={profile.id} className="sharing-chip">
                              <Avatar profile={profile} size={24} />
                              <span>{profile.name}</span>
                              <button
                                ref={(cross) => {
                                  if (cross) crosses.current.set(key, cross);
                                  else crosses.current.delete(key);
                                }}
                                type="button"
                                className="sharing-stop"
                                aria-label={`Stop sharing ${book.title} with ${profile.name}`}
                                title={`Stop sharing with ${profile.name}`}
                                disabled={pending !== null}
                                // A press of the keyboard has no pointer behind it.
                                onClick={(event) => stop(share, event.detail === 0)}
                              >
                                <X size={16} aria-hidden />
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                      <button type="button" className="quiet-button" disabled={pending !== null} onClick={() => setSharing(book)}>
                        <UserPlus size={16} aria-hidden /> Share with more
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="sharing-section" aria-labelledby="sharing-received">
            <h2 id="sharing-received" className="sharing-heading">
              Shared with you
            </h2>
            {overview.received.length === 0 ? (
              <p className="admin-quiet">Nobody has shared a book with you yet.</p>
            ) : (
              <ul className="sharing-list">
                {overview.received.map((book) => (
                  <li key={book.bookId} className="sharing-row">
                    <Link href={`/book/${book.bookId}`} className="sharing-cover" aria-label={`Read ${book.title}`}>
                      <Cover book={{ id: book.bookId, title: book.title, author: book.author, hasCover: book.hasCover, coverAt: book.coverAt }} />
                    </Link>
                    <div className="sharing-body">
                      <h3 className="sharing-title">{book.title}</h3>
                      <p className="sharing-from">
                        <Avatar profile={book.from} size={24} />
                        <span>
                          {book.from.name} shared it on {sinceText(book.sharedAt)}
                        </span>
                      </p>
                      <button
                        type="button"
                        className="quiet-button"
                        disabled={pending !== null}
                        onClick={() =>
                          void act(book.bookId, () => api.deleteBook(book.bookId), "Could not remove it from your library. Please try again.")
                        }
                      >
                        <BookMinus size={16} aria-hidden /> {pending === book.bookId ? "Removing..." : "Remove from library"}
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      <div role="status" className="sharing-undo">
        {stopped.length > 0 && (
          // A new one each time a share stops, so its time starts over.
          <UndoToast key={stopped.map(keyOf).join()} message={`Stopped sharing with ${whom(stopped)}`} autoFocus={byKeyboard} onUndo={() => void undo()} onTimeout={forget} />
        )}
      </div>

      {sharing && (
        <ShareDialog
          book={{ id: sharing.bookId, title: sharing.title }}
          readerId={readerId}
          onClose={() => {
            setSharing(null);
            setAttempt((n) => n + 1);
          }}
        />
      )}
    </div>
  );
}
