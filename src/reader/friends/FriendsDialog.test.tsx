import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Friend } from "../../../shared/types.ts";
import { FriendsDialog } from "./FriendsDialog.tsx";
import { FriendsRow } from "./FriendsRow.tsx";
import { NO_FRIENDS } from "./friendsSync.ts";
import type { Friends } from "./useFriends.ts";

const nothing = (): void => {};
const mina: Friend = {
  profile: { id: "mina", name: "Mina", avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null },
  showing: true, looking: false, shown: false, marks: [],
};
const friends = (over: Partial<Friends> = {}): Friends => ({ ...NO_FRIENDS, friends: [mina], online: true, choose: nothing, refresh: nothing, ...over });
const dialog = (over: Partial<Friends> = {}): string => renderToStaticMarkup(<FriendsDialog friends={friends(over)} mine={14} onClose={nothing} onSeeMine={nothing} />);
const row = (over: Partial<Friends> = {}): string => renderToStaticMarkup(<FriendsRow friends={friends(over)} mine={14} onSeeMine={nothing} />);
/** Whether each switch is on, and whether it can be turned. */
const switches = (html: string): string[] => [...html.matchAll(/<button[^>]*role="switch"[^>]*>/g)].map(([tag]) => `${/aria-checked="(\w+)"/.exec(tag)?.[1]} ${/aria-disabled="(\w+)"/.exec(tag)?.[1]}`);

describe("FriendsDialog", () => {
  it("should ask for the yes in words that name the friend, what they see and what they never see", () => {
    const html = dialog();
    expect(switches(html)).toEqual(["true false", "false false"]);
    for (const words of ["Let Mina see my highlights", "Mina can see them", "Mina is not showing you any", "You have 14 highlights in this book", "They never see your notes, colours, bookmarks, questions, words or place."]) expect(html).toContain(words);
    expect(row()).toContain("Mina can see yours");
    expect(row({ friends: [] })).toBe("");
  });

  it("should not let a choice be made, nor say how one stands, while DeepRead cannot answer for it", () => {
    for (const [over, reason] of [[{ online: false }, "You are offline."], [{ lost: true }, "DeepRead is not answering."], [{ lost: true, unsure: true }, "it is not known whether your last choice was saved"]] as const) {
      const html = dialog(over);
      expect(html).toContain(reason);
      expect(switches(html)).toEqual(["true true", "false true"]);
    }
    const unsure = dialog({ lost: true, unsure: true });
    expect(unsure).toContain("Not known yet");
    expect(unsure).not.toContain("Mina can see them");
    expect(row({ unsure: true })).not.toContain("can see yours");
  });
});
