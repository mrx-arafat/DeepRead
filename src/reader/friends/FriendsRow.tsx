import { ChevronRight, UsersRound } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { FriendsDialog } from "./FriendsDialog.tsx";
import type { Friends } from "./useFriends.ts";
import "./friends.css";

type Props = {
  friends: Friends;
  /** How many highlights the reader has in this book. */
  mine: number;
  /** Shows the reader their own highlights, before they let anyone see them. */
  onSeeMine: () => void;
};

/** "Mina", "Mina and Tara", "Mina and 2 others". */
export function namesOf(names: readonly string[]): string {
  const [first = "", second] = names;
  if (second === undefined) return first;
  return names.length === 2 ? `${first} and ${second}` : `${first} and ${names.length - 1} others`;
}

/** In the Notebook of a book that is shared: who sees the reader's highlights in it, and the way to choose. Nothing in any other book. */
export function FriendsRow({ friends, mine, onSeeMine }: Props) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const { refresh } = friends;
  // The book may have been shared since the page was opened.
  useEffect(() => refresh(), [refresh]);
  if (friends.friends.length === 0) return null;

  const seers = friends.friends.filter((friend) => friend.showing).map((friend) => friend.profile.name);
  function close(): void {
    setOpen(false);
    button.current?.focus({ preventScroll: true });
  }
  return (
    <>
      <button ref={button} type="button" className="friends-row" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <UsersRound size={18} aria-hidden />
        <span className="friends-row-words">
          <span>Friends&rsquo; highlights</span>
          <span className="share-state">{friends.unsure ? "Who sees yours is not known yet" : seers.length > 0 ? `${namesOf(seers)} can see yours` : "Nobody sees yours"}</span>
        </span>
        <ChevronRight size={18} aria-hidden />
      </button>
      {open && <FriendsDialog friends={friends} mine={mine} onClose={close} onSeeMine={() => (setOpen(false), onSeeMine())} />}
    </>
  );
}
