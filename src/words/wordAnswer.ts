// What the tutor says of a word: read from its answer on the card, and again for a word that was kept without one.
import { LANGUAGES, type LangCode } from "../../shared/types.ts";
import { MAX_WORD_MEANING_CHARS } from "../../shared/words.ts";

/** Pull "Label: value" lines out of the tutor's word answer, tolerating a half-streamed reply. */
function labelled(text: string): Map<string, string> {
  const lines = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = /^\**([^:*]{2,20})\**:\**\s*(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]) lines.set(match[1].trim().toLowerCase(), match[2].trim());
  }
  return lines;
}

export type AnswerParts = { said?: string; meaning?: string; example?: string };

/** What the answer has said so far: the word in the reader's language, what it means, and an example. */
export function answerParts(text: string, lang: LangCode): AnswerParts {
  const lines = labelled(text);
  return { said: lines.get(LANGUAGES[lang].toLowerCase()), meaning: lines.get("meaning"), example: lines.get("example") };
}

/** The tutor marks emphasis the markdown way; what is kept is the words alone. */
export const plainText = (text: string): string => text.replace(/\*+/g, "").replace(/(^|\s)_([^_]+)_(?!\w)/g, "$1$2").trim().slice(0, MAX_WORD_MEANING_CHARS);
