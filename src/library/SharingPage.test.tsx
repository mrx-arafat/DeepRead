import { describe, expect, it } from "vitest";
import type { PublicProfile, SharingOverview } from "../../shared/types.ts";
import { withStopped } from "./SharingPage.tsx";

type Given = SharingOverview["given"][number];

const person = (name: string): PublicProfile => ({ id: name.toLowerCase(), name, avatar: { preset: "smile-blue", photo: null }, admin: false, badge: null });
const book = (bookId: string, ...names: string[]): Given => ({
  bookId,
  title: bookId,
  author: null,
  hasCover: false,
  with: names.map((name) => ({ profile: person(name), sharedAt: "2026-03-01T10:00:00.000Z" })),
});
/** Each row as "book: Ana, (Ben)", the ones struck out in brackets. */
const drawn = (given: Given[], stopped: Parameters<typeof withStopped>[1]): string[] =>
  withStopped(given, stopped).map(({ book: row, people }) => `${row.bookId}: ${people.map(({ profile, stopped: gone }) => (gone ? `(${profile.name})` : profile.name)).join(", ")}`);

describe("the Sharing page", () => {
  it("should keep everyone just stopped in their place, struck out, while Undo can still bring them back", () => {
    const walden = book("walden", "Ana", "Ben", "Cy");
    const emma = book("emma", "Ana");
    // Ben first, then Cy, who stood third while Ben was still struck out before him.
    const ben = { book: walden, at: 0, person: person("Ben"), personAt: 1 };
    const cy = { book: walden, at: 0, person: person("Cy"), personAt: 2 };
    expect(drawn([book("walden", "Ana", "Cy"), emma], [ben])).toEqual(["walden: Ana, (Ben), Cy", "emma: Ana"]);
    expect(drawn([book("walden", "Ana"), emma], [ben, cy])).toEqual(["walden: Ana, (Ben), (Cy)", "emma: Ana"]);

    // The last person of a book: its row stays where it was.
    const last = { book: emma, at: 1, person: person("Ana"), personAt: 0 };
    expect(drawn([walden], [last])).toEqual(["walden: Ana, Ben, Cy", "emma: (Ana)"]);

    // Shared again by another way in the meantime: there once, and not struck out.
    expect(drawn([walden, emma], [ben])).toEqual(["walden: Ana, Ben, Cy", "emma: Ana"]);
  });
});
