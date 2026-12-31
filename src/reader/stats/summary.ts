// The days a reader read on, as weeks from Monday to Sunday, for "Your reading".
import { dayAfter } from "../../../shared/readingDays.ts";
import type { ReadingDay } from "../../../shared/readingDays.ts";

type Sum = Pick<ReadingDay, "read" | "listened" | "words">;
export type Week = Sum & {
  /** Its Monday. */
  start: string;
  days: (Sum & { day: string })[];
};
/** A day or a week as a bar of the page. */
type Span = Pick<Sum, "read" | "listened">;

/** What a page is taken to hold where words are given as pages. Said wherever it is used. */
export const PAGE_WORDS = 250;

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
  return { start, days: week, ...sumOf(week) };
}

/** The last `count` weeks, this one last. */
export function weeksOf(days: readonly ReadingDay[], today: string, count: number): Week[] {
  const monday = mondayOf(today);
  return Array.from({ length: count }, (_, at) => weekFrom(days, dayAfter(monday, (at + 1 - count) * 7)));
}

/** Less reading, or less listening, than this in a day or a week is not drawn and not named. */
const A_MINUTE = 60;
/**
 * What the page shows of a day or a week: a part of under a minute counts as none.
 * A book opened for a moment is then an empty day, not a short one held up to its reader.
 * The record keeps the seconds, and they are in the week's sum.
 */
export const counted = ({ read, listened }: Span): Span => ({ read: read < A_MINUTE ? 0 : read, listened: listened < A_MINUTE ? 0 : listened });
/** Whether there is anything to show of it. A day or week without is an empty place: never chosen, never spoken of. */
export function hasTime(span: Span): boolean {
  const { read, listened } = counted(span);
  return read + listened > 0;
}

/** The bar chosen first: the latest with some time in it, which is today once the reader has read today. -1 when there is none. */
export function latestRead(bars: readonly Span[]): number {
  for (let at = bars.length - 1; at >= 0; at -= 1) if (hasTime(bars[at]!)) return at;
  return -1;
}

/** Where an arrow key goes from the bar at `from`: to the next one with some time in it, and nowhere when there is none. */
export function nextRead(bars: readonly Span[], from: number, by: 1 | -1): number {
  for (let at = from + by; at >= 0 && at < bars.length; at += by) if (hasTime(bars[at]!)) return at;
  return from;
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
