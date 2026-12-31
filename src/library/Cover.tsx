import { useMemo, useRef, useState } from "react";
import type { BookSummary } from "../../shared/types.ts";
import { clothFor, coverTitleSize } from "./bookText.ts";
import { coverPart } from "./coverPart.ts";
import { coverAddress, coverReady } from "./readyCovers.ts";

type Picture = "loading" | "shown" | "failed";

/** A picture that comes this soon was here already, and is simply there. One that takes longer fades in over the made cover. */
const AT_ONCE_MS = 100;

/**
 * A book's cover: its own, from page 1 of its PDF, when it has one. Otherwise one made from its title and author:
 * cloth-bound, the title stamped in cream, a hinge down the left. The made one is always underneath the picture, so a
 * screen reader still reads the title, and it is what the reader sees if the picture cannot be loaded.
 * `first`: it is on the first screen, and is asked for in a tab the reader has not looked at yet as well.
 */
export function Cover({ book, first = false }: { book: Pick<BookSummary, "id" | "title" | "author" | "hasCover" | "coverAt">; first?: boolean }) {
  // Kept with the book it is about, and the picture it is of: the Continue card shows another book in the same place once
  // the first is removed, and a cover the reader replaces is a new picture that must load (and fade in) again.
  const of = coverAddress(book);
  // Here before the cover is first drawn (readyCovers.ts): the made one is never seen.
  const ready = useMemo(() => coverReady(of), [of]);
  const [picture, setPicture] = useState<{ of: string; is: Picture; atOnce?: boolean } | null>(null);
  const { is: state, atOnce = false }: { is: Picture; atOnce?: boolean } = picture?.of === of ? picture : { is: ready ? "shown" : "loading" };
  // When the page began to ask for it.
  const asked = useRef({ of: "", at: 0 });
  const arrived = () => {
    if (state === "loading") setPicture({ of, is: "shown", atOnce: performance.now() - asked.current.at < AT_ONCE_MS });
  };
  const showPicture = book.hasCover && state !== "failed";
  return (
    <span
      ref={coverPart}
      className="cover"
      data-cloth={clothFor(book.title)}
      data-size={coverTitleSize(book.title)}
      data-picture={showPicture ? state : undefined}
    >
      <span className="cover-face">
        <span className="cover-title">{book.title}</span>
        {book.author && <span className="cover-author">{book.author}</span>}
      </span>
      {showPicture && (
        <img
          className="cover-picture"
          data-at-once={atOnce || undefined}
          src={of}
          alt=""
          loading={first || ready ? "eager" : "lazy"}
          // One that is ready is painted together with the shelf, not a moment after it.
          decoding={ready ? "sync" : "async"}
          draggable={false}
          // A picture the browser already holds is shown at once, without fading in again on every visit.
          ref={(img) => {
            if (img && asked.current.of !== of) asked.current = { of, at: performance.now() };
            if (img?.complete && img.naturalWidth > 0) arrived();
          }}
          onLoad={arrived}
          onError={() => setPicture({ of, is: "failed" })}
        />
      )}
    </span>
  );
}
