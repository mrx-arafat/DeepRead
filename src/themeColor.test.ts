import { describe, expect, it } from "vitest";
import { THEME_COLORS, themeColor } from "./themeColor.ts";

describe("themeColor", () => {
  it("should give each theme its own paper colour", () => {
    expect(themeColor("light", true)).toBe(THEME_COLORS.light);
    expect(themeColor("sepia", false)).toBe(THEME_COLORS.sepia);
    expect(themeColor("dark", false)).toBe(THEME_COLORS.dark);
  });

  it("should follow the device's scheme before a theme is set, or for one it does not know", () => {
    expect(themeColor(undefined, true)).toBe(THEME_COLORS.dark);
    expect(themeColor(undefined, false)).toBe(THEME_COLORS.light);
    expect(themeColor("toString", true)).toBe(THEME_COLORS.dark);
  });
});
