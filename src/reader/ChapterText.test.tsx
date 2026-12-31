import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isQuestion } from "../../shared/notes.ts";
import type { AskNote, Block, BookDetail, Chapter, Note } from "../../shared/types.ts";
import { refreshDeviceTier } from "../deviceTier.ts";
import { latestCard, shownAsks, type AskActions } from "./ask/useAsks.ts";
import { ChapterSection } from "./ChapterSection.tsx";
import { ChapterText, type TextActions } from "./ChapterText.tsx";
import { lastAsked, markFreshNote, takeFreshNote } from "./freshNote.ts";

// prefs.ts applies the saved look to the page as it loads; these tests have no page.
vi.mock("../prefs.ts", () => ({ useReadingLayout: () => "scroll" }));

const actions: TextActions = {
  onWord: () => {}, onSelect: () => {}, onDismiss: () => {}, onBlank: () => {}, onCloseNote: () => {}, onSaveAnswer: () => {},
  onKeepAnswer: () => {},
  onDeeper: () => {}, handoffFor: () => null, onSent: () => {}, onChooseHandoff: () => {}, onSaveReflection: () => {}, onCloseSent: () => {}, onSaveSent: () => {},
};
const asset = `figures/${"a".repeat(64)}.png`;
const figure: Block = { id: "c1-figure", type: "image", page: 1, text: "", image: { src: asset, width: 800, height: 600, alt: "A plotted curve" } };
const render = (blocks: Block[]) => renderToStaticMarkup(<ChapterText blocks={blocks} notes={[]} bookId="shared-book" chapterId="c1" actions={actions} />);

describe("preserved book content", () => {
  it("keeps the full marker in one accessible button and its back link outside the note text", () => {
    const text = "An 🦉 account12 continues.";
    const start = text.indexOf("12");
    const html = render([
      { id: "body", type: "paragraph", text, page: 1, runs: [{ start, end: start + 1, bold: true }],
        noteRefs: [{ start, end: start + 2, target: "note" }] },
      { id: "note", type: "paragraph", format: "footnote", page: 1, text: "12 See the journal." },
    ]);
    const paragraph = html.match(/<p[^>]*data-block="body"[^>]*>(.*?)<\/p>/s)?.[1] ?? "";
    expect(paragraph.replace(/<[^>]+>/g, "")).toBe(text);
    const button = paragraph.match(/<button([^>]*)>(.*?)<\/button>/s);
    expect(button?.[1]).toContain('aria-label="Footnote 12"');
    expect(button?.[2]?.replace(/<[^>]+>/g, "")).toBe("12");
    const id = button?.[1]?.match(/\bid="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toMatch(/data-block="note"[^>]*>12 See the journal\.<\/p>/);
    expect(html).toContain(`href="#${id}"`);
    expect(html).toContain("Back to reference");
  });

  it("keeps a reference on a heading that the reader folds into the chapter title", () => {
    const chapter: Chapter = { id: "c1", title: "The account1", startPage: 1, endPage: 1, blocks: [
      { id: "b1", type: "heading", level: 1, text: "The account1", page: 1, noteRefs: [{ start: 11, end: 12, target: "b2" }] },
      { id: "b2", type: "paragraph", format: "footnote", text: "1 Printed source.", page: 1 },
    ] };
    const book: BookDetail = { id: "book", title: "Journal", author: null, pageCount: 1, chapterCount: 1, wordCount: 6,
      addedAt: "", progress: null, readingStatus: "reading", hasCover: false, warnings: [], chapters: [{ ...chapter, wordCount: 6 }] };
    const html = renderToStaticMarkup(<ChapterSection chapter={chapter} book={book} highlights={[]} notes={[]} reflections={[]} onSaveThought={() => {}} lang="bn"
      actions={actions} translate={false} onTranslationRefused={() => {}} />);
    expect(html.match(/<h2\b[^>]*>(.*?)<\/h2>/s)?.[1]).toContain('aria-label="Footnote 1"');
    expect(html).toContain("Back to reference");
  });

  it("says where a page is missing, with a way to the original page, and keeps it out of the book's words", () => {
    const html = renderToStaticMarkup(<ChapterText blocks={[
      { id: "b1", type: "paragraph", text: "Before it.", page: 40 },
      { id: "b2", type: "image", text: "", page: 41, unread: true },
      { id: "b3", type: "paragraph", text: "After it.", page: 42 },
    ]} pageCount={60} pageLabels={{ 41: "29" }} notes={[]} bookId="book" chapterId="c1" actions={actions} />);
    expect(html).toMatch(/Before it\..*Page 29 could not be read\..*<button[^>]*>Open the original page<\/button>.*After it\./s);
    expect(html.match(/data-block="[^"]*"/g)).toEqual(['data-block="b1"', 'data-block="b3"']);
  });

  it("opens a note that stands in another chapter", () => {
    const html = render([{ id: "c1-b1", type: "paragraph", text: "It was so.1 Then", page: 1, noteRefs: [{ start: 10, end: 11, target: "c9-b4" }] }]);
    expect(html).toMatch(/It was so\.<button[^>]*aria-label="Footnote 1"[^>]*>1<\/button> Then/);
  });

  it("raises a number the book itself raises, also when no note is known for it, and opens nothing with it", () => {
    const text = "Nobody had seen it.9 Too old for mc2 and more.";
    const lone = [text.indexOf("9"), text.indexOf("2")].map((start) => ({ start, end: start + 1, target: "" }));
    const html = render([{ id: "c1-b1", type: "paragraph", text, page: 1, noteRefs: lone }]);
    expect(html.match(/<sup[^>]*>.*?<\/sup>/g)?.map((raised) => raised.replace(/<[^>]+>/g, ""))).toEqual(["9", "2"]);
    expect(html).not.toContain("Footnote");
    expect(html.match(/<p[^>]*data-block="c1-b1"[^>]*>(.*?)<\/p>/s)?.[1]?.replace(/<[^>]+>/g, "")).toBe(text);
  });

  it("raises the note numbers no note was found for, and leaves every other number and the text as they are", () => {
    const text = "He left Calcutta.1 Specifically, see No.4 The rest is so.2 Then";
    const html = render([{ id: "c1-b1", type: "paragraph", text, page: 1, noteRefs: [{ start: text.indexOf("2 Then"), end: text.indexOf("2 Then") + 1, target: "c1-b2" }] },
      { id: "c1-b2", type: "paragraph", format: "footnote", text: "2 A source.", page: 1 }, { id: "c1-b3", type: "code", text: "He left Calcutta.1 Then", page: 1 }]);
    expect(html.match(/<sup[^>]*>.*?<\/sup>/g)?.map((raised) => raised.replace(/<[^>]+>/g, ""))).toEqual(["1"]);
    expect(html).toMatch(/Calcutta\.<sup[^>]*>1<\/sup> Specifically, see No\.4 The rest is so\.<button[^>]*aria-label="Footnote 2"/);
    expect(html.match(/<p[^>]*data-block="c1-b1"[^>]*>(.*?)<\/p>/s)?.[1]?.replace(/<[^>]+>/g, "")).toBe(text);
  });

  it("leaves broken or overlapping footnote markers as plain source text", () => {
    const html = render([
      { id: "body", type: "paragraph", text: "Claim123.", page: 1, noteRefs: [
        { start: 5, end: 7, target: "note" }, { start: 6, end: 7, target: "note" },
        { start: 7, end: 8, target: "missing" }, { start: -1, end: 100, target: "note" },
      ] },
      { id: "note", type: "paragraph", text: "Printed source.", format: "footnote", page: 1 },
    ]);
    expect(html).toContain(">Claim123.</p>");
    expect(html).not.toContain('class="footnote-marker"');
    expect(html).not.toContain("Back to reference");
  });

  it("exposes the imported figure layout and keeps legacy figure markup intact", () => {
    for (const layout of ["float-left", "float-right", "full"] as const) {
      const html = render([{ ...figure, image: { ...figure.image!, layout } }]);
      expect(html).toMatch(new RegExp(`<figure[^>]+data-figure-layout="${layout}"`));
    }
    expect(render([figure])).not.toContain("data-figure-layout");
  });

  it("isolates figures so illustrated prose remains skippable without changing order or heading levels", () => {
    const html = render([
      { id: "before", type: "paragraph", page: 1, text: "Before" }, figure,
      { id: "after", type: "heading", level: 1, page: 1, text: "After" },
    ]);
    expect(html.match(/class="text-chunk"/g)).toHaveLength(3);
    expect(html).toContain('<h3 data-block="after"');
    expect(html.indexOf('data-block="before"')).toBeLessThan(html.indexOf("<figure"));
    expect(html.indexOf("<figure")).toBeLessThan(html.indexOf('data-block="after"'));
  });

  it("offers downsampled figure sources with an original fallback and stable printed dimensions", () => {
    const html = render([{ ...figure, image: { ...figure.image!, width: 2000, height: 1500 } }]);
    expect(html).toContain(`${asset}?width=480 480w`);
    expect(html).toContain(`${asset}?width=960 960w`);
    expect(html).toContain(`${asset}?width=1440 1440w`);
    expect(html).toContain(`${asset} 2000w`);
    expect(html).toContain('sizes="auto,');
    expect(html).toContain('width="2000" height="1500"');
    expect(html).toContain('width:min(100%, 2000px)');
    expect(render([{ ...figure, image: { ...figure.image!, width: 320 } }])).not.toContain("srcSet=");
  });

  it("groups retained rows into bounded rendering chunks and preserves headings at their boundaries", () => {
    const blocks: Block[] = Array.from({ length: 97 }, (_, at) => ({ id: `b${at}`, type: at === 48 ? "heading" : "paragraph", page: 1, text: `Source ${at}`, ...(at === 48 ? { level: 1 } : {}) }));
    const html = render(blocks);
    expect(html.match(/class="text-chunk"/g)).toHaveLength(3);
    expect(html.match(/class="row"/g)).toHaveLength(97);
    expect(html).toContain('<h3 data-block="b48"');
    expect(html.indexOf('data-block="b47"')).toBeLessThan(html.indexOf('data-block="b48"'));
    expect(html.indexOf('data-block="b48"')).toBeLessThan(html.indexOf('data-block="b49"'));
  });

  it("renders source alignment, relative size, font category and overlapping inline emphasis safely", () => {
    const html = render([{ id: "styled", type: "paragraph", page: 1, text: "Bold italic <safe>", style: { align: "right", fontFamily: "sans-serif", fontSize: 1.1 }, runs: [
      { start: 0, end: 11, bold: true }, { start: 5, end: 11, italic: true, underline: true },
    ] }]);
    expect(html).toContain('style="text-align:right;font-family:var(--font-ui);font-size:1.1em"');
    expect(html).toContain('<span style="font-weight:700">Bold </span>');
    expect(html).toContain('<span style="font-weight:700;font-style:italic;text-decoration:underline">italic</span>');
    expect(html).toContain(" &lt;safe&gt;");
    expect(html).not.toContain("<safe>");
  });

  it("renders semantic table cells with source delimiters and cell emphasis", () => {
    const html = render([{ id: "table", type: "table", page: 1, text: "A\tB\nC\tD", rows: [["A", "B"], ["C", "D"]], runs: [{ start: 2, end: 3, bold: true }] }]);
    expect(html).toContain('<table aria-label="Table on page 1"><tbody><tr><td>A');
    expect(html).toContain('<span style="font-weight:700">B</span>');
    expect(html).toContain('class="book-table-separator" aria-hidden="true">\t</span>');
    expect(html).toContain('class="book-table-separator" aria-hidden="true">\n</span>');
    expect(html).toContain('data-block="table" tabindex="0"');
  });

  it("names a table by its printed page when one is known", () => {
    const table: Block = { id: "table", type: "table", page: 3, text: "A\tB", rows: [["A", "B"]] };
    const html = renderToStaticMarkup(<ChapterText blocks={[table]} notes={[]} bookId="book" chapterId="c1" actions={actions} pageLabels={{ "3": "xii" }} />);
    expect(html).toContain('aria-label="Table on page xii"');
  });

  it("keeps original page controls and table page labels specific to PDF chapters", () => {
    const chapter: Chapter = { id: "c1", title: "One", startPage: 1, endPage: 1,
      blocks: [{ id: "t", type: "table", text: "Words", rows: [["Words"]], page: 1 }] };
    const book: BookDetail = { id: "book", title: "Book", author: null, chapters: [{ ...chapter, wordCount: 1 }],
      chapterCount: 1, wordCount: 1, pageCount: 1, warnings: [], progress: null, readingStatus: "reading", hasCover: false, addedAt: "" };
    const draw = (sourceFormat?: BookDetail["sourceFormat"]) => renderToStaticMarkup(<ChapterSection book={{ ...book, sourceFormat }}
      chapter={chapter} notes={[]} highlights={[]} reflections={[]} onSaveThought={() => {}} lang="bn" actions={actions} translate={false} onTranslationRefused={() => {}} />);
    expect(draw()).toContain("Original pages");
    expect(draw("pdf")).toContain("Table on page 1");
    const html = draw("epub");
    expect(html).toContain("Words");
    expect(html).not.toContain("Original pages");
    expect(html).not.toContain("Table on page");
  });

  it("ignores invalid style ranges without dropping or rewriting book text", () => {
    expect(render([{ id: "bad", type: "paragraph", page: 1, text: "Exact words", runs: [{ start: -1, end: 4, bold: true }, { start: 0, end: 200, italic: true }] }]))
      .toContain('data-block="bad" tabindex="0" id="bad" data-chars-before="0">Exact words</p>');
  });
  it("renders a private figure in reading order without making it a selectable text block", () => {
    const html = render([figure, { id: "c1-b1", type: "paragraph", text: "The caption follows.", page: 1 }]);
    expect(html).toContain(`src="/api/books/shared-book/${asset}"`);
    expect(html).toContain('alt="A plotted curve"');
    expect(html).toContain('width="800" height="600"');
    expect(html).toContain('data-book-figure="c1-figure"');
    expect(html).not.toContain('data-block="c1-figure"');
    expect(html.indexOf("<figure")).toBeLessThan(html.indexOf("The caption follows."));
    expect(html).toContain('data-block="c1-b1" tabindex="0"');
  });

  it("preserves code whitespace and escapes markup in one text node", () => {
    const html = render([{ id: "c1-code", type: "code", page: 1, text: "if (x < 2) {\n  return '<script>';\n}" }]);
    expect(html).toContain('<pre class="book-code" data-block="c1-code" tabindex="0" id="c1-code" data-chars-before="0">if (x &lt; 2) {\n  return &#x27;&lt;script&gt;&#x27;;\n}</pre>');
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<span");
  });

  it("retains a list's printed marker and selectable offsets", () => {
    expect(render([{ id: "c1-item", type: "paragraph", format: "list-item", page: 1, text: "2. Follow the path." }]))
      .toContain('<p class="book-list-item" data-block="c1-item" tabindex="0" id="c1-item" data-chars-before="0">2. Follow the path.</p>');
  });

  it("counts the chapter text before each block, skipping figures, so progress needs no walk over the rows", () => {
    const html = render([{ id: "a", type: "paragraph", page: 1, text: "Twelve chars" }, figure, { id: "b", type: "heading", level: 1, page: 1, text: "Head" }, { id: "c", type: "paragraph", page: 1, text: "Last" }]);
    expect(html).toContain('data-block="a" tabindex="0" id="a" data-chars-before="0"');
    expect(html).toContain('data-block="b" tabindex="-1" id="b" data-chars-before="12"');
    expect(html).toContain('data-block="c" tabindex="-1" id="c" data-chars-before="16"');
    expect(html).toContain('data-book-figure="c1-figure" data-fixed-size="" id="c1-figure"');
  });
});

describe("chunk window", () => {
  afterEach(() => {
    refreshDeviceTier({ override: "auto" });
  });
  const many = (count: number): Block[] => Array.from({ length: count }, (_, at) => ({ id: `b${at}`, type: "paragraph", page: 1, text: `Source ${at}` }));
  const renderAt = (blocks: Block[], openAt?: string) =>
    renderToStaticMarkup(<ChapterText blocks={blocks} notes={[]} bookId="shared-book" chapterId="c1" actions={actions} openAt={openAt} />);

  it("keeps every row on the page on the desktop tier, with chunks out of the layout", () => {
    const html = renderAt(many(100));
    expect(html.match(/class="row"/g)).toHaveLength(100);
    expect(html.match(/class="text-chunk" data-chunk="b\d+"/g)).toHaveLength(3);
    expect(html).not.toContain("data-window");
    expect(html).not.toContain("data-placeholder");
  });

  it("opens a phone with the first chunks as rows and the rest as placeholders of a height", () => {
    refreshDeviceTier({ override: "on" });
    const html = renderAt(many(100));
    expect(html.match(/class="row"/g)).toHaveLength(48);
    expect(html.match(/data-chunk="b\d+" data-window=""/g)).toHaveLength(5);
    expect(html.match(/data-placeholder="" style="height:\d+px"/g)).toHaveLength(3);
    expect(html).toContain('data-chunk="b0" data-window=""><div class="row">');
    expect(html).toContain('data-chunk="b48" data-window="" data-placeholder=""');
  });

  it("opens a phone with the rows around the saved place as well", () => {
    refreshDeviceTier({ override: "on" });
    const html = renderAt(many(100), "b70");
    expect(html).toContain('data-chunk="b48" data-window=""><div class="row">');
    expect(html).toContain('data-chunk="b72" data-window=""><div class="row">');
    expect(html).toContain('data-chunk="b96" data-window="" data-placeholder=""');
    expect(html.match(/class="row"/g)).toHaveLength(96);
  });

  it("never leaves a chunk with a note card as a placeholder", () => {
    refreshDeviceTier({ override: "on" });
    const note = { id: "n1", chapterId: "c1", blockId: "b90", quote: "Source 90", mode: "simple" as const, lang: "bn" as const };
    const html = renderToStaticMarkup(<ChapterText blocks={many(100)} notes={[note]} bookId="shared-book" chapterId="c1" actions={actions} />);
    expect(html).toContain('data-chunk="b72" data-window=""><div class="row">');
    expect(html).toContain('data-note="n1"');
  });

  it("should keep the chunk of a block the page puts something under, and stand that thing last in the block's row", () => {
    refreshDeviceTier({ override: "on" });
    const under = { blockId: "b90", node: <p>Stop here</p> };
    const html = renderToStaticMarkup(<ChapterText blocks={many(100)} notes={[]} bookId="shared-book" chapterId="c1" actions={actions} under={under} />);
    const row = html.split('<div class="row">').find((part) => part.includes("row-under"));
    expect(row).toContain('data-block="b90"');
    expect(row).toMatch(/<div class="row-under"><p>Stop here<\/p><\/div><\/div>/);
  });

  it.each(["https://example.com/tracker.png", "../source.pdf", "figures/../../secret.png", "data:image/svg+xml,<svg/>", "javascript:alert(1)"])("refuses untrusted figure source %s", (src) => {
    expect(render([{ ...figure, image: { ...figure.image!, src } }])).not.toContain("<img");
  });
});

describe("the reader's own questions beside the text", () => {
  afterEach(() => {
    refreshDeviceTier({ override: "auto" });
  });
  const askActions: AskActions = { onAsk: () => {}, onTurns: () => {}, onSave: () => {}, onRemove: () => {}, onOpenSource: () => {}, onBusy: () => {}, titleOf: () => undefined, pages: [] };
  const rows: Block[] = Array.from({ length: 100 }, (_, at) => ({ id: `b${at}`, type: "paragraph", page: 1, text: `Source ${at}` }));
  const draft: AskNote = { id: "a1", chapterId: "c1", blockId: "b90", quote: "Source 90", offset: 0, lang: "bn", mode: "ask", turns: [] };
  const answered: AskNote = { ...draft, turns: [{ question: "Why?", scope: "read", answer: "Because.", sources: [] }] };
  const show = (asks: AskNote[]) => renderToStaticMarkup(<ChapterText blocks={rows} notes={[]} asks={asks} askActions={askActions} bookId="shared-book" chapterId="c1" actions={actions} />);

  it("should show a draft and the note it becomes as one card, in the row of its passage", () => {
    const [before, after] = [show([draft]), show([answered])];
    // Everything up to the card is the same, so the kept note's card stands where the draft's stood.
    const upToCard = (html: string) => html.slice(0, html.indexOf('data-note="a1"'));
    expect(upToCard(before)).toMatch(/<div class="row"><aside class="note ask" $/);
    expect(upToCard(after)).toBe(upToCard(before));
    for (const html of [before, after]) {
      expect(html.match(/data-note="a1"/g)).toHaveLength(1);
      expect(html.slice(html.indexOf('data-note="a1"'))).toMatch(/^[^]*?<\/aside><p data-block="b90"/);
    }
  });

  it("should keep the text of a draft on a phone, and leave a question about the whole chapter out of the rows", () => {
    refreshDeviceTier({ override: "on" });
    expect(show([])).toContain('data-chunk="b72" data-window="" data-placeholder=""');
    const html = show([draft, { ...answered, id: "whole", quote: "", blockId: "b99", offset: undefined }, { ...draft, id: "elsewhere", chapterId: "c2" }]);
    expect(html).toContain('data-chunk="b72" data-window=""><div class="row">');
    expect(html).toContain('data-note="a1"');
    expect(html).not.toContain('data-note="whole"');
    expect(html).not.toContain('data-note="elsewhere"');
  });

  describe("beside an explanation", () => {
    type Kind = "explain" | "ask" | "draft" | "chapter's own" | "highlight";
    let run = 0;
    /** Which cards are folded, the notes in the order they are kept and `last` the one just asked for on this page, if any was. */
    const folded = (order: Kind[], last?: Kind) => {
      run += 1;
      const passage = { chapterId: "c1", blockId: "b90", quote: "Source 90", offset: 0, lang: "bn" } as const;
      const make: Record<Kind, Note> = {
        explain: { ...passage, id: `explain${run}`, mode: "simple", answer: "It means this." },
        ask: { ...answered, id: `ask${run}` },
        draft: { ...draft, id: `draft${run}` },
        "chapter's own": { ...answered, id: `own${run}`, quote: "" },
        highlight: { ...passage, id: `highlight${run}`, mode: "highlight", color: "yellow" },
      };
      const opened = lastAsked();
      if (last) {
        markFreshNote(make[last].id);
        // Its card has come to its place.
        takeFreshNote(make[last].id);
      }
      const notes = order.filter((kind) => kind !== "draft").map((kind) => make[kind]);
      const asks = shownAsks(notes, order.includes("draft") ? [make.draft as AskNote] : []);
      const html = renderToStaticMarkup(<ChapterText blocks={rows} notes={notes.filter(isQuestion)} asks={asks} latestNoteId={latestCard(notes, asks, opened)} askActions={askActions} bookId="shared-book" chapterId="c1" actions={actions} />);
      return order.filter((kind) => html.split("<aside").some((card) => card.includes(`data-note="${make[kind].id}"`) && card.split(">")[0]!.includes("data-folded")));
    };

    it("should fold the explanation when a question is asked after it", () => {
      expect(folded(["explain", "draft"], "draft")).toEqual(["explain"]);
    });

    it("should fold the question when an explanation is asked for after it, unless it is not sent yet", () => {
      expect(folded(["ask", "explain"], "explain")).toEqual(["ask"]);
      expect(folded(["explain", "draft"], "explain")).toEqual([]);
    });

    it("should open the same one after a reload, by the order the cards are kept in", () => {
      expect(folded(["explain", "ask", "highlight", "chapter's own"])).toEqual(["explain"]);
      expect(folded(["ask", "explain", "highlight", "chapter's own"])).toEqual(["ask"]);
    });

    it("should open no older card when the newest is removed", () => {
      const older: Note = { ...answered, id: "older" }, newest: Note = { ...answered, id: "newest" };
      const opened = lastAsked();
      // Kept from an earlier visit: the newest as the book opened.
      expect(latestCard([older, newest], [], opened)).toBe("newest");
      expect(latestCard([older], [], opened, "newest")).toBe("newest");
      // Asked for on this page.
      markFreshNote("asked now");
      expect(latestCard([older], [], opened)).toBe("asked now");
    });
  });
});

describe("a chapter read in the reader's language alone", () => {
  const blocks: Block[] = [
    { id: "p1", type: "paragraph", page: 1, text: "I went to the woods." },
    { id: "h1", type: "heading", level: 2, page: 1, text: "Economy" },
    { id: "t1", type: "table", page: 1, rows: [["Boards", "8"]], text: "Boards\t8" },
    { id: "p2", type: "paragraph", page: 1, text: "Still in English." },
  ];
  const said = { p1: "\u0645\u06CC\u06BA \u062C\u0646\u06AF\u0644 \u06AF\u06CC\u0627\u06D4", h1: "\u0645\u0639\u06CC\u0634\u062A", t1: "Boards 8" };
  const row = (html: string, id: string) => html.split('<div class="row"').find((part) => part.includes(`data-block="${id}"`)) ?? "";
  const alone = renderToStaticMarkup(<ChapterText blocks={blocks} notes={[]} bookId="shared-book" chapterId="c1" actions={actions} translation={{ lang: "ur", blocks: said, view: "only" }} />);

  it("puts the translation in the paragraph's place, in its own direction, with the book's own text still under it", () => {
    expect(row(alone, "p1")).toMatch(/<p class="translated"[^>]*lang="ur" dir="rtl"[^>]*>.*<p data-block="p1"[^>]*>I went to the woods\.<\/p>/s);
    expect(row(alone, "h1")).toMatch(/<h3 class="translated"/);
  });

  it("keeps a table, and a paragraph with no translation yet, as the book has them", () => {
    expect(row(alone, "t1")).not.toContain('class="translated"');
    expect(row(alone, "t1")).toContain("<table");
    expect(row(alone, "p2")).not.toContain("translated");
  });
});
