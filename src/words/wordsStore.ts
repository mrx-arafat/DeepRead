// The reader's kept words as this page knows them (keptList.ts).
import type { KeptWord } from "../../shared/types.ts";
import { applyWordChange, sameWordPlace } from "../../shared/words.ts";
import type { WordChange } from "../../shared/words.ts";
import { api } from "../api.ts";
import { createKeptList } from "../keptList.ts";

const words = createKeptList<KeptWord, WordChange>({
  load: () => api.getWords(),
  save: (change) => api.changeWord(change),
  apply: applyWordChange,
  put: (word) => ({ kind: "put", word }),
  remove: (id) => ({ kind: "remove", id }),
  target: (change) => (change.kind === "put" ? change.word : change.id),
  same: sameWordPlace,
  loadFailed: "Your words could not be loaded.",
});

export const { read: readWords, load: loadWords, change: changeWords, forget: forgetWords, useKept: useKeptWords, useFresh: useWords } = words;
