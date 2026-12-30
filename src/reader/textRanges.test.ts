import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { Block } from "../../shared/types.ts";
import { parseGlossaryEntry, parseSections, RichText } from "./RichText.tsx";
import { quoteSpans, sentencesOf, sentenceSpans, setHighlight, stepWord, termSpan, wholeWords, wordAt } from "./textRanges.ts";

const cut = (text: string, span: { start: number; end: number } | null) => span && text.slice(span.start, span.end);

describe("wordAt", () => {
  const text = "She didn't see the well-known attacker.";

  it("should return the whole word when the offset is inside it", () => {
    expect(cut(text, wordAt(text, text.indexOf("see") + 1))).toBe("see");
  });

  it("should keep a contraction together when tapped after the apostrophe", () => {
    expect(cut(text, wordAt(text, text.indexOf("'") + 1))).toBe("didn't");
  });

  it("should return the word when the offset is at its last letter boundary", () => {
    expect(cut(text, wordAt(text, text.indexOf("She") + 3))).toBe("She");
  });

  it("should return null when the offset is in punctuation between spaces", () => {
    const dashed = "one  -  two";
    expect(wordAt(dashed, dashed.indexOf("-") + 1)).toBeNull();
  });

  it("should return the whole hyphenated term when tapped in either part or on the hyphen", () => {
    const term = "the name of 'sense-data' to the things";
    for (const offset of [term.indexOf("sense") + 1, term.indexOf("-"), term.indexOf("data") + 2]) {
      expect(cut(term, wordAt(term, offset))).toBe("sense-data");
    }
    expect(cut(text, wordAt(text, text.indexOf("known")))).toBe("well-known");
  });

  it("should return a fixed foreign phrase whole when any of its words is tapped", () => {
    const latin = "whatever knowledge was A priori must be 'analytic', a view per se";
    expect(cut(latin, wordAt(latin, latin.indexOf("priori") + 2))).toBe("A priori");
    expect(cut(latin, wordAt(latin, latin.indexOf("A priori")))).toBe("A priori");
    expect(cut(latin, wordAt(latin, latin.indexOf("se") + 1))).toBe("per se");
    expect(cut(latin, wordAt(latin, latin.indexOf("a view")))).toBe("a");
  });

  it("should not join words across a double hyphen or a dash", () => {
    const dashes = "colour--oblong and sense-data\u2014brown";
    expect(cut(dashes, wordAt(dashes, 1))).toBe("colour");
    expect(cut(dashes, wordAt(dashes, dashes.indexOf("brown") + 1))).toBe("brown");
  });
});

describe("wholeWords", () => {
  const whole = (text: string, half: string) => cut(text, wholeWords(text, text.indexOf(half), text.indexOf(half) + half.length));

  it("should take the words a selection starts and ends in whole, in any script, with hyphens and apostrophes", () => {
    expect(whole("Give the orders and he was heavily curtained.", "e orders and he was heavily curt")).toBe("the orders and he was heavily curtained");
    expect(whole("He didn't see the well-known man.", "n't see the well")).toBe("didn't see the well-known");
    expect(whole("বই পড়ার সময় জায়গা ঠিক থাকে।", "ড়ার সময় জায়")).toBe("পড়ার সময় জায়গা");
  });

  it("should leave a selection at the edges of its words, and one inside a single word, as it is", () => {
    expect(whole("knowledge a priori, he says", "priori, he")).toBe("priori, he");
    expect(whole("one two three", " two ")).toBe(" two ");
    expect(whole("heavily curtained", "tain")).toBe("tain");
    expect(whole("heavily curtained", "curt")).toBe("curt");
  });

  it("should take a word whole at either end of a selection over two paragraphs", () => {
    expect(wholeWords("He was heavily", 9, Infinity)).toEqual({ start: 7, end: Infinity });
    expect(wholeWords("curtained rooms", -1, 4)).toEqual({ start: -1, end: 9 });
  });
});

describe("sentencesOf", () => {
  it("should have nothing to say for an ornament between two parts", () => {
    const blocks = ["They slept.", "* * *", "//", "1914", "Morning came."].map((text, i): Block => ({ id: `b${i}`, type: "paragraph", text, page: 1 }));
    expect(sentencesOf(blocks).map((sentence) => sentence.text)).toEqual(["They slept.", "1914", "Morning came."]);
  });
});

describe("stepWord", () => {
  const line = "Let us give 'sense-data' a name.";

  it("should move to the next or previous word, skipping spaces and quotes", () => {
    const give = wordAt(line, line.indexOf("give"));
    expect(cut(line, stepWord(line, give, 1))).toBe("sense-data");
    expect(cut(line, stepWord(line, give, -1))).toBe("us");
  });

  it("should start from the first or last word when there is no word yet", () => {
    expect(cut(line, stepWord(line, null, 1))).toBe("Let");
    expect(cut(line, stepWord(line, null, -1))).toBe("name");
  });

  it("should return null past either end of the text", () => {
    expect(stepWord(line, wordAt(line, line.indexOf("name")), 1)).toBeNull();
    expect(stepWord(line, wordAt(line, 0), -1)).toBeNull();
  });
});

describe("termSpan", () => {
  it("should find a short term inside a selection, without the quotes and spaces around it", () => {
    const selected = " 'a priori'.";
    expect(cut(selected, termSpan(selected))).toBe("a priori");
    expect(cut("common sense", termSpan("common sense"))).toBe("common sense");
    expect(cut("sense-data", termSpan("sense-data"))).toBe("sense-data");
  });

  it("should return null when the selection is a passage, not a term", () => {
    expect(termSpan("the things that are immediately known")).toBeNull();
    expect(termSpan("colours, sounds")).toBeNull();
    expect(termSpan("at all? If")).toBeNull();
    expect(termSpan("...")).toBeNull();
  });
});

describe("sentenceSpans", () => {
  it("should split sentences and trim the spaces between them", () => {
    const text = "Rapport comes first.  Then you lead! Does it work?";
    expect(sentenceSpans(text).map((span) => cut(text, span))).toEqual([
      "Rapport comes first.",
      "Then you lead!",
      "Does it work?",
    ]);
  });

  it("should return no sentences when the text is only whitespace", () => {
    expect(sentenceSpans("  \n ")).toEqual([]);
  });

  // The cases below are real sentences from the test book (The Problems of Philosophy).
  const sentencesIn = (text: string) => sentenceSpans(text).map((span) => cut(text, span));

  it("should end a sentence after a footnote number stuck to its last word, and nowhere else", () => {
    expect(sentencesIn("The boats were tied up along the quay.1 Later, most of them were sold.")).toEqual([
      "The boats were tied up along the quay.1",
      "Later, most of them were sold.",
    ]);
    // The segmenter cuts before the number here: it belongs to the sentence it is stuck to.
    expect(sentencesIn("Was it true?6 Nobody asked.")).toEqual(["Was it true?6", "Nobody asked."]);
    expect(sentencesIn("He called the plan \u201cclear.\u201d3 He was wrong.")).toEqual(["He called the plan \u201cclear.\u201d3", "He was wrong."]);
    expect(sentencesIn("The rule was old (see p. 4).5 Then it changed.")).toEqual(["The rule was old (see p. 4).5", "Then it changed."]);
    // A number after a comma ends nothing, and a real number is left where it is.
    expect(sentencesIn("After the war,4 which lasted six years, prices fell.")).toEqual(["After the war,4 which lasted six years, prices fell."]);
    expect(sentencesIn("Section 2.1 The method is old. Fig.2 shows it. It is on p.4 The rest is lost.")).toEqual([
      "Section 2.1 The method is old.",
      "Fig.2 shows it.",
      "It is on p.4 The rest is lost.",
    ]);
  });

  it("should keep a name written with initials in one sentence", () => {
    const text =
      "I have derived valuable assistance from unpublished writings of G. E. Moore and J. M. Keynes: from the former, as regards the relations of sense-data to physical objects, and from the latter as regards probability and induction. I have also profited greatly by the criticisms and suggestions of Professor Gilbert Murray.";
    expect(sentencesIn(text)).toEqual([
      "I have derived valuable assistance from unpublished writings of G. E. Moore and J. M. Keynes: from the former, as regards the relations of sense-data to physical objects, and from the latter as regards probability and induction.",
      "I have also profited greatly by the criticisms and suggestions of Professor Gilbert Murray.",
    ]);
  });

  it("should keep a title or a citation abbreviation with the name after it", () => {
    const text = "But if he believes that Mr. Balfour was the late Prime Minister, he is wrong. (1) Cf. A. N. Whitehead, Introduction to Mathematics (Home University Library).";
    expect(sentencesIn(text)).toEqual([
      "But if he believes that Mr. Balfour was the late Prime Minister, he is wrong.",
      "(1) Cf. A. N. Whitehead, Introduction to Mathematics (Home University Library).",
    ]);
  });

  it("should keep a title and a lettered name inside a quoted sentence", () => {
    const text =
      "The proposition 'a is the so-and-so' means that a has the property so-and-so, and nothing else has. 'Mr. A. is the Unionist candidate for this constituency' means 'Mr. A. is a Unionist candidate for this constituency, and no one else is'. 'The Unionist candidate for this constituency exists' means 'some one is a Unionist candidate for this constituency, and no one else is'.";
    expect(sentencesIn(text)).toEqual([
      "The proposition 'a is the so-and-so' means that a has the property so-and-so, and nothing else has.",
      "'Mr. A. is the Unionist candidate for this constituency' means 'Mr. A. is a Unionist candidate for this constituency, and no one else is'.",
      "'The Unionist candidate for this constituency exists' means 'some one is a Unionist candidate for this constituency, and no one else is'.",
    ]);
  });

  it("should keep common abbreviations with the word after them", () => {
    const text = "He met Dr. Smith in St. Paul, e.g. Berkeley, i.e. Locke. Pens, etc. The end.";
    expect(sentencesIn(text)).toEqual(["He met Dr. Smith in St. Paul, e.g. Berkeley, i.e. Locke.", "Pens, etc.", "The end."]);
  });

  it("should keep a page, volume or figure number with the word before it", () => {
    const text = "For more, see p. 12. In Vol. 2 Hume agrees. It cost a lot. 12 Angry Men was on.";
    expect(sentencesIn(text)).toEqual(["For more, see p. 12.", "In Vol. 2 Hume agrees.", "It cost a lot.", "12 Angry Men was on."]);
  });

  it("should keep who said it with a question or a shout, and still split before a new sentence or line", () => {
    const text = "\u201cWhy?\u201d she asked. \u201cStop!\u201d he cried. \u201cWhy?\u201d She left. O rose!\nthou art sick";
    expect(sentencesIn(text)).toEqual([
      "\u201cWhy?\u201d she asked.",
      "\u201cStop!\u201d he cried.",
      "\u201cWhy?\u201d",
      "She left.",
      "O rose!",
      "thou art sick",
    ]);
  });

  it("should still split after a capital letter that ends a sentence", () => {
    const text = "In our case, the data are merely the known cases of coexistence of A and B. There may be other data, which might be taken into account.";
    expect(sentencesIn(text)).toEqual([
      "In our case, the data are merely the known cases of coexistence of A and B.",
      "There may be other data, which might be taken into account.",
    ]);
  });
});

describe("quoteSpans", () => {
  it.each([
    { first: "alpha\nbeta", firstType: "code" as const, second: "gamma", secondType: "paragraph" as const, quote: "alpha\nbeta\ngamma", offset: 0, end: 5 },
    { first: "intro", firstType: "paragraph" as const, second: "  alpha\nbeta", secondType: "code" as const, quote: "intro\n  alpha\nbeta", offset: 0, end: 12 },
    { first: "before\n  alpha\nbeta", firstType: "code" as const, second: "gamma after", secondType: "paragraph" as const, quote: "alpha\nbeta\ngamma", offset: 9, end: 5 },
    { first: "before intro", firstType: "paragraph" as const, second: "next paragraph", secondType: "paragraph" as const, quote: "intro \n\n  next", offset: 7, end: 4 },
  ])("preserves block text before matching newline boundaries: $quote", ({ first, firstType, second, secondType, quote, offset, end }) => {
    const source: Block[] = [
      { id: "first", type: firstType, text: first, page: 1 },
      { id: "figure", type: "image", text: "", page: 1 },
      { id: "next", type: secondType, text: second, page: 1 },
    ];
    expect(quoteSpans(source, "first", quote, offset)).toEqual([
      { blockId: "first", span: { start: offset, end: first.length } },
      { blockId: "next", span: { start: 0, end } },
    ]);
  });
  it("keeps multiline code offsets and follows text selections across figures", () => {
    const code: Block = { id: "code", type: "code", page: 1, text: "start\n  return value;\nfinish" };
    expect(quoteSpans([code], "code", "  return value;\nfinish", 6)).toEqual([{ blockId: "code", span: { start: 6, end: code.text.length } }]);
    const illustrated: Block[] = [
      { id: "before", type: "paragraph", text: "Before the end", page: 1 },
      { id: "figure", type: "image", text: "", page: 1 },
      { id: "empty", type: "paragraph", text: " ", page: 1 },
      { id: "after", type: "paragraph", text: "a new beginning after that", page: 1 },
    ];
    expect(quoteSpans(illustrated, "before", "the end\na new beginning", 7)).toEqual([
      { blockId: "before", span: { start: 7, end: 14 } }, { blockId: "after", span: { start: 0, end: 15 } },
    ]);
  });
  const block = (id: string, text: string): Block => ({ id, type: "paragraph", text, page: 1 });
  const blocks = [
    block("b1", "Is there any knowledge? This question is hard."),
    block("b2", "In daily life, we assume as certain many things."),
    block("b3", "To make our difficulties plain, let us look at the table."),
  ];
  const marked = (blockId: string, quote: string) =>
    quoteSpans(blocks, blockId, quote).map(({ blockId, span }) => cut(blocks.find((b) => b.id === blockId)!.text, span));

  it("should find a quote inside its own paragraph", () => {
    expect(marked("b1", "This question is hard.")).toEqual(["This question is hard."]);
  });

  it("should follow a quote over the paragraphs it runs into, skipping a note card copied along with it", () => {
    const quote = "This question is hard.\n\nExplanation\nAn answer.\n\nIn daily life, we assume as certain many things.\n\nTo make our";
    expect(marked("b1", quote)).toEqual([
      "This question is hard.",
      "In daily life, we assume as certain many things.",
      "To make our",
    ]);
  });

  it("should mark nothing when the text is no longer there", () => {
    expect(marked("b1", "Not in the book")).toEqual([]);
    expect(marked("gone", "This question is hard.")).toEqual([]);
  });

  it("should mark the words where the reader chose them when they come twice in a paragraph", () => {
    const twice = [block("t1", "The table is brown; the table is hard.")];
    const second = twice[0]!.text.lastIndexOf("table is");
    expect(quoteSpans(twice, "t1", "table is", second)).toEqual([{ blockId: "t1", span: { start: second, end: second + 8 } }]);
    // A place that no longer holds those words (the book was read again differently) falls back to the first.
    expect(quoteSpans(twice, "t1", "table is", 2)).toEqual([{ blockId: "t1", span: { start: 4, end: 12 } }]);
  });
});

describe("parseSections", () => {
  it("should split an answer into labelled parts and group list lines", () => {
    const answer = [
      "**In simple words:** They sent money in secret.",
      "",
      "**Hard words:**",
      "- minute - very small",
      "- remitted - sent",
    ].join("\n");
    expect(parseSections(answer)).toEqual([
      { label: "In simple words", blocks: [{ type: "p", text: "They sent money in secret." }] },
      { label: "Hard words", blocks: [{ type: "ul", items: ["minute - very small", "remitted - sent"] }] },
    ]);
  });

  it("should keep text without any label as one unlabelled part", () => {
    expect(parseSections("A plain answer.\nSecond line.")).toEqual([
      {
        label: null,
        blocks: [
          { type: "p", text: "A plain answer." },
          { type: "p", text: "Second line." },
        ],
      },
    ]);
  });

  it("should not treat a sentence that starts with a bold word as a label", () => {
    expect(parseSections("**Rapport** means trust.")).toEqual([
      { label: null, blocks: [{ type: "p", text: "**Rapport** means trust." }] },
    ]);
  });

  it("should show a label that is still streaming in as a label", () => {
    expect(parseSections("**In simple words:** Done.\n**Deeper mea")).toEqual([
      { label: "In simple words", blocks: [{ type: "p", text: "Done." }] },
      { label: "Deeper mea", blocks: [] },
    ]);
  });
});

describe("parseGlossaryEntry", () => {
  it("should separate the term, its hint, the meaning and the native meaning", () => {
    expect(parseGlossaryEntry("minute (say my-NOOT) - extremely small (অতি সামান্য)")).toEqual({
      term: "minute",
      hint: "say my-NOOT",
      meaning: "extremely small",
      native: "অতি সামান্য",
    });
  });

  it("should keep an English bracket inside the meaning when there is no native meaning", () => {
    expect(parseGlossaryEntry("second-rate - not very good (of low quality)")).toEqual({
      term: "second-rate",
      hint: null,
      meaning: "not very good (of low quality)",
      native: null,
    });
  });

  it("should return null when the line has no term and meaning", () => {
    expect(parseGlossaryEntry("just some words")).toBeNull();
  });
});

describe("RichText", () => {
  const html = (text: string, writing = false) => renderToStaticMarkup(createElement(RichText, { text, writing }));

  it("should show emphasis as bold or italic, never as the asterisks the AI typed", () => {
    const answer = [
      "You only see many looks, and you *believe* one **real** shirt is _behind_ them.",
      "So 2 * 3 is still a sum.",
      "**Hard words:**",
      "- *evident* - easy to see",
    ].join("\n");

    expect(html(answer)).toContain(
      "<p>You only see many looks, and you <em>believe</em> one <strong>real</strong> shirt is <em>behind</em> them.</p>",
    );
    expect(html(answer)).toContain("<p>So 2 * 3 is still a sum.</p>");
    expect(html(answer)).toContain("<dt>evident</dt>");
  });

  it("should show an emphasis that is still streaming in without its asterisks", () => {
    expect(html("and you *belie")).toContain("<p>and you <em>belie</em></p>");
    expect(html("and the **")).not.toContain("*");
  });

  it("should end an answer that is still being written with quiet dots after its last word, and only then", () => {
    const dots = ' <span class="writing" aria-hidden="true"></span>';
    const first = "**In simple words:** He doubts it.\n";

    expect(html(`${first}**In context:** Russell asks`, true)).toContain(`<p>He doubts it.</p>`);
    expect(html(`${first}**In context:** Russell asks`, true)).toContain(`<p>Russell asks${dots}</p>`);
    expect(html(`${first}- one\n- two`, true)).toContain(`<li>one</li><li>two${dots}</li>`);
    expect(html(`${first}**Hard words:**\n- doubt - not be sure`, true)).toContain(`<dd>not be sure${dots}</dd>`);
    expect(html(`${first}**Deeper mea`, true)).toContain(`<span>Deeper mea</span>${dots}</h3>`);
    expect(html(`${first}**In context:** Russell asks.`)).not.toContain("writing");
  });
});

describe("setHighlight", () => {
  it("should paint softened text under the reader's highlights and the pacer's mark under a word looked up", () => {
    const painted = new Map<string, { priority: number }>();
    vi.stubGlobal("CSS", { highlights: painted });
    vi.stubGlobal("Highlight", class { priority = 0; });
    const order = ["dr-soft", "dr-hl-pink", "dr-note", "dr-spoken", "dr-pace", "dr-word"];
    for (const name of order) setHighlight(name, {} as Range);
    vi.unstubAllGlobals();
    expect([...painted].sort(([, a], [, b]) => a.priority - b.priority).map(([name]) => name)).toEqual(order);
    expect(painted.get("dr-soft")!.priority).toBeGreaterThanOrEqual(0);
  });
});
