import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CORE, faviconHref, faviconSvg, MIDDLE, OUTER } from "./favicon.ts";

describe("faviconSvg", () => {
  it("should draw the same mark on each theme's own ground", () => {
    expect(faviconSvg("light")).toContain('fill="#17130e"');
    expect(faviconSvg("sepia")).toContain('fill="#2b1f14"');
    expect(faviconSvg("dark")).toContain('fill="#0e0c09"');
    for (const theme of ["light", "sepia", "dark"] as const) {
      for (const path of [OUTER, MIDDLE, CORE]) expect(faviconSvg(theme)).toContain(path);
    }
  });

  it("should be a data address a link can point to, that decodes back to the drawing", () => {
    const href = faviconHref("dark");
    expect(href.startsWith("data:image/svg+xml,")).toBe(true);
    expect(decodeURIComponent(href.slice("data:image/svg+xml,".length))).toBe(faviconSvg("dark"));
  });

  it("should draw the same three levels as the file the page starts with, so the two cannot drift apart", () => {
    const file = readFileSync(new URL("../public/favicon.svg", import.meta.url), "utf8");
    for (const path of [OUTER, MIDDLE, CORE]) expect(file).toContain(path);
  });
});
