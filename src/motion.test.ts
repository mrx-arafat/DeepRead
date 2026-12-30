import { afterEach, describe, expect, it, vi } from "vitest";
import { isFreshNote, takeFreshNote, markFreshNote } from "./reader/freshNote.ts";
import { scrollBehavior } from "./motion.ts";

function stubReducedMotion(reduce: boolean): void {
  vi.stubGlobal("window", { matchMedia: (query: string) => ({ matches: reduce && query === "(prefers-reduced-motion: reduce)" }) });
}

afterEach(() => vi.unstubAllGlobals());

describe("scrollBehavior", () => {
  it("should be auto when the reader prefers reduced motion", () => {
    stubReducedMotion(true);
    expect(scrollBehavior()).toBe("auto");
  });

  it("should be smooth otherwise", () => {
    stubReducedMotion(false);
    expect(scrollBehavior()).toBe("smooth");
  });
});

describe("takeFreshNote", () => {
  it("should be true once for a marked note and false for an unmarked one", () => {
    markFreshNote("n1");
    // A look does not use the mark up.
    expect(isFreshNote("n1")).toBe(true);
    expect(takeFreshNote("n1")).toBe(true);
    expect(isFreshNote("n1")).toBe(false);
    expect(takeFreshNote("n1")).toBe(false);
    expect(takeFreshNote("loaded")).toBe(false);
  });
});
