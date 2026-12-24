import { useEffect, useRef, useState } from "react";
import type { AskAnswerer, AskNote, AskRequest, AskScope, AskTurn } from "../../../shared/types.ts";
import { ApiFailure, streamAsk } from "../../api.ts";
import { askGroups, withAnswer } from "./answers.ts";
import { knownMarks } from "./askText.ts";

/** How a question is asked, where that is not the usual way. */
export type AskWay = {
  /** The model asked, by the name its answer will carry. */
  by?: AskAnswerer;
  /** The pick to send. Left out for the usual model, which the server asks anyway. */
  model?: string;
  /** The number of the question this is another answer to, among the thread's questions. Left out for a new question. */
  again?: number;
  /** Which answer to each earlier question the reader has in view: the one a follow-up goes on from. The last where it says nothing. */
  shown?: Readonly<Record<number, number>>;
};

export type AskState = {
  /** The thread as it was when the last answer finished here. The page's own note has it too, a moment later or at once. */
  kept: AskTurn[];
  /** The number of the question whose answer finished last on this page, among the thread's questions. */
  newest: number | null;
  /** The question being answered now, with what has come of its answer. */
  pending: AskTurn | null;
  /**
   * The question that got no answer, to go back into the box, and the sentence that says why. No sentence when the
   * reader stopped it themselves. `retry`: asking again can help. `way`: it was a question for another model to answer
   * too, so it has its answer in the thread and does not go back into the box.
   */
  returned: { question: string; message: string | null; retry: boolean; way?: AskWay } | null;
  /** Questions the last answer leads on to, to offer under it. Gone with the next question, and never kept with the note. */
  next: string[];
};

export type Ask = AskState & {
  /** Every finished turn of the thread. */
  turns: AskTurn[];
  ask: (question: string, scope: AskScope, way?: AskWay) => void;
  stop: () => void;
};

const NO_ANSWER = "The answer could not be loaded.";

/**
 * Whether asking again can help: not when DeepRead refused the question before the answer began (no access, too long,
 * no such book), nor when the server said inside the stream that a second try cannot help (the day's limit used up, no
 * helper), which api.ts gives the same way.
 */
function worthRetrying(error: unknown): boolean {
  return !(error instanceof ApiFailure) || error.status === 0 || error.status === 408 || error.status === 429 || error.status >= 500;
}

/**
 * Asks the book the reader's questions about `note`'s passage, one at a time. A finished answer goes to `onTurns`
 * once, with the whole thread; one that failed or was stopped is not kept, and its question comes back. `onBusy` is
 * told while an answer is on its way, and the answer is given up when the card goes away.
 */
export function useAsk(note: AskNote, bookId: string, onTurns: (note: AskNote, turns: AskTurn[]) => void, onBusy: (id: string, busy: boolean) => void): Ask {
  const [state, setState] = useState<AskState>({ kept: [], newest: null, pending: null, returned: null, next: [] });
  // A thread only grows: the longer of what finished here and what the page holds is the thread.
  const turns = note.turns.length >= state.kept.length ? note.turns : state.kept;
  // An answer finishes long after it was asked for: it is kept with the note, and told to the page, as they are then.
  const now = useRef({ note, turns, onTurns, onBusy });
  now.current = { note, turns, onTurns, onBusy };
  const running = useRef<AbortController | null>(null);
  const asked = useRef<AskWay>({});

  /** The end of the answer `controller` was asked for; false when it was already given up. Tells the page once. */
  function ended(controller: AbortController): boolean {
    if (running.current !== controller) return false;
    running.current = null;
    now.current.onBusy(now.current.note.id, false);
    return true;
  }

  function ask(question: string, scope: AskScope, way: AskWay = {}): void {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    asked.current = way;
    const { note, turns, onBusy } = now.current;
    onBusy(note.id, true);
    const groups = askGroups(turns);
    const to = way.again ?? groups.length;
    const turn = { question, scope, ...(way.by && { by: way.by }), ...(way.again !== undefined && { again: true as const }) };
    setState((was) => ({ kept: was.kept, newest: was.newest, pending: { ...turn, answer: "", sources: [] }, returned: null, next: [] }));
    const body: AskRequest = {
      bookId,
      chapterId: note.chapterId,
      blockId: note.blockId,
      quote: note.quote,
      ...(note.offset !== undefined && { offset: note.offset }),
      question,
      scope,
      // One answer to each question before this one: never what another model said to the same question.
      history: groups.slice(0, to).map((group, at) => {
        const { question, answer } = turns[group[way.shown?.[at] ?? group.length - 1] ?? group[0]!]!;
        return { question, answer };
      }),
      lang: note.lang,
      ...(way.model !== undefined && { model: way.model }),
    };
    streamAsk(
      body,
      (soFar) => {
        if (running.current === controller) setState((was) => ({ ...was, pending: { ...turn, ...soFar } }));
      },
      controller.signal,
    ).then(
      ({ answer, sources, next, by }) => {
        if (!ended(controller)) return;
        const { by: _expected, ...rest } = turn;
        // Its own word on who answered: the usual helper may have failed, and another one stood in.
        const thread = withAnswer<AskTurn>(now.current.turns, { ...rest, answer: knownMarks(answer, sources.length), sources, ...(by && { by }) }, to);
        // What an answer leads on to is offered under the thread, so only the last question's counts.
        setState({ kept: thread, newest: to, pending: null, returned: null, next: to === askGroups(thread).length - 1 ? next : [] });
        now.current.onTurns(now.current.note, thread);
      },
      (error: unknown) => {
        if (!ended(controller)) return;
        const message = error instanceof Error ? error.message : NO_ANSWER;
        setState((was) => ({ kept: was.kept, newest: was.newest, pending: null, returned: { question, message, retry: worthRetrying(error), ...(way.again !== undefined && { way }) }, next: [] }));
      },
    );
  }

  function stop(): void {
    const controller = running.current;
    if (!controller || !ended(controller)) return;
    controller.abort();
    setState((was) => ({
      kept: was.kept,
      newest: was.newest,
      pending: null,
      returned: was.pending && { question: was.pending.question, message: null, retry: false, ...(was.pending.again && { way: asked.current }) },
      next: [],
    }));
  }

  // The card went away (removed, or its part of the page left): nobody is there to read the answer.
  useEffect(
    () => () => {
      const controller = running.current;
      if (controller && ended(controller)) controller.abort();
    },
    [],
  );

  return { ...state, turns, ask, stop };
}
