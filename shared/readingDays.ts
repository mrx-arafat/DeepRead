// How long a reader read on each day, in all their books together ("Your reading"). Each device keeps its own total for
// a day and only ever sends that total, never "five minutes more": sent twice, or late, it still counts once, and the
// totals of two devices add up. Nothing here says which book it was, or at what time of day.

/** One device's total for one day. */
export type ReadingDay = {
  /** The date where the reader was as they read, "2026-12-31". It stays that day wherever they travel. */
  day: string;
  /** A random name this browser gave itself for this reader. */
  device: string;
  /** Seconds spent reading. */
  read: number;
  /** Seconds the voice read aloud, none of them in `read` as well. */
  listened: number;
  /** Words read on past, about. None for listening. */
  words: number;
};

export type ReadingRecord = {
  /** Whether reading is counted: the reader's own choice, on all their devices. */
  on: boolean;
  /**
   * How many times the reader has cleared it. A device says which one its totals come after, so one that was offline
   * cannot bring back what was cleared.
   */
  clears: number;
  days: readonly ReadingDay[];
};

/** What a device is told of the record when it sends its totals. */
export type ReadingState = Pick<ReadingRecord, "on" | "clears">;

export type ReadingChange = { kind: "days"; clears: number; days: readonly ReadingDay[] } | { kind: "on"; on: boolean } | { kind: "clear" };

export const NO_READING: ReadingRecord = { on: true, clears: 0, days: [] };
export const DAY_SECONDS = 86_400;
/** Nobody reads every word faster than this for a whole day. */
export const MAX_DAY_WORDS = 1_300_000;
/** How long a day is kept. */
export const DAYS_KEPT = 400;
/** The record is one file, read and written whole, so it has an end: two devices a day for as long as days are kept, and as much again. */
export const MAX_READING_DAYS = 1_600;

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = DAY_SECONDS * 1000;

/** The day `count` days after `day` (before it, when negative). Days are dates, so no clock change moves them. */
export const dayAfter = (day: string, count: number): string => new Date(Date.parse(day) + count * DAY_MS).toISOString().slice(0, 10);

export const isDay = (value: unknown): value is string => typeof value === "string" && DAY.test(value) && !Number.isNaN(Date.parse(value)) && dayAfter(value, 0) === value;

/** The totals with `more` put in: the larger of the two where a device's total for a day is there already, as it only grows. */
export function withDays(days: readonly ReadingDay[], more: readonly ReadingDay[]): ReadingDay[] {
  const all = new Map(days.map((one) => [`${one.day} ${one.device}`, one]));
  for (const one of more) {
    const key = `${one.day} ${one.device}`;
    const had = all.get(key);
    all.set(key, had ? { ...had, read: Math.max(had.read, one.read), listened: Math.max(had.listened, one.listened), words: Math.max(had.words, one.words) } : one);
  }
  return [...all.values()];
}

/** The record with the change made; the record itself when there is nothing to change. `today`: the date in UTC. */
export function applyReadingChange(record: ReadingRecord, change: ReadingChange, today: string): ReadingRecord {
  if (change.kind === "clear") return { ...record, clears: record.clears + 1, days: [] };
  if (change.kind === "on") return change.on === record.on ? record : { ...record, on: change.on };
  if (!record.on || change.clears !== record.clears) return record;
  // Somewhere it is tomorrow already; a day further on is a device's wrong clock.
  const [first, last] = [dayAfter(today, -DAYS_KEPT), dayAfter(today, 1)];
  const days = withDays(record.days, change.days)
    .filter(({ day }) => day >= first && day <= last)
    .sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  return { ...record, days: days.slice(-MAX_READING_DAYS) };
}
