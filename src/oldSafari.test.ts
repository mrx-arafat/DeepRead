import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { CrashScreen } from "./CrashScreen.tsx";
import { overlayOpen } from "./overlayOpen.ts";

// Safari before iOS 16.4 cannot read a regex lookbehind, and one of them anywhere in a file stops the whole file from
// loading: an old iPhone then shows "DeepRead is not answering" instead of the book. The build cannot translate them.
const sources = (folder: string): string[] =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name))
    .map((name) => join(folder, name));

describe("code the browser loads", () => {
  it("should use no regex lookbehind, which old iPhones cannot read", () => {
    const found = [...sources("src"), ...sources("shared")].filter((file) => /\(\?<[=!]/.test(readFileSync(file, "utf8")));
    expect(found).toEqual([]);
  });
});

describe("colours the browser mixes", () => {
  it("should stand behind @supports, for before iOS 16.2 a mix with a var() in it takes the plain line above away as well", () => {
    const sheets = readdirSync("src", { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith(".css"));
    const bare = sheets.flatMap((name) => {
      const css = readFileSync(join("src", name), "utf8").replace(/\/\*[^]*?\*\//g, "");
      // Painted text, ::highlight(), came to Safari after the mix did.
      const known = css.replace(/@supports \(color: color-mix[^{]*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, "").replace(/::highlight\([^{]*\{[^}]*\}/g, "");
      return known.split(/[;{}]/).filter((line) => line.includes("color-mix(")).map((line) => `${name}: ${line.trim()}`);
    });
    expect(bare).toEqual([]);
  });
});

describe("on Safari before iOS 17", () => {
  it("should still tell whether a dialog is open, though :popover-open makes the query throw", () => {
    const dialog = {};
    vi.stubGlobal("document", {
      querySelector: (selector: string) => {
        if (selector.includes(":popover-open")) throw new SyntaxError("not a valid selector");
        return dialog;
      },
    });
    expect(overlayOpen()).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("a page that fails to draw", () => {
  it("should keep the reason it failed, to show in place of a blank screen", () => {
    expect(CrashScreen.getDerivedStateFromError(new TypeError("x.showPopover is not a function"))).toEqual({
      message: "TypeError: x.showPopover is not a function",
    });
  });
});
