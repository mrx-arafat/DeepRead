import { describe, expect, it } from "vitest";
import { type Bars, barsAfter } from "./useQuietBars.ts";

const after = (start: Bars, ...travel: number[]) => travel.reduce(barsAfter, start).away;
const SHOWN = { away: false, at: 0 };

describe("a phone's bars", () => {
  it("should stay for a wobble and go once the reader scrolls on", () => {
    expect(after(SHOWN, 10, 20)).toBe(false);
    expect(after(SHOWN, 10, 20, 30)).toBe(true);
  });

  it("should come back for a small scroll up, however far down the reader has gone", () => {
    expect(after(SHOWN, 30, 900, 892)).toBe(true);
    expect(after(SHOWN, 30, 900, 885)).toBe(false);
  });

  it("should count a scroll on from where the reader turned round, not from where the finger landed", () => {
    expect(after(SHOWN, -200, -180)).toBe(false);
    expect(after(SHOWN, -200, -170)).toBe(true);
  });
});
