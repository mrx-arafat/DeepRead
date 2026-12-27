// How one change to a book's notes is applied. The reader shows a change at once and DeepRead keeps it, each
// applying it with this same function, so what the reader sees is what is kept. Changes go one at a time, never as
// a whole list, so notes added on another device in the meantime stay.
import { isHighlightColor } from "./types.ts";
import type { AskNote, BookmarkNote, ExplainMode, HighlightNote, Note, QuestionNote, ReflectionNote } from "./types.ts";

export type NoteChange =
  /**
   * Adds `note`, or puts a removed one back, before the note `before` (at the end when that is not there).
   * It replaces a note with the same id. Questions/highlights also replace a matching mark; reflections and asks stay distinct.
   */
  | { kind: "put"; note: Note; before: string | null }
  | { kind: "remove"; id: string };

/** What tells questions and highlights apart: the words, where they are, and what was done with them. */
type NoteKey = Pick<Note, "blockId" | "quote" | "mode"> & { offset?: number };

/**
 * Whether two questions ask the same thing or two highlights mark the same words. Legacy questions have no offset, so
 * their passage matches an anchored version; two anchored occurrences stay distinct. Reflections match only by id, and so
 * do the reader's own questions: two about one passage are two threads.
 */
export function sameQuestion(a: NoteKey, b: NoteKey): boolean {
  return a.mode !== "reflection" && a.mode !== "ask" && a.blockId === b.blockId && a.quote === b.quote && a.mode === b.mode &&
    (a.offset === b.offset || (a.mode !== "highlight" && (a.offset === undefined || b.offset === undefined)));
}

// A Record makes this list exhaustive: a new kind of question fails to compile until it is added here.
const QUESTION_MODES: Record<ExplainMode, true> = { word: true, simple: true, example: true, native: true, deep: true };

/** A question, shown as a card. A note of a kind this version does not know (kept by a newer DeepRead) is neither. */
export function isQuestion(note: Note): note is QuestionNote {
  return Object.hasOwn(QUESTION_MODES, note.mode);
}

/** A highlight this version can paint. */
export function isHighlight(note: Note): note is HighlightNote {
  return note.mode === "highlight" && isHighlightColor(note.color) && Number.isInteger(note.offset);
}

/** A reader-authored reflection, distinct even when another uses the same passage. */
export function isReflection(note: Note): note is ReflectionNote {
  return note.mode === "reflection" && Number.isInteger(note.offset) && typeof note.text === "string";
}

export function isBookmark(note: Note): note is BookmarkNote {
  return note.mode === "bookmark" && Number.isInteger(note.offset);
}

/** The reader's own questions about a passage, with their answers. */
export function isAsk(note: Note): note is AskNote {
  return note.mode === "ask" && Array.isArray(note.turns) && note.turns.length > 0;
}

/**
 * Whether the note is in the Notebook: highlights, bookmarks, reflections, and the AI answers and the questions the
 * reader saved. An answer only looked at is not theirs to keep.
 */
export function kept(note: Note): boolean {
  if (note.mode === "highlight" || note.mode === "reflection" || note.mode === "bookmark") return true;
  return note.mode === "ask" ? isAsk(note) && note.saved === true : Boolean(note.savedAnswer?.trim());
}

export function applyNoteChange(notes: Note[], change: NoteChange): Note[] {
  if (change.kind === "remove") return notes.filter((note) => note.id !== change.id);
  const { note: sent, before } = change;
  const kept = notes.find((old) => old.id === sent.id);
  // A thread only grows: one sent from a device that has not seen the newest answers does not take them away.
  const note = isAsk(sent) && kept && isAsk(kept) && kept.turns.length > sent.turns.length ? { ...sent, turns: kept.turns } : sent;
  // An answer kept as it finished (keepAnswerChange) is the least the reader chose: when it arrives after the same
  // question's saved answer (from another device, which had not seen it yet), the saved answer stays and nothing changes.
  if (isQuestion(note) && note.answer !== undefined && note.savedAnswer === undefined &&
    notes.some((old) => old.id === note.id && isQuestion(old) && old.savedAnswer !== undefined)) return notes;
  if (isQuestion(note) && notes.some((old) => old.id !== note.id && isQuestion(old) && sameQuestion(old, note) &&
    ((old.savedAnswer !== undefined && note.savedAnswer === undefined) || (old.offset !== undefined && note.offset === undefined)))) return notes;
  const rest = notes.filter((old) => old.id !== note.id && !sameQuestion(old, note));
  const at = before === null ? -1 : rest.findIndex((old) => old.id === before);
  return at === -1 ? [...rest, note] : [...rest.slice(0, at), note, ...rest.slice(at)];
}

/**
 * The change that keeps `answer`, as it finished, with the question `id`, in the place the question holds in the list (a
 * card that finishes after a newer one was asked must not move to the end and become the newest). Null when there is
 * nothing to keep it with or nothing to do: the question is gone (removed while it streamed), is not a question, or
 * already has an answer kept or saved, which a later arrival from another device or the reader may have given it.
 */
export function keepAnswerChange(notes: Note[], id: string, answer: string): NoteChange | null {
  const at = notes.findIndex((note) => note.id === id);
  const current = notes[at];
  if (!current || !isQuestion(current) || current.answer !== undefined || current.savedAnswer !== undefined) return null;
  return { kind: "put", note: { ...current, answer }, before: notes[at + 1]?.id ?? null };
}

/**
 * The change that saves `savedAnswer` to the notebook with `note`'s question, in the place the question holds in the
 * list: saving an older card's answer must not move it to the end and make it the newest.
 */
export function saveAnswerChange(notes: Note[], note: QuestionNote, savedAnswer: string): NoteChange {
  const at = notes.findIndex((each) => each.id === note.id);
  const current = notes[at];
  return { kind: "put", note: { ...(current && isQuestion(current) ? current : note), savedAnswer }, before: at === -1 ? null : (notes[at + 1]?.id ?? null) };
}
