import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { api } from "../../api.ts";
import { forgetOldText } from "../chapterCache.ts";
import { PauseQuestion } from "./PauseQuestion.tsx";

/** The question as it is drawn when the chapter comes onto the page, and what its first button does. */
function draw(): { html: string; ask: () => void } {
  let box: ReactElement<{ children: ReactElement<{ onClick: () => void }>[] }>;
  const Drawn = () => (box = PauseQuestion({ storeKey: "ana\nfixed\nc4\nbn", bookId: "fixed", chapterId: "c4", lang: "bn" }) as typeof box);
  const html = renderToStaticMarkup(<Drawn />);
  return { html, ask: () => box.props.children[0]!.props.onClick() };
}

it("should not bring a question on the old text back under the chapter that has its id after a Fix", async () => {
  vi.spyOn(api, "chapterQuiz").mockResolvedValue([{ question: "Where did the train stop?", options: ["Calcutta", "Delhi"], answer: 0, why: "It says so." }]);
  forgetOldText("fixed", undefined);
  draw().ask();
  await vi.waitFor(() => expect(draw().html).toContain("Where did the train stop?"));
  // Back at the chapter, with the same text: it is there again at once.
  forgetOldText("fixed", undefined);
  expect(draw().html).toContain("Where did the train stop?");
  forgetOldText("fixed", "v2");
  expect(draw().html).not.toContain("Where did the train stop?");
  expect(draw().html).toContain("Ask me a question");
});
