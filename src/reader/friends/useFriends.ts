import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../../api.ts";
import { useSession } from "../../profiles/session.tsx";
import { createFriendsSync, NO_FRIENDS, type Choice, type FriendsState, type FriendsSync } from "./friendsSync.ts";

/** How long a choice may take before it counts as one nobody answered for. */
const ANSWER_MS = 15_000;

export type Friends = FriendsState & {
  /** The device has a network, as far as it knows. */
  online: boolean;
  choose: (friendId: string, choice: Choice) => void;
  refresh: () => void;
};

/** Who shares the open book with this reader, and the highlights they show. `bookId` is null until the book is on the page. */
export function useFriends(bookId: string | null): Friends {
  const { info } = useSession();
  // Between readers only: without profiles there is nobody else, and the admin reading as someone is not that reader.
  const reader = info?.mode === "profiles" && info.session && !info.session.impersonatedBy ? info.session.profile.id : null;
  const key = bookId !== null && reader !== null ? `${reader}:${bookId}` : null;
  const [kept, setKept] = useState<{ key: string | null; state: FriendsState }>({ key: null, state: NO_FRIENDS });
  const [online, setOnline] = useState(() => navigator.onLine !== false);
  const sync = useRef<FriendsSync | null>(null);

  useEffect(() => {
    if (bookId === null || reader === null) return;
    let latest = NO_FRIENDS;
    const opened = createFriendsSync({
      load: () => api.getFriends(bookId, reader),
      choose(friendId, choice) {
        const waiting = new AbortController();
        const timer = setTimeout(() => waiting.abort(), ANSWER_MS);
        return api.chooseFriend(bookId, friendId, choice, reader, waiting.signal).finally(() => clearTimeout(timer));
      },
      inView: () => document.visibilityState === "visible",
      onChange(state) {
        latest = state;
        setKept({ key, state });
      },
    });
    sync.current = opened;
    const connection = () => {
      setOnline(navigator.onLine !== false);
      if (navigator.onLine !== false) opened.refresh();
    };
    const back = () => {
      if (document.visibilityState === "visible" && (latest.friends.length > 0 || latest.lost)) opened.refresh();
    };
    window.addEventListener("online", connection);
    window.addEventListener("offline", connection);
    window.addEventListener("focus", back);
    document.addEventListener("visibilitychange", back);
    return () => {
      opened.close();
      sync.current = null;
      window.removeEventListener("online", connection);
      window.removeEventListener("offline", connection);
      window.removeEventListener("focus", back);
      document.removeEventListener("visibilitychange", back);
    };
  }, [bookId, reader, key]);

  const choose = useCallback((friendId: string, choice: Choice) => sync.current?.choose(friendId, choice), []);
  const refresh = useCallback(() => sync.current?.refresh(), []);
  const state = kept.key === key ? kept.state : NO_FRIENDS;
  return useMemo(() => ({ ...state, online, choose, refresh }), [state, online, choose, refresh]);
}
