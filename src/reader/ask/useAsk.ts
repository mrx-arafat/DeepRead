import { useEffect, useRef, useState } from "react";
import type { AskNote, AskRequest, AskScope, AskTurn } from "../../../shared/types.ts";
import { ApiFailure, streamAsk } from "../../api.ts";
import { knownMarks } from "./askText.ts";

export type AskState = {
  /** The thread as it was when the last answer finished here. The page's own note has it too, a moment later or at once. */
  kept: AskTurn[];
  /** The question being answered now, with what has come of its answer. */
  pending: AskTurn | null;
  /**
   * The question that got no answer, to go back into the box, and the sentence that says why. No sentence when the
   * reader stopped it themselves. `retry`: asking again can help.
   */
  returned: { question: string; message: string | null; retry: boolean } | null;
  /** Questions the last answer leads on to, to offer under it. Gone with the next question, and never kept with the note. */
  next: string[];
};

export type Ask = AskState & {
  /** Every finished turn of the thread. */
  turns: AskTurn[];
  ask: (question: string, scope: AskScope) => void;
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
  const [state, setState] = useState<AskState>({ kept: [], pending: null, returned: null, next: [] });
  // A thread only grows: the longer of what finished here and what the page holds is the thread.
  const turns = note.turns.length >= state.kept.length ? note.turns : state.kept;
  // An answer finishes long after it was asked for: it is kept with the note, and told to the page, as they are then.
  const now = useRef({ note, turns, onTurns, onBusy });
  now.current = { note, turns, onTurns, onBusy };
  const running = useRef<AbortController | null>(null);

  /** The end of the answer `controller` was asked for; false when it was already given up. Tells the page once. */
  function ended(controller: AbortController): boolean {
    if (running.current !== controller) return false;
    running.current = null;
    now.current.onBusy(now.current.note.id, false);
    return true;
  }

  function ask(question: string, scope: AskScope): void {
    if (running.current) return;
    const controller = new AbortController();
    running.current = controller;
    const { note, turns, onBusy } = now.current;
    onBusy(note.id, true);
    setState((was) => ({ kept: was.kept, pending: { question, scope, answer: "", sources: [] }, returned: null, next: [] }));
    const body: AskRequest = {
      bookId,
      chapterId: note.chapterId,
      blockId: note.blockId,
      quote: note.quote,
      ...(note.offset !== undefined && { offset: note.offset }),
      question,
      scope,
      history: turns.map((turn) => ({ question: turn.question, answer: turn.answer })),
      lang: note.lang,
    };
    streamAsk(
      body,
      (soFar) => {
        if (running.current === controller) setState((was) => ({ ...was, pending: { question, scope, ...soFar } }));
      },
      controller.signal,
    ).then(
      ({ answer, sources, next }) => {
        if (!ended(controller)) return;
        const thread = [...now.current.turns, { question, scope, answer: knownMarks(answer, sources.length), sources }];
        setState({ kept: thread, pending: null, returned: null, next });
        now.current.onTurns(now.current.note, thread);
      },
      (error: unknown) => {
        if (!ended(controller)) return;
        const message = error instanceof Error ? error.message : NO_ANSWER;
        setState((was) => ({ kept: was.kept, pending: null, returned: { question, message, retry: worthRetrying(error) }, next: [] }));
      },
    );
  }

  function stop(): void {
    const controller = running.current;
    if (!controller || !ended(controller)) return;
    controller.abort();
    setState((was) => ({ kept: was.kept, pending: null, returned: was.pending && { question: was.pending.question, message: null, retry: false }, next: [] }));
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
