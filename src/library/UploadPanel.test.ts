import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Router } from "wouter";
import { titleFromFileName, UploadPanel } from "./UploadPanel.tsx";

describe("the finished upload card", () => {
  const card = (unreadPages?: number[]) => renderToStaticMarkup(createElement(Router, { ssrPath: "/", children: createElement(UploadPanel, {
    upload: { fileName: "walden.pdf", size: 1, sent: 1, phase: "ready", startedAt: 0, readyAt: 1, book: { id: "b", title: "Walden", author: null, hasCover: false, unreadPages, pageLabels: { 41: "29", 44: "32", 45: "33" } } },
    onCancel: () => {}, onOpen: () => {}, onClose: () => {},
  }) }));

  it("should wait for the reader and name the pages that could not be read", () => {
    const html = card([41, 44, 45]);
    expect(html).toContain("In your library. Pages 29, 32 and 33 could not be read. The book has links to the original pages in their place.");
    expect(html).not.toMatch(/Stay here|Opening in/);
  });

  it("should open the book by itself when every page was read", () => {
    expect(card()).toMatch(/Stay here.*Opening in/s);
  });
});

describe("titleFromFileName", () => {
  it("should read a file name as the title the book goes by", () => {
    expect(titleFromFileName("Mastering_Mind_Games.pdf")).toBe("Mastering Mind Games");
    expect(titleFromFileName("My_Book.EPUB")).toBe("My Book");
    expect(titleFromFileName("Meditations.PDF")).toBe("Meditations");
    expect(titleFromFileName("The Art of War.pdf")).toBe("The Art of War");
  });

  it("should tidy runs of underscores and spaces, and the ends", () => {
    expect(titleFromFileName("  The__Art_ _of   War  .pdf")).toBe("The Art of War");
    expect(titleFromFileName("a\t\nb.pdf")).toBe("a b");
  });

  it("should take off only the final .pdf, keeping other dots and a name with no extension as it is", () => {
    expect(titleFromFileName("Vol. 2 - Notes v1.2.pdf")).toBe("Vol. 2 - Notes v1.2");
    expect(titleFromFileName("report.pdf.pdf")).toBe("report.pdf");
    expect(titleFromFileName("My Book")).toBe("My Book");
    expect(titleFromFileName("notes.pdf.txt")).toBe("notes.pdf.txt");
    expect(titleFromFileName("pdf")).toBe("pdf");
  });

  it("should keep names in any script and the accents in them", () => {
    expect(titleFromFileName("সাহিত্য_সংকলন.pdf")).toBe("সাহিত্য সংকলন");
    expect(titleFromFileName("Les_Misérables.pdf")).toBe("Les Misérables");
    expect(titleFromFileName("戦争と平和.pdf")).toBe("戦争と平和");
  });

  it("should fall back to the file name when nothing is left of it", () => {
    expect(titleFromFileName(".pdf")).toBe(".pdf");
    expect(titleFromFileName("___.pdf")).toBe("___.pdf");
    expect(titleFromFileName("")).toBe("");
  });

  it("should not cut a very long name", () => {
    const long = `${"word_".repeat(400)}end.pdf`;
    expect(titleFromFileName(long)).toBe(`${"word ".repeat(400)}end`);
  });
});
