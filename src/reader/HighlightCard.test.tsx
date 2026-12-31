import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { HighlightNote, ReflectionNote } from "../../shared/types.ts";
import { HighlightCard } from "./HighlightCard.tsx";

const noop = () => {};
const mark: HighlightNote = { id: "h1", chapterId: "c1", blockId: "b2", quote: "the table is hard", offset: 20, mode: "highlight", color: "blue", lang: "bn" };

function card(note: ReflectionNote | null): string {
  return renderToStaticMarkup(
    <HighlightCard press={{ range: {} as Range, word: "table", highlight: mark }} note={note} compact={false}
      choice={{ color: "blue", editing: true, onPick: noop, onRemove: noop }} onNote={noop} onConnect={noop} onMeaning={noop} onClose={noop} />,
  );
}

/** What each button says: its name where it has one, else its words. */
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/g)].map(([, attributes, inner]) => (/aria-label="([^"]*)"/.exec(attributes!)?.[1] ?? inner!.replace(/<[^>]+>/g, "")).replaceAll("&quot;", '"').trim());

describe("HighlightCard", () => {
  it("should offer the four colours with the highlight's own ticked, a note, connecting, removing and the pressed word's meaning, and look nothing up", () => {
    const html = card(null);
    expect(buttons(html)).toEqual(["Close", "Highlight yellow", "Highlight green", "Highlight blue", "Highlight pink", "Write a note", "Connect", "Remove highlight", 'Meaning of "table"']);
    expect(html.match(/aria-pressed="true"/g)).toHaveLength(1);
    expect(html).toMatch(/aria-label="Highlight blue" aria-pressed="true"/);
    expect(html).toContain("the table is hard");
    // A dictionary card waits for its answer under a grey bar: this one has nothing to wait for.
    expect(html).not.toContain("skeleton");
  });

  it("should show the note the reader wrote on these words, and offer to change it", () => {
    const html = card({ id: "r1", chapterId: "c1", blockId: "b2", quote: mark.quote, offset: 20, mode: "reflection", text: "Hard to the hand, not to the eye.", lang: "bn" });
    expect(html).toContain("Hard to the hand, not to the eye.");
    expect(buttons(html)).toContain("Edit note");
    expect(buttons(html)).not.toContain("Write a note");
  });
});
