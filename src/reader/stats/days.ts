// How long this browser saw its reader read, day by day, until DeepRead has it: kept here first, as a place is
// (placeStore.ts), and sent as each day's total so far (shared/readingDays.ts). Filed under the reader it belongs to and
// sent for nobody else. What DeepRead has is let go of here after a few days.
import { dayAfter, withDays } from "../../../shared/readingDays.ts";
import type { ReadingDay, ReadingRecord, ReadingState } from "../../../shared/readingDays.ts";
import { api } from "../../api.ts";
import { newId } from "../../keptList.ts";
import { currentReader } from "../../library/shelfCache.ts";
import { isStoredCopy } from "../../offline/bookStore.ts";
import type { Counted } from "./counter.ts";

type Held = {
  device: string;
  on: boolean;
  /** Which clear these totals come after; null until DeepRead has said how many there were. */
  clears: number | null;
  /** `waiting`: DeepRead has not got it as it is here. */
  days: (Omit<ReadingDay, "device"> & { waiting: boolean })[];
};

/** A flight west goes back a day, which then goes on from its total here. */
const DAYS_HELD = 3;

const keyOf = (reader: string): string => `deepread.reading:${reader}`;
// Storage may be blocked, full or private: the days are then kept here for as long as the page lives.
const memory = new Map<string, Held>();

function read(reader: string): Held {
  const unstored = memory.get(reader);
  if (unstored) return unstored;
  try {
    const held = JSON.parse(localStorage.getItem(keyOf(reader)) ?? "null") as Held | null;
    if (held && typeof held.device === "string" && typeof held.on === "boolean" && Array.isArray(held.days)) return held;
  } catch {
    // Not ours, or cut short: nothing is held.
  }
  return { device: newId(), on: true, clears: null, days: [] };
}

function write(reader: string, held: Held): void {
  try {
    localStorage.setItem(keyOf(reader), JSON.stringify(held));
    memory.delete(reader);
  } catch {
    memory.set(reader, held);
  }
}

/** Whether this reader's reading is counted, as far as this browser knows. */
export const countsReading = (reader: string): boolean => read(reader).on;

/** What this browser holds and DeepRead may not have, or not all of. */
export function readingHere(reader: string): ReadingDay[] {
  const { device, days } = read(reader);
  return days.map(({ waiting: _waiting, ...day }) => ({ ...day, device }));
}

export function addReading(reader: string, counted: Counted, day: string): void {
  const held = read(reader);
  if (!held.on || counted.read + counted.listened + counted.words === 0) return;
  const had = held.days.find((one) => one.day === day);
  const next = { day, read: (had?.read ?? 0) + counted.read, listened: (had?.listened ?? 0) + counted.listened, words: (had?.words ?? 0) + counted.words, waiting: true };
  write(reader, { ...held, days: [...held.days.filter((one) => one !== had), next] });
}

/**
 * DeepRead has said how its record stands: what was counted before a clear, or while it is off, is let go of. This browser
 * then goes on from nothing, so it takes a new name: under the old one its smaller totals would be lost beside the larger
 * ones DeepRead has.
 */
export function heardOf(reader: string, { on, clears }: ReadingState): void {
  const held = read(reader);
  if (held.on === on && held.clears === clears) return;
  const cleared = held.clears !== null && held.clears !== clears;
  write(reader, on && !cleared ? { ...held, on, clears } : { device: newId(), on, clears, days: [] });
}

/**
 * Asks DeepRead for the record: a new browser does not know how it stands, and one where it is off hears of it no other
 * way. With no connection the copy kept on this device answers, which may be from before a clear: nothing is let go of
 * for that.
 */
export async function learnReading(reader: string): Promise<ReadingRecord> {
  const record = await api.getReading(reader);
  if (!isStoredCopy(record)) heardOf(reader, record);
  return record;
}

/** Every day this browser knows of: DeepRead's, with what is only here yet put in. A copy from before a clear has none. */
export function allDays(reader: string, record: ReadingRecord): ReadingDay[] {
  const { clears } = read(reader);
  return withDays(clears === null || clears === record.clears ? record.days : [], readingHere(reader));
}

const sending = new Set<string>();

/**
 * Sends the days DeepRead has not got. Never rejects: what cannot go now stays, and goes the next time. `leaving`: the page
 * may be gone before an answer to a request that is out already.
 */
export async function sendReading(reader: string, leaving = false): Promise<void> {
  if (currentReader() !== reader || (sending.has(reader) && !leaving)) return;
  if (!read(reader).days.some((day) => day.waiting)) return;
  sending.add(reader);
  try {
    if (read(reader).clears === null) await learnReading(reader);
    const { device, clears, days } = read(reader);
    const going = days.filter((day) => day.waiting);
    if (clears === null || going.length === 0 || currentReader() !== reader) return;
    const state = await api.sendReadingDays(clears, going.map(({ waiting: _waiting, ...day }) => ({ ...day, device })), reader);
    const held = read(reader);
    const newest = held.days.reduce((last, { day }) => (day > last ? day : last), "");
    // One that has grown meanwhile still waits.
    const got = (day: Held["days"][number]): boolean => going.some((one) => one.day === day.day && one.read === day.read && one.listened === day.listened && one.words === day.words);
    write(reader, {
      ...held,
      days: held.days.map((day) => (got(day) ? { ...day, waiting: false } : day)).filter(({ day, waiting }) => waiting || day >= dayAfter(newest, -DAYS_HELD)),
    });
    heardOf(reader, state);
  } catch {
    // Kept here, and sent the next time.
  } finally {
    sending.delete(reader);
  }
}

/** A book was opened: hears how the record stands where that is not known, and sends what waited for a connection. Never rejects. */
export async function openReading(reader: string): Promise<void> {
  const { on, clears } = read(reader);
  // Offline, or another reader is signed in by now: the next book asks again.
  if (!on || clears === null) await learnReading(reader).catch(() => {});
  await sendReading(reader);
}

/** Forgets what is held in memory (for tests). */
export function resetReading(): void {
  memory.clear();
  sending.clear();
}
