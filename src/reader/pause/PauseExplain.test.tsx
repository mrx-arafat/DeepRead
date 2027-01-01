import { isValidElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { streamExplainBack } from "../../api.ts";
import { forgetOldText } from "../chapterCache.ts";
import { PauseExplain } from "./PauseExplain.tsx";

vi.mock("../../api.ts", async (original) => ({ ...(await original<typeof import("../../api.ts")>()), streamExplainBack: vi.fn() }));
// The microphone needs a browser, and is voice-card's to test (hear/).
vi.mock("../../hear/Speak.tsx", () => ({ Speak: () => null }));

type Drawn = ReactElement<{ children?: unknown; onClick?: () => void; onChange?: (event: unknown) => void; onSubmit?: (event: unknown) => void }>;
/** The elements the part itself is made of, in reading order. */
const own = (node: unknown): Drawn[] => (Array.isArray(node) ? node.flatMap(own) : isValidElement(node) ? [node as Drawn, ...own((node as Drawn).props.children)] : []);
const words = (node: unknown): string => (typeof node === "string" ? node : Array.isArray(node) ? node.map(words).join("") : isValidElement(node) ? words((node as Drawn).props.children) : "");

/** The part as it is drawn when the chapter comes onto the page, and what the reader can do in it. */
function draw(): { html: string; press: (label: string) => void; type: (text: string) => void; check: () => void } {
  let part: ReactElement | undefined;
  const Part = () => (part = PauseExplain({ storeKey: "ana\nwalden\nc4", bookId: "walden", chapterId: "c4", lang: "bn", own: true, chapterTitle: () => "The Road", onOpen: () => {} }));
  const html = renderToStaticMarkup(<Part />);
  const all = own(part);
  return {
    html,
    press: (label) => all.find((one) => one.type === "button" && words(one).trim() === label)!.props.onClick!(),
    type: (text) => all.find((one) => one.type === "textarea")!.props.onChange!({ target: { value: text } }),
    check: () => all.find((one) => one.type === "form")!.props.onSubmit!({ preventDefault: () => {} }),
  };
}

const ANSWER = {
  text: "**You left out:**\n- The gate was shut when he came home. [[1]]",
  sources: [{ chapterId: "c4", blockId: "c4-b1", offset: 4, quote: "gate was shut when he came home", before: "The ", after: ".", part: 0.5 }],
};
const settled = () => new Promise((resolve) => setTimeout(resolve));

it("should open only when asked, send the checked words, keep them with their answer while the page lives, and keep the words when it fails", async () => {
  forgetOldText("walden", undefined);
  expect(draw().html).not.toContain("<textarea");
  draw().press("Explain it back");
  draw().type("He walked to the bridge.");
  expect(streamExplainBack).not.toHaveBeenCalled();

  vi.mocked(streamExplainBack).mockResolvedValueOnce(ANSWER);
  draw().check();
  await vi.waitFor(() => expect(draw().html).toContain("You left out"));
  expect(vi.mocked(streamExplainBack).mock.calls.map(([body]) => body)).toEqual([{ bookId: "walden", chapterId: "c4", text: "He walked to the bridge.", lang: "bn", own: true }]);
  // Drawn as the summary is: the point, its last word held to the small mark that opens its line of the book. What was
  // said is with it.
  const answered = draw().html;
  expect(answered).toContain('The gate was shut when he came <span class="ask-held">home. <button type="button" class="recap-mark"');
  expect(answered).toContain('aria-label="The line in the book: gate was shut when he came home"');
  expect(answered).toContain("He walked to the bridge.");
  expect(answered).not.toContain("<textarea");

  // Again: an empty box. A failure leaves what was said in it.
  draw().press("Explain it again");
  expect(draw().html).toContain("></textarea>");
  draw().type("He flew over the bridge.");
  vi.mocked(streamExplainBack).mockRejectedValueOnce(new Error("The AI helper cannot answer right now."));
  draw().check();
  await settled();
  expect(streamExplainBack).toHaveBeenCalledTimes(2);
  expect(draw().html).toContain(">He flew over the bridge.</textarea>");

  // After "Fix broken text" the same chapter id can be another chapter: nothing said about the old one comes back.
  forgetOldText("walden", "v2");
  expect(draw().html).not.toContain("<textarea");
  expect(draw().html).not.toContain("He flew");
});
