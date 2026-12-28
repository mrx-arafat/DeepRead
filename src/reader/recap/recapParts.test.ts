import { describe, expect, it } from "vitest";
import type { AskSource } from "../../../shared/types.ts";
import { recapParts } from "./recapParts.ts";

const line = (chapterId: string, quote: string): AskSource => ({ chapterId, blockId: `${chapterId}-b1`, offset: 0, quote, before: "", after: "", part: 0 });
const SOURCES = [line("c2", "He shut the gate."), line("c1", "The gate was always open."), line("c2", "Nobody came back.")];
const TEXT = [
  "**In short:** He leaves home.",
  "",
  "**Point by point:**",
  "- He shuts the gate. [[1]]",
  "- He walks.",
  "**Cause and effect:**",
  "- The river rose => the road was lost. [[3]]",
  "**Links to earlier chapters:**",
  "- The gate stood open in The House. [[2]]",
  "- A link with no line of the book.",
  "**Who and what:**",
  "- Karim: the ferryman.",
  "**Lines worth keeping:**",
  "- It says it all. [[3]]",
  "- A line that is not in the book.",
].join("\n");

describe("the parts of a summary", () => {
  it("sets each part by its name, and leaves out a link or a line that the book does not have", () => {
    expect(recapParts(TEXT, SOURCES, false)).toEqual([
      { kind: "short", name: "In short", lines: [["He leaves home."]] },
      { kind: "points", name: "Point by point", lines: [["He shuts the gate. ", 1], ["He walks."]] },
      { kind: "causes", name: "Cause and effect", rows: [{ cause: ["The river rose"], effect: ["the road was lost. ", 3] }] },
      { kind: "links", name: "Links to earlier chapters", rows: [{ words: ["The gate stood open in The House. "], source: SOURCES[1] }] },
      { kind: "who", name: "Who and what", rows: [{ name: "Karim", words: ["the ferryman."] }] },
      { kind: "lines", name: "Lines worth keeping", rows: [{ words: ["It says it all. "], source: SOURCES[2] }] },
    ]);
  });

  it("shows the link being written before its line has come", () => {
    expect(recapParts("**Links to earlier chapters:**\n- The gate stood", SOURCES, true)).toEqual([
      { kind: "links", name: "Links to earlier chapters", rows: [{ words: ["The gate stood"], source: null }] },
    ]);
  });
});
