// A reader's notebook for one book as a Markdown file, made in the browser. Obsidian opens it as it is and Notion imports
// it, so it keeps to plain Markdown: neither one's own marks (callouts, ==marks==, properties) come out right in the other.
import { kept } from "../../shared/notes.ts";
import type { AskNote, BookDetail, ConnectedPassage, Connection, KeptWord, Note } from "../../shared/types.ts";
import { entriesOf } from "../words/entries.ts";
import { plainAnswer } from "./ask/askText.ts";
import { entryLabel, groupByChapter } from "./notebookEntries.ts";
import { linkBookId, passageHref } from "./passageLink.ts";

type ExportInput = {
  book: Pick<BookDetail, "id" | "title" | "author" | "chapters">;
  /** In the order they are listed (keptEntries). */
  entries: readonly Note[];
  selectedIds: ReadonlySet<string>;
  /** The reader's own lists, of every book; null while not loaded. This book's go in with a whole notebook, and not with a selection of it. */
  connections: readonly Connection[] | null;
  words: readonly KeptWord[] | null;
  /** The address of this DeepRead, and who is signed in there (null without profiles), for the links. */
  origin: string;
  me: string | null;
};

type Place = Pick<ConnectedPassage, "bookId" | "chapterId" | "blockId">;

/** Words as they are, with a backslash before what Markdown, or Obsidian's additions to it, would take for a mark. */
function escaped(text: string): string {
  return text
    .replace(/[\\`*_[\]<|~$^#]/g, "\\$&")
    .replace(/&(?=#?\w+;)/g, "\\&")
    .replace(/%{2,}|={2,}/g, (run) => run.replace(/./g, "\\$&"));
}

/** A line that stands on its own: what is a mark only at its start (a list, a quotation, a line under a heading) is not one either. */
function line(text: string): string {
  return escaped(text.trim())
    .replace(/^[-+>=]/, "\\$&")
    .replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2");
}

const oneLine = (text: string): string => escaped(text.replace(/\s+/g, " ").trim());

/** Every line where the reader or the book has it: two spaces at the end of one keep the next from joining it. */
function lines(text: string): string {
  return text
    .trim()
    .split(/\r\n?|\n/)
    .map(line)
    .map((one, at, all) => (one && all[at + 1] ? `${one}  ` : one))
    .join("\n");
}

function quotation(text: string, from = ""): string {
  return `${lines(text)}${from && ` (${from})`}`.replace(/^/gm, "> ").replace(/^> $/gm, ">");
}

/** The bold and italics the AI wrote, in text whose marks are escaped. */
function emphasised(text: string): string {
  return text
    .replace(/\\\*\\\*(\S|\S.*?\S)\\\*\\\*/g, "**$1**")
    .replace(/(^|[\s("'\u2018\u201c])\\([*_])(\S|\S.*?\S)\\\2(?!\w)/g, "$1*$3*");
}

/** An answer as its card sets it: every line a paragraph, or an item of a list. Empty when nothing is left of it. */
function answer(text: string): string {
  let all = "";
  let inList = false;
  for (const raw of text.split("\n")) {
    if (!raw.trim()) continue;
    const item = /^\s*[-*\u2022]\s+(.*)$/.exec(raw);
    const one = item ? `- ${emphasised(line(item[1] ?? ""))}` : emphasised(line(raw));
    all += `${all && (item && inList ? "\n" : "\n\n")}${one}`;
    inList = item !== null;
  }
  return all;
}

/** A reader's notebook, or what they selected of it, as one Markdown document: the same text for the same notes, whenever it is made. */
export function exportNotebookMarkdown({ book, entries, selectedIds, connections, words, origin, me }: ExportInput): string {
  const titles = new Map(book.chapters.map(({ id, title }) => [id, title]));
  // The address of the passage, as Copy link gives it, and nothing else.
  const open = ({ bookId, chapterId, blockId }: Place): string => `[open](${origin}${passageHref(linkBookId(bookId, me), chapterId, blockId)})`;
  const listed = entries.filter(kept);
  const chosen = listed.filter(({ id }) => selectedIds.has(id));

  function asked({ turns }: AskNote): string[] {
    return turns.flatMap((turn, at) => [
      // Another model's answer to the same question goes under the question it shares.
      ...(turn.again ? [] : [...(at > 0 ? ["**My question**"] : []), lines(turn.question)]),
      turn.by ? `**AI answer (${oneLine(turn.by.name)})**` : "**AI answer**",
      answer(plainAnswer(turn.answer)),
      ...turn.sources.map((source) => quotation(source.quote, `${oneLine(titles.get(source.chapterId) ?? source.chapterId)}, ${open({ ...source, bookId: book.id })}`)),
    ]);
  }

  function entry(note: Note): string[] {
    const head = (what: string): string => `**${what}** (${open({ ...note, bookId: book.id })})`;
    // What is about a chapter as a whole has no passage to quote.
    const passage = note.quote.trim() ? [quotation(note.quote)] : [];
    switch (note.mode) {
      case "highlight":
        return [head(`Highlight, ${note.color}`), ...passage];
      case "bookmark":
        return [head("Bookmark"), ...passage];
      case "reflection":
        return [head("My note"), ...passage, lines(note.text)];
      case "ask":
        return [head("My question"), ...passage, ...asked(note)];
      default:
        return [head(`AI answer: ${entryLabel(note)}`), ...passage, answer(note.savedAnswer ?? "")];
    }
  }

  function connected({ ends, why }: Connection): string[] {
    // Not toReversed: an old iPhone does not have it.
    const own = ends[0].bookId === book.id ? ends : [ends[1], ends[0]];
    return [
      ...own.map((end) => quotation(end.quote, `${end.bookId === book.id ? "" : `${oneLine(end.bookTitle)}, `}${oneLine(end.chapterTitle)}, ${open(end)}`)),
      ...(why?.trim() ? [`**Why:** ${lines(why)}`] : []),
    ];
  }

  function keptWord(word: KeptWord): string {
    const end = word.lineOffset + word.word.length;
    const parts = [word.line.slice(0, word.lineOffset), word.line.slice(word.lineOffset, end), word.line.slice(end)].map((part) => escaped(part.replace(/\s+/g, " ")));
    const meaning = [word.native, word.meaning ?? ""].filter(Boolean).map(oneLine).join("; ");
    return `- **${oneLine(word.word)}**: ${meaning ? `${meaning}. ` : ""}"${parts[0]}**${parts[1]}**${parts[2]}" (${oneLine(word.chapterTitle)}, ${open(word)})`;
  }

  const whole = chosen.length === listed.length;
  // Said in the file itself: it takes the place of one that may have had them.
  const missing = "DeepRead had not loaded these yet. Export again to have them here.";
  const pairs = connections?.filter(({ ends }) => ends.some(({ bookId }) => bookId === book.id)).flatMap((pair, at) => [...(at > 0 ? ["---"] : []), ...connected(pair)]) ?? [missing];
  const own = words && entriesOf(words.filter(({ bookId }) => bookId === book.id)).flatMap(({ records }) => records.map(keptWord)).join("\n");
  const parts = [
    `Exported from DeepRead. The links open only ${me === null ? "where this DeepRead can be opened" : "for somebody who can sign in there"}. The next export replaces this file, so keep notes of your own in another one.`,
    `# ${oneLine(book.title)}`,
    ...(book.author ? [`By ${oneLine(book.author)}`] : []),
    ...groupByChapter(chosen, book.chapters).flatMap((chapter) => [`## ${oneLine(chapter.title)}`, ...chapter.entries.flatMap(entry)]),
    ...(whole && pairs.length > 0 ? ["## Connections", ...pairs] : []),
    ...(whole && own !== "" ? ["## Words", own ?? missing] : []),
  ];
  return `${parts.filter(Boolean).join("\n\n")}\n`;
}

/** Shorter than any disk's limit, which most count in bytes: a Bangla letter is three. */
const MAX_FILE_NAME_BYTES = 200;
const graphemes = new Intl.Segmenter();
const bytes = (text: string): number => new TextEncoder().encode(text).length;

/** What a file name cannot hold on one system or another, and what breaks a link to the file in Obsidian. */
function nameable(text: string): string {
  return text.normalize("NFC").replace(/[\p{Cc}\\/:*?"<>|#^[\]]|%%/gu, " ").replace(/\s+/g, " ").replace(/^[. ]+| +$/g, "");
}

/**
 * The same for a book every time, in the book's own script, so a new export takes the place of the last one.
 * A selection has another name, or it would take the place of the whole notebook.
 */
export function notebookFileName({ title, author }: Pick<BookDetail, "title" | "author">, whole: boolean): string {
  const end = whole ? " - DeepRead.md" : " - DeepRead selection.md";
  const full = [nameable(title) || "Book", nameable(author ?? "")].filter(Boolean).join(" - ");
  let name = "";
  for (const { segment } of graphemes.segment(full)) {
    if (bytes(name + segment + end) > MAX_FILE_NAME_BYTES) break;
    name += segment;
  }
  return name.trimEnd() + end;
}

/** Gives the reader the file: in a phone's share sheet, which can put it in another app, where the sheet takes one; else as a download. */
export async function saveNotebook(name: string, markdown: string): Promise<void> {
  const file = new File([markdown], name, { type: "text/markdown;charset=utf-8" });
  if (matchMedia("(pointer: coarse)").matches && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file] });
      return;
    } catch (error) {
      // Closing the sheet is a choice, not a failure.
      if (error instanceof DOMException && error.name === "AbortError") return;
    }
  }
  const url = URL.createObjectURL(file);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}
