// "Keep" on the word's card. The reader chooses it, word by word: looking a word up keeps nothing.
import { Check, Plus } from "lucide-react";
import { useState } from "react";
import type { ReactElement } from "react";
import { Link } from "wouter";
import type { KeptWord, LangCode } from "../../shared/types.ts";
import { lineAround, MAX_WORD_CHARS, MAX_WORD_TITLE_CHARS, sameWordPlace, wordKey } from "../../shared/words.ts";
import { KEEP_OPEN, newId, waitsFor } from "../keptList.ts";
import { readerKey } from "../library/shelfCache.ts";
import { useSession } from "../profiles/session.tsx";
import { blockText, offsetInBlock } from "../reader/domText.ts";
import { blockOf, sentenceSpans } from "../reader/textRanges.ts";
import type { Lookup } from "../reader/WordPopover.tsx";
import { MarkedLine } from "./MarkedLine.tsx";
import { translationLater } from "./TranslationLater.tsx";
import { plainText } from "./wordAnswer.ts";
import { changeWords, useKeptWords } from "./wordsStore.ts";

/** Where the looked-up word stands: its paragraph, the place in it, and the sentence around it. */
function placeOf(lookup: Lookup): Pick<KeptWord, "word" | "line" | "lineOffset" | "offset" | "blockId"> {
  const block = blockOf(lookup.range.startContainer);
  const word = lookup.text;
  let text = block ? blockText(block) : word;
  let offset = block ? offsetInBlock(block, lookup.range.startContainer, lookup.range.startOffset) : 0;
  if (!text.startsWith(word, offset)) offset = text.indexOf(word);
  if (offset < 0) [text, offset] = [word, 0];
  const sentence = sentenceSpans(text).find((span) => offset < span.end) ?? { start: 0, end: text.length };
  return { word, offset, blockId: lookup.blockId, ...lineAround(text, sentence, { start: offset, end: offset + word.length }) };
}

/** A shorter cut of a kept line, still around its word: the card over the page has little room. */
function shortened({ word, line, lineOffset }: KeptWord): Pick<KeptWord, "word" | "line" | "lineOffset"> {
  return { word, ...lineAround(line, { start: 0, end: line.length }, { start: lineOffset, end: lineOffset + word.length }, 130) };
}

type Options = {
  lookup: Lookup;
  bookId: string;
  bookTitle: string;
  chapterTitle: string;
  lang: LangCode;
  /** The word in the reader's language, once the answer is in; null while it is coming, "" when nobody could say. */
  native: string | null;
  meaning: string | null;
};

export type Keeping = {
  here: KeptWord | undefined;
  elsewhere: KeptWord | undefined;
  disabled: boolean;
  /** Said of a word kept or let go here while DeepRead could not take it. */
  waits: string;
  failed: string | null;
  toggle: () => void;
};

export function useKeepWord({ lookup, bookId, bookTitle, chapterTitle, lang, native, meaning }: Options): Keeping {
  const { info } = useSession();
  const reader = readerKey(info);
  const { list, waiting, why, durable } = useKeptWords(reader);
  const [place] = useState(() => placeOf(lookup));
  const [failed, setFailed] = useState<string | null>(null);
  // The word last kept or let go from this card.
  const [changed, setChanged] = useState<string | null>(null);
  const here = list?.find((word) => sameWordPlace(word, { ...place, bookId, lang }));
  const elsewhere = here ? undefined : list?.findLast((word) => wordKey(word.word) === wordKey(place.word));
  const kept = native ? plainText(native) : "";
  // Left out when nothing but marks: an empty field is refused.
  const sense = meaning ? plainText(meaning) : "";

  function toggle(): void {
    setFailed(null);
    const change = here
      ? ({ kind: "remove", id: here.id } as const)
      : ({
          kind: "put",
          word: {
            ...place,
            id: newId(),
            native: kept,
            ...(sense && { meaning: sense }),
            lang,
            bookId,
            bookTitle: bookTitle.slice(0, MAX_WORD_TITLE_CHARS),
            chapterId: lookup.chapterId,
            chapterTitle: (chapterTitle || bookTitle).slice(0, MAX_WORD_TITLE_CHARS),
            keptAt: new Date().toISOString(),
          },
        } as const);
    setChanged(change.kind === "put" ? change.word.id : change.id);
    void changeWords(reader, change).catch((error: unknown) => setFailed(error instanceof Error ? error.message : "That word could not be saved. Please try again."));
  }

  const id = here?.id ?? changed;
  const reason = here?.native === "" ? `${translationLater(why)}.` : waitsFor(why);
  const waits = id === null || !waiting.has(id) ? "" : durable ? reason : `${reason} ${KEEP_OPEN}`;
  return { here, elsewhere, disabled: !here && (native === null || place.word.length > MAX_WORD_CHARS), waits, failed, toggle };
}

export function KeepButton({ keeping }: { keeping: Keeping }): ReactElement {
  const kept = keeping.here !== undefined;
  return (
    <button type="button" className="keep" aria-pressed={kept} disabled={keeping.disabled} title={kept ? "Remove from My words" : "Keep in My words"} onClick={keeping.toggle}>
      {kept ? <Check size={18} aria-hidden /> : <Plus size={18} aria-hidden />} {kept ? "Kept" : "Keep"}
    </button>
  );
}

/** Under the meaning: that it is kept, whether that still waits for DeepRead, where it was kept before, or why it could not be. */
export function KeepNote({ keeping }: { keeping: Keeping }): ReactElement {
  const { here, elsewhere, waits, failed } = keeping;
  return (
    <>
      <p className="word-said" role="status">
        {here ? (
          <>
            Kept with this line. {waits && `${waits} `}
            <Link href="/words">See My words</Link>
          </>
        ) : (
          waits && `Removed from My words. ${waits}`
        )}
      </p>
      {elsewhere && (
        <div className="word-was">
          <p>You kept this in {elsewhere.bookTitle}</p>
          <q>
            <MarkedLine record={shortened(elsewhere)} />
          </q>
        </div>
      )}
      {failed && (
        <p className="inline-error" role="alert">
          {failed}
        </p>
      )}
    </>
  );
}
