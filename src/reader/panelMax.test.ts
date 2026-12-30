import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { trackPanel, updatePanels } from "./panelMax.ts";

type Fake = { element: HTMLElement; top: number };

describe("panelMax", () => {
  let log: string[];
  let frames: Map<number, () => void>;
  let listeners: string[];
  let footerQueries: number;
  const stops: Array<() => void> = [];

  const panel = (top: number): Fake => {
    const fake: Fake = { top, element: undefined as unknown as HTMLElement };
    fake.element = {
      getBoundingClientRect: () => { log.push("read"); return { top: fake.top }; },
      style: { setProperty: (name: string, value: string) => log.push(`write ${name}=${value}`) },
    } as unknown as HTMLElement;
    return fake;
  };
  const runFrame = () => { const due = [...frames.values()]; frames.clear(); due.forEach((run) => run()); };

  beforeEach(() => {
    log = []; frames = new Map(); listeners = []; footerQueries = 0;
    let id = 0;
    vi.stubGlobal("window", {
      innerHeight: 800,
      addEventListener: (type: string) => listeners.push(`+${type}`),
      removeEventListener: (type: string) => listeners.push(`-${type}`),
    });
    vi.stubGlobal("document", {
      documentElement: {},
      querySelectorAll: () => { footerQueries++; return [{ getBoundingClientRect: () => ({ top: 800 }) }]; },
    });
    vi.stubGlobal("getComputedStyle", () => ({ fontSize: "16px" }));
    vi.stubGlobal("requestAnimationFrame", (run: () => void) => { frames.set(++id, run); return id; });
    vi.stubGlobal("cancelAnimationFrame", (handle: number) => frames.delete(handle));
  });
  afterEach(() => { stops.splice(0).forEach((stop) => stop()); vi.unstubAllGlobals(); });

  it("measures every card before it writes any, once per frame, with one look at the footer", () => {
    const [a, b, c] = [panel(100), panel(300), panel(500)];
    for (const fake of [a, b, c]) stops.push(trackPanel(fake.element, true, 28));
    expect(frames.size).toBe(1);
    runFrame();
    // The window leaves 788 (800 less the 12px gap) above the footer: 688, 488 and 288 below each top, capped at 28rem = 448.
    expect(log).toEqual(["read", "read", "read", "write --panel-max=448px", "write --panel-max=448px", "write --panel-max=288px"]);
    expect(footerQueries).toBe(1);
  });

  it("writes only the cards whose value changed, clamped between 48px and 28rem", () => {
    const [far, near, low] = [panel(-5000), panel(500), panel(790)];
    for (const fake of [far, near, low]) stops.push(trackPanel(fake.element, true, 28));
    runFrame();
    expect(log.filter((entry) => entry.startsWith("write"))).toEqual(["write --panel-max=448px", "write --panel-max=288px", "write --panel-max=48px"]);
    log.length = 0;
    // A card far above the window keeps its cap however far it goes; one near the foot moves.
    far.top = -9000; near.top = 490;
    updatePanels();
    expect(log.filter((entry) => entry.startsWith("write"))).toEqual(["write --panel-max=298px"]);
  });

  it("lets a card with no cap of its own be as tall as the page shows at once, and no taller", () => {
    // The page starts 76px down, under the top bar and its margin.
    vi.stubGlobal("getComputedStyle", () => ({ fontSize: "16px", scrollPaddingTop: "76px" }));
    const [above, high, low] = [panel(-5000), panel(100), panel(500)];
    for (const fake of [above, high, low]) stops.push(trackPanel(fake.element, true));
    stops.push(trackPanel(panel(100).element, true, 28));
    runFrame();
    // 788 above the footer: 712 of it is page, 688 is under a card that starts at 100, 288 under one at 500. A cap still caps.
    expect(log.filter((entry) => entry.startsWith("write"))).toEqual(["write --panel-max=712px", "write --panel-max=688px", "write --panel-max=288px", "write --panel-max=448px"]);
  });

  it("ends a card above the strip that hides a page's cut line", () => {
    const at = (top: number) => ({ getBoundingClientRect: () => ({ top }) });
    vi.stubGlobal("document", { documentElement: {}, querySelectorAll: (selector: string) => (selector.includes(".page-mask-bottom") ? [at(760), at(700)] : [at(760)]) });
    stops.push(trackPanel(panel(500).element, true));
    runFrame();
    // 700 less the 12px gap, and not the footer's 760.
    expect(log).toContain("write --panel-max=188px");
  });

  it("follows the scroll only for cards that ask to, and lets go of the window when the last card goes", () => {
    const light = trackPanel(panel(100).element, false);
    expect(listeners).toEqual(["+resize"]);
    const normal = trackPanel(panel(200).element, true);
    expect(listeners).toEqual(["+resize", "+scroll"]);
    normal();
    expect(listeners).toEqual(["+resize", "+scroll", "-scroll"]);
    light();
    expect(listeners).toEqual(["+resize", "+scroll", "-scroll", "-resize"]);
    expect(frames.size).toBe(0);
  });
});
