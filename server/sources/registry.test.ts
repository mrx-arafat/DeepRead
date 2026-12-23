// Which sources the server offers, and how a configured one is kept honest.
import { describe, expect, it, vi } from "vitest";
import { gutenberg, loadSources } from "./registry.ts";

describe("loadSources", () => {
  it("always offers Project Gutenberg, whose ids are the numbers the featured list already uses", () => {
    const sources = loadSources({});
    expect([...sources.keys()]).toEqual(["gutenberg"]);
    const g = sources.get("gutenberg")!;
    expect(g).toMatchObject({ name: "gutenberg", displayName: "Whole catalogue", provider: "Project Gutenberg" });
    void gutenberg; // gutenberg() is loadSources' own ingredient; named here so the import is not lost.
  });

  it("adds a configured OPDS library on top", () => {
    const sources = loadSources({
      DEEPREAD_OPDS_SOURCES: JSON.stringify([
        { name: "standardebooks", displayName: "Standard Ebooks", url: "https://standardebooks.org/feeds/opds/", searchPath: "?query={query}", licence: "CC0" },
      ]),
    });
    expect([...sources.keys()]).toEqual(["gutenberg", "standardebooks"]);
    expect(sources.get("standardebooks")?.displayName).toBe("Standard Ebooks");
  });

  it("skips, with a note, anything that is not a plain https source on the open internet", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const sources = loadSources({
        DEEPREAD_OPDS_SOURCES: JSON.stringify([
          { name: "intruder", url: "http://192.168.1.10/feeds/" },
          { name: "SHOUTY", url: "https://fine.example/feeds/" },
          { name: "broken json next", url: ":::" },
          "just a string",
        ]),
      });
      expect([...sources.keys()]).toEqual(["gutenberg"]);
      expect(warn).toHaveBeenCalledTimes(4);
    } finally {
      warn.mockRestore();
    }
  });

  it("ignores configuration that is not JSON", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      expect([...loadSources({ DEEPREAD_OPDS_SOURCES: "{oops" }).keys()]).toEqual(["gutenberg"]);
      expect(warn).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});
