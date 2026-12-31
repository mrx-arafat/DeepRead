import type { Block } from "../../shared/types.ts";

export type QuotePiece = {
  blockId: string;
  span: { start: number; end: number };
};

/** Match actual block text before interpreting a newline as a boundary: code can contain its own newlines. */
export function matchQuoteAt(
  blocks: Block[],
  at: number,
  quote: string,
  offset: number,
): QuotePiece[] | null {
  const block = blocks[at];
  if (
    !block ||
    !quote ||
    !Number.isInteger(offset) ||
    offset < 0 ||
    offset >= block.text.length
  )
    return null;
  if (block.text.startsWith(quote, offset)) {
    return [
      {
        blockId: block.id,
        span: { start: offset, end: offset + quote.length },
      },
    ];
  }
  const suffix = block.text.slice(offset);
  if (!quote.startsWith(suffix)) return null;
  const rest = quote.slice(suffix.length);
  const boundary = /^\s*\n\s*/.exec(rest)?.[0];
  if (!boundary) return null;
  // Try the literal block separator first, preserving indentation at the beginning of the next code block.
  // Older selections use blank lines and surrounding spaces between paragraphs, so accept those too.
  const separators = rest.startsWith("\n")
    ? [...new Set(["\n", boundary])]
    : [boundary];
  for (const separator of separators) {
    const next = matchQuoteAt(blocks, at + 1, rest.slice(separator.length), 0);
    if (next)
      return [
        { blockId: block.id, span: { start: offset, end: block.text.length } },
        ...next,
      ];
  }
  return null;
}

/**
 * Where a quote the reader selected sits, starting in block `blockId`: one span in each block it covers, none if it
 * is not there. `offset`, where it starts in that block when known, tells apart the same words said twice there.
 */
export function quoteSpans(blocks: Block[], blockId: string, quote: string, offset?: number): QuotePiece[] {
  // Figures have no selectable text and contribute no line to a copied multi-block passage.
  blocks = blocks.filter((block) => block.type !== "image" && block.text.trim() !== "");
  let at = blocks.findIndex((block) => block.id === blockId);
  const text = blocks[at]?.text ?? "";
  const whole = offset !== undefined && text.startsWith(quote, offset) ? offset : text.indexOf(quote);
  if (whole !== -1) return [{ blockId, span: { start: whole, end: whole + quote.length } }];
  const firstLine = quote.split(/\s*\n\s*/)[0] ?? "";
  if (firstLine) {
    const start = offset !== undefined && text.startsWith(firstLine, offset) ? offset : text.indexOf(firstLine);
    const match = matchQuoteAt(blocks, at, quote, start);
    if (match) return match;
  }
  // A selection over several paragraphs: the copied text breaks lines between them. It runs from somewhere in the
  // first paragraph to its end, over whole ones, into the start of the last. A note card in between came along too.
  const [first = "", ...rest] = quote.split(/\s*\n\s*/);
  if (!first || !text.endsWith(first)) return [];
  const spans = [{ blockId, span: { start: text.length - first.length, end: text.length } }];
  for (const part of rest) {
    const next = blocks[at + 1];
    if (!part || !next?.text.startsWith(part)) continue;
    spans.push({ blockId: next.id, span: { start: 0, end: part.length } });
    at += 1;
  }
  return spans;
}
