import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FixNotice } from "./FixNotice.tsx";
import type { FixRun } from "./fixText.ts";

const books = [{ id: "a", title: "Walden" }, { id: "b", title: "A Christmas Carol" }, { id: "c", title: "Columns" }];
const run = (more: Partial<FixRun>): FixRun => ({ books, at: null, stopping: false, fixed: [], left: [], unread: [], rest: null, ...more });
const draw = (count: number, at: FixRun | null) =>
  renderToStaticMarkup(<FixNotice count={count} run={at} onFix={() => {}} onLater={() => {}} onStop={() => {}} onClose={() => {}} />);
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const buttons = (html: string) => [...html.matchAll(/<button[^>]*>(.*?)<\/button>/g)].map((match) => match[1]);

it("should say what is new and what a Fix costs, then the book being read, then what came of it, in one polite status", () => {
  const offer = draw(3, null);
  expect(words(offer)).toContain("3 of your PDFs were added before DeepRead learned to find chapters and link note numbers.");
  expect(words(offer)).toContain("Changed paragraphs are translated again when you open them.");
  expect(buttons(offer)).toEqual(["Fix their text", "Not now"]);

  const running = draw(0, run({ at: 1, fixed: ["a"] }));
  expect(words(running)).toContain("Fixing the text of your PDFs: 2 of 3");
  expect(words(running)).toContain("Now: “A Christmas Carol”.");
  expect(buttons(running)).toEqual(["Stop after this book"]);
  expect(running).toMatch(/role="progressbar" aria-label="Books done" aria-valuemin="0" aria-valuemax="3" aria-valuenow="1"/);

  const why = "Someone you share this book with has a place or notes in it, so its text stays as it is.";
  const ended = draw(0, run({ fixed: ["a"], left: [{ ...books[1]!, why }, { ...books[2]!, why }], rest: { ids: ["d"], why: "You stopped" } }));
  expect(words(ended)).toContain("1 of your PDFs is fixed.");
  expect(words(ended)).toContain(`Left as they were: “A Christmas Carol” and “Columns”. ${why}`);
  expect(words(ended)).toContain("You stopped, so 1 more is still to do.");
  expect(buttons(ended)).toEqual(["Close"]);

  // The bar and the buttons stand outside the status, so a screen reader is told of a change and not of them.
  for (const html of [offer, running, ended]) {
    expect(html.match(/role="status"/g)).toHaveLength(1);
    expect(html.match(/<div role="status">(.*?)<\/div>/s)?.[1]).not.toMatch(/<button|role=/);
  }
});
