import { afterEach, expect, it, vi } from "vitest";
import { gone, holdStill } from "./cardDock.ts";

afterEach(() => vi.unstubAllGlobals());

it("should let a card stand at the edge until its passage and its own place are both off the screen", () => {
  const view = { top: 60, bottom: 600 };
  const at = (bottom: number) => ({ top: bottom, bottom });
  expect(gone({ top: 40, bottom: 90 }, at(700), view)).toBe(false);
  // The passage is above the window, but the paragraph the card goes under ends in it: the text would move.
  expect(gone({ top: -200, bottom: -150 }, at(120), view)).toBe(false);
  // Or the paragraph has ended too, and its older cards, which the card goes under, are being read.
  expect(gone({ top: -200, bottom: -150 }, { top: -100, bottom: 300 }, view)).toBe(false);
  expect(gone({ top: -300, bottom: -250 }, at(40), view)).toBe(true);
  // In the middle of a paragraph longer than the window: the card goes under it, out of sight.
  expect(gone({ top: -300, bottom: -250 }, at(900), view)).toBe(true);
  expect(gone({ top: 640, bottom: 700 }, at(900), view)).toBe(true);
  // A page just turned to is new to the eye: it may come with the card in it.
  expect(gone({ top: -200, bottom: -150 }, null, view)).toBe(true);
  expect(gone({ top: 40, bottom: 90 }, null, view)).toBe(false);
});

it("should keep a line where it is as a card takes its place in the text above it", () => {
  const scrollBy = vi.fn();
  const style = { removeProperty: vi.fn(), overflowAnchor: "" };
  vi.stubGlobal("window", { scrollBy });
  vi.stubGlobal("document", { documentElement: { style, dataset: {} } });
  vi.stubGlobal("requestAnimationFrame", (run: () => void) => run());
  let top = 300;
  const line = () => ({ top, bottom: top + 20 });
  holdStill(() => { top = 720; }, line);
  expect(scrollBy).toHaveBeenCalledExactlyOnceWith({ top: 420, behavior: "instant" });
  // Under the line nothing above it changes: not a scroll by nothing either, which would stop one on its way.
  holdStill(() => {}, line);
  expect(scrollBy).toHaveBeenCalledTimes(1);
  expect(style.removeProperty).toHaveBeenCalledWith("overflow-anchor");
});
