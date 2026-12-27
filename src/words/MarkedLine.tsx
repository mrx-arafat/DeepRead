import type { ReactElement } from "react";
import type { KeptWord } from "../../shared/types.ts";

/** The line a word was kept with, the word itself marked in it. */
export function MarkedLine({ record }: { record: Pick<KeptWord, "line" | "lineOffset" | "word"> }): ReactElement {
  const end = record.lineOffset + record.word.length;
  return (
    <>
      {record.line.slice(0, record.lineOffset)}
      <b>{record.line.slice(record.lineOffset, end)}</b>
      {record.line.slice(end)}
    </>
  );
}
