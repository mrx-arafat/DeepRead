// A book whose text is set in a heavy face comes out of its PDF with every word marked bold. Bold means something only
// against the weight around it, so what most of the text is set in is the book's plain weight.
import type { Block, ParsedBook } from "../../shared/types.ts";

/** A heading is bold in most books, and says nothing about the weight of the text. */
const isText = (block: Block): boolean => block.type !== "heading" && block.type !== "image";
const lettersIn = (text: string): number => text.replace(/\s+/gu, "").length;

function boldLetters({ text, runs, style }: Block): number {
  if (!runs?.length) return style?.bold ? lettersIn(text) : 0;
  return runs.reduce((sum, run) => sum + (run.bold ? lettersIn(text.slice(run.start, run.end)) : 0), 0);
}

/** Takes the bold off everything but the headings, in place, when more than half of the letters outside them are bold. */
export function plainWeight<Book extends Pick<ParsedBook, "chapters">>(book: Book): Book {
  const text = book.chapters.flatMap((chapter) => chapter.blocks.filter(isText));
  const all = text.reduce((sum, block) => sum + lettersIn(block.text), 0);
  const bold = text.reduce((sum, block) => sum + boldLetters(block), 0);
  if (bold <= all / 2) return book;
  for (const { runs, style } of text) {
    if (style) delete style.bold;
    for (const run of runs ?? []) delete run.bold;
  }
  return book;
}
