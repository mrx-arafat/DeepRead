// reading.json, beside words.json: how long its reader read on each day (shared/readingDays.ts). Kept in memory once
// read, like the other small files of a library, and written only when something in it changes.
import { applyReadingChange, NO_READING } from "../shared/readingDays.ts";
import type { ReadingChange, ReadingRecord } from "../shared/readingDays.ts";
import { isRecord } from "./http.ts";
import type { ObjectStore } from "./storage.ts";

const KEY = "reading.json";

/** A file that is not a record is damaged, never taken for empty: the next change would write over it. */
function parse(data: Buffer | null): ReadingRecord {
  if (!data) return NO_READING;
  let parsed: unknown;
  try {
    parsed = JSON.parse(data.toString("utf8"));
  } catch {
    parsed = null;
  }
  if (!isRecord(parsed) || typeof parsed.on !== "boolean" || !Number.isSafeInteger(parsed.clears) || !Array.isArray(parsed.days)) {
    throw new Error(`${KEY} is damaged, so the reading days cannot be read. Restore it from a copy, or mend it by hand.`);
  }
  return parsed as ReadingRecord;
}

/** `queued` runs one change after another, under a name that is no book's. */
export function createReadingRecord(store: ObjectStore, queued: <T>(name: string, work: () => Promise<T>) => Promise<T>) {
  let record: ReadingRecord | null = null;
  let writes = 0;

  async function read(): Promise<ReadingRecord> {
    if (record) return record;
    const seen = writes;
    const stored = parse(await store.read(KEY));
    if (writes === seen) record = stored;
    return stored;
  }

  /** Resolves to the record as it is now, whether or not the change was one it takes. */
  const change = (asked: ReadingChange): Promise<ReadingRecord> =>
    queued(KEY, async () => {
      const before = await read();
      const next = applyReadingChange(before, asked, new Date().toISOString().slice(0, 10));
      const text = JSON.stringify(next);
      if (text === JSON.stringify(before)) return before;
      try {
        await store.write(KEY, text);
        record = next;
      } catch (error) {
        // It may have reached the store all the same.
        record = null;
        throw error;
      } finally {
        writes += 1;
      }
      return next;
    });

  return { read, change };
}
