// The reader's kept words as this page knows them (keptList.ts).
import type { ExplainRequest, KeptWord } from "../../shared/types.ts";
import { applyWordChange, sameWordPlace } from "../../shared/words.ts";
import type { WordChange } from "../../shared/words.ts";
import { api, streamText, unreachable } from "../api.ts";
import { createKeptList, NotYet, readerAway } from "../keptList.ts";
import { answerParts, plainText, type AnswerParts } from "./wordAnswer.ts";

// What the tutor said of the words that nobody could translate: only the dictionary is asked for those again on this page.
const asked = new Map<string, AnswerParts>();

/** A word kept while nobody could translate it, with its translation: the tutor's, for its sentence as on the card, or else the dictionary's. */
async function translated(word: KeptWord): Promise<KeptWord> {
  // Without DeepRead there is no answer to go by.
  const orNothing = <T>(nothing: T) => (error: unknown): T => {
    if (unreachable(error) || readerAway(error)) throw error;
    return nothing;
  };
  const { id, bookId, chapterId, blockId, lang } = word;
  const request: ExplainRequest = { bookId, chapterId, blockId, selection: word.word, mode: "word", lang };
  const parts = asked.get(id) ?? (await streamText("/api/ai/explain", request, () => {}).then((text) => answerParts(text, lang), orNothing<AnswerParts>({})));
  const native = plainText(parts.said ?? "") || plainText(await api.translate(word.word, lang).then(({ translation }) => translation, orNothing("")));
  if (!native) {
    asked.set(id, parts);
    throw new NotYet();
  }
  const meaning = plainText(parts.meaning ?? "");
  return { ...word, native, ...(meaning && { meaning }) };
}

const words = createKeptList<KeptWord, WordChange>({
  name: "Words",
  load: (reader) => api.getWords(reader),
  save: async (change, reader) => {
    const whole = change.kind === "put" && !change.word.native ? { ...change, word: await translated(change.word) } : change;
    await api.changeWord(whole, reader);
    return whole;
  },
  apply: applyWordChange,
  target: (change) => (change.kind === "put" ? change.word : change.id),
  same: sameWordPlace,
  loadFailed: "Your words could not be loaded.",
});

export const {
  read: readWords,
  load: loadWords,
  change: changeWords,
  dismiss: dismissWords,
  forget: forgetWords,
  follow: followWords,
  useKept: useKeptWords,
  useFresh: useWords,
} = words;
