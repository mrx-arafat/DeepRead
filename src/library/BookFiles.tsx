import type { ReactElement, Ref } from "react";

/** The files a book can come from, behind every Add a book button: the button opens it with `click()`. */
export function BookFiles({ ref, onFiles }: { ref: Ref<HTMLInputElement>; onFiles: (files: File[]) => void }): ReactElement {
  return (
    <input
      ref={ref}
      type="file"
      multiple
      accept="application/pdf,.pdf,application/epub+zip,.epub"
      className="visually-hidden"
      tabIndex={-1}
      aria-hidden
      onChange={(event) => {
        // Copied out first: clearing the input empties its list.
        onFiles(Array.from(event.target.files ?? []));
        event.target.value = "";
      }}
    />
  );
}
