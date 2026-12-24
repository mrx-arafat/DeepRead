import { expect, it } from "vitest";
import { shiftBack } from "./sourceVisits.ts";

it("should bring a card's slip back by scrolling the page when the card is in the text, and leave the page alone beside it", () => {
  // A phone: the slip was pressed 345px down the window, and "Back" left it 1380px down.
  expect(shiftBack(345, 1380, true)).toBe(1035);
  // It came back higher than it stood: the page goes up.
  expect(shiftBack(400, 100, true)).toBe(-300);
  // Beside the text the card moves with the page, which is back where it was.
  expect(shiftBack(300, 760, false)).toBe(0);
});
