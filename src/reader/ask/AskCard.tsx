import { ArrowUp, BookmarkCheck, BookmarkPlus, ChevronDown, Square, Trash2, X } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import type { BookMap } from "../../../shared/bookPlace.ts";
import { MAX_ASK_ANSWERS, MAX_ASK_QUESTION_CHARS, MAX_ASK_TURNS, type AskModels, type AskNote, type AskScope, type AskSource, type AskTurn } from "../../../shared/types.ts";
import { useDeviceTier } from "../../deviceTier.ts";
import { Speak } from "../../hear/Speak.tsx";
import { scrollBehavior } from "../../motion.ts";
import { AIR, bringIn } from "../bringIn.ts";
import { useCardDock } from "../cardDock.ts";
import { useFold, useMargin } from "../cardFold.ts";
import { placeCard } from "../cardPlace.ts";
import { foldCard, FoldedLine } from "../FoldedLine.tsx";
import { takeFreshNote } from "../freshNote.ts";
import { clearBottom, inPages, showOnPage } from "../paging.ts";
import { trackPanel } from "../panelMax.ts";
import { topbarBottom } from "../readerViewport.ts";
import { answerNames, askGroups, briefName, sameLine, withAnswer } from "./answers.ts";
import { AskAnswer } from "./AskAnswer.tsx";
import { AskModelList, AskNames } from "./AskModels.tsx";
import { AskSlip } from "./AskSlip.tsx";
import { boxKey, marksIn, plainAnswer } from "./askText.ts";
import { PageEdge, type OtherAnswer } from "./PageEdge.tsx";
import { starters } from "./starters.ts";
import { useAsk, type AskWay } from "./useAsk.ts";
import "./ask.css";

export type AskCardProps = {
  /** `turns` is empty while it is a draft. */
  note: AskNote;
  bookId: string;
  /** In the text, not the margin: on phones, and in a chapter's own box. The card is then as tall as its thread. */
  inline: boolean;
  /** The card asked for last. In the margin the older ones fold, as NoteCard does. */
  latest?: boolean;
  chapterTitle: (chapterId: string) => string | undefined;
  /** The book's chapters, each with its place in the whole book: the page edge is drawn from it. */
  pages: BookMap;
  /** Where the part of the book that an answer may use ends, from 0 to 1: the ribbon on the page edge. */
  here: number;
  /** The models the reader may put a question to. Left out where there is only one: then nothing speaks of models. */
  models?: AskModels;
  /** After each finished answer, with every turn of the thread. */
  onTurns: (note: AskNote, turns: AskTurn[]) => void;
  onSave: (note: AskNote, saved: boolean) => void;
  onRemove: (note: AskNote) => void;
  onOpenSource: (source: AskSource) => void;
  /** While a question waits for its answer, so that its part of the page stays mounted. */
  onBusy: (id: string, busy: boolean) => void;
};

/** The words in each box: a card that leaves the page with its part of the book and comes back still has them. */
const words = new Map<string, string>();
/** The line of the book the reader picked in each card (`turn`: the number of its question; `n` 0: no line of that answer), kept as `words` are. */
const picks = new Map<string, { turn: number; n: number }>();
/** Which answer to each question of a card is in view, where that is not the last one, kept as `words` are. */
const faces = new Map<string, Readonly<Record<number, number>>>();
/** The model picked for each card's next questions, where that is not the usual one, kept as `words` are. */
const nextModels = new Map<string, string>();
/** The counter shows once this few characters are left. */
const NEAR_LIMIT = 50;
// The narrowest phone: beside the microphone and the arrow its box has room for two words of a hint, not for four.
const NARROW = "(max-width: 22rem)";

function onNarrow(onChange: () => void): () => void {
  const query = window.matchMedia(NARROW);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

const isNarrow = (): boolean => window.matchMedia(NARROW).matches;
/** How long the words for a screen reader stay: long enough to be taken, and gone before it reads on down the card. */
const SAID_MS = 2000;
/** The most room a card beside the text takes, in rem: as in ask.css. */
const MOST_REM = 42;
/** How tall it may grow in any window, in rem: as in ask.css. It opens with that much room under it. */
const GROWN_REM = 30;
/** With the questions to go on with under its thread too. With less room than this they are in the thread ([data-snug]). */
const FULL_REM = 38;
/** How tall it grows where there is less than GROWN_REM under the older cards: as in ask.css ([data-tight]). */
const TIGHT_REM = 20;
/** The same on a touch screen, where each of its buttons has a finger's room. */
const TIGHT_TOUCH_REM = 22;
const waiting = (scope: AskScope) => (scope === "book" ? "Leafing through the whole book" : "Leafing through the pages you have read");

/**
 * The reader's own questions about a passage, each with its answer from the book, the book's page edge with the place
 * of each line the answer stands on, and a box for the next question.
 */
export function AskCard({ note, bookId, inline: inText, latest = false, chapterTitle, pages, here, models, onTurns, onSave, onRemove, onOpenSource, onBusy }: AskCardProps) {
  const { turns, kept, newest, pending, returned, next, ask, stop } = useAsk(note, bookId, onTurns, onBusy);
  const busy = pending !== null;
  const panelRef = useRef<HTMLElement>(null);
  // Just opened, and with no margin to stand in, it is at the edge of the screen first (cardDock.ts), and its thread
  // scrolls inside it as beside the text. Escape takes an empty draft away from there, as it does from the box.
  const { fresh, docked, side, style, close } = useCardDock(panelRef, note, () => (turns.length === 0 && !busy && !words.get(note.id)?.trim() ? remove() : close()));
  const inline = inText && !docked;
  // No answer has finished yet: still a draft in the page's memory.
  const draft = turns.length === 0;
  const full = askGroups(turns).length >= MAX_ASK_TURNS;
  // The question being answered: a new one, or, with `again`, one that has an answer from another model already.
  const [asking, setAsking] = useState(0);
  const thread = pending ? withAnswer(turns, pending, pending.again ? asking : Infinity) : turns;
  const groups = askGroups(thread);

  // Which answer to each question is in view: the one the reader turned to, or the last. While one comes, that one.
  const [face, setFaceNow] = useState(() => faces.get(note.id) ?? {});
  const setFace = (value: Readonly<Record<number, number>>) => {
    faces.set(note.id, value);
    setFaceNow(value);
  };
  const [seen, setSeen] = useState(kept);
  if (kept !== seen) {
    setSeen(kept);
    // A finished answer is the one to see. Not where the thread came anew from another device with fewer questions.
    if (newest !== null && groups[newest]) setFace({ ...face, [newest]: groups[newest].length - 1 });
  }
  const inView = (question: number) => {
    const newestAt = groups[question]!.length - 1;
    return pending && thread[groups[question]![newestAt]!] === pending ? newestAt : Math.min(face[question] ?? newestAt, newestAt);
  };
  // The thread as it is read: one answer to each question.
  const shown = groups.map((group, question) => thread[group[inView(question)]!]!);

  const [nextModel, setNextModelNow] = useState(() => nextModels.get(note.id) ?? null);
  const setNextModel = (id: string | null) => {
    if (id) nextModels.set(note.id, id);
    else nextModels.delete(note.id);
    setNextModelNow(id);
  };
  const modelOf = (id: string | null) => models?.models.find((model) => model.id === id) ?? models?.models.find((model) => model.id === models.usual);
  const asked = modelOf(nextModel);
  // The open list of models: to put question number `again` to one of them, or to pick one for the next questions.
  const [list, setList] = useState<{ opener: HTMLElement; again?: number } | null>(null);

  const [text, setTextNow] = useState(() => words.get(note.id) ?? "");
  const setText = (value: string) => {
    if (value) words.set(note.id, value);
    else words.delete(note.id);
    setTextNow(value);
  };
  // In the margin older cards fold, but never one that is answering, has typed words, or has nothing kept yet (cardFold.ts).
  const margin = useMargin();
  const [unfolded, setUnfolded] = useFold(note.id, inline || latest || !margin, draft || busy || text.trim() !== "");
  const open = draft || docked || unfolded;
  const fold = () => foldCard(panelRef.current, () => setUnfolded(!open));
  // It opened beside the text with little room: its parts keep to that, so its box is in view, until it folds.
  const [room, setRoom] = useState(Infinity);
  if (room !== Infinity && !open) setRoom(Infinity);
  const snug = room < FULL_REM;
  const tight = room < GROWN_REM;
  // Shut each time the card opens: the pages after the ribbon are the reader's choice, never a leftover.
  const [opened, setOpened] = useState(false);
  // A question that got no answer comes back into the box, in the same render that takes it out of the thread.
  const [back, setBack] = useState(returned);
  if (returned !== back) {
    setBack(returned);
    // One that was only said goes after what is typed there already.
    if (returned && !returned.way) setText(returned.unsent && text.trim() ? `${text.trim()} ${returned.question}` : returned.question);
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
  // The answer whose lines the page edge shows: the one with the picked line, the one that came last, or the last.
  const turned = pick && (pick.n === 0 ? pick.turn <= last : marks[pick.turn]?.includes(pick.n)) ? pick : null;
  // A question that another model was asked and did not answer (stopped, or failed) stays the one in view.
  const viewed = turned?.turn ?? (pending ? (pending.again ? asking : last) : Math.min(returned?.way ? asking : (newest ?? last), last));
  const chosen = turned ? (turned.n > 0 ? turned : null) : !busy && marks[viewed]?.length ? { turn: viewed, n: marks[viewed]![0]! } : null;
  const line = chosen && shown[chosen.turn]!.sources[chosen.n - 1]!;
  // The other answers to the question in view, whose lines stand under the page edge.
  const names = groups.map((group) => answerNames(group.map((at) => thread[at]!.by)));
  const others: OtherAnswer[] = (groups[viewed] ?? []).flatMap((place, at) => {
    const turn = thread[place]!;
    if (at === inView(viewed)) return [];
    const { full: name, letter } = names[viewed]![at]!;
    return [{ at, name, letter, read: turn.scope === "read", lines: marksIn(turn.answer, turn.sources.length).map((n) => ({ n, source: turn.sources[n - 1]! })) }];
  });
  const also = line && others.filter((other) => other.lines.some(({ source }) => sameLine(line, source))).map((other) => names[viewed]![other.at]!.brief);
  const slip = line && <AskSlip source={line} chapter={chapterTitle(line.chapterId)} also={also?.join(" and ")} onOpen={onOpenSource} />;
  // In the text, the slip of an older answer lies right under that answer, where the reader is, and in a small card it
  // scrolls with the thread. Else under the edge.
  const underAnswer = chosen !== null && (tight || (inline && chosen.turn < last));

  // One-tap questions: before the first question, and the ones the last answer leads on to. Not while an answer comes,
  // nor over a question that came back.
  const offered = !busy && returned === null && !full;
  // The pages read so far gave no line: the whole book may.
  const wider = offered && !draft && shown[last]!.scope === "read" && marks[last]!.length === 0;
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
      ? returned.message === null ? (returned.way ? "Stopped." : returned.unsent ? "Your question is in the box." : "Stopped. Your question is back in the box.") : ""
      : kept.length > told && newest !== null && shown[newest] ? `${shown[newest].by && models ? `${shown[newest].by.name} answers` : "Answer"}: ${plainAnswer(shown[newest].answer)}` : "";

  const threadRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const boxId = useId();
  // Rendered to a string (the tests do), there is no screen: not narrow.
  const narrow = useSyncExternalStore(onNarrow, isNarrow, () => false);
  const tier = useDeviceTier();

  // Beside the text the card is no taller than the window leaves it, and the thread scrolls inside it (panelMax.ts).
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (!panel || inline || docked || !open) return;
    return trackPanel(panel, tier !== "low", MOST_REM);
  }, [inline, docked, open, tier]);

  const behavior = () => (tier === "low" || inPages() ? "auto" : scrollBehavior());

  // A card the reader just opened (the page marks it, freshNote.ts) takes the keyboard's place: its box, or on a touch
  // screen the card itself, as the screen's keyboard would cover the book and the one-tap questions. One that comes back
  // to the page with its part of the book does not take it again.
  useLayoutEffect(() => {
    if (fresh) (window.matchMedia("(pointer: coarse)").matches ? panelRef.current : boxRef.current)?.focus({ preventScroll: true });
  }, [fresh]);
  // Where it is not at the edge of the screen, the line it asks about stays where it is, and the card has the room of one
  // that has grown (cardPlace.ts), or stays small where there is not that much.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const least = window.matchMedia("(pointer: coarse)").matches ? TIGHT_TOUCH_REM : TIGHT_REM;
    if (panel && !docked && takeFreshNote(note.id)) setRoom(placeCard(panel, note, { need: GROWN_REM, least, whole: true, behavior: behavior() }));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, as the card opens
  }, [note.id, docked]);

  // The box grows with what is typed, from one line to four (the stylesheet holds the most), then scrolls. Measured
  // again when the reader comes to it: a card in a chapter's closed box has no size to measure.
  function grow(): void {
    const box = boxRef.current;
    if (!box) return;
    // At the edge of the screen the card scrolls as one, under its box. Where its end was in sight it still is once the
    // box has grown, so the line over the box (the starters, the last answer) is never cut by it.
    const sheet = docked ? panelRef.current : null;
    const atEnd = sheet !== null && sheet.scrollTop + sheet.clientHeight >= sheet.scrollHeight - 1;
    box.style.height = "auto";
    box.style.height = `${box.scrollHeight + box.offsetHeight - box.clientHeight}px`;
    if (sheet && atEnd) sheet.scrollTop = sheet.scrollHeight;
  }
  useLayoutEffect(grow, [text, open, full]);

  // Beside the text the thread scrolls on its own, and never the page. In the text it is part of the page (ask.css), and
  // the page is the reader's to scroll.
  // Where this card last put the thread: with question number `turn` at its top edge, or as near as it could be.
  const putAt = useRef<{ turn: number; top: number } | null>(null);
  /** What scrolls: the thread, or at the edge of the screen, where there is little room for it, the whole card (ask.css). */
  const roll = () => (docked ? panelRef.current : threadRef.current);
  /** How far that is scrolled with `turn` at its top: at the edge of the screen the card's head stays over it. */
  function topOf(turn: HTMLElement): number {
    if (!docked) return turn.offsetTop;
    return turn.offsetTop + (threadRef.current?.offsetTop ?? 0) - (panelRef.current?.querySelector<HTMLElement>(".note-head")?.offsetHeight ?? 0);
  }
  function put(thread: HTMLElement, turn: number): void {
    const one = thread.querySelectorAll<HTMLElement>(".ask-turn")[turn];
    const top = one && topOf(one);
    if (top !== undefined) thread.scrollTop = top;
    putAt.current = top === undefined ? null : { turn, top: thread.scrollTop };
  }
  /** The place above, while the thread still stands there. Once the reader scrolls the thread it is theirs. */
  function held(thread: HTMLElement): { turn: number; top: number } | null {
    const at = putAt.current;
    if (!at || Math.abs(thread.scrollTop - at.top) <= 1) return at;
    // A thread that grew has no more to scroll by: the browser moved it up, not the reader.
    return thread.scrollTop < at.top && thread.scrollTop >= thread.scrollHeight - thread.clientHeight - 1 ? at : null;
  }

  // A card that comes to the page, or is unfolded, stands at the answer whose line is on the slip.
  useLayoutEffect(() => {
    const thread = roll();
    if (thread && !inline && viewed > 0) put(thread, viewed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the thread comes, not each time another line is picked
  }, [note.id, open]);

  // The slip, the player and the window's height all take their room from the thread, and what stood at its foot would
  // be out of view: the same question is put at its top again.
  useEffect(() => {
    const thread = roll();
    if (!thread || inline) return;
    const watch = new ResizeObserver(() => {
      const at = held(thread);
      if (at) put(thread, at.turn);
    });
    watch.observe(thread);
    return () => watch.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- watched again as another part of the card scrolls
  }, [note.id, open, inline, docked]);

  // A new question is brought up to the thread's top edge as its answer grows, and from there the answer grows
  // downwards, so the lines being read hold still. Up to it as well as down: "Try again" for an earlier question stands
  // at the thread's foot, far under that question. A failure is brought into view: the last line above the box.
  const coming = pending?.answer.length;
  useLayoutEffect(() => {
    const thread = roll();
    if (!thread || inline) return;
    if (!busy) {
      const at = held(thread);
      if (returned?.message) {
        thread.scrollTop = thread.scrollHeight;
        putAt.current = null;
      } else if (at) put(thread, at.turn);
    } else if (coming === 0 || held(thread)) {
      put(thread, [...thread.querySelectorAll(".ask-turn")].findIndex((one) => one.hasAttribute("data-coming")));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the answer grows, and as another part of the card scrolls
  }, [inline, docked, busy, returned, coming]);

  // In the text the box is under the thread, so a question that was just sent can stand above the window, or at its foot
  // with no room for its answer: it is brought to the top. One in the upper part of the window stays where it is.
  useLayoutEffect(() => {
    const turn = inline && busy && threadRef.current?.querySelector(".ask-turn[data-coming]");
    if (!turn) return;
    const box = turn.getBoundingClientRect();
    const high = topbarBottom() + AIR;
    if (box.top >= high && box.top < high + (clearBottom() - high) * 0.4) return;
    if (inPages()) showOnPage(box);
    else window.scrollBy({ top: box.top - high, behavior: behavior() });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each question, as it is sent
  }, [inline, busy]);

  // In the text, a mark or a tab was pressed, not only pointed at: its slip is brought into view. Beside the text the
  // slip is in the card, and the card follows the window by itself (panelMax.ts). In a small card it is at the end of
  // the thread: only the thread scrolls to it, the text stays.
  const pressed = useRef(false);
  useLayoutEffect(() => {
    if (!pressed.current) return;
    pressed.current = false;
    const slip = panelRef.current?.querySelector(".ask-slip");
    if (slip && inline) bringIn(slip, behavior());
    else if (slip && tight && threadRef.current) {
      const thread = threadRef.current;
      thread.scrollBy({ top: slip.getBoundingClientRect().top - thread.getBoundingClientRect().top, behavior: behavior() });
    }
    else if (slip && docked) slip.scrollIntoView({ block: "nearest", behavior: behavior() });
  });

  // Turning to another answer from the page edge: its question is brought back into the thread's view, with its names.
  // The tab that was pressed went with the answer it stood for: the same line's own tab takes the keyboard's place.
  const flipped = useRef<"names" | "tab" | null>(null);
  useLayoutEffect(() => {
    const from = flipped.current;
    if (!from) return;
    flipped.current = null;
    if (from === "tab") panelRef.current?.querySelector<HTMLElement>('.ask-tab[aria-pressed="true"]')?.focus({ preventScroll: true });
    const thread = roll();
    const turn = thread?.querySelectorAll<HTMLElement>(".ask-turn")[viewed];
    if (!thread || !turn || inline) return;
    if (topOf(turn) < thread.scrollTop || topOf(turn) > thread.scrollTop + thread.clientHeight * 0.6) put(thread, viewed);
  });

  /** Turns question number `question` to its answer number `at`, at its line `n` or its first one. */
  function flip(question: number, at: number, n?: number): void {
    if (busy) return;
    const { answer, sources } = thread[groups[question]![at]!]!;
    const first = marksIn(answer, sources.length).sort((a, b) => a - b)[0] ?? 0;
    setFace({ ...face, [question]: at });
    setPick({ turn: question, n: n ?? first });
    flipped.current = document.activeElement?.classList.contains("ask-tab-under") ? "tab" : "names";
  }

  /** The model to ask, as the hook wants it: the usual one is asked by naming none. */
  function wayTo(id: string | null): AskWay {
    const model = modelOf(id);
    if (!model) return {};
    const { maker: _maker, ...by } = model;
    return { by, ...(model.id !== models?.usual && { model: model.id }) };
  }

  /** The answer in view to each question so far: the one a follow-up goes on from. */
  const seenAnswers = () => Object.fromEntries(groups.map((_, question) => [question, inView(question)]));

  /** Puts question number `question` to one more model, by the same pages its first answer was allowed. */
  function askAgain(question: number, way: AskWay): void {
    const first = thread[groups[question]![0]!]!;
    if (busy) return;
    setAsking(question);
    setPick(null);
    ask(first.question, first.scope, { ...way, again: question, shown: seenAnswers() });
    // What opened the list is gone while the answer comes: the box takes the keyboard's place, as after a one-tap question.
    if (!window.matchMedia("(pointer: coarse)").matches) toBox.current = true;
  }

  // Not at once: the open list of models is all that can take the keyboard, and as it shuts it hands the keyboard back to
  // what opened it, which is gone by then. A full thread has no box: there the card itself takes it.
  const toBox = useRef(false);
  useLayoutEffect(() => {
    if (!toBox.current || list) return;
    toBox.current = false;
    (boxRef.current ?? panelRef.current)?.focus({ preventScroll: true });
  });

  function send(question = text.trim(), scope: AskScope = opened ? "book" : "read"): void {
    if (!question || busy || full) return;
    setText("");
    // The next answer shows its own first line.
    setPick(null);
    ask(question, scope, { ...wayTo(nextModel), shown: seenAnswers() });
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
    faces.delete(note.id);
    nextModels.delete(note.id);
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

  // Where the card has little room they are at the end of the thread, which scrolls.
  const onward = more && !draft && (
    <div className="ask-more ask-next" role="group" aria-label="Questions to go on with">
      {wider && (
        <button
          type="button"
          onClick={() => {
            setOpened(true);
            tap(shown[last]!.question, "book");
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
      data-dock={side}
      style={style}
      // While an answer comes, pointing at a mark picks nothing: the text moves under a mouse that is still.
      data-still={busy || undefined}
      // What stands under the thread, for the room the thread may take (ask.css).
      data-slip={(slip !== null && !underAnswer) || undefined}
      data-more={more || undefined}
      data-snug={snug || undefined}
      data-tight={tight || undefined}
      data-common={others.some((other) => other.lines.length > 0) || undefined}
      aria-label={boxed ? (turns[0] ? `Ask: ${turns[0].question.slice(0, 60)}` : "New question about this chapter") : `Ask: ${note.quote.slice(0, 60)}`}
      onClickCapture={(event) => {
        if ((event.target as Element).closest(".ask-mark, .ask-tab")) pressed.current = true;
      }}
    >
      {!open && !inline && !boxed && <FoldedLine label="Ask" words={turns[0]?.question} onOpen={fold} />}
      {/* In a chapter's box a draft is only its question box, and Close is in the line under it. */}
      {(!boxed || !draft) && (
        <header className="note-head">
          {!boxed && <span className="note-label">Ask</span>}
          <div className="note-head-actions">
            {/* Beside the text the thread is kept from the head. In the text, from the card's last line. */}
            {!inline && !docked && !draft && save("Save")}
            {!draft && docked && (
              <button type="button" className="icon-button" key="close" aria-label="Close" title="Close" onClick={close}>
                <X size={16} aria-hidden />
              </button>
            )}
            {!draft && !docked && (
              <button type="button" className="icon-button note-collapse" aria-expanded={open} aria-label={open ? "Collapse answers" : "Expand answers"} onClick={fold}>
                <ChevronDown size={18} aria-hidden />
              </button>
            )}
            {/* A draft closes from its head, as a box that just opened. A kept thread in the text is removed from its
                last line, well away from the fold button a thumb aims at. */}
            {(draft || (!inline && !docked)) && (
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
            <section className="ask-turn" key={at} data-coming={turn === pending || undefined} data-still={(inline && at !== viewed) || undefined}>
              <Question className="ask-question" dir="auto">
                {turn.question}
              </Question>
              {(models || names[at]!.length > 1) && (
                <AskNames
                  names={names[at]!}
                  shown={inView(at)}
                  onShow={(answer) => flip(at, answer)}
                  busy={busy}
                  onAnother={!busy && models && names[at]!.length < MAX_ASK_ANSWERS && models.models.some((model) => !groups[at]!.some((place) => thread[place]!.by?.id === model.id)) ? (opener) => setList({ opener, again: at }) : undefined}
                />
              )}
              {turn === pending && !turn.answer ? (
                <p className="ask-wait">
                  {waiting(turn.scope)} <span className="writing" aria-hidden />
                </p>
              ) : (
                <AskAnswer key={inView(at)} turn={turn} writing={turn === pending} picked={chosen?.turn === at ? chosen.n : null} onPick={(n) => setPick({ turn: at, n })} />
              )}
              {underAnswer && chosen.turn === at && slip}
            </section>
          ))}
          {snug && onward}
          {returned?.message && (
            <p className="inline-error ask-error" role="alert">
              {returned.message}{" "}
              {returned.retry && (
                <button type="button" className="link-button" onClick={() => (returned.way ? askAgain(asking, returned.way) : send(text.trim() || returned.question))}>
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
          others={others}
          onFlip={(at, n) => flip(viewed, at, n)}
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
      {open && !snug && onward}
      {open && (
        <footer className="ask-foot">
          {full ? (
            <p className="ask-full">
              {/* Another model may still answer one of its questions, and that answer can be stopped as any other. */}
              {busy ? "Another model is answering." : "This card is full. Start a new question from the page."}
              {busy && (
                <>
                  {" "}
                  <button type="button" className="link-button" onClick={stop}>
                    Stop
                  </button>
                </>
              )}
            </p>
          ) : (
            <form
              className="ask-form"
              onSubmit={(event) => {
                event.preventDefault();
                send();
              }}
            >
              <div className="ask-box">
                {/* The frame is the label: a tap on its edge is a tap in the box. */}
                <label className="ask-field" htmlFor={boxId}>
                  <span className="visually-hidden">Your question about {boxed ? "this chapter" : "this passage"}</span>
                  <textarea
                    ref={boxRef}
                    id={boxId}
                    rows={1}
                    dir="auto"
                    value={text}
                    maxLength={MAX_ASK_QUESTION_CHARS}
                    placeholder={narrow ? "Your question" : draft && !busy ? (boxed ? "Ask about this chapter" : "Ask about these words") : "Ask another question"}
                    // Not disabled while an answer comes: that would drop the keyboard's place in the card.
                    readOnly={busy}
                    enterKeyHint="send"
                    aria-describedby={left <= NEAR_LIMIT ? `${boxId}-left` : undefined}
                    onChange={(event) => setText(event.target.value)}
                    onFocus={grow}
                    onKeyDown={onKey}
                  />
                </label>
                {models && asked && (
                  <button
                    type="button"
                    className="ask-model"
                    aria-haspopup="dialog"
                    aria-label={`Model for your next question: ${asked.name}`}
                    title={asked.name}
                    data-other={asked.id !== models.usual || undefined}
                    aria-disabled={busy || undefined}
                    onClick={busy ? undefined : (event) => setList({ opener: event.currentTarget })}
                  >
                    <span>{briefName(asked.name, models.models.map((model) => model.name))}</span>
                    <ChevronDown size={14} aria-hidden />
                  </button>
                )}
                <Speak value={text} onWords={setText} max={MAX_ASK_QUESTION_CHARS} card={panelRef} quote={note.quote || undefined} busy={busy} field={boxRef} />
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
      {open && (inline || docked) && !draft && (
        <div className="ask-last">
          {save("Save to notebook")}
          <button type="button" className="icon-button note-remove" aria-label="Remove note" title="Remove note" onClick={remove}>
            <Trash2 size={18} aria-hidden />
          </button>
        </div>
      )}
      {models && list && (
        <AskModelList
          models={models}
          title={list.again === undefined ? "Answer my next questions with" : "Ask the same question to"}
          foot={list.again === undefined ? "Only in this card. A new card starts with the usual model." : "Counts as one more question today."}
          answered={list.again === undefined ? undefined : groups[list.again]!.flatMap((place) => thread[place]!.by?.id ?? [])}
          picked={list.again === undefined ? asked?.id : undefined}
          opener={list.opener}
          onClose={() => setList(null)}
          onPick={(model) => {
            setList(null);
            if (list.again === undefined) setNextModel(model.id === models.usual ? null : model.id);
            else askAgain(list.again, wayTo(model.id));
          }}
        />
      )}
      <p className="visually-hidden" role="status">
        {said}
      </p>
    </aside>
  );
}
