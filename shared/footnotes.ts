import type { Block } from "./types.ts";

export type NoteRef = NonNullable<Block["noteRefs"]>[number];

/**
 * Read marker ranges from left to right. Malformed ranges must never duplicate or remove source text. One with no
 * target is a number the book raises and no note was found for: it is shown raised and opens nothing.
 */
export function markersIn(block: Block): NoteRef[] {
  const refs = (block.noteRefs ?? []).filter(({ start, end }) =>
    Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= block.text.length
  ).sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  return refs.filter((ref, i) => {
    const next = refs[i + 1];
    const overlaps = ref.start < previousEnd || (next && ref.end > next.start);
    previousEnd = Math.max(previousEnd, ref.end);
    return !overlaps;
  });
}

/** The markers that open a note. */
export const noteRefsIn = (block: Block): NoteRef[] => markersIn(block).filter((ref) => ref.target);

/** Silence linked markers with an equal number of spaces so speech boundaries still address the printed text. */
export function textForListening(block: Block): string {
  if (!block.noteRefs?.length) return block.text;
  let text = "";
  let from = 0;
  for (const { start, end } of noteRefsIn(block)) {
    if (!/^(?:[\d⁰¹²³⁴⁵⁶⁷⁸⁹\u09e6-\u09ef]{1,3}|[*†‡§])$/u.test(block.text.slice(start, end))) continue;
    text += block.text.slice(from, start) + " ".repeat(end - start);
    from = end;
  }
  return text + block.text.slice(from);
}
