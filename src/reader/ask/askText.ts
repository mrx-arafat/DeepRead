// The text of an answer: where its sources stand, which line is not from the book, and what a key in the box means.

// "[[1]]" is where source 1 stands. With the spaces before it, so taking a mark away leaves the sentence as it was.
const MARK = /[ \t]*\[\[(\d+)\]\]/g;
// A colon, plain or full width, with the spaces round it, that stands directly before a mark.
const COLON_TO_MARK = /[ \t]*[:\uFF1A][ \t]*(?=\[\[\d+\]\])/g;
// What ends a sentence: . ! ? the Bangla and Hindi danda, and the full-width ones.
const STOP = "[.!?\\u0964\\u3002\\uFF0E\\uFF01\\uFF1F]";
// A stop, a mark or a group of marks, and a second stop right after them (but not the first dot of "...").
const STOP_TWICE = new RegExp(`(${STOP}[ \\t]*\\[\\[\\d+\\]\\](?:[ \\t]*\\[\\[\\d+\\]\\])*)[ \\t]*${STOP}(?!${STOP})`, "g");
const OUTSIDE_LABEL = "**Outside the book:**";
// "**Outside the book:** text" or "**Outside the book**: text", as RichText reads a label, or the plain words: the
// helper does not always make them bold.
const OUTSIDE = /^(?:\*\*Outside the book(?::\*\*|\*\*:)|Outside the book:)\s*(.*)$/i;
const LIST_ITEM = /^[-*\u2022]\s+(.*)$/;

/**
 * The answer without what the helper leaves round a mark, which shows once the quoted line is a small number, or gone.
 * A colon that only leads to a mark ("his dark mood: [[1]].") goes; one with words after it stays. And where the words
 * before a mark already end their sentence, the second stop after the mark goes ("ends here. [[1]]. Next").
 */
function tidyAtMarks(answer: string): string {
  return answer.replace(COLON_TO_MARK, " ").replace(STOP_TWICE, "$1");
}

/** The answer as plain words, with no marks and no bold, for the Notebook's search, its export and what a screen reader is told. */
export function plainAnswer(answer: string): string {
  return tidyAtMarks(answer)
    .replace(MARK, "")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/^[ \t]+|[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** The answer as the card keeps and sets it: only the marks that have a source (`sources` is how many there are), and tidy round them. */
export function knownMarks(answer: string, sources: number): string {
  return tidyAtMarks(answer).replace(MARK, (mark, n: string) => (Number(n) >= 1 && Number(n) <= sources ? mark : ""));
}

/** The numbers of the lines of the book whose marks stand in the answer so far, each once, in the order they come. */
export function marksIn(answer: string, sources: number): number[] {
  const numbers = new Set<number>();
  for (const [, n] of answer.matchAll(MARK)) if (Number(n) >= 1 && Number(n) <= sources) numbers.add(Number(n));
  return [...numbers];
}

/** A line of an answer: its words, and the number of a source where its mark stands. */
export type AskLine = { kind: "text" | "item" | "outside"; pieces: (string | number)[] };

/** A line of an answer cut at its marks. */
export function pieces(text: string, sources: number): (string | number)[] {
  return knownMarks(text, sources)
    .split(/\[\[(\d+)\]\]/)
    .map((part, at) => (at % 2 === 1 ? Number(part) : part))
    .filter((part) => part !== "");
}

/**
 * An answer line by line, for the card to set: a paragraph, a list item, or what the helper knows from outside the book.
 * Only the line that starts with the label is from outside: the next line is the book's again. `sources` is how many
 * sources the answer has, and a mark past them is left out.
 */
export function answerLines(answer: string, sources: number): AskLine[] {
  const lines: AskLine[] = [];
  for (const raw of answer.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const outside = OUTSIDE.exec(line);
    const item = LIST_ITEM.exec(line);
    if (outside) lines.push({ kind: "outside", pieces: pieces(outside[1] ?? "", sources) });
    // The label while it is still being written ("**Outside the bo") is shown as the label already, not as bold words.
    else if (line.length > 2 && OUTSIDE_LABEL.toLowerCase().startsWith(line.toLowerCase())) lines.push({ kind: "outside", pieces: [] });
    else if (item) lines.push({ kind: "item", pieces: pieces(item[1] ?? "", sources) });
    else lines.push({ kind: "text", pieces: pieces(line, sources) });
  }
  return lines;
}

type BoxKey = { key: string; shiftKey: boolean; keyCode: number; nativeEvent: { isComposing: boolean } };

/**
 * What a key pressed in the box asks for: Enter sends, Shift+Enter makes a line, Escape leaves. Nothing while an input
 * method is composing a word (a Bangla or Japanese keyboard): its Enter and Escape belong to it. Safari reports the
 * Enter that ends a composition as not composing, with the key code 229.
 */
export function boxKey(event: BoxKey): "send" | "leave" | null {
  if (event.nativeEvent.isComposing || event.keyCode === 229) return null;
  if (event.key === "Enter") return event.shiftKey ? null : "send";
  return event.key === "Escape" ? "leave" : null;
}
