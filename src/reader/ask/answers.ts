// A thread by its questions. A question may have an answer from more than one model: this tells which answers belong
// together, what each is called on the card, and which lines of the book two of them share.
import type { AskAnswerer, AskSource, AskTurn } from "../../../shared/types.ts";

/** The places in a thread of the answers to each question, question by question. */
export function askGroups(turns: readonly Pick<AskTurn, "again">[]): number[][] {
  const groups: number[][] = [];
  turns.forEach((turn, at) => {
    const group = groups[groups.length - 1];
    if (turn.again && group) group.push(at);
    else groups.push([at]);
  });
  return groups;
}

/** The thread with one more answer to its question number `question`, after the ones that question has. */
export function withAnswer<T extends Pick<AskTurn, "again">>(turns: readonly T[], answer: T, question: number): T[] {
  const group = askGroups(turns)[question];
  const at = group ? group[group.length - 1]! + 1 : turns.length;
  return [...turns.slice(0, at), answer, ...turns.slice(at)];
}

/** What an answer is called: in full, in as few words as tell it from the others, and as the letter on a tab. */
export type AnswerName = { full: string; brief: string; letter: string };

/** The fewest first words of `name` that none of the `others` starts with, or all of it. */
export function briefName(name: string, others: readonly string[]): string {
  const words = name.match(/[^\s-]+[\s-]*/g) ?? [name];
  for (let count = 1; count < words.length; count++) {
    const start = words.slice(0, count).join("").replace(/[\s-]+$/, "");
    if (!others.some((other) => other !== name && other.toLowerCase().startsWith(start.toLowerCase()))) return start;
  }
  return name;
}

/** What an answer kept before DeepRead noted who answers is called: it has no model's name. */
const UNNAMED = "First answer";

/** The names of the models that wrote these answers. The same model at two services is told apart by the service. */
export function answerNames(by: readonly (AskAnswerer | undefined)[]): AnswerName[] {
  const full = by.map((model, at) => {
    if (!model) return UNNAMED;
    const twin = by.some((other, place) => place !== at && other?.name === model.name);
    return twin && model.service ? `${model.name} (${model.service})` : model.name;
  });
  return full.map((name, at) => {
    // No model's name to cut short: in a sentence it is "the first answer", never "First".
    if (!by[at]) return { full: name, brief: "the first answer", letter: "F" };
    const brief = briefName(name, full);
    const words = brief.match(/[\p{L}\p{N}][^\s-]*/gu) ?? [brief];
    return { full: name, brief, letter: words[words.length - 1]!.charAt(0).toUpperCase() };
  });
}

/** Whether two answers stand on the same line of the book, though one may quote more of it than the other. */
export function sameLine(a: AskSource, b: AskSource): boolean {
  return a.chapterId === b.chapterId && a.blockId === b.blockId && a.offset < b.offset + b.quote.length && b.offset < a.offset + a.quote.length;
}

/** What the lines under the answer in view have in common with those of the other answers to its question. Empty where there is nothing to compare. */
export function linesInCommon(lines: readonly AskSource[], others: readonly { name: string; lines: readonly AskSource[] }[]): string {
  if (!others.some((other) => other.lines.length > 0)) return "";
  const whose = others.length !== 1 ? "another answer" : others[0]!.name === UNNAMED ? "the first answer" : `${others[0]!.name}\u2019s answer`;
  const count = lines.length;
  if (count === 0) return `The tabs under the pages are from ${others.length === 1 ? whose : "the other answers"}.`;
  const shared = lines.filter((line) => others.some((other) => other.lines.some((theirs) => sameLine(line, theirs)))).length;
  if (count === 1) return `This line is ${shared === 1 ? "also" : "not"} in ${whose}.`;
  if (shared === 0) return `None of these ${count} lines is in ${whose}.`;
  if (shared === count) return `All ${count} of these lines are also in ${whose}.`;
  return `${shared} of these ${count} lines ${shared === 1 ? "is" : "are"} also in ${whose}.`;
}
