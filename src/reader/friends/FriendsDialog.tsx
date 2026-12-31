import { useId, useLayoutEffect, useRef } from "react";
import type { Friend } from "../../../shared/types.ts";
import { Avatar } from "../../profiles/Avatar.tsx";
import type { Friends } from "./useFriends.ts";

type Props = { friends: Friends; mine: number; onClose: () => void; onSeeMine: () => void };

/** Why nothing can be chosen now, or null when it can. */
function blockedBy({ online, unsure, lost }: Friends): string | null {
  if (unsure) return "DeepRead did not answer, so it is not known whether your last choice was saved. This page shows it as soon as DeepRead answers.";
  if (!online) return "You are offline. You can choose again when you are connected.";
  return lost ? "DeepRead is not reachable. You can choose again when it answers." : null;
}

/** What the friend's own choice and this reader's come to, in a few words. */
function seen({ profile: { name }, looking, shown, marks }: Friend, lost: boolean): string {
  if (!shown) return `${name} is not showing you any`;
  if (!looking) return `${name} lets you see them`;
  if (marks.length > 0) return "Dashes under the words";
  return lost ? "Hidden until DeepRead answers" : `${name} has none here yet`;
}

/**
 * Each person this book is shared with, or the one who shares it, with two choices: whether they see this reader's
 * highlights, and whether this reader sees theirs. Both start off, and a switch turns only when DeepRead has said so.
 */
export function FriendsDialog({ friends, mine, onClose, onSeeMine }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const blocked = blockedBy(friends);

  useLayoutEffect(() => {
    const box = dialog.current;
    box?.showModal();
    return () => {
      if (box?.open) box.close();
    };
  }, []);

  function choice(label: string, state: string, on: boolean, choose: () => void, key: string) {
    return (
      <div className="friend-choice">
        <span className="share-who">
          <span id={`${id}-${key}`}>{label}</span>
          <span id={`${id}-${key}-state`} className="share-state">{state}</span>
        </span>
        <button
          type="button"
          role="switch"
          className="switch"
          aria-checked={on}
          aria-labelledby={`${id}-${key}`}
          aria-describedby={`${id}-${key}-state`}
          // Not `disabled`: focus stays on the switch while the choice is on its way.
          aria-disabled={blocked !== null || friends.changing}
          onClick={() => {
            if (blocked === null && !friends.changing) choose();
          }}
        >
          <span className="switch-track" aria-hidden />
        </button>
      </div>
    );
  }

  return (
    <dialog
      ref={dialog}
      className="shelf-dialog friends-dialog"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-intro`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
    >
      <h2 id={`${id}-title`}>Friends&rsquo; highlights</h2>
      <div id={`${id}-intro`} className="share-intro friends-intro">
        <p>
          {mine === 0 ? "You have no highlights in this book yet. Someone you let in sees the ones you add, with your name."
            : `You have ${mine === 1 ? "1 highlight" : `${mine} highlights`} in this book. Someone you let in sees ${mine === 1 ? "it" : "them"} and any you add later, with your name.`}{" "}
          They never see your notes, colours, bookmarks, questions, words or place.
        </p>
        <p>Turn it off whenever you like: your highlights leave their page within a minute. What they have already read, they have read.</p>
      </div>
      {mine > 0 && <button type="button" className="link-button friends-mine" onClick={onSeeMine}>See my highlights first</button>}

      <ul className="friends-list">
        {friends.friends.map((friend) => {
          const { id: friendId, name } = friend.profile;
          return (
            <li key={friendId}>
              <h3><Avatar profile={friend.profile} size={28} /> <span>{name}</span></h3>
              {choice(`Let ${name} see my highlights`, friends.unsure ? "Not known yet" : friend.showing ? `${name} can see them` : `${name} cannot see them`, friend.showing,
                () => friends.choose(friendId, { showing: !friend.showing }), `${friendId}-showing`)}
              {choice(`Show ${name}\u2019s highlights in the text`, friends.unsure ? "Not known yet" : seen(friend, friends.lost), friend.looking,
                () => friends.choose(friendId, { looking: !friend.looking }), `${friendId}-looking`)}
            </li>
          );
        })}
      </ul>

      <p className="friends-blocked" role="status">{blocked}</p>
      {friends.error && <p className="inline-error" role="alert">{friends.error}</p>}
      <div className="shelf-edit-actions">
        <button type="button" className="button" onClick={onClose}>Done</button>
      </div>
    </dialog>
  );
}
