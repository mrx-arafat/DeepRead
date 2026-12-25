import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SpeedBar, type SpeedBarProps } from "./SpeedBar.tsx";

const nothing = (): void => {};
const bar = (props: Partial<SpeedBarProps>): string =>
  renderToStaticMarkup(
    <SpeedBar place="top" mode="pacer" playing={false} wpm={250} minutesLeft={12} note={null} onToggle={nothing} onPrevious={nothing} onNext={nothing}
      onPace={nothing} onLeave={nothing} onDone={nothing} playRef={null} settings={<button type="button" aria-label="Reading settings" />} {...props} />,
  );

/** What each button is called, in the order Tab reaches them. */
const buttons = (html: string): string[] =>
  [...html.matchAll(/<button([^>]*)>(.*?)<\/button>/gs)].map(([, tag, inside]) => /aria-label="([^"]*)"/.exec(tag!)?.[1] ?? inside!.replace(/<[^>]*>/g, ""));

const MOVES = ["Previous sentence", "Play", "Next sentence"];
const note = { text: "The next chapter did not open.", action: { label: "Try again", run: nothing } };

describe("SpeedBar", () => {
  it("should hold everything in the top bar, with the unit beside the number and inside the stepper", () => {
    const html = bar({});
    expect(buttons(html)).toEqual(["Leave Pacer", ...MOVES, "Slower", "Faster", "Reading settings"]);
    expect(html).toContain("About 12 min left");
    expect(html).toMatch(/250.*words .*a minute.*aria-label="Faster"/s);
    expect(buttons(bar({ playing: true, mode: "flash" })).slice(0, 3)).toEqual(["Leave Flash", "Previous sentence", "Pause"]);
    expect(bar({ minutesLeft: 0.4 })).toContain("Under a minute left");
  });

  it("should show the controls in the dock only while the mark stands still", () => {
    expect(buttons(bar({ place: "dock" }))).toEqual(["Leave Pacer", ...MOVES, "Slower", "Faster"]);
    expect(buttons(bar({ place: "dock", playing: true }))).toEqual(["Press the page to pause"]);
  });

  it("should put a note in the bar's own place, and never keep its button from the reader", () => {
    expect(buttons(bar({ note }))).toEqual(["Leave Pacer", ...MOVES, "Try again", "Reading settings"]);
    expect(buttons(bar({ note, place: "dock", playing: true }))).toEqual(["Leave Pacer", "Pause", "Try again"]);
    const opening = bar({ note: { text: "Opening the next chapter..." }, place: "dock", playing: true });
    expect(buttons(opening)).toEqual(["Pause. Opening the next chapter..."]);
    expect(opening).toContain('role="status" class="visually-hidden">Opening the next chapter...');
  });

  it("should have no timer in Skim, and only a way out and Done while the reader's own speed is measured", () => {
    const skim = bar({ mode: "skim" });
    expect(buttons(skim)).toEqual(["Leave Skim", "Reading settings"]);
    expect(skim).toContain("Press a paragraph to bring all of it back");
    expect(skim).not.toContain("min left");
    expect(buttons(bar({ mode: "skim", place: "dock" }))).toEqual(["Leave Skim", "Reading settings"]);
    for (const place of ["top", "dock"] as const) expect(buttons(bar({ mode: "measure", place }))).toEqual(["Cancel", "Done"]);
  });

  it("should keep a button at the end of the scale in reach of the keyboard, and say it does nothing", () => {
    const off = (html: string): string[] => buttons([...html.matchAll(/<button[^>]*aria-disabled="true"[^>]*>.*?<\/button>/gs)].join(""));
    expect(off(bar({ wpm: 100 }))).toEqual(["Slower"]);
    expect(off(bar({ wpm: 800 }))).toEqual(["Faster"]);
    expect(off(bar({}))).toEqual([]);
  });
});
