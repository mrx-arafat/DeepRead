// "Check what stayed": the questions after a run of speed reading. They are asked for when the reader asks, about the
// text of that run only, and the server cuts that text itself from the places the run began and ended at.

import { useCallback, useEffect, useRef, useState } from "react";
import { MIN_CHECK_WORDS } from "../../../shared/types.ts";
import type { Block, Chapter, QuizQuestion, SpeedCheckRequest } from "../../../shared/types.ts";
import { api } from "../../api.ts";
import { listenBlocks } from "../listenBlocks.ts";
import type { SentenceAt } from "../textRanges.ts";
import { countWords } from "./pace.ts";

export type SpeedCheck = { status: "idle" | "loading" | "ready" | "error"; questions: QuizQuestion[]; error: string | null; ask: () => void };

/** What is shown, and the request it is the answer to. */
type Answer = Omit<SpeedCheck, "ask"> & { key: string | null };

const NO_QUESTIONS: QuizQuestion[] = [];
const IDLE: Answer = { key: null, status: "idle", questions: NO_QUESTIONS, error: null };

/**
 * The questions on a run's text. Nothing is asked until `ask` is called, and then once: again only after a failure. A
 * new request (another run) starts from nothing, and an answer that arrives for the one before is dropped.
 * Null with no request: there is nothing to ask about, and the run's card then says nothing about questions.
 */
export function useSpeedCheck(request: SpeedCheckRequest | null): SpeedCheck | null {
  // The page makes the request anew each time it draws: it is the same request for as long as it says the same.
  const key = request ? JSON.stringify(request) : null;
  const [answer, setAnswer] = useState<Answer>(IDLE);
  // The request that is out or answered. `stop` tells its answer apart from one for a request before it.
  const out = useRef<{ key: string; stop: AbortController } | null>(null);

  useEffect(
    () => () => {
      if (out.current?.key !== key) return;
      out.current.stop.abort();
      out.current = null;
      // Its answer will be dropped: coming back to this request must not find it still waiting.
      setAnswer((shown) => (shown.status === "loading" ? IDLE : shown));
    },
    [key],
  );

  const ask = useCallback((): void => {
    if (key === null || out.current?.key === key) return;
    const stop = new AbortController();
    out.current = { key, stop };
    const mine = (): boolean => out.current?.stop === stop;
    setAnswer({ key, status: "loading", questions: NO_QUESTIONS, error: null });
    api.speedCheck(JSON.parse(key) as SpeedCheckRequest, stop.signal).then(
      (questions) => {
        if (mine()) setAnswer({ key, status: "ready", questions, error: null });
      },
      (error: unknown) => {
        if (!mine()) return;
        // No longer out, so the reader can ask again.
        out.current = null;
        setAnswer({ key, status: "error", questions: NO_QUESTIONS, error: error instanceof Error ? error.message : "The questions could not be loaded." });
      },
    );
  }, [key]);

  if (key === null) return null;
  const shown = answer.key === key ? answer : IDLE;
  return { status: shown.status, questions: shown.questions, error: shown.error, ask };
}

/** The words between two places of `blocks`, counted as the run's own words are. */
function wordsBetween(blocks: Block[], from: SentenceAt, to: SentenceAt): number {
  const first = blocks.findIndex((block) => block.id === from.blockId);
  const last = blocks.findIndex((block) => block.id === to.blockId);
  if (first === -1) return 0;
  let words = 0;
  for (let at = first; at <= last; at += 1) words += countWords(blocks[at]!.text.slice(at === first ? from.start : 0, at === last ? to.start : undefined));
  return words;
}

/**
 * The part of a run to ask about, for useSpeedCheck. The questions are on one chapter's text, so a run that went over a
 * chapter's end is asked about its last chapter with enough text (MIN_CHECK_WORDS, the server's own least), from that
 * chapter's top or to its end. Null when no chapter of the run has enough: there is nothing to check then.
 * `chapters` are the ones on the page, in reading order; `run.to` is where the reading stopped, and must be among them.
 */
export function partToCheck(chapters: Chapter[], run: { from: SentenceAt; to: SentenceAt }): Pick<SpeedCheckRequest, "chapterId" | "from" | "to"> | null {
  // As the mark walks them: each chapter's title, then its text.
  const walked = chapters.map((chapter) => ({ chapter, blocks: listenBlocks([chapter]) }));
  const first = walked.findIndex(({ blocks }) => blocks.some((block) => block.id === run.from.blockId));
  const last = walked.findIndex(({ blocks }) => blocks.some((block) => block.id === run.to.blockId));
  // A run that began in a chapter no longer on the page is asked about from the top of what is.
  for (let at = last; at >= Math.max(first, 0); at -= 1) {
    const { chapter, blocks } = walked[at]!;
    const end = blocks.at(-1)!;
    const from = at === first ? run.from : { blockId: blocks[0]!.id, start: 0 };
    const to = at === last ? run.to : { blockId: end.id, start: end.text.length };
    if (wordsBetween(blocks, from, to) >= MIN_CHECK_WORDS) return { chapterId: chapter.id, from, to };
  }
  return null;
}
