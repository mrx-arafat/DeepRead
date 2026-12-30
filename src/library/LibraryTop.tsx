import { Blend, BookA, FileUp, LibraryBig, Plus } from "lucide-react";
import { useRef } from "react";
import type { ReactElement, ReactNode, Ref } from "react";
import { Link } from "wouter";
import { LANGUAGES } from "../../shared/types.ts";
import type { Session } from "../../shared/types.ts";
import { Mark } from "../Mark.tsx";
import { usePrefs } from "../prefs.ts";
import { ProfileMenu } from "../profiles/ProfileMenu.tsx";
import { AppearanceMenu } from "./appearance-menu.tsx";
import { CONNECTIONS_PATH, WORDS_PATH } from "./KeptHead.tsx";
import { LibrarySearch } from "./LibrarySearch.tsx";

type AddProps = {
  /** The library has no books at all: the way to add the first one is the page itself. */
  empty: boolean;
  /** Books stand on the shelf, so there is a sidebar beside this bar. */
  shelf: boolean;
  /** A book is on its way, and the next one waits for it. */
  adding: boolean;
  /** A file is being dragged over the page. */
  dragging: boolean;
  /** An empty shelf has room for the arriving book in its own box; a full one shows it under this bar. */
  arriving: ReactNode;
  addButton: Ref<HTMLButtonElement>;
  onFiles: (files: File[]) => void;
  onCollections: () => void;
  /** How many words are kept and passages connected; null before they are known. */
  words: number | null;
  connections: number | null;
};

type Props = AddProps & {
  /** The shelf itself is open, not a page beside it. */
  home: boolean;
  /** The list has not come yet: what a first visit would turn into the welcome is held back. */
  waiting: boolean;
  /** Who is reading, with profiles on. */
  session: Session | null;
  query: string;
  onQuery: (query: string) => void;
  /** How many books answer the search. */
  found: number;
};

/** Over every page of the library: search, adding a book, the appearance and the profile. It stays as the page under it changes. */
export function LibraryTop({ home, waiting, session, query, onQuery, found, ...add }: Props): ReactElement {
  const { lang } = usePrefs();
  const { empty, shelf } = add;
  const name = (
    <>
      <Mark size={44} /> DeepRead
    </>
  );
  // Held back until the list has loaded: a first visit turns this into the welcome below, and showing the add button first would make it jump.
  return (
    <div className="library-top" data-empty={(home && empty) || undefined} data-profiles={session ? true : undefined} data-waiting={waiting || undefined}>
      {shelf ? (
        <LibrarySearch query={query} onQuery={onQuery} count={found} />
      ) : (
        <header className="library-head">{home ? <h1>{name}</h1> : <Link href="/" className="library-name">{name}</Link>}</header>
      )}
      {home && empty && (
        <div className="library-intro">
          <p>Read a book in English. Tap any word, select any passage, and get it explained right there.</p>
          <p>Meanings in {LANGUAGES[lang]} and simple English. Read a PDF or a DRM-free, reflowable EPUB.</p>
        </div>
      )}
      {(home || shelf) && <AddBooks {...add} />}
      <AppearanceMenu />
      {session && <ProfileMenu session={session} />}
    </div>
  );
}

function AddBooks({ empty, shelf, adding, dragging, arriving, addButton, onFiles, onCollections, words, connections }: AddProps): ReactElement {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="drop" data-dragging={dragging || undefined}>
      <input
        ref={input}
        type="file"
        multiple
        accept="application/pdf,.pdf,application/epub+zip,.epub"
        className="visually-hidden"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          // Copied out first: clearing the input empties its list.
          onFiles(Array.from(event.target.files ?? []));
          event.target.value = "";
        }}
      />
      {empty && (
        <span className="drop-mark">
          <Mark size={152} />
        </span>
      )}
      <div className="drop-body">
        {empty && !adding && !arriving && (
          <>
            <p className="library-empty">No books yet. Add a PDF or EPUB to start reading.</p>
            <p className="library-empty-more">
              Each book gets a cover here, and the one you read last waits under Continue reading, so you can pick up where you stopped.
            </p>
          </>
        )}
        {arriving || (
          <div className="drop-actions">
            {/* aria-disabled, not disabled: the button keeps keyboard focus while the book it started is on its way. */}
            <button
              ref={addButton}
              type="button"
              className="button"
              title="Add a PDF or EPUB book"
              aria-disabled={adding || undefined}
              onClick={() => {
                if (!adding) input.current?.click();
              }}
            >
              {shelf ? <Plus size={18} aria-hidden /> : <FileUp size={18} aria-hidden />} Add a book
            </button>
            <button type="button" className="quiet-button classics-button" onClick={onCollections}>
              <LibraryBig size={18} aria-hidden /> Collections
            </button>
            {/* With no book left there is no sidebar, and what the reader kept still needs a way in. */}
            {empty && Boolean(words) && (
              <Link href={WORDS_PATH} className="quiet-button">
                <BookA size={18} aria-hidden /> My words
              </Link>
            )}
            {empty && Boolean(connections) && (
              <Link href={CONNECTIONS_PATH} className="quiet-button">
                <Blend size={18} aria-hidden /> My connections
              </Link>
            )}
            <span className="drop-hint">
              {dragging ? "Drop PDF or EPUB files to add them" : empty ? "or drop PDF or EPUB files here" : "or drop PDF or EPUB files anywhere"}
            </span>
          </div>
        )}
      </div>
    </div>
  );
}
