// What a summary is written from, and that only lines the book really has are kept with it.
import { describe, expect, it } from "vitest";
import type { Chapter, ParsedBook } from "../shared/types.ts";
import type { Llm } from "./llm.ts";
import { recapEvents, recapPassage, writeRecap, type KeptRecap } from "./recap.ts";

const chapter = (id: string, title: string, texts: string[], kind: Chapter["kind"] = "body"): Chapter => ({
  id, title, kind, startPage: 1, endPage: 1, blocks: texts.map((text, at) => ({ id: `${id}-b${at}`, type: "paragraph", text, page: 1 })),
});
const THIRD = chapter("c3", "The Road", ["The ferry had gone, so he walked to the bridge.", "The gate was shut when he came home."]);
const BOOK = {
  title: "The Gate",
  chapters: [chapter("c1", "Copyright", ["All rights reserved."], "front"), chapter("c2", "The House", ["The gate of the house was always open."]), THIRD, chapter("c4", "The End", ["He never saw the gate again."])],
} as unknown as ParsedBook;

const saying = (text: string): Llm => ({ model: () => "test", streamText: async function* () { yield* text.match(/[\s\S]{1,7}/g) ?? []; } });

async function collect(text: string): Promise<{ events: unknown[]; kept: KeptRecap }> {
  const run = writeRecap(recapPassage(BOOK, THIRD), { system: "", user: "" }, saying(text), new AbortController().signal);
  const events: unknown[] = [];
  for (;;) {
    const step = await run.next();
    if (step.done) return { events, kept: step.value };
    events.push(step.value);
  }
}

describe("the summary after a chapter", () => {
  it("draws on the chapter and the main chapters before it, never on a later one", () => {
    const { own, earlier } = recapPassage(BOOK, THIRD);
    expect(own.map((one) => one.block.id)).toEqual(["c3-b0", "c3-b1"]);
    expect(earlier.map((one) => one.block.id)).toEqual(["c2-b0"]);
  });

  it("keeps the lines the book has, here and in an earlier chapter, and drops one it does not have", async () => {
    const { kept } = await collect("<answer>**Point by point:**\n- He walks. [[2: he walked to the bridge]]\n- He flies. [[2: he flew over the bridge]]\n**Links to earlier chapters:**\n- It stood open before. [[1: gate of the house was always open]]</answer>");
    expect(kept.text).toBe("**Point by point:**\n- He walks. [[1]]\n- He flies.\n**Links to earlier chapters:**\n- It stood open before. [[2]]");
    expect(kept.sources.map((one) => [one.chapterId, one.quote])).toEqual([["c3", "he walked to the bridge"], ["c2", "gate of the house was always open"]]);
    expect([...recapEvents(kept)].map((one) => one.event)).toEqual(["source", "source", "delta"]);
  });
});
