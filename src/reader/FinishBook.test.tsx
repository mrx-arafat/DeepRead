import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { FinishBook } from "./FinishBook.tsx";

describe("FinishBook", () => {
  it("should offer to mark a book that is being read as finished", () => {
    for (const status of ["reading", "saved"] as const) {
      const html = renderToStaticMarkup(<FinishBook bookId="b" status={status} />);
      expect(html).toContain("Mark as finished");
      expect(html).not.toContain("Undo");
    }
  });

  it("should say a finished book is finished, and offer to take that back", () => {
    const html = renderToStaticMarkup(<FinishBook bookId="b" status="finished" />);
    expect(html).toContain("Marked as finished");
    expect(html).toContain("Undo");
    expect(html).not.toContain("Mark as finished");
  });
});
