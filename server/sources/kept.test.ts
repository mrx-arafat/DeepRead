import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keep } from "./kept.ts";

describe("keep", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("should share one request, answer from memory, and refresh an old answer behind the reader", async () => {
    let answers = 0;
    const ask = vi.fn(async () => ++answers);
    const kept = keep<number>(2, 1000);
    expect(await Promise.all([kept("a", ask), kept("a", ask)])).toEqual([1, 1]);
    vi.advanceTimersByTime(1001);
    expect(await kept("a", ask)).toBe(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(await kept("a", ask)).toBe(2);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("should not keep a failure, and let go of the oldest answer when it is full", async () => {
    const kept = keep<string>(1, 1000);
    await expect(kept("a", async () => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await kept("a", async () => "first")).toBe("first");
    await kept("b", async () => "other");
    expect(await kept("a", async () => "second")).toBe("second");
  });
});
