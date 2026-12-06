import { describe, expect, it } from "vitest";
import { originalPageTitle } from "./OriginalPage.tsx";

describe("Original pages indicator", () => {
  it("shows the printed label alongside the physical PDF position", () => {
    expect(originalPageTitle(3, 12, { "3": "xii" })).toBe("p. xii (PDF page 3 of 12)");
    expect(originalPageTitle(4, 12, { "4": "47" })).toBe("p. 47 (PDF page 4 of 12)");
  });

  it("uses the PDF page when the printed label on that page is unknown", () => {
    expect(originalPageTitle(5, 12, { "4": "47" })).toBe("p. 5 of 12");
  });

  it("keeps the original indicator for a book without labels", () => {
    expect(originalPageTitle(1, 1)).toBe("Original page 1 of 1");
  });
});
