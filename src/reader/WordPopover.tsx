import { autoUpdate, flip, offset, shift, useFloating } from "@floating-ui/react";
import { Headphones, Volume2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useState, useSyncExternalStore } from "react";
import type { ReactNode } from "react";
import { LANGUAGES, type ExplainRequest, type LangCode } from "../../shared/types.ts";
import { api } from "../api.ts";
import { KeepButton, KeepNote, useKeepWord } from "../words/KeepWord.tsx";
import { HighlightGroup, type HighlightChoice } from "./HighlightGroup.tsx";
import { inline } from "./RichText.tsx";
import { BOTTOM_EDGE, clearSpan, TOP_EDGE } from "./sentenceView.ts";
import { useCompactReader } from "./readerViewport.ts";
import { canSpeak, speak } from "./speech.ts";
import { blockOf, highlighted, rangeInBlock, sentenceSpans } from "./textRanges.ts";
import { blockText, offsetInBlock } from "./domText.ts";
import { inMargin } from "./tongue/covered.ts";
import { type AiStream, useAiStream } from "./useAiStream.ts";
import { useDock } from "./useDock.ts";
import { useCanListen } from "./useNaturalVoice.ts";

export type Lookup = {
  range: Range;
  text: string;
  chapterId: string;
  blockId: string;
  /** How the reader asked: from the keyboard the bar that opens takes focus; by touch it opens below the text. */
  via?: "mouse" | "keyboard" | "touch";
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

/** Pull "Label: value" lines out of the tutor's word answer, tolerating a half-streamed reply. */
function labelled(text: string): Map<string, string> {
  const lines = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = /^\**([^:*]{2,20})\**:\**\s*(.+)$/.exec(line.trim());
    if (match?.[1] && match[2]) lines.set(match[1].trim().toLowerCase(), match[2].trim());
  }
  return lines;
}

type AnswerProps = {
  text: string;
  status: AiStream["status"];
  lang: LangCode;
  /** The dictionary translation, shown in the reader's language when the tutor's answer failed. */
  fallback: string | null;
  /** Beside the word in the reader's language: Keep. */
  action?: ReactNode;
};

/** What the answer has said so far: the word in the reader's language, what it means, and an example. */
export function answerParts(text: string, lang: LangCode): { said?: string; meaning?: string; example?: string } {
  const lines = labelled(text);
  return { said: lines.get(LANGUAGES[lang].toLowerCase()), meaning: lines.get("meaning"), example: lines.get("example") };
}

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

// Wide enough for the margin beside the text: the width at which notes move there too (styles.css).
const MARGIN = "(min-width: 72rem)";
// The card stays clear of the top bar and the player.
const EDGES = { top: TOP_EDGE + 12, bottom: BOTTOM_EDGE };
const GAP = 10;

function watchMargin(onChange: () => void): () => void {
  const query = window.matchMedia(MARGIN);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

function hasMargin(): boolean {
  return window.matchMedia(MARGIN).matches;
}

/** `--gutter` in pixels: how far the notes in the margin sit from the text. */
function gutter(): number {
  const root = getComputedStyle(document.documentElement);
  return parseFloat(root.getPropertyValue("--gutter")) * parseFloat(root.fontSize);
}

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
  const margin = useSyncExternalStore(watchMargin, hasMargin) && !taken;
  const compact = useCompactReader();
  const canListen = useCanListen();
  // Taken as the card opens, so it stays put while the voice moves on to the next sentence.
  const [keep] = useState(() => sentencesToKeep(lookup));
  // In the margin level with the word, like a note, where there is one. Elsewhere under or over the word,
  // clear of the sentence being read and of the word's own sentence.
  const { refs, floatingStyles } = useFloating({
    placement: margin ? "right-start" : "bottom",
    middleware: margin
      ? [offset(gutter()), shift({ crossAxis: true, padding: { ...EDGES, right: 12 } })]
      : [offset(GAP), flip({ padding: EDGES }), shift({ crossAxis: true, padding: { ...EDGES, left: 12, right: 12 } })],
    whileElementsMounted: autoUpdate,
  });
  const dock = useDock(compact, () => lookup.range.getBoundingClientRect(), () => keep.map((range) => range.getBoundingClientRect()));
  useLayoutEffect(() => {
    refs.setPositionReference({
      getBoundingClientRect: () => {
        const word = lookup.range.getBoundingClientRect();
        if (margin) {
          const column = blockOf(lookup.range.startContainer)?.getBoundingClientRect() ?? word;
          return new DOMRect(column.left, word.top, column.width, word.height);
        }
        const card = (refs.floating.current?.offsetHeight ?? 0) + GAP;
        const view = { top: EDGES.top, bottom: window.innerHeight - EDGES.bottom };
        const span = clearSpan(word, keep.map((range) => range.getBoundingClientRect()), card, view);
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

  // Kept once the whole answer is in, never half of it; without the tutor, the dictionary's word can still be kept.
  const settled = answer.status === "done" || answer.status === "error";
  const parts = answerParts(answer.text, lang);
  const keeping = useKeepWord({ lookup, bookId, bookTitle, chapterTitle, lang, native: settled ? (parts.said ?? quick) : null, meaning: settled ? (parts.meaning ?? null) : null });

  return (
    <div
      ref={refs.setFloating}
      style={dock?.style ?? { ...floatingStyles, maxHeight: `calc(100dvh - ${EDGES.top + EDGES.bottom}px)` }}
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
