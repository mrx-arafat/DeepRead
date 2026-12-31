import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { useLocation } from "wouter";
import { navigate } from "wouter/use-browser-location";
import type { Session, SessionInfo } from "../../shared/types.ts";
import { api, READER_CHANGED_EVENT, SIGNED_OUT_EVENT } from "../api.ts";
import { COLLECTIONS_PATH } from "../library/collections/place.ts";
import { lateAnswer } from "../offline/weakLine.ts";
import { forgetShelves, readerKey, setReader } from "../library/shelfCache.ts";
import { forgetConnections } from "../connections/connectionsStore.ts";
import { forgetWords } from "../words/wordsStore.ts";

export type SessionState = {
  /** Null while DeepRead is first asked; then whether there are profiles, and who is signed in. */
  info: SessionInfo | null;
  /** Why the first question failed (DeepRead not reachable), with `retry` to ask again. */
  error: string | null;
  retry: () => void;
  /** The session after signing in, viewing as someone, or stopping (null: signed out). */
  setSession: (session: Session | null) => void;
  /** Whether a signed-in reader is looking at the profiles to pick someone else. Their own sign-in stands meanwhile. */
  choosing: boolean;
  /** Shows the profiles without ending the reader's session: picking themselves again needs no code. */
  startChoosing: () => void;
  /** Goes back to reading as the reader who is signed in. */
  stopChoosing: () => void;
  /** Signs out of this browser and shows the profiles. */
  signOut: () => Promise<void>;
  /** Why this page went over to another reader by itself, for them to read; null when it did not. */
  changedWhy: string | null;
  dismissChangedWhy: () => void;
  /** What to tell the reader of an open book while someone else is signed in; null when nobody else is. */
  bookNotice: string | null;
};

const SessionContext = createContext<SessionState | null>(null);

const KEPT_HERE = "Someone else is signed in now. Your place and notes are kept on this device until you are back.";

/** How long a tab that comes back into view, or a page that has already heard, waits before it asks again. */
const ASK_AGAIN_MS = 3000;

const nameOf = (info: SessionInfo): string | null => (info.mode === "profiles" ? (info.session?.profile.name ?? null) : null);
/** Who reads, with nobody signed in (null) told apart from a DeepRead without profiles. */
const readerOf = (info: SessionInfo): string | null => (info.mode === "profiles" && !info.session ? null : readerKey(info));

export interface SessionPage {
  /** What the page shows now. */
  info: () => SessionInfo | null;
  /** Whether a book is open or something is being written: both go with the page when its reader changes. */
  busy: () => boolean;
  /** The first answer, or news about the same reader. */
  update: (info: SessionInfo) => void;
  /** Someone else is signed in, or nobody. */
  change: (info: SessionInfo, reason: string | null) => void;
  /** Whether a busy page has another reader waiting. */
  waiting: (waiting: boolean) => void;
}

/**
 * Asks DeepRead who is signed in, as another tab may have changed it, and tells the page only when it is news. A page
 * that is busy hears of another reader once it is `left`.
 */
export function createSessionCheck(page: SessionPage) {
  let askedAt = -Infinity;
  let held: { from: SessionInfo; info: SessionInfo } | null = null;
  // The last refusal, until the page changes: another ask, on its way at the same time, can bring the news first.
  let refusal: string | null = null;

  function drop(): void {
    held = refusal = null;
    page.waiting(false);
  }

  function change(info: SessionInfo): void {
    const reason = refusal;
    drop();
    page.change(info, reason);
  }

  /** `reason`: the refusal that says someone else is here. */
  async function ask(reason: string | null = null): Promise<void> {
    refusal = reason ?? refusal;
    // Each save of an open book is refused while someone else is signed in, and the page has heard.
    if (held && Date.now() - askedAt < ASK_AGAIN_MS) return;
    askedAt = Date.now();
    const before = page.info();
    let answer: SessionInfo;
    try {
      answer = await api.session();
      // With no DeepRead to ask, that was the copy kept on this device, which every tab shares: it can name the reader
      // of another one. Nothing kept answers this, so it fails then.
      if (before && readerOf(before) !== readerOf(answer)) await api.profiles();
    } catch {
      return;
    }
    // This tab signed someone in or out meanwhile, and knows better.
    if (page.info() !== before) return;
    if (!before) return page.update(answer);
    if (readerOf(before) === readerOf(answer)) {
      drop();
      if (JSON.stringify(before) !== JSON.stringify(answer)) page.update(answer);
      return;
    }
    refusal = reason ?? refusal;
    if (!page.busy()) return change(answer);
    held = { from: before, info: answer };
    page.waiting(true);
  }

  return {
    ask,
    /**
     * The answer to the page's first question, come after the page had started with the copy kept on this device. It
     * changes nobody by itself: someone else, or nobody, is asked about again.
     */
    late(answer: SessionInfo): void {
      const now = page.info();
      if (!now || readerOf(now) !== readerOf(answer)) void ask();
      else if (JSON.stringify(now) !== JSON.stringify(answer)) page.update(answer);
    },
    /** The tab is in view again. */
    back(): void {
      if (held) page.waiting(true);
      if (Date.now() - askedAt >= ASK_AGAIN_MS) void ask();
    },
    /** The page went to another address, or what was being written is done with. */
    left(): void {
      if (!held || page.busy()) return;
      if (page.info() === held.from) change(held.info);
      else drop();
    },
  };
}

let holds = 0;
let released: (() => void) | null = null;
/** For a form: while it is on the page, a change of reader waits, and what is typed in it stays. */
export function useHoldReader(): void {
  useEffect(() => {
    holds += 1;
    return () => {
      holds -= 1;
      released?.();
    };
  }, []);
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choosing, setChoosing] = useState(false);
  const [changedWhy, setChangedWhy] = useState<string | null>(null);
  const [bookNotice, setBookNotice] = useState<string | null>(null);
  const [path] = useLocation();

  const shown = useRef(info);
  useLayoutEffect(() => {
    shown.current = info;
  }, [info]);
  const [check] = useState(() =>
    createSessionCheck({
      info: () => shown.current,
      // With nobody signed in the profiles are shown, at a book's address too.
      busy: () =>
        shown.current !== null && readerOf(shown.current) !== null &&
        (holds > 0 || location.pathname.startsWith("/book/") || document.querySelector("textarea") !== null),
      // Both say who it is at once: an answer that comes before the page is drawn again is not news twice.
      update: (answer) => {
        shown.current = answer;
        setReader(readerKey(answer));
        setInfo(answer);
      },
      change: (answer, reason) => {
        shown.current = answer;
        // What this tab filed under its reader since the change may be the other one's.
        forgetShelves();
        forgetWords();
        forgetConnections();
        const name = nameOf(answer);
        setChangedWhy(reason ?? (name && `This is ${name}'s library now: the profile was switched in another tab.`));
        setInfo(answer);
        // The Collections window would cover the library, and the reason with it.
        if (location.pathname === COLLECTIONS_PATH) navigate("/", { replace: true });
      },
      // Out of view the line would come and go unread: it is said as the tab comes back.
      waiting: (waiting) => setBookNotice((now) => (!waiting ? null : document.visibilityState === "visible" ? KEPT_HERE : now)),
    }),
  );

  useEffect(() => {
    let current = true;
    setError(null);
    api
      .startSession()
      .then((answer) => {
        if (!current) return;
        // Said here as well as below: the pages this brings up ask for their reader's things before the effect runs,
        // and offline the kept copy is only handed to the reader it was kept for.
        setReader(readerKey(answer));
        setInfo(answer);
        lateAnswer(answer)?.then((said) => current && check.late(said), () => {});
      })
      .catch((err: Error) => current && setError(err.message));
    return () => {
      current = false;
    };
  }, [attempt, check]);

  // Another tab may have signed someone else in while this one was out of view, or DeepRead out of reach (started offline
  // with the last sign-in, which may have ended), or since the shelf it shows was drawn, which a refusal tells.
  useEffect(() => {
    const online = () => void check.ask();
    const seen = () => {
      if (document.visibilityState === "visible") check.back();
    };
    const refused = (event: Event) => void check.ask((event as CustomEvent<{ message: string }>).detail.message);
    released = check.left;
    window.addEventListener("online", online);
    window.addEventListener(READER_CHANGED_EVENT, refused);
    document.addEventListener("visibilitychange", seen);
    return () => {
      released = null;
      window.removeEventListener("online", online);
      window.removeEventListener(READER_CHANGED_EVENT, refused);
      document.removeEventListener("visibilitychange", seen);
    };
  }, [check]);

  // A layout effect: the last reader's library is replaced before it is painted.
  useLayoutEffect(() => check.left(), [check, path]);

  // The books a reader opens file their place on that reader's cached shelf, so it must know who is reading. An effect: a
  // book that closes as its reader changes files its place first, under the reader who had it open.
  useEffect(() => setReader(readerKey(info)), [info]);

  // Any request that finds the session gone (30 days passed, the code was changed, the profile removed) lands here.
  useEffect(() => {
    const signedOut = () => {
      forgetShelves();
      forgetWords();
      forgetConnections();
      setChoosing(false);
      setChangedWhy(null);
      setInfo((now) => (now?.mode === "profiles" ? { mode: "profiles", session: null } : now));
    };
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
  }, []);

  const setSession = useCallback((session: Session | null) => {
    setChoosing(false);
    setChangedWhy(null);
    setInfo({ mode: "profiles", session });
  }, []);
  const startChoosing = useCallback(() => setChoosing(true), []);
  const stopChoosing = useCallback(() => setChoosing(false), []);
  const dismissChangedWhy = useCallback(() => setChangedWhy(null), []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const signOut = useCallback(async () => {
    await api.signOut();
    forgetShelves();
    forgetWords();
    forgetConnections();
    setSession(null);
  }, [setSession]);

  const state = useMemo(
    () => ({ info, error, retry, setSession, choosing, startChoosing, stopChoosing, signOut, changedWhy, dismissChangedWhy, bookNotice }),
    [info, error, retry, setSession, choosing, startChoosing, stopChoosing, signOut, changedWhy, dismissChangedWhy, bookNotice],
  );
  return <SessionContext value={state}>{children}</SessionContext>;
}

export function useSession(): SessionState {
  const state = useContext(SessionContext);
  if (!state) throw new Error("useSession is used outside SessionProvider");
  return state;
}
