import type { Friend } from "../../../shared/types.ts";
import { ApiFailure, unreachable } from "../../api.ts";

/** The choices a reader has for one friend: to show them their own highlights, and to look at theirs. */
export type Choice = { showing: boolean } | { looking: boolean };

export type FriendsState = {
  /** The people this book is shared with, or the one who shares it. Empty until DeepRead has said, and in a book of one's own. */
  friends: Friend[];
  /** DeepRead gave no answer the last time it was asked. */
  lost: boolean;
  /** A choice is on its way. */
  changing: boolean;
  /** A choice went out and no answer came: it may be kept or not, so the switches say neither until DeepRead does. */
  unsure: boolean;
  /** Why the last choice was refused. */
  error: string | null;
};

export const NO_FRIENDS: FriendsState = { friends: [], lost: false, changing: false, unsure: false, error: null };

/** How often an open page asks whether a friend still shows their highlights, and how soon after a choice nobody answered for. */
const ASK_MS = 30_000;
const UNSURE_ASK_MS = 5_000;
/** How long marks stay on the page after the last answer: a friend may have taken their yes back since. */
const KEEP_MS = 60_000;

type Options = {
  load: () => Promise<Friend[]>;
  choose: (friendId: string, choice: Choice) => Promise<Friend>;
  /** Whether the page is in view: out of it, nothing is asked until `refresh` says it is back. */
  inView: () => boolean;
  onChange: (state: FriendsState) => void;
};

export type FriendsSync = {
  /** Asks again now: the page came back into view, the network came back, or the reader opened the choices. */
  refresh(): void;
  choose(friendId: string, choice: Choice): void;
  close(): void;
};

/**
 * Friends' highlights of one book, for as long as its page is open. They are in this memory alone and never kept on the
 * device, and they go when a friend takes their yes back, when DeepRead refuses them, and when it has not answered for
 * a minute. A switch shows what DeepRead said, never what was asked of it.
 */
export function createFriendsSync({ load, choose, inView, onChange }: Options): FriendsSync {
  let state = NO_FRIENDS;
  let closed = false;
  // Counts what was asked. Only the answer to the latest question is used: an older one may be from before a choice.
  let turn = 0;
  let next: ReturnType<typeof setTimeout> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  let answeredAt = 0;

  function set(change: Partial<FriendsState>): void {
    if (closed) return;
    const next = { ...state, ...change };
    // The same answer as before, as nearly every one is, draws nothing again.
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    onChange(state);
  }

  const withoutMarks = (of: (friend: Friend) => boolean = () => true): Friend[] =>
    state.friends.map((friend) => (friend.marks.length > 0 && of(friend) ? { ...friend, marks: [] } : friend));

  function answered(friends: Friend[], change: Partial<FriendsState> = {}): void {
    clearTimeout(expiry);
    answeredAt = Date.now();
    if (!closed) expiry = setTimeout(() => set({ friends: withoutMarks() }), KEEP_MS);
    set({ friends, lost: false, unsure: false, ...change });
  }

  function askLater(): void {
    clearTimeout(next);
    if (closed || state.changing) return;
    const waiting = state.lost && state.friends.length > 0;
    if (!state.unsure && !waiting && !state.friends.some((friend) => friend.looking)) return;
    next = setTimeout(() => inView() && refresh(), state.unsure ? UNSURE_ASK_MS : ASK_MS);
  }

  function refresh(): void {
    if (closed || state.changing) return;
    // A timer stands still while the device sleeps, so the clock is asked as well.
    if (Date.now() - answeredAt >= KEEP_MS) set({ friends: withoutMarks() });
    const mine = ++turn;
    load().then(
      (friends) => {
        if (mine === turn) answered(friends);
      },
      (error: unknown) => {
        if (mine !== turn) return;
        // No answer says nothing about the friends. A refusal does: the share has ended, or someone else is signed in.
        set(error instanceof ApiFailure && !unreachable(error) ? { ...NO_FRIENDS } : { lost: true });
      },
    ).finally(() => {
      if (mine === turn) askLater();
    });
    // Asked again in its time even if this one is never answered.
    askLater();
  }

  refresh();
  return {
    refresh,
    choose(friendId, choice) {
      if (closed || state.changing) return;
      const mine = ++turn;
      clearTimeout(next);
      const stopped = "looking" in choice && !choice.looking;
      set({ changing: true, error: null, ...(stopped ? { friends: withoutMarks((friend) => friend.profile.id === friendId) } : {}) });
      choose(friendId, choice).then(
        (friend) => {
          if (mine === turn) answered(state.friends.map((each) => (each.profile.id === friendId ? friend : each)), { changing: false });
        },
        (error: unknown) => {
          if (mine !== turn) return;
          const refused = error instanceof ApiFailure && !unreachable(error);
          set(refused ? { changing: false, error: error.message } : { changing: false, unsure: true, lost: true });
          refresh();
        },
      ).finally(() => {
        if (mine === turn) askLater();
      });
    },
    close() {
      closed = true;
      clearTimeout(next);
      clearTimeout(expiry);
    },
  };
}
