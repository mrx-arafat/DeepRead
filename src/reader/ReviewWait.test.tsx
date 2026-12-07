import { Router } from "wouter";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReviewWait } from "./ReviewWait.tsx";

it("shows the live page count and gives the owner the option to cancel", () => {
  const props = { bookId: "one", title: "My book", review: { state: "running" as const, done: 12, total: 40 }, onReady: () => {} };
  const owner = renderToStaticMarkup(<Router ssrPath="/"><ReviewWait {...props} shared={false} /></Router>);
  expect(owner).toContain("Improving text, 12 of 40 pages");
  expect(owner).toContain("Read now without waiting");
  expect(renderToStaticMarkup(<Router ssrPath="/"><ReviewWait {...props} shared /></Router>)).not.toContain("Read now without waiting");
});
