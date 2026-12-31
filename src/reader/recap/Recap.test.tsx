import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { streamRecap } from "../../api.ts";
import { forgetOldText } from "../chapterCache.ts";
import { useStreamed } from "../useAiStream.ts";
import { Recap } from "./Recap.tsx";

vi.mock("../../api.ts", async (original) => ({ ...(await original<typeof import("../../api.ts")>()), streamRecap: vi.fn() }));
vi.mock("../useAiStream.ts", () => ({ useStreamed: vi.fn((_send, _body, empty) => ({ value: empty, status: "idle", error: null, retry: () => {} })) }));

/** The box as it is drawn when the chapter comes onto the page, and what its button does. */
function draw(bookId: string): { html: string; ask: () => void } {
  let box: ReactElement<{ onAsk: () => void }>;
  const Drawn = () => (box = Recap({ bookId, chapterId: "c4", lang: "bn", own: false, chapterTitle: () => undefined, onOpen: () => {} }) as typeof box);
  const html = renderToStaticMarkup(<Drawn />);
  return { html, ask: () => box.props.onAsk() };
}

it("should not bring a summary of the old text back under the chapter that has its id after a Fix", async () => {
  for (const bookId of ["fixed", "other"]) {
    forgetOldText(bookId, undefined);
    draw(bookId).ask();
    draw(bookId);
    const [send, body] = vi.mocked(useStreamed).mock.lastCall!;
    vi.mocked(streamRecap).mockResolvedValueOnce({ text: "The train reached Calcutta at night.", sources: [] });
    await send(body, () => {}, new AbortController().signal);
    // Back at the chapter, with the same text: the summary is there again at once.
    forgetOldText(bookId, undefined);
    expect(draw(bookId).html).toContain("The train reached Calcutta at night.");
  }
  forgetOldText("fixed", "v2");
  const { html } = draw("fixed");
  expect(html).not.toContain("Calcutta");
  expect(html).toContain("Get a summary");
  expect(draw("other").html).toContain("Calcutta");
});
