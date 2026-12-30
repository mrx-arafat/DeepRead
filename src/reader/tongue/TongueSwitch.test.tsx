import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import type { PageView } from "./pageView.ts";
import { TongueSwitch } from "./TongueSwitch.tsx";

const draw = (choice: PageView, way: "both" | "only", note: "off" | "making" | "none" | null = null) =>
  renderToStaticMarkup(<TongueSwitch lang="fr" choice={choice} way={way} note={note} onDown={() => {}} onUp={() => false} onChoose={() => {}} />);
const buttons = (html: string) => html.match(/<button[^>]*>/g) ?? [];

it("should be two buttons, each with its own name and its own pressed state", () => {
  const [english, french, ...more] = buttons(draw("only", "only"));
  expect(more).toHaveLength(0);
  expect(english).toContain('aria-label="English"');
  expect(english).toContain('aria-pressed="false"');
  expect(french).toContain('aria-label="French"');
  expect(french).toContain('aria-pressed="true"');
  const [lit, dark] = buttons(draw("book", "only"));
  expect(lit).toContain('aria-pressed="true"');
  expect(dark).toContain('aria-pressed="false"');
});

it("should name both languages on the lit button when the page has both, and English alone on the other", () => {
  const html = draw("both", "both");
  const [english, both] = buttons(html);
  expect(english).toContain('aria-label="English only"');
  expect(english).toContain('aria-pressed="false"');
  expect(both).toContain('aria-label="English and French"');
  expect(both).toContain('aria-pressed="true"');
  // The face says it too: the lit button shows both.
  expect(html.slice(html.indexOf(both!))).toMatch(/>En<.*>Fr</);
});

it("should say in the switch's place that the chapter is not translated, or is being translated", () => {
  expect(draw("only", "only")).toMatch(/role="status"[^>]*><\/p>/);
  expect(draw("only", "only", "none")).toMatch(/role="status"[^>]*>Not translated yet</);
  expect(draw("only", "only", "making")).toMatch(/role="status"[^>]*>Translating\.\.\.</);
  expect(draw("only", "only", "off")).toMatch(/role="status"[^>]*>Translation is off</);
});
