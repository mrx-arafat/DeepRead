import { describe, expect, it } from "vitest";
import { withSaid } from "./words.ts";

describe("spoken words in the box", () => {
  it("should come after what was typed and leave it as it was", () => {
    expect(withSaid("Why the woods", " and not the town? ", 500)).toBe("Why the woods and not the town?");
    expect(withSaid("First line.\n", "Second line.", 500)).toBe("First line.\nSecond line.");
    expect(withSaid("", "Only this.", 500)).toBe("Only this.");
    expect(withSaid("Typed", "   ", 500)).toBe("Typed");
  });

  it("should stop at the last whole word the box holds", () => {
    expect(withSaid("abc", "one two three", 11)).toBe("abc one two");
    expect(withSaid("abc", "one two three", 10)).toBe("abc one");
    expect(withSaid("abcdefghij", "one", 10)).toBe("abcdefghij");
  });
});
