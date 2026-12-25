import { Router } from "wouter";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { ReviewWait } from "./ReviewWait.tsx";

it("shows how far the check is and lets only the owner end it", () => {
  const props = { book: { id: "one", title: "My book", author: null, hasCover: false }, review: { state: "running" as const, done: 2, total: 12 }, onReady: () => {} };
  const owner = renderToStaticMarkup(<Router ssrPath="/"><ReviewWait {...props} shared={false} /></Router>);
  expect(owner).toContain("Page 3 of 12");
  expect(owner).toContain('aria-valuenow="2"');
  expect(owner).toContain("Read now");
  expect(renderToStaticMarkup(<Router ssrPath="/"><ReviewWait {...props} shared /></Router>)).not.toContain("Read now");
});

it("claims no progress before the pages are chosen", () => {
  const props = { book: { id: "one", title: "My book", author: null, hasCover: false }, review: { state: "queued" as const, done: 0, total: 0 }, onReady: () => {} };
  const html = renderToStaticMarkup(<Router ssrPath="/"><ReviewWait {...props} shared={false} /></Router>);
  expect(html).toContain('role="progressbar"');
  expect(html).not.toContain("aria-valuenow");
});
