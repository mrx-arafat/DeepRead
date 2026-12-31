import { createRef } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { framePage } from "./framePage.ts";
import { LibrarySidebar } from "./LibrarySidebar.tsx";

describe("the library's frame", () => {
  it("should hold every page beside the shelf, and the shelf at any other address", () => {
    const pages = ["/", "/collections", "/words", "/connections", "/reading", "/sharing", "/Sharing/", "/admin", "/edition/walden-1", "/edition/"].map(
      (path) => framePage(path).page,
    );
    expect(pages).toEqual(["shelf", "shelf", "words", "connections", "reading", "sharing", "sharing", "admin", "edition", "shelf"]);
    expect(framePage("/edition/walden-1")).toEqual({ page: "edition", bookId: "walden-1" });
  });

  it("should keep the way back to the shelf beside another page, with no made-up counts before the books are known", () => {
    const html = renderToStaticMarkup(
      <Router ssrPath="/sharing">
        <LibrarySidebar
          filters={[{ value: "all", label: "All books" }]}
          selected={null}
          selectedRef={createRef()}
          onSelect={() => {}}
          count={() => null}
          words={null}
          connections={null}
          ownReading
          page="sharing"
        >
          {null}
        </LibrarySidebar>
      </Router>,
    );
    expect(html).toContain('<p class="library-brand"><a href="/">');
    expect(html).toContain("All books");
    // The way to Your reading ends with its name: no number stands beside it.
    expect(html).toContain("Your reading</a>");
    expect(html).not.toContain("<h1");
    expect(html).not.toMatch(/>\d+</);
  });
});
