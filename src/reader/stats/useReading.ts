// The reader's own record, for "Your reading" and the line on the shelf.
import { useEffect, useMemo, useState } from "react";
import type { ReadingDay, ReadingRecord } from "../../../shared/readingDays.ts";
import { api } from "../../api.ts";
import { allDays, heardOf, learnReading, sendReading } from "./days.ts";

// As it was when last asked for, so that going from the shelf to the page and back shows it at once.
let last: { reader: string; record: ReadingRecord } | null = null;

type Reading = {
  /** Null until it is known. */
  on: boolean | null;
  days: ReadingDay[];
  error: string | null;
  retry: () => void;
  /** Turns the counting on or off, on every device. Rejects when DeepRead could not be told. */
  turn: (on: boolean) => Promise<void>;
  clear: () => Promise<void>;
};

export function useReading(reader: string): Reading {
  const [record, setRecord] = useState(() => (last?.reader === reader ? last.record : null));
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const days = useMemo(() => (record ? allDays(reader, record) : []), [reader, record]);

  function take(found: ReadingRecord): void {
    last = { reader, record: found };
    setRecord(found);
    setError(null);
  }
  async function change(asked: Promise<ReadingRecord>): Promise<void> {
    const found = await asked;
    heardOf(reader, found);
    take(found);
  }

  useEffect(() => {
    let current = true;
    learnReading(reader).then(
      (found) => {
        if (current) take(found);
        void sendReading(reader);
      },
      (reason: unknown) => current && setError(reason instanceof Error ? reason.message : "Your reading could not be loaded."),
    );
    return () => void (current = false);
  }, [reader, attempt]);

  return {
    on: record?.on ?? null,
    days,
    error,
    retry: () => setAttempt((count) => count + 1),
    turn: (on) => change(api.countReading(on, reader)),
    clear: () => change(api.clearReading(reader)),
  };
}
