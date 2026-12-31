import { expect, it } from "vitest";
import { staysOpen } from "./cardFold.ts";

it("should let the reader's own choice stand until something newer is asked, and never open what they folded", () => {
  const old = { usual: false, held: false, last: "a1" };
  expect(staysOpen({ open: true, since: "a1" }, old)).toBe(true);
  expect(staysOpen({ open: true, since: "a1" }, { ...old, last: "a2" })).toBe(false);
  expect(staysOpen({ open: false, since: "a1" }, { ...old, usual: true, held: true, last: "a2" })).toBe(false);
  // With no choice of theirs: the newest card, and one that is answering or holds their words.
  expect(staysOpen(undefined, old)).toBe(false);
  expect(staysOpen(undefined, { ...old, usual: true })).toBe(true);
  expect(staysOpen({ open: true, since: "a1" }, { ...old, held: true, last: "a2" })).toBe(true);
});
