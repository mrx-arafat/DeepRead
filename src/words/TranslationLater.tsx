import type { ReactElement } from "react";
import type { HeldFor } from "../keptList.ts";
import { useReaderKey } from "../reader/aiStatusStore.ts";
import { useKeptWords } from "./wordsStore.ts";
import "./translation-later.css";

/** Said in the place of a kept word's translation, for as long as nobody could give one. `why`: what the word waits for. */
export const translationLater = (why: HeldFor | null): string =>
  why === "later" ? "No translation found yet. DeepRead will ask again" : `Translation comes when you are ${why === "sign-in" ? "signed in again" : "online"}`;

export function TranslationLater(): ReactElement {
  const { why } = useKeptWords(useReaderKey());
  return <p className="translation-later">{translationLater(why)}</p>;
}
