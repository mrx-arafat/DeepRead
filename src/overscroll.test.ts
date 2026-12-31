import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepPageStill } from "./overscroll.ts";

type Box = { parentElement: Box | null; position: string; overflowY: string; scrollTop: number; scrollHeight: number; clientHeight: number };
const box = (more: Partial<Box>): Box => ({ parentElement: null, position: "static", overflowY: "visible", scrollTop: 0, scrollHeight: 100, clientHeight: 100, ...more });

describe("keepPageStill, on Safari before iOS 16", () => {
  let view: EventTarget;
  const touch = (type: string, on: Box, y: number, x = 0) => {
    const event = Object.assign(new Event(type, { cancelable: true }), { touches: [{ clientX: x, clientY: y }] });
    Object.defineProperty(event, "target", { value: on });
    view.dispatchEvent(event);
    return event.defaultPrevented;
  };
  /** Whether a finger that starts on `on` and goes `by` px down (up below 0) is kept from moving anything. */
  const kept = (on: Box, by: number, across = 0) => {
    touch("touchstart", on, 300);
    return touch("touchmove", on, 300 + by, across);
  };

  beforeEach(() => {
    view = new EventTarget();
    vi.stubGlobal("window", view);
    vi.stubGlobal("Element", Object);
    vi.stubGlobal("CSS", { supports: () => false });
    vi.stubGlobal("getComputedStyle", (of: Box) => of);
    keepPageStill();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("should not let a panel pulled past its end move the page behind it", () => {
    const panel = box({ position: "fixed", overflowY: "auto", scrollHeight: 500 });
    const inside = box({ parentElement: panel });
    expect(kept(inside, 40)).toBe(true);
    expect(kept(inside, -40)).toBe(false);
    panel.scrollTop = 400;
    expect(kept(inside, -40)).toBe(true);
    expect(kept(inside, 40)).toBe(false);
    // Across, as a row of colours or a slider goes.
    expect(kept(inside, -10, 60)).toBe(false);
  });

  it("should let what lies in the page scroll the page on, and a list in a panel scroll the panel", () => {
    const page = box({ overflowY: "auto", scrollHeight: 500 });
    expect(kept(page, 40)).toBe(false);
    const panel = box({ position: "fixed", overflowY: "auto", scrollHeight: 500, scrollTop: 50 });
    const list = box({ parentElement: panel, overflowY: "auto", scrollHeight: 300 });
    expect(kept(list, 40)).toBe(false);
    panel.scrollTop = 0;
    expect(kept(list, 40)).toBe(true);
  });
});
