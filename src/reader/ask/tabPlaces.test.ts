import { expect, it } from "vitest";
import { tabPlaces } from "./tabPlaces.ts";

it("should stand each tab as near its place as it can be, with room between two tabs and all of them inside", () => {
  // Alone it stands at its place, but never over the end.
  expect(tabPlaces([100], 300, 26)).toEqual([100]);
  expect(tabPlaces([2, 299], 300, 26)).toEqual([13, 287]);
  // Two at one place stand to both sides of it. They come back in the order they were given.
  expect(tabPlaces([100, 100], 300, 26)).toEqual([87, 113]);
  expect(tabPlaces([250, 100, 112], 300, 26)).toEqual([250, 93, 119]);
  // A phone 320px wide: six lines from one page, a finger's room each.
  expect(tabPlaces([136, 136, 136, 136, 136, 136], 272, 44)).toEqual([26, 70, 114, 158, 202, 246]);
  expect(tabPlaces([270, 271, 268, 5, 269, 272], 272, 44)).toEqual([162, 206, 74, 22, 118, 250]);
  // Too narrow for the room they ask: they share what there is.
  expect(tabPlaces([10, 10, 10], 60, 44)).toEqual([10, 30, 50]);
  expect(tabPlaces([], 300, 26)).toEqual([]);
});
