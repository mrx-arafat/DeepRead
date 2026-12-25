import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createHold } from "./useHold.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("should step once for a tap, a key or a screen reader's press", () => {
  const step = vi.fn(() => true);
  const hold = createHold(step);
  hold.press();
  vi.advanceTimersByTime(120);
  hold.release();
  hold.click(1);
  expect(step).toHaveBeenCalledTimes(1);
  // A click that no finger or mouse made says so with a detail of 0.
  hold.click(0);
  expect(step).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(5000);
  expect(step).toHaveBeenCalledTimes(2);
});

it("should repeat while held, and not step once more for the click that ends the hold", () => {
  const step = vi.fn(() => true);
  const hold = createHold(step);
  hold.press();
  vi.advanceTimersByTime(1000);
  const steps = step.mock.calls.length;
  expect(steps).toBeGreaterThan(4);
  hold.release();
  hold.click(1);
  vi.advanceTimersByTime(5000);
  expect(step).toHaveBeenCalledTimes(steps);
  // The key pressed after it is a press of its own.
  hold.click(0);
  expect(step).toHaveBeenCalledTimes(steps + 1);
});

it("should stop by itself at the end of the scale", () => {
  let left = 3;
  const step = vi.fn(() => --left > 0);
  createHold(step).press();
  vi.advanceTimersByTime(10_000);
  expect(step).toHaveBeenCalledTimes(3);
});
