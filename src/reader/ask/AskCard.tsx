import { ArrowUp, BookmarkCheck, BookmarkPlus, ChevronDown, Square, Trash2, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import type { BookMap } from "../../../shared/bookPlace.ts";
import { MAX_ASK_QUESTION_CHARS, MAX_ASK_TURNS, type AskNote, type AskScope, type AskSource, type AskTurn } from "../../../shared/types.ts";
import { useDeviceTier } from "../../deviceTier.ts";
import { scrollBehavior } from "../../motion.ts";
import { takeFreshNote } from "../freshNote.ts";
import { clearBottom, inPages, showOnPage } from "../paging.ts";
import { trackPanel, updatePanels } from "../panelMax.ts";
import { topbarBottom } from "../readerViewport.ts";
import { AskAnswer } from "./AskAnswer.tsx";
import { AskSlip } from "./AskSlip.tsx";
import { boxKey, marksIn, plainAnswer } from "./askText.ts";
import { PageEdge } from "./PageEdge.tsx";
import { starters } from "./starters.ts";
import { useAsk } from "./useAsk.ts";
import "./ask.css";

export type AskCardProps = {
  /** `turns` is empty while it is a draft. */
  note: AskNote;
  bookId: string;
  /** In the text, not the margin: on phones, and in a chapter's own box. The card is then as tall as its thread. */
  inline: boolean;
  chapterTitle: (chapterId: string) => string | undefined;
  /** The book's chapters, each with its place in the whole book: the page edge is drawn from it. */
  pages: BookMap;
  /** Where the part of the book that an answer may use ends, from 0 to 1: the ribbon on the page edge. */
  here: number;
  /** After each finished answer, with every turn of the thread. */
  onTurns: (note: AskNote, turns: AskTurn[]) => void;
  onSave: (note: AskNote, saved: boolean) => void;
  onRemove: (note: AskNote) => void;
  onOpenSource: (source: AskSource) => void;
  /** While a question waits for its answer, so that its part of the page stays mounted. */
  onBusy: (id: string, busy: boolean) => void;
};

/** What the reader chose for each thread (opened or folded), kept while the page is open, as NoteCard keeps it. */
const folds = new Map<string, boolean>();
/** The words in each box: a card that leaves the page with its part of the book and comes back still has them. */
const words = new Map<string, string>();
/** The line of the book the reader picked in each card (`turn`: the place of its answer in the thread), kept as `folds` is. */
const picks = new Map<string, { turn: number; n: number }>();
/** The counter shows once this few characters are left. */
const NEAR_LIMIT = 50;
/** How long the words for a screen reader stay: long enough to be taken, and gone before it reads on down the card. */
const SAID_MS = 2000;
/** The most room a card beside the text takes, in rem: as in ask.css. */
const MOST_REM = 42;
/** The room kept between the window's bars and what is brought into view, in px. */
const AIR = 8;
/** The gap a card beside the text keeps above the foot of the window, in px: as in panelMax.ts. */
const FOOT_AIR = 12;
const waiting = (scope: AskScope) => (scope === "book" ? "Leafing through the whole book" : "Leafing through the pages you have read");

/** Moves the page by the least that shows all of `element` between the window's bars, or its top when it is taller than that. */
function bringIn(element: Element, behavior: ScrollBehavior): void {
  const box = element.getBoundingClientRect();
  const over = box.top - AIR - topbarBottom();
  const under = box.bottom + AIR - clearBottom();
  if (over >= 0 && under <= 0) return;
  // A book in pages is turned to the page it is on, never moved by a part of one.
  if (inPages()) showOnPage(box);
  else window.scrollBy({ top: over < 0 ? over : Math.min(under, over), behavior });
}

/**
 * The reader's own questions about a passage, each with its answer from the book, the book's page edge with the place
 * of each line the answer stands on, and a box for the next question.
 */
export function AskCard({ note, bookId, inline, chapterTitle, pages, here, onTurns, onSave, onRemove, onOpenSource, onBusy }: AskCardProps) {
  const { turns, kept, pending, returned, next, ask, stop } = useAsk(note, bookId, onTurns, onBusy);
  const busy = pending !== null;
  // No answer has finished yet: still a draft in the page's memory.
  const draft = turns.length === 0;
  const full = turns.length >= MAX_ASK_TURNS;
  const shown = pending ? [...turns, pending] : turns;

  const [unfolded, setUnfoldedNow] = useState<boolean | null>(() => folds.get(note.id) ?? null);
  const setUnfolded = (value: boolean) => {
    folds.set(note.id, value);
    setUnfoldedNow(value);
  };
  const open = draft || (unfolded ?? true);

  const [text, setTextNow] = useState(() => words.get(note.id) ?? "");
  const setText = (value: string) => {
    if (value) words.set(note.id, value);
    else words.delete(note.id);
    setTextNow(value);
  };
  // Shut each time the card opens: the pages after the ribbon are the reader's choice, never a leftover.
  const [opened, setOpened] = useState(false);
  // A question that got no answer comes back into the box, in the same render that takes it out of the thread.
  const [back, setBack] = useState(returned);
  if (returned !== back) {
    setBack(returned);
    if (returned) setText(returned.question);
  }

  // The lines of the book each answer stands on: those whose marks are in its text, by their numbers.
  const marks = shown.map((turn) => marksIn(turn.answer, turn.sources.length).sort((a, b) => a - b));
  const last = shown.length - 1;
  const [pick, setPickNow] = useState(() => picks.get(note.id) ?? null);
  const setPick = (value: { turn: number; n: number } | null) => {
    if (value) picks.set(note.id, value);
    else picks.delete(note.id);
    setPickNow(value);
  };
  // What the reader picked stays picked. Until they pick, it is line 1 of the last answer, once that answer is whole.
  const chosen = pick && marks[pick.turn]?.includes(pick.n) ? pick : !busy && marks[last]?.length ? { turn: last, n: marks[last]![0]! } : null;
  // The answer whose lines the page edge shows: the one with the picked line, or the last.
  const viewed = chosen?.turn ?? last;
  const line = chosen && shown[chosen.turn]!.sources[chosen.n - 1]!;
  const slip = line && <AskSlip source={line} chapter={chapterTitle(line.chapterId)} onOpen={onOpenSource} />;
  // In the text, the slip of an older answer lies right under that answer, where the reader is. Else under the edge.
  const underAnswer = inline && chosen !== null && chosen.turn < last;

  // One-tap questions: before the first question, and the ones the last answer leads on to. Not while an answer comes,
  // nor over a question that came back.
  const offered = !busy && returned === null && !full;
  // The pages read so far gave no line: the whole book may.
  const wider = offered && !draft && turns[last]!.scope === "read" && marks[last]!.length === 0;
  const more = offered && (draft || wider || next.length > 0);

  // For a screen reader: the wait, then the whole answer once, not word by word as it grows.
  const [told, setTold] = useState(0);
  useEffect(() => {
    if (kept.length <= told) return;
    const timer = setTimeout(() => setTold(kept.length), SAID_MS);
    return () => clearTimeout(timer);
  }, [kept.length, told]);
  const said = pending
    ? pending.answer ? "" : waiting(pending.scope)
    : returned
      ? returned.message === null ? "Stopped. Your question is back in the box." : ""
      : kept.length > told ? `Answer: ${plainAnswer(kept[kept.length - 1]!.answer)}` : "";

  const panelRef = useRef<HTMLElement>(null);
  const threadRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const boxId = useId();
  const tier = useDeviceTier();

  // Beside the text the card is no taller than the window leaves it, and the thread scrolls inside it (panelMax.ts).
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || inline || !open) return;
    return trackPanel(panel, tier !== "low", MOST_REM);
  }, [inline, open, tier]);

  const behavior = () => (tier === "low" || inPages() ? "auto" : scrollBehavior());

  // A card the reader just opened (the page marks it, freshNote.ts) takes the keyboard's place: its box, or on a touch
  // screen the card itself, as the screen's keyboard would cover the book and the one-tap questions. One that comes back
  // to the page with its part of the book does not take it again.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || !takeFreshNote(note.id)) return;
    (window.matchMedia("(pointer: coarse)").matches ? panel : boxRef.current)?.focus({ preventScroll: true });
    if (inline || inPages()) return bringIn(panel, behavior());
    // Beside the text: as high as a card that has grown to its most needs, and no higher, so the answer has its room
    // and the passage stays in view.
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const { top } = panel.getBoundingClientRect();
    const highest = topbarBottom() + AIR;
    const lowest = Math.max(highest, clearBottom() - FOOT_AIR - MOST_REM * rem);
    if (top < highest || top > lowest) window.scrollBy({ top: top - (top < highest ? highest : lowest), behavior: behavior() });
    updatePanels();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the card opens
  }, [note.id]);

  // The box grows with what is typed, from one line to four (the stylesheet holds the most), then scrolls. Measured
  // again when the reader comes to it: a card in a chapter's closed box has no size to measure.
  function grow(): void {
    const box = boxRef.current;
    if (!box) return;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
  }
  useLayoutEffect(grow, [text, open, full]);

  // Beside the text the thread scrolls on its own, and never the page. A card that comes to the page, or is unfolded,
  // stands at the answer whose line is on the slip.
  useLayoutEffect(() => {
    const thread = threadRef.current;
    if (!thread || inline || viewed <= 0) return;
    thread.scrollTop = thread.querySelectorAll<HTMLElement>(".ask-turn")[viewed]?.offsetTop ?? 0;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the thread comes, not each time another line is picked
  }, [note.id, open]);

  // A new question is brought up to the thread's top edge as its answer grows, and from there the answer grows
  // downwards, so the lines being read hold still. Once the reader scrolls the thread themselves it is theirs. A failure
  // is brought into view: the last line above the box.
  const putAt = useRef<number | null>(null);
  const coming = pending?.answer.length;
  useLayoutEffect(() => {
    const thread = threadRef.current;
    // In the text the thread is part of the page (ask.css), and the page is the reader's to scroll.
    if (!thread || inline) return;
    if (!busy) {
      putAt.current = null;
      if (returned?.message) thread.scrollTop = thread.scrollHeight;
      return;
    }
    // Where this card last put the thread. Somewhere else now: the reader moved it.
    if (coming !== 0 && (putAt.current === null || Math.abs(thread.scrollTop - putAt.current) > 1)) {
      putAt.current = null;
      return;
    }
    const top = thread.querySelector<HTMLElement>(".ask-turn:last-of-type")?.offsetTop ?? 0;
    if (thread.scrollTop < top) thread.scrollTop = top;
    putAt.current = thread.scrollTop;
  }, [inline, busy, returned, coming]);

  // In the text the box is under the thread, so a question that was just sent can stand above the window, or at its foot
  // with no room for its answer: it is brought to the top. One in the upper part of the window stays where it is.
  useLayoutEffect(() => {
    const turn = inline && busy && threadRef.current?.querySelector(".ask-turn:last-of-type");
    if (!turn) return;
    const box = turn.getBoundingClientRect();
    const high = topbarBottom() + AIR;
    if (box.top >= high && box.top < high + (clearBottom() - high) * 0.4) return;
    if (inPages()) showOnPage(box);
    else window.scrollBy({ top: box.top - high, behavior: behavior() });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each question, as it is sent
  }, [inline, busy]);

  // In the text, a mark or a tab was pressed, not only pointed at: its slip is brought into view. Beside the text the
  // slip is in the card, and the card follows the window by itself (panelMax.ts).
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    const slip = inline && panelRef.current?.querySelector(".ask-slip");
    if (slip) bringIn(slip, behavior());
  });

  function send(question = text.trim(), scope: AskScope = opened ? "book" : "read"): void {
    if (!question || busy || full) return;
    setText("");
    // The next answer shows its own first line.
    setPick(null);
    ask(question, scope);
    // On a touch screen the keyboard leaves, so the answer has the room, and the page is not moved to keep the box in sight.
    if (window.matchMedia("(pointer: coarse)").matches) boxRef.current?.blur();
  }

  /** Sends a one-tap question. Its button is gone once it is sent, so the box takes the keyboard's place: not on a touch screen, where that would open the keyboard. */
  function tap(question: string, scope?: AskScope): void {
    send(question, scope);
    if (!window.matchMedia("(pointer: coarse)").matches) boxRef.current?.focus({ preventScroll: true });
  }

  function remove(): void {
    words.delete(note.id);
    picks.delete(note.id);
    onRemove(note);
  }

  function onKey(event: KeyboardEvent<HTMLTextAreaElement>): void {
    const key = boxKey(event);
    if (key === "send") {
      event.preventDefault();
      send();
    } else if (key === "leave" && draft && !busy && !text.trim()) {
      // Escape takes an empty draft away. One with words in it stays.
      event.stopPropagation();
      remove();
    }
  }

  const left = MAX_ASK_QUESTION_CHARS - text.length;
  // No passage: a question about the chapter as a whole, in the chapter's own box (ChapterAsk). The box is its frame
  // and the box's line its name, so the card is flat there and says "Ask" nowhere (ask.css, [data-boxed]).
  const boxed = note.quote === "";
  // Under the box's own title, which is the heading a passage's question has.
  const Question = boxed ? "h4" : "h3";
  // Always the same button, so the keyboard's place stays on it as Save turns to Saved.
  const save = (word: string) => (
    <button type="button" className="quiet-button note-save" aria-pressed={note.saved === true} aria-label="Save to notebook" title="Save to notebook" onClick={() => onSave(note, !note.saved)}>
      {note.saved ? <BookmarkCheck size={16} aria-hidden /> : <BookmarkPlus size={16} aria-hidden />}
      {note.saved ? "Saved" : word}
    </button>
  );

  return (
    <aside
      ref={panelRef}
      className="note ask"
      data-note={note.id}
      tabIndex={-1}
      data-inline={inline || undefined}
      data-boxed={boxed || undefined}
      data-folded={open ? undefined : ""}
      // While an answer comes, pointing at a mark picks nothing: the text moves under a mouse that is still.
      data-still={busy || undefined}
      // What stands under the thread, for the room the thread may take (ask.css).
      data-slip={(slip !== null && !underAnswer) || undefined}
      data-more={more || undefined}
      aria-label={boxed ? (turns[0] ? `Ask: ${turns[0].question.slice(0, 60)}` : "New question about this chapter") : `Ask: ${note.quote.slice(0, 60)}`}
      onClickCapture={(event) => {
        if ((event.target as Element).closest(".ask-mark, .ask-tab")) pressed.current = true;
      }}
    >
      {/* In a chapter's box a draft is only its question box, and Close is in the line under it. */}
      {(!boxed || !draft) && (
        <header className="note-head">
          {!boxed && <span className="note-label">Ask</span>}
          <div className="note-head-actions">
            {/* Beside the text the thread is kept from the head. In the text, from the card's last line. */}
            {!inline && !draft && save("Save")}
            {!draft && (
              <button type="button" className="icon-button note-collapse" aria-expanded={open} aria-label={open ? "Collapse answers" : "Expand answers"} onClick={() => setUnfolded(!open)}>
                <ChevronDown size={18} aria-hidden />
              </button>
            )}
            {/* A draft closes from its head, as a box that just opened. A kept thread in the text is removed from its
                last line, well away from the fold button a thumb aims at. */}
            {(draft || !inline) && (
              <button type="button" className="icon-button" aria-label={draft ? "Close" : "Remove note"} title={draft ? "Close" : "Remove note"} onClick={remove}>
                <X size={16} aria-hidden />
              </button>
            )}
          </div>
        </header>
      )}
      {draft && !busy && note.quote && <blockquote className="note-quote ask-quote">{note.quote}</blockquote>}
      {!open && (
        <p className="ask-summary" dir="auto">
          {turns[0]?.question}
        </p>
      )}
      {open && (shown.length > 0 || returned?.message) && (
        <div className="note-body ask-thread" ref={threadRef}>
          {shown.map((turn, at) => (
            // By its place in the thread, so the answer keeps its place on the page as it turns from coming to kept.
            // In the text, pointing picks only in the answer the slip belongs to: another answer's slip would open
            // under that answer and move the lines under the mouse.
            <section className="ask-turn" key={at} data-still={(inline && at !== viewed) || undefined}>
              <Question className="ask-question" dir="auto">
                {turn.question}
              </Question>
              {turn === pending && !turn.answer ? (
                <p className="ask-wait">
                  {waiting(turn.scope)} <span className="writing" aria-hidden />
                </p>
              ) : (
                <AskAnswer turn={turn} writing={turn === pending} picked={chosen?.turn === at ? chosen.n : null} onPick={(n) => setPick({ turn: at, n })} />
              )}
              {underAnswer && chosen.turn === at && slip}
            </section>
          ))}
          {returned?.message && (
            <p className="inline-error ask-error" role="alert">
              {returned.message}{" "}
              {returned.retry && (
                <button type="button" className="link-button" onClick={() => send(text.trim() || returned.question)}>
                  Try again
                </button>
              )}
            </p>
          )}
        </div>
      )}
      {open && (
        <PageEdge
          pages={pages}
          here={here}
          opened={opened}
          onOpened={setOpened}
          leafing={busy && !pending.answer}
          lines={marks[viewed]?.map((n) => ({ n, source: shown[viewed]!.sources[n - 1]! })) ?? []}
          read={shown[viewed]?.scope === "read"}
          picked={chosen?.n ?? null}
          onPick={(n) => setPick({ turn: viewed, n })}
          still={busy}
          chapterTitle={chapterTitle}
        >
          {!underAnswer && slip && <div className="ask-slip-at">{slip}</div>}
        </PageEdge>
      )}
      {open && more && draft && (
        <div className="ask-more ask-starters" role="group" aria-label="Questions to start with">
          {starters(note).map((question) => (
            <button type="button" key={question} dir="auto" onClick={() => tap(question)}>
              {question}
            </button>
          ))}
        </div>
      )}
      {open && more && !draft && (
        <div className="ask-more ask-next" role="group" aria-label="Questions to go on with">
          {wider && (
            <button
              type="button"
              onClick={() => {
                setOpened(true);
                tap(turns[last]!.question, "book");
              }}
            >
              Ask the whole book (spoilers)
            </button>
          )}
          {next.map((question) => (
            <button type="button" key={question} dir="auto" onClick={() => tap(question)}>
              {question}
            </button>
          ))}
        </div>
      )}
      {open && (
        <footer className="ask-foot">
          {full ? (
            <p className="ask-full">This thread is full. Start a new question from the page.</p>
          ) : (
            <form
              className="ask-form"
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              <div className="ask-box">
                <label className="visually-hidden" htmlFor={boxId}>
                  Your question about {boxed ? "this chapter" : "this passage"}
                </label>
                <textarea
                  ref={boxRef}
                  id={boxId}
                  rows={1}
                  dir="auto"
                  value={text}
                  maxLength={MAX_ASK_QUESTION_CHARS}
                  placeholder={draft && !busy ? (boxed ? "Ask about this chapter" : "Ask about these words") : "Ask another question"}
                  // Not disabled while an answer comes: that would drop the keyboard's place in the card.
                  readOnly={busy}
                  enterKeyHint="send"
                  aria-describedby={left <= NEAR_LIMIT ? `${boxId}-left` : undefined}
                  onChange={(event) => setText(event.target.value)}
                  onFocus={grow}
                  onKeyDown={onKey}
                />
                {/* One button, never disabled, so the keyboard's place stays on it as it turns from Send to Stop and back. */}
                <button
                  type={busy ? "button" : "submit"}
                  className="icon-button ask-send"
                  data-busy={busy || undefined}
                  aria-label={busy ? "Stop" : "Send question"}
                  title={busy ? "Stop" : "Send question"}
                  aria-disabled={!busy && !text.trim()}
                  onClick={busy ? stop : undefined}
                >
                  {busy ? <Square size={14} fill="currentColor" aria-hidden /> : <ArrowUp size={18} aria-hidden />}
                </button>
              </div>
              {(left <= NEAR_LIMIT || (boxed && draft)) && (
                <div className="ask-under">
                  {left <= NEAR_LIMIT && (
                    <span className="ask-count" id={`${boxId}-left`}>
                      {left} left
                    </span>
                  )}
                  {boxed && draft && (
                    <button type="button" className="link-button ask-close" onClick={remove}>
                      Close
                    </button>
                  )}
                </div>
              )}
            </form>
          )}
        </footer>
      )}
      {/* In the text the card's last line keeps the thread or takes it away, under everything a thumb aims at. */}
      {open && inline && !draft && (
        <div className="ask-last">
          {save("Save to notebook")}
          <button type="button" className="icon-button note-remove" aria-label="Remove note" title="Remove note" onClick={remove}>
            <Trash2 size={18} aria-hidden />
          </button>
        </div>
      )}
      <p className="visually-hidden" role="status">
        {said}
      </p>
    </aside>
  );
}
