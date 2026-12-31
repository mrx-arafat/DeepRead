import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { BookMap } from "../../../shared/bookPlace.ts";
import { MAX_ASK_TURNS, type AskModels, type AskNote, type AskTurn } from "../../../shared/types.ts";
import { AskCard } from "./AskCard.tsx";

const room = vi.hoisted(() => ({ margin: true }));
vi.mock("../cardFold.ts", async (original) => ({ ...(await original<typeof import("../cardFold.ts")>()), useMargin: () => room.margin }));

const draft: AskNote = { id: "a1", chapterId: "c2", blockId: "c2-b1", quote: "the whale that took his leg", lang: "bn", mode: "ask", offset: 4, turns: [] };
const turn: AskTurn = {
  question: "Who tells the story?",
  scope: "read",
  answer: "Ishmael does [[1]], long after [[2]].\n**Outside the book:** Melville went to sea himself.",
  sources: [
    { chapterId: "c2", blockId: "c2-b1", offset: 0, quote: "Call me Ishmael.", before: "", after: " Some years ago…", part: 0.5 },
    { chapterId: "c1", blockId: "c1-b7", offset: 3, quote: "Some years ago", before: "…me Ishmael. ", after: ", never mind how long", part: 0.25 },
    { chapterId: "c2", blockId: "c2-b9", offset: 0, quote: "a line the answer never names", before: "", after: "", part: 0.9 },
  ],
};
// The answer found nothing in the pages read so far.
const bare: AskTurn = { question: "Does he come home?", scope: "read", answer: "The pages you have read do not say.", sources: [] };
const titles: Record<string, string> = { c1: "Etymology", c2: "Loomings" };
// A short first chapter, then a long one. The reader is halfway through the book.
const pages: BookMap = [
  { chapterId: "c1", start: 0, size: 0.4 },
  { chapterId: "c2", start: 0.4, size: 0.6 },
];
const noop = () => {};
const render = (note: AskNote, inline = false, models?: AskModels) =>
  renderToStaticMarkup(
    <AskCard note={note} bookId="book" inline={inline} chapterTitle={(id) => titles[id]} pages={pages} here={0.5} models={models} onTurns={noop} onSave={noop} onRemove={noop} onOpenSource={noop} onBusy={noop} />,
  );
const count = (html: string, piece: string) => html.split(piece).length - 1;

describe("AskCard", () => {
  it("should open as a box about the passage, with the pages after the ribbon shut and questions to start with", () => {
    const html = render(draft);
    expect(html).toContain("the whale that took his leg");
    expect(html).toContain('placeholder="Ask about these words"');
    // The page edge says which pages an answer may use, in a picture and in words, and offers the rest.
    expect(html).toContain("Answers stop at your <b>ribbon</b>.");
    expect(html).toContain(">Open the rest (spoilers)</button>");
    expect(html).not.toContain("Answers use the whole book");
    // Half the book is read: the later half of its pages is shut.
    expect(count(html, "<i ")).toBe(43);
    expect(count(html, "data-shut")).toBe(21);
    expect(html).toMatch(/What does this mean\?<\/button>[\s\S]*Why does this matter here\?<\/button>[\s\S]*এর মানে কী\?<\/button>[\s\S]*<textarea/);
    // Nothing to keep, and no line of the book, yet.
    expect(html).not.toContain("Save to notebook");
    expect(html).not.toContain("ask-tab");
    expect(html).not.toContain("ask-slip");
  });

  it("should show each answer with a tab at the place of each line it names, and the first line on its slip", () => {
    const html = render({ ...draft, turns: [turn] });
    expect(html).toContain("Who tells the story?");
    expect(html).toContain("From the pages up to here");
    expect(html).toContain("Outside the book");
    expect(html).not.toContain("[[");
    expect(html).not.toContain("**");
    expect(html).toContain('placeholder="Ask another question"');
    // Line 1 is picked: its mark and its tab are pressed, and its slip is the only one.
    expect(html).toMatch(/<button[^>]*class="ask-mark"[^>]*aria-label="Line 1: Call me Ishmael."[^>]*aria-pressed="true"/);
    expect(html).toMatch(/<button[^>]*class="ask-mark"[^>]*aria-label="Line 2: Some years ago"[^>]*aria-pressed="false"/);
    expect(html).toContain('role="group" aria-label="Lines from the book"');
    expect(html).toMatch(/<button[^>]*class="ask-tab"[^>]*aria-label="Line 1, Loomings"[^>]*aria-pressed="true"/);
    expect(html).toMatch(/<button[^>]*class="ask-tab"[^>]*aria-label="Line 2, Etymology"[^>]*aria-pressed="false"/);
    // A line the answer never names has no mark, and so no tab.
    expect(count(html, 'class="ask-tab"')).toBe(2);
    expect(count(html, 'class="ask-slip"')).toBe(1);
    expect(html).toMatch(/class="ask-slip"[^>]*><button[^>]*>[\s\S]*<mark>Call me Ishmael\.<\/mark> Some years ago…[\s\S]*Loomings[\s\S]*Read it there/);
    // Each stem ends at its line's place between the covers: 7px, then 258px of pages. Line 2 is a quarter into the
    // first chapter. Line 1 is at 0.7 of the book, but an answer from the pages read is never shown past the ribbon.
    expect(html).toContain("L33 28V47");
    expect(html).toContain("L136 28V47");
    expect(render({ ...draft, turns: [{ ...turn, scope: "book" }] })).toContain("L188 28V47");
  });

  it("should show one question once with the names of the models that answered it, and the other answer's lines under the pages", () => {
    const haiku = { id: "main:haiku", name: "Claude Haiku 4.5", service: "OpenRouter" };
    const deepseek = { id: "s2:v3", name: "DeepSeek V3", service: "Experimental" };
    const second: AskTurn = { ...turn, answer: "Ishmael [[1]].", sources: [turn.sources[0]!], by: deepseek, again: true };
    const html = render({ ...draft, turns: [{ ...turn, by: haiku }, second] }, false, { usual: haiku.id, models: [haiku, deepseek, { ...haiku, id: "main:x", name: "Qwen3" }] });
    expect(count(html, "Who tells the story?")).toBe(1);
    expect(html).toMatch(/aria-label="Claude Haiku 4\.5" aria-pressed="false"[\s\S]*aria-label="DeepSeek V3" aria-pressed="true"/);
    // The last answer is in view. Its one line is also in the first answer, whose two lines hang under the pages.
    expect(count(html, 'class="ask-tab"')).toBe(1);
    expect(count(html, 'class="ask-tab ask-tab-under"')).toBe(2);
    expect(html).toContain('class="ask-stem-shared"');
    expect(html).toContain("Also in Claude");
    expect(html).toContain('aria-label="Model for your next question: Claude Haiku 4.5"');
    // Where the admin offers one model, nothing speaks of models.
    expect(render({ ...draft, turns: [turn] })).not.toContain("ask-name");
  });

  it("should keep the thread from the head beside the text, and from the card's last line in the text", () => {
    expect(render({ ...draft, turns: [turn] })).toMatch(/<header[\s\S]*aria-pressed="false" aria-label="Save to notebook"[^>]*>(<svg[\s\S]*?<\/svg>)?Save<\/button>[\s\S]*<\/header>/);
    const inText = render({ ...draft, turns: [turn], saved: true }, true);
    expect(inText).not.toMatch(/<header[\s\S]*Save to notebook[\s\S]*<\/header>/);
    expect(inText).toMatch(/<\/footer>[\s\S]*aria-pressed="true" aria-label="Save to notebook"[\s\S]*Saved<\/button>[\s\S]*aria-label="Remove note"/);
  });

  it("should fold an older thread in the margin, but not where it stands in the text, which would move with it", () => {
    const older = () => render({ ...draft, id: "older", turns: [turn] });
    const folded = () => older().includes("data-folded");
    expect(folded()).toBe(true);
    // One line then, that opens it: what it is, and the question.
    expect(older()).toMatch(/<button[^>]*class="note-line"[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>).)*Ask(?:(?!<\/button>).)*Who tells the story\?/);
    room.margin = false;
    expect(folded()).toBe(false);
    room.margin = true;
  });

  it("should offer the whole book when the pages read gave no line, with no tab and no slip", () => {
    const html = render({ ...draft, turns: [turn, bare] });
    expect(html).toMatch(/>Ask the whole book \(spoilers\)<\/button>[\s\S]*<textarea/);
    expect(html).not.toContain("ask-tab");
    expect(html).not.toContain("ask-slip");
    // An answer that had the whole book, or one with a line, has no wider place to look.
    expect(render({ ...draft, turns: [{ ...bare, scope: "book" }] })).not.toContain("Ask the whole book");
    expect(render({ ...draft, turns: [turn] })).not.toContain("Ask the whole book");
  });

  it("should be flat in a chapter's own box: no name of its own, and a draft with no head", () => {
    const box = render({ ...draft, quote: "" }, true);
    expect(box).toContain("data-boxed");
    expect(box).toContain('placeholder="Ask about this chapter"');
    expect(box).toContain("What is this chapter about?");
    expect(box).not.toContain("<header");
    expect(box).toMatch(/<textarea[\s\S]*>Close<\/button>/);
    // A thread there starts with its question, and still folds.
    const thread = render({ ...draft, quote: "", turns: [turn] }, true);
    expect(thread).not.toContain("note-label");
    expect(thread).toContain('aria-label="Collapse answers"');
    expect(render(draft)).not.toContain("data-boxed");
  });

  it("should give the box up for one line when the thread is full", () => {
    const html = render({ ...draft, turns: Array.from({ length: MAX_ASK_TURNS }, () => bare) });
    expect(html).not.toContain("<textarea");
    expect(html).toContain("Start a new question from the page.");
    expect(html).not.toContain("Ask the whole book");
  });
});
