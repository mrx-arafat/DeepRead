import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// Safari before iOS 16.4 cannot read a regex lookbehind, and one of them anywhere in a file stops the whole file from
// loading: an old iPhone then shows "DeepRead is not reachable" instead of the book. The build cannot translate them.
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
