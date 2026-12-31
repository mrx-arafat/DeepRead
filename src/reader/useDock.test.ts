import { expect, it, vi } from "vitest";
import { floatView, redock, standsAt, takeEdge, viewBetween } from "./useDock.ts";

const drawn = vi.hoisted(() => [] as string[]);
vi.mock("react-dom", () => ({
  flushSync: (change: () => void) => {
    change();
    drawn.push("drawn");
  },
}));

const view = { top: 0, bottom: 660 };

it("should stay at its edge when the room changes, and change edges only once it has too little there", () => {
  const passage = { top: 200, bottom: 260 };
  // The player comes: the foot has less room, and still enough.
  expect(redock("bottom", passage, [], { top: 0, bottom: 580 })).toEqual({ side: "bottom", room: 320 });
  // The keyboard leaves nothing under a passage this low: the other edge has more.
  expect(redock("bottom", { top: 300, bottom: 360 }, [], { top: 0, bottom: 370 })).toEqual({ side: "top", room: 300 });
  // Neither has enough: no move for nothing.
  expect(redock("bottom", { top: 90, bottom: 150 }, [], { top: 0, bottom: 260 })).toEqual({ side: "bottom", room: 110 });
  // The rest of the sentence stays clear too, as it did when the card opened.
  expect(redock("bottom", { top: 100, bottom: 126 }, [{ top: 74, bottom: 300 }], view)).toEqual({ side: "bottom", room: 360 });
  // A passage that was scrolled away takes no room, and the card is never taller than what can be seen.
  expect(redock("bottom", { top: -500, bottom: -440 }, [], view)).toEqual({ side: "bottom", room: 660 });
});

it("should end the view at what stands at the foot, or at the keyboard where that is higher", () => {
  const player = { top: 588, bottom: 660 };
  expect(viewBetween(660, [player], { offsetTop: 0, height: 660, scale: 1 })).toEqual({ top: 0, bottom: 588 });
  // Hidden, the page's buttons have no box, and take no room.
  expect(viewBetween(660, [{ top: 0, bottom: 0 }, player], null)).toEqual({ top: 0, bottom: 588 });
  expect(viewBetween(660, [player], { offsetTop: 40, height: 330, scale: 1 })).toEqual({ top: 40, bottom: 370 });
  // Pinched larger, the reader sees a part of the page: there is no keyboard to stand on.
  expect(viewBetween(660, [], { offsetTop: 100, height: 220, scale: 3 })).toEqual({ top: 0, bottom: 660 });
});

it("should end a floating card's room above the player where a notice under it has moved it up, and where it always did otherwise", () => {
  expect(floatView(766, null)).toEqual({ top: 64, bottom: 676 });
  expect(floatView(766, { top: 692, bottom: 746 })).toEqual({ top: 64, bottom: 676 });
  expect(floatView(766, { top: 632, bottom: 686 })).toEqual({ top: 64, bottom: 622 });
});

it("should take a bar that is still sliding in to be where it comes to rest", () => {
  // The search comes up from 12 px lower, and nothing says so when it has arrived.
  const search = { offsetTop: 490, offsetHeight: 190, getBoundingClientRect: () => ({ top: 502, bottom: 692 }) };
  expect(standsAt(search as unknown as HTMLElement)).toEqual({ top: 490, bottom: 680 });
});

it("should send the lasting card that stands there to its place when another one comes, and measure the new one again after it", async () => {
  const calls: string[] = [];
  const lines = () => ({ top: 200, bottom: 220 });
  const first = { leave: vi.fn(() => calls.push("first leaves")), place: vi.fn(), about: lines };
  const second = { leave: vi.fn(), place: vi.fn(() => calls.push("second measures")), about: lines };
  const letGo = takeEdge(first);
  takeEdge(second);
  await Promise.resolve();
  expect(calls).toEqual(["first leaves", "second measures"]);
  // It is told which lines must not move as it goes.
  expect(first.leave).toHaveBeenCalledWith(lines);
  // The first one going off the page later does not free the edge the second one has.
  letGo();
  takeEdge(first);
  await Promise.resolve();
  expect(second.leave).toHaveBeenCalledTimes(1);
});

it("should draw the new card in its new place at once, as the page's scroll event would find its lines under it and send it away", async () => {
  const about = () => ({ top: 0, bottom: 0 });
  takeEdge({ leave: () => void drawn.push("old one leaves"), place: () => {}, about });
  await Promise.resolve();
  drawn.length = 0;
  const letGo = takeEdge({ leave: () => {}, place: () => void drawn.push("new one is measured"), about });
  await Promise.resolve();
  expect(drawn).toEqual(["old one leaves", "new one is measured", "drawn"]);
  letGo();
});
