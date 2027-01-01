import { afterEach, expect, it, vi } from "vitest";
import { goAlong } from "./useHeldPage.ts";

afterEach(() => vi.unstubAllGlobals());

it("should go along with what a part above the reader grew by, once: not where the browser does it, and not under a reader who is at the part", () => {
  const scrollBy = vi.fn();
  const browser = { holds: false };
  vi.stubGlobal("window", { scrollBy });
  vi.stubGlobal("document", { documentElement: { dataset: {} } });
  vi.stubGlobal("CSS", { supports: () => browser.holds });
  const part = (top: number, height: number) => ({ getBoundingClientRect: () => ({ top, height }) }) as HTMLElement;

  goAlong(part(-900, 219), 180);
  expect(scrollBy.mock.calls).toEqual([[{ top: 39, behavior: "instant" }]]);

  browser.holds = true;
  goAlong(part(-900, 219), 180);
  browser.holds = false;
  goAlong(part(300, 219), 180);
  expect(scrollBy).toHaveBeenCalledTimes(1);
});
