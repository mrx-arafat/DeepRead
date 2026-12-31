import { afterEach, describe, expect, it, vi } from "vitest";
import { coverPart } from "./coverPart.ts";

afterEach(() => vi.unstubAllGlobals());

describe("coverPart", () => {
  const cover = () => ({ style: { setProperty: vi.fn() } });

  it("should measure a cover on Safari before iOS 16, which has no unit for a share of its width", () => {
    let changed: ResizeObserverCallback = () => {};
    const unobserve = vi.fn();
    vi.stubGlobal("CSS", { supports: () => false });
    vi.stubGlobal("ResizeObserver", class {
      constructor(callback: ResizeObserverCallback) { changed = callback; }
      observe = () => {};
      unobserve = unobserve;
    });
    const small = cover();
    const gone = coverPart(small as never);
    changed([{ target: small, contentRect: { width: 48 } }] as never, {} as never);
    expect(small.style.setProperty).toHaveBeenCalledWith("--part", "0.48px");
    gone?.();
    expect(unobserve).toHaveBeenCalledWith(small);
  });

  it("should leave it to the stylesheet everywhere else", () => {
    vi.stubGlobal("CSS", { supports: () => true });
    expect(coverPart(cover() as never)).toBeUndefined();
  });
});
