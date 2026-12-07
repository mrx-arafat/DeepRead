import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { BookMenu, menuOpensAbove } from "./BookMenu.tsx";

describe("More actions placement", () => {
  it.each([
    { triggerTop: 810, triggerBottom: 854, panelHeight: 98, viewportHeight: 900, above: true },
    { triggerTop: 770, triggerBottom: 814, panelHeight: 98, viewportHeight: 844, above: true },
    { triggerTop: 300, triggerBottom: 344, panelHeight: 98, viewportHeight: 900, above: false },
  ])("keeps both actions visible at $viewportHeight px", ({ triggerTop, triggerBottom, panelHeight, viewportHeight, above }) => {
    expect(menuOpensAbove(triggerTop, triggerBottom, panelHeight, viewportHeight)).toBe(above);
  });
});


// Render the disclosure open to check the native download link on each kind of shelf.
vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return { ...react, useState: () => [true, () => {}] };
});

it("offers Download EPUB only on the owner's shelf", () => {
  const render = (shared: boolean) => renderToStaticMarkup(createElement(BookMenu, {
    bookId: "my-book", title: "My Book", shared, disabled: false, triggerRef: { current: null },
    pinned: false, onPin: () => {}, onRemove: () => {},
  }));
  const owned = render(false);
  expect(owned).toContain("Download EPUB");
  expect(owned).toContain('href="/api/books/my-book/export.epub"');
  expect(owned).toContain('download=""');
  expect(render(true)).not.toContain("Download EPUB");
});
