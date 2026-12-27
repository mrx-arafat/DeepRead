import type { BookDetail, Note } from "../../shared/types.ts";
import { plainAnswer } from "./ask/askText.ts";
import { kept } from "../../shared/notes.ts";

type ExportInput = {
  book: Pick<BookDetail, "title" | "author" | "chapters">;
  entries: readonly Note[];
  selectedIds: ReadonlySet<string>;
};

function escapeMarkdown(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replace(/[\\`*_{}\[\]()#+\-.!|]/g, "\\$&");
}

function singleLine(value: string): string {
  return escapeMarkdown(value.replace(/\s+/g, " ").trim());
}

function body(value: string): string {
  return escapeMarkdown(value.replace(/\r\n?/g, "\n"));
}

function quote(value: string): string {
  return body(value)
    .split("\n")
    .map((line) => `> ${line}`)
    .join("\n");
}

/** Format selected reader-owned notebook material as a standalone Markdown document. */
export function exportNotebookMarkdown({ book, entries, selectedIds }: ExportInput): string {
  const chapters = new Map(book.chapters.map((chapter) => [chapter.id, chapter.title]));
  const lines = [`# ${singleLine(book.title)}`, ...(book.author ? [`By ${singleLine(book.author)}`] : []), ""];
  let lastChapter: string | null = null;

  for (const entry of entries) {
    if (!selectedIds.has(entry.id)) continue;
    if (!kept(entry)) continue;

    if (entry.chapterId !== lastChapter) {
      lines.push(`## ${singleLine(chapters.get(entry.chapterId) ?? entry.chapterId)}`, "");
      lastChapter = entry.chapterId;
    }

    const offset = "offset" in entry && typeof entry.offset === "number" ? entry.offset : "not recorded";
    const location = `Source: chapter: ${singleLine(entry.chapterId)}; block: ${singleLine(entry.blockId)}; offset: ${offset}`;
    if (entry.mode === "highlight") {
      lines.push("### Highlight", "", "Book quote:", quote(entry.quote), "", location, "");
    } else if (entry.mode === "bookmark") {
      lines.push("### Bookmark", "", "Book quote:", quote(entry.quote), "", location, "");
    } else if (entry.mode === "reflection") {
      // A thought about the chapter as a whole has no passage to quote.
      lines.push("### Reader reflection", "", ...(entry.quote ? ["Book quote:", quote(entry.quote), ""] : []), "Reader's words:", body(entry.text), "", location, "");
    } else if (entry.mode === "ask") {
      // A question about the chapter as a whole has no passage to quote.
      lines.push("### Saved question", "", ...(entry.quote ? ["Book quote:", quote(entry.quote), ""] : []));
      for (const turn of entry.turns) {
        // Another model's answer to the same question goes under the question it shares.
        if (!turn.again) lines.push("Reader's question:", body(turn.question), "");
        lines.push(turn.by ? `AI answer (${singleLine(turn.by.name)}):` : "AI answer:", body(plainAnswer(turn.answer)), "");
        // The lines the answer stands on are the book's own words, each with where it is.
        for (const source of turn.sources) {
          lines.push(`Book quote (chapter: ${singleLine(source.chapterId)}; block: ${singleLine(source.blockId)}; offset: ${source.offset}):`, quote(source.quote), "");
        }
      }
      lines.push(location, "");
    } else {
      lines.push("### Saved AI answer", "", "Book quote:", quote(entry.quote), "", "AI answer:", body(entry.savedAnswer!), "", location, "");
    }
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
