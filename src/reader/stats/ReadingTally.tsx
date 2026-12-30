import type { ReactElement } from "react";
import { Link } from "wouter";
import { READING_PATH } from "../../library/framePage.ts";
import { localDay, spentInWords, weeksOf } from "./summary.ts";
import { useReading } from "./useReading.ts";
import "./reading.css";

/** After "12 books, 3 finished": how long the reader read this week, and the way to Your reading. */
export function ReadingTally({ reader }: { reader: string }): ReactElement | null {
  const { on, days } = useReading(reader);
  if (on === null) return null;
  const week = weeksOf(days, localDay(), 1)[0]!;
  // Less than a minute is not worth a word here.
  const [read, listened] = [week.read, week.listened].map((seconds) => (seconds < 60 ? 0 : seconds)) as [number, number];
  return (
    <>
      {", "}
      <Link href={READING_PATH} className="reading-tally">
        {on && read + listened > 0 ? `${spentInWords({ read, listened })} this\u00a0week` : "your reading"}
      </Link>
    </>
  );
}
