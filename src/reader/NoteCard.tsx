import { ArrowUp, BookmarkCheck, BookmarkPlus, ChevronDown, Trash2, X } from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { LANGUAGES, MAX_SAVED_ANSWER_CHARS, type ExplainMode, type ExplainRequest, type LangCode, type QuestionNote } from "../../shared/types.ts";
import { useDeviceTier } from "../deviceTier.ts";
import { scrollBehavior } from "../motion.ts";
import { useReadingLayout } from "../prefs.ts";
import { useCardDock } from "./cardDock.ts";
import { placeCard } from "./cardPlace.ts";
import { blockText } from "./domText.ts";
import { takeFreshNote } from "./freshNote.ts";
import type { HandoffLink as Link, HandoffTarget } from "./handoff.ts";
import { HandoffControl } from "./HandoffControl.tsx";
import { pin } from "./mountRegistry.ts";
import { uncover } from "./tongue/covered.ts";
import { trackPanel } from "./panelMax.ts";
import { PasteAnswer } from "./PasteAnswer.tsx";
import { topbarBottom, useCompactReader } from "./readerViewport.ts";
import { parseSections, RichText } from "./RichText.tsx";
import { rangeInBlock } from "./textRanges.ts";
import { useAiStream } from "./useAiStream.ts";

/** What a card can do with its passage. Shared by every card on the page, so keep the functions stable. */
export type CardActions = {
  /** `byKeyboard`: pressed with Enter or Space, so focus was on the button that is about to go. */
  onCloseNote: (id: string, byKeyboard: boolean) => void;
  onSaveAnswer: (note: QuestionNote, answer: string) => void;
  /** An answer that has finished, kept with the card with no word from the reader (it is not in the notebook). */
  onKeepAnswer: (note: QuestionNote, answer: string) => void;
  /** A Deep dive on the same passage, from a finished Explain card. */
  onDeeper: (note: QuestionNote) => void;
  /** The link that hands this passage to an outside chat, or null when the admin turned that off. */
  handoffFor: (note: QuestionNote) => Link | null;
  onSent: (link: Link, copied: Promise<boolean>) => void;
  /** The reader picked another chat from the control's menu; it is remembered for every card and the bar. */
  onChooseHandoff: (target: HandoffTarget) => void;
  /** What the outside chat answered, kept with the passage as a reflection. */
  onSaveReflection: (note: QuestionNote, text: string) => void;
};

type Props = {
  /** A question: a highlight is painted on the text, never shown as a card. */
  note: QuestionNote;
  bookId: string;
  /** The most recently asked note. In the margin only it shows its whole answer; older cards fold to their first part. */
  latest: boolean;
  actions: CardActions;
};

/** What the reader chose for each card (opened or folded), kept while the page is open, though the card itself may go off it. */
const folds = new Map<string, boolean>();

function label(mode: ExplainMode, lang: LangCode): string {
  if (mode === "example") return "Example";
  if (mode === "native") return `In ${LANGUAGES[lang]}`;
  if (mode === "deep") return "Deep dive";
  return "Explanation";
}

/** One explanation, shown in the margin beside the paragraph it belongs to. */
export function NoteCard({ note, bookId, latest, actions }: Props) {
  const { lang } = note;
  const layout = useReadingLayout();
  const compact = useCompactReader();
  const panelRef = useRef<HTMLElement>(null);
  // Just asked for, and with no margin to stand in, it is at the edge of the screen first (cardDock.ts).
  const { docked, side, style, close } = useCardDock(panelRef, note);
  // On a phone the answer is part of the page: it scrolls with the text, or runs on over the next pages.
  const inline = compact && !docked;
  // Folded unless it is the newest card, until the reader opens or folds it themselves. A saved card goes off the page
  // with its chunk when the reader is far away (the chunk window), so the choice is remembered by note, not by card.
  const [unfolded, setUnfoldedNow] = useState<boolean | null>(() => folds.get(note.id) ?? null);
  const setUnfolded = (value: boolean) => {
    folds.set(note.id, value);
    setUnfoldedNow(value);
  };
  const open = docked || (unfolded ?? (inline || latest));
  const request: ExplainRequest = {
    bookId,
    chapterId: note.chapterId,
    blockId: note.blockId,
    selection: note.quote,
    mode: note.mode,
    lang,
  };
  // An answer kept with the card (saved to the notebook, or kept as it finished) is shown as it is: the AI is not asked again.
  const kept = note.savedAnswer ?? note.answer;
  const answer = useAiStream("/api/ai/explain", request, !kept);
  const text = kept ?? answer.text;
  // Folding only hides something when the answer has more than one part.
  const more = parseSections(text).length > 1;
  const saved = Boolean(note.savedAnswer);
  const canSave = !saved && Boolean(text.trim()) && text.length <= MAX_SAVED_ANSWER_CHARS && (note.answer !== undefined || answer.status === "done");
  // A finished answer is kept with its card as it arrives, so the card never asks again, and a book full of explanations
  // is as light as one without: only a card still waiting for its answer has to stay on the page (chunkWindow.ts).
  const keeping = useRef(false);
  const { onKeepAnswer } = actions;
  useEffect(() => {
    if (kept !== undefined || answer.status !== "done" || keeping.current) return;
    if (!answer.text.trim() || answer.text.length > MAX_SAVED_ANSWER_CHARS) return;
    keeping.current = true;
    onKeepAnswer(note, answer.text);
  }, [kept, answer.status, answer.text, note, onKeepAnswer]);
  // Once the answer is in (or failed): the ways on from here, to DeepRead's Deep dive or to an outside chat.
  const finished = saved || answer.status !== "loading";
  const deeper = finished && note.mode === "simple";
  const { handoffFor } = actions;
  const handoff = useMemo(() => (finished ? handoffFor(note) : null), [finished, handoffFor, note]);
  // The chat the passage was last handed to from this card: its answer comes back into the box below.
  const [sentTo, setSentTo] = useState<Link | null>(null);
  // While a passage waits for its answer to be pasted back, the card must stay on the page, with what is typed in it.
  const waiting = sentTo !== null;
  useEffect(() => {
    if (!waiting) return;
    const owner = `card:${note.id}`;
    pin(owner, [{ chapterId: note.chapterId, blockId: note.blockId }]);
    return () => pin(owner, []);
  }, [waiting, note.id, note.chapterId, note.blockId]);

  const tier = useDeviceTier();
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;
    // Every open card shares one scroll listener and one pass per frame (panelMax.ts). The light tier follows the window size alone.
    const stop = inline || docked || !open ? undefined : trackPanel(panel, tier !== "low");
    // A card the reader just asked for comes to the line they selected, which stays where it is (cardPlace.ts).
    // Beside the text it then goes up as its answer grows, so the answer is not left to scroll in a small box.
    if (!docked && (inline || open) && takeFreshNote(note.id)) placeCard(panel, note, { need: 20, least: 16, answer: panel.querySelector<HTMLElement>(".note-body"), behavior: tier === "low" ? "auto" : scrollBehavior() });
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- placed once, as it is asked for; the room is measured again as the layout changes
  }, [inline, docked, layout, open, tier, note.id]);

  function returnToPassage() {
    const source = panelRef.current?.closest(".row")?.querySelector<HTMLElement>("[data-block]");
    if (!source) return;
    uncover(source);
    const firstLine = note.quote.split(/\s*\n\s*/)[0] ?? "";
    const offset = note.offset ?? Math.max(0, blockText(source).indexOf(firstLine));
    const range = rangeInBlock(note.blockId, { start: offset, end: offset + 1 });
    const top = topbarBottom();
    source.focus({ preventScroll: true });
    window.scrollBy({ top: (range?.getBoundingClientRect().top ?? source.getBoundingClientRect().top) - top - 16, behavior: scrollBehavior() });
  }

  // At the end of the card on a phone, well away from the fold button a thumb aims at.
  const remove = (
    <button type="button" className="icon-button note-remove" aria-label="Remove note" title="Remove note" onClick={(event) => actions.onCloseNote(note.id, event.detail === 0)}>
      {inline || docked ? <Trash2 size={18} aria-hidden /> : <X size={16} aria-hidden />}
    </button>
  );

  return (
    <aside
      ref={panelRef}
      className="note"
      data-note={note.id}
      data-inline={inline || undefined}
      data-folded={open ? undefined : ""}
      data-dock={side}
      style={style}
      aria-label={`${label(note.mode, lang)}: ${note.quote.slice(0, 60)}`}
    >
      <header className="note-head">
        <span className="note-label">{label(note.mode, lang)}</span>
        <div className="note-head-actions">
          {inline && (
            <button type="button" className="icon-button note-collapse" aria-expanded={open} aria-label={open ? "Collapse answer" : "Expand answer"} onClick={() => setUnfolded(!open)}>
              <ChevronDown size={18} aria-hidden />
            </button>
          )}
          {docked ? (
            <button type="button" className="icon-button" key="close" aria-label="Close" title="Close" onClick={close}>
              <X size={16} aria-hidden />
            </button>
          ) : (
            !inline && remove
          )}
        </div>
      </header>
      <blockquote className="note-quote">{note.quote}</blockquote>
      <div
        aria-live="polite"
        aria-busy={!note.savedAnswer && answer.status === "loading"}
        className={note.mode === "native" ? "note-body note-native" : "note-body"}
        lang={note.mode === "native" ? lang : undefined}
      >
        {text ? (
          <RichText text={text} writing={!note.savedAnswer && answer.status === "loading"} />
        ) : (
          !note.savedAnswer && answer.status === "loading" && (
            <p className="note-wait" lang="en">
              Reading the passage...
              <span className="skeleton" />
              <span className="skeleton" style={{ width: "70%" }} />
            </p>
          )
        )}
      </div>
      {!note.savedAnswer && answer.status === "error" && (
        <p className="inline-error" role="alert">
          {answer.error}{" "}
          <button type="button" className="link-button" onClick={answer.retry}>
            Try again
          </button>
        </p>
      )}
      {(inline || docked || saved || canSave || more || deeper || handoff) && (
        // Below the answer, never over it: the answer scrolls on its own and fades out above this line.
        <footer className="note-foot">
          {saved ? (
            <p className="note-saved">
              <BookmarkCheck size={16} aria-hidden /> Saved to notebook
            </p>
          ) : canSave ? (
            <button type="button" className="quiet-button note-save" onClick={() => actions.onSaveAnswer(note, text)}>
              <BookmarkPlus size={16} aria-hidden /> Save to notebook
            </button>
          ) : null}
          {deeper && (
            <button type="button" className="link-button note-deeper" onClick={() => actions.onDeeper(note)}>
              Go deeper
            </button>
          )}
          {handoff && (
            <HandoffControl
              link={handoff}
              where="card"
              onChoose={actions.onChooseHandoff}
              onSent={(link, copied) => {
                setSentTo(link);
                actions.onSent(link, copied);
              }}
            />
          )}
          {more && (
            <button type="button" className="link-button note-more" aria-expanded={open} onClick={() => setUnfolded(!open)}>
              {open ? "Show less" : "Show more"}
            </button>
          )}
          {inline && (
            <button type="button" className="link-button note-source" onClick={returnToPassage}>
              <ArrowUp size={16} aria-hidden /> Back to passage
            </button>
          )}
          {(inline || docked) && remove}
        </footer>
      )}
      {sentTo && (
        <div className="note-foot">
          <PasteAnswer
            from={sentTo.target === "copy" ? "the chat" : sentTo.label}
            onSave={(pasted) => {
              actions.onSaveReflection(note, pasted);
              setSentTo(null);
            }}
          />
        </div>
      )}
    </aside>
  );
}
