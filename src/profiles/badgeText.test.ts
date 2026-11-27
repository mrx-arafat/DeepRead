import { describe, expect, it } from "vitest";
import { badgeRepeatsName } from "./badgeText.ts";

describe("badgeRepeatsName", () => {
  it("should be true when the badge is the name again, whatever its case or spacing", () => {
    expect(badgeRepeatsName("Admin", "Admin")).toBe(true);
    expect(badgeRepeatsName("Admin", " admin ")).toBe(true);
  });

  it("should be false for a badge that says something else, or none", () => {
    expect(badgeRepeatsName("Asha", "Admin")).toBe(false);
    expect(badgeRepeatsName("Asha", null)).toBe(false);
  });
});
