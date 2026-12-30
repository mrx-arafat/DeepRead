import type { Block } from "./types.ts";

const LONGEST = 40;

/** The first words of a part of a book that came without chapter names, as many as fit in the list of chapters. */
export function openingWords(blocks: Block[]): string {
  const text = blocks.find((block) => block.type !== "image" && /\p{L}\S*\s+\S/u.test(block.text))?.text.replace(/\s+/gu, " ").trim() ?? "";
  if (text.length <= LONGEST) return text;
  const cut = text.slice(0, LONGEST + 1);
  return `${(cut.includes(" ") ? cut.slice(0, cut.lastIndexOf(" ")) : cut).replace(/[\s.,;:!?\u2013\u2014-]+$/u, "")}...`;
}
