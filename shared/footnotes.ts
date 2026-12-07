import type { Block } from "./types.ts";

export type NoteRef = NonNullable<Block["noteRefs"]>[number];

/** Read marker ranges from left to right. Malformed ranges must never duplicate or remove source text. */
export function noteRefsIn(block: Block): NoteRef[] {
  const refs = (block.noteRefs ?? []).filter(({ start, end, target }) =>
    Boolean(target) && Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= block.text.length
  ).sort((a, b) => a.start - b.start);
  let previousEnd = 0;
  return refs.filter((ref, i) => {
    const next = refs[i + 1];
    const overlaps = ref.start < previousEnd || (next && ref.end > next.start);
    previousEnd = Math.max(previousEnd, ref.end);
    return !overlaps;
  });
}

/** Silence linked markers with an equal number of spaces so speech boundaries still address the printed text. */
export function textForListening(block: Block): string {
  if (!block.noteRefs?.length) return block.text;
  let text = "";
  let from = 0;
  for (const { start, end } of noteRefsIn(block)) {
    if (!/^(?:[\d⁰¹²³⁴⁵⁶⁷⁸⁹]{1,3}|[*†‡§])$/u.test(block.text.slice(start, end))) continue;
    text += block.text.slice(from, start) + " ".repeat(end - start);
    from = end;
  }
  return text + block.text.slice(from);
}
