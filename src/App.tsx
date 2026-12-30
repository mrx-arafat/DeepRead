import { lazy, Suspense, useState } from "react";
import { Redirect, Route, Switch } from "wouter";
import { api, NOT_REACHABLE } from "./api.ts";
import { useFavicon } from "./favicon.ts";
import { loadedReader, loadReader } from "./loadReader.ts";
import { usePrefs } from "./prefs.ts";
import { ADMIN_PATH, framePage } from "./library/framePage.ts";
import { ShortcutsSheet } from "./ShortcutsSheet.tsx";
import { ownBookId } from "./reader/passageLink.ts";
import { LibraryPage } from "./LibraryPage.tsx";
import { ProfilesPage } from "./profiles/ProfilesPage.tsx";
import { useSession } from "./profiles/session.tsx";
import { Startup } from "./profiles/Startup.tsx";

// The library is the page most visits start on: its list is asked for now, beside the session question, not after it.
// A visit that starts on a book asks for the reader's code instead, beside the same question.
if (typeof location !== "undefined") {
  if (location.pathname.startsWith("/book/")) loadReader().catch(() => {});
  // Whoever opens /admin may have to sign in there first, and the list is then another reader's.
  else if (framePage(location.pathname).page !== "admin") api.prefetchBooks();
}

// Only for the admin to sign in, so readers never download it: it is fetched the first time /admin is opened.
const AdminPage = lazy(() => import("./admin/AdminPage.tsx").then((module) => ({ default: module.AdminPage })));

export function App() {
  const { info, error, retry, choosing } = useSession();
  useFavicon(usePrefs().theme);
  return (
    <Switch>
      {/* Whoever is not the admin is asked for the passkey, signed in or not. The admin's own page is in the library's frame. */}
      {!(info?.mode === "profiles" && info.session?.admin) && (
        <Route path={ADMIN_PATH}>
          <Suspense fallback={null}>
            <AdminPage />
          </Suspense>
        </Route>
      )}
      <Route>
        {info === null ? (
          <Startup error={error} onRetry={retry} />
        ) : info.mode === "profiles" && (info.session === null || choosing) ? (
          <ProfilesPage />
        ) : (
          // A different reader (signing in, or the admin reading as someone) starts the shelf over, so none of the last reader's books stay on screen.
          <Shelf key={info.mode === "profiles" && info.session ? info.session.profile.id : "single"} />
        )}
      </Route>
    </Switch>
  );
}

function Shelf() {
  return (
    <>
      <ShortcutsSheet />
      <Switch>
        {/* One reader per book: its notes, chapters and position all belong to that book. */}
        <Route path="/book/:bookId/:chapterId?">
          {(params) => <BookRoute bookId={params.bookId} chapterId={params.chapterId ?? null} />}
        </Route>
        {/* One route for the shelf and every page in its frame (framePage.ts), so going between them leaves the shelf as it is. */}
        <Route>
          <LibraryPage />
        </Route>
      </Switch>
    </>
  );
}

/** A copied link names a shared book by its owner; the owner opens it as their own. */
function BookRoute({ bookId, chapterId }: { bookId: string; chapterId: string | null }) {
  const { info } = useSession();
  const own = ownBookId(bookId, info?.mode === "profiles" ? (info.session?.profile.id ?? null) : null);
  if (own) return <Redirect to={`/book/${own}${chapterId ? `/${chapterId}` : ""}${location.hash}`} replace />;
  return <Reader key={bookId} bookId={bookId} chapterId={chapterId} />;
}

/** Its code could not be fetched (DeepRead stopped, or was updated since this page loaded): loading the page again fixes both. */
function ReaderUnreachable() {
  return <Startup error={NOT_REACHABLE} onRetry={() => location.reload()} />;
}

/**
 * The reader page, drawn at once when its code is already in, as it nearly always is (the library asks for it once the
 * shelf is up). Otherwise it waits for the code, kept as it began for this book, so the page is never swapped under the
 * reader once it has drawn.
 */
function Reader({ bookId, chapterId }: { bookId: string; chapterId: string | null }) {
  const [Page] = useState(
    () => loadedReader() ?? lazy(() => loadReader().then((page) => ({ default: page }), () => ({ default: ReaderUnreachable }))),
  );
  return (
    <Suspense fallback={<Startup error={null} onRetry={() => {}} />}>
      <Page bookId={bookId} chapterId={chapterId} />
    </Suspense>
  );
}
