import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { Router } from "wouter";
import type { ReadingDay } from "../../../shared/readingDays.ts";
import { ReadingView } from "./ReadingView.tsx";

const read = (day: string): ReadingDay => ({ day, device: "phone-aaaa", read: 600, listened: 0, words: 1_000 });

vi.mock("../../profiles/session.tsx", () => ({ useSession: () => ({ info: null }) }));
vi.mock("./useReading.ts", () => ({ useReading: () => ({ on: true, days: [read("2026-12-22"), read("2026-12-29")], error: null }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("should list the weeks, the newest first, on an iPhone with iOS 15", () => {
  vi.useFakeTimers({ now: new Date(2026, 11, 31, 12) });
  // Safari has had it since 16.
  const missing = vi.spyOn(Array.prototype, "toReversed").mockImplementation(() => {
    throw new TypeError("toReversed is not a function");
  });
  const page = renderToStaticMarkup(
    <Router ssrPath="/reading">
      <ReadingView reader="me" watched={false} />
    </Router>,
  );
  const weeks = page.split("Each week, the newest first")[1]!;
  const [newest, before] = ["28", "21"].map((day) => weeks.indexOf(day));
  expect(newest).toBeGreaterThan(-1);
  expect(before).toBeGreaterThan(newest!);
  expect(missing).not.toHaveBeenCalled();
});
