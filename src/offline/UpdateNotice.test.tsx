import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { meantForBar, UpdateNotice } from "./UpdateNotice.tsx";

describe("the notice of a new version", () => {
  it("should keep its status region on the page before there is anything to say, so its first words are heard", () => {
    expect(renderToStaticMarkup(<UpdateNotice />)).toBe('<div role="status"></div>');
  });

  it("should let go only a pointer's press in the first moment, never a key's or a screen reader's", () => {
    expect(meantForBar(1, 100)).toBe(true);
    expect(meantForBar(1, 600)).toBe(false);
    expect(meantForBar(0, 100)).toBe(false);
  });
});
