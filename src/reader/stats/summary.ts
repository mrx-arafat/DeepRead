// The days a reader read on, as weeks from Monday to Sunday, for "Your reading" and the line on the shelf.
import { dayAfter } from "../../../shared/readingDays.ts";
import type { ReadingDay } from "../../../shared/readingDays.ts";

type Sum = Pick<ReadingDay, "read" | "listened" | "words">;
export type Week = Sum & {
  /** Its Monday. */
  start: string;
  days: (Sum & { day: string })[];
  /** On how many of its days the reader read or listened. */
  daysRead: number;
};

/** Less than this is a glance at a book, not a day of reading. */
const A_DAY_SECONDS = 60;
/** What a page is taken to hold where words are given as pages. Said wherever it is used. */
export const PAGE_WORDS = 250;

const isRead = ({ read, listened }: Sum): boolean => read + listened >= A_DAY_SECONDS;

function sumOf(days: readonly Sum[]): Sum {
  return days.reduce<Sum>((sum, { read, listened, words }) => ({ read: sum.read + read, listened: sum.listened + listened, words: sum.words + words }), { read: 0, listened: 0, words: 0 });
}

/** The date where this device is, now or at `time`. */
export function localDay(time = new Date()): string {
  const two = (part: number): string => String(part).padStart(2, "0");
  return `${time.getFullYear()}-${two(time.getMonth() + 1)}-${two(time.getDate())}`;
}

function mondayOf(day: string): string {
  const weekday = new Date(`${day}T00:00:00Z`).getUTCDay();
  return dayAfter(day, -((weekday + 6) % 7));
}

function weekFrom(days: readonly ReadingDay[], start: string): Week {
  const week = Array.from({ length: 7 }, (_, at) => {
    const day = dayAfter(start, at);
    return { day, ...sumOf(days.filter((one) => one.day === day)) };
  });
  return { start, days: week, ...sumOf(week), daysRead: week.filter(isRead).length };
}

/** The last `count` weeks, this one last. */
export function weeksOf(days: readonly ReadingDay[], today: string, count: number): Week[] {
  const monday = mondayOf(today);
  return Array.from({ length: count }, (_, at) => weekFrom(days, dayAfter(monday, (at + 1 - count) * 7)));
}

/**
 * How many weeks in a row the reader has read, one day being enough for a week. This week counts once it has a day, and
 * until then breaks nothing: it is not over.
 */
export function weeksInRow(days: readonly ReadingDay[], today: string): number {
  const monday = mondayOf(today);
  const reads = (start: string): boolean => weekFrom(days, start).daysRead > 0;
  let count = reads(monday) ? 1 : 0;
  while (reads(dayAfter(monday, -7 * (count + (reads(monday) ? 0 : 1))))) count += 1;
  return count;
}

/** "40 min", "1 h 40 min": time that was measured, so to the minute (an estimate is rounded: library/bookText.ts). */
export function spent(seconds: number): string {
  if (seconds > 0 && seconds < 60) return "under 1 min";
  const minutes = Math.floor(seconds / 60);
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return hours === 0 ? `${rest} min` : rest === 0 ? `${hours} h` : `${hours} h ${rest} min`;
}

/**
 * "1 h 40 min read, 20 min listened": two figures, never one, and neither when there is none of it. A narrow screen breaks
 * it after the comma and nowhere else.
 */
export function spentInWords({ read, listened }: Pick<Sum, "read" | "listened">): string {
  return [read > 0 && `${spent(read)} read`, listened > 0 && `${spent(listened)} listened`].filter((part) => part !== false).map((part) => part.replaceAll(" ", "\u00a0")).join(", ");
}
