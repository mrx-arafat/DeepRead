import { ArrowLeft } from "lucide-react";
import type { ReactElement } from "react";
import { Link } from "wouter";

export const WORDS_PATH = "/words";
export const CONNECTIONS_PATH = "/connections";
/** Which of the two lists the reader keeps beside their books is open. */
export type KeptPage = "words" | "connections";

/**
 * Over My words and My connections: the switch between the two where one tab stands for both (a row of tabs has no
 * room for a sixth), and the way out where there is no sidebar to leave by, because the shelf is empty.
 */
export function KeptHead({ page, alone }: { page: KeptPage; alone: boolean }): ReactElement {
  return (
    <>
      {alone && (
        <Link href="/" className="kept-back">
          <ArrowLeft size={18} aria-hidden /> Back to your books
        </Link>
      )}
      <nav className="kept-switch" aria-label="What you kept">
        <Link href={WORDS_PATH} aria-current={page === "words" ? "page" : undefined}>
          My words
        </Link>
        <Link href={CONNECTIONS_PATH} aria-current={page === "connections" ? "page" : undefined}>
          My connections
        </Link>
      </nav>
    </>
  );
}
