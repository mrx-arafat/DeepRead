// The summary after a chapter, part by part, for the page to set. The names of the parts are given to the model in recapPrompt (server/prompts.ts).
import type { AskSource } from "../../../shared/types.ts";
import type { AskLine } from "../ask/askText.ts";
import { pieces } from "../ask/askText.ts";
import { parseSections } from "../RichText.tsx";

type Words = AskLine["pieces"];
export type RecapPart =
  | { kind: "short" | "try" | "other"; name: string; lines: Words[] }
  | { kind: "points"; name: string; lines: Words[] }
  | { kind: "causes"; name: string; rows: { cause: Words; effect: Words | null }[] }
  /** Each stands with the line of the earlier chapter it points to. */
  | { kind: "links"; name: string; rows: { words: Words; source: AskSource | null }[] }
  | { kind: "who"; name: string; rows: { name: string; words: Words }[] }
  | { kind: "lines"; name: string; rows: { words: Words; source: AskSource }[] };

const KINDS: Record<string, RecapPart["kind"]> = {
  "in short": "short",
  "point by point": "points",
  "cause and effect": "causes",
  "links to earlier chapters": "links",
  "who and what": "who",
  "lines worth keeping": "lines",
  "try this": "try",
};

const ARROW = /\s*(?:=>|\u2192|\u21D2)\s*/;
// "name: who it is". A bold name may have the colon inside its stars.
const NAMED = /^(?:\*\*)?(.{1,60}?)(?:\*\*)?\s*[:\uFF1A](?:\*\*)?\s+(.+)$/;

/**
 * The parts of a summary so far. A link or a line worth keeping says that the book has certain words, so without the
 * line it points to it is left out; a link still being written waits for its line in view. A part with nothing in it is
 * left out too, except the one being written.
 */
export function recapParts(text: string, sources: AskSource[], writing: boolean): RecapPart[] {
  const cut = (line: string): Words => pieces(line, sources.length);
  /** The words of a line without its marks, and the first line of the book it points to. */
  const pointed = (line: string): { words: Words; source: AskSource | null } => {
    const all = cut(line);
    const n = all.find((piece): piece is number => typeof piece === "number");
    return { words: all.filter((piece) => typeof piece === "string"), source: n === undefined ? null : sources[n - 1] ?? null };
  };
  const sections = parseSections(text);
  return sections.flatMap((section, index): RecapPart[] => {
    const name = section.label ?? "";
    const lines = section.blocks.flatMap((block) => (block.type === "p" ? [block.text] : block.items));
    const last = writing && index === sections.length - 1;
    if (lines.length === 0 && !last) return [];
    const kind = KINDS[name.toLowerCase()] ?? "other";
    switch (kind) {
      case "causes":
        return [{ kind, name, rows: lines.map((line) => {
          const [cause = "", ...effect] = line.split(ARROW);
          return { cause: cut(cause), effect: effect.length ? cut(effect.join(" ")) : null };
        }) }];
      case "links": {
        const rows = lines.map(pointed).filter((row, at) => row.source || (last && at === lines.length - 1));
        return rows.length || last ? [{ kind, name, rows }] : [];
      }
      case "lines": {
        const rows = lines.map(pointed).filter((row): row is { words: Words; source: AskSource } => row.source !== null);
        return rows.length || last ? [{ kind, name, rows }] : [];
      }
      case "who":
        return [{ kind, name, rows: lines.map((line) => {
          const [, who, what] = NAMED.exec(line) ?? [];
          return { name: who ?? "", words: cut(what ?? line) };
        }) }];
      default:
        return [{ kind, name, lines: lines.map(cut) }];
    }
  });
}
