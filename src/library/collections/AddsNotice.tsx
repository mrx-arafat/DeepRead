import { useSyncExternalStore } from "react";
import { Link } from "wouter";
import { shortTitle } from "../bookText.ts";
import { dismissAdds, readAdds, watchAdds } from "./adds.ts";
import type { Add } from "./adds.ts";

const named = ({ book }: Add): string => `"${shortTitle(book.title)}"`;

/** In the library, how the books chosen in Collections are getting on after its window was closed. */
export function AddsNotice({ reader }: { reader: string }) {
  const adds = useSyncExternalStore(watchAdds, readAdds, readAdds);
  const own = [...adds.values()].filter((add) => add.reader === reader);
  const coming = own.filter((add) => add.state === "adding" || add.state === "waiting");
  const added = own.filter((add) => add.state === "added");
  const failed = own.filter((add) => add.state === "failed");
  if (own.length === 0) return null;
  return (
    <div className="inline-notice adds-notice">
      <div>
        <p role="status">
          {coming.length > 0 && `Adding ${named(coming[0]!)}${coming.length > 1 ? ` and ${coming.length - 1} more` : ""}. This can take a minute. `}
          {added.length > 1 && `${added.length} books from Collections are on your shelf.`}
          {added.length === 1 && (
            <>
              {named(added[0]!)} is on your shelf. <Link href={`/book/${added[0]!.bookId}`}>Open it</Link>
            </>
          )}
        </p>
        {failed.map((add) => (
          <p key={add.book.key} className="inline-error" role="alert">
            {named(add)} could not be added. {add.message}
          </p>
        ))}
      </div>
      {added.length + failed.length > 0 && (
        <button type="button" className="quiet-button" onClick={dismissAdds}>
          Dismiss
        </button>
      )}
    </div>
  );
}
