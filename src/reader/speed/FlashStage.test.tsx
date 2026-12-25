import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { FlashStage, widthInEms } from "./FlashStage.tsx";

const stage = (paused: boolean): string =>
  renderToStaticMarkup(<FlashStage text="on the table" sentence="The book lies on the table." paused={paused} onPress={() => {}} />);

it("should show the whole sentence only on a pause, and never read the changing words aloud", () => {
  expect(stage(false)).toMatch(/<p[^>]*aria-hidden="true"[^>]*><span[^>]*>on the table<\/span><\/p>/);
  expect(stage(false)).not.toContain("The book lies");
  expect(stage(true)).toContain("The book lies on the table.");
  expect(stage(true)).not.toContain("aria-live");
});

it("should count capitals and full-width writing as wider than small letters", () => {
  expect(widthInEms("table")).toBeCloseTo(3);
  expect(widthInEms("TABLE")).toBeCloseTo(4);
  expect(widthInEms("読書")).toBeCloseTo(2);
});
