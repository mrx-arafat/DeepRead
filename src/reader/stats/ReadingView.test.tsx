import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { Router } from "wouter";
import type { ReadingDay } from "../../../shared/readingDays.ts";
import { ReadingView } from "./ReadingView.tsx";

const read = (day: string, listened = 0): ReadingDay => ({ day, device: "phone-aaaa", read: 600, listened, words: 1_000 });

vi.mock("../../profiles/session.tsx", () => ({ useSession: () => ({ info: null }) }));
// A Tuesday of this week, and a day in each of the two weeks before it.
vi.mock("./useReading.ts", () => ({ useReading: () => ({ on: true, days: [read("2026-12-15"), read("2026-12-22"), read("2026-12-29", 120)], error: null }) }));

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("should say what was read and keep quiet about every other day, on an iPhone with iOS 15 too", () => {
  // A Thursday.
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
  expect(missing).not.toHaveBeenCalled();

  // One day of this week can be chosen, and it is the one chosen: no other day is a button or says anything.
  const days = page.split('aria-label="Each day this week"')[1]!.split("</div>")[0]!;
  expect(days.match(/<button/g)).toHaveLength(1);
  expect(days).toContain('aria-pressed="true" aria-label="Tuesday: 10\u00a0min\u00a0read, 2\u00a0min\u00a0listened"');
  expect(page).not.toMatch(/None|Nothing|\b0\u00a0min|in a row/);

  // The weeks before, for a screen reader: the newest first.
  const weeks = page.split("<caption>")[1]!.split("</table>")[0]!;
  // By the day of their Monday: how a date is written is the reader's own.
  const [newest, before] = ["21", "14"].map((monday) => weeks.indexOf(monday));
  expect(newest).toBeGreaterThan(-1);
  expect(before).toBeGreaterThan(newest!);
});
