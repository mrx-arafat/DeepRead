import { isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BookHits, FoundPlace } from "../../shared/search.ts";
import type { Chapter, ConnectedPassage } from "../../shared/types.ts";
import { api } from "../api.ts";
import { loadChapter } from "../reader/chapterCache.ts";
import { FoundRows, type FoundBooks } from "./FoundBooks.tsx";

const place = (blockId: string, excerpt: string, words: string): FoundPlace => ({ chapterId: "c1", blockId, offset: excerpt.indexOf(words), length: words.length, within: 0, excerpt, matchStart: excerpt.indexOf(words) });
const walden: BookHits = { id: "walden", title: "Walden", author: null, hasCover: false, count: 7, marks: [], first: [place("w1", "I love to be alone.", "alone"), place("w2", "Never less alone than when alone.", "alone")] };
const found = (over: Partial<FoundBooks>): FoundBooks => ({ query: "alone", books: [], unread: 0, searching: false, failed: null, more: {}, retry: () => {}, showMore: () => {}, ...over });
const line: ConnectedPassage = { bookId: "prophet", bookTitle: "The Prophet", chapterId: "c1", chapterTitle: "On Talking", blockId: "p1", offset: 0, quote: "You talk when you cease to be at peace." };
const rows = (state: FoundBooks, typed = "alone"): string => renderToStaticMarkup(<ul><FoundRows found={state} typed={typed} line={line} connections={[]} bookId={null} onPick={() => {}} /></ul>);

/** The first button in what was drawn. */
function firstButton(node: ReactNode): ReactElement<{ onClick: () => void }> | undefined {
  if (Array.isArray(node)) return node.map(firstButton).find(Boolean);
  if (!isValidElement<{ children?: ReactNode; onClick: () => void }>(node)) return undefined;
  return node.type === "button" ? node : firstButton(node.props.children);
}

describe("the lines found in the reader's books", () => {
  it("should show each book with its first lines, the found words marked, and the way to the rest", () => {
    const html = rows(found({ books: [walden] }));
    expect(html).toContain("In your books");
    expect(html).toContain("Walden");
    expect(html).toContain("7 lines");
    expect(html).toContain("I love to be <mark>alone</mark>.");
    expect(html).toContain("Show more from this book");
    // All of a book's lines are there already: nothing more to ask for.
    expect(rows(found({ books: [{ ...walden, count: 2 }] }))).not.toContain("Show more from this book");
  });

  it("should say that the books were not searched, and never that they do not have the words", () => {
    const offline = rows(found({ failed: "offline" }));
    expect(offline).toContain("Your books cannot be searched without a connection.");
    expect(offline).toContain("Try again");
    expect(offline).not.toContain("None of your books");
    expect(rows(found({}))).toContain("None of your books has these words.");
    expect(rows(found({ unread: 1 }))).toContain("1 book could not be searched yet.");
    // Too few letters to look for: the way to find a line is said, and nothing is claimed.
    expect(rows(found({ query: "" }), "a")).toContain("Type a few words of the other line to find it in your books.");
  });

  it("should take the sentence from the book as it is now, not from a chapter kept from before a Fix", async () => {
    const chapter = (...texts: string[]): Chapter => ({ id: "c1", title: "Solitude", startPage: 1, endPage: 1, blocks: texts.map((text, at) => ({ id: `w${at + 1}`, type: "paragraph", text, page: 1 })) });
    const getChapter = vi.spyOn(api, "getChapter");
    // Read earlier in this tab. The Fix then took the line above away, so every paragraph has the id of the one before it.
    getChapter.mockResolvedValueOnce(chapter("A torn line nobody could read.", "I love to be alone."));
    await loadChapter("walden", "c1");
    getChapter.mockResolvedValueOnce(chapter("I love to be alone."));
    const onPick = vi.fn();
    let list: ReactNode;
    const Drawn = () => <>{(list = FoundRows({ found: found({ books: [walden] }), typed: "alone", line, connections: [], bookId: null, onPick }))}</>;
    renderToStaticMarkup(<Drawn />);
    firstButton(list)!.props.onClick();
    await vi.waitFor(() => expect(onPick).toHaveBeenCalled());
    expect(onPick.mock.calls[0]![0]).toMatchObject({ bookId: "walden", blockId: "w1", offset: 0, quote: "I love to be alone." });
  });
});
