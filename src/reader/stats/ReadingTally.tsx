import { ChevronRight } from "lucide-react";
import type { ReactElement } from "react";
import { Link } from "wouter";
import { READING_PATH } from "../../library/framePage.ts";
import { localDay, spent, weeksOf } from "./summary.ts";
import { useReading } from "./useReading.ts";
import "./reading.css";

/** Beside "12 books, 3 finished": the way to Your reading, with the time read and listened this week once there is some. */
export function ReadingTally({ reader }: { reader: string }): ReactElement | null {
  const { on, days } = useReading(reader);
  if (on === null) return null;
  const week = weeksOf(days, localDay(), 1)[0]!;
  // No minute counts as both, so the two add up. Less than a minute is not worth a word here.
  const seconds = week.read + week.listened;
  const time = on && seconds >= 60 ? `${spent(seconds)} this week` : null;
  return (
    <Link href={READING_PATH} className="reading-tally" aria-label={time ? `Your reading: ${time}` : undefined}>
      {time ?? "Your reading"}
      <ChevronRight size={14} aria-hidden />
    </Link>
  );
}
