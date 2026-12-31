import { autoUpdate, offset, shift, useFloating } from "@floating-ui/react";
import { Headphones, Volume2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import type { ExplainRequest, LangCode } from "../../shared/types.ts";
import { api } from "../api.ts";
import { KeepButton, KeepNote, useKeepWord } from "../words/KeepWord.tsx";
import { answerParts } from "../words/wordAnswer.ts";
import { HighlightGroup, type HighlightChoice } from "./HighlightGroup.tsx";
import { inline } from "./RichText.tsx";
import { besideText, BOTTOM_EDGE, clearSpan, dockFor, TOP_EDGE } from "./sentenceView.ts";
import { useCompactReader } from "./readerViewport.ts";
import { canSpeak, speak } from "./speech.ts";
import { blockOf, highlighted, rangeInBlock, sentenceSpans } from "./textRanges.ts";
import { blockText, offsetInBlock } from "./domText.ts";
import { inMargin } from "./tongue/covered.ts";
import { type AiStream, useAiStream } from "./useAiStream.ts";
import { LEAST, useDock } from "./useDock.ts";
import { useCanListen } from "./useNaturalVoice.ts";

export type Lookup = {
  range: Range;
  text: string;
  chapterId: string;
  blockId: string;
  /** How the reader asked: from the keyboard the bar that opens takes focus; by touch it opens below the text. */
  via?: "mouse" | "keyboard" | "touch";
  /**
   * The words were picked in a translation (tongue/picked.ts): they stand for these paragraphs of the book, from
   * `blockId` on. `text` is those paragraphs' own words, whole, and `range` the translated words on the page.
   */
  paragraphs?: readonly string[];
};

type Props = {
  lookup: Lookup;
  bookId: string;
  /** Kept with the word, so My words can say where it was met even after the book is gone. */
  bookTitle: string;
  chapterTitle: string;
  lang: LangCode;
  onListenFromHere: () => void;
  onClose: () => void;
  /** Highlighting the word or term, as the selection bar highlights a passage; absent when it cannot be painted. */
  highlight?: HighlightChoice;
};

type AnswerProps = {
  text: string;
  status: AiStream["status"];
  lang: LangCode;
  /** The dictionary translation, shown in the reader's language when the tutor's answer failed. */
  fallback: string | null;
  /** Beside the word in the reader's language: Keep. */
  action?: ReactNode;
};

/** The word in the reader's language, then what it means here and an example, filling in as the answer streams. */
export function WordAnswer({ text, status, lang, fallback, action }: AnswerProps) {
  const { said, meaning, example } = answerParts(text, lang);
  // The tutor marks emphasis the markdown way; the dictionary's translation is plain text and stays as it is.
  const native = said == null ? (status === "error" ? fallback : null) : inline(said);
  const word = (
    <p className="word-native" lang={lang} aria-live="polite">
      {native ?? (status !== "error" && <span className="skeleton" style={{ width: "7rem" }} />)}
    </p>
  );
  return (
    <>
      {action ? (
        <div className="word-row">
          {word}
          {action}
        </div>
      ) : (
        word
      )}

      {/* Without an answer (no AI helper, or it failed) there is nothing to label: the error below says why. */}
      {(meaning || status !== "error") && (
        <dl className="word-lines" aria-live="polite">
          <dt>Meaning</dt>
          <dd>{meaning == null ? <span className="skeleton" /> : inline(meaning)}</dd>
          {(example || status === "loading") && (
            <>
              <dt>Example</dt>
              <dd>{example == null ? <span className="skeleton" /> : inline(example)}</dd>
            </>
          )}
        </dl>
      )}
    </>
  );
}

// The card stays clear of the top bar and the player.
const EDGES = { top: TOP_EDGE + 12, bottom: BOTTOM_EDGE };
const GAP = 10;

/** The text column a word stands in. */
function columnOf({ startContainer: at }: Range): Element | undefined {
  return (at instanceof Element ? at : at.parentElement)?.closest(".chapter") ?? undefined;
}

/** What is free of the window right of that column, in whole px: more once the text has moved over for a note. */
function roomBeside(range: Range): number {
  const column = columnOf(range);
  return column ? Math.floor(document.documentElement.clientWidth - column.getBoundingClientRect().right) : 0;
}

/** The card's place in that room (sentenceView.ts), as far from the text as the notes are: `--gutter`. */
function placeIn(room: number): ReturnType<typeof besideText> {
  const root = getComputedStyle(document.documentElement);
  const rem = parseFloat(root.fontSize);
  return besideText(room, parseFloat(root.getPropertyValue("--gutter")) * rem, rem);
}

/** As tall as the card wants to be, also while it is held shorter. */
const fullHeight = (card: HTMLElement | null): number => (card ? card.offsetHeight - card.clientHeight + card.scrollHeight : 0);

/** What the card may cover of the window's height. */
const viewNow = () => ({ top: EDGES.top, bottom: window.innerHeight - EDGES.bottom });

/** The sentences the card must leave in view, most important first: the one being read aloud, then the word's own. */
function sentencesToKeep(lookup: Lookup): Range[] {
  const block = blockOf(lookup.range.startContainer);
  const offset = offsetInBlock(block, lookup.range.startContainer, lookup.range.startOffset);
  const own = sentenceSpans(block ? blockText(block) : "").find((span) => offset < span.end);
  return [highlighted("dr-sentence"), own ? rangeInBlock(lookup.blockId, own) : null].filter((range) => range !== null);
}

export function WordPopover({ lookup, bookId, bookTitle, chapterTitle, lang, onListenFromHere, onClose, highlight }: Props) {
  // A paragraph's English may stand in the margin itself (a page in the reader's language alone): there the card would cover it.
  const [taken] = useState(() => inMargin(blockOf(lookup.range.startContainer)));
  const [room, setRoom] = useState(() => roomBeside(lookup.range));
  // Under or over the word, and how tall it may be there before it would lie on it: a longer answer scrolls, as on a phone.
  const [side, setSide] = useState<"bottom" | "top">("bottom");
  const [tallest, setTallest] = useState<number>();
  const beside = taken ? null : placeIn(room);
  const margin = beside !== null;
  const compact = useCompactReader();
  const canListen = useCanListen();
  // Taken as the card opens, so it stays put while the voice moves on to the next sentence.
  const [keep] = useState(() => sentencesToKeep(lookup));
  // Beside the text level with the word, like a note, where there is room for it. Elsewhere under or over the word,
  // clear of the sentence being read and of the word's own sentence. Beside the text it only ever moves up or down.
  const { refs, floatingStyles, update } = useFloating({
    placement: beside ? "right-start" : side,
    middleware: beside
      ? [offset(beside.gap), shift({ padding: EDGES })]
      : [offset(GAP), shift({ crossAxis: true, padding: { ...EDGES, left: 12, right: 12 } })],
    whileElementsMounted: (word, card, move) =>
      autoUpdate(word, card, () => {
        measure();
        move();
      }),
  });
  function measure() {
    setRoom(roomBeside(lookup.range));
    const lines = keep.map((range) => range.getBoundingClientRect());
    const place = dockFor(lookup.range.getBoundingClientRect(), lines, viewNow(), fullHeight(refs.floating.current) + GAP);
    setSide(place.side);
    setTallest(Math.max(LEAST, Math.floor(place.room - GAP)));
  }
  // An answer that grows in a card held short does not make the card any taller, so nothing else would tell of it.
  useLayoutEffect(measure);
  useLayoutEffect(update, [update, tallest]);
  const dock = useDock(compact, () => lookup.range.getBoundingClientRect(), () => keep.map((range) => range.getBoundingClientRect()));
  useLayoutEffect(() => {
    refs.setPositionReference({
      // Watched while the card is open: the text may still be sliding back from a note that was just closed.
      contextElement: columnOf(lookup.range),
      getBoundingClientRect: () => {
        const word = lookup.range.getBoundingClientRect();
        if (margin) {
          const column = columnOf(lookup.range)?.getBoundingClientRect() ?? word;
          return new DOMRect(column.left, word.top, column.width, word.height);
        }
        const lines = keep.map((range) => range.getBoundingClientRect());
        const span = clearSpan(word, lines, fullHeight(refs.floating.current) + GAP, viewNow());
        return new DOMRect(word.left, span.top, word.width, span.bottom - span.top);
      },
    });
  }, [refs, lookup.range, margin, keep]);

  // The card takes focus so it is announced and its buttons are next for a keyboard;
  // closing it from inside (Escape, Close, Listen) hands focus back to the paragraph.
  useLayoutEffect(() => {
    const card = refs.floating.current;
    card?.focus({ preventScroll: true });
    return () => {
      if (!card?.contains(document.activeElement)) return;
      // React ignores focus events while it commits, so the paragraph takes focus once the card is gone.
      const block = blockOf(lookup.range.startContainer);
      queueMicrotask(() => block?.focus({ preventScroll: true }));
    };
  }, [refs, lookup.range]);

  // A keyless dictionary translation, kept only as a fallback: it ignores the sentence, so it can pick
  // the wrong sense ("minute" as time). The tutor's in-context answer is what the reader normally sees.
  const [quick, setQuick] = useState<string | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    setQuick(null);
    api
      .translate(lookup.text, lang, controller.signal)
      .then((result) => setQuick(result.translation))
      .catch(() => {
        // Only a fallback; the tutor's answer carries the translation.
      });
    return () => controller.abort();
  }, [lookup.text, lang]);

  const request: ExplainRequest = {
    bookId,
    chapterId: lookup.chapterId,
    blockId: lookup.blockId,
    selection: lookup.text,
    mode: "word",
    lang,
  };
  const answer = useAiStream("/api/ai/explain", request);

  // Kept once the whole answer is in, never half of it; without the tutor, with the dictionary's word, or with none yet.
  const settled = answer.status === "done" || answer.status === "error";
  const parts = answerParts(answer.text, lang);
  const keeping = useKeepWord({ lookup, bookId, bookTitle, chapterTitle, lang, native: settled ? (parts.said ?? quick ?? "") : null, meaning: settled ? (parts.meaning ?? null) : null });

  return (
    <div
      ref={refs.setFloating}
      style={dock?.style ?? { ...floatingStyles, width: beside?.width, maxHeight: (!beside && tallest) || `calc(100dvh - ${EDGES.top + EDGES.bottom}px)` }}
      className="popover word-popover"
      data-dock={dock?.side}
      tabIndex={-1}
      role="dialog"
      aria-label={`Meaning of ${lookup.text}`}
    >
      <header className="word-head">
        <span className="word-term">{lookup.text}</span>
        {canSpeak && (
          <button
            type="button"
            className="icon-button"
            aria-label={`Say ${lookup.text}`}
            onClick={() => speak(lookup.text, { engine: "device" })}
          >
            <Volume2 size={18} aria-hidden />
          </button>
        )}
        <button type="button" className="icon-button" aria-label="Close" onClick={onClose}>
          <X size={18} aria-hidden />
        </button>
      </header>

      <WordAnswer text={answer.text} status={answer.status} lang={lang} fallback={quick} action={<KeepButton keeping={keeping} />} />

      {answer.status === "error" && (
        <p className="inline-error">
          {answer.error}{" "}
          <button type="button" className="link-button" onClick={answer.retry}>
            Try again
          </button>
        </p>
      )}

      <KeepNote keeping={keeping} />

      {(canListen || highlight) && (
        <div className="word-foot" data-editing={highlight?.editing || undefined}>
          {canListen && (
            <button type="button" className="quiet-button" aria-label="Listen from here" onClick={onListenFromHere}>
              <Headphones size={16} aria-hidden /> <span>{compact ? "Listen" : "Listen from here"}</span>
            </button>
          )}
          {/* A word or a short term opens this card rather than the selection bar, so it is highlighted from here. */}
          {highlight && <HighlightGroup {...highlight} quickAction={!compact} showPen={!compact} />}
        </div>
      )}
    </div>
  );
}
