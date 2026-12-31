import { ChevronRight } from "lucide-react";
import { useEffect } from "react";
import type { ReactElement } from "react";
import { Link } from "wouter";
import { READING_PATH } from "../../library/framePage.ts";
import { sendReading } from "./days.ts";
import "./reading.css";

/** The way from the shelf to Your reading. It says no time: a small number here reads as "you have read too little". */
export function ReadingTally({ reader }: { reader: string }): ReactElement {
  // What this device counted without a connection goes to the others from here too.
  useEffect(() => void sendReading(reader), [reader]);
  return (
    <Link href={READING_PATH} className="reading-tally">
      Your reading
      <ChevronRight size={14} aria-hidden />
    </Link>
  );
}
