import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { Session, SessionInfo } from "../../shared/types.ts";
import { api, SIGNED_OUT_EVENT } from "../api.ts";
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
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [choosing, setChoosing] = useState(false);

  useEffect(() => {
    let current = true;
    setError(null);
    api
      .session()
      .then((answer) => {
        if (!current) return;
        // Said here as well as below: the pages this brings up ask for their reader's things before the effect runs,
        // and offline the kept copy is only handed to the reader it was kept for.
        setReader(readerKey(answer));
        setInfo(answer);
      })
      .catch((err: Error) => current && setError(err.message));
    return () => {
      current = false;
    };
  }, [attempt]);

  // Started offline with the last sign-in: ask again once there is a network, as it may have ended meanwhile.
  useEffect(() => {
    const online = () => void api.session().then(setInfo, () => {});
    window.addEventListener("online", online);
    return () => window.removeEventListener("online", online);
  }, []);

  // The books a reader opens file their place on that reader's cached shelf, so it must know who is reading.
  useEffect(() => setReader(readerKey(info)), [info]);

  // Any request that finds the session gone (30 days passed, the code was changed, the profile removed) lands here.
  useEffect(() => {
    const signedOut = () => {
      forgetShelves();
      forgetWords();
      forgetConnections();
      setChoosing(false);
      setInfo((now) => (now?.mode === "profiles" ? { mode: "profiles", session: null } : now));
    };
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
  }, []);

  const setSession = useCallback((session: Session | null) => {
    setChoosing(false);
    setInfo({ mode: "profiles", session });
  }, []);
  const startChoosing = useCallback(() => setChoosing(true), []);
  const stopChoosing = useCallback(() => setChoosing(false), []);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const signOut = useCallback(async () => {
    await api.signOut();
    forgetShelves();
    forgetWords();
    forgetConnections();
    setSession(null);
  }, [setSession]);

  const state = useMemo(
    () => ({ info, error, retry, setSession, choosing, startChoosing, stopChoosing, signOut }),
    [info, error, retry, setSession, choosing, startChoosing, stopChoosing, signOut],
  );
  return <SessionContext value={state}>{children}</SessionContext>;
}

export function useSession(): SessionState {
  const state = useContext(SessionContext);
  if (!state) throw new Error("useSession is used outside SessionProvider");
  return state;
}
