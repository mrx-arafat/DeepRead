import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { paceHint, SpeedSettings } from "./SpeedSettings.tsx";

// The group saves a choice and reads the runs kept in this browser: neither has a page to work on here.
vi.mock("../../prefs.ts", () => ({ setPrefs: () => {} }));
vi.mock("./practice.ts", () => ({ useSpeedRuns: () => [], ownSpeed: () => null }));

const panel = { start: (): boolean => true, measure: (): boolean => true };
const settings = (mode: "normal" | "pacer" | "skim" | "flash", pace = 300): string => renderToStaticMarkup(<SpeedSettings mode={mode} pace={pace} speed={panel} />);

/** The radio for one way of reading, as it is written in the page. */
const radio = (html: string, mode: string): string => new RegExp(`<input[^>]*value="${mode}"[^>]*>`).exec(html)?.[0] ?? "";

describe("SpeedSettings", () => {
  // These tests run where nothing can be marked on a page, as in a browser without CSS.highlights.
  it("should keep Pacer and Skim from being chosen where the page cannot be marked, say why in words, and leave Flash", () => {
    const html = settings("pacer");
    expect(radio(html, "pacer")).toContain("disabled");
    expect(radio(html, "skim")).toContain("disabled");
    expect(radio(html, "flash")).not.toContain("disabled");
    // A choice kept from a browser that could show it is not on in this one.
    expect(radio(html, "normal")).toContain("checked");
    expect(html).toContain("Pacer and Skim need a newer browser.");
    expect(html).not.toContain("Start here");
  });

  it("should offer the speed and both ways to start once a timed way of reading is chosen", () => {
    const html = settings("flash");
    expect(html).toMatch(/<b>300<\/b> words a minute/);
    expect(html).toMatch(/Start here.*Find my speed.*Your practice/s);
    expect(settings("normal")).not.toContain("Find my speed");
  });
});

describe("paceHint", () => {
  it("should set the speed against the reader's own, and warn of a speed too fast to take everything in", () => {
    expect(paceHint(300, 250)).toBe("Your own speed is 250. This is 20% faster.");
    expect(paceHint(200, 250)).toBe("Your own speed is 250. This is 20% slower.");
    expect(paceHint(250, 250)).toBe("Your own speed is 250.");
    expect(paceHint(300, null)).toBe("Find my speed shows how fast you read now.");
    expect(paceHint(500, 250)).toBe("This fast, expect to catch only the main points.");
  });
});
