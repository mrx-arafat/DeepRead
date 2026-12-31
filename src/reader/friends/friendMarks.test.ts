import { describe, expect, it } from "vitest";
import type { Chapter, Friend, FriendMark } from "../../../shared/types.ts";
import { marksThatFit, whoMarked } from "./friendMarks.ts";

const chapter = (text: string): Chapter => ({
  id: "c1", title: "One", startPage: 1, endPage: 1, blocks: [{ id: "b1", type: "paragraph", text, page: 1 }, { id: "b2", type: "paragraph", text: "Then he left.", page: 1 }],
}) as Chapter;
const human: FriendMark = { chapterId: "c1", blockId: "b1", start: 10, end: 15, text: "Human" };
const friend = (name: string, marks: FriendMark[]): Friend => ({
  profile: { id: name, name, avatar: { preset: "cat-rose", photo: null }, admin: false, badge: null }, showing: false, looking: true, shown: true, marks,
});

describe("friends' marks in the text", () => {
  it("should leave out a mark whose words are not where it says in the text on this page", () => {
    expect(marksThatFit([friend("Mina", [human])], [chapter("No Longer Human text.")])).toEqual([human]);
    expect(marksThatFit([friend("Mina", [human])], [chapter("No longer a Human text.")])).toEqual([]);
    expect(marksThatFit([friend("Mina", [{ ...human, blockId: "gone" }])], [chapter("No Longer Human text.")])).toEqual([]);
  });

  it("should name the friends who marked any of the selected words, and nobody who marked the words beside them", () => {
    const chapters = [chapter("No Longer Human text.")];
    const friends = [friend("Mina", [human]), friend("Tara", [{ ...human, start: 16, end: 21, text: "text." }])];
    const names = (quote: string, offset: number) => whoMarked(friends, chapters, { chapterId: "c1", blockId: "b1", quote, offset });
    expect(names("Longer Human", 3)).toEqual(["Mina"]);
    expect(names("Human text.\nThen", 10)).toEqual(["Mina", "Tara"]);
    expect(names("Longer ", 3)).toEqual([]);
  });
});
