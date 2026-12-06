import type { Block } from "../../shared/types.ts";
import type { OpResult, ReviewOp } from "./types.ts";

type DiffOp = "equal" | "replace" | "delete" | "insert";
type Edit = { start: number; find: string; replace: string };

const isTextBlock = (block: Block): boolean => block.type === "paragraph" || block.type === "heading";
const normalized = (text: string): string => text.normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim();

function distanceRow(source: string, target: string): Uint32Array {
  let previous = new Uint32Array(target.length + 1);
  let current = new Uint32Array(target.length + 1);
  for (let at = 0; at <= target.length; at++) previous[at] = at;
  for (let left = 1; left <= source.length; left++) {
    current[0] = left;
    for (let right = 1; right <= target.length; right++) {
      const substitution = previous[right - 1]! + (source[left - 1] === target[right - 1] ? 0 : 1);
      current[right] = Math.min(previous[right]! + 1, current[right - 1]! + 1, substitution);
    }
    [previous, current] = [current, previous];
  }
  return previous;
}

function commonEdges(left: string, right: string) {
  const length = Math.min(left.length, right.length);
  let prefix = 0;
  let suffix = 0;
  while (prefix < length && left[prefix] === right[prefix]) prefix++;
  while (suffix < length - prefix && left[left.length - suffix - 1] === right[right.length - suffix - 1]) suffix++;
  return { prefix, suffix };
}

function similarity(oldText: string, newText: string): number {
  const left = normalized(oldText);
  const right = normalized(newText);
  if (left === right) return 1;
  if (!left.length || !right.length) return 0;
  const { prefix, suffix } = commonEdges(left, right);
  const source = left.slice(prefix, left.length - suffix);
  const target = right.slice(prefix, right.length - suffix);
  const distance = distanceRow(source, target)[target.length]!;
  return 1 - distance / Math.max(left.length, right.length);
}

function reverseUnits(text: string): string {
  let result = "";
  for (let at = text.length - 1; at >= 0; at--) result += text[at];
  return result;
}

// Split the shortest edit path at the middle source character. Two rows of scores
// suffice at each split, even for paragraphs with many inline styles.
function alignInto(oldText: string, newText: string, output: DiffOp[]): void {
  if (oldText.length === 0) {
    for (let at = 0; at < newText.length; at++) output.push("insert");
    return;
  }
  if (newText.length === 0) {
    for (let at = 0; at < oldText.length; at++) output.push("delete");
    return;
  }
  if (oldText.length === 1 || newText.length === 1) {
    const growing = oldText.length === 1;
    const longer = growing ? newText : oldText;
    const unit = growing ? oldText : newText;
    const match = longer.indexOf(unit);
    for (let at = 0; at < longer.length; at++) {
      if (at === Math.max(0, match)) output.push(match < 0 ? "replace" : "equal");
      else output.push(growing ? "insert" : "delete");
    }
    return;
  }
  const middle = Math.floor(oldText.length / 2);
  const oldLeft = oldText.slice(0, middle);
  const oldRight = oldText.slice(middle);
  const leftScores = distanceRow(oldLeft, newText);
  const rightScores = distanceRow(reverseUnits(oldRight), reverseUnits(newText));
  let split = 0;
  let best = Number.POSITIVE_INFINITY;
  for (let at = 0; at <= newText.length; at++) {
    const score = leftScores[at]! + rightScores[newText.length - at]!;
    if (score < best) {
      best = score;
      split = at;
    }
  }
  alignInto(oldLeft, newText.slice(0, split), output);
  alignInto(oldRight, newText.slice(split), output);
}

// Among equally short edits, check whether any can lose a marker or move it to
// a different copy of the same text. Each edit costs more than all the marker
// characters together. A match at its expected position costs one extra point,
// so the cheapest tie keeps the fewest marker characters at their positions.
function markersSurvive(edit: Edit, expected: Map<number, number>, distance: number): boolean {
  if (!expected.size) return true;
  const { find, replace } = edit;
  const editCost = expected.size + 1;
  let previous = new Float64Array(replace.length + 1).fill(Infinity);
  let current = new Float64Array(replace.length + 1);
  for (let j = 0; j <= Math.min(replace.length, distance); j++) previous[j] = j * editCost;
  for (let i = 1; i <= find.length; i++) {
    // A shortest path cannot stray farther than its edit count from the diagonal.
    const first = Math.max(1, i - distance);
    const last = Math.min(replace.length, i + distance);
    current[first - 1] = first === 1 ? i * editCost : Infinity;
    const expectedAt = expected.get(i - 1);
    for (let j = first; j <= last; j++) {
      const cost = find[i - 1] !== replace[j - 1] ? editCost : Number(expectedAt === j - 1);
      current[j] = Math.min(previous[j]! + editCost, current[j - 1]! + editCost, previous[j - 1]! + cost);
    }
    if (last < replace.length) current[last + 1] = Infinity;
    [previous, current] = [current, previous];
  }
  return previous[replace.length] === distance * editCost + expected.size;
}

function withMappedAnnotations(block: Block, edit: Edit, text: string): Block | string {
  if (!block.noteRefs?.length && !block.runs?.length) return { ...block, text };

  // Text outside an explicit find/replace cannot move to another occurrence.
  const { prefix, suffix } = commonEdges(edit.find, edit.replace);
  const steps: DiffOp[] = Array(edit.start + prefix).fill("equal");
  alignInto(edit.find.slice(prefix, edit.find.length - suffix), edit.replace.slice(prefix, edit.replace.length - suffix), steps);
  const tail = block.text.length - edit.start - edit.find.length + suffix;
  for (let i = 0; i < tail; i++) steps.push("equal");

  // At each old UTF-16 boundary, keep the new offset on each side of any insertion.
  const before = new Uint32Array(block.text.length + 1);
  const after = new Uint32Array(block.text.length + 1);
  let oldAt = 0;
  let newAt = 0;
  let distance = 0;
  for (const step of steps) {
    if (step !== "equal") distance++;
    if (step !== "delete") newAt++;
    if (step !== "insert") before[++oldAt] = newAt;
    after[oldAt] = newAt;
  }
  const changed = { ...block, text };
  if (block.runs) {
    const ends = new Set(block.runs.map((run) => run.end));
    changed.runs = block.runs.map((run) => ({
      ...run,
      start: ends.has(run.start) ? after[run.start]! : before[run.start]!,
      end: after[run.end]!,
    })).filter((run) => run.start < run.end);
  }
  if (block.noteRefs) {
    const expected = new Map<number, number>();
    const lost = "The edit would lose a footnote marker or make its position uncertain.";
    changed.noteRefs = [];
    for (const ref of block.noteRefs) {
      const start = after[ref.start];
      const end = before[ref.end];
      if (start === undefined || end === undefined || start >= end || text.slice(start, end) !== block.text.slice(ref.start, ref.end)) return lost;
      changed.noteRefs.push({ ...ref, start, end });
      for (let i = Math.max(ref.start, edit.start); i < Math.min(ref.end, edit.start + edit.find.length); i++) {
        expected.set(i - edit.start, start + i - ref.start - edit.start);
      }
    }
    if (!markersSurvive(edit, expected, distance)) return lost;
  }
  return changed;
}

const segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
function words(text: string): string[] {
  return Array.from(segmenter.segment(normalized(text))).filter((part) => part.isWordLike).map((part) => part.segment);
}

function textProblem(oldText: string, text: string, lowConfidence: boolean): string | undefined {
  if (!text.trim()) return "Replacement text must contain words or visible characters.";
  if (!oldText.length) return "Text cannot be invented for an empty block.";
  const ratio = text.length / oldText.length;
  if (ratio < (lowConfidence ? 0.33 : 0.5) || ratio > (lowConfidence ? 3 : 2)) return "Replacement text changes the length too much.";
  if (similarity(oldText, text) < (lowConfidence ? 0.35 : 0.6)) return "Replacement text is not similar enough to the source.";
  if (lowConfidence) {
    const known = new Set(words(oldText));
    const replacement = words(text);
    if (replacement.filter((word) => !known.has(word)).length > replacement.length / 4) return "Replacement text adds too many new words.";
  }
}

function applyOne(block: Block, op: ReviewOp, originalText: string, lowConfidence: boolean): Block | string {
  if (op.op === "flag") return block;
  if (op.op === "alt_text") {
    if (block.type !== "image" || !block.image) return "Alt text is only allowed on an image.";
    const text = op.text.trim();
    if (!text || Array.from(text).length > 400) return "Alt text must contain 1 to 400 characters.";
    return text === block.image.alt ? block : { ...block, image: { ...block.image, alt: text } };
  }
  if (!isTextBlock(block)) return "This operation is not allowed on an image, table or code block.";
  switch (op.op) {
    case "edit":
    case "fix_text": {
      let edit: Edit;
      if (op.op === "edit") {
        const start = block.text.indexOf(op.find);
        if (!op.find || start < 0 || start !== block.text.lastIndexOf(op.find)) return "Find text must occur exactly once in the block.";
        edit = { start, find: op.find, replace: op.replace };
      } else {
        edit = { start: 0, find: block.text, replace: op.text };
      }
      const text = block.text.slice(0, edit.start) + edit.replace + block.text.slice(edit.start + edit.find.length);
      if (text === block.text) return block;
      const problem = textProblem(block.text, text, lowConfidence)
        ?? (originalText !== block.text ? textProblem(originalText, text, lowConfidence) : undefined);
      return problem ?? withMappedAnnotations(block, edit, text);
    }
    case "set_role": {
      const hidden = op.role !== "content";
      if (Boolean(block.hidden) === hidden) return block;
      if (hidden) return { ...block, hidden: true };
      const { hidden: _hidden, ...content } = block;
      return content;
    }
    case "set_heading": {
      if (op.level === null) {
        if (block.type === "paragraph") return block;
        const { level: _level, ...paragraph } = block;
        return { ...paragraph, type: "paragraph" };
      }
      if (block.type === "heading" && block.level === op.level) return block;
      return { ...block, type: "heading", level: op.level };
    }
  }
}

export function applyReviewOps(
  blocks: Block[],
  ops: ReviewOp[],
  opts?: { lowConfidenceIds?: Set<string> },
): { blocks: Block[]; results: OpResult[] } {
  const current = [...blocks];
  const byId = new Map(blocks.map((block, index) => [block.id, index]));
  const results = ops.map((op): OpResult => {
    const index = byId.get(op.block);
    if (index === undefined) return { op, status: "rejected", reason: "Unknown block id." };
    const block = current[index]!;
    const next = applyOne(block, op, blocks[index]!.text, opts?.lowConfidenceIds?.has(op.block) ?? false);
    if (typeof next === "string") return { op, status: "rejected", reason: next };
    current[index] = next;
    return { op, status: next === block && op.op !== "flag" ? "skipped" : "applied" };
  });
  return { blocks: current, results };
}
